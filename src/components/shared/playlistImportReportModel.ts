import type {
    LibraryHomePlaylistImportReport,
    LibraryHomePlaylistImportUnresolvedRow,
} from '../../library/core/home/homeModel.contract';

// src/components/shared/playlistImportReportModel.ts
// Pure rules behind the import report sheet: the four stat lines, which candidate "全部接受" may write,
// and the row invariants. Kept out of the dialog so the parts that decide what gets written are testable
// without a DOM.

export type PlaylistImportReportStatId = 'matched' | 'candidates' | 'unmatched' | 'duplicates';

export type PlaylistImportReportStat = {
    id: PlaylistImportReportStatId;
    /** i18n key; the dialog calls t(key, { count }). */
    labelKey: string;
    count: number;
};

export const buildPlaylistImportReportStats = (
    report: LibraryHomePlaylistImportReport,
): PlaylistImportReportStat[] => [
    { id: 'matched', labelKey: 'localMusic.playlistImportReportMatched', count: report.matched },
    { id: 'candidates', labelKey: 'localMusic.playlistImportReportCandidates', count: report.candidates },
    { id: 'unmatched', labelKey: 'localMusic.playlistImportReportUnmatched', count: report.unmatched },
    { id: 'duplicates', labelKey: 'localMusic.playlistImportReportDuplicates', count: report.duplicates },
];

/** Rows still waiting in the sheet: the report as built, minus whatever the user already resolved. */
export const filterPendingRows = (
    report: LibraryHomePlaylistImportReport | null,
    resolvedPaths: ReadonlySet<string>,
): LibraryHomePlaylistImportUnresolvedRow[] => (
    report ? report.rows.filter(row => !resolvedPaths.has(row.path)) : []
);

export type PlaylistImportAutoAcceptChoice = { path: string; songId: string };

/** Layers 1–2 of the plan: the only ones "全部接受" may write on the user's behalf. */
const AUTO_ACCEPT_KINDS: ReadonlySet<string> = new Set(['path', 'metadata']);

/**
 * What "全部接受" writes: the best candidate per row, and only from layers 1–2 (path / metadata).
 * Fingerprint and fuzzy hits stay suggestions the user confirms one by one — the plan's rule for the
 * best-candidate bulk accept stops at layer 2, so a near match never gets written silently.
 */
export const resolveAutoAcceptChoices = (
    rows: readonly LibraryHomePlaylistImportUnresolvedRow[],
): PlaylistImportAutoAcceptChoice[] => rows.flatMap(row => {
    const best = row.candidates.find(candidate => AUTO_ACCEPT_KINDS.has(candidate.kind));
    return best ? [{ path: row.path, songId: best.songId }] : [];
});

/** Whether a row offers at least one candidate the user can click (any layer). */
export const rowHasPickableCandidate = (row: LibraryHomePlaylistImportUnresolvedRow): boolean => (
    row.candidates.length > 0
);
