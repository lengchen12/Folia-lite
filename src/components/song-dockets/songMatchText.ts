// src/components/song-dockets/songMatchText.ts
// 匹配面板的纯函数与文案出口：旧条目的拆解、候选的挑选/排序、日期的写法，以及“认领之后会怎样”
// 那句话。这里不碰 React、不读写库，面板只负责把结果摆到屏幕上。
//
// 候选只看元数据相似度（scoreSongDocket）。它不是证据：百分比再高也要人点确认才写库。
import type { LocalSong } from '../../types';
import { scoreSongDocket, scoreSongToMissingSong, type SongDocket } from '../../services/library/songDockets';
import { fingerprintOfSong, isSameFingerprint } from '../../services/localMusicIdentity';

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** 候选的最低相似度：低于它连列出来都不必。 */
export const MATCH_MIN_SCORE = 0.3;
/** 一屏最多摆几条候选；再多就不是“可能”了。 */
export const MATCH_LIMIT = 6;

/** 档案的 identityKey 用 | 拼：标题|艺人|专辑|时长桶。 */
export interface DocketParts {
    title: string;
    artists: string;
    album: string;
}

export const docketParts = (docket: SongDocket): DocketParts => {
    const [title = '', artists = '', album = ''] = docket.identityKey.split('|');
    return { title, artists, album };
};

const fileStem = (fileName: string): string => fileName.replace(/\.[^.\\/]+$/, '').trim();

/** Readable metadata of a library row (present or missing), never its database id. */
export const songParts = (song: LocalSong): DocketParts => ({
    title: (song.title || song.importedMetadata.title || fileStem(song.fileName)).trim(),
    artists: song.importedMetadata.artistNames.map(name => name.trim()).filter(Boolean).join(' / '),
    album: (song.importedMetadata.albumName ?? '').trim(),
});

export interface OldEntryView {
    kind: 'docket' | 'missing' | 'hidden';
    id: string;
    title: string;
    artists: string;
    album: string;
    durationMs: number | null;
    playCount: number;
    lastPlayedAt?: number;
    addedAt?: number;
    /** Deleted date for a docket, or when the file was found missing for a missing row. */
    lostAt?: number;
}

export const oldEntryFromDocket = (docket: SongDocket): OldEntryView => {
    const parts = docketParts(docket);
    return {
        kind: 'docket',
        id: docket.id,
        ...parts,
        durationMs: docketDurationMs(docket),
        playCount: playCountOf(docket),
        ...(docket.lastPlayedAt !== undefined ? { lastPlayedAt: docket.lastPlayedAt } : {}),
        ...(docket.addedAt !== undefined ? { addedAt: docket.addedAt } : {}),
        lostAt: docket.deletedAt,
    };
};

export const oldEntryFromMissingSong = (song: LocalSong): OldEntryView => ({
    kind: 'missing',
    id: song.id,
    ...songParts(song),
    durationMs: typeof song.duration === 'number' && Number.isFinite(song.duration) && song.duration > 0 ? song.duration : null,
    playCount: playCountOf(song),
    ...(song.lastPlayedAt !== undefined ? { lastPlayedAt: song.lastPlayedAt } : {}),
    addedAt: song.addedAt,
    ...(song.missingDetectedAt !== undefined ? { lostAt: song.missingDetectedAt } : {}),
});

export const oldEntryFromHiddenSong = (song: LocalSong): OldEntryView => ({
    ...oldEntryFromMissingSong(song),
    kind: 'hidden',
});

/** 搜索用的整串：标题、艺人、专辑都算。 */
export const haystack = (parts: DocketParts): string =>
    [parts.title, parts.artists, parts.album].filter(Boolean).join(' ').toLocaleLowerCase();

export const playCountOf = (row: { playCount?: number }): number =>
    typeof row.playCount === 'number' && Number.isFinite(row.playCount) ? Math.max(0, row.playCount) : 0;

export const formatDay = (value: number | undefined, locale: string): string => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString(locale, { year: 'numeric', month: '2-digit', day: '2-digit' });
};

export const formatDuration = (ms: number | null): string => {
    if (ms === null || !Number.isFinite(ms) || ms <= 0) return '—';
    const total = Math.round(ms / 1000);
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

/** 档案没存时长时，identityKey 的时长桶还能还原一个中点（±1 秒），够显示。 */
const IDENTITY_DURATION_BUCKET_MS = 2_000;

export const docketDurationMs = (docket: SongDocket): number | null => {
    if (typeof docket.durationMs === 'number' && Number.isFinite(docket.durationMs) && docket.durationMs > 0) {
        return docket.durationMs;
    }
    const bucket = Number(docket.identityKey.split('|')[3]);
    if (!Number.isFinite(bucket) || bucket <= 0) return null;
    return bucket * IDENTITY_DURATION_BUCKET_MS + IDENTITY_DURATION_BUCKET_MS / 2;
};

export interface CandidateEntry {
    song: LocalSong;
    score: number;
    /** 手动指的那个文件不在前几名时钉在顶上，好让人看见自己选中的是它。 */
    pinned: boolean;
    /** 文件大小与时长一致（标签换了也能认回）。 */
    fingerprint: boolean;
}

/**
 * 对曲库全部行打分，取 ≥ MATCH_MIN_SCORE 的前 MATCH_LIMIT 条。
 * 手动选中的文件即使落在前几名之外也保留在列表顶端（pinned），否则用户会以为选择丢了。
 */
const rankCandidatesBy = (
    songs: readonly LocalSong[],
    scoreOf: (song: LocalSong) => number,
    isFingerprint: (song: LocalSong) => boolean,
    pinnedSongId: string | null = null,
): CandidateEntry[] => {
    const ranked: CandidateEntry[] = songs
        .map(song => ({
            song,
            score: scoreOf(song),
            pinned: false,
            fingerprint: isFingerprint(song),
        }))
        .filter(entry => entry.score >= MATCH_MIN_SCORE || entry.fingerprint)
        .sort((a, b) => Number(b.fingerprint) - Number(a.fingerprint) || b.score - a.score)
        .slice(0, MATCH_LIMIT);
    if (pinnedSongId === null || ranked.some(entry => entry.song.id === pinnedSongId)) return ranked;
    const pinned = songs.find(song => song.id === pinnedSongId);
    return pinned ? [{ song: pinned, score: 0, pinned: true, fingerprint: false }, ...ranked] : ranked;
};

export const rankDocketCandidates = (
    songs: readonly LocalSong[],
    docket: SongDocket,
    pinnedSongId: string | null = null,
): CandidateEntry[] => rankCandidatesBy(
    songs,
    song => scoreSongDocket(song, docket),
    song => isSameFingerprint(fingerprintOfSong(song), {
        size: docket.fileSize,
        durationMs: docket.durationMs,
    }),
    pinnedSongId,
);

export const rankMissingCandidates = (
    songs: readonly LocalSong[],
    missing: LocalSong,
    pinnedSongId: string | null = null,
): CandidateEntry[] => rankCandidatesBy(
    songs,
    song => scoreSongToMissingSong(song, missing),
    song => isSameFingerprint(fingerprintOfSong(song), fingerprintOfSong(missing)),
    pinnedSongId,
);

// 文件对话框回来的是 Windows 路径；曲库里存的可能是同一个文件、大小写或斜杠不同。
// 逐段按大小写不敏感比较，并允许尾部斜杠的差别。
const normalizeForCompare = (path: string): string =>
    path.trim().replace(/\//g, '\\').replace(/\\+/g, '\\').replace(/\\$/, '').toLowerCase();

export const pathsMatchSong = (pickedPath: string, song: Pick<LocalSong, 'filePath'>): boolean => {
    if (pickedPath.trim() === '' || song.filePath.trim() === '') return false;
    return normalizeForCompare(pickedPath) === normalizeForCompare(song.filePath);
};

export type MatchReason = 'missing-song' | 'missing-docket' | 'id-conflict' | 'same-song' | 'merged-song' | 'error';

export const matchReasonKey = (reason: MatchReason): string =>
    reason === 'error' ? 'settings.matchSongs.reasonUnknown' : `settings.matchSongs.reason${reason
        .split('-')
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join('')}`;

export interface PreviewReadout {
    playCount: number;
    completedCount: number;
    skipCount: number;
    totalHeardMs: number;
    lastPlayedAt?: number;
    addedAt: number;
    historyEvents: number;
    playlistEntries: number;
}

/** 认领之后会变成什么样：这一句是“确认”按钮旁边的证据。 */
export const previewLine = (
    preview: PreviewReadout,
    song: { playCount?: number },
    docket: { playCount?: number },
    locale: string,
    t: Translate,
): string => {
    const own = playCountOf(song);
    const archived = playCountOf(docket);
    return t('settings.matchSongs.previewLine', {
        own,
        archived,
        total: own + archived,
        events: preview.historyEvents,
        playlists: preview.playlistEntries,
        added: formatDay(preview.addedAt, locale),
    });
};

export type MatchStatus =
    | { kind: 'done'; title: string }
    | { kind: 'adopted'; count: number }
    | { kind: 'adopt-none' }
    | { kind: 'adopt-failed' }
    | { kind: 'failed'; reason: MatchReason }
    | { kind: 'delete-failed' }
    | { kind: 'stale' }
    | { kind: 'pick-selected'; name: string }
    | { kind: 'pick-missing' }
    | { kind: 'pick-unavailable' }
    | { kind: 'pick-failed' };

export const statusText = (status: MatchStatus | null, t: Translate): string | null => {
    if (status === null) return null;
    switch (status.kind) {
        case 'done':
            return t('settings.matchSongs.done', { title: status.title });
        case 'adopted':
            return t('settings.matchSongs.autoAdoptDone', { count: status.count });
        case 'adopt-none':
            return t('settings.matchSongs.autoAdoptNone');
        case 'adopt-failed':
            return t('settings.matchSongs.autoAdoptFailed');
        case 'failed':
            return t('settings.matchSongs.failed', { reason: t(matchReasonKey(status.reason)) });
        case 'delete-failed':
            return t('settings.matchSongs.deleteDocketFailed');
        case 'stale':
            return t('settings.matchSongs.stale');
        case 'pick-selected':
            return t('settings.matchSongs.pickSelected', { name: status.name });
        case 'pick-missing':
            return t('settings.matchSongs.pickMissing');
        case 'pick-unavailable':
            return t('settings.matchSongs.pickFileUnavailable');
        case 'pick-failed':
            return t('settings.matchSongs.pickFailed');
        default:
            return null;
    }
};
