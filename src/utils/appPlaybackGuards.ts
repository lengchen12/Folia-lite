import type { SongResult } from '../types';
import type { LocalSongReference } from '../types/localLibrary';
import type { PlaybackSourceRef } from '../types/playback';

// Runtime guards for the unified playback song model.
export type PlaybackSongSource = 'local';

export const isLocalPlaybackSong = (
    song: SongResult | null | undefined
): song is SongResult & { isLocal: true; localRef: LocalSongReference } => {
    return Boolean(
        song &&
        (((song as any).isLocal === true) || Boolean((song as any).localRef?.songId))
    );
};

export const getPlaybackSourceRef = (song: SongResult): PlaybackSourceRef => {
    if (song.sourceRef) return song.sourceRef;
    const local = song as SongResult & { localRef?: LocalSongReference; isLocal?: boolean };
    return { kind: 'local', mediaId: String(local.localRef?.songId ?? song.id) };
};

// Upgrades legacy persisted songs before they enter source-aware playback paths.
export const normalizePlaybackSongSource = <T extends SongResult>(song: T): T & { sourceRef: PlaybackSourceRef } => (
    song.sourceRef ? song as T & { sourceRef: PlaybackSourceRef } : { ...song, sourceRef: getPlaybackSourceRef(song) }
);

export const getPlaybackSongSource = (_song: SongResult): PlaybackSongSource => 'local';

// Builds a collision-safe identity for queue operations.
export const getPlaybackSongKey = (song: SongResult): string => {
    const sourceRef = getPlaybackSourceRef(song);
    return `${sourceRef.kind}:${sourceRef.mediaId}`;
};

export const isSamePlaybackSong = (
    first: SongResult | null | undefined,
    second: SongResult | null | undefined,
): boolean => Boolean(first && second && getPlaybackSongKey(first) === getPlaybackSongKey(second));

export const replacePlaybackSongInQueue = (
    queue: SongResult[],
    replacement: SongResult,
): SongResult[] => {
    const replacementKey = getPlaybackSongKey(replacement);
    let replaced = false;
    const nextQueue = queue.map(song => {
        if (getPlaybackSongKey(song) !== replacementKey) return song;
        replaced = true;
        return replacement;
    });
    return replaced ? nextQueue : [replacement, ...nextQueue];
};

// Like replacePlaybackSongInQueue, but a song the queue does not hold is not put in front of it: null then.
// For the writes that only refresh an entry (its replay gain, a reloaded copy), where adding the song back
// would undo its removal from the queue.
export const replacePlaybackSongWhereQueued = (
    queue: SongResult[],
    replacement: SongResult,
): SongResult[] | null => {
    const replacementKey = getPlaybackSongKey(replacement);
    let replaced = false;
    const nextQueue = queue.map(song => {
        if (getPlaybackSongKey(song) !== replacementKey) return song;
        replaced = true;
        return replacement;
    });
    return replaced ? nextQueue : null;
};

// The same songs in the same order, by playback key (equal copies of the entries count as the same).
export const samePlaybackKeySequence = (
    first: readonly SongResult[],
    second: readonly SongResult[],
): boolean => first === second || (
    first.length === second.length
    && first.every((song, index) => getPlaybackSongKey(song) === getPlaybackSongKey(second[index]))
);

export const hasMixedPlaybackSources = (queue: SongResult[]): boolean => (
    new Set(queue.map(getPlaybackSongSource)).size > 1
);
