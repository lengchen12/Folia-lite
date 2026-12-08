'use strict';

const crypto = require('crypto');
const fs = require('fs');

// electron/components/verify.cjs
// 用户自备组件是否「真的能用」：只有字节数与 sha256 都对得上才算。
//
// 这里不引用 build/modelFiles.mjs（那是构建期 ESM，只给 npm run models 用）：主进程要按同一份
// shared/modelManifest.json 校验同一批文件，但运行时不加载构建脚本。两处都读同一份清单，
// 所以「构建期认为完好」与「运行时认为完好」不会各说各话。
//
// 陈旧的副本是最麻烦的一种坏：大小对、能打开、能加载，只是内容不是那一份。模型 0.5% 的字节
// 不同不会报错，只会给出看着合理的错误答案。所以 sha256 是判定的一部分，不是可选的加分项。

const sha256File = file => new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
});

const statFile = async (file) => {
    try {
        const stat = await fs.promises.stat(file);
        return stat.isFile() ? stat : null;
    } catch {
        return null;
    }
};

/**
 * Cheap check: is this file there with the listed size? No hashing, so the settings page can ask
 * about several hundred megabytes without reading them. `verify: true` upgrades it to a full check.
 */
const checkFile = async (file, spec, options = {}) => {
    const stat = await statFile(file);
    if (!stat) return { ok: false, reason: 'missing' };
    if (typeof spec.bytes === 'number' && stat.size !== spec.bytes) {
        return { ok: false, reason: 'size', actualBytes: stat.size };
    }
    if (!options.verify) return { ok: true, bytes: stat.size };
    const digest = await sha256File(file);
    if (spec.sha256 && digest !== spec.sha256) return { ok: false, reason: 'sha256' };
    return { ok: true, bytes: stat.size, sha256: digest };
};

/** A directory-shaped component is intact when every listed file is, and nothing unexpected replaced one. */
const checkDirectory = async (dir, files, options = {}) => {
    const results = [];
    for (const spec of files) {
        const file = require('path').join(dir, spec.name);
        results.push({ name: spec.name, ...(await checkFile(file, spec, options)) });
    }
    const bad = results.filter(entry => !entry.ok);
    return { ok: bad.length === 0, files: results, missing: bad.filter(entry => entry.reason === 'missing').map(entry => entry.name), mismatched: bad.filter(entry => entry.reason !== 'missing').map(entry => entry.name) };
};

module.exports = { sha256File, checkFile, checkDirectory };
