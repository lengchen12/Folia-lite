import { describe, expect, it } from 'vitest';
import {
    buildPlaylistImportReportStats,
    filterPendingRows,
    resolveAutoAcceptChoices,
    rowHasPickableCandidate,
} from '@/components/shared/playlistImportReportModel';
import type {
    LibraryHomePlaylistImportReport,
    LibraryHomePlaylistImportUnresolvedRow,
} from '@/library/core/home/homeModel.contract';

// test/unit/components/shared/playlistImportReportModel.test.ts
// Pure rules behind the report sheet: which four lines it shows, what "全部接受" may write
// (exact layers only), and which rows are still pending after the user resolved some.

const candidate = (songId: string, kind: 'path' | 'metadata' | 'fingerprint' | 'fuzzy-single' | 'fuzzy-both') => ({
    songId,
    kind,
    label: `Song ${songId}`,
});

const row = (
    path: string,
    candidates: ReturnType<typeof candidate>[],
): LibraryHomePlaylistImportUnresolvedRow => ({ path, label: path, candidates });

const report = (rows: LibraryHomePlaylistImportUnresolvedRow[]): LibraryHomePlaylistImportReport => ({
    playlistId: 'playlist-1',
    playlistName: 'Road Trip',
    matched: 30,
    candidates: 2,
    unmatched: 1,
    duplicates: 3,
    rows,
});

describe('buildPlaylistImportReportStats', () => {
    it('always returns the four groups in the documented order, with counts and i18n keys', () => {
        const stats = buildPlaylistImportReportStats(report([]));

        expect(stats).toEqual([
            { id: 'matched', labelKey: 'localMusic.playlistImportReportMatched', count: 30 },
            { id: 'candidates', labelKey: 'localMusic.playlistImportReportCandidates', count: 2 },
            { id: 'unmatched', labelKey: 'localMusic.playlistImportReportUnmatched', count: 1 },
            { id: 'duplicates', labelKey: 'localMusic.playlistImportReportDuplicates', count: 3 },
        ]);
    });
});

describe('filterPendingRows', () => {
    it('returns no rows for a null report', () => {
        expect(filterPendingRows(null, new Set())).toEqual([]);
    });

    it('hides the paths the user already resolved and keeps the rest in order', () => {
        const pending = filterPendingRows(
            report([row('a.mp3', []), row('b.mp3', []), row('c.mp3', [])]),
            new Set(['b.mp3']),
        );

        expect(pending.map(entry => entry.path)).toEqual(['a.mp3', 'c.mp3']);
    });
});

describe('resolveAutoAcceptChoices', () => {
    it('accepts the best layer-1/2 candidate per row', () => {
        const choices = resolveAutoAcceptChoices([
            row('a.mp3', [candidate('path-hit', 'path')]),
            row('b.mp3', [candidate('meta-hit', 'metadata')]),
        ]);

        expect(choices).toEqual([
            { path: 'a.mp3', songId: 'path-hit' },
            { path: 'b.mp3', songId: 'meta-hit' },
        ]);
    });

    it('never auto-accepts the fingerprint layer or the fuzzy layers', () => {
        expect(resolveAutoAcceptChoices([row('a.mp3', [candidate('fingerprint-hit', 'fingerprint')])])).toEqual([]);
        expect(resolveAutoAcceptChoices([row('a.mp3', [candidate('fuzzy', 'fuzzy-single')])])).toEqual([]);
        expect(resolveAutoAcceptChoices([row('a.mp3', [candidate('fuzzy-both', 'fuzzy-both')])])).toEqual([]);
    });

    it('still takes a layer-1/2 candidate listed after a suggestion', () => {
        expect(resolveAutoAcceptChoices([row('a.mp3', [candidate('fuzzy', 'fuzzy-single'), candidate('exact', 'metadata')])]))
            .toEqual([{ path: 'a.mp3', songId: 'exact' }]);
    });

    it('skips rows that have no candidate at all', () => {
        expect(resolveAutoAcceptChoices([row('missing.mp3', [])])).toEqual([]);
    });
});

describe('rowHasPickableCandidate', () => {
    it('is true only when there is a candidate to click', () => {
        expect(rowHasPickableCandidate(row('a.mp3', [candidate('x', 'fuzzy-both')]))).toBe(true);
        expect(rowHasPickableCandidate(row('a.mp3', []))).toBe(false);
    });
});
