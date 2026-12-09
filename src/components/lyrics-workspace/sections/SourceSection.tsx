import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Eraser, FileText, MicVocal, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LocalSong, LyricData, SongResult, Word } from '../../../types';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLyricSettingsStore } from '../../../stores/useLyricSettingsStore';
import { getLocalSong } from '../../../services/db';
import { resolveLocalSongLyricVariants } from '../../../utils/lyrics/localSongLyrics';
import { planLyricAlignment } from '../../../utils/lyrics/wordTiming';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../../../services/localMusicService';
import { formatLyricTimestamp, joinStampedWordLines, stampedLyricLineText } from '../../../utils/lyrics/lyricLineStamps';
import { cleanLyricSheet, type LyricSheetInputLine } from '../../../utils/lyrics/lyricSheetCleaner';
import {
    asrLyricsAvailable,
    cancelAsrLyricsGeneration,
    generateAsrLyrics,
    type AsrLyricsFailure,
    type AsrLyricsProgress,
} from '../../../services/lyrics/asrLyricsRun';
import { saveLyricsDraft } from '../../../services/lyrics/lyricsDraft';
import { getSingingLanguage, setSingingLanguage, type SingingLanguage } from '../../../services/lyrics/singingLanguage';
import { loadCurrentLyricsFia } from '../../../services/lyrics/lyricsDraftActions';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../../../utils/lyrics/foliaLyricDocument';
import { isLyricLookupAvailable } from '../../../services/aiText';
import { importLyricsFileIntoDraft, type LyricImportFailure } from '../../../services/lyrics/lyricsImport';
import { lookupLyricsForSong, saveTextDraft, type LyricLookupFailure } from '../../../services/lyrics/lyricsLookup';
import {
    clearLyricsCandidate,
    readLyricsCandidate,
    writeLyricsCandidate,
    type LyricsCandidateChannel,
} from '../../../services/lyrics/lyricsCandidateCache';
import { useLyricsWorkspaceStore } from '../../../stores/useLyricsWorkspaceStore';
import { Btn, Hint } from '../ui';
import LyricsRebuildDialog from '../LyricsRebuildDialog';
import { hasExternalLyricsHint } from '../../../services/lyrics/lyricsRebuild';

// src/components/lyrics-workspace/sections/SourceSection.tsx
// 「现有歌词」= 流水线第 1 步，一次看两栏：左边是这首歌现在有的歌词（只读，带时间轴），
// 右边是这次拿来的新词（可编辑）。四个按钮把新词从不同渠道取回来，后来的覆盖先来的；
// 两边同步滚动，用户读着旧词改新词，按下「下一步」它才成为草稿，第 3 步再对时间轴。
//
// 左栏的三个来源各是一份独立的词，不是三种「权威」：
//   现有内嵌 = 音频文件里的标签；现有外挂 = 音频旁边的 .lrc（sidecar）；
//   现有系统 = 曲库里 local_music.localLyricsContent 这一份（工作台或批量处理写回的，
//              常常带逐字时间，也就是用户要人工核对的那份）。
// 三颗按钮固定摆着，没有的那颗禁用——只在「两个都有」时才显示切换，会让人以为只有一个来源。
type ExistingCandidateKey = 'local' | 'embedded' | 'system';

type ExistingCandidate = {
    key: ExistingCandidateKey;
    lines: {
        text: string;
        startTime: number;
        endTime: number;
        // 左栏要把「这一行带什么」都摊开给用户看：翻译与注音跟着行一起读进来，缺哪项就不显示哪项。
        translation?: string;
        romanization?: string;
        words?: { text: string; startTime: number; endTime: number }[];
    }[];
    timed: boolean;
    wordByWord: boolean;
};

type Channel = LyricsCandidateChannel;

/** Line time as `mm:ss.xx`; shared with the candidate pane and the import path. */
const formatStamp = formatLyricTimestamp;

/** 行首时间戳 `[mm:ss.xx] 歌词`。右栏搬来的歌词靠它把时间一起带过去。 */
const STAMP_LINE = /^\[(\d{1,3}):(\d{1,2}(?:\.\d{1,2})?)\]\s?(.*)$/;

const readStamp = (raw: string): { seconds: number; text: string } | null => {
    const match = STAMP_LINE.exec(raw.trim());
    if (!match) return null;
    return { seconds: Number(match[1]) * 60 + Number(match[2]), text: match[3] };
};

/**
 * 「清洗」后的右栏文本里，译文与注音各占一行，用标记前缀认领上一行：
 *   `// 译文`
 *   `~ 注音`
 *
 * 为什么用标记而不是「译文：」这种中文标签：这段文本会原样写进候选缓存、跨界面语言重开，
 * 而且 applyCandidate 必须能把它拆出来挂回上一行的 translation / romanization——中文标签
 * 在英文界面就认不出了。为什么不会误伤歌词：cleanLyricSheet 会把标点抹成空格，
 * 正常的歌词行不会以 `//` 或 `~` 开头。
 */
const SHEET_TRANSLATION_MARK = '// ';
const SHEET_ROMANIZATION_MARK = '~ ';

/** 读一行标记行；不是这一种标记就返回 null（空串表示是标记行但没有内容）。 */
const readMarked = (raw: string, mark: string): string | null => {
    const line = raw.trimStart();
    return line.startsWith(mark) ? line.slice(mark.length).trim() : null;
};

/** 同一行被标记多次时按空格拼接，别互相覆盖。 */
const mergeSheetText = (current: string | undefined, next: string): string => (
    current && current.length > 0 ? `${current} ${next}` : next
);

/** 曲库里那一份歌词的一行；带词时间时一起留着（`ExistingCandidate.lines` 用同一个形状）。 */
type SystemLine = ExistingCandidate['lines'][number];

/** 行内逐字章 `<mm:ss.xx>`：与 LDDC 增强 LRC 同一写法，右栏把它当正文之外的坐标读。 */
const WORD_TAG = /<(\d{1,3}):(\d{1,2}(?:\.\d{1,2})?)>/g;

/**
 * 把一行拆成「正文 + 逐字时间」。第一颗字的章就是行首章（写进 startTime）；
 * 每个 `<mm:ss.xx>` 认领它后面那一段文字，直到下一个章为止。
 */
const readWordTags = (raw: string, lowerBound: number | undefined): {
    text: string;
    words?: { text: string; startTime: number; endTime: number }[];
} => {
    if (!WORD_TAG.test(raw)) return { text: raw };
    WORD_TAG.lastIndex = 0;
    const words: { text: string; startTime: number; endTime: number }[] = [];
    const starts: number[] = [];
    let text = '';
    let cursor = 0;
    let match = WORD_TAG.exec(raw);
    while (match) {
        const chunk = raw.slice(cursor, match.index);
        const seconds = Number(match[1]) * 60 + Number(match[2]);
        text += chunk;
        starts.push(text.length);
        words.push({ text: '', startTime: seconds, endTime: seconds });
        cursor = match.index + match[0].length;
        match = WORD_TAG.exec(raw);
    }
    text += raw.slice(cursor);
    WORD_TAG.lastIndex = 0;
    // words[i] 认领 starts[i] 之后到 starts[i+1] 之前的那段文字。
    const bounds = [...starts, text.length];
    for (let index = 0; index < words.length; index += 1) {
        words[index].text = text.slice(bounds[index], bounds[index + 1]);
    }
    if (words.length > 0 && lowerBound !== undefined) words[0].startTime = lowerBound;
    for (let index = 0; index < words.length; index += 1) {
        words[index].endTime = words[index + 1]?.startTime ?? words[index].startTime;
    }
    return { text, words: words.filter(word => word.text.trim().length > 0) };
};

/**
 * 把右栏文本读回「一行一条」：行首 `[mm:ss.xx]` 是行时间，行内 `<mm:ss.xx>` 是逐字时间，
 * 紧随的标记行是上一行的译文/注音。空行只是排版，不喂给清洗器（清洗器不删行，空行只会换来空行）。
 */
const readCandidateSheet = (text: string): LyricSheetInputLine[] => {
    const sheet: LyricSheetInputLine[] = [];
    for (const raw of text.split('\n')) {
        const translation = readMarked(raw, SHEET_TRANSLATION_MARK);
        if (translation !== null) {
            const previous = sheet.at(-1);
            // 标记行没有上一行（用户手改出来的孤儿）就丢掉：它认领不到任何歌词行。
            if (previous) previous.translation = mergeSheetText(previous.translation, translation);
            continue;
        }
        const romanization = readMarked(raw, SHEET_ROMANIZATION_MARK);
        if (romanization !== null) {
            const previous = sheet.at(-1);
            if (previous) previous.romanization = mergeSheetText(previous.romanization, romanization);
            continue;
        }
        const stamped = readStamp(raw);
        const rest = stamped ? stamped.text : raw;
        const cut = readWordTags(rest, stamped?.seconds);
        const fullText = cut.text.trim();
        if (fullText.length === 0) continue;
        sheet.push({ fullText, startTime: stamped?.seconds, words: cut.words });
    }
    return sheet;
};

/** 带行首章、能直接写成时间轴草稿的一行（「使用现有歌词」与「清洗」两个入口共用）。 */
type StampedSheetEntry = {
    text: string;
    seconds: number;
    endTime?: number;
    words?: SystemLine['words'];
    translation?: string;
    romanization?: string;
};

/**
 * 右栏是不是一份「行行带章」的表：是就按章读成可写的行，标记行挂到上一行。
 * 任何一行没章就返回 null——那还是纯文本，交给 saveTextDraft。
 */
const readStampedSheet = (lines: readonly string[]): StampedSheetEntry[] | null => {
    const entries: StampedSheetEntry[] = [];
    for (const raw of lines) {
        const translation = readMarked(raw, SHEET_TRANSLATION_MARK);
        if (translation !== null) {
            const previous = entries.at(-1);
            if (previous) previous.translation = mergeSheetText(previous.translation, translation);
            continue;
        }
        const romanization = readMarked(raw, SHEET_ROMANIZATION_MARK);
        if (romanization !== null) {
            const previous = entries.at(-1);
            if (previous) previous.romanization = mergeSheetText(previous.romanization, romanization);
            continue;
        }
        const stamped = readStamp(raw);
        if (!stamped) return null;
        entries.push({ text: stamped.text, seconds: stamped.seconds });
    }
    return entries.length > 0 ? entries : null;
};

/** 左栏三颗来源按钮的顺序、标签与 tooltip。顺序按「离音频最近 → 离我们最近」。 */
const SOURCE_KEYS: readonly ExistingCandidateKey[] = ['embedded', 'local', 'system'];

const SOURCE_LABEL_KEYS: Record<ExistingCandidateKey, string> = {
    embedded: 'lyricsWorkspace.sourceSwitchEmbedded',
    local: 'lyricsWorkspace.sourceSwitchSidecar',
    system: 'lyricsWorkspace.sourceSwitchSystem',
};

const SOURCE_ORIGIN_KEYS: Record<ExistingCandidateKey, string> = {
    embedded: 'lyricsWorkspace.sourceOriginEmbedded',
    local: 'lyricsWorkspace.sourceOriginLocal',
    system: 'lyricsWorkspace.sourceOriginSystem',
};

/**
 * 演唱语言的三档：自动（按字面投票）/ 中文 / 英文。
 * 这不是「界面语言」，是这首歌实际唱什么——中文翻唱 + 英文原词的表格，自动判定会把模型选反。
 */
const SINGING_LANGUAGE_OPTIONS: ReadonlyArray<{ value: SingingLanguage | null; labelKey: string }> = [
    { value: null, labelKey: 'lyricsWorkspace.singingLanguageAuto' },
    { value: 'zh', labelKey: 'lyricsWorkspace.singingLanguageZh' },
    { value: 'en', labelKey: 'lyricsWorkspace.singingLanguageEn' },
];

/** 行首章被改过时，词时间跟着整行平移；行没改过就原样保留。 */
const shiftWords = (
    words: SystemLine['words'],
    delta: number,
): SystemLine['words'] => words?.map(word => ({
    text: word.text,
    startTime: Math.max(0, word.startTime + delta),
    endTime: Math.max(0.02, word.endTime + delta),
}));

const songIdOf = (song: SongResult): string | null => (
    isLocalPlaybackSong(song) ? song.localRef.songId : null
);

// 两栏共用一个高度：取两者内容高度里大的那个，再夹在一个可读区间里。同步滚动要的是
// 「一样的可视高度」，否则一行滚到头另一行还有半屏，看起来像没跟上。
const PANE_MIN_HEIGHT = 220;
const PANE_MAX_HEIGHT = 460;

const SourceSection: React.FC = () => {
    const { t } = useTranslation();
    const currentSong = usePlaybackStore(state => state.currentSong);
    const playQueue = usePlaybackStore(state => state.playQueue);
    const priority = useLyricSettingsStore(state => state.localLyricsPriority);
    const setSection = useLyricsWorkspaceStore(state => state.setSection);

    // 目标歌：正在播放的那首，否则队列第一首。和工作台顶部的规则一致。
    const song: SongResult | null = currentSong ?? playQueue.at(0) ?? null;
    const songId = song ? songIdOf(song) : null;

    const [candidates, setCandidates] = useState<ExistingCandidate[]>([]);
    const [activeKey, setActiveKey] = useState<ExistingCandidateKey>('local');
    // 演唱语言覆盖：中文翻唱 + 英文原词的表格，自动判定会选错模型；用户点名后按曲记住。
    const [singingLanguage, setSingingLanguageState] = useState<SingingLanguage | null>(() => getSingingLanguage(songId));
    useEffect(() => { setSingingLanguageState(getSingingLanguage(songId)); }, [songId]);
    const [reading, setReading] = useState(false);
    // 写库（acceptLyricsDraft）只改数据库、不动本组件的 props：收到曲库更新事件就重读一次。
    const [reloadToken, setReloadToken] = useState(0);

    // 右栏：四个渠道往里填，后来的覆盖先来的。
    const [candidateText, setCandidateText] = useState('');
    const [channel, setChannel] = useState<Channel | null>(null);
    const [candidateTimed, setCandidateTimed] = useState(false);
    const [candidateOriginal, setCandidateOriginal] = useState('');
    const [note, setNote] = useState<string | null>(null);
    // 「用外挂覆盖库里这份」：确认框自己算两边的事实，这里只管开关。
    const [sidecarOpen, setSidecarOpen] = useState(false);
    // 有没有外挂这份，要读库才知道；读候选时顺手存下来，按钮据此禁用。
    const [sidecarSong, setSidecarSong] = useState<LocalSong | null>(null);
    const [applying, setApplying] = useState(false);
    const [paneHeight, setPaneHeight] = useState(300);

    const [dictating, setDictating] = useState<AsrLyricsProgress | null>(null);
    const [dictationFailure, setDictationFailure] = useState<AsrLyricsFailure | 'unexpected' | null>(null);
    const [importing, setImporting] = useState(false);
    const [looking, setLooking] = useState(false);
    const [lowConfidence, setLowConfidence] = useState(false);

    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const leftRef = useRef<HTMLDivElement | null>(null);
    const rightRef = useRef<HTMLTextAreaElement | null>(null);
    const syncingRef = useRef(false);
    const aliveRef = useRef(true);
    /** 卸载后 ref 变 false；await 之后要重新问一次（TS 不会因为 await 让 ref 属性的收窄失效）。 */
    const aliveNow = () => aliveRef.current;
    const lookupAvailable = isLyricLookupAvailable();

    useEffect(() => {
        aliveRef.current = true;
        // 只是预热一次可用性检查，结果目前没有任何地方读。
        void asrLyricsAvailable();
        return () => {
            aliveRef.current = false;
        };
    }, []);

    // 第 4 步「写入曲库」会在另一个组件里把 upload 槽位写进数据库。这里不靠父组件的 props
    // 刷新（它不会重新读库），而是监听曲库更新事件，回第 1 步时状态一定是写库后的真实状态。
    useEffect(() => {
        const onLibraryUpdated = () => setReloadToken(token => token + 1);
        window.addEventListener(LOCAL_MUSIC_UPDATED_EVENT, onLibraryUpdated);
        return () => window.removeEventListener(LOCAL_MUSIC_UPDATED_EVENT, onLibraryUpdated);
    }, []);

    // 只读这首歌现有的歌词：外挂 / 内嵌 / 曲库里那一份各读一次，谁有就列谁（多个来源可切换）。
    // 刻意不用 resolveLocalSongLyrics：那条回答的是「播放该用哪一份」，会被手动钉住的
    // lyricsSource 和工作台的「优先」设置压成一份——钉了外挂之后内嵌的灯就永远是灭的。
    useEffect(() => {
        let alive = true;
        // 经函数读取：TS 会把 let 的初值收窄成字面量 true，直接读 alive 会让 await 之后的守卫变恒真/恒假。
        const isAlive = () => alive;
        setCandidates([]);
        setActiveKey(priority === 'embedded' ? 'embedded' : 'local');
        if (!songId) {
            setSidecarSong(null);
            setReading(false);
            return () => { alive = false; };
        }
        setReading(true);
        void (async () => {
            try {
                const localSong = await getLocalSong(songId);
                if (!localSong) return;
                if (isAlive()) setSidecarSong(localSong);
                const variants = await resolveLocalSongLyricVariants(localSong);
                if (!isAlive()) return;
                const found: ExistingCandidate[] = [];
                const push = (source: ExistingCandidateKey, lyrics: LyricData | null) => {
                    if (!lyrics || lyrics.lines.length === 0) return;
                    // 盘上的老歌词没有 words 字段；类型说是必填，运行时不一定，所以按可选读。
                    const lines: ReadonlyArray<{
                        fullText: string;
                        startTime: number;
                        endTime: number;
                        translation?: string;
                        romanization?: string;
                        words?: Word[];
                    }> = lyrics.lines;
                    found.push({
                        key: source,
                        lines: lines.map(line => {
                            const words = line.words;
                            return {
                                text: line.fullText.trim(),
                                startTime: line.startTime,
                                endTime: line.endTime,
                                translation: line.translation?.trim() || undefined,
                                romanization: line.romanization?.trim() || undefined,
                                // 逐字时间只在真正有逐字的那一份上出现；单块的行等于没逐字。
                                words: words && words.length > 1
                                    ? words.map(word => ({
                                        text: word.text,
                                        startTime: word.startTime,
                                        endTime: word.endTime,
                                    }))
                                    : undefined,
                            };
                        }),
                        timed: lyrics.lines.some(line => line.startTime > 0),
                        wordByWord: Boolean(lyrics.isWordByWord),
                    });
                };
                // 三个来源在这里是三次独立判断：外挂看扫描留下的镜像，系统看 upload 槽位，
                // 内嵌看标签。谁有就亮谁，不会因为另一份存在而把这一份抹掉。
                push('local', variants.sidecar);
                push('system', variants.system);
                push('embedded', variants.embedded);
                setCandidates(found);
                // 默认选曲库那一份：批量/工作台产出的逐字稿最常被拿来核对；没有就按设置里的优先级。
                if (found.some(item => item.key === 'system')) setActiveKey('system');
                else if (found.length > 0) setActiveKey(found[0].key);
            } catch (error) {
                if (import.meta.env.DEV) console.warn('[LyricsWorkspace] could not read the existing lyrics', error);
            } finally {
                if (isAlive()) setReading(false);
            }
        })();
        return () => { alive = false; };
    }, [songId, priority, reloadToken]);

    // 目标歌变了就把上一首没做完的候选词找回来。
    useEffect(() => {
        let alive = true;
        // 先清空：切歌那一瞬旧候选词还留在框里，点「用这份」就会写进新歌的草稿。
        setCandidateText('');
        setChannel(null);
        setCandidateTimed(false);
        setCandidateOriginal('');
        if (!songId) return () => { alive = false; };
        void readLyricsCandidate(songId).then(stored => {
            if (!alive || !stored) return;
            setCandidateText(stored.text);
            setChannel(stored.channel);
            setCandidateTimed(stored.timed);
            setCandidateOriginal(stored.text);
        });
        return () => { alive = false; };
    }, [songId]);

    const active = useMemo(
        () => candidates.find(item => item.key === activeKey) ?? candidates.at(0) ?? null,
        [candidates, activeKey],
    );

    // 演唱语言选了什么，直接反映到这一栏：被判成译文的那几行会变淡并挂上「译文」。
    // 这样点「中文 / 英文」时画面当下就变，而不是要等跑完对齐才知道有没有生效。
    const alignPlan = useMemo(() => {
        if (!active || active.lines.length === 0) return null;
        // 测试与老记录里的 SongResult 可能没有 artists；类型说是必填。
        const artists: SongResult['artists'] | undefined = song?.artists;
        return planLyricAlignment(
            active.lines.map(line => ({ fullText: line.text })),
            `${song?.name ?? ''} ${(artists ?? []).map(artist => artist.name).join(' ')}`,
            singingLanguage,
        );
    }, [active, song, singingLanguage]);

    // 中文演唱 + 这张表是「外文原文 + 中文译文」时，真正被唱的是译文那几行。
    // 点击语言按钮必须当场看出区别，否则用户会以为按钮没接线。
    const translationIsTheSong = singingLanguage === 'zh' && Boolean(active?.lines.some(line => line.translation));

    const leftText = useMemo(() => {
        if (!active) return '';
        return active.lines.map(line => stampedLyricLineText(line, active.timed)).join('\n');
    }, [active]);

    // 半成品要留住：关掉面板再回来，右栏还在。输入时防抖，避免每个键都写一次缓存。
    const persistTimerRef = useRef<number | null>(null);
    const rememberCandidate = useCallback((text: string, from: Channel | null, timed: boolean) => {
        if (!songId) return;
        if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = window.setTimeout(() => {
            persistTimerRef.current = null;
            void writeLyricsCandidate(songId, { text, channel: from ?? 'manual', timed });
        }, 400);
    }, [songId]);

    /** Fills the right pane from a channel; every channel overwrites what was there. */
    const fillCandidate = (text: string, from: Channel, timed: boolean) => {
        setCandidateText(text);
        setChannel(from);
        setCandidateTimed(timed);
        setCandidateOriginal(text);
        setLowConfidence(false);
        rememberCandidate(text, from, timed);
    };

    const syncScroll = (source: 'left' | 'right') => {
        if (syncingRef.current) return;
        const from = source === 'left' ? leftRef.current : rightRef.current;
        const to = source === 'left' ? rightRef.current : leftRef.current;
        if (!from || !to) return;
        syncingRef.current = true;
        to.scrollTop = from.scrollTop;
        if (typeof window !== 'undefined') window.requestAnimationFrame(() => { syncingRef.current = false; });
        else syncingRef.current = false;
    };

    const PHASE_KEYS: Record<AsrLyricsProgress['phase'], string> = {
        separating: 'lyricsWorkspace.sourcePhaseSeparating',
        transcribing: 'lyricsWorkspace.sourcePhaseTranscribing',
        refining: 'lyricsWorkspace.sourcePhaseRefining',
        writing: 'lyricsWorkspace.sourcePhaseWriting',
    };
    const FAILURE_KEYS: Record<AsrLyricsFailure | 'unexpected', string> = {
        'not-local': 'lyricsWorkspace.sourceFailure-not-local',
        'has-lyrics': 'lyricsWorkspace.sourceFailure-has-lyrics',
        'model-missing': 'lyricsWorkspace.sourceFailure-model-missing',
        'vocals-unavailable': 'lyricsWorkspace.sourceFailure-vocals-unavailable',
        'vocals-failed': 'lyricsWorkspace.sourceFailure-vocals-failed',
        cancelled: 'lyricsWorkspace.sourceFailure-cancelled',
        'transcribe-declined': 'lyricsWorkspace.sourceFailure-transcribe-declined',
        'no-speech': 'lyricsWorkspace.sourceFailure-no-speech',
        'write-failed': 'lyricsWorkspace.sourceFailure-write-failed',
        unexpected: 'lyricsWorkspace.sourceFailure-unexpected',
    };
    const IMPORT_FAILURE_KEYS: Record<LyricImportFailure, string> = {
        'not-local': 'lyricsWorkspace.sourceImportNotLocal',
        empty: 'lyricsWorkspace.sourceImportEmpty',
        unreadable: 'lyricsWorkspace.sourceImportFailed',
    };
    const LOOKUP_FAILURE_KEYS: Record<LyricLookupFailure, string> = {
        unavailable: 'lyricsWorkspace.sourceLookupNeedsAi',
        'not-local': 'lyricsWorkspace.sourceLookupNotLocal',
        'no-title': 'lyricsWorkspace.sourceLookupNoTitle',
        'not-found': 'lyricsWorkspace.sourceLookupNotFound',
        unusable: 'lyricsWorkspace.sourceLookupUnusable',
        'api-key-missing': 'lyricsWorkspace.sourceLookupNeedsAi',
        'ai-failed': 'lyricsWorkspace.sourceLookupFailed',
        'write-failed': 'lyricsWorkspace.sourceLookupFailed',
        'instrumental-genre': 'lyricsWorkspace.sourceLookupInstrumentalGenre',
    };

    // 渠道一：本机听写。工作台只产草稿，所以这里允许「库里已有歌词」——旧词留在左栏对照。
    const dictate = async () => {
        if (!song || !songId || dictating) return;
        setDictationFailure(null);
        setNote(null);
        setDictating({ phase: 'separating' });
        try {
            const result = await generateAsrLyrics(song, {
                ignoreExistingLyrics: true,
                onProgress: progress => {
                    if (aliveRef.current) setDictating(progress);
                },
            });
            if (!result.ok) {
                if (aliveRef.current) setDictationFailure(result.failure);
                return;
            }
            await saveLyricsDraft({
                songId,
                kind: 'asr',
                fia: result.fia,
                lines: result.lines,
                chars: result.chars,
                refined: result.refined,
            });
            if (!aliveRef.current) return;
            const text = (await import('../../../utils/lyrics/lyricsDraftEdit'))
                .readDraftLines(result.fia)
                .map(line => line.text)
                .join('\n');
            if (!aliveNow()) return;
            fillCandidate(text, 'dictation', true);
            setNote(t('lyricsWorkspace.sourceDictationFilled', { lines: result.lines }));
        } catch (error) {
            console.error('[LyricsWorkspace] dictation failed', error);
            if (aliveRef.current) setDictationFailure('unexpected');
        } finally {
            if (aliveRef.current) setDictating(null);
        }
    };

    // 渠道二：从一个歌词文件读进来。有时间轴的文件保留时间轴（第 3 步可跳过）。
    const importFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file || !song) return;
        setImporting(true);
        setNote(null);
        try {
            const content = await file.text();
            const result = await importLyricsFileIntoDraft(song, { content, fileName: file.name });
            if (!aliveRef.current) return;
            if (!result.ok) {
                setNote(t(IMPORT_FAILURE_KEYS[result.failure]));
                return;
            }
            fillCandidate(result.text, 'import', result.timed);
            setNote(t(result.timed
                ? 'lyricsWorkspace.sourceImportFilledTimed'
                : 'lyricsWorkspace.sourceImportFilledUntimed', { lines: result.lines }));
        } catch (error) {
            console.error('[LyricsWorkspace] lyric import failed', error);
            if (aliveRef.current) setNote(t('lyricsWorkspace.sourceImportFailed'));
        } finally {
            if (aliveRef.current) setImporting(false);
        }
    };

    // 渠道三：让模型把歌词文本给回来。只有文本，时间轴仍由本机对齐。
    const askModel = async () => {
        if (!song || looking) return;
        setLooking(true);
        setNote(null);
        try {
            const result = await lookupLyricsForSong(song);
            if (!aliveRef.current) return;
            if (!result.ok) {
                setNote(t(LOOKUP_FAILURE_KEYS[result.failure], { genre: result.detail ?? '' }));
                return;
            }
            fillCandidate(result.lines.join('\n'), 'lookup', false);
            setLowConfidence(result.confidence === 'low');
            setNote(result.notes ?? t('lyricsWorkspace.sourceLookupFilled', { lines: result.lines.length }));
        } catch (error) {
            console.error('[LyricsWorkspace] lyric lookup failed', error);
            if (aliveRef.current) setNote(t('lyricsWorkspace.sourceLookupFailed'));
        } finally {
            if (aliveRef.current) setLooking(false);
        }
    };

    /**
     * 把一份「行行带时间」的表写成 `.fia` 草稿并进第 2 步。
     * 「使用现有歌词」（行首章 + 逐字时间）和「清洗」后的右栏（只有行首章）共用这一条写库路，
     * 免得两处各写一遍收尾时间推算，哪天改了一处另一处忘了。
     */
    const saveStampedDraft = async (
        entries: readonly StampedSheetEntry[],
        wordByWord: boolean,
        targetSongId: string,
        targetSong: SongResult,
    ): Promise<void> => {
        const lyrics = {
            lines: entries.map((entry, index) => {
                const startTime = entry.seconds;
                const next = entries.at(index + 1);
                // 收尾：有下一行就交给下一行的起点；最后一行用原来源的收尾时间，再不行 +2 秒。
                const endTime = next
                    ? Math.max(startTime + 0.3, next.seconds)
                    : Math.max(
                        startTime + 0.3,
                        entry.endTime && entry.endTime > startTime ? entry.endTime : startTime + 2,
                    );
                return {
                    fullText: entry.text,
                    startTime,
                    endTime,
                    ...(entry.translation ? { translation: entry.translation } : {}),
                    ...(entry.romanization ? { romanization: entry.romanization } : {}),
                    words: entry.words && entry.words.length > 0
                        ? entry.words
                        : [{ text: entry.text, startTime, endTime }],
                };
            }),
            isWordByWord: wordByWord,
        };
        const fia = serializeFoliaLyricDocument(buildFoliaLyricDocument(lyrics, {
            song: { title: targetSong.name },
            source: 'local',
        }));
        await saveLyricsDraft({
            songId: targetSongId,
            kind: 'import',
            fia,
            lines: lyrics.lines.length,
            chars: lyrics.lines.reduce((total, line) => total + line.fullText.length, 0),
            refined: wordByWord,
        });
        if (aliveRef.current) setSection('content');
    };

    // 「应用为新歌词」：把右栏交出去。带时间轴且没改过的（听写/带轴导入）直接进第 3 步；
    // 其余落成无时间轴的草稿，第 3 步再对齐。
    const applyCandidate = async () => {
        if (!song || !channel || applying) return;
        const lines = candidateText
            .split('\n')
            .map(line => line.trim())
            .filter(line => line.length > 0);
        if (lines.length === 0) {
            setNote(t('lyricsWorkspace.sourceApplyEmpty'));
            return;
        }
        // 从左栏或曲库搬来的词本来就带着时间轴（右栏行首有 `[mm:ss.xx]` 章）：照章写成草稿，第 3 步不必再对。
        // 没章的行退回同序号的时间；一行时间都凑不出来时只能落纯文本，第 3 步再对齐。
        // 曲库那份（system）还可能带逐字时间：行没改就原样带过去，行首章改了按位移平移。
        const timedSource: { lines: SystemLine[]; timed: boolean; wordByWord: boolean } | null =
            channel === 'existing' && active
                ? { lines: active.lines, timed: active.timed, wordByWord: active.wordByWord }
                : null;
        if (timedSource && songId) {
            setApplying(true);
            setNote(null);
            try {
                // 右栏里 (// 与 ~) 标记行已经挂回上一行，所以这里按 sheet 走，索引与歌词行一一对应。
                const entries = readCandidateSheet(candidateText).map((line, index): StampedSheetEntry | null => {
                    const fallback = timedSource.lines.at(index);
                    const seconds = line.startTime
                        ?? (timedSource.timed && fallback ? fallback.startTime : null);
                    const text = line.fullText.trim();
                    if (seconds === null || text.length === 0) return null;
                    const delta = fallback ? seconds - fallback.startTime : 0;
                    // 右栏文本自带逐字章就照它写；没带但这一行没改字，就把左栏那份按位移平移过来。
                    const words = line.words?.length
                        ? [...line.words]
                        : fallback?.words && fallback.text === text
                            ? shiftWords(fallback.words, delta)
                            : undefined;
                    return {
                        text,
                        seconds,
                        endTime: fallback?.endTime,
                        words,
                        translation: line.translation,
                        romanization: line.romanization,
                    };
                });
                const timedEntries = entries.filter((entry): entry is StampedSheetEntry => entry !== null);
                // 有一行凑不出时间就退回纯文本草稿（第 3 步再对齐），和以前一样。
                if (timedEntries.length === 0 || timedEntries.length !== entries.length) {
                    const draft = await saveTextDraft(song, timedEntries.map(entry => entry.text), 'import');
                    if (!aliveRef.current) return;
                    if (!draft) {
                        setNote(t('lyricsWorkspace.sourceApplyFailed'));
                        return;
                    }
                    setSection('content');
                    return;
                }
                await saveStampedDraft(timedEntries, timedSource.wordByWord, songId, song);
            } catch (error) {
                console.error('[LyricsWorkspace] could not apply the existing lyrics', error);
                if (aliveRef.current) setNote(t('lyricsWorkspace.sourceApplyFailed'));
            } finally {
                if (aliveRef.current) setApplying(false);
            }
            return;
        }
        // 带时间轴且没改过：文件/听写那条路已经把草稿存好了，直接去第 2 步。
        // 以前这里跳到第 3 步，于是第 2 步永远是空的。
        if (candidateTimed && candidateText.trim() === candidateOriginal.trim()) {
            const existing = await loadCurrentLyricsFia(songId ?? '');
            if (!existing) {
                await saveTextDraft(song, candidateText.split('\n').map(line => line.trim()).filter(Boolean), channel === 'import' ? 'import' : 'asr');
            }
            setSection('content');
            return;
        }
        setApplying(true);
        setNote(null);
        try {
            // 右栏自己带行首章（「清洗」的产物，或用户手敲的时间）：照章写成带时间轴的草稿，
            // 别把 `[mm:ss.xx]` 当成歌词文本存进去。标记行会挂回上一行的 translation / romanization。
            const stampedSheet = songId ? readStampedSheet(lines) : null;
            if (stampedSheet && songId) {
                await saveStampedDraft(stampedSheet, false, songId, song);
                return;
            }
            // 没章就是纯文本：标记行不是歌词，别让它变成草稿里的一行。
            // （纯文本路径存不了逐行译文，用户想要译文就先把带章的那份交出去。）
            const plainLines = lines.filter(line => (
                readMarked(line, SHEET_TRANSLATION_MARK) === null
                && readMarked(line, SHEET_ROMANIZATION_MARK) === null
            ));
            const draft = await saveTextDraft(song, plainLines, channel === 'import' ? 'import' : 'asr');
            if (!aliveRef.current) return;
            if (!draft) {
                setNote(t('lyricsWorkspace.sourceApplyFailed'));
                return;
            }
            setCandidateTimed(false);
            // 交出去之后先去第 2 步（翻译是可选的），步骤条上再点第 3 步。
            setSection('content');
        } catch (error) {
            console.error('[LyricsWorkspace] could not apply the new lyrics', error);
            if (aliveRef.current) setNote(t('lyricsWorkspace.sourceApplyFailed'));
        } finally {
            if (aliveRef.current) setApplying(false);
        }
    };

    // 「使用现有歌词」：把左栏那份词搬进右栏。带时间轴的连时间一起搬（行首盖 `[mm:ss.xx]` 章），
    // 这样在右栏改错别字不会把时间丢掉，按「下一步」时时间照旧写进草稿。
    // 顺带把这一份的逐字时间摊到右栏下面的只读预览里——批量产物要人工核对的就是这些数字。
    const useExisting = () => {
        if (!song || !active) return;
        // 右栏只有这一个框：逐字时间写进字缝（<mm:ss.xx>），译文/注音各占一行标记行（// 与 ~），
        // 这样一份词的全部信息都在这一个文本里，不再另开只读预览。
        const rows: string[] = [];
        for (const line of active.lines) {
            // 点名「中文演唱」时，这张表里真正被唱的是译文那一列：把它当正文，原文降成注释。
            // 否则右栏会把中文行标成 // 译文，交给对齐器的仍是外文——正是用户抱怨的那件事。
            const translationIsMain = translationIsTheSong && Boolean(line.translation);
            const mainLine = translationIsMain
                ? { ...line, text: line.translation as string, translation: undefined }
                : line;
            rows.push(joinStampedWordLines([mainLine], active.timed).trimEnd());
            if (translationIsMain) {
                rows.push(`${SHEET_TRANSLATION_MARK}${line.text}`);
            } else if (line.translation) {
                rows.push(`${SHEET_TRANSLATION_MARK}${line.translation}`);
            }
            if (line.romanization) rows.push(`${SHEET_ROMANIZATION_MARK}${line.romanization}`);
        }
        fillCandidate(rows.join('\n'), 'existing', active.timed);
        setNote(t('lyricsWorkspace.sourceExistingFilled', { lines: active.lines.length }));
    };

    /**
     * 「清洗」：手动触发，只规范右栏这一份候选文本；左栏不动，批量路径（batchLyricsRun）也不走这里。
     * 输出约定（为什么这样写见文件顶部与标记常量处的注释）：
     *   1. 原来有行首章的行保留时间，写成 `[mm:ss.xx] 原文`；时间一点不动（清洗器本来也不改行时间）；
     *   2. 清洗器把混排行里的非演唱语言切出来时，译文另起一行写成 `// 译文`，注音写成 `~ 注音`——
     *      applyCandidate 认得这两个标记，会挂回上一行的 translation / romanization，不会当成第 2 行歌词；
     *      用户只想要纯文本时，直接删掉这两行即可（文本没丢，只是多了一行）；
     *   3. 清洗器不删行，所以行数、行序、行时间都不变，重复点「清洗」结果稳定。
     * 只改字面、不重建逐字时间：行时间还在，所以候选仍按「有时间轴」记进缓存。
     */
    const cleanCandidate = () => {
        if (!candidateText.trim() || applying) return;
        const sheet = readCandidateSheet(candidateText);
        if (sheet.length === 0) return;
        const cleaned = cleanLyricSheet(sheet);
        const out: string[] = [];
        for (const line of cleaned.lines) {
            const stamp = line.startTime !== undefined ? `[${formatStamp(line.startTime)}] ` : '';
            out.push(`${stamp}${line.text}`);
            if (line.translation) out.push(`${SHEET_TRANSLATION_MARK}${line.translation}`);
            if (line.romanization) out.push(`${SHEET_ROMANIZATION_MARK}${line.romanization}`);
        }
        const nextText = out.join('\n');
        const timed = cleaned.lines.some(line => line.startTime !== undefined);
        setCandidateText(nextText);
        // 清完字面已经和原来那份词不一样了，channel 退回 manual：缓存里记的是「用户手改过的候选」。
        setChannel('manual');
        setCandidateTimed(timed);
        rememberCandidate(nextText, 'manual', timed);
        setNote(t('lyricsWorkspace.sourceCleaned', { n: cleaned.changedLines }));
    };

    /**
     * 回车换行时给新行一个起点：取「上面最近一行」和「下面最近一行」时间戳的中点。
     * 只对本来就带时间轴的歌词有意义——纯文本没有可参照的时间，回车就是普通换行。
     */
    const insertStampedLine = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key !== 'Enter' || event.shiftKey) return;
        if (event.nativeEvent.isComposing) return;
        if (!candidateTimed) return;
        event.preventDefault();
        const element = event.currentTarget;
        const caret = element.selectionStart;
        const before = candidateText.slice(0, caret);
        const after = candidateText.slice(caret);
        const above = before.split('\n').map(readStamp).reverse().find(item => item)?.seconds ?? null;
        const below = after.split('\n').map(readStamp).find(item => item)?.seconds ?? null;
        const middle = above !== null && below !== null
            ? (above + below) / 2
            : above !== null
                ? above + 3
                : below !== null
                    ? Math.max(0, below - 3)
                    : 0;
        const inserted = `\n[${formatStamp(middle)}] `;
        const nextText = `${before}${inserted}${after}`;
        setCandidateText(nextText);
        if (!channel) setChannel('manual');
        rememberCandidate(nextText, channel ?? 'manual', true);
        const caretAfter = caret + inserted.length;
        window.requestAnimationFrame(() => {
            element.setSelectionRange(caretAfter, caretAfter);
        });
    };

    // 等高：两栏谁的内容更长就跟谁，再夹到可读区间。留一帧给布局，否则量到的是旧高度。
    useEffect(() => {
        const frame = window.requestAnimationFrame(() => {
            const left = leftRef.current?.scrollHeight ?? 0;
            const right = rightRef.current?.scrollHeight ?? 0;
            const next = Math.min(PANE_MAX_HEIGHT, Math.max(PANE_MIN_HEIGHT, Math.max(left, right)));
            setPaneHeight(previous => (Math.abs(previous - next) < 2 ? previous : next));
        });
        return () => window.cancelAnimationFrame(frame);
    }, [leftText, candidateText]);

    const busy = Boolean(dictating) || importing || looking;
    const canApply = Boolean(song) && channel !== null && candidateText.trim().length > 0 && !applying;

    const statusText = ((): string => {
        if (dictating) {
            return dictating.phase === 'separating'
                ? t(PHASE_KEYS.separating, { done: dictating.done ?? 0, count: dictating.count ?? 0 })
                : t(PHASE_KEYS[dictating.phase]);
        }
        if (dictationFailure) return t(FAILURE_KEYS[dictationFailure]);
        if (note) return note;
        if (!song) return t('lyricsWorkspace.sourceNoSongHint');
        if (reading) return t('lyricsWorkspace.sourceExistingReading');
        return t('lyricsWorkspace.sourcePaneHint');
    })();

    return (
        <div className="flex min-h-0 flex-col gap-3" data-lyrics-workspace-source="">
            <div className="grid grid-cols-2 items-start gap-3">
                {/* 左：现有歌词，只读，带时间轴 */}
                <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
                    <div className="flex min-h-[60px] items-center gap-2">
                        <span className="truncate text-[12px] font-medium text-[color:var(--st-t2)]">
                            {t('lyricsWorkspace.sourcePaneExisting')}
                        </span>
                        {/* 三个来源固定摆着：有哪个就能点哪个，没有的禁用。
                            只在「两个都有」时才显示切换，会让「这首歌只有内嵌歌词」看起来像没有来源。 */}
                        <div className="flex shrink-0 items-center gap-1">
                            {SOURCE_KEYS.map(key => {
                                const present = candidates.some(item => item.key === key);
                                const isActive = present && active?.key === key;
                                return (
                                    <button
                                        key={key}
                                        type="button"
                                        disabled={!present}
                                        data-source-switch={key}
                                        data-source-present={present ? '' : undefined}
                                        title={t(present ? SOURCE_ORIGIN_KEYS[key] : 'lyricsWorkspace.sourceSwitchMissing')}
                                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                            isActive
                                                ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                : present
                                                    ? 'text-[color:var(--st-t3)] hover:text-[color:var(--st-t2)]'
                                                    : 'cursor-not-allowed text-[color:var(--st-t3)] opacity-40'
                                        }`}
                                        onClick={() => setActiveKey(key)}
                                    >
                                        {t(SOURCE_LABEL_KEYS[key])}
                                    </button>
                                );
                            })}
                        </div>
                        {/* 演唱语言：这首歌到底在唱什么语言。自动=按脚本投票；点名后不再判「没有模型」。 */}
                        <div className="ml-auto flex shrink-0 items-center gap-1" data-singing-language="">
                            {SINGING_LANGUAGE_OPTIONS.map(option => {
                                const isActive = singingLanguage === option.value;
                                return (
                                    <button
                                        key={option.value}
                                        type="button"
                                        data-singing-language-option={option.value ?? 'auto'}
                                        data-active={isActive ? '' : undefined}
                                        title={t('lyricsWorkspace.singingLanguageHint')}
                                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                            isActive
                                                ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                : 'text-[color:var(--st-t3)] hover:text-[color:var(--st-t2)]'
                                        }`}
                                        onClick={() => {
                                            setSingingLanguageState(option.value);
                                            if (songId) setSingingLanguage(songId, option.value);
                                        }}
                                    >
                                        {t(option.labelKey)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    {/* 这一份到底是什么：名字 + 行级还是逐字 + 几行。两个来源正文一样时，也能看出差别。 */}
                    <div data-lyrics-source-meta="" className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                        {active ? [
                            t(SOURCE_LABEL_KEYS[active.key]),
                            active.timed ? t('lyricsWorkspace.sourceMetaTimed') : t('lyricsWorkspace.sourceMetaLine'),
                            `${active.lines.length} ${t('lyricsWorkspace.sourceMetaLines')}`,
                            active.wordByWord ? t('lyricsWorkspace.sourceMetaWordTimed') : '',
                        ].filter(Boolean).join(' · ') : ''}
                    </div>
                    {/* 演唱语言选了什么、会怎么影响对齐：点一下这行字就变，否则只有一个小高亮，看着像没反应。 */}
                    <div data-singing-language-hint="" className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                        {singingLanguage === 'zh'
                            ? t('lyricsWorkspace.singingLanguageHintZh')
                            : singingLanguage === 'en'
                                ? t('lyricsWorkspace.singingLanguageHintEn')
                                : t('lyricsWorkspace.singingLanguageHintAuto')}
                    </div>
                    <div
                        ref={leftRef}
                        data-compare-old=""
                        data-lyrics-source-pane="existing"
                        onScroll={() => syncScroll('left')}
                        style={{ height: paneHeight }}
                        className="overflow-auto rounded-lg bg-[var(--st-fill1)] p-2 font-mono text-[11.5px] leading-5 whitespace-pre-wrap break-words text-[color:var(--st-t2)]"
                    >
                        {active && active.lines.length > 0 ? (
                            active.lines.map((line, index) => {
                                // 这一份词长什么样就摆什么样：有逐字时间就写进字缝（`<mm:ss.xx>`），
                                // 没有就只是一行带行首章的原文。不去猜来源"应该"有什么。
                                const raw = joinStampedWordLines([line], active.timed).trimEnd();
                                return (
                                    <div
                                        key={index}
                                        data-lyrics-source-line={index}
                                        data-lyrics-source-translation-line={alignPlan?.translations.has(index) ? '' : undefined}
                                        className={`mb-1.5 last:mb-0 ${alignPlan?.translations.has(index) ? 'opacity-45' : ''}`}
                                    >
                                        <div
                                            data-lyrics-source-inline={line.words?.length ? '' : undefined}
                                            data-lyrics-source-unsung={translationIsTheSong && line.translation ? '' : undefined}
                                            className={`whitespace-pre-wrap break-words ${translationIsTheSong && line.translation ? 'opacity-35' : ''}`}
                                        >
                                            {raw || '·'}
                                        </div>
                                        {/* 忠实显示：这一行有什么就显示什么，缺哪项都不留空标签。 */}
                                        {line.translation ? (
                                            <div
                                                data-lyrics-source-line-translation={index}
                                                data-lyrics-source-sung={translationIsTheSong ? '' : undefined}
                                                className={`whitespace-pre-wrap break-words ${translationIsTheSong ? 'text-[color:var(--st-t1)]' : 'text-[color:var(--st-t3)]'}`}
                                            >
                                                {t('lyricsWorkspace.sourceLineTranslation')}{line.translation}
                                            </div>
                                        ) : null}
                                        {line.romanization ? (
                                            <div
                                                data-lyrics-source-line-romanization={index}
                                                className="whitespace-pre-wrap break-words text-[color:var(--st-t3)]"
                                            >
                                                {t('lyricsWorkspace.sourceLineRomanization')}{line.romanization}
                                            </div>
                                        ) : null}
                                    </div>
                                );
                            })
                        ) : (
                            <span className="font-sans text-[color:var(--st-t3)]">
                                {reading ? t('lyricsWorkspace.sourceExistingReading') : t('lyricsWorkspace.sourceExistingNone')}
                            </span>
                        )}
                    </div>
                    <Hint>
                        {active
                            ? `${t('lyricsWorkspace.sourceExistingLines', { count: active.lines.length })} · ${active.wordByWord
                                ? t('lyricsWorkspace.sourceExistingWords')
                                : active.timed
                                    ? t('lyricsWorkspace.sourceExistingTimed')
                                    : t('lyricsWorkspace.sourceExistingUntimed')}`
                            : t('lyricsWorkspace.sourceExistingNone')}
                    </Hint>
                </div>

                {/* 右：这次拿来的新歌词，可编辑 */}
                <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
                    <div className="flex min-h-[60px] flex-wrap content-center items-center gap-1.5">
                        <Btn testId="use-existing" disabled={!active} onClick={useExisting}>
                            {t('lyricsWorkspace.sourceKeepExisting')}
                        </Btn>
                        {/* 「清洗」只动右栏这一份候选：手动触发，批量那条路由 batchLyricsRun 自己管。 */}
                        <Btn
                            testId="clean-sheet"
                            disabled={!candidateText.trim() || applying}
                            onClick={cleanCandidate}
                        >
                            <Eraser size={13} strokeWidth={1.9} />
                            {t('lyricsWorkspace.sourceClean')}
                        </Btn>
                        <Btn testId="dictate" disabled={!songId || busy} onClick={() => void dictate()}>
                            <MicVocal size={13} strokeWidth={1.9} />
                            {t('lyricsWorkspace.sourceDictationButton')}
                        </Btn>
                        <Btn testId="import-file" disabled={!songId || busy} onClick={() => fileInputRef.current?.click()}>
                            <FileText size={13} strokeWidth={1.9} />
                            {t('lyricsWorkspace.sourceImportButton')}
                        </Btn>
                        <Btn
                            testId="take-sidecar"
                            disabled={!songId || busy || !sidecarSong || !hasExternalLyricsHint(sidecarSong)}
                            onClick={() => setSidecarOpen(true)}
                        >
                            <ArrowDownToLine size={13} strokeWidth={1.9} />
                            {t('lyricsWorkspace.sourceTakeSidecar')}
                        </Btn>
                        <Btn
                            testId="lookup-lyrics"
                            disabled={!song || busy || !lookupAvailable}
                            onClick={() => void askModel()}
                        >
                            <Sparkles size={13} strokeWidth={1.9} />
                            {t('lyricsWorkspace.sourceLookupButton')}
                        </Btn>
                        {dictating ? (
                            <Btn testId="cancel" onClick={() => cancelAsrLyricsGeneration()}>
                                <X size={13} strokeWidth={1.9} />
                                {t('lyricsWorkspace.cancel')}
                            </Btn>
                        ) : null}
                        <input
                            ref={fileInputRef}
                            type="file"
                            className="hidden"
                            accept=".lrc,.vtt,.ttml,.qrc,.yrc,.krc,.txt,.fia,.json"
                            data-lyrics-import-input=""
                            onChange={event => void importFile(event)}
                        />
                    </div>
                    <textarea
                        ref={rightRef}
                        data-compare-new=""
                        data-lyrics-source-pane="candidate"
                        spellCheck={false}
                        placeholder={t('lyricsWorkspace.sourcePanePlaceholder')}
                        onScroll={() => syncScroll('right')}
                        onKeyDown={insertStampedLine}
                        style={{ height: Math.max(150, paneHeight) }}
                        className="w-full resize-none overflow-auto rounded-lg bg-[var(--st-fill1)] p-2 text-[12px] leading-5 text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)]"
                        value={candidateText}
                        onChange={event => {
                            const nextText = event.target.value;
                            setCandidateText(nextText);
                            if (!channel) setChannel('manual');
                            rememberCandidate(nextText, channel ?? 'manual', candidateTimed);
                        }}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                        <Btn tone="primary" testId="apply-new-lyrics" disabled={!canApply} onClick={() => void applyCandidate()}>
                            {t('lyricsWorkspace.sourceApplyAsNew')}
                        </Btn>
                        {candidateText ? (
                            <Btn testId="clear-candidate" disabled={applying} onClick={() => {
                                fillCandidate('', 'manual', false);
                                setChannel(null);
                                if (songId) void clearLyricsCandidate(songId);
                            }}>
                                {t('lyricsWorkspace.sourceClear')}
                            </Btn>
                        ) : null}
                        {lowConfidence ? <Hint>{t('lyricsWorkspace.sourceLookupLowConfidence')}</Hint> : null}
                    </div>
                </div>
            </div>
            <LyricsRebuildDialog
                isOpen={sidecarOpen}
                songs={sidecarSong ? [sidecarSong] : undefined}
                onClose={() => {
                    setSidecarOpen(false);
                    setReloadToken(token => token + 1);
                }}
            />
            <Hint>{statusText}</Hint>
        </div>
    );
};

export default SourceSection;
