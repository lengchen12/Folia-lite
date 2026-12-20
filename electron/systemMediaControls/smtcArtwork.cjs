'use strict';

// electron/systemMediaControls/smtcArtwork.cjs
// 交给 Windows SMTC 的封面在主进程这一侧的校验（#1506）：只收页面已经读好、按挡位缩好的字节；主进程不出网、
// 不解码。和 MPRIS 的（electron/hifi/mpris/mprisIpc.cjs）分开：SMTC 不看 Content-Type，按文件头认图，
// 读的一方（系统浮窗、Wallpaper Engine）只保证认 JPEG、PNG、BMP、GIF，别的格式由页面解开重编码，解不开就不交。

/** 交给 SMTC 的封面最大字节数。 */
const MAX_ARTWORK_BYTES = 16 * 1024 * 1024;

/** 按文件头认图：'jpeg' | 'png' | 'gif' | 'bmp' | 'webp' | null。 */
const sniffImageType = (bytes) => {
    if (!bytes || bytes.length < 12) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'gif';
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp';
    const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
    if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';
    return null;
};

/** 读的一方都认、可以原样交的格式。 */
const PASSTHROUGH_TYPES = new Set(['jpeg', 'png', 'gif', 'bmp']);

/**
 * 页面交来的封面：{ bytes }（页面读好、缩好的，必须是 JPEG / PNG / GIF / BMP，按文件头认，不看 mimeType）。
 * 别的（包括读不到时交来的 http(s) 原址）都是 null：主进程不下载图片。
 */
const validateSmtcArtwork = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (value.bytes instanceof Uint8Array) {
        if (value.bytes.byteLength === 0 || value.bytes.byteLength > MAX_ARTWORK_BYTES) return null;
        const bytes = Buffer.from(value.bytes.buffer, value.bytes.byteOffset, value.bytes.byteLength);
        return PASSTHROUGH_TYPES.has(sniffImageType(bytes)) ? { bytes } : null;
    }
    return null;
};

module.exports = {
    MAX_ARTWORK_BYTES,
    sniffImageType,
    validateSmtcArtwork,
};
