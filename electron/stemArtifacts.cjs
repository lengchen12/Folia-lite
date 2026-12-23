'use strict';

// 「导出伴奏 / 批量生成伴奏」的落盘规则：每首歌一个目录、一个固定名字的 WAV。
// 旧版按内容哈希写到 artifacts/stems/<aa>/<sha256>.wav，新版不再识别，启动/读写时清掉。
const fs = require('fs');
const path = require('path');

const LEGACY_SHARD = /^[0-9a-f]{2}$/i;
const LEGACY_FILE = /^[0-9a-f]{64}\.[A-Za-z0-9]+$/;
const VOCAL_SUFFIX = /\s*\(vocals \d+%\)(?=\.wav$)/i;

const safeStemFileName = (fileName) => {
    const raw = String(fileName || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
    const base = raw.replace(/\.wav$/i, '').replace(/[. ]+$/g, '').slice(0, 140) || 'instrumental';
    return `${base}.wav`;
};

const canonicalStemFileName = (fileName) => safeStemFileName(String(fileName || '').replace(VOCAL_SUFFIX, ''));

const stemArtifactDir = (root, songId) => {
    const safeId = String(songId || '').replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 120) || '_unknown';
    return path.join(root, 'by-song', safeId);
};

const removeOtherStemWavs = async (directory, keepPath) => {
    const keep = path.basename(keepPath).toLowerCase();
    let entries;
    try {
        entries = await fs.promises.readdir(directory, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        if (!entry.isFile() || !/\.wav$/i.test(entry.name) || entry.name.toLowerCase() === keep) continue;
        try {
            await fs.promises.unlink(path.join(directory, entry.name));
        } catch (error) {
            console.warn('[Stems] could not remove an older instrumental', entry.name, error?.message || error);
        }
    }
};

const cleanupLegacyStemArtifacts = async (root) => {
    let entries;
    try {
        entries = await fs.promises.readdir(root, { withFileTypes: true });
    } catch {
        return;
    }
    let removedFiles = 0;
    let removedDirs = 0;
    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === 'by-song' || !LEGACY_SHARD.test(entry.name)) continue;
        const directory = path.join(root, entry.name);
        let children;
        try {
            children = await fs.promises.readdir(directory, { withFileTypes: true });
        } catch {
            continue;
        }
        let hasOther = false;
        for (const child of children) {
            if (!child.isFile() || !LEGACY_FILE.test(child.name)) {
                hasOther = true;
                continue;
            }
            try {
                await fs.promises.unlink(path.join(directory, child.name));
                removedFiles += 1;
            } catch (error) {
                hasOther = true;
                console.warn('[Stems] could not remove a legacy instrumental', child.name, error?.message || error);
            }
        }
        if (!hasOther) {
            try {
                await fs.promises.rmdir(directory);
                removedDirs += 1;
            } catch (error) {
                console.warn('[Stems] could not remove a legacy stem directory', entry.name, error?.message || error);
            }
        }
    }
    if (removedFiles || removedDirs) {
        console.log(`[Stems] removed ${removedFiles} legacy instrumental file(s) and ${removedDirs} directory(ies)`);
    }
};

const normalizeStemSongDir = async (directory) => {
    let entries;
    try {
        entries = await fs.promises.readdir(directory, { withFileTypes: true });
    } catch {
        return [];
    }
    const wavs = [];
    for (const entry of entries) {
        if (!entry.isFile() || !/\.wav$/i.test(entry.name)) continue;
        try {
            const stat = await fs.promises.stat(path.join(directory, entry.name));
            wavs.push({ name: entry.name, mtimeMs: stat.mtimeMs });
        } catch {
            // 文件在遍历期间消失：忽略
        }
    }
    if (!wavs.length) return [];
    const canonical = wavs.find(item => !/\s*\(vocals \d+%\)\.wav$/i.test(item.name));
    const keeper = canonical ?? wavs.sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
    const targetName = canonical ? keeper.name : canonicalStemFileName(keeper.name);
    const targetPath = path.join(directory, targetName);
    const sourcePath = path.join(directory, keeper.name);
    let keptPath = sourcePath;
    if (path.resolve(sourcePath) !== path.resolve(targetPath)) {
        try {
            await fs.promises.rename(sourcePath, targetPath);
            keptPath = targetPath;
        } catch (error) {
            console.warn('[Stems] could not rename an older instrumental', keeper.name, error?.message || error);
        }
    }
    await removeOtherStemWavs(directory, keptPath);
    try {
        const stat = await fs.promises.stat(keptPath);
        return [{ path: keptPath, name: path.basename(keptPath), bytes: stat.size }];
    } catch {
        return [];
    }
};

const saveStemArtifact = async (root, data, fileName, songId) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    await cleanupLegacyStemArtifacts(root);
    const directory = stemArtifactDir(root, songId);
    await fs.promises.mkdir(directory, { recursive: true });
    const filePath = path.join(directory, canonicalStemFileName(fileName));
    await fs.promises.writeFile(filePath, bytes);
    await removeOtherStemWavs(directory, filePath);
    return { path: filePath, bytes: bytes.length };
};

const listStemArtifacts = async (root, songIds) => {
    const ids = Array.isArray(songIds) ? songIds.filter((id) => typeof id === 'string').slice(0, 5000) : [];
    const result = {};
    await cleanupLegacyStemArtifacts(root);
    for (const songId of ids) {
        result[songId] = await normalizeStemSongDir(stemArtifactDir(root, songId));
    }
    return result;
};

module.exports = {
    canonicalStemFileName,
    cleanupLegacyStemArtifacts,
    listStemArtifacts,
    saveStemArtifact,
};
