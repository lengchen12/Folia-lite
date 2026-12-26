import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    searchAmllLyrics,
    getAmllLyrics,
    cancelAmllLyrics,
    type AmllSearchCandidate,
} from '@/services/amll/amllApi';

const candidate: AmllSearchCandidate = {
    key: 'ncm:1',
    sourceLabel: 'NCM',
    platform: 'ncm',
    platformId: '1',
    title: 'Track',
    artists: ['Artist'],
    albums: ['Album'],
    musicNames: ['Track'],
    artistNames: ['Artist'],
    albumNames: ['Album'],
    ncmMusicIds: ['1'],
    qqMusicIds: [],
};

const stubElectron = (electron: Record<string, unknown>) => {
    (globalThis as unknown as { window?: unknown }).window = { electron };
};

afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
    vi.restoreAllMocks();
});

describe('amllApi', () => {
    it('returns unavailable when window.electron is missing', async () => {
        const result = await searchAmllLyrics({ musicName: 'Track' });
        expect(result).toEqual({
            ok: false,
            error: { kind: 'invalid-response', message: 'AMLL electron bridge unavailable' },
        });
    });

    it('normalizes rejections into network errors', async () => {
        stubElectron({
            amllLyricsSearch: vi.fn().mockRejectedValue(new Error('boom')),
        });
        const result = await searchAmllLyrics({ musicName: 'Track' });
        expect(result).toEqual({ ok: false, error: { kind: 'network', message: 'boom' } });
    });

    it('keeps rate-limited errors from the bridge', async () => {
        stubElectron({
            amllLyricsGet: vi.fn().mockResolvedValue({
                ok: false,
                error: { kind: 'http', status: 429, message: 'too many' },
            }),
        });
        const result = await getAmllLyrics({ platform: 'ncm', id: '1' });
        expect(result).toEqual({
            ok: false,
            error: { kind: 'http', status: 429, message: 'too many' },
        });
    });

    it('rejects malformed search payloads as invalid-response', async () => {
        stubElectron({
            amllLyricsSearch: vi.fn().mockResolvedValue({ ok: true, data: [{ key: 'missing-fields' }] }),
        });
        const result = await searchAmllLyrics({ musicName: 'Track' });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.kind).toBe('invalid-response');
    });

    it('parses valid candidates and raw lyrics', async () => {
        stubElectron({
            amllLyricsSearch: vi.fn().mockResolvedValue({ ok: true, data: [candidate] }),
            amllLyricsGet: vi.fn().mockResolvedValue({
                ok: true,
                data: { platform: 'ncm', id: '1', raw: '<tt/>' },
            }),
            amllLyricsCancel: vi.fn().mockResolvedValue({ ok: true }),
        });
        await expect(searchAmllLyrics({ musicName: 'Track' })).resolves.toEqual({ ok: true, data: [candidate] });
        await expect(getAmllLyrics({ platform: 'ncm', id: '1' })).resolves.toEqual({
            ok: true,
            data: { platform: 'ncm', id: '1', raw: '<tt/>' },
        });
        await expect(cancelAmllLyrics()).resolves.toEqual({ ok: true, data: null });
    });
});
