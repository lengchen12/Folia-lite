import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { YearReviewRecord } from '../../../src/types/yearReview';

// AI 文案这一层回答两个问题：什么时候用模型、什么时候老实退回模板；
// 以及「一半成功」怎么处理——句子到了就先用句子，信没来就退回模板信。

const flags = { on: false };
const lyrics = new Map<string, { localLyricsContent?: string }>();
const calls: Payload[] = [];
let handler: ((payload: Payload) => Promise<unknown>) | null = null;

vi.mock('../../../src/stores/useSmartPlaylistSettingsStore', () => ({
    yearReviewAiOn: () => flags.on,
}));

vi.mock('../../../src/services/appDatabase', () => ({
    appDatabase: {
        local_music: {
            get: (id: string) => Promise.resolve(lyrics.get(id) ?? null),
        },
    },
}));

type Payload = {
    scope?: 'year' | 'career';
    year?: number;
    throughDay?: number;
    part?: string;
    wantOpening?: boolean;
    pages?: Array<{ key: string; facts?: string }>;
    songs?: Array<{ title?: string; snippet?: string }>;
    song?: { title: string; artist: string };
    lyrics?: string;
    facts?: string;
};

import { requestYearReviewProse } from '../../../src/services/yearReview/yearReviewAi';

const record = (): YearReviewRecord => ({
    id: '2024',
    scope: 'year',
    year: 2024,
    generatedAt: 1,
    throughDay: 1,
    signature: 'sig',
    stats: {
        year: 2024,
        throughDay: 1,
        encounterDay: 1,
        daysListened: 10,
        plays: 100,
        completed: 80,
        skipped: 5,
        heardMs: 3_600_000,
        songs: 20,
        longestStreak: 3,
        dailyRows: 60,
    } as YearReviewRecord['stats'],
    pages: [
        { kind: 'encounter', key: 'encounter', firstDay: 1, daysSinceFirstDay: 9, daysListened: 10 },
        {
            kind: 'top-songs',
            key: 'top-songs',
            songs: [
                { id: 'song-a', title: 'Alpha', artist: 'Ann', album: 'A', coverAssetId: null, durationMs: 1000, year: 2000, plays: 12, heardMs: 12000 },
            ],
        },
        { kind: 'letter', key: 'letter' },
    ],
    prose: { source: 'template', opening: '', pages: {}, essay: '' },
});


const wideRecord = (): YearReviewRecord => {
    const base = record();
    const extra = [
        { kind: 'rhythm', key: 'rhythm', hours: [], weekdays: [], lateNightPlays: 0, peakHour: null, peakWeekday: null },
        {
            kind: 'anthem',
            key: 'anthem',
            song: { id: 'song-b', title: 'Beta', artist: 'Ben', album: 'B', coverAssetId: null, durationMs: 1000, year: 2001, plays: 9, heardMs: 9000 },
            firstPlayedAt: null,
            lastPlayedAt: null,
        },
        { kind: 'credits', key: 'credits', artists: [], albums: [], decades: [] },
        { kind: 'ratings', key: 'ratings', counts: [], newPlaylists: 0 },
        { kind: 'unheard', key: 'unheard', familiarArtists: 0, unheardTotal: 0, groups: [] },
    ] as unknown as YearReviewRecord['pages'];
    return { ...base, pages: [...base.pages.slice(0, 2), ...extra, base.pages[2]] };
};

const recordWithUnheard = (): YearReviewRecord => {
    const base = wideRecord();
    const rest = base.pages.filter(page => page.kind !== 'unheard');
    return {
        ...base,
        pages: [...rest, {
            kind: 'unheard',
            key: 'unheard',
            familiarArtists: 1,
            unheardTotal: 3,
            groups: [{
                artist: 'Ann',
                plays: 12,
                songs: [
                    { id: 'song-c', title: 'Gamma', artist: 'Ann', album: 'A', coverAssetId: null, durationMs: 1000, year: 2002, plays: 0, heardMs: 0 },
                    { id: 'song-d', title: 'Delta', artist: 'Ann', album: 'A', coverAssetId: null, durationMs: 1000, year: 2003, plays: 0, heardMs: 0 },
                ],
            }],
        }] as unknown as YearReviewRecord['pages'],
    };
};

// 2026-12-08 之前的快照：遗珠页是平铺的，没有 groups。读它不能崩。
const legacyRecord = (): YearReviewRecord => {
    const base = wideRecord();
    return {
        ...base,
        pages: [...base.pages, {
            kind: 'unheard',
            key: 'unheard',
            addedThisYear: 4,
            playedThisYear: 1,
            unheardTotal: 3,
            unheard: [
                { id: 'song-c', title: 'Gamma', artist: 'Ann', album: 'A', coverAssetId: null, durationMs: 1000, year: 2002, plays: 0, heardMs: 0 },
            ],
        }] as unknown as YearReviewRecord['pages'],
    };
};

const wire = (impl: (payload: Payload) => Promise<unknown>) => {
    calls.length = 0;
    handler = impl;
    (globalThis as unknown as { window: unknown }).window = {
        electron: {
            generateYearReview: (payload: Payload) => {
                calls.push(payload);
                return (handler as typeof impl)(payload);
            },
        },
    };
};

const byPart = (part: string) => calls.filter(call => call.part === part);

describe('requestYearReviewProse', () => {
    beforeEach(() => {
        flags.on = false;
        lyrics.clear();
        handler = null;
    });

    it('does not call the model when the switch is off', async () => {
        wire(async () => ({ opening: 'x' }));
        expect(await requestYearReviewProse(record(), 'zh-CN')).toBeNull();
        expect(calls).toHaveLength(0);
    });

    it('keeps both halves when both come back', async () => {
        flags.on = true;
        wire(async payload => (payload.part === 'letter'
            ? { essay: ' 这一年你听了很久。 ' }
            : { opening: ' 那年冬天 ', pages: { encounter: ' 一月的一天 ', 'top-songs': '' } }));
        const prose = await requestYearReviewProse(record(), 'zh-CN');
        expect(prose).toEqual({ opening: '那年冬天', pages: { encounter: '一月的一天' }, essay: '这一年你听了很久。' });
        expect(byPart('lines')).toHaveLength(1);
        expect(byPart('letter')).toHaveLength(1);
    });

    it('keeps the sentences when the letter fails', async () => {
        flags.on = true;
        wire(async payload => {
            if (payload.part === 'letter') throw new Error('no key');
            return { opening: '开场', pages: { encounter: '一句' } };
        });
        const prose = await requestYearReviewProse(record(), 'zh-CN');
        expect(prose).toEqual({ opening: '开场', pages: { encounter: '一句' }, essay: '' });
    });

    it('keeps the letter when the sentences fail', async () => {
        flags.on = true;
        wire(async payload => {
            if (payload.part === 'letter') return { essay: '信念' };
            throw new Error('timeout');
        });
        const prose = await requestYearReviewProse(record(), 'zh-CN');
        expect(prose).toEqual({ opening: '', pages: {}, essay: '信念' });
    });

    it('returns null only when both halves fail or come back empty', async () => {
        flags.on = true;
        wire(async () => ({ opening: '  ', pages: {} }));
        expect(await requestYearReviewProse(record(), 'zh-CN')).toBeNull();

        wire(async () => { throw new Error('offline'); });
        expect(await requestYearReviewProse(record(), 'zh-CN')).toBeNull();
    });

    it('does nothing when the main process has no handler', async () => {
        flags.on = true;
        (globalThis as unknown as { window: unknown }).window = { electron: {} };
        expect(await requestYearReviewProse(record(), 'zh-CN')).toBeNull();
    });

    it('sends lyric lines only to the letter, and strips the timestamps', async () => {
        flags.on = true;
        lyrics.set('song-a', { localLyricsContent: '[00:01.00]第一行歌词\n[00:03.00]第二行歌词\n[00:05.00]第三行' });
        wire(async payload => (payload.part === 'letter'
            ? { essay: 'ok' }
            : { opening: 'x', pages: { encounter: 'y' } }));
        await requestYearReviewProse(record(), 'zh-CN');
        const letter = byPart('letter')[0];
        const lines = byPart('lines')[0];
        expect(letter?.songs?.[0]?.snippet).toBe('第一行歌词 / 第二行歌词');
        expect(lines?.songs?.[0]?.snippet).toBeUndefined();
    });

    it('sends the page sentences four at a time, and only the first batch asks for the opening', async () => {
        flags.on = true;
        wire(async payload => ({
            opening: payload.wantOpening ? '开场' : '不该出现',
            pages: Object.fromEntries((payload.pages ?? []).map(page => [page.key, '一句'])),
        }));
        const prose = await requestYearReviewProse(wideRecord(), 'zh-CN');
        const batches = byPart('lines');
        expect(batches).toHaveLength(2);
        expect(batches[0].pages?.map(page => page.key)).toHaveLength(4);
        expect(batches[1].pages?.map(page => page.key)).toHaveLength(3);
        expect(batches[0].wantOpening).toBe(true);
        expect(batches[1].wantOpening).toBe(false);
        expect(batches[0].songs?.length).toBe(1);
        expect(batches[1].songs).toEqual([]);
        expect(prose?.opening).toBe('开场');
        expect(Object.keys(prose?.pages ?? {})).toHaveLength(7);
    });

    it('keeps the pages of the batches that did come back', async () => {
        flags.on = true;
        let seen = 0;
        wire(async payload => {
            if (payload.part === 'letter') return { essay: '信' };
            if (payload.part === 'anthem-essay') return { essay: '' };
            seen += 1;
            if (seen === 1) throw new Error('first batch timed out');
            return { opening: '', pages: Object.fromEntries((payload.pages ?? []).map(page => [page.key, '这一批的句子'])) };
        });
        const prose = await requestYearReviewProse(wideRecord(), 'zh-CN');
        expect(Object.keys(prose?.pages ?? {})).toHaveLength(3);
        expect(prose?.opening).toBe('');
        expect(prose?.essay).toBe('信');
    });

    it('writes about the song of the year with its lyrics, and keeps the other halves', async () => {
        flags.on = true;
        lyrics.set('song-b', { localLyricsContent: '[00:01.00]第一行歌词\n<00:02.00>第二行\n[00:03.00]第三行' });
        wire(async payload => {
            if (payload.part === 'anthem-essay') return { essay: ' 这首歌陪了你一年。 ' };
            if (payload.part === 'letter') return { essay: '信' };
            return { opening: '开场', pages: { encounter: '一句' } };
        });
        const prose = await requestYearReviewProse(wideRecord(), 'zh-CN');
        const anthem = byPart('anthem-essay');
        expect(anthem).toHaveLength(1);
        expect(anthem[0].song?.title).toBe('Beta');
        expect(anthem[0].lyrics).toContain('第一行歌词');
        expect(anthem[0].lyrics).not.toContain('00:01');
        expect(prose?.pages['anthem-essay']).toBe('这首歌陪了你一年。');
        expect(prose?.essay).toBe('信');
    });

    it('does not ask about a song of the year when the page is not there', async () => {
        flags.on = true;
        lyrics.set('song-b', { localLyricsContent: '歌词' });
        wire(async payload => (payload.part === 'letter' ? { essay: '信' } : { opening: '开场', pages: {} }));
        await requestYearReviewProse(record(), 'zh-CN');
        expect(byPart('anthem-essay')).toHaveLength(0);
    });

    it('keeps the essay of the year out of the way when it fails', async () => {
        flags.on = true;
        lyrics.set('song-b', { localLyricsContent: '歌词' });
        wire(async payload => {
            if (payload.part === 'anthem-essay') throw new Error('timeout');
            if (payload.part === 'letter') return { essay: '信' };
            return { opening: '开场', pages: { encounter: '一句' } };
        });
        const prose = await requestYearReviewProse(wideRecord(), 'zh-CN');
        expect(prose?.pages['anthem-essay']).toBeUndefined();
        expect(prose?.essay).toBe('信');
    });

    it('writes about the songs left behind, from the artists the listener already plays', async () => {
        flags.on = true;
        wire(async payload => {
            if (payload.part === 'unheard-essay') return { essay: ' 这些歌你还没碰过。 ' };
            if (payload.part === 'letter') return { essay: '信' };
            if (payload.part === 'anthem-essay') return { essay: '' };
            return { opening: '开场', pages: {} };
        });
        const prose = await requestYearReviewProse(recordWithUnheard(), 'zh-CN');
        const heard = byPart('unheard-essay');
        expect(heard).toHaveLength(1);
        expect(heard[0].facts).toContain('Ann');
        expect(heard[0].facts).toContain('Gamma');
        expect(prose?.pages['unheard-essay']).toBe('这些歌你还没碰过。');
    });

    it('does not ask about songs left behind when the page is not there', async () => {
        flags.on = true;
        wire(async payload => (payload.part === 'letter' ? { essay: '信' } : { opening: '开场', pages: {} }));
        await requestYearReviewProse(record(), 'zh-CN');
        expect(byPart('unheard-essay')).toHaveLength(0);
    });

    it('reads a record from before the groups existed without breaking', async () => {
        flags.on = true;
        wire(async payload => (payload.part === 'letter' ? { essay: '信' } : { opening: '开场', pages: {} }));
        const prose = await requestYearReviewProse(legacyRecord(), 'zh-CN');
        // 平铺的旧页没有歌手分组，不值得为它单独问模型，但整份记录照样能出句子。
        expect(byPart('unheard-essay')).toHaveLength(0);
        expect(prose?.essay).toBe('信');
    });

    it('gives up on the sentences only when every batch fails', async () => {
        flags.on = true;
        wire(async payload => {
            if (payload.part === 'letter') return { essay: '信' };
            throw new Error('offline');
        });
        const prose = await requestYearReviewProse(wideRecord(), 'zh-CN');
        expect(prose).toEqual({ opening: '', pages: {}, essay: '信' });
    });

    it('sends scope, throughDay and career wording for a career record', async () => {
        flags.on = true;
        wire(async payload => {
            if (payload.part === 'letter') return { essay: '信' };
            if (payload.part === 'unheard-essay') return { essay: '这些年还没听过的歌。' };
            return { opening: '开场', pages: {} };
        });
        const base = recordWithUnheard();
        const career: YearReviewRecord = {
            ...base,
            id: 'career',
            scope: 'career',
            year: 2022,
            throughDay: 1234,
        };
        await requestYearReviewProse(career, 'zh-CN');
        expect(calls.length).toBeGreaterThan(0);
        for (const call of calls) {
            expect(call.scope).toBe('career');
            expect(call.throughDay).toBe(1234);
            expect(call.year).toBeUndefined();
        }
        const linePages = calls.filter(call => call.part === 'lines').flatMap(call => call.pages ?? []);
        expect(linePages.find(page => page.key === 'unheard')?.facts).toContain('over the whole career');
        expect(linePages.find(page => page.key === 'ratings')?.facts).toContain('over the whole career');
        expect(byPart('unheard-essay')[0].facts).toContain('over the whole career');

        calls.length = 0;
        await requestYearReviewProse(base, 'zh-CN');
        expect(calls[0].scope).toBe('year');
        expect(calls[0].year).toBe(2024);
        expect(calls[0].throughDay).toBe(1);
    });
});
