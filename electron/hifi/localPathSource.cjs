// electron/hifi/localPathSource.cjs
//
// 「让 mpv 自己读文件」这一路的形状定义与校验。
//
// 上游的 HiFi 只有两种源（见 hifiIpc.cjs 的 normalizeSource）：
//   - 本地文件 → { kind: 'local', sourceKey, size, mimeType, fileName }，字节由渲染进程经 IPC 供流
//   - 网盘     → { kind: 'navidrome', url }，地址交给 mpv，由它自己取
// 第二种的 seek 是 mpv 自己的 fseek，所以瞬时；第一种要整首重读。
//
// 这个模块把「第二种的模式」套到本地文件上：只多一种源形状 { kind: 'local-path', filePath }，
// 主进程校验通过后把它变成 file:// URL 交给 mpv。原有字节桥不动，作为回退留着。
//
// 2026-12 起已接线：hifiIpc.cjs 的 validateSource 在 local-path 分支调用 resolveLocalPathUrl，
// 校验不过就回 null，调用方回落字节桥。

const fsModule = require('fs');
const pathModule = require('path');
const { pathToFileURL } = require('url');

/** 源形状标记。和 'local' / 'navidrome' 并列，不替换任何一个。 */
const LOCAL_PATH_KIND = 'local-path';

/** 只用来兜底：路径长度上限足够任何真实文件。 */
const MAX_PATH_LENGTH = 4096;

const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0 && value.length <= MAX_PATH_LENGTH;

/**
 * 校验一个 { kind: 'local-path', filePath } 源。
 *
 * 只做「能不能安全地交给 mpv」这一件事，不做权限判断：
 * 返回 { filePath, size, fileName } 或 null。null 的含义是「这条路走不通，调用方回落字节桥」，
 * 不是错误——文件被移走、路径非法、指向目录，都算走不通。
 */
const resolveLocalPathSource = (source, { fs = fsModule } = {}) => {
    if (!source || typeof source !== 'object') return null;
    if (source.kind !== LOCAL_PATH_KIND) return null;
    const { filePath } = source;
    if (!isNonEmptyString(filePath)) return null;
    // 必须是绝对路径：相对路径的含义取决于进程的工作目录，交给 mpv 会变成「看运气」。
    if (!pathModule.isAbsolute(filePath)) return null;

    let stats;
    try {
        stats = fs.statSync(filePath);
    } catch {
        return null;
    }
    if (!stats || typeof stats.isFile !== 'function' || !stats.isFile()) return null;
    if (typeof stats.size !== 'number' || !Number.isFinite(stats.size) || stats.size <= 0) return null;

    return {
        filePath,
        size: stats.size,
        fileName: pathModule.basename(filePath),
    };
};

/**
 * 把已校验的绝对路径变成 mpv 能读的 file:// URL。
 *
 * 用 node:url 的 pathToFileURL 而不是手拼字符串：Windows 盘符、空格、`#`、`%`、中文字符
 * 全都要正确转义，手拼迟早错在某一首文件名上。
 */
const toFileUrl = (filePath) => pathToFileURL(filePath).href;

/**
 * 一步到位：校验 + 转 URL。走不通返回 null。
 */
const resolveLocalPathUrl = (source, options) => {
    const resolved = resolveLocalPathSource(source, options);
    return resolved ? { url: toFileUrl(resolved.filePath), size: resolved.size, fileName: resolved.fileName } : null;
};

module.exports = {
    LOCAL_PATH_KIND,
    resolveLocalPathSource,
    resolveLocalPathUrl,
    toFileUrl,
};
