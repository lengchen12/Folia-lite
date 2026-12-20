'use strict';

const fs = require('fs');
const path = require('path');
const { createSenderGuardedHandler } = require('../ipcAccessGuard.cjs');
const { listComponents, modelSpecByName, readManifest, verifyComponent } = require('./catalog.cjs');
const { downloadComponent } = require('./download.cjs');
const { installComponent } = require('./install.cjs');
const { componentsModelsDir, componentsRoot, componentsRuntimeDir, installRootFor, modelsDirs: dirsFor } = require('./paths.cjs');
const { ensureSherpaShell } = require('./sherpaShell.cjs');

// electron/components/host.cjs
// 组件页的主进程半边：只回答「在不在、对不对、放哪儿」，以及「把用户挑的这一份收进来」。
//
// `components-download` 是这个应用第二个、也是唯一一个由我们自己主动发起的运行时出网面
// （第一个是用户自己填了 key 的 AI 助手）。它只下 manifest 里写死的地址，地址来源与构建期
// 抓权重同一份清单；tools/check-offline.mjs 里为此有一条带理由的白名单。
//
// 所有通道都是 first-party，因为路径里带着用户名。`components-import` 不接收来自渲染层的路径：
// 文件由主进程的对话框挑，渲染层只说「装哪一个」——这样这条能写文件系统的通道，拿不到一个
// 由页面随便编出来的源路径。

const createComponentsHost = ({ app, ipcMain, isTrustedSender, getBundledModelsDir, appRoot, resourcesPath, fetchImpl }) => {
    const isTrusted = event => typeof isTrustedSender === 'function' && isTrustedSender(event);
    const firstParty = (channel, handler) => createSenderGuardedHandler({ channel, isTrusted, handler });
    const userData = () => app.getPath('userData');

    // 退出时中止还在进行的下载：否则 tar.exe / 连接要等进程被带走，半成品临时目录
    // （%TEMP%/folia-component-*）也可能留在磁盘上。
    const activeDownloads = new Set();
    if (app && typeof app.on === 'function') {
        app.on('before-quit', () => {
            for (const controller of activeDownloads) controller.abort();
            activeDownloads.clear();
        });
    }

    const dirs = () => ({
        components: componentsModelsDir(userData()),
        bundled: getBundledModelsDir?.(),
        runtime: componentsRuntimeDir(userData()),
    });

    const root = () => componentsRoot(userData());

    /** The JS shell that shipped with this app (a plain npm dependency), placed beside the platform package. */
    const bundledShellDir = () => {
        try {
            return path.dirname(require.resolve('sherpa-onnx-node/package.json'));
        } catch {
            return null;
        }
    };

    /** A runtime component is only loadable with the shipped shell beside it; put the shell there after install. */
    const settleShell = (installed, spec) => {
        if (!installed.ok) return installed;
        if (!spec.requires?.['sherpa-onnx-node']) return installed;
        try {
            ensureSherpaShell({ runtimeDir: componentsRuntimeDir(userData()), shellSourceDir: bundledShellDir() });
        } catch (error) {
            return {
                ok: false,
                status: 'failed',
                reason: 'shell-copy-failed',
                detail: { message: error instanceof Error ? error.message : String(error) },
                path: null,
            };
        }
        return installed;
    };

    const ensureRoot = async () => {
        const target = root();
        await fs.promises.mkdir(target, { recursive: true });
        return target;
    };

    const specFor = id => {
        const { manifest } = readManifest({ appRoot, resourcesPath });
        return modelSpecByName(manifest).get(id) ?? null;
    };

    /** The directory list the analysis side reads models from, user components first. */
    const modelsDirs = () => dirsFor({ userData: userData(), bundledModelsDir: getBundledModelsDir?.() });

    ipcMain.handle('components-list', firstParty('components-list', async (_event, options) => {
        const listed = await listComponents({
            appRoot,
            resourcesPath,
            dirs: dirs(),
            verify: options?.verify === true,
        });
        return {
            root: root(),
            modelsRoot: componentsModelsDir(userData()),
            bundledModelsDir: getBundledModelsDir?.() ?? null,
            ...listed,
        };
    }));

    ipcMain.handle('components-verify', firstParty('components-verify', async (_event, id) => {
        if (typeof id !== 'string' || !id) return { ok: false, reason: 'unknown-component' };
        return verifyComponent({ appRoot, resourcesPath, dirs: dirs(), id });
    }));

    /**
     * Opens a folder in the system file manager. `scope: 'root'` opens components/, a component id
     * opens the folder it belongs in (a directory-shaped component's own folder; a file-shaped one's
     * parent), creating components/models on the way — the point of the button is to let people put
     * files there by hand.
     */
    ipcMain.handle('components-open-folder', firstParty('components-open-folder', async (_event, target) => {
        const { shell } = require('electron');
        const scope = target?.scope === 'component' ? 'component' : 'root';
        if (scope === 'root') {
            const folder = await ensureRoot();
            return { opened: await shell.openPath(folder), path: folder };
        }
        const id = typeof target?.id === 'string' ? target.id : '';
        const spec = specFor(id);
        const modelsDir = installRootFor(spec, userData());
        await fs.promises.mkdir(modelsDir, { recursive: true });
        const folder = spec?.kind === 'directory' ? path.join(modelsDir, spec.dir) : modelsDir;
        const exists = await fs.promises.stat(folder).then(stat => stat.isDirectory()).catch(() => false);
        return { opened: await shell.openPath(exists ? folder : modelsDir), path: exists ? folder : modelsDir, missing: !exists };
    }));

    /**
     * 导入：对话框在主进程里弹，渲染层只传组件 id。选中的文件/目录复制进
     * <userData>/components/models，校验通过才换成正式名字（见 install.cjs）。
     */
    ipcMain.handle('components-import', firstParty('components-import', async (event, id) => {
        const { dialog, BrowserWindow } = require('electron');
        if (typeof id !== 'string' || !id) return { ok: false, status: 'failed', reason: 'unknown-component' };
        const spec = specFor(id);
        if (!spec) return { ok: false, status: 'failed', reason: 'unknown-component' };

        const parent = BrowserWindow.fromWebContents?.(event.sender) ?? null;
        const options = spec.kind === 'directory'
            ? { properties: ['openDirectory'], title: `Choose the ${spec.name} folder` }
            : { properties: ['openFile'], title: `Choose ${spec.name}` };
        const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
        const source = picked?.filePaths?.[0];
        if (!picked || picked.canceled || !source) return { ok: false, status: 'cancelled', reason: 'cancelled' };

        const modelsRoot = installRootFor(spec, userData());
        const installed = await installComponent({ spec, source, modelsRoot });
        return settleShell(installed, spec);
    }));

    /**
     * 下载：照 manifest 里写的镜像顺序试，校验通过才落地。进度用事件推回去，渲染层只需要一个
     * 「现在到百分之几」；进程退出时由主进程中止（before-quit），没有长连接要收拾，
     * 半成品都写在系统临时目录，失败或中止即删。
     */
    ipcMain.handle('components-download', firstParty('components-download', async (event, id) => {
        if (typeof id !== 'string' || !id) return { ok: false, status: 'failed', reason: 'unknown-component' };
        if (typeof fetchImpl !== 'function') return { ok: false, status: 'failed', reason: 'offline' };
        const spec = specFor(id);
        if (!spec) return { ok: false, status: 'failed', reason: 'unknown-component' };
        const { manifest } = readManifest({ appRoot, resourcesPath });
        const sender = event.sender;
        const onProgress = progress => {
            if (sender.isDestroyed()) return;
            sender.send('components-download-progress', { id, ...progress });
        };
        const controller = new AbortController();
        activeDownloads.add(controller);
        try {
            const downloaded = await downloadComponent({
                spec,
                mirrors: manifest.mirrors,
                modelsRoot: installRootFor(spec, userData()),
                fetchImpl,
                onProgress,
                signal: controller.signal,
            });
            return settleShell(downloaded, spec);
        } finally {
            activeDownloads.delete(controller);
        }
    }));

    return { modelsDirs, root, sherpaRuntimeDir: () => componentsRuntimeDir(userData()), sherpaShellDir: bundledShellDir };
};

module.exports = { createComponentsHost };
