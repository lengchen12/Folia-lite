'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { installComponent } = require('./install.cjs');

// electron/components/download.cjs
// 用户点了「下载」之后的事（M3-22 A5）：按 manifest 给的地址逐个镜像试，下到临时目录，校验通过
// 才让它进 <userData>/components/models。
//
// 这是这个应用里除了 AI 助手之外唯一会往本机之外发请求的地方，所以它刻意只有下载一种动作、只认
// manifest 里写死的地址：没有「用户填 URL」，没有上传，没有遥测。地址来自 shared/modelManifest.json，
// 与构建期抓权重用的是同一份清单（tools/check-offline.mjs 里有它的白名单理由）。
//
// fetch 由调用方注入（主进程的 net.fetch），这个文件自己不碰 electron，也能在测试里喂一个假的。

const execFileAsync = promisify(execFile);

const downloadToFile = async ({ url, target, fetchImpl, onProgress, signal }) => {
    const response = await fetchImpl(url, { signal, redirect: 'follow' });
    if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status} ${response.statusText ?? ''}`.trim());
    const total = Number(response.headers?.get?.('content-length')) || 0;
    const body = response.body;
    if (!body) throw new Error('the response had no body');

    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const stream = fs.createWriteStream(target);
    let received = 0;
    const write = chunk => {
        if (stream.write(chunk)) return Promise.resolve();
        return new Promise(resolve => stream.once('drain', resolve));
    };
    try {
        if (typeof body.getReader === 'function') {
            const reader = body.getReader();
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                received += value.byteLength;
                await write(Buffer.from(value));
                onProgress?.({ phase: 'downloading', received, total });
            }
        } else {
            const buffer = Buffer.from(await response.arrayBuffer());
            received = buffer.byteLength;
            await write(buffer);
            onProgress?.({ phase: 'downloading', received, total: received });
        }
    } finally {
        await new Promise(resolve => stream.end(resolve));
    }
    return received;
};

/** Which tar decompression flag an archive's suffix asks for; unknown suffixes are tried as plain tar. */
const tarFlagFor = (archive) => {
    if (/\.(tgz|tar\.gz)$/i.test(archive)) return '-xzf';
    if (/\.(tbz2|tar\.bz2)$/i.test(archive)) return '-xjf';
    return '-xf';
};

/** Extracts a .tar.{bz2,gz} with the Windows built-in tar; no bundling, no new dependency. */
const extractArchive = async ({ archive, directory, signal }) => {
    await fs.promises.mkdir(directory, { recursive: true });
    const systemTar = path.join(process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows', 'System32', 'tar.exe');
    const tar = fs.existsSync(systemTar) ? systemTar : 'tar';
    await execFileAsync(tar, [tarFlagFor(archive), archive, '-C', directory], { windowsHide: true, signal });
};

/** The single folder a tarball unpacked into, or the directory itself when it unpacked flat. */
const unpackedRoot = async directory => {
    const entries = await fs.promises.readdir(directory, { withFileTypes: true });
    const directories = entries.filter(entry => entry.isDirectory());
    if (entries.length === 1 && directories.length === 1) return path.join(directory, directories[0].name);
    return directory;
};

const urlsFor = (spec, mirrors) => {
    if (Array.isArray(spec.urls) && spec.urls.length > 0) return spec.urls;
    const file = spec.archive || spec.file;
    return (mirrors ?? []).map(template => template.replace('{file}', file));
};

/**
 * Downloads one component and installs it. Tries each mirror in order; the first one whose bytes
 * match the manifest wins. A failed attempt never touches what is already installed.
 */
const downloadComponent = async ({ spec, mirrors, modelsRoot, fetchImpl, onProgress, signal }) => {
    const urls = urlsFor(spec, mirrors);
    if (urls.length === 0) return { ok: false, status: 'failed', reason: 'no-url', detail: null, path: null };
    const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'folia-component-'));
    const name = spec.kind === 'directory' ? spec.archive : spec.file;
    const download = path.join(temporary, name);

    try {
        let lastError = null;
        for (const url of urls) {
            try {
                onProgress?.({ phase: 'connecting', received: 0, total: 0, url });
                await downloadToFile({ url, target: download, fetchImpl, signal, onProgress });
                onProgress?.({ phase: 'installing', received: 0, total: 0, url });
                const source = spec.kind === 'directory'
                    ? await (async () => {
                        const unpack = path.join(temporary, 'unpacked');
                        await extractArchive({ archive: download, directory: unpack, signal });
                        return unpackedRoot(unpack);
                    })()
                    : download;
                const installed = await installComponent({ spec, source, modelsRoot });
                return { ...installed, url };
            } catch (error) {
                // A quit-driven abort should not fall through to the next mirror; the caller
                // is going away and the finally block cleans the temporary directory.
                if (signal?.aborted) throw error;
                lastError = error;
                await fs.promises.rm(download, { force: true });
            }
        }
        return {
            ok: false,
            status: 'failed',
            reason: 'download-failed',
            detail: { message: lastError instanceof Error ? lastError.message : String(lastError) },
            path: null,
        };
    } finally {
        await fs.promises.rm(temporary, { recursive: true, force: true }).catch(() => {});
    }
};

module.exports = { urlsFor, downloadToFile, tarFlagFor, extractArchive, unpackedRoot, downloadComponent };
