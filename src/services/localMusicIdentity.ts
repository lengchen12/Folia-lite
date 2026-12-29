import type { LocalSong } from '../types';

// src/services/localMusicIdentity.ts
// What makes two library rows "the same song" when the file moves.
//
// A local song's id is a surrogate key (`local_<time>_<random>`), and a rescan recognises a file by
// its path inside the library. So upgrading a file in place keeps its history, while renaming it,
// moving it into another folder, or dropping and re-adding the library root produces a new row with
// a new id - and the plays recorded under the old id look like a song that no longer exists.
//
// The identity key is the cheap middle ground: the same human-readable metadata and a duration
// bucket, so a moved file can be recognised as the song that disappeared from the old path. It is
// deliberately not a content fingerprint - that would mean decoding audio or shipping a chromaprint
// dependency, and the recording rules here are "no network, no new runtime dependency".
//
// Two songs that share a title, artist, album and duration bucket really are indistinguishable from
// the metadata alone; the claims below only act when exactly one row disappeared and exactly one
// arrived, which is the "file moved" shape and not the "two copies exist" one.

/** Duration is compared in 2-second buckets: a re-encode may shift the length by a few frames. */
export const IDENTITY_DURATION_BUCKET_MS = 2_000;

export type SongIdentityParts = {
    title?: string | null;
    artistNames?: readonly string[] | null;
    albumName?: string | null;
    durationMs?: number | null;
};

/**
 * Folds the differences a tag editor introduces for free: case, full-width forms, punctuation and
 * runs of whitespace. Kept exported so the tests can state the rule instead of copying it.
 */
export const normalizeIdentityText = (value: string | null | undefined): string => (
    (value ?? '')
        .normalize('NFKC')
        .toLowerCase()
        // Punctuation and symbols carry no identity here: "Song (Remastered)" and "Song - Remastered"
        // are the same file with a different rename habit, not two songs.
        .replace(/[\p{P}\p{S}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
);

/**
 * The identity key of a song, or null when there is nothing to identify it by (a row without a
 * title is not something to match against - it would let every untitled file claim the others).
 */
export const identityKeyOf = (parts: SongIdentityParts): string | null => {
    const title = normalizeIdentityText(parts.title);
    if (!title) return null;
    const artists = (parts.artistNames ?? [])
        .map(name => normalizeIdentityText(name))
        .filter(Boolean)
        // Sorted: "A feat. B" and "B feat. A" is the same pair of names in a different order.
        .sort()
        .join(' ');
    const album = normalizeIdentityText(parts.albumName);
    // Floor, not round: rounding puts the bucket edge at the half-way point, so a re-encode that
    // lands 1ms short of a boundary changes the key. Flooring keeps the whole [n, n+2s) window.
    const bucket = Math.floor(Math.max(0, parts.durationMs ?? 0) / IDENTITY_DURATION_BUCKET_MS);
    return `${title}|${artists}|${album}|${bucket}`;
};

/** The identity key of a stored row, from the fields a scan keeps canonical. */
export const identityKeyOfSong = (song: Pick<LocalSong, 'title' | 'importedMetadata' | 'duration'>): string | null => (
    identityKeyOf({
        title: song.title,
        artistNames: song.importedMetadata.artistNames,
        albumName: song.importedMetadata.albumName,
        durationMs: song.duration,
    })
);

/** The play counters and the arrival date that live on the row itself; a moved file has to keep them. */
export type PlayStatsCarryOver = Pick<LocalSong,
    'addedAt' | 'playCount' | 'completedCount' | 'skipCount' | 'totalHeardMs' | 'firstPlayedAt' | 'lastPlayedAt'>;

const PLAY_STAT_KEYS = ['playCount', 'completedCount', 'skipCount', 'totalHeardMs', 'firstPlayedAt', 'lastPlayedAt'] as const;

/** Copies the counters and the arrival date of `from` onto `to`; fields the old row never had stay absent. */
export const carryPlayStats = (
    to: PlayStatsCarryOver,
    from: PlayStatsCarryOver,
): void => {
    for (const key of PLAY_STAT_KEYS) {
        const value = from[key];
        if (value !== undefined) {
            to[key] = value;
        }
    }
    // The date the song first arrived follows the song, not the path it happens to sit at now.
    if (from.addedAt > 0) {
        to.addedAt = from.addedAt;
    }
};

/**
 * The strong fingerprint: the exact byte size and the exact length, compared with a frame or two of
 * slack. A tag editor that rewrites the title and the album leaves the audio bytes untouched, so this
 * still recognises a file that moved and changed its tags in the same step - the case the identity
 * key cannot see. It is not a content hash: nothing decodes the file here (no network, no new runtime
 * dependency), and the byte size is a number the scan already has.
 */
export const FINGERPRINT_DURATION_TOLERANCE_MS = 200;

export type SongFingerprint = {
    /** Byte size of the file, as the scan recorded it. */
    size?: number | null;
    /** Length in ms, as the scan recorded it. */
    durationMs?: number | null;
};

/** Reads the fingerprint of a stored row or of a freshly scanned file. */
export const fingerprintOfSong = (
    song: { fileSize?: number | null; duration?: number | null },
): SongFingerprint => ({
    size: song.fileSize ?? null,
    durationMs: song.duration ?? null,
});

type UsableFingerprint = { size: number; durationMs: number };

const usableFingerprint = (fingerprint: SongFingerprint | null | undefined): UsableFingerprint | null => {
    if (!fingerprint) return null;
    const { size, durationMs } = fingerprint;
    if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) return null;
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) return null;
    return { size, durationMs };
};

/** True when a fingerprint carries both numbers a match needs (a size and a length above zero). */
export const isUsableFingerprint = (fingerprint: SongFingerprint | null | undefined): boolean => (
    usableFingerprint(fingerprint) !== null
);

/** True when two fingerprints describe the same file to within the length tolerance. */
export const isSameFingerprint = (
    left: SongFingerprint | null | undefined,
    right: SongFingerprint | null | undefined,
): boolean => {
    const a = usableFingerprint(left);
    const b = usableFingerprint(right);
    if (!a || !b) return false;
    return a.size === b.size && Math.abs(a.durationMs - b.durationMs) <= FINGERPRINT_DURATION_TOLERANCE_MS;
};

export type IdentityCandidate = {
    id: string;
    identityKey: string | null;
    /** Stronger evidence than the key; only consulted when the key claimed nothing. */
    fingerprint?: SongFingerprint | null;
};

export type IdentityClaimResult = {
    /** candidate id -> id of the row it takes over. */
    inherited: Map<string, string>;
    /** The subset of `inherited` that needed the byte-size/length fingerprint. */
    inheritedByFingerprint: Map<string, string>;
    /** Removed rows nobody claimed; these are the ones the scan may actually delete. */
    orphanedIds: string[];
};

export type FingerprintCandidate = {
    id: string;
    fingerprint?: SongFingerprint | null;
};

const fingerprintCandidatesByLeft = (
    left: readonly FingerprintCandidate[],
    right: readonly FingerprintCandidate[],
): { leftId: string; rightIds: string[] }[] => {
    const rightBySize = new Map<number, { id: string; durationMs: number }[]>();
    for (const row of right) {
        const print = usableFingerprint(row.fingerprint);
        if (!print) continue;
        const list = rightBySize.get(print.size);
        if (list) list.push({ id: row.id, durationMs: print.durationMs });
        else rightBySize.set(print.size, [{ id: row.id, durationMs: print.durationMs }]);
    }
    if (rightBySize.size === 0) return [];

    const candidatesByLeft: { leftId: string; rightIds: string[] }[] = [];
    for (const row of left) {
        const print = usableFingerprint(row.fingerprint);
        if (!print) continue;
        const sameSize = rightBySize.get(print.size);
        if (!sameSize) continue;
        const rightIds = sameSize
            .filter(candidate => Math.abs(candidate.durationMs - print.durationMs) <= FINGERPRINT_DURATION_TOLERANCE_MS)
            .map(candidate => candidate.id);
        if (rightIds.length === 0) continue;
        candidatesByLeft.push({ leftId: row.id, rightIds });
    }
    return candidatesByLeft;
};

/**
 * 两份行集之间按文件大小 + 时长（±200 ms）做严格一对一匹配。
 *
 * 只有两侧都恰好剩一个候选才算：多个候选说明无法判断谁是谁，不猜。返回值是
 * `leftId -> rightId`，两个方向都唯一。
 */
export const findUniqueFingerprintMatches = (
    left: readonly FingerprintCandidate[],
    right: readonly FingerprintCandidate[],
): Map<string, string> => {
    const candidatesByLeft = fingerprintCandidatesByLeft(left, right);
    const leftCountByRight = new Map<string, number>();
    for (const { rightIds } of candidatesByLeft) {
        for (const id of rightIds) leftCountByRight.set(id, (leftCountByRight.get(id) ?? 0) + 1);
    }
    const matches = new Map<string, string>();
    for (const { leftId, rightIds } of candidatesByLeft) {
        if (rightIds.length !== 1) continue;
        const [rightId] = rightIds;
        if ((leftCountByRight.get(rightId) ?? 0) !== 1) continue;
        matches.set(leftId, rightId);
    }
    return matches;
};

/**
 * 单向唯一指纹匹配：每个 `left` 只接受恰好一个 `right` 候选，但同一个 `right` 可以被多个
 * `left` 指向（用于把多个同名旧缺失行走一起认领到同一个现存文件）。多个 `right` 候选时仍跳过。
 */
export const findOneWayUniqueFingerprintMatches = (
    left: readonly FingerprintCandidate[],
    right: readonly FingerprintCandidate[],
): Map<string, string> => {
    const matches = new Map<string, string>();
    for (const { leftId, rightIds } of fingerprintCandidatesByLeft(left, right)) {
        if (rightIds.length !== 1) continue;
        matches.set(leftId, rightIds[0]);
    }
    return matches;
};

/**
 * The second pass: same byte size and a length within the tolerance, one arrival and one departure.
 *
 * Both directions have to be unique. Two different files of the same size and nearly the same length
 * are exactly the ambiguity the identity key refuses to guess at, and a wrong claim moves somebody
 * else's listening history onto the wrong row.
 */
const claimByFingerprint = (
    arrivals: readonly IdentityCandidate[],
    departures: readonly IdentityCandidate[],
    alreadyInherited: ReadonlySet<string>,
    claimedArrivalIds: ReadonlySet<string>,
    claimedDepartureIds: ReadonlySet<string>,
): Map<string, string> => {
    return findUniqueFingerprintMatches(
        arrivals
            .filter(row => !alreadyInherited.has(row.id) && !claimedArrivalIds.has(row.id))
            .map(row => ({ id: row.id, fingerprint: row.fingerprint })),
        departures
            .filter(row => !claimedDepartureIds.has(row.id))
            .map(row => ({ id: row.id, fingerprint: row.fingerprint })),
    );
};

/**
 * Decides which freshly imported rows are really a song that just disappeared.
 *
 * The identity key goes first: same title, artists, album and length bucket, exactly one departure and
 * exactly one arrival. When that has nothing to say - a rename that also rewrote the tags - the byte
 * size and the exact length are tried, because those survive a retag. Neither pass guesses: a claim
 * that is not one-to-one attaches somebody else's listening history, which is worse than losing one.
 */
export const claimMovedSongs = (
    arrivals: readonly IdentityCandidate[],
    departures: readonly IdentityCandidate[],
): IdentityClaimResult => {
    const departedByKey = new Map<string, string[]>();
    for (const row of departures) {
        if (!row.identityKey) continue;
        const list = departedByKey.get(row.identityKey);
        if (list) list.push(row.id);
        else departedByKey.set(row.identityKey, [row.id]);
    }

    const arrivalCountByKey = new Map<string, number>();
    for (const row of arrivals) {
        if (!row.identityKey) continue;
        arrivalCountByKey.set(row.identityKey, (arrivalCountByKey.get(row.identityKey) ?? 0) + 1);
    }

    const inherited = new Map<string, string>();
    for (const row of arrivals) {
        if (!row.identityKey) continue;
        if ((arrivalCountByKey.get(row.identityKey) ?? 0) !== 1) continue;
        const departed = departedByKey.get(row.identityKey);
        if (!departed || departed.length !== 1) continue;
        inherited.set(row.id, departed[0]);
    }

    const inheritedByFingerprint = claimByFingerprint(
        arrivals,
        departures,
        new Set(inherited.keys()),
        new Set(inherited.keys()),
        new Set(inherited.values()),
    );
    for (const [arrivalId, departedId] of inheritedByFingerprint) {
        inherited.set(arrivalId, departedId);
    }

    const claimed = new Set(inherited.values());
    return {
        inherited,
        inheritedByFingerprint,
        orphanedIds: departures.map(row => row.id).filter(id => !claimed.has(id)),
    };
};
