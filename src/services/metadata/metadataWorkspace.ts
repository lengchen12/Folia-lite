import type { LocalPlaylist, LocalSong } from '../../types';
import { getLocalSongs } from '../db';
import { buildCanonicalLocalSongIdIndex, getLocalPlaylists } from '../localPlaylistService';
import { getLocalCoverAssetUrl } from '../localCoverAssetUrl';
import { collectSongRatings, type SongRating } from '../songRating';
import { detectSongDuplicates } from '../library/songDuplicates';
import { readLocalSongLyricInventory } from '../../utils/lyrics/localSongLyricInventory';
import { looksMojibake, looksTraditional } from './tagScript';
import { normalizeSearchText, tokenizeSearchQuery } from '../../library/search/searchLocalLibrary';
import { matchedInstrumentalGenre } from '../instrumentalGenres';
import { useLyricSettingsStore } from '../../stores/useLyricSettingsStore';
import { getStoredJson, setStoredJson } from '../../stores/storagePrimitives';
import {
    audioQualityInfoOf,
    bitrateBpsOf,
    DSD_SAMPLE_RATE_FLOOR,
    formatOf,
    losslessOf,
    type AudioQualityTier,
} from '../../utils/audioQuality';

// src/services/metadata/metadataWorkspace.ts
// 元数据工作台的数据模型：一次读库，之后全是纯函数。
//
// 为什么不在组件里现算：筛选项（歌单/歌手/年份）、排序、问题判定都要和「同一批行」保持一致，
// 放在一个地方才有一个口径；组件只负责画，不负责解释「什么算缺元数据」。
//
// 三态歌词共用 `readLocalSongLyricInventory` 一份判断（和歌词工作台第一步同一口径）：
//   system  <- 应用数据库（upload 槽位，本工作台/工作台写回的那份）
//   sidecar <- 外挂侧车镜像（`localSidecarLyricsContent`，扫描时独立记录）
//   embedded<- 文件内嵌（标签里的那份，与上面两者互不覆盖）
export type MetadataLyricsState = {
    /** 应用数据库：我们写回 local_music 的那份。 */
    library: boolean;
    /** 文件内嵌：标签里的那份（ID3 USLT / Vorbis LYRICS…）。 */
    embedded: boolean;
    /** 外挂侧车：文件夹里跟着音频的那份。 */
    sidecar: boolean;
};

export type MetadataArtifacts = {
    cover: boolean;
    lyrics: boolean;
    stems: boolean;
};

/** 一首歌命中的毛病。行的 `issues` 是这一组的有序子集（顺序即展示顺序）。 */
export type MetadataIssueKind =
    | 'no-cover'
    | 'cover-small'
    | 'album-cover-mismatch'
    | 'artist-unsplit'
    | 'duplicate'
    | 'artist-variant'
    | 'no-lyrics'
    | 'lyrics-untimed'
    | 'system-outdated'
    | 'lossy-audio'
    | 'fake-lossless'
    | 'short-track'
    | 'mojibake-tags'
    | 'traditional-tags'
    | 'no-title'
    | 'no-artist'
    | 'no-album'
    | 'no-year';

export const METADATA_ISSUE_KINDS: readonly MetadataIssueKind[] = [
    'no-cover',
    'cover-small',
    'album-cover-mismatch',
    'artist-unsplit',
    'duplicate',
    'artist-variant',
    'no-lyrics',
    'lyrics-untimed',
    'system-outdated',
    'lossy-audio',
    'fake-lossless',
    'short-track',
    'mojibake-tags',
    'traditional-tags',
    'no-title',
    'no-artist',
    'no-album',
    'no-year',
];

/** 下拉里的「一项」：单类毛病，或者「关键元数据缺失」这种一组 / 按评级与音质的组合项。 */
export type MetadataIssueFilter = 'all' | 'high-rated-low-quality' | 'key-missing' | MetadataIssueKind;

export const METADATA_ISSUE_FILTERS: readonly MetadataIssueFilter[] = [
    'all',
    'high-rated-low-quality',
    'no-cover',
    'cover-small',
    'album-cover-mismatch',
    'artist-unsplit',
    'duplicate',
    'artist-variant',
    'no-lyrics',
    'lyrics-untimed',
    'system-outdated',
    'lossy-audio',
    'fake-lossless',
    'short-track',
    'mojibake-tags',
    'traditional-tags',
    'key-missing',
];

/**
 * 关系型分组：这几类是同一首歌的多个版本、或同一专辑/歌手的几首歌互相矛盾，按关系成组。
 * 其余问题不按关系聚合，统一按专辑分组（`album`）。
 */
export type MetadataGroupedIssueKind = 'album-cover-mismatch' | 'artist-variant' | 'duplicate';

export type MetadataGroupKind = MetadataGroupedIssueKind | 'album';

export const METADATA_GROUPED_ISSUE_KINDS: readonly MetadataGroupedIssueKind[] = [
    'album-cover-mismatch',
    'artist-variant',
    'duplicate',
];

/** 「关键元数据缺失」包含的四项：用户点名要看的那几样。 */
const KEY_METADATA_ISSUES: readonly MetadataIssueKind[] = ['no-title', 'no-artist', 'no-album', 'no-year'];

export type MetadataSortId = 'issues' | 'recent' | 'artist' | 'title' | 'year';

export const METADATA_SORTS: readonly MetadataSortId[] = ['issues', 'recent', 'artist', 'title', 'year'];

export type MetadataFilters = {
    /** 空字符串 / null = 不限。歌单按 songIds 命中。 */
    playlistId?: string | null;
    /** 空字符串 / null = 不限；精确匹配 `importedMetadata.artistNames` 里的某一个。 */
    artist?: string | null;
    /** null = 不限；0 = 「没有年份」。 */
    year?: number | null;
};

export type MetadataRow = {
    songId: string;
    title: string;
    artists: string[];
    artistDisplay: string;
    /** 文件格式（FLAC / MP3 …），取文件名后缀，没有才退到标签里的 codec。 */
    format: string | null;
    /** 文件字节数；老记录可能没有。 */
    fileSizeBytes: number | null;
    /** 文件路径；只给重复检测判断「同一路径」用，手工构造的行可以缺省。 */
    filePath?: string | null;
    /** 文件名；只给重复检测在标题为空时回退用。 */
    fileName?: string | null;
    /** 扫描时写入的元数据指纹；只给重复检测用。 */
    identityKey?: string | null;
    /** 疑似重复：同组里另外还有几首（0 = 不重复）。 */
    duplicateCount: number;
    /** 同一歌手的其它写法（不含自己）。 */
    artistVariants: string[];
    album: string | null;
    year: number | null;
    comment: string | null;
    /** 文件标签里的流派，原样保留；老记录（版本 13 及之前）是空数组。 */
    genres: string[];
    /** 命中设置里「纯音乐」名单的那条流派；null = 不是纯音乐。面板据此标出「不找歌词」的原因。 */
    instrumentalGenre: string | null;
    /** 实际码率（kbps），优先标签值，没有就按体积/时长折算；null = 算不出来。 */
    bitrateKbps: number | null;
    /** 是否无损；null = 既没有标签也没有可认的后缀，不猜。 */
    lossless: boolean | null;
    /** 音质档位（`audioQuality.ts` 的统一口径；工作台「音质」列原样显示，含 unknown）。 */
    qualityTier: AudioQualityTier;
    /** tooltip 规格串（`FLAC · 24bit · 192kHz · 4.8Mbps`）；判不出来时是空串。 */
    qualitySpec: string;
    /** 用户评级（1–5 心，来自内置评级歌单）；null = 没评过级。 */
    rating: SongRating | null;
    durationMs: number;
    addedAt: number;
    /** "最近入库或修改"的排序键：入库时间和文件修改时间取较新的一个。 */
    modifiedAt: number;
    coverUrl: string | null;
    coverAssetId: string | null;
    lyrics: MetadataLyricsState;
    /** 写库之后内嵌/外挂又变过：逐字稿可能已经对不上。 */
    lyricsOutdated: boolean;
    artifacts: MetadataArtifacts;
    issues: MetadataIssueKind[];
};

/** 封面尺寸：`null` 表示量过但拿不到（不是「没量过」）。 */
export type CoverSize = { width: number; height: number } | null;

export type CoverSizeMap = Record<string, CoverSize>;

const COVER_SIZE_CACHE_KEY = 'metadata_cover_sizes_v1';

/** 小于这个边长就算「封面不够看」：流媒体与本地封面墙都在这个量级往上。 */
export const SMALL_COVER_EDGE = 500;

/**
 * 艺术家名里出现这些分隔符，却只被当成一个人 —— 多半是标签里写着 `A / B` 而我们没拆开。
 * 只认真正的分隔习惯，不把名字自带的点（`Mr.`、`No.1`）算进去。
 */
const ARTIST_SPLIT_MARKER = /[,，、;；/&＋+]|\s(?:feat|ft)\.?\s/i;

const trimmed = (value: string | undefined | null): string => (value ?? '').trim();

const nonEmpty = (value: string | undefined | null): string | null => {
    const text = trimmed(value);
    return text ? text : null;
};

/** 一首歌的艺术家：内嵌标签里的名字列表；空数组表示标签里根本没有。 */
export const artistsOf = (song: LocalSong): string[] => (
    song.importedMetadata.artistNames.map(name => name.trim()).filter(Boolean)
);

export const artistDisplayOf = (song: LocalSong): string => artistsOf(song).join(' / ');

export const lyricsStateOf = (song: LocalSong): MetadataLyricsState => {
    // 三个来源各自独立：`localLyricsContent` 这个播放槽位一次只能装一份，外挂与写库共用它
    // 会导致「上传之后外挂的灯灭掉」。外挂改看扫描留下的镜像字段，和歌词工作台同一套判断。
    const inventory = readLocalSongLyricInventory(song);
    return {
        library: inventory.system !== undefined,
        embedded: inventory.embedded !== undefined,
        sidecar: inventory.sidecar !== undefined,
    };
};

const artifactsOf = (song: LocalSong): MetadataArtifacts => ({
    cover: !!song.localCoverAssetId,
    lyrics: !!song.localLyricsAssetId,
    stems: !!song.localStemsAssetId,
});

/** 有歌词文本但没有可用时间轴：以后没必要为这种歌再跑一次识别，直接对齐即可。 */
const lyricsAreUntimed = (song: LocalSong): boolean => {
    const content = song.localLyricsContent ?? song.embeddedLyricsContent ?? '';
    if (!content.trim()) return false;
    // 时间戳只认行首的 [mm:ss] / [mm:ss.xx]；有任意一行就算有时间轴。
    return !/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(content);
};

/**
 * 写库（逐字稿）之后，内嵌 / 外挂歌词又变过：逐字时间轴是按旧文本对齐的，可能已经对不上。
 *
 * 只报「知道时间」的情况：缺任一时间戳都算未知，不报。老记录没有这些字段，下一次扫描
 * 只补基线、不补时间戳（理由见 `LocalSong.localSidecarLyricsChangedAt` 的注释），所以这里
 * 宁可不报，也不给升级后的整库撒假问题。
 */
const lyricsOutdated = (song: LocalSong): boolean => {
    const ingestedAt = song.localLyricsIngestedAt;
    if (typeof ingestedAt !== 'number') return false;
    // 没有写库产物就没有「逐字稿过期」可言；外挂/内嵌自己就是播放源时也不存在对齐产物。
    if (song.localLyricsOrigin !== 'upload' || !song.localLyricsContent) return false;
    const changedAt = Math.max(song.localSidecarLyricsChangedAt ?? 0, song.embeddedLyricsChangedAt ?? 0);
    return changedAt > ingestedAt;
};

export const genreListOf = (song: LocalSong): string[] => (
    (song.genres ?? []).map(genre => trimmed(genre)).filter(Boolean)
);

/**
 * 这首歌命中的「纯音乐」流派标记；没有命中就是 null。
 *
 * 判断与「找歌词」按钮共用 `matchedInstrumentalGenre`，所以面板上写着「Soundtrack，不找歌词」
 * 的歌，点下去一定不会去问模型。
 */
export const instrumentalGenreOf = (
    song: LocalSong,
    markers: readonly string[] = useLyricSettingsStore.getState().instrumentalGenres,
): string | null => matchedInstrumentalGenre(genreListOf(song), markers);

/**
 * 「假无损」的三条判据：无损的皮，装的是有损的肉。每一条都要有实测值才成立——
 * 少给一条就只按已知的那条判，什么都不给就什么都不报。
 */
/**
 * 16 bit / 44.1 kHz 立体声的 FLAC 大约 700–1000 kbps，128–320 kbps 的 mp3 转成 flac 会落在 320 上下。
 * 低于 320 kbps 的无损只可能是极端安静的独奏或单声道，所以这一条只标「疑似」，不当作结论。
 */
export const FAKE_LOSSLESS_MAX_BITRATE_BPS = 320_000;
export const FAKE_LOSSLESS_MIN_SAMPLE_RATE = 44_100;
export const FAKE_LOSSLESS_MIN_BITS = 16;
/** 短于这个长度按「试听片段 / 残track」处理。 */
export const SHORT_TRACK_MS = 30_000;

/** 无损但码率/采样率/位深露怯：判定为「假无损」。没有实测值就不猜。 */
export const looksFakeLossless = (song: LocalSong): boolean => {
    const bitrate = bitrateBpsOf(song);
    if (bitrate !== null && bitrate < FAKE_LOSSLESS_MAX_BITRATE_BPS) return true;
    const sampleRate = song.audioFormat?.sampleRate;
    if (typeof sampleRate === 'number' && sampleRate > 0 && sampleRate < DSD_SAMPLE_RATE_FLOOR) {
        if (sampleRate < FAKE_LOSSLESS_MIN_SAMPLE_RATE) return true;
        const bits = song.audioFormat?.bitsPerSample;
        if (typeof bits === 'number' && bits > 0 && bits < FAKE_LOSSLESS_MIN_BITS) return true;
    }
    return false;
};

/**
 * 参与「书写系统体检」的标签文本：标题、艺术家、专辑、流派。
 * 文件名不进来——它是磁盘上的事实，用户改不了，报乱码也没地方修。
 */
const tagTextOf = (song: LocalSong): string => [
    trimmed(song.title),
    ...artistsOf(song),
    nonEmpty(song.importedMetadata.albumName) ?? '',
    ...genreListOf(song),
].filter(Boolean).join('\n');

/** 歌词文本：三份来源（写库 / 外挂 / 内嵌）的正文与译文都算。 */
const lyricTextOf = (song: LocalSong): string => {
    const inventory = readLocalSongLyricInventory(song);
    return Object.values(inventory)
        .flatMap(entry => [entry.content ?? '', entry.translation ?? ''])
        .filter(Boolean)
        .join('\n');
};

/**
 * 一首歌的毛病清单。封面尺寸来自 `coverSizes`：没量过的封面不判 `cover-small`，
 * 因为「看起来小」只能靠解码确认，猜会制造假问题。
 *
 * 流派命中「纯音乐」名单的歌不报 `no-lyrics`：它本来就没有词，报出来只是让用户去关掉一条假问题。
 *
 * 音质三条（`lossy-audio` / `fake-lossless` / `short-track`）都只在事实够用时才报：
 * 没有标签也没有可认后缀的老记录不会因为「不知道」被判成有损。
 */
export const issuesOf = (
    song: LocalSong,
    coverSizes: CoverSizeMap = {},
    instrumentalMarkers?: readonly string[],
): MetadataIssueKind[] => {
    const issues: MetadataIssueKind[] = [];
    const artists = artistsOf(song);
    const title = trimmed(song.title);
    const album = nonEmpty(song.importedMetadata.albumName);
    const year = typeof song.releaseYear === 'number' && song.releaseYear > 0 ? song.releaseYear : null;

    if (!song.localCoverAssetId) {
        issues.push('no-cover');
    } else {
        const size = coverSizes[song.localCoverAssetId];
        if (size && (size.width < SMALL_COVER_EDGE || size.height < SMALL_COVER_EDGE)) {
            issues.push('cover-small');
        }
    }
    // 只有一个名字，但名字里还有分隔符：拆得出来的都没拆。
    if (artists.length === 1 && ARTIST_SPLIT_MARKER.test(artists[0])) {
        issues.push('artist-unsplit');
    }
    const lyrics = lyricsStateOf(song);
    if (!lyrics.library && !lyrics.embedded && !lyrics.sidecar) {
        // 纯音乐没有词是应该的：这一条不报，否则曲库里每首配乐都挂着一个假问题。
        if (!matchedInstrumentalGenre(genreListOf(song), instrumentalMarkers ?? useLyricSettingsStore.getState().instrumentalGenres)) {
            issues.push('no-lyrics');
        }
    } else {
        if (lyricsAreUntimed(song)) issues.push('lyrics-untimed');
        // 过期和「没有时间轴」是两件事：逐字稿通常有时间轴，但内嵌/外挂换了文本之后照样要重做。
        if (lyricsOutdated(song)) issues.push('system-outdated');
    }
    if (!title || song.importedMetadata.titleSource === 'filename') issues.push('no-title');
    if (artists.length === 0) issues.push('no-artist');
    if (!album) issues.push('no-album');
    if (!year) issues.push('no-year');

    const lossless = losslessOf(song);
    if (lossless === false) issues.push('lossy-audio');
    if (lossless === true && looksFakeLossless(song)) issues.push('fake-lossless');
    const duration = Number.isFinite(song.duration) ? song.duration : 0;
    if (duration > 0 && duration < SHORT_TRACK_MS) issues.push('short-track');

    const tagText = tagTextOf(song);
    if (looksMojibake(tagText)) issues.push('mojibake-tags');
    // 用户口径：标签 + 歌词合起来超过 10% 是繁体字，就当整首是繁体。
    if (looksTraditional(`${tagText}\n${lyricTextOf(song)}`)) issues.push('traditional-tags');

    return issues;
};

export const rowOf = (
    song: LocalSong,
    coverSizes: CoverSizeMap = {},
    rating: SongRating | null = null,
): MetadataRow => {
    const quality = audioQualityInfoOf(song);
    const addedAt = Number.isFinite(song.addedAt) ? song.addedAt : 0;
    const fileLastModified = typeof song.fileLastModified === 'number' && Number.isFinite(song.fileLastModified)
        ? song.fileLastModified
        : 0;
    return {
        songId: song.id,
        title: trimmed(song.title) || song.fileName,
        artists: artistsOf(song),
        artistDisplay: artistDisplayOf(song),
        format: formatOf(song),
        fileSizeBytes: Number.isFinite(song.fileSize) && song.fileSize > 0 ? song.fileSize : null,
        filePath: song.filePath,
        fileName: song.fileName,
        identityKey: song.identityKey ?? null,
        duplicateCount: 0,
        artistVariants: [],
        album: nonEmpty(song.importedMetadata.albumName),
        year: typeof song.releaseYear === 'number' && song.releaseYear > 0 ? song.releaseYear : null,
        comment: nonEmpty(song.importedMetadata.comment),
        genres: genreListOf(song),
        instrumentalGenre: instrumentalGenreOf(song),
        bitrateKbps: (() => {
            const bps = bitrateBpsOf(song);
            return bps === null ? null : Math.round(bps / 1000);
        })(),
        lossless: losslessOf(song),
        qualityTier: quality.tier,
        qualitySpec: quality.spec,
        rating,
        durationMs: Number.isFinite(song.duration) ? song.duration : 0,
        addedAt,
        modifiedAt: Math.max(addedAt, fileLastModified),
        coverUrl: getLocalCoverAssetUrl(song.localCoverAssetId, 96),
        coverAssetId: song.localCoverAssetId ?? null,
        lyrics: lyricsStateOf(song),
        lyricsOutdated: lyricsOutdated(song),
        artifacts: artifactsOf(song),
        issues: issuesOf(song, coverSizes),
    };
};

export { bitrateBpsOf, formatOf, losslessOf };

/** 文件大小：按 MB 给一位小数，不到 1 MB 的给 KB。 */
export const fileSizeLabel = (bytes: number | null): string | null => {
    if (!bytes || bytes <= 0) return null;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/** 比对用归一化：NFKC、小写、去掉空白与标点 —— 「Hey Jude!」「hey jude」算同一首。 */
const normalizeForMatch = (text: string): string => (
    text.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, '')
);

const CJK_CHAR_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const LATIN_CHAR_PATTERN = /\p{Script=Latin}/u;

/**
 * 问题分组的组名排序：特殊符号最先，其次英文 A-Z，再其次中文按拼音 a-z。
 * 没名字（例如无专辑）放最后；同档里忽略大小写与重音，数字按数值比较。
 */
export const compareIssueGroupTitle = (a: string, b: string): number => {
    const bucketOf = (text: string): number => {
        const first = Array.from(text.trim())[0];
        if (!first) return 3;
        if (CJK_CHAR_PATTERN.test(first)) return 2;
        if (LATIN_CHAR_PATTERN.test(first)) return 1;
        return 0;
    };
    const aBucket = bucketOf(a);
    const bBucket = bucketOf(b);
    if (aBucket !== bBucket) return aBucket - bBucket;
    if (aBucket === 3) return 0;
    const locale = aBucket === 2 ? 'zh-CN' : 'en';
    return a.localeCompare(b, locale, { sensitivity: 'base', numeric: true })
        || a.localeCompare(b, locale, { numeric: true })
        || (a < b ? -1 : a > b ? 1 : 0);
};

/**
 * 把工作台行缩成重复检测需要的字段。行本来就是 present 行（`loadMetadataWorkspace` 只读
 * `getLocalSongs()` 默认过滤 missing/merged），这里只补检测函数会读的元数据字段。
 */
const duplicateCandidateOf = (row: MetadataRow): LocalSong => ({
    id: row.songId,
    fileName: row.fileName ?? '',
    filePath: row.filePath ?? '',
    duration: row.durationMs,
    fileSize: row.fileSizeBytes ?? 0,
    mimeType: '',
    addedAt: row.addedAt,
    title: row.title,
    titleOrigin: 'import',
    importedMetadata: {
        title: row.title,
        titleSource: 'embedded',
        // 旧实现按 artistDisplay 比对；真实行两者一致，手工构造的行常只填 artistDisplay。
        artistNames: row.artistDisplay.trim()
            ? row.artistDisplay.split(/\s*\/\s*/).map(name => name.trim()).filter(Boolean)
            : row.artists,
        albumName: row.album ?? undefined,
    },
    identityKey: row.identityKey ?? undefined,
    localCoverAssetId: row.coverAssetId ?? undefined,
    localLyricsContent: row.lyrics.library ? 'present' : undefined,
    releaseYear: row.year ?? undefined,
    availability: 'present',
});

/**
 * 标「疑似重复」：复用歌曲库统一的重复检测（`detectSongDuplicates`），
 * 与「匹配旧歌曲」弹窗的重复规则保持一致，不在工作台另立一套。
 */
export const annotateDuplicates = (rows: MetadataRow[]): MetadataRow[] => {
    const clusters = duplicateClustersOf(rows);
    const counts = new Map<string, number>();
    for (const cluster of clusters) {
        for (const row of cluster) counts.set(row.songId, cluster.length - 1);
    }
    if (counts.size === 0) return rows;
    return rows.map(row => {
        const count = counts.get(row.songId);
        if (!count) return row;
        return { ...row, duplicateCount: count, issues: sortedIssues([...row.issues, 'duplicate']) };
    });
};

/** 复用 `detectSongDuplicates` 的连接分量，把歌 id 映射回工作台行；每组至少两首。 */
const duplicateClustersOf = (rows: MetadataRow[]): MetadataRow[][] => {
    if (rows.length < 2) return [];
    const rowsById = new Map(rows.map(row => [row.songId, row]));
    const detection = detectSongDuplicates(rows.map(duplicateCandidateOf), { limit: rows.length });
    const clusters: MetadataRow[][] = [];
    for (const group of detection.groups) {
        const members = group.songs
            .map(song => rowsById.get(song.id))
            .filter((row): row is MetadataRow => row !== undefined);
        if (members.length >= 2) clusters.push(members);
    }
    return clusters;
};

/**
 * 标「同一专辑的封面不一致」：专辑名归一化后相同、歌手集合也相同的一组歌，只要出现了两张以上
 * 不同的封面，这一组里带着封面的歌都标上。没封面的歌由 `no-cover` 单独管，这里不重复标。
 * 歌手集合也算进键里：「Greatest Hits」这类同名专辑分属不同歌手时，不应互相比较封面。
 */
const albumCoverGroupKey = (row: MetadataRow): string | null => {
    const albumKey = normalizeForMatch(row.album ?? '');
    if (!albumKey) return null;
    const artistsKey = row.artists
        .map(normalizeForMatch)
        .filter(Boolean)
        .sort()
        .join('|');
    return `${albumKey}\u0000${artistsKey}`;
};

export const annotateAlbumCoverMismatch = (rows: MetadataRow[]): MetadataRow[] => {
    const mismatched = new Set<string>();
    for (const bucket of albumCoverBucketsOf(rows).values()) {
        if (bucket.covers.size > 1) mismatched.add(bucket.albumKey);
    }
    if (mismatched.size === 0) return rows;
    return rows.map(row => {
        const albumKey = albumCoverGroupKey(row);
        if (albumKey === null || !row.coverAssetId || !mismatched.has(albumKey)) return row;
        return {
            ...row,
            issues: sortedIssues([...row.issues, 'album-cover-mismatch']),
        };
    });
};

type AlbumCoverBucket = {
    albumKey: string;
    rows: MetadataRow[];
    covers: Set<string>;
};

/** 把带封面的歌按「专辑+歌手集合」归桶，并记下桶里出现过哪些封面。 */
const albumCoverBucketsOf = (rows: MetadataRow[]): Map<string, AlbumCoverBucket> => {
    const buckets = new Map<string, AlbumCoverBucket>();
    for (const row of rows) {
        const albumKey = albumCoverGroupKey(row);
        if (albumKey === null || !row.coverAssetId) continue;
        const bucket = buckets.get(albumKey);
        if (bucket) {
            bucket.rows.push(row);
            bucket.covers.add(row.coverAssetId);
        } else {
            buckets.set(albumKey, { albumKey, rows: [row], covers: new Set([row.coverAssetId]) });
        }
    }
    return buckets;
};

/** 歌手名比对用归一化：NFKC、小写、去变音符号、只留字母与数字 —— `G.E.M.` 与 `GEM` 同一个。 */
const normalizeArtistName = (name: string): string => (
    name.normalize('NFKC').toLowerCase().normalize('NFD')
        .replace(/\p{Diacritic}+/gu, '')
        .replace(/[^\p{Letter}\p{Number}]+/gu, '')
);

/**
 * 标「歌手名多种写法」：把歌手名归一化后，同名字的不同拼写聚成一簇
 * （`Beyond` / `beyond` / `BEYOND`），另外名字互相包含的也算（`GEM 邓紫棋` 里的两个名字）。
 * 只做「疑似」提示，不改任何数据。
 */
export const annotateArtistVariants = (rows: MetadataRow[]): MetadataRow[] => {
    const clusters = artistVariantClustersOf(rows);
    const variantsByRaw = new Map<string, string[]>();
    for (const cluster of clusters) {
        for (const name of cluster.names) variantsByRaw.set(name, cluster.names.filter(other => other !== name));
    }
    if (variantsByRaw.size === 0) return rows;
    return rows.map(row => {
        const variants = new Set<string>();
        for (const name of row.artists) {
            for (const other of variantsByRaw.get(name) ?? []) variants.add(other);
        }
        if (variants.size === 0) return row;
        return {
            ...row,
            artistVariants: [...variants].sort((a, b) => a.localeCompare(b)),
            issues: sortedIssues([...row.issues, 'artist-variant']),
        };
    });
};

type ArtistVariantCluster = { key: string; names: string[] };

/** 把同一歌手的多种写法（大小写、变音、互相包含）聚成簇；每簇至少两种写法。 */
const artistVariantClustersOf = (rows: MetadataRow[]): ArtistVariantCluster[] => {
    const spellings = new Map<string, Set<string>>();
    for (const row of rows) {
        for (const name of row.artists) {
            const key = normalizeArtistName(name);
            if (!key) continue;
            const set = spellings.get(key);
            if (set) set.add(name);
            else spellings.set(key, new Set([name]));
        }
    }
    const keys = [...spellings.keys()];
    const parent = new Map<string, string>(keys.map(key => [key, key]));
    const find = (key: string): string => {
        let cur = key;
        while (parent.get(cur) !== cur) cur = parent.get(cur) as string;
        return cur;
    };
    const union = (a: string, b: string) => {
        const rootA = find(a);
        const rootB = find(b);
        if (rootA !== rootB) parent.set(rootA, rootB);
    };
    for (let i = 0; i < keys.length; i += 1) {
        for (let j = i + 1; j < keys.length; j += 1) {
            const a = keys[i];
            const b = keys[j];
            const shortKey = a.length <= b.length ? a : b;
            const longKey = a.length <= b.length ? b : a;
            if (shortKey.length >= 2 && longKey.includes(shortKey)) union(a, b);
        }
    }
    const clusters = new Map<string, Set<string>>();
    for (const key of keys) {
        const root = find(key);
        const set = clusters.get(root);
        if (set) {
            for (const raw of spellings.get(key) ?? []) set.add(raw);
        } else {
            clusters.set(root, new Set(spellings.get(key) ?? []));
        }
    }
    const result: ArtistVariantCluster[] = [];
    for (const cluster of clusters.values()) {
        if (cluster.size < 2) continue;
        const names = [...cluster].sort(compareIssueGroupTitle);
        result.push({ key: names.map(normalizeArtistName).filter(Boolean).sort().join('\u0000'), names });
    }
    return result;
};

export type MetadataWorkspaceData = {    rows: MetadataRow[];
    playlists: LocalPlaylist[];
};

/**
 * 歌单里的评级 → 每首歌的评级。评级歌单里存的是 canonical id，重复导入留下的副本 id
 * 也要能读到同一档（与 `localFavorites.ts` 共用同一套换算）。
 */
export const metadataRatingsOf = (
    songs: LocalSong[],
    playlists: readonly LocalPlaylist[],
): Map<string, SongRating> => {
    const ratings = new Map(collectSongRatings(playlists));
    buildCanonicalLocalSongIdIndex(songs).forEach((canonicalId, songId) => {
        const rating = ratings.get(canonicalId);
        if (rating !== undefined && !ratings.has(songId)) ratings.set(songId, rating);
    });
    return ratings;
};

/** 读一次库，返回工作台需要的全部行与歌单（组件只读这一个结果）。 */
export const loadMetadataWorkspace = async (): Promise<MetadataWorkspaceData> => {
    const [songs, playlists] = await Promise.all([getLocalSongs(), getLocalPlaylists()]);
    const coverSizes = readCoverSizes();
    const ratings = metadataRatingsOf(songs, playlists);
    return {
        rows: annotateAlbumCoverMismatch(
            annotateArtistVariants(annotateDuplicates(songs.map(song => rowOf(
                song,
                coverSizes,
                ratings.get(song.id) ?? null,
            )))),
        ),
        playlists: playlists.filter(playlist => playlist.songIds.length > 0),
    };
};

/** 封面尺寸变了之后重算「问题」：尺寸只影响 `cover-small`，不必重读库。 */
export const applyCoverSizes = (rows: MetadataRow[], coverSizes: CoverSizeMap): MetadataRow[] => (
    rows.map(row => {
        const size = row.coverAssetId ? coverSizes[row.coverAssetId] : undefined;
        const small = !!size && (size.width < SMALL_COVER_EDGE || size.height < SMALL_COVER_EDGE);
        const has = row.issues.includes('cover-small');
        if (small === has) return row;
        const next: MetadataIssueKind[] = row.issues.filter(issue => issue !== 'cover-small');
        if (small) next.push('cover-small');
        return { ...row, issues: next };
    })
);

/** 问题的展示顺序固定（也用于「问题多」的排序），不随判定顺序变。 */
const issueRank = (kind: MetadataIssueKind): number => METADATA_ISSUE_KINDS.indexOf(kind);

const sortedIssues = (issues: MetadataIssueKind[]): MetadataIssueKind[] => (
    [...new Set(issues)].sort((a, b) => issueRank(a) - issueRank(b))
);

/** 音质徽标最高档（CD++）；组合筛要看「低于最高档」，不能只排除最高档而把未知算进来。 */
const QUALITY_TIERS_BELOW_HIGHEST: readonly AudioQualityTier[] = [
    'cd-plus',
    'cd',
    'lossy-plus',
    'lossy',
    'lossy-minus',
];

/** 高评分低音质：评级 4 星及以上，且音质档位低于最高档（未知音质不算「低」）。 */
export const isHighRatedLowQuality = (row: Pick<MetadataRow, 'rating' | 'qualityTier'>): boolean => (
    row.rating !== null
    && row.rating >= 4
    && QUALITY_TIERS_BELOW_HIGHEST.includes(row.qualityTier)
);

/**
 * 一行是否命中某个下拉项。`key-missing` 是「四项缺任意一项」的组合项；
 * `high-rated-low-quality` 是评级与音质档位的组合项（不看 `row.issues`）。
 */
export const matchesIssueFilter = (row: MetadataRow, filter: MetadataIssueFilter): boolean => {
    if (filter === 'all') return row.issues.length > 0;
    if (filter === 'high-rated-low-quality') return isHighRatedLowQuality(row);
    if (filter === 'key-missing') return KEY_METADATA_ISSUES.some(kind => row.issues.includes(kind));
    return row.issues.includes(filter);
};

const matchesFilters = (row: MetadataRow, filters: MetadataFilters, playlistSongIds: Set<string> | null): boolean => {
    if (filters.playlistId) {
        if (!playlistSongIds || !playlistSongIds.has(row.songId)) return false;
    }
    if (filters.artist) {
        if (!row.artists.includes(filters.artist)) return false;
    }
    if (typeof filters.year === 'number') {
        // year = 0 是「没有年份」这一档，和「不限」区分开。
        if (filters.year === 0 ? row.year !== null : row.year !== filters.year) return false;
    }
    return true;
};

// `numeric: true` 让「第 2 首」排在「第 10 首」前面：曲名里的序号按数值比，不按字符逐位比。
const compareText = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

const compareRows = (sort: MetadataSortId) => (a: MetadataRow, b: MetadataRow): number => {
    switch (sort) {
        case 'recent':
            return b.modifiedAt - a.modifiedAt || compareText(a.title, b.title);
        case 'artist':
            return compareText(a.artistDisplay, b.artistDisplay)
                || compareText(a.album ?? '', b.album ?? '')
                || (a.year ?? 0) - (b.year ?? 0)
                || compareText(a.title, b.title);
        case 'title':
            return compareText(a.title, b.title);
        case 'year':
            return (b.year ?? 0) - (a.year ?? 0) || compareText(a.artistDisplay, b.artistDisplay) || compareText(a.title, b.title);
        case 'issues':
        default:
            // 默认排序：毛病多的先出来 —— 工作台是用来修的，不是用来欣赏的。
            return b.issues.length - a.issues.length
                || compareText(a.artistDisplay, b.artistDisplay)
                || compareText(a.title, b.title);
    }
};

/** 筛选 + 排序。`playlists` 只在按歌单筛时用得上。 */
export const selectMetadataRows = (
    rows: MetadataRow[],
    filters: MetadataFilters,
    sort: MetadataSortId,
    playlists: LocalPlaylist[] = [],
): MetadataRow[] => {
    const playlistSongIds = filters.playlistId
        ? new Set(playlists.find(playlist => playlist.id === filters.playlistId)?.songIds ?? [])
        : null;
    return rows
        .filter(row => matchesFilters(row, filters, playlistSongIds))
        .sort(compareRows(sort));
};

/** 筛查页：先按毛病项过滤，再按同一套排序。 */
export const selectIssueRows = (
    rows: MetadataRow[],
    filter: MetadataIssueFilter,
    sort: MetadataSortId,
): MetadataRow[] => rows.filter(row => matchesIssueFilter(row, filter)).sort(compareRows(sort));

/** 一组相关的歌（同一专辑的封面不一致 / 同一歌手的多种写法 / 疑似重复），或按专辑聚合的一组歌。 */
export type MetadataIssueGroup = {
    /** 同一批行里稳定、跨筛选唯一，用来当 React key 与翻页判断。 */
    id: string;
    kind: MetadataGroupKind;
    /** 组名：专辑 · 歌手 / 歌手的几种写法 / 歌名 · 歌手 / 专辑名（空 = 没有专辑）。 */
    title: string;
    /** 组里有几种不同取值（封面的张数 / 写法的个数）；「疑似重复」没有这个概念，为 null。 */
    distinctCount: number | null;
    rows: MetadataRow[];
};

/** 组名取组里出现最多的那种写法，避免拿第一行碰巧的拼写当代表。 */
const mostCommonText = (values: Array<string | null | undefined>): string => {
    const counts = new Map<string, number>();
    let best = '';
    let bestCount = 0;
    for (const value of values) {
        const text = (value ?? '').trim();
        if (!text) continue;
        const count = (counts.get(text) ?? 0) + 1;
        counts.set(text, count);
        if (count > bestCount || (count === bestCount && text < best)) {
            best = text;
            bestCount = count;
        }
    }
    return best;
};

/**
 * 筛查页的分组视图：把「互相关联的几首歌」放成一组。
 *   album-cover-mismatch：同一专辑+歌手集合里封面不一致的歌，组按专辑名升序；
 *   artist-variant：同一歌手的多种写法，名字互为变体的那几首歌；
 *   duplicate：疑似重复的两首或多首，组按歌名升序；
 *   其余筛选：统一按专辑聚合，组按专辑名升序（无专辑的组放最后）。
 * 组内按同一套排序；组之间按组名升序、id 其次。
 */
export const selectIssueGroups = (
    rows: MetadataRow[],
    filter: MetadataIssueFilter,
    sort: MetadataSortId = 'issues',
): MetadataIssueGroup[] => {
    const compare = compareRows(sort);
    const matched = rows.filter(row => matchesIssueFilter(row, filter));
    const groups: MetadataIssueGroup[] = [];
    if (filter === 'album-cover-mismatch') {
        for (const bucket of albumCoverBucketsOf(matched).values()) {
            if (bucket.covers.size < 2) continue;
            const album = mostCommonText(bucket.rows.map(row => row.album));
            const artist = mostCommonText(bucket.rows.map(row => row.artistDisplay));
            groups.push({
                id: `album-cover-mismatch:${bucket.albumKey}`,
                kind: filter,
                title: [album, artist].filter(Boolean).join(' · '),
                distinctCount: bucket.covers.size,
                rows: [...bucket.rows].sort(compare),
            });
        }
    } else if (filter === 'duplicate') {
        for (const cluster of duplicateClustersOf(matched)) {
            const sorted = [...cluster].sort(compare);
            const title = mostCommonText(sorted.map(row => row.title));
            const artist = mostCommonText(sorted.map(row => row.artistDisplay));
            groups.push({
                id: `duplicate:${sorted.map(row => row.songId).sort().join('\u0000')}`,
                kind: filter,
                title: [title, artist].filter(Boolean).join(' · '),
                distinctCount: null,
                rows: sorted,
            });
        }
    } else if (filter === 'artist-variant') {
        for (const cluster of artistVariantClustersOf(matched)) {
            const names = new Set(cluster.names);
            const sorted = matched.filter(row => row.artists.some(name => names.has(name))).sort(compare);
            groups.push({
                id: `artist-variant:${cluster.key}`,
                kind: filter,
                title: cluster.names.join(' / '),
                distinctCount: cluster.names.length,
                rows: sorted,
            });
        }
    } else {
        const buckets = new Map<string, MetadataRow[]>();
        for (const row of matched) {
            const key = normalizeForMatch(row.album ?? '');
            const bucket = buckets.get(key);
            if (bucket) bucket.push(row);
            else buckets.set(key, [row]);
        }
        for (const [key, bucketRows] of buckets) {
            groups.push({
                id: `album:${key}`,
                kind: 'album',
                title: mostCommonText(bucketRows.map(row => row.album)),
                distinctCount: null,
                rows: [...bucketRows].sort(compare),
            });
        }
    }
    return groups.sort((a, b) => (
        compareIssueGroupTitle(a.title, b.title)
        || compareText(a.id, b.id)
    ));
};

/**
 * 总览的搜索框：复用搜索页那套「NFKC + 小写 + 空格分词」的口径（同一个 normalize /
 * tokenize），只是把匹配范围收窄到「一首歌这一行」这五个字段上。
 *
 * 多个词之间是 AND：搜「周杰伦 晴天」只会留下同时含这两个词的行，和搜索页逐步收窄的
 * 手感一致。总览本来就是单曲行，所以这里天然只出单曲结果，不需要再挑 kind。
 */
export const matchMetadataRows = (rows: readonly MetadataRow[], query: string): MetadataRow[] => {
    const tokens = tokenizeSearchQuery(query);
    if (tokens.length === 0) return rows as MetadataRow[];
    return rows.filter(row => {
        const haystack = normalizeSearchText([
            row.title,
            row.artistDisplay,
            row.album ?? '',
            row.comment ?? '',
            row.genres.join(' '),
            row.year ? String(row.year) : '',
        ].join('\u0000'));
        return tokens.every(token => haystack.includes(token));
    });
};

/** 总览一页多少首：1500 行的曲库一次性渲染会卡，按 10 首切片。 */
export const METADATA_PAGE_SIZE = 10;

/** 总页数：空列表也算 1 页，免得界面上出现「第 1 / 0 页」。 */
export const metadataPageCount = (total: number, pageSize: number = METADATA_PAGE_SIZE): number => (
    Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
);

/** 把页码夹到 [1, pageCount]：筛选后行数变少时不会停在一个空页上。 */
export const clampMetadataPage = (page: number, total: number, pageSize: number = METADATA_PAGE_SIZE): number => {
    const count = metadataPageCount(total, pageSize);
    if (!Number.isFinite(page)) return 1;
    return Math.min(count, Math.max(1, Math.trunc(page)));
};

/** 取某一页的行；页码越界时按夹过的页码取，调用方不用先夹一次。 */
export const metadataPageRows = <T>(
    rows: readonly T[],
    page: number,
    pageSize: number = METADATA_PAGE_SIZE,
): readonly T[] => {
    const size = Math.max(1, pageSize);
    const safe = clampMetadataPage(page, rows.length, size);
    const start = (safe - 1) * size;
    return rows.slice(start, start + size);
};

/**
 * 分组视图按行数预算分页：尽量把更多组塞进一页（最多 maxRows 首歌），
 * 但不拆开一组；单个组超过预算时独占一页。
 */
export const metadataIssuePages = <T extends { rows: readonly unknown[] }>(
    groups: readonly T[],
    maxRows: number = METADATA_PAGE_SIZE,
): T[][] => {
    const budget = Math.max(1, maxRows);
    const pages: T[][] = [];
    let current: T[] = [];
    let currentRows = 0;
    for (const group of groups) {
        const rows = Math.max(1, group.rows.length);
        if (current.length > 0 && currentRows + rows > budget) {
            pages.push(current);
            current = [];
            currentRows = 0;
        }
        current.push(group);
        currentRows += rows;
    }
    if (current.length > 0) pages.push(current);
    return pages;
};

export type MetadataFilterOptions = {
    playlists: Array<{ id: string; name: string; count: number }>;
    artists: Array<{ name: string; count: number }>;
    years: Array<{ year: number; count: number }>;
};

/** 筛选下拉的选项：只列真的出现过的值，按出现次数排，免得列表比曲库还长。 */
export const metadataFilterOptions = (rows: MetadataRow[], playlists: LocalPlaylist[]): MetadataFilterOptions => {
    const artistCounts = new Map<string, number>();
    const yearCounts = new Map<number, number>();
    rows.forEach(row => {
        row.artists.forEach(name => artistCounts.set(name, (artistCounts.get(name) ?? 0) + 1));
        const key = row.year ?? 0;
        yearCounts.set(key, (yearCounts.get(key) ?? 0) + 1);
    });
    return {
        playlists: playlists
            .map(playlist => ({ id: playlist.id, name: playlist.name, count: playlist.songIds.length }))
            .sort((a, b) => compareText(a.name, b.name)),
        artists: [...artistCounts.entries()]
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count || compareText(a.name, b.name)),
        years: [...yearCounts.entries()]
            .map(([year, count]) => ({ year, count }))
            .sort((a, b) => (a.year === 0 ? 1 : b.year === 0 ? -1 : b.year - a.year)),
    };
};

/** 每个筛查项的命中数：下拉里直接显示「无歌词 (23)」，不用点进去才知道有多少。 */
export const metadataIssueCounts = (rows: MetadataRow[]): Record<MetadataIssueFilter, number> => {
    const counts = {} as Record<MetadataIssueFilter, number>;
    METADATA_ISSUE_FILTERS.forEach(filter => {
        counts[filter] = rows.filter(row => matchesIssueFilter(row, filter)).length;
    });
    return counts;
};

/** 行内问题的展示顺序（供界面直接读，别在组件里再排一次）。 */
export const orderedIssues = (row: MetadataRow): MetadataIssueKind[] => sortedIssues(row.issues);

export const readCoverSizes = (): CoverSizeMap => {
    const parsed: unknown = getStoredJson<unknown>(COVER_SIZE_CACHE_KEY, {});
    return parsed !== null && typeof parsed === 'object' ? parsed as CoverSizeMap : {};
};

const writeCoverSizes = (sizes: CoverSizeMap): void => {
    try {
        setStoredJson(COVER_SIZE_CACHE_KEY, sizes);
    } catch {
        // 存不下就只影响下次要不要重量，不影响这一次的结论。
    }
};

const measureOne = (url: string): Promise<CoverSize> => new Promise(resolve => {
    if (typeof Image === 'undefined') {
        resolve(null);
        return;
    }
    const image = new Image();
    const done = (size: CoverSize) => {
        image.onload = null;
        image.onerror = null;
        resolve(size);
    };
    // 解码不出来的封面不能一直挂着：超时按「量不到」处理。
    const timer = setTimeout(() => done(null), 8000);
    image.onload = () => {
        clearTimeout(timer);
        const width = image.naturalWidth || 0;
        const height = image.naturalHeight || 0;
        done(width > 0 && height > 0 ? { width, height } : null);
    };
    image.onerror = () => {
        clearTimeout(timer);
        done(null);
    };
    image.src = url;
});

/**
 * 量封面尺寸。这是一次「用户按了才做」的动作：每张都要解码，曲库大的时候是几千次解码，
 * 所以默认不跑；量过的记在 localStorage，下一次只量没量过的。
 */
export const measureCoverSizes = async (
    rows: MetadataRow[],
    onProgress?: (done: number, total: number) => void,
): Promise<CoverSizeMap> => {
    const known = readCoverSizes();
    const pending = rows
        .map(row => row.coverAssetId)
        .filter((assetId): assetId is string => !!assetId && !(assetId in known));
    const unique = [...new Set(pending)];
    const sizes: CoverSizeMap = { ...known };
    let done = 0;
    onProgress?.(0, unique.length);
    // 六张一起：再多就抢解码线程，界面会卡。
    const CONCURRENCY = 6;
    let cursor = 0;
    const worker = async (): Promise<void> => {
        while (cursor < unique.length) {
            const index = cursor;
            cursor += 1;
            const assetId = unique[index];
            const url = `folia-cover://asset/${encodeURIComponent(assetId)}`;
            sizes[assetId] = await measureOne(url);
            done += 1;
            onProgress?.(done, unique.length);
        }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, unique.length) }, () => worker()));
    writeCoverSizes(sizes);
    return sizes;
};
