'use strict';

const fs = require('fs');
const path = require('path');
const { checkFile, checkDirectory } = require('./verify.cjs');

// electron/components/install.cjs
// 把用户自己挑的一个文件/一个目录搬进 <userData>/components/models（M3-22 A4）。
//
// 写之前先写到同级临时名，校验通过才换成正式名字。这样「复制到一半」永远不会留下一个看起来
// 像模型、其实少了一半字节的目录——那是这个项目里最贵的一种坏（加载器会信它，然后给出看着合理
// 的错答案）。目标已存在时整体替换，不做增量合并：半新半旧同样不可验。
//
// 这里不弹对话框、不碰 Electron，只有 fs，所以可以直接测。

const placeOf = spec => (spec.kind === 'directory' ? spec.dir : spec.file);

const uniqueSuffix = () => `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const removeIfPresent = async target => {
    await fs.promises.rm(target, { recursive: true, force: true });
};

/** Copies a file or a directory tree to `target`, replacing whatever is there. */
const copyInto = async (source, target) => {
    const stat = await fs.promises.stat(source);
    if (stat.isDirectory()) {
        await fs.promises.cp(source, target, { recursive: true });
        return;
    }
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.copyFile(source, target);
};

/**
 * Installs one component. `source` is a file for a file-shaped component and a directory for a
 * directory-shaped one; the shape the manifest asks for wins over what was picked.
 */
const installComponent = async ({ spec, source, modelsRoot }) => {
    const place = placeOf(spec);
    const target = path.join(modelsRoot, place);
    const incoming = `${target}.incoming-${uniqueSuffix()}`;

    await fs.promises.mkdir(modelsRoot, { recursive: true });
    try {
        await removeIfPresent(incoming);
        await copyInto(source, incoming);
        const check = spec.kind === 'directory'
            ? await checkDirectory(incoming, spec.files ?? [], { verify: true })
            : await checkFile(incoming, spec, { verify: true });
        if (!check.ok) {
            await removeIfPresent(incoming);
            return {
                ok: false,
                status: 'invalid',
                reason: check.reason ?? 'mismatch',
                detail: check,
                path: null,
            };
        }
        await removeIfPresent(target);
        await fs.promises.rename(incoming, target);
        return { ok: true, status: 'ready', reason: null, detail: null, path: target };
    } catch (error) {
        await removeIfPresent(incoming).catch(() => {});
        return {
            ok: false,
            status: 'failed',
            reason: 'copy-failed',
            detail: { message: error instanceof Error ? error.message : String(error) },
            path: null,
        };
    }
};

module.exports = { placeOf, copyInto, installComponent };
