import { describe, expect, it } from 'vitest';
import {
    byNewestDraft,
    isDraftUsable,
    isLyricsDraft,
    isLyricsDraftKind,
    LYRICS_DRAFT_MAX_BYTES,
    LYRICS_DRAFT_MAX_COUNT,
    LYRICS_DRAFT_TTL_MS,
    planLyricsDraftPrune,
    type LyricsDraft,
} from '../../../src/services/lyrics/lyricsDraftModel';

const NOW = 1_800_000_000_000;

const draft = (overrides: Partial<LyricsDraft> = {}): LyricsDraft => ({
    songId: 'song-1',
    kind: 'asr',
    fia: '{"format":"folia-lyricdata"}',
    lines: 12,
    chars: 340,
    refined: false,
    createdAt: NOW - 1000,
    ...overrides,
});

describe('lyricsDraftModel', () => {
    it('keeps the agreed limits', () => {
        expect(LYRICS_DRAFT_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
        expect(LYRICS_DRAFT_MAX_COUNT).toBe(200);
        expect(LYRICS_DRAFT_MAX_BYTES).toBe(512 * 1024);
    });

    it('accepts only the two draft kinds', () => {
        expect(isLyricsDraftKind('asr')).toBe(true);
        expect(isLyricsDraftKind('wordTiming')).toBe(true);
        expect(isLyricsDraftKind('manual')).toBe(false);
        expect(isLyricsDraftKind(undefined)).toBe(false);
    });

    it('rejects rows whose shape is wrong', () => {
        expect(isLyricsDraft(draft())).toBe(true);
        expect(isLyricsDraft(null)).toBe(false);
        expect(isLyricsDraft({})).toBe(false);
        expect(isLyricsDraft(draft({ fia: 42 as unknown as string }))).toBe(false);
        expect(isLyricsDraft(draft({ kind: 'manual' as unknown as LyricsDraft['kind'] }))).toBe(false);
        expect(isLyricsDraft(draft({ createdAt: Number.NaN }))).toBe(false);
        expect(isLyricsDraft(draft({ songId: '' }))).toBe(false);
    });

    it('treats a draft past its TTL as unusable', () => {
        expect(isDraftUsable(draft(), NOW)).toBe(true);
        expect(isDraftUsable(draft({ createdAt: NOW - LYRICS_DRAFT_TTL_MS }), NOW)).toBe(true);
        expect(isDraftUsable(draft({ createdAt: NOW - LYRICS_DRAFT_TTL_MS - 1 }), NOW)).toBe(false);
    });

    it('treats an empty, oversized, or clock-skewed draft as unusable', () => {
        expect(isDraftUsable(draft({ fia: '' }), NOW)).toBe(false);
        expect(isDraftUsable(draft({ fia: 'x'.repeat(LYRICS_DRAFT_MAX_BYTES + 1) }), NOW)).toBe(false);
        expect(isDraftUsable(draft({ createdAt: NOW + 5000 }), NOW)).toBe(false);
    });

    it('sorts newest first', () => {
        const older = draft({ songId: 'older', createdAt: NOW - 10_000 });
        const newer = draft({ songId: 'newer', createdAt: NOW - 10 });
        expect([older, newer].sort(byNewestDraft).map(item => item.songId)).toEqual(['newer', 'older']);
    });

    it('drops expired drafts and keeps the rest, newest first', () => {
        const plan = planLyricsDraftPrune([
            draft({ songId: 'old', createdAt: NOW - LYRICS_DRAFT_TTL_MS - 1 }),
            draft({ songId: 'fresh', createdAt: NOW - 500 }),
            draft({ songId: 'empty', fia: '' }),
        ], NOW);
        expect(plan.drop.sort()).toEqual(['empty', 'old']);
        expect(plan.keep.map(item => item.songId)).toEqual(['fresh']);
    });

    it('keeps only the newest drafts past the count limit', () => {
        const drafts = Array.from({ length: 5 }, (_, index) => draft({
            songId: `song-${index}`,
            // song-0 is the newest, song-4 the oldest.
            createdAt: NOW - index * 1000,
        }));
        const plan = planLyricsDraftPrune(drafts, NOW, 3);
        expect(plan.keep.map(item => item.songId)).toEqual(['song-0', 'song-1', 'song-2']);
        expect(plan.drop.sort()).toEqual(['song-3', 'song-4']);
    });
});
