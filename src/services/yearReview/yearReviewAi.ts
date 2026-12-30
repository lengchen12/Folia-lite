// 年度盘点的文案：本地算好每页要说的数字，模型只负责把它说成人话。
//
// 三条边界：
//   1. 默认关。一次生成是一次模型调用，没人在设置里勾过就不发。
//   2. 失败就退回模板。拿到空评语不算失败，但整封信为空要算——半份文案比没有文案更难看。
//   3. 只发数字与歌名：不发路径、不发播放明细。歌词只摘 Top 10 各两句，总长有上限。

import { appDatabase } from '../appDatabase';
import { yearReviewAiOn } from '../../stores/useSmartPlaylistSettingsStore';
import type { YearReviewPage, YearReviewRecord, YearReviewScope } from '../../types/yearReview';

export interface YearReviewProse {
    opening: string;
    pages: Record<string, string>;
    essay: string;
}

export interface YearReviewLines {
    opening: string;
    pages: Record<string, string>;
}

const MAX_TOTAL_LYRIC_CHARS = 300;
const MAX_ANTHEM_LYRIC_CHARS = 900;
const MAX_UNHEARD_FACTS_CHARS = 1200;
const MAX_LINE_CHARS = 60;
const MAX_PAGES = 12;

const roundHours = (ms: number): number => Math.round((ms / 3_600_000) * 10) / 10;

const weekdayName = (index: number | null): string => (
    index === null ? 'unknown' : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][index] ?? 'unknown'
);

const songLine = (song: { title: string; artist: string; plays: number }): string => (
    `"${song.title}" by ${song.artist} (${song.plays} plays)`
);

const scopeOf = (record: YearReviewRecord): YearReviewScope => (
    record.scope === 'career' || record.id === 'career' ? 'career' : 'year'
);

const sourcePayload = (record: YearReviewRecord) => {
    const scope = scopeOf(record);
    return {
        scope,
        ...(scope === 'year' ? { year: record.year } : {}),
        throughDay: record.throughDay,
    };
};

const factsOfPage = (page: YearReviewPage, scope: YearReviewScope): string | null => {
    const period = scope === 'career' ? 'over the whole career so far' : 'this year';
    switch (page.kind) {
        case 'encounter':
            return `first listened on ${page.firstDay} (${page.daysSinceFirstDay} days ago), heard on ${page.daysListened} days since`;
        case 'span':
            return `${page.plays} plays, ${page.completed} finished, ${roundHours(page.heardMs)} hours, ${page.songs} songs, ${page.daysListened} listening days, longest streak ${page.longestStreak} days`;
        case 'rhythm':
            return `peak hour ${page.peakHour ?? 'unknown'}:00, ${page.lateNightPlays} plays after midnight, busiest day ${weekdayName(page.peakWeekday)}`;
        case 'anthem':
            return `most played: ${songLine(page.song)}`;
        case 'top-songs':
            return `top songs: ${page.songs.slice(0, 3).map(songLine).join('; ')}`;
        case 'credits':
            return `top artists: ${page.artists.map(entry => entry.name).join(', ') || 'none'}; top albums: ${page.albums.slice(0, 3).map(entry => `${entry.name} · ${entry.artist}`).join('; ') || 'none'}; decades: ${page.decades.filter(entry => entry.plays > 0).map(entry => `${entry.key} ${entry.plays}`).join(', ')}`;
        case 'ratings':
            return `ratings: ${page.counts.map(entry => `${entry.rating} hearts ${entry.songs}`).join(', ')}; playlists made ${scope === 'career' ? 'over the whole career' : 'this year'} ${page.newPlaylists}`;
        case 'unheard': {
            const groups = Array.isArray(page.groups) ? page.groups : [];
            const familiar = groups.map(group => `${group.artist} (${group.plays} plays)`).join(', ');
            return familiar
                ? `familiar artists: ${familiar}; ${page.unheardTotal} of their songs never played ${period}`
                : `${page.addedThisYear ?? 0} songs added ${period}, ${page.unheardTotal} not heard yet`;
        }
        case 'letter':
            return null;
        default:
            return null;
    }
};

const snippetOf = (raw: string | undefined): string => {
    if (!raw) return '';
    const lines = raw
        .split(/\r?\n/)
        .map(line => line.replace(/^\[[^\]]*\]/, '').replace(/<[^>]*>/g, '').trim())
        .filter(line => line.length > 0)
        .slice(0, 2);
    return lines.map(line => line.slice(0, MAX_LINE_CHARS)).join(' / ');
};

/**
 * 年度之歌要整段歌词：行首时间戳、词级时间戳、以及我们自己的译文/注音标记行都去掉。
 * 剩下的就是歌本身，模型才能引用原句。
 */
const stripSheetMarkup = (raw: string): string => raw
    .split(/\r?\n/)
    .map(line => line.replace(/^\[[^\]]*\]/, '').replace(/<[^>]*>/g, '').trim())
    .filter(line => line.length > 0 && !line.startsWith('//') && !line.startsWith('~'))
    .join('\n');

/** Top 10 各摘两句，总量封顶 300 字——这是唯一会离开本机的内容，值得有上限。 */
const collectSnippets = async (ids: readonly string[]): Promise<Map<string, string>> => {
    const snippets = new Map<string, string>();
    let budget = MAX_TOTAL_LYRIC_CHARS;
    for (const id of ids) {
        if (budget <= 0) break;
        try {
            const song = await appDatabase.local_music.get(id);
            const text = snippetOf(typeof song?.localLyricsContent === 'string'
                ? song.localLyricsContent
                : (typeof song?.embeddedLyricsContent === 'string' ? song.embeddedLyricsContent : undefined));
            if (!text) continue;
            const clipped = text.slice(0, Math.min(MAX_LINE_CHARS * 2, budget));
            snippets.set(id, clipped);
            budget -= clipped.length;
        } catch (error) {
            console.warn('[YearReview] could not read a lyric snippet:', error);
        }
    }
    return snippets;
};

export const isYearReviewAiAvailable = (): boolean => (
    yearReviewAiOn() && typeof window.electron?.generateYearReview === 'function'
);

/** 开关开着却没有桥：说明是 preload 还是旧的，写一条日志，别让「什么都没发生」无迹可寻。 */
const warnWhenBridgeMissing = (): void => {
    if (!yearReviewAiOn()) return;
    if (typeof window.electron?.generateYearReview === 'function') return;
    console.warn('[YearReview] the AI bridge is missing - restart the app after a preload change');
};

const cleanPages = (value: unknown): Record<string, string> => {
    if (!value || typeof value !== 'object') return {};
    const written: Record<string, string> = {};
    for (const [key, sentence] of Object.entries(value as Record<string, unknown>)) {
        if (typeof sentence === 'string' && sentence.trim()) written[key] = sentence.trim();
    }
    return written;
};

const pagesOf = (record: YearReviewRecord): Array<{ key: string; facts: string }> => record.pages
    .flatMap(page => {
        const facts = factsOfPage(page, scopeOf(record));
        return facts === null ? [] : [{ key: page.key, facts }];
    })
    .slice(0, MAX_PAGES);

const songsOf = (record: YearReviewRecord): Array<{ title: string; artist: string; plays: number; id: string }> => {
    const page = record.pages.find(candidate => candidate.kind === 'top-songs');
    if (!page) return [];
    return page.songs.slice(0, 10).map(song => ({ id: song.id, title: song.title, artist: song.artist, plays: song.plays }));
};

// 一页一句看起来简单，但一次性要八句时模型经常只写前几页就收尾（输出被截断、或它自己觉得够了）。
// 所以句子这半按批发：每批四页、顺序发，开场一句只在第一批要，歌名也只在第一批带上。
const LINES_BATCH_SIZE = 4;

/**
 * 第一半：开场一句 + 每页一句。没有歌名与歌词，只有数字，所以每批请求都很小。
 * 返回 null = 这一半不要用模型（关着、没有桥、或者每一批都失败）。
 */
export const requestYearReviewLines = async (
    record: YearReviewRecord,
    language: string,
): Promise<YearReviewLines | null> => {
    warnWhenBridgeMissing();
    if (!isYearReviewAiAvailable()) return null;
    const pages = pagesOf(record);
    if (pages.length === 0) return null;
    const songs = songsOf(record).map(song => ({ title: song.title, artist: song.artist, plays: song.plays }));
    const sentences: Record<string, string> = {};
    let opening = '';
    let answered = 0;
    for (let index = 0; index < pages.length; index += LINES_BATCH_SIZE) {
        const batch = pages.slice(index, index + LINES_BATCH_SIZE);
        const first = index === 0;
        try {
            const result = await window.electron?.generateYearReview?.({
                ...sourcePayload(record),
                language,
                part: 'lines',
                wantOpening: first,
                pages: batch,
                songs: first ? songs : [],
            });
            if (!result) continue;
            answered += 1;
            Object.assign(sentences, cleanPages(result.pages));
            if (first && typeof result.opening === 'string') opening = result.opening.trim();
        } catch (error) {
            console.warn('[YearReview] one batch of page sentences failed:', error);
        }
    }
    if (answered === 0) return null;
    if (!opening && Object.keys(sentences).length === 0) return null;
    return { opening, pages: sentences };
};

const anthemSongOf = (record: YearReviewRecord): { id: string; title: string; artist: string } | null => {
    const page = record.pages.find(candidate => candidate.kind === 'anthem');
    if (!page) return null;
    return { id: page.song.id, title: page.song.title, artist: page.song.artist };
};

/** 年度之歌的完整歌词（去时间戳、封顶 900 字）：这一段会离开本机，但只在用户勾了 AI 文案时。 */
const collectAnthemLyrics = async (songId: string): Promise<string> => {
    try {
        const song = await appDatabase.local_music.get(songId);
        const raw = typeof song?.localLyricsContent === 'string' && song.localLyricsContent.trim()
            ? song.localLyricsContent
            : (typeof song?.embeddedLyricsContent === 'string' ? song.embeddedLyricsContent : '');
        if (!raw) return '';
        const clean = stripSheetMarkup(raw);
        return clean.slice(0, MAX_ANTHEM_LYRIC_CHARS).trim();
    } catch (error) {
        console.warn('[YearReview] could not read the song of the year:', error);
        return '';
    }
};

/**
 * 年度之歌的小作文：这一页数字太少，只靠模板会空。给它整段歌词，让它谈歌本身、
 * 谈公开评价、谈这位听者为什么反复回来。失败/没有歌/没有歌词都返回 null，页面退回一行提示。
 */
export const requestYearAnthemEssay = async (
    record: YearReviewRecord,
    language: string,
): Promise<string | null> => {
    warnWhenBridgeMissing();
    if (!isYearReviewAiAvailable()) return null;
    const song = anthemSongOf(record);
    if (!song) return null;
    const lyrics = await collectAnthemLyrics(song.id);
    if (!lyrics) return null;
    try {
        const result = await window.electron?.generateYearReview?.({
            ...sourcePayload(record),
            language,
            part: 'anthem-essay',
            pages: [],
            songs: [],
            song: { title: song.title, artist: song.artist },
            lyrics,
        });
        const essay = typeof result?.essay === 'string' ? result.essay.trim() : '';
        return essay || null;
    } catch (error) {
        console.warn('[YearReview] the model could not write about the song of the year:', error);
        return null;
    }
};

const unheardFactsOf = (record: YearReviewRecord): string | null => {
    const page = record.pages.find(candidate => candidate.kind === 'unheard');
    if (!page) return null;
    const period = scopeOf(record) === 'career' ? 'over the whole career' : 'this year';
    const groups = Array.isArray(page.groups) ? page.groups : [];
    // 旧快照是平铺形状（只有 unheard 列表、没有 groups）：照样写小作文，
    // 只是拿不到「听了这位歌手多少次」，那就只报歌名与总数。
    if (groups.length === 0) {
        const flat = Array.isArray(page.unheard) ? page.unheard : [];
        if (flat.length === 0) return null;
        const titles = flat.slice(0, 20).map(song => `"${song.title}" by ${song.artist}`).join(', ');
        return `${page.unheardTotal ?? flat.length} songs never played ${period}, among them: ${titles}`
            .slice(0, MAX_UNHEARD_FACTS_CHARS)
            .trim();
    }
    const lines = groups.map(group => (
        `${group.artist} (${group.plays} plays ${period}), never played: ${group.songs.map(song => `"${song.title}"`).join(', ')}`
    ));
    const facts = lines.join('\n').slice(0, MAX_UNHEARD_FACTS_CHARS).trim();
    return facts || null;
};

/**
 * 「被留下的声音」的小作文：这一页只有歌名，光靠模板说不出为什么值得听。
 * 给它「熟悉的歌手 + 没播过的歌」这两样事实，让它谈为什么好歌会被留下。
 */
export const requestUnheardEssay = async (
    record: YearReviewRecord,
    language: string,
): Promise<string | null> => {
    warnWhenBridgeMissing();
    if (!isYearReviewAiAvailable()) return null;
    const facts = unheardFactsOf(record);
    if (!facts) return null;
    try {
        const result = await window.electron?.generateYearReview?.({
            ...sourcePayload(record),
            language,
            part: 'unheard-essay',
            pages: [],
            songs: [],
            facts,
        });
        const essay = typeof result?.essay === 'string' ? result.essay.trim() : '';
        return essay || null;
    } catch (error) {
        console.warn('[YearReview] the model could not write about the songs left behind:', error);
        return null;
    }
};

/**
 * 第二半：结尾那封信。它是唯一会读到歌词的调用（Top 10 各两句），所以单独发、单独失败。
 */
export const requestYearReviewLetter = async (
    record: YearReviewRecord,
    language: string,
): Promise<string | null> => {
    warnWhenBridgeMissing();
    if (!isYearReviewAiAvailable()) return null;
    const pages = pagesOf(record);
    if (pages.length === 0) return null;
    const songs = songsOf(record);
    const snippets = await collectSnippets(songs.map(song => song.id));
    try {
        const result = await window.electron?.generateYearReview?.({
            ...sourcePayload(record),
            language,
            part: 'letter',
            pages,
            songs: songs.map(song => {
                const snippet = snippets.get(song.id);
                return {
                    title: song.title,
                    artist: song.artist,
                    plays: song.plays,
                    ...(snippet === undefined ? {} : { snippet }),
                };
            }),
        });
        const essay = typeof result?.essay === 'string' ? result.essay.trim() : '';
        return essay || null;
    } catch (error) {
        console.warn('[YearReview] the model could not write the letter:', error);
        return null;
    }
};

/**
 * 两半并行、各自成败。任何一半成功都能用：句子到了就先显示句子，信没来就退回模板。
 * 两半都失败才返回 null——调用方据此保留整份模板记录。
 */
export const requestYearReviewProse = async (
    record: YearReviewRecord,
    language: string,
): Promise<YearReviewProse | null> => {
    const [lines, essay, anthemEssay, unheardEssay] = await Promise.all([
        requestYearReviewLines(record, language),
        requestYearReviewLetter(record, language),
        requestYearAnthemEssay(record, language),
        requestUnheardEssay(record, language),
    ]);
    if (!lines && !essay && !anthemEssay && !unheardEssay) return null;
    return {
        opening: lines?.opening ?? '',
        pages: {
            ...(lines?.pages ?? {}),
            ...(anthemEssay ? { 'anthem-essay': anthemEssay } : {}),
            ...(unheardEssay ? { 'unheard-essay': unheardEssay } : {}),
        },
        essay: essay ?? '',
    };
};
