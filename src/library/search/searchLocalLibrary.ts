import type { LocalSong } from '../../types';
import type { LocalLibraryAssignment, LocalLibraryEntity } from '../../types/localLibrary';
import type { SearchMode, SearchSort, SearchView } from '../core/search/search.contract';
import type { LyricsTextMatch } from './lyricsSearch';

// src/library/search/searchLocalLibrary.ts
// 本地曲库的搜索：纯函数，输入已经加载好的整组 LocalSong 与实体目录，不读 Dexie、不碰 React、不碰 store。
// 五个字段（歌名、文件名、文件夹、艺术家、专辑）都做子串匹配，空格分词之后每个词都要命中（AND）。
// 评分只为排序服务，不参与命中判定：命中判定只看「每个词都在合并后的串里」。
// 上限是硬的（单曲 200 / 专辑 100 / 艺术家 100，合计 400），截断时 truncated 为真，界面据此提示。

// 词汇（范围 / 排序 / 呈现方式）定义在 core 的契约里：首页契约也要用它，而契约只能引用契约。
export type { SearchMode, SearchSort, SearchView };

/** 实体目录快照；和 hooks/useLocalLibraryCatalog 的 LocalLibraryCatalogSnapshot 同形，只取要用的两段。 */
export interface SearchCatalog {
    entities: readonly LocalLibraryEntity[];
    assignments: readonly LocalLibraryAssignment[];
}

export interface SearchTrackResult {
    kind: 'track';
    /** 墙上的稳定 key：`song:<id>`。 */
    key: string;
    song: LocalSong;
    /** 歌词命中（M3-07）：只在「也搜歌词」开着时才有，界面据此画徽标与命中行。 */
    lyricsHit?: LyricsTextMatch;
    /** 发行年份，没有标签就留空（排序时沉底）。 */
    year: number | null;
    addedAt: number;
    score: number;
}

export interface SearchAlbumResult {
    kind: 'album';
    /** `album:<entityId>`；没有实体时按专辑名派生。 */
    key: string;
    entityId: string | null;
    name: string;
    artistNames: string[];
    /** 这张专辑里的歌，按加入时间从新到旧。 */
    songIds: string[];
    /** 画封面用的那首（第一首有本地封面的）。 */
    coverSongId: string | null;
    /** 这个专辑/艺术家名下最新的一年，没有标签就是 null。 */
    year: number | null;
    addedAt: number;
    score: number;
}

export interface SearchArtistResult {
    kind: 'artist';
    /** `artist:<entityId>`；没有实体时按艺术家名派生。 */
    key: string;
    entityId: string | null;
    name: string;
    aliases: string[];
    songIds: string[];
    coverSongId: string | null;
    /** 这个专辑/艺术家名下最新的一年，没有标签就是 null。 */
    year: number | null;
    addedAt: number;
    score: number;
}

export interface SearchResults {
    /** 归一化之前、去掉首尾空白的原词。 */
    query: string;
    mode: SearchMode;
    sort: SearchSort;
    tracks: SearchTrackResult[];
    albums: SearchAlbumResult[];
    artists: SearchArtistResult[];
    /** 命中条数（截断前，三种加一起）。 */
    matchedTotal: number;
    /** 有命中被上限截掉了。 */
    truncated: boolean;
}

export const SEARCH_LIMITS = { track: 200, album: 100, artist: 100, fileName: 200, total: 400 } as const;

export const SEARCH_MODES: readonly SearchMode[] = ['all', 'track', 'album', 'artist', 'fileName'];
export const SEARCH_SORTS: readonly SearchSort[] = ['default', 'title', 'artist', 'album', 'year', 'yearAsc', 'addedAt'];
export const SEARCH_VIEWS: readonly SearchView[] = ['wall', 'list'];

/** 首次打开搜索时的默认：全部范围、默认排序、图片墙。 */
export const DEFAULT_SEARCH_MODE: SearchMode = 'all';
export const DEFAULT_SEARCH_SORT: SearchSort = 'default';
export const DEFAULT_SEARCH_VIEW: SearchView = 'wall';

export const isSearchMode = (value: unknown): value is SearchMode => (
    typeof value === 'string' && (SEARCH_MODES as readonly string[]).includes(value)
);
export const isSearchSort = (value: unknown): value is SearchSort => (
    typeof value === 'string' && (SEARCH_SORTS as readonly string[]).includes(value)
);
export const isSearchView = (value: unknown): value is SearchView => (
    typeof value === 'string' && (SEARCH_VIEWS as readonly string[]).includes(value)
);

const EMPTY_RESULTS = (query: string, mode: SearchMode, sort: SearchSort): SearchResults => ({
    query,
    mode,
    sort,
    tracks: [],
    albums: [],
    artists: [],
    matchedTotal: 0,
    truncated: false,
});

/** 评分权重：与设计稿第五节一致，改这里之前先看 docs/plans/search.md。 */
const WEIGHT = {
    titleExact: 100,
    titlePrefix: 70,
    titleContains: 50,
    /** 只有部分词落在标题里（其余词落在别的字段）：仍算命中，但排在整词命中之后。 */
    titlePartial: 25,
    fileName: 20,
    fileNamePartial: 8,
    folder: 10,
    folderPartial: 4,
    artist: 40,
    artistPartial: 15,
    album: 30,
    albumPartial: 10,
    allTokensInTitle: 20,
} as const;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** NFKC + 小写；全角空格按空格处理，制表与换行也算分隔。 */
export const normalizeSearchText = (value: string): string => value.normalize('NFKC').toLowerCase();

/** 空格分词（NFKC 之后按任意空白切），去空串。 */
export const tokenizeSearchQuery = (query: string): string[] => (
    normalizeSearchText(query).split(/\s+/).filter(token => token.length > 0)
);

type PreparedSong = {
    title: string;
    fileName: string;
    folder: string;
    artist: string;
    album: string;
    /** 五个字段拼起来：命中判定只查这一个串。 */
    haystack: string;
    /** 这一首的艺术家名（显示用，保留原大小写）。 */
    artistNames: string[];
    albumName: string;
};

// 大库不做每次查询都重算：按 LocalSong 对象本身缓存（WeakMap）。曲库变更会换掉对象，缓存自然失效。
const preparedSongs = new WeakMap<LocalSong, PreparedSong>();

const uniqueNames = (values: readonly (string | undefined)[]): string[] => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const value of values) {
        const name = (value ?? '').trim();
        if (!name) continue;
        const key = normalizeSearchText(name);
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(name);
    }
    return names;
};

const prepareSong = (song: LocalSong): PreparedSong => {
    const cached = preparedSongs.get(song);
    if (cached) return cached;
    const artistNames = uniqueNames([
        ...song.importedMetadata.artistNames,
        ...(song.onlineMetadata?.artists.map(artist => artist.name) ?? []),
    ]);
    const albumName = (song.onlineMetadata?.album?.name ?? song.importedMetadata.albumName ?? '').trim();
    const prepared: PreparedSong = {
        title: normalizeSearchText(song.title),
        fileName: normalizeSearchText(song.fileName),
        folder: normalizeSearchText(song.folderName ?? ''),
        artist: normalizeSearchText(artistNames.join(' ')),
        album: normalizeSearchText(albumName),
        haystack: [
            normalizeSearchText(song.title),
            normalizeSearchText(song.fileName),
            normalizeSearchText(song.folderName ?? ''),
            normalizeSearchText(artistNames.join(' ')),
            normalizeSearchText(albumName),
        ].join('\n'),
        artistNames,
        albumName,
    };
    preparedSongs.set(song, prepared);
    return prepared;
};

const everyTokenIn = (haystack: string, tokens: readonly string[]): boolean => (
    tokens.every(token => haystack.includes(token))
);

/** 名称的三档分：完全相同 100、前缀 70、子串 50；都不沾返回 0。 */
const nameTierScore = (name: string, tokens: readonly string[], wholeQuery: string, partial = 0): number => {
    if (!name) return 0;
    if (name === wholeQuery) return WEIGHT.titleExact;
    if (name.startsWith(wholeQuery)) return WEIGHT.titlePrefix;
    if (tokens.every(token => name.includes(token))) return WEIGHT.titleContains;
    if (partial > 0 && tokens.some(token => name.includes(token))) return partial;
    return 0;
};

/** 某个字段：整词都命中给满分，只命中一部分给部分分。 */
const fieldScore = (field: string, tokens: readonly string[], full: number, partial: number): number => {
    if (!field) return 0;
    if (tokens.every(token => field.includes(token))) return full;
    if (tokens.some(token => field.includes(token))) return partial;
    return 0;
};

// 逐字段打分。命中的词散在不同字段里（「nina pastel」= 艺术家 + 专辑）也算命中，不能因为总分 0 被丢掉。
const trackScore = (prepared: PreparedSong, tokens: readonly string[], wholeQuery: string): number => {
    let score = nameTierScore(prepared.title, tokens, wholeQuery, WEIGHT.titlePartial);
    score += fieldScore(prepared.fileName, tokens, WEIGHT.fileName, WEIGHT.fileNamePartial);
    score += fieldScore(prepared.folder, tokens, WEIGHT.folder, WEIGHT.folderPartial);
    score += fieldScore(prepared.artist, tokens, WEIGHT.artist, WEIGHT.artistPartial);
    score += fieldScore(prepared.album, tokens, WEIGHT.album, WEIGHT.albumPartial);
    if (score > 0 && tokens.every(token => prepared.title.includes(token))) score += WEIGHT.allTokensInTitle;
    return score;
};

const slugOf = (value: string): string => normalizeSearchText(value).replace(/\s+/g, ' ').trim();

const compareDefault = <T extends { score: number; addedAt: number }>(left: T, right: T): number => {
    if (right.score !== left.score) return right.score - left.score;
    if (right.addedAt !== left.addedAt) return right.addedAt - left.addedAt;
    return 0;
};

type AlbumBucket = {
    key: string;
    entityId: string | null;
    name: string;
    names: string[];
    songs: LocalSong[];
};

type ArtistBucket = {
    key: string;
    entityId: string | null;
    name: string;
    aliases: string[];
    songs: LocalSong[];
};

const songIdsOf = (songs: readonly LocalSong[]): string[] => (
    [...songs]
        .sort((left, right) => right.addedAt - left.addedAt)
        .map(song => song.id)
);

const coverSongIdOf = (songs: readonly LocalSong[]): string | null => {
    const withCover = songs.find(song => Boolean(song.localCoverAssetId));
    // 没有带封面的歌就退到第一首；一首都没有时才是 null（`.at(0)` 让这个判断真的有意义）。
    const song = withCover ?? songs.at(0);
    return song ? song.id : null;
};

export interface SearchLocalLibraryInput {
    songs: readonly LocalSong[];
    catalog?: SearchCatalog;
    query: string;
    mode?: SearchMode;
    sort?: SearchSort;
    /**
     * 歌词扫描的结果（M3-07）：songId → 命中行。给了这一份就表示「也搜歌词」开着，
     * 元数据一个字段都没命中的歌，只要歌词命中也要进结果（评分压在元数据命中之后）。
     */
    lyricsMatches?: ReadonlyMap<string, LyricsTextMatch>;
}

export const searchLocalLibrary = ({
    songs,
    catalog,
    query,
    mode = 'all',
    sort = 'default',
    lyricsMatches,
}: SearchLocalLibraryInput): SearchResults => {
    const trimmed = query.trim();
    if (!trimmed) return EMPTY_RESULTS(trimmed, mode, sort);
    const tokens = tokenizeSearchQuery(trimmed);
    if (tokens.length === 0) return EMPTY_RESULTS(trimmed, mode, sort);
    const wholeQuery = normalizeSearchText(trimmed);

    const entitiesById = new Map<string, LocalLibraryEntity>();
    for (const entity of catalog?.entities ?? []) entitiesById.set(entity.id, entity);
    const assignmentBySong = new Map<string, LocalLibraryAssignment>();
    for (const assignment of catalog?.assignments ?? []) assignmentBySong.set(assignment.songId, assignment);

    /** 合并链（合并掉的实体指向活着的那个）：指向的实体不在目录里就当没有。 */
    const resolveEntity = (id: string | undefined, kind: LocalLibraryEntity['kind']): LocalLibraryEntity | null => {
        if (!id) return null;
        let entity = entitiesById.get(id);
        const seen = new Set<string>();
        while (entity?.mergedInto && !seen.has(entity.id)) {
            seen.add(entity.id);
            entity = entitiesById.get(entity.mergedInto);
        }
        return entity && entity.kind === kind ? entity : null;
    };

    // 「文件名」只出单曲：这一档是给没有元数据的曲库用的，专辑 / 艺术家那两桶本来就无从谈起。
    const wantTracks = mode === 'all' || mode === 'track' || mode === 'fileName';
    // 歌词只在「全部 / 单曲」两个范围里参与：专辑 / 艺术家 / 文件名三档是「那一列字段」的搜索，
    // 把歌词塞进去会让人不知道结果为什么出现。
    const wantLyrics = lyricsMatches !== undefined && (mode === 'all' || mode === 'track');
    const wantAlbums = mode === 'all' || mode === 'album';
    const wantArtists = mode === 'all' || mode === 'artist';

    const tracks: SearchTrackResult[] = [];
    const albumBuckets = new Map<string, AlbumBucket>();
    const artistBuckets = new Map<string, ArtistBucket>();

    for (const song of songs) {
        const prepared = prepareSong(song);
        // 单曲按「五个字段合起来全都命中」收录；专辑/艺术家的桶要建全量——
        // 一首歌没有「New Name」这几个字，但它归属的艺术家叫这个名字，照样得能搜到。
        if (wantTracks) {
            // 「文件名」只看文件名一段：歌名、艺术家、专辑写得再准也不该进来，
            // 反过来文件名里的编号、拼写、汉字缩写照样能命中。
            const matched = mode === 'fileName'
                ? everyTokenIn(prepared.fileName, tokens)
                : everyTokenIn(prepared.haystack, tokens);
            const score = mode === 'fileName'
                ? nameTierScore(prepared.fileName, tokens, wholeQuery)
                : trackScore(prepared, tokens, wholeQuery);
            const lyricsHit = wantLyrics ? lyricsMatches.get(song.id) : undefined;
            if (matched && score > 0) {
                tracks.push({
                    kind: 'track',
                    key: `song:${song.id}`,
                    song,
                    year: song.releaseYear ?? null,
                    addedAt: song.addedAt,
                    score,
                    ...(lyricsHit ? { lyricsHit } : {}),
                });
            } else if (!matched && lyricsHit) {
                // 只有歌词命中：分数压在「专辑名部分命中」之下，默认排序里排在所有元数据命中之后。
                tracks.push({
                    kind: 'track',
                    key: `song:${song.id}`,
                    song,
                    year: song.releaseYear ?? null,
                    addedAt: song.addedAt,
                    score: WEIGHT.titleContains / 4,
                    lyricsHit,
                });
            }
        }

        if (wantAlbums) {
            const assignment = assignmentBySong.get(song.id);
            const entity = resolveEntity(assignment?.albumEntityId, 'album');
            const name = entity?.displayName ?? prepared.albumName;
            // 没有专辑名的歌不进专辑结果：墙上不能凭空多出一张「未知专辑」卡。
            if (name) {
                const key = entity ? `album:${entity.id}` : `album-name:${slugOf(name)}`;
                const bucket = albumBuckets.get(key) ?? {
                    key,
                    entityId: entity?.id ?? null,
                    name,
                    names: [],
                    songs: [],
                };
                bucket.songs.push(song);
                for (const artist of prepared.artistNames) {
                    if (!bucket.names.some(existing => normalizeSearchText(existing) === normalizeSearchText(artist))) {
                        bucket.names.push(artist);
                    }
                }
                albumBuckets.set(key, bucket);
            }
        }

        if (wantArtists) {
            const assignment = assignmentBySong.get(song.id);
            const entityIds = assignment?.artistEntityIds ?? [];
            const entityArtists = entityIds
                .map(id => resolveEntity(id, 'artist'))
                .filter((entity): entity is LocalLibraryEntity => entity !== null);
            if (entityArtists.length > 0) {
                for (const entity of entityArtists) {
                    const key = `artist:${entity.id}`;
                    const bucket = artistBuckets.get(key) ?? {
                        key,
                        entityId: entity.id,
                        name: entity.displayName,
                        aliases: [...entity.aliases],
                        songs: [],
                    };
                    bucket.songs.push(song);
                    artistBuckets.set(key, bucket);
                }
            } else {
                // 目录里没有归属（导入还没回填、或者用户手动改过名）：按歌里的艺术家名派生，不能静默漏掉。
                for (const name of prepared.artistNames) {
                    const key = `artist-name:${slugOf(name)}`;
                    const bucket = artistBuckets.get(key) ?? {
                        key,
                        entityId: null,
                        name,
                        aliases: [],
                        songs: [],
                    };
                    bucket.songs.push(song);
                    artistBuckets.set(key, bucket);
                }
            }
        }
    }

    const albums: SearchAlbumResult[] = [];
    for (const bucket of albumBuckets.values()) {
        const names = [bucket.name, ...bucket.names];
        const haystack = names.map(name => normalizeSearchText(name)).join('\n');
        if (!everyTokenIn(haystack, tokens)) continue;
        let score = nameTierScore(normalizeSearchText(bucket.name), tokens, wholeQuery);
        if (score === 0) score = WEIGHT.titleContains;
        if (bucket.names.some(name => everyTokenIn(normalizeSearchText(name), tokens))) score += WEIGHT.artist;
        albums.push({
            kind: 'album',
            key: bucket.key,
            entityId: bucket.entityId,
            name: bucket.name,
            artistNames: bucket.names,
            songIds: songIdsOf(bucket.songs),
            coverSongId: coverSongIdOf(bucket.songs),
            year: bucket.songs.reduce<number | null>((latest, song) => (
                song.releaseYear ? Math.max(latest ?? 0, song.releaseYear) : latest
            ), null),
            addedAt: bucket.songs.reduce((latest, song) => Math.max(latest, song.addedAt), 0),
            score,
        });
    }

    const artists: SearchArtistResult[] = [];
    for (const bucket of artistBuckets.values()) {
        const names = [bucket.name, ...bucket.aliases];
        const haystack = names.map(name => normalizeSearchText(name)).join('\n');
        if (!everyTokenIn(haystack, tokens)) continue;
        let score = 0;
        for (const name of names) {
            score = Math.max(score, nameTierScore(normalizeSearchText(name), tokens, wholeQuery));
        }
        if (score === 0) score = WEIGHT.titleContains;
        artists.push({
            kind: 'artist',
            key: bucket.key,
            entityId: bucket.entityId,
            name: bucket.name,
            aliases: bucket.aliases,
            songIds: songIdsOf(bucket.songs),
            coverSongId: coverSongIdOf(bucket.songs),
            year: bucket.songs.reduce<number | null>((latest, song) => (
                song.releaseYear ? Math.max(latest ?? 0, song.releaseYear) : latest
            ), null),
            addedAt: bucket.songs.reduce((latest, song) => Math.max(latest, song.addedAt), 0),
            score,
        });
    }

    const byName = (left: string, right: string) => collator.compare(left, right);
    const yearOf = (item: { year?: number | null }): number | null => (typeof item.year === 'number' ? item.year : null);
    const compareFor = <T extends { score: number; addedAt: number; year?: number | null }>(
        key: (item: T) => string,
    ) => (left: T, right: T): number => {
        if (sort === 'default') return compareDefault(left, right);
        if (sort === 'addedAt') return right.addedAt - left.addedAt || compareDefault(left, right);
        if (sort === 'year' || sort === 'yearAsc') {
            // 没有年份的不算「最老」也不算「最新」，一律沉底：它们只是没标签，不该冒充 1900 年。
            const leftYear = yearOf(left);
            const rightYear = yearOf(right);
            if (leftYear === null && rightYear === null) return compareDefault(left, right);
            if (leftYear === null) return 1;
            if (rightYear === null) return -1;
            const byYear = sort === 'year' ? rightYear - leftYear : leftYear - rightYear;
            return byYear || compareDefault(left, right);
        }
        const order = byName(key(left), key(right));
        return order !== 0 ? order : compareDefault(left, right);
    };

    const trackKey = (track: SearchTrackResult): string => {
        const prepared = prepareSong(track.song);
        if (sort === 'artist') return prepared.artistNames.join(' ');
        if (sort === 'album') return prepared.albumName;
        return prepared.title;
    };
    tracks.sort(compareFor(trackKey));
    albums.sort(compareFor(album => album.name));
    artists.sort(compareFor(artist => artist.name));

    const matchedTotal = tracks.length + albums.length + artists.length;
    const keptTracks = tracks.slice(0, SEARCH_LIMITS.track);
    const keptAlbums = albums.slice(0, SEARCH_LIMITS.album);
    const keptArtists = artists.slice(0, SEARCH_LIMITS.artist);
    const kept = keptTracks.length + keptAlbums.length + keptArtists.length;

    return {
        query: trimmed,
        mode,
        sort,
        tracks: keptTracks,
        albums: keptAlbums,
        artists: keptArtists,
        matchedTotal,
        truncated: matchedTotal > kept,
    };
};
