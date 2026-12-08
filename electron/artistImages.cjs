const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

// electron/artistImages.cjs
// 歌手照片：每歌手一个子目录，原图是用户能直接打开的 jpg/png。
//
// 与 localCoverAssets.cjs 的关系：那边是「平铺内容寻址 blob（<hex>.bin）+ 缩略图」，
// 这边是「<artist-images>/<entityId>/<hash>.<ext>」——目录结构本身就是数据，删一个歌手
// 就是一目录。缩略图仍照抄那边的命名习惯（<原文件名>.<size>.jpg），并且同样遵守
// 「内容寻址 + 已存在就不重写」这条纪律（封面曾因不查存在每次启动重写 795 个文件）。

const ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const FILE_NAME_PATTERN = /^([0-9a-f]{16})\.(jpg|png)$/;
const THUMBNAIL_SIZES = new Set([256, 512, 1024]);
const MIME_BY_EXTENSION = { jpg: 'image/jpeg', png: 'image/png' };
const EXTENSION_BY_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX_LONGEST_EDGE = 2048;
const MIN_SHORTEST_EDGE = 400;
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_PER_ARTIST = 24;
const IMMUTABLE_HEADERS = { 'Cache-Control': 'public, max-age=31536000, immutable' };

function getArtistImageDirectory(userDataDirectory) {
    return path.join(userDataDirectory, 'artist-images');
}

function parseEntityId(value) {
    return typeof value === 'string' && ENTITY_ID_PATTERN.test(value) ? value : null;
}

function parseFileName(value) {
    if (typeof value !== 'string') return null;
    const match = FILE_NAME_PATTERN.exec(value);
    if (!match) return null;
    return { fileName: value, digest: match[1], extension: match[2], mimeType: MIME_BY_EXTENSION[match[2]] };
}

function parseThumbnailSize(url) {
    const value = Number(url.searchParams.get('size'));
    return Number.isInteger(value) && THUMBNAIL_SIZES.has(value) ? value : null;
}

/** 只认 JPEG / PNG 的文件头：HEIC 等格式在 Windows 上 nativeImage 解码行为不稳定，直接拒绝。 */
function sniffImageMime(bytes) {
    if (!Buffer.isBuffer(bytes) || bytes.length < 8) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    return null;
}

/**
 * 歌手照片仓：写盘 / 删 / 列 / 清理 / 协议。
 *
 * @param {{
 *   getDirectory: () => string,
 *   createThumbnail: (bytes: Buffer, size: number) => Promise<{ data: Buffer, mimeType: string } | null>,
 *   decode: (bytes: Buffer) => { width: number, height: number, resized: Buffer } | null,
 * }} options
 *   decode 负责「量尺寸 + 必要时降采样」，主进程注入 nativeImage 的实现；测试里注入假的。
 */
function createArtistImageStore({ getDirectory, createThumbnail, decode }) {
    const thumbnailJobs = new Map();

    const artistDirectory = (entityId) => path.join(getDirectory(), entityId);

    const filePathOf = (entityId, fileName) => path.join(artistDirectory(entityId), fileName);

    const thumbnailPathOf = (entityId, fileName, size) => `${filePathOf(entityId, fileName)}.${size}.jpg`;

    const ensureArtistDirectory = async (entityId) => {
        const directory = artistDirectory(entityId);
        await fsp.mkdir(directory, { recursive: true });
        return directory;
    };

    const countPhotos = async (entityId) => {
        try {
            const entries = await fsp.readdir(artistDirectory(entityId));
            return entries.filter((name) => FILE_NAME_PATTERN.test(name)).length;
        } catch (error) {
            if (error?.code === 'ENOENT') return 0;
            throw error;
        }
    };

    /**
   * 落盘一张照片。返回写后的尺寸与相对路径（相对 data 根，不含 artist-images 前缀）。
   * 同内容（同 sha1）已经存在时直接返回既有文件，不重写、不动 mtime。
   */
    const write = async ({ entityId, bytes }) => {
        const safeEntityId = parseEntityId(entityId);
        if (!safeEntityId) throw new Error('Invalid entity id');
        if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('Empty image');
        if (bytes.length > MAX_BYTES) throw new Error('Image is too large');
        const sourceMime = sniffImageMime(bytes);
        if (!sourceMime) throw new Error('Unsupported image format');

        const decoded = decode(bytes);
        if (!decoded || !decoded.width || !decoded.height) throw new Error('Image could not be decoded');
        const shortestEdge = Math.min(decoded.width, decoded.height);
        if (shortestEdge < MIN_SHORTEST_EDGE) throw new Error('Image is too small');

        const longestEdge = Math.max(decoded.width, decoded.height);
        const downsampled = longestEdge > MAX_LONGEST_EDGE;
        const data = downsampled ? decoded.resized : bytes;
        const mimeType = downsampled ? 'image/jpeg' : sourceMime;
        const extension = EXTENSION_BY_MIME[mimeType];
        const digest = crypto.createHash('sha1').update(data).digest('hex').slice(0, 16);
        const fileName = `${digest}.${extension}`;
        const directory = await ensureArtistDirectory(safeEntityId);
        const dataPath = path.join(directory, fileName);

        // 内容寻址：同名文件且字节数一致就是同一张图，别再写一遍（封面曾因此每次启动全量重写）。
        try {
            const existing = await fsp.stat(dataPath);
            if (existing.isFile() && existing.size === data.byteLength) {
                return {
                    file: fileName,
                    width: decoded.width,
                    height: decoded.height,
                    bytes: existing.size,
                    mimeType,
                    ...(downsampled ? { originalWidth: decoded.width, originalHeight: decoded.height } : {}),
                };
            }
        } catch (error) {
            if (error?.code !== 'ENOENT') throw error;
        }

        if (await countPhotos(safeEntityId) >= MAX_PER_ARTIST) throw new Error('Too many photos for this artist');

        const temporaryPath = `${dataPath}.tmp`;
        await fsp.writeFile(temporaryPath, data);
        await fsp.rename(temporaryPath, dataPath);
        const written = await fsp.stat(dataPath);
        return {
            file: fileName,
            width: decoded.width,
            height: decoded.height,
            bytes: written.size,
            mimeType,
            ...(downsampled ? { originalWidth: decoded.width, originalHeight: decoded.height } : {}),
        };
    };

    const remove = async ({ entityId, fileName }) => {
        const safeEntityId = parseEntityId(entityId);
        const parsed = parseFileName(fileName);
        if (!safeEntityId || !parsed) throw new Error('Invalid photo path');
        const dataPath = filePathOf(safeEntityId, parsed.fileName);
        await fsp.rm(dataPath, { force: true });
        await Promise.all(Array.from(THUMBNAIL_SIZES, (size) => fsp.rm(thumbnailPathOf(safeEntityId, parsed.fileName, size), { force: true })));
        return true;
    };

    const list = async (entityId) => {
        const safeEntityId = parseEntityId(entityId);
        if (!safeEntityId) return [];
        try {
            const entries = await fsp.readdir(artistDirectory(safeEntityId));
            return entries
                .filter((name) => FILE_NAME_PATTERN.test(name))
                .map((name) => ({ entityId: safeEntityId, fileName: name }));
        } catch (error) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
    };

    /** 删掉不在「已知文件名」里的东西（含临时文件与缩略图孤儿）。`known` 形如 `entityId/fileName`。 */
    const clean = async (known) => {
        const keep = new Set(Array.isArray(known) ? known : []);
        let removed = 0;
        let entities;
        try {
            entities = await fsp.readdir(getDirectory(), { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT') return { removed: 0 };
            throw error;
        }
        for (const entry of entities) {
            if (!entry.isDirectory() || !parseEntityId(entry.name)) continue;
            const directory = artistDirectory(entry.name);
            let files;
            try {
                files = await fsp.readdir(directory);
            } catch {
                continue;
            }
            for (const name of files) {
                const isPhoto = FILE_NAME_PATTERN.test(name);
                const thumbnailOf = name.replace(/\.(256|512|1024)\.jpg$/, '');
                const keepKey = `${entry.name}/${isPhoto ? name : thumbnailOf}`;
                const isTemporary = name.endsWith('.tmp');
                if (!isTemporary && keep.has(keepKey)) continue;
                await fsp.rm(path.join(directory, name), { force: true });
                removed += 1;
            }
            // 空目录也一起收掉，避免「歌手删了、目录还在」。
            try {
                const remaining = await fsp.readdir(directory);
                if (remaining.length === 0) await fsp.rmdir(directory);
            } catch {
                // 目录刚好被别处用上就算，下一轮再收。
            }
        }
        return { removed };
    };

    const getOrCreateThumbnail = async (entityId, fileName, size) => {
        const parsed = parseFileName(fileName);
        if (!parsed) return null;
        const key = `${entityId}/${fileName}/${size}`;
        if (thumbnailJobs.has(key)) return thumbnailJobs.get(key);
        const job = (async () => {
            const thumbnailPath = thumbnailPathOf(entityId, fileName, size);
            try {
                const stat = await fsp.stat(thumbnailPath);
                if (stat.isFile() && stat.size > 0) return { dataPath: thumbnailPath, size: stat.size, mimeType: 'image/jpeg' };
            } catch (error) {
                if (error?.code !== 'ENOENT') throw error;
            }
            const source = await fsp.readFile(filePathOf(entityId, fileName));
            const thumbnail = await createThumbnail(source, size);
            if (!thumbnail) return null;
            await fsp.writeFile(thumbnailPath, thumbnail.data);
            return { dataPath: thumbnailPath, size: thumbnail.data.byteLength, mimeType: thumbnail.mimeType };
        })().finally(() => thumbnailJobs.delete(key));
        thumbnailJobs.set(key, job);
        return job;
    };

    /**
   * 协议分支：`folia-cover://artist/<entityId>/<fileName>?size=N`。
   * 路径在 URL 里而不是靠主进程查库，这样主进程不需要知道 Dexie 里有什么。
   */
    const resolveRequest = async (url) => {
        const segments = url.pathname.replace(/^\//, '').split('/').filter(Boolean);
        if (segments.length !== 2) return null;
        const entityId = parseEntityId(decodeURIComponent(segments[0]));
        const parsed = parseFileName(decodeURIComponent(segments[1]));
        if (!entityId || !parsed) return null;
        const requestedSize = parseThumbnailSize(url);
        const dataPath = requestedSize
            ? (await getOrCreateThumbnail(entityId, parsed.fileName, requestedSize).catch(() => null))?.dataPath
        || filePathOf(entityId, parsed.fileName)
            : filePathOf(entityId, parsed.fileName);
        try {
            const stat = await fsp.stat(dataPath);
            if (!stat.isFile()) return null;
            return {
                dataPath,
                size: stat.size,
                mimeType: requestedSize ? 'image/jpeg' : parsed.mimeType,
            };
        } catch (error) {
            if (error?.code === 'ENOENT') return null;
            throw error;
        }
    };

    return { write, remove, list, clean, resolveRequest, getArtistDirectory: artistDirectory };
}

module.exports = {
    ARTIST_IMAGE_DIRECTORY_NAME: 'artist-images',
    MAX_LONGEST_EDGE,
    MIN_SHORTEST_EDGE,
    MAX_BYTES,
    MAX_PER_ARTIST,
    IMMUTABLE_HEADERS,
    createArtistImageStore,
    getArtistImageDirectory,
    parseEntityId,
    parseFileName,
    sniffImageMime,
    pathToFileURL,
};
