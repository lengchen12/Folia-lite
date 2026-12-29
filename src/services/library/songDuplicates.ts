import type { LocalSong } from '../../types';
import {
    fingerprintOfSong,
    identityKeyOf,
    isSameFingerprint,
    normalizeIdentityText,
} from '../localMusicIdentity';
import { scoreSongToMissingSong } from './songDockets';

// src/services/library/songDuplicates.ts
// Read-only suspicion detection for duplicate library rows. Nothing here writes to the database
// or guesses a merge: the panel shows these groups with their evidence and a suggested row to keep,
// and the user decides. Missing/hidden rows are opt-in (they are old entries, not present files),
// and rows already absorbed by a present→present merge (`mergedIntoId`) never participate.
//
// The pair reasons are independent signals, unioned per pair and then merged into groups by
// connected components (A~B and B~C puts A, B and C in one group):
//   - same-path            two rows share one `filePath` (DB anomaly, strongest)
//   - same-fingerprint     exact file size + duration within ±200 ms (same bytes, renamed/retagged)
//   - same-identity-key    title + artists + album + 2 s duration bucket all agree
//   - title-merely-different  fingerprint agrees while the title does not (retagged upgrade)
//   - same-title-artist    normalized title and artists agree (title/artist feat placement folded),
//                          the album tags are compatible (equal, or one side has no tag), and the
//                          duration agrees within ±500 ms
//   - title-typo           same artists and version qualifiers, album tags compatible, duration
//                          within 1 s, and titles are similar by character-level similarity (≥0.6)
//                          or CJK bigram Dice (≥0.5)
//   - present-missing      a present row against a missing row, reusing the existing
//                          `scoreSongToMissingSong` ranking at its ≥0.3 suggestion floor

/** The stable evidence tokens a group can carry. UI maps them to localized copy. */
export type SongDuplicateEvidence =
    | 'same-path'
    | 'same-fingerprint'
    | 'same-identity-key'
    | 'title-merely-different'
    | 'same-title-artist'
    | 'title-typo'
    | 'present-missing';

/** Things the user should double-check before merging; never a refusal on their own. */
export type SongDuplicateWarning =
    | 'missing-file'
    | 'different-duration'
    | 'different-artists'
    | 'different-album';

export type SongDuplicateConfidence = 'high' | 'medium';

export interface SongDuplicateGroup {
    /** Members of the component, suggested survivor first. Always at least two rows. */
    songs: LocalSong[];
    /** Union of every pair reason inside the group, in stable priority order. */
    evidence: SongDuplicateEvidence[];
    /** `high` when any pair in the group matched on a strong signal. */
    confidence: SongDuplicateConfidence;
    /** Union of every pair caveat inside the group, in stable priority order. */
    warnings: SongDuplicateWarning[];
    /** Direct pair evidence. A connected component can contain members without a direct pair. */
    pairs: SongDuplicatePairEvidence[];
    /** True when some members only reach each other through an intermediate row. */
    hasIndirectPairs: boolean;
    /** Present row first, then the most complete metadata, then the earliest arrival. */
    suggestedKeepId: string;
}

export interface SongDuplicatePairEvidence {
    leftId: string;
    rightId: string;
    evidence: SongDuplicateEvidence[];
    warnings: SongDuplicateWarning[];
    confidence: SongDuplicateConfidence;
}

export interface SongDuplicateDetectionResult {
    groups: SongDuplicateGroup[];
}

export interface SongDuplicateDetectionOptions {
    /**
     * Include `availability === 'missing'` rows. They only pair against present rows through the
     * existing suggestion score; two missing rows are not paired with each other. Default false.
     */
    includeMissing?: boolean;
    /**
     * Include `hiddenByUser` rows (normally missing rows the user hid on purpose). Their own flag
     * stays on the row, and pairs carrying them get the `missing-file` warning when missing.
     * Default false.
     */
    includeHidden?: boolean;
    /** Maximum groups returned. Defaults to 30; `0` returns none. */
    limit?: number;
}

export const DEFAULT_DUPLICATE_GROUP_LIMIT = 30;

/** Same floor `songDockets.ts` uses to put a candidate in front of the user. */
const PRESENT_MISSING_SCORE_FLOOR = 0.3;

/** Two lengths this far apart are not the same recording for the typo rule. */
const TYPO_DURATION_TOLERANCE_MS = 1_000;
/** Same title/artist is only a duplicate when the recording length also agrees closely. */
const SAME_TITLE_ARTIST_DURATION_TOLERANCE_MS = 500;

const TYPO_CHAR_SIMILARITY_FLOOR = 0.6;
const TYPO_BIGRAM_SIMILARITY_FLOOR = 0.5;

/** Beyond the fingerprint's ±200 ms slack: two different takes, worth warning about. */
const WARNING_DURATION_DELTA_MS = 2_000;

/** A present↔missing score this high is strong enough to be "high" confidence. */
const PRESENT_MISSING_HIGH_SCORE = 0.75;

const EVIDENCE_ORDER: readonly SongDuplicateEvidence[] = [
    'same-path',
    'same-fingerprint',
    'same-identity-key',
    'title-merely-different',
    'same-title-artist',
    'title-typo',
    'present-missing',
];

const WARNING_ORDER: readonly SongDuplicateWarning[] = [
    'missing-file',
    'different-duration',
    'different-artists',
    'different-album',
];

const sortEvidence = (evidence: Iterable<SongDuplicateEvidence>): SongDuplicateEvidence[] => (
    Array.from(new Set(evidence)).sort((left, right) => (
        EVIDENCE_ORDER.indexOf(left) - EVIDENCE_ORDER.indexOf(right)
    ))
);

const sortWarnings = (warnings: Iterable<SongDuplicateWarning>): SongDuplicateWarning[] => (
    Array.from(new Set(warnings)).sort((left, right) => (
        WARNING_ORDER.indexOf(left) - WARNING_ORDER.indexOf(right)
    ))
);

const artistTextOf = (names: readonly string[] | undefined): string => (
    (names ?? [])
        .map(name => normalizeIdentityText(name))
        .filter(Boolean)
        .sort()
        .join(' ')
);

/**
 * Splits artists credited inside a title ("孤儿 (feat. 苦荣)") from the title itself, so an old
 * row with the featured artist in the title and a new row listing them in `artistNames` still
 * compare equal. Mirrors the split `songDockets.ts` uses for scoring.
 */
const splitFeaturedTitle = (title: string): { title: string; featured: string } => {
    const tokens = title.split(' ').filter(Boolean);
    const marker = tokens.findIndex(token => token === 'feat' || token === 'ft' || token === 'featuring');
    if (marker <= 0) return { title, featured: '' };
    return {
        title: tokens.slice(0, marker).join(' '),
        featured: tokens.slice(marker + 1).join(' '),
    };
};

const withFeaturedArtists = (artists: string, featured: string): string => {
    if (!featured) return artists;
    return Array.from(new Set([...artists.split(' '), ...featured.split(' ')].filter(Boolean)))
        .sort()
        .join(' ');
};

/**
 * Separates version qualifiers such as "(Live)" or "(Russian)" from the song title itself.
 * A featured-artist bracket stays in the text so `splitFeaturedTitle` still folds it into artists.
 * Two rows differing only by a version qualifier are different recordings, not title typos.
 */
const extractVersionQualifiers = (rawTitle: string): { title: string; qualifiers: string } => {
    const qualifiers: string[] = [];
    const title = rawTitle.normalize('NFKC').replace(
        /[(\[（【]([^)\]）】]*)[)\]）】]/g,
        (match, inner: string) => {
            const normalizedInner = normalizeIdentityText(inner);
            const marker = normalizedInner.split(' ')[0];
            if (marker === 'feat' || marker === 'ft' || marker === 'featuring') return match;
            if (normalizedInner) qualifiers.push(normalizedInner);
            return ' ';
        },
    );
    return { title, qualifiers: qualifiers.join(' | ') };
};

const withoutDigits = (text: string): string => text.replace(/\d+/g, '').trim();

/** Character-level similarity on code points, 0..1: 1 - Levenshtein / longer length. */
const charSimilarity = (left: string, right: string): number => {
    if (!left || !right) return 0;
    if (left === right) return 1;
    const a = Array.from(left);
    const b = Array.from(right);
    const maxLength = Math.max(a.length, b.length);
    if (maxLength === 0) return 0;

    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
        const current: number[] = [i];
        for (let j = 1; j <= b.length; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            current[j] = Math.min(
                previous[j] + 1,
                current[j - 1] + 1,
                previous[j - 1] + cost,
            );
        }
        previous = current;
    }
    return 1 - previous[b.length] / maxLength;
};

/**
 * CJK titles rarely have spaces, so token overlap calls "孤儿" and "孤儿仔" completely different.
 * Character bigrams keep a near-rename visible: Dice = 2 * shared / total bigrams.
 */
const cjkBigramSimilarity = (left: string, right: string): number => {
    if (!left || !right) return 0;
    const hasCjk = (text: string): boolean => /[\u3400-\u9fff]/.test(text);
    if (!hasCjk(left) || !hasCjk(right)) return 0;
    const pairsOf = (text: string): Set<string> => {
        const compact = text.replace(/\s+/g, '');
        if (compact.length < 2) return new Set(compact ? [compact] : []);
        const pairs = new Set<string>();
        for (let index = 0; index + 1 < compact.length; index += 1) pairs.add(compact.slice(index, index + 2));
        return pairs;
    };
    const a = pairsOf(left);
    const b = pairsOf(right);
    let shared = 0;
    for (const pair of a) {
        if (b.has(pair)) shared += 1;
    }
    return a.size + b.size === 0 ? 0 : (2 * shared) / (a.size + b.size);
};

type SongIdentity = {
    /** Normalized title with `feat` and version qualifiers split out. */
    title: string;
    /** Normalized version qualifiers such as `live` / `russian`, in source order. */
    qualifiers: string;
    /** Normalized, sorted artists with the title's featured credit folded in. */
    artists: string;
    album: string;
    identityKey: string | null;
    durationMs: number;
    path: string;
};

const normalizePath = (filePath: string | undefined): string => (
    (filePath ?? '').trim().replace(/\\/g, '/')
);

const readSongIdentity = (song: LocalSong): SongIdentity => {
    const metadata = song.importedMetadata;
    const fileName = song.fileName;
    const fileStem = fileName.replace(/\.[^.\\/]+$/, '').trim();
    const rawTitle = (song.title || metadata.title || fileStem || '').trim();
    const parsedTitle = extractVersionQualifiers(rawTitle);
    const split = splitFeaturedTitle(normalizeIdentityText(parsedTitle.title));
    const artists = withFeaturedArtists(
        artistTextOf(metadata.artistNames),
        split.featured,
    );
    // Prefer the key computed from the fields, so a stale stored `identityKey` (only written by
    // scans) cannot hide a duplicate; fall back to the stored key when the row has no title.
    const computedKey = identityKeyOf({
        title: rawTitle,
        artistNames: metadata.artistNames,
        albumName: metadata.albumName,
        durationMs: song.duration,
    });
    return {
        title: split.title,
        qualifiers: parsedTitle.qualifiers,
        artists,
        album: normalizeIdentityText(metadata.albumName),
        identityKey: computedKey ?? (song.identityKey?.trim() || null),
        durationMs: Number.isFinite(song.duration) && song.duration > 0 ? song.duration : 0,
        path: normalizePath(song.filePath),
    };
};

type PairAnalysis = {
    evidence: SongDuplicateEvidence[];
    warnings: SongDuplicateWarning[];
    confidence: SongDuplicateConfidence;
};

const analyzePair = (
    left: LocalSong,
    leftIdentity: SongIdentity,
    right: LocalSong,
    rightIdentity: SongIdentity,
): PairAnalysis | null => {
    const leftMissing = left.availability === 'missing';
    const rightMissing = right.availability === 'missing';
    // Two missing rows are both old entries; suggesting a merge between them has no present file
    // to keep, so only present↔present and present↔missing pairs are considered.
    if (leftMissing && rightMissing) return null;

    const evidence: SongDuplicateEvidence[] = [];
    const warnings: SongDuplicateWarning[] = [];

    const samePath = leftIdentity.path !== '' && leftIdentity.path === rightIdentity.path;
    const sameFingerprint = isSameFingerprint(fingerprintOfSong(left), fingerprintOfSong(right));
    const sameIdentityKey = leftIdentity.identityKey !== null
        && leftIdentity.identityKey === rightIdentity.identityKey;
    const titlesEqual = leftIdentity.title !== ''
        && leftIdentity.title === rightIdentity.title
        && leftIdentity.qualifiers === rightIdentity.qualifiers;
    const artistsEqual = leftIdentity.artists === rightIdentity.artists;
    const titlesDiffer = leftIdentity.title !== rightIdentity.title
        || leftIdentity.qualifiers !== rightIdentity.qualifiers;
    const durationDiff = leftIdentity.durationMs > 0 && rightIdentity.durationMs > 0
        ? Math.abs(leftIdentity.durationMs - rightIdentity.durationMs)
        : null;

    if (samePath) evidence.push('same-path');
    if (sameFingerprint) evidence.push('same-fingerprint');
    if (sameIdentityKey) evidence.push('same-identity-key');
    if (sameFingerprint && titlesDiffer) evidence.push('title-merely-different');
    const albumConflict = leftIdentity.album !== ''
        && rightIdentity.album !== ''
        && leftIdentity.album !== rightIdentity.album;
    if (
        titlesEqual
        && artistsEqual
        && leftIdentity.artists !== ''
        && !albumConflict
        && durationDiff !== null
        && durationDiff <= SAME_TITLE_ARTIST_DURATION_TOLERANCE_MS
    ) {
        evidence.push('same-title-artist');
    }

    const durationClose = durationDiff !== null
        && durationDiff <= TYPO_DURATION_TOLERANCE_MS;
    if (
        leftIdentity.title !== rightIdentity.title
        && leftIdentity.title !== ''
        && rightIdentity.title !== ''
        && leftIdentity.qualifiers === rightIdentity.qualifiers
        && leftIdentity.artists !== ''
        && artistsEqual
        && durationClose
        && !albumConflict
        && withoutDigits(leftIdentity.title) !== withoutDigits(rightIdentity.title)
        && (
            charSimilarity(leftIdentity.title, rightIdentity.title) >= TYPO_CHAR_SIMILARITY_FLOOR
            || cjkBigramSimilarity(leftIdentity.title, rightIdentity.title) >= TYPO_BIGRAM_SIMILARITY_FLOOR
        )
    ) {
        evidence.push('title-typo');
    }

    let presentMissingHigh = false;
    if (leftMissing !== rightMissing) {
        const present = leftMissing ? right : left;
        const missing = leftMissing ? left : right;
        const score = scoreSongToMissingSong(present, missing);
        if (score >= PRESENT_MISSING_SCORE_FLOOR) {
            evidence.push('present-missing');
            presentMissingHigh = score >= PRESENT_MISSING_HIGH_SCORE;
        }
    }

    if (evidence.length === 0) return null;

    if (leftMissing || rightMissing) warnings.push('missing-file');
    if (
        leftIdentity.durationMs > 0
        && rightIdentity.durationMs > 0
        && Math.abs(leftIdentity.durationMs - rightIdentity.durationMs) > WARNING_DURATION_DELTA_MS
    ) {
        warnings.push('different-duration');
    }
    if (!artistsEqual) warnings.push('different-artists');
    if (albumConflict) {
        warnings.push('different-album');
    }

    const strongEvidence = evidence.some(reason => (
        reason === 'same-path'
        || reason === 'same-fingerprint'
        || reason === 'same-identity-key'
        || reason === 'title-merely-different'
    ));
    return {
        evidence: sortEvidence(evidence),
        warnings: sortWarnings(warnings),
        confidence: strongEvidence || presentMissingHigh ? 'high' : 'medium',
    };
};

type MergedSongFlag = { mergedIntoId?: unknown };

/** Present→present merges leave the absorbed row hidden with `mergedIntoId`; never suggest it. */
const isMergedSong = (song: LocalSong): boolean => {
    const flag = (song as LocalSong & MergedSongFlag).mergedIntoId;
    return typeof flag === 'string' ? flag.trim() !== '' : Boolean(flag);
};

const isCandidate = (
    song: LocalSong,
    includeMissing: boolean,
    includeHidden: boolean,
): boolean => {
    if (isMergedSong(song)) return false;
    if (!includeHidden && song.hiddenByUser) return false;
    if (!includeMissing && song.availability === 'missing') return false;
    return true;
};

const presenceRank = (song: LocalSong): number => (
    song.availability === 'missing' || song.hiddenByUser ? 1 : 0
);

const metadataCompleteness = (song: LocalSong): number => {
    const metadata = song.importedMetadata;
    let points = 0;
    if (normalizeIdentityText(song.title || metadata.title)) points += 1;
    if (metadata.artistNames.some(name => normalizeIdentityText(name))) points += 1;
    if (normalizeIdentityText(metadata.albumName)) points += 1;
    if (Number.isFinite(song.duration) && song.duration > 0) points += 1;
    if (song.localCoverAssetId || song.localCoverSource) points += 1;
    if (song.localLyricsContent || song.localLyricsAssetId) points += 1;
    if (song.releaseYear) points += 1;
    return points;
};

const arrivalRank = (song: LocalSong): number => (
    Number.isFinite(song.addedAt) && song.addedAt > 0 ? song.addedAt : Number.POSITIVE_INFINITY
);

/**
 * Suggested survivor: present beats missing/hidden; then the row with more complete metadata;
 * then the one that arrived earlier; then the id keeps the order deterministic.
 */
const compareKeepPreference = (left: LocalSong, right: LocalSong): number => {
    const presence = presenceRank(left) - presenceRank(right);
    if (presence !== 0) return presence;
    const completeness = metadataCompleteness(right) - metadataCompleteness(left);
    if (completeness !== 0) return completeness;
    const leftArrival = arrivalRank(left);
    const rightArrival = arrivalRank(right);
    if (leftArrival !== rightArrival) return leftArrival < rightArrival ? -1 : 1;
    return left.id.localeCompare(right.id);
};

const confidenceRank = (confidence: SongDuplicateConfidence): number => (
    confidence === 'high' ? 0 : 1
);

const strongestEvidenceRank = (evidence: readonly SongDuplicateEvidence[]): number => (
    evidence.length === 0 ? EVIDENCE_ORDER.length : EVIDENCE_ORDER.indexOf(evidence[0])
);

/**
 * Groups library rows suspected to be the same song. Pure and read-only: the caller passes the
 * rows it already loaded, nothing here touches the database, files or the network.
 */
export const detectSongDuplicates = (
    songs: readonly LocalSong[],
    options: SongDuplicateDetectionOptions = {},
): SongDuplicateDetectionResult => {
    const includeMissing = options.includeMissing === true;
    const includeHidden = options.includeHidden === true;
    const limit = options.limit === undefined
        ? DEFAULT_DUPLICATE_GROUP_LIMIT
        : Math.max(0, Math.floor(options.limit));
    if (limit === 0 || songs.length < 2) return { groups: [] };

    const active = songs.filter(song => isCandidate(song, includeMissing, includeHidden));
    if (active.length < 2) return { groups: [] };

    const identities = active.map(readSongIdentity);
    const parent = active.map((_, index) => index);
    const find = (index: number): number => {
        let root = index;
        while (parent[root] !== root) root = parent[root];
        let cursor = index;
        while (parent[cursor] !== cursor) {
            const next = parent[cursor];
            parent[cursor] = root;
            cursor = next;
        }
        return root;
    };
    const union = (left: number, right: number): void => {
        const leftRoot = find(left);
        const rightRoot = find(right);
        if (leftRoot === rightRoot) return;
        if (leftRoot < rightRoot) parent[rightRoot] = leftRoot;
        else parent[leftRoot] = rightRoot;
    };

    // Candidate buckets instead of comparing every row with every row. Every rule in analyzePair
    // has a cheap index key here; pairs that appear in more than one bucket are evaluated once.
    const pairs: { left: number; right: number; analysis: PairAnalysis }[] = [];
    const seenPairs = new Set<string>();
    const propose = (left: number, right: number): void => {
        if (left === right) return;
        const first = left < right ? left : right;
        const second = left < right ? right : left;
        const key = `${first}:${second}`;
        if (seenPairs.has(key)) return;
        seenPairs.add(key);
        const analysis = analyzePair(active[first], identities[first], active[second], identities[second]);
        if (!analysis) return;
        pairs.push({ left: first, right: second, analysis });
        union(first, second);
    };
    const proposeAll = (indices: readonly number[]): void => {
        for (let leftIndex = 0; leftIndex < indices.length; leftIndex += 1) {
            for (let rightIndex = leftIndex + 1; rightIndex < indices.length; rightIndex += 1) {
                propose(indices[leftIndex], indices[rightIndex]);
            }
        }
    };
    const proposeNearDuration = (indices: readonly number[], toleranceMs: number): void => {
        const sorted = indices
            .filter(index => identities[index].durationMs > 0)
            .sort((left, right) => (
                identities[left].durationMs - identities[right].durationMs
                || left - right
            ));
        for (let leftIndex = 0; leftIndex < sorted.length; leftIndex += 1) {
            for (let rightIndex = leftIndex + 1; rightIndex < sorted.length; rightIndex += 1) {
                const delta = identities[sorted[rightIndex]].durationMs - identities[sorted[leftIndex]].durationMs;
                if (delta > toleranceMs) break;
                propose(sorted[leftIndex], sorted[rightIndex]);
            }
        }
    };
    const addToBucket = (buckets: Map<string | number, number[]>, key: string | number | null, index: number): void => {
        if (key === null || key === '') return;
        const bucket = buckets.get(key);
        if (bucket) bucket.push(index);
        else buckets.set(key, [index]);
    };

    const byPath = new Map<string, number[]>();
    const byIdentityKey = new Map<string, number[]>();
    const byTitleArtist = new Map<string, number[]>();
    const byTypo = new Map<string, number[]>();
    const byFingerprintSize = new Map<number, number[]>();
    const missingIndices: number[] = [];
    const presentIndices: number[] = [];
    for (let index = 0; index < active.length; index += 1) {
        const identity = identities[index];
        if (active[index].availability === 'missing') missingIndices.push(index);
        else presentIndices.push(index);
        addToBucket(byPath, identity.path, index);
        addToBucket(byIdentityKey, identity.identityKey, index);
        if (identity.title && identity.artists) {
            addToBucket(
                byTitleArtist,
                `${identity.title}\u0000${identity.qualifiers}\u0000${identity.artists}`,
                index,
            );
            addToBucket(byTypo, `${identity.artists}\u0000${identity.qualifiers}`, index);
        }
        const fingerprint = fingerprintOfSong(active[index]);
        const size = fingerprint.size;
        const duration = fingerprint.durationMs;
        if (
            typeof size === 'number' && Number.isFinite(size) && size > 0
            && typeof duration === 'number' && Number.isFinite(duration) && duration > 0
        ) {
            addToBucket(byFingerprintSize, size, index);
        }
    }

    for (const bucket of byPath.values()) proposeAll(bucket);
    for (const bucket of byIdentityKey.values()) proposeAll(bucket);
    for (const bucket of byFingerprintSize.values()) proposeNearDuration(bucket, 200);
    for (const bucket of byTitleArtist.values()) {
        proposeNearDuration(bucket, SAME_TITLE_ARTIST_DURATION_TOLERANCE_MS);
    }
    for (const bucket of byTypo.values()) proposeNearDuration(bucket, TYPO_DURATION_TOLERANCE_MS);
    if (missingIndices.length > 0) {
        for (const missingIndex of missingIndices) {
            for (const presentIndex of presentIndices) propose(missingIndex, presentIndex);
        }
    }
    if (pairs.length === 0) return { groups: [] };

    const membersByRoot = new Map<number, number[]>();
    for (let index = 0; index < active.length; index += 1) {
        const root = find(index);
        const members = membersByRoot.get(root);
        if (members) members.push(index);
        else membersByRoot.set(root, [index]);
    }

    const groups: SongDuplicateGroup[] = [];
    for (const members of membersByRoot.values()) {
        if (members.length < 2) continue;
        const memberSet = new Set(members);
        const evidence = new Set<SongDuplicateEvidence>();
        const warnings = new Set<SongDuplicateWarning>();
        const groupPairs: SongDuplicatePairEvidence[] = [];
        let confidence: SongDuplicateConfidence = 'medium';
        for (const pair of pairs) {
            if (!memberSet.has(pair.left)) continue;
            groupPairs.push({
                leftId: active[pair.left].id,
                rightId: active[pair.right].id,
                evidence: pair.analysis.evidence,
                warnings: pair.analysis.warnings,
                confidence: pair.analysis.confidence,
            });
            for (const reason of pair.analysis.evidence) evidence.add(reason);
            for (const warning of pair.analysis.warnings) warnings.add(warning);
            if (pair.analysis.confidence === 'high') confidence = 'high';
        }
        groupPairs.sort((left, right) => (
            left.leftId.localeCompare(right.leftId) || left.rightId.localeCompare(right.rightId)
        ));

        const membersSongs = members
            .map(index => active[index])
            .sort(compareKeepPreference);
        groups.push({
            songs: membersSongs,
            evidence: sortEvidence(evidence),
            confidence,
            warnings: sortWarnings(warnings),
            pairs: groupPairs,
            hasIndirectPairs: members.length > 2 && groupPairs.length < (members.length * (members.length - 1)) / 2,
            suggestedKeepId: membersSongs[0].id,
        });
    }

    groups.sort((left, right) => (
        confidenceRank(left.confidence) - confidenceRank(right.confidence)
        || strongestEvidenceRank(left.evidence) - strongestEvidenceRank(right.evidence)
        || right.songs.length - left.songs.length
        || left.suggestedKeepId.localeCompare(right.suggestedKeepId)
    ));
    return { groups: groups.slice(0, limit) };
};
