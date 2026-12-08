// src/types/artistInfo.ts
// 歌手自己的内容：一段简介 + 若干张照片。与实体（local_library_entities 里的 artist 行）一对多，
// 用实体 id 做外键——实体 id 是 UUID、靠别名匹配跨扫描稳定，合并时走 mergedInto 软链。
//
// 为什么照片不塞进 local_artifacts：那张表是「平铺内容寻址 blob」（<hex>.bin），
// 而歌手照片要的是「每歌手一个子目录、原图直接是 jpg/png、用户能自己拿去用」。
// 两套磁盘布局混在一张表里，清理逻辑会分叉。

/** 简介是谁写的。手动写过的，AI 不许静默覆盖（同歌词「写库产物永不被扫描覆盖」的纪律）。 */
export type ArtistBioOrigin = 'manual' | 'ai' | 'import';

/** 一个歌手一段简介：正文是纯文本，段落之间空行。 */
export interface ArtistProfile {
    /** = 歌手实体 id */
    id: string;
    /** 纯文本正文（段落用空行分隔）。空串等于没有简介。 */
    bio: string;
    bioOrigin: ArtistBioOrigin;
    /** 最后写入时间 */
    updatedAt: number;
    /** 生成时用的语言（'zh-CN' 等）；手动写的可以没有 */
    language?: string;
    /** AI 生成时记下模型与提示词指纹，用来判断「同一条提示词不必再花钱」 */
    model?: string;
    promptFingerprint?: string;
    generatedAt?: number;
}

/** 照片从哪来。'ai-search' 是联网检索后用户勾选的（需授权的新出网通道）。 */
export type ArtistPhotoOrigin = 'user' | 'ai-search' | 'import';

/** 一张歌手照片。文件在 data/artist-images/<entityId>/ 下，行里只记相对路径与尺寸。 */
export interface ArtistPhoto {
    id: string;
    entityId: string;
    /** 相对 data 根目录，如 artist-images/<entityId>/<sha1>.jpg */
    file: string;
    mimeType: 'image/jpeg' | 'image/png';
    width: number;
    height: number;
    bytes: number;
    origin: ArtistPhotoOrigin;
    createdAt: number;
    /** 用户指定的主图：随机取图时优先它 */
    pinned?: boolean;
    /** 检索来源的署名与页面地址（AI 搜图必填） */
    credit?: string;
    sourceUrl?: string;
    /** 原图长边超过 ARTIST_PHOTO_MAX_EDGE 时落盘降采样过，这里是降采样前的尺寸 */
    originalWidth?: number;
    originalHeight?: number;
}

/** 落盘约束：短边不低于这个值（糊图不进库），长边超过则降采样。 */
export const ARTIST_PHOTO_MIN_EDGE = 400;
export const ARTIST_PHOTO_MAX_EDGE = 2048;
export const ARTIST_PHOTO_MAX_BYTES = 12 * 1024 * 1024;
/** 一个歌手最多留几张；超了拒绝并提示，不静默丢弃。 */
export const ARTIST_PHOTO_MAX_PER_ARTIST = 24;
/** 简介摘要给卡片副标题用，按字符截断。 */
export const ARTIST_BIO_SUMMARY_CHARS = 60;

/** 主进程落盘时回给渲染层的最小信息。 */
export interface ArtistPhotoWriteResult {
    file: string;
    width: number;
    height: number;
    bytes: number;
    mimeType: 'image/jpeg' | 'image/png';
    originalWidth?: number;
    originalHeight?: number;
}
