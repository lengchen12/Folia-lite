import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionValueEvent } from 'framer-motion';
import { currentTime } from '../../stores/motionSignals';
import {
    writeLineShifts,
    writeWordTimings,
    type EditableDraftLine,
} from '../../utils/lyrics/lyricsDraftEdit';
import { groupIndexAt, groupLineWords, groupWordRange, type LyricWordGroup } from '../../utils/lyrics/wordGroups';
import type { LineTimingEvidence } from '../../services/lyrics/timingEvidence';
import { nudgeWordBlock } from '../../utils/lyrics/wordNudge';
import { hasBlockingWindow, hasOpenSheet, isTextEntryTarget } from '../../utils/keyboardTargets';
import WordGroupStrip from './WordGroupStrip';
import { Hint } from './ui';

// src/components/lyrics-workspace/LineTimeline.tsx
// 竖起来的时间轴。卡片本身就是串在轴上的节点：每行歌词是一张卡，卡在轴上的高低就是它的起点时间，
// 卡片与珠子共用同一个纵坐标，所以「珠子在这行」和「这行在这」永远是一回事。
//
// 还没有时间轴时（刚听写/刚导入的纯文本）行按顺序等距铺开，位置只表示行序；有了时间轴就按真实时间摆。
// 两种用法：
//   · 第 3 步（mode='edit'）：拖动珠子改起点，改完由页面上的「保存草稿」落草稿；
//   · 第 4 步（mode='test'）：点珠子跳到那行起点（**点空白不跳**，闲聊时点一下画面不该把播放头踢走）；
//     选中一行按 ↑↓ 挪整行，选中一个字按 ←→ 挪这个字，每次微调立即落草稿，边听边改。
//     字挪到碰壁（和邻居只剩最小间隙）时会把邻居一起推走，被推的字同样高亮（推箱子）。
//
// 有逐字时间的行只画逐字块（每块带自己的时间戳），行文本不再重复画一遍：
// 两行一起出现只会让人分不清「刚挪的是行还是字」。没时间的行仍然画整行文本。
const PAD_TOP = 26;
const ROW_GAP = 86;
const PX_PER_SEC = 7;
const RAIL_LEFT = 52;
const CARD_LEFT = 78;
// 行与行之间、字与字之间必须留出的最小空隙：挪动时不许压到邻居身上。
const LINE_GAP_MS = 100;
const WORD_GAP_MS = 100;
// 行至少要占这么久，否则「这一行」会短到没有歌词可唱。
const MIN_LINE_MS = 100;
// 原行级时间与量出来的首字时间差到这个量级才给「采用首字」按钮：200 ms 以内听感上还是同一句，
// 动不动就让用户改反而是噪音。
const ADOPT_DRIFT_MS = 200;
// 行首「人声对账」的提示门槛：低于这个差就是同一个字，标出来只会让人以为每行都有问题。
const START_DRIFT_BADGE_MS = 200;
// 行尾声学收尾的提示门槛：被收短不到 0.8 s 的行太常见（换气、拖尾），不值得每行一个徽章。
const TRIM_BADGE_MS = 800;
// 点词循环：词的前后各留这么多毫秒，让起音与拖尾都听得见；人声前后还有换气声，压得太紧听起来像被切掉。
const LOOP_PAD_MS = 300;
// 播放头跑出循环窗口这么多毫秒还没被拉回来，就认定是用户在循环外跳走了：停掉循环，别抢播放。
const LOOP_ESCAPE_MS = 750;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** 行级时间戳也精确到 0.01 s：整秒显示会让「3:41 和 3:42 之间到底差多少」看不出来。 */
const formatClock = (ms: number): string => {
    const hundredths = Math.round(Math.max(0, ms) / 10);
    const minutes = Math.floor(hundredths / 6000);
    const seconds = (hundredths - minutes * 6000) / 100;
    return `${minutes}:${seconds.toFixed(2).padStart(5, '0')}`;
};

/** 逐字块上的时间戳：精确到 0.01 s。 */
const formatWordClock = (ms: number): string => formatClock(ms);

type Row = {
    line: EditableDraftLine;
    /** 当前起点（毫秒）。0 表示这行还没时间。 */
    start: number;
    timed: boolean;
    /** 卡片与珠子共用的纵坐标（像素，相对时间轴顶部）。 */
    y: number;
};

export type LineTimelineHandle = {
    /** 把还没保存的整行拖动落成草稿。 */
    save: () => void;
    /** 丢掉还没保存的整行拖动。 */
    discard: () => void;
    /** 有没有还没保存的整行拖动。 */
    dirty: () => boolean;
};

type LineTimelineProps = {
    fia: string;
    lines: EditableDraftLine[];
    durationMs: number;
    /** edit：拖完由外层保存；test：每次微调立刻落草稿。 */
    mode?: 'edit' | 'test';
    /** 微调步长（毫秒），行与字共用。 */
    stepMs?: number;
    /** 播放位置对应的行（test 模式高亮 + 自动滚动）。 */
    activeIndex?: number;
    /** 点轴/点卡片时把播放头挪过去（test 模式）。 */
    onSeek?: (ms: number) => void;
    /** 现在是不是在播放。循环开启时用它决定要不要顺手开播，以及在循环窗口外跳走时让位。 */
    playing?: boolean;
    /** 循环从暂停状态开启时开播（由外层交给现有的 playback 命令）。 */
    onPlay?: () => void;
    /** 被标成「歌词起点」的行（草稿行号）。有值就给它描边，不参与拖拽本身。 */
    anchorIndex?: number | null;
    /** 卡片或被选中的字变化时回报，供上层（如「标记为起点」按钮）知道当前选的是哪行。 */
    onSelect?: (index: number | null) => void;
    /** 外层要拿「当前选中的字」做别的事时读这里。 */
    onWordSelect?: (word: { line: number; word: number } | null) => void;
    /** 有没有还没保存的整行拖动变化时回报一次，供页面上的「保存草稿」开关可用性。 */
    onDirtyChange?: (dirty: boolean) => void;
    onSave: (nextFia: string) => void;
    /** 纵向铺满父容器（页面级时间轴用），否则固定高度。 */
    fill?: boolean;
    /**
     * 人声证据：行首与最近起音的差、行尾按包络收短了多少。
     * 只用于在行卡片上标一个淡徽章（「这里值得听一遍」），不参与任何计算——
     * 自动改行时间会让用户以为自己没动过，所以这里只提示，改不改由人决定。
     */
    timingEvidence?: LineTimingEvidence | null;
};

const LineTimeline = forwardRef<LineTimelineHandle, LineTimelineProps>(({
    fia,
    lines,
    durationMs,
    mode = 'edit',
    // 默认 0.05 s：一半是听感上的下限附近，一半是手能按得动的粒度（0.01 s 留作微调档）。
    stepMs = 50,
    activeIndex = -1,
    onSeek,
    playing = false,
    onPlay,
    anchorIndex = null,
    onSelect,
    onWordSelect,
    onDirtyChange,
    onSave,
    fill = false,
    timingEvidence = null,
}, ref) => {
    const { t } = useTranslation();
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const cardRefs = useRef(new Map<number, HTMLDivElement>());
    const dragRef = useRef<{ index: number; startY: number; originMs: number; startMs: number; moved: boolean } | null>(null);

    const [starts, setStarts] = useState<Map<number, number>>(() => new Map());
    const [dragging, setDragging] = useState<number | null>(null);
    // 行级选择：每行两个复选框（只选自己 / 选自己和后面所有行），一组行按同样的位移一起挪。
    const [selectedRows, setSelectedRows] = useState<Set<number>>(() => new Set());
    // 字级选择：点一下选中、再点一下取消；←→ 只挪这一个字。
    const [selectedWord, setSelectedWord] = useState<{ line: number; word: number } | null>(null);
    // 词组选择：点组内任意字就选中整组；Ctrl+↑↓ 只挪这一组（组内每个字的 start/end 一起走）。
    const [selectedGroup, setSelectedGroup] = useState<{ line: number; group: number } | null>(null);
    // 被「推箱子」推动的字（`行号:字号`）：它们和选中字用同样的高亮，用户能看出「它为什么跟着动了」。
    const [pushedWords, setPushedWords] = useState<Set<string>>(() => new Set());
    // 当前正在唱的那个词。只在「词变了」时 setState：逐帧值不进 React state。
    const [liveWord, setLiveWord] = useState<{ line: number; word: number } | null>(null);
    // 点词循环：只循环选中的这一个词，窗口是 [start - LOOP_PAD_MS, end + LOOP_PAD_MS]。
    // null 表示没在循环；一旦切词、改时间、拖动或用户在窗口外跳走就自动退出（不跟用户抢播放头）。
    const [loopWord, setLoopWord] = useState<{ line: number; word: number } | null>(null);
    // 上一次由循环发起的 seek 时间：播放头落地前会有一两帧仍停在旧位置，靠它避免连发 seek。
    const lastLoopSeekRef = useRef(0);

    const activeWords = useMemo(() => {
        if (activeIndex < 0) return null;
        const row = lines.find(item => item.index === activeIndex);
        return row?.words && row.words.length > 0 ? row.words : null;
    }, [activeIndex, lines]);

    // 每行按「结构上的词边界」分组（词与词间隔 < 40 ms 算同一个词）。只依赖结构，与拖动中的行起点无关，
    // 所以拖动行或挪字都不会让分组跳来跳去。
    const groupsByLine = useMemo(() => {
        const map = new Map<number, LyricWordGroup[]>();
        for (const line of lines) {
            const words = line.words;
            map.set(line.index, words && words.length > 0
                ? groupLineWords({
                    fullText: line.text,
                    words: words.map(word => ({ text: word.text, startTime: word.startMs, endTime: word.endMs })),
                })
                : []);
        }
        return map;
    }, [lines]);

    /** 循环窗口（毫秒）：选中的那个词的前后各留 LOOP_PAD_MS；选中词不存在就是 null。 */
    const loopRange = useMemo(() => {
        if (!loopWord) return null;
        const row = lines.find(item => item.index === loopWord.line);
        const word = row?.words?.[loopWord.word];
        if (!word) return null;
        return { start: Math.max(0, word.startMs - LOOP_PAD_MS), end: word.endMs + LOOP_PAD_MS };
    }, [lines, loopWord]);

    /** 选中词自己的循环窗口：用于按钮文案/提示；真正推进播放的是 `loopRange`（只在循环开启时非空）。 */
    const selectedRange = useMemo(() => {
        if (!selectedWord) return null;
        const row = lines.find(item => item.index === selectedWord.line);
        const word = row?.words?.[selectedWord.word];
        if (!word) return null;
        return { start: Math.max(0, word.startMs - LOOP_PAD_MS), end: word.endMs + LOOP_PAD_MS };
    }, [lines, selectedWord]);

    const loopRangeRef = useRef(loopRange);
    loopRangeRef.current = loopRange;

    const duration = Math.max(1000, durationMs);

    const startOf = useCallback(
        (line: EditableDraftLine): number => starts.get(line.index) ?? line.startMs,
        [starts],
    );

    // 一行有时间就全按时间摆；一行都没有就按行序等距。
    const anyTimed = useMemo(() => lines.some(line => startOf(line) > 0), [lines, startOf]);

    const ordered = useMemo(() => {
        const copy = [...lines];
        copy.sort((a, b) => {
            const delta = startOf(a) - startOf(b);
            return delta !== 0 ? delta : a.index - b.index;
        });
        return copy;
    }, [lines, startOf]);

    const rows = useMemo<Row[]>(() => {
        let previousY = Number.NEGATIVE_INFINITY;
        return ordered.map((line, position) => {
            const start = startOf(line);
            const timed = start > 0;
            const wanted = timed
                ? PAD_TOP + (start / 1000) * PX_PER_SEC
                : PAD_TOP + position * ROW_GAP;
            // 时间挨得太近的两行也要留出卡片的位置，否则文字会叠在一起。
            const y = Math.max(wanted, previousY + ROW_GAP);
            previousY = y;
            return { line, start, timed, y };
        });
    }, [ordered, startOf]);

    const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;
    const contentHeight = Math.max(260, (lastRow ? lastRow.y : PAD_TOP) + ROW_GAP);

    const ticks = useMemo(() => {
        if (!anyTimed) return [] as { ratio: number; y: number; label: string }[];
        const ratios = [0, 0.25, 0.5, 0.75, 1];
        const bottom = contentHeight - ROW_GAP / 3;
        return ratios.map(ratio => {
            const ms = ratio * duration;
            return {
                ratio,
                y: clamp(PAD_TOP + (ms / 1000) * PX_PER_SEC, PAD_TOP, bottom),
                label: formatClock(ms),
            };
        });
    }, [anyTimed, contentHeight, duration]);

    // 拖动整行时，行上的每个字跟着一起平移（词时间是相对行听的，行一挪它们就该跟着挪）。
    const commit = useCallback((map: Map<number, number>) => {
        if (map.size === 0) return;
        const next = writeLineShifts(fia, map);
        if (!next) return;
        onSave(next);
        setStarts(new Map());
    }, [fia, onSave]);

    useImperativeHandle(ref, () => ({
        save: () => commit(starts),
        discard: () => setStarts(new Map()),
        dirty: () => starts.size > 0,
    }), [commit, starts]);

    useEffect(() => {
        onDirtyChange?.(starts.size > 0);
    }, [starts, onDirtyChange]);

    const seekTo = useCallback((ms: number) => {
        onSeek?.(clamp(Math.round(ms), 0, duration));
    }, [duration, onSeek]);

    /**
     * 播放跟随与点词循环都从这里读播放位置。
     * 循环：播放头跑出窗口就拉回窗口头；跑得太远（LOOP_ESCAPE_MS 之外，说明是用户在循环外跳走了）
     * 就干脆退出循环——「循环不该跟用户抢播放头」。暂停时什么都不做。
     * 逐帧值不进 React state：liveWord 只在「该亮的词变了」时 setState。
     */
    useMotionValueEvent(currentTime, 'change', value => {
        const ms = Math.max(0, value) * 1000;
        const loop = loopRangeRef.current;
        if (loop && playing) {
            if (ms < loop.start - LOOP_ESCAPE_MS || ms > loop.end + LOOP_ESCAPE_MS) {
                setLoopWord(null);
            } else if (ms > loop.end || ms < loop.start - 1) {
                const now = Date.now();
                if (now - lastLoopSeekRef.current > 250) {
                    lastLoopSeekRef.current = now;
                    seekTo(loop.start);
                }
            }
        }
        if (!activeWords || activeIndex < 0) {
            setLiveWord(previous => (previous === null ? previous : null));
            return;
        }
        let next = -1;
        for (let index = 0; index < activeWords.length; index += 1) {
            if (activeWords[index].startMs <= ms) next = index;
            else break;
        }
        setLiveWord(previous => {
            if (next < 0) return previous === null ? previous : null;
            if (previous && previous.line === activeIndex && previous.word === next) return previous;
            return { line: activeIndex, word: next };
        });
    });

    /** 开/关「循环这个词」：开启时先把播放头放到窗口头，没在播放就顺手开播。 */
    const toggleWordLoop = useCallback(() => {
        if (!selectedWord || !selectedRange) {
            setLoopWord(null);
            return;
        }
        const already = loopWord !== null
            && loopWord.line === selectedWord.line
            && loopWord.word === selectedWord.word;
        if (already) {
            setLoopWord(null);
            return;
        }
        setLoopWord({ line: selectedWord.line, word: selectedWord.word });
        lastLoopSeekRef.current = Date.now();
        seekTo(selectedRange.start);
        if (!playing) onPlay?.();
    }, [selectedWord, selectedRange, loopWord, seekTo, playing, onPlay]);

    /**
     * 词组序列（按时间轴的上下顺序展开）：J/K 就在这个序列上前进/后退。
     * 一个「词」是 UI 上的词框（`groupLineWords` 分出来的组），不是单个字。
     */
    const wordGroups = useMemo(() => {
        const list: { line: number; word: number; group: number; startMs: number; text: string }[] = [];
        for (const row of rows) {
            const groups = groupsByLine.get(row.line.index) ?? [];
            groups.forEach((group, groupIndex) => {
                const range = groupWordRange(groups, groupIndex);
                if (!range) return;
                list.push({
                    line: row.line.index,
                    word: range.from,
                    group: groupIndex,
                    startMs: group.startTime,
                    text: group.text,
                });
            });
        }
        return list;
    }, [rows, groupsByLine]);

    /** J/K：选中上一个/下一个词并跳过去。没有选中时从正在唱的行（或第一个词）起算。 */
    const moveWordSelection = useCallback((delta: number) => {
        if (wordGroups.length === 0) return;
        setLoopWord(null);
        // 选中词可能落在组中间：按「行号 + 它所在的组号」重新定位到词组序列上的位置。
        const position = selectedWord
            ? wordGroups.findIndex(item => item.line === selectedWord.line
                && groupIndexAt(groupsByLine.get(item.line) ?? [], selectedWord.word) === item.group)
            : activeIndex >= 0
                ? wordGroups.findIndex(item => item.line === activeIndex)
                : -1;
        const nextPosition = position < 0
            ? (delta > 0 ? 0 : wordGroups.length - 1)
            : clamp(position + delta, 0, wordGroups.length - 1);
        const target = wordGroups[nextPosition];
        const picked = { line: target.line, word: target.word };
        setSelectedRows(new Set([target.line]));
        setPushedWords(new Set());
        setSelectedWord(picked);
        setSelectedGroup({ line: target.line, group: target.group });
        onSelect?.(target.line);
        onWordSelect?.(picked);
        seekTo(target.startMs);
        scrollRef.current?.focus({ preventScroll: true });
        cardRefs.current.get(target.line)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, [wordGroups, selectedWord, activeIndex, groupsByLine, seekTo, onSelect, onWordSelect]);

    const loopActive = loopWord !== null && selectedWord !== null
        && loopWord.line === selectedWord.line
        && loopWord.word === selectedWord.word;
    const loopWordText = useMemo(() => {
        if (!loopWord) return '';
        return lines.find(item => item.index === loopWord.line)?.words?.[loopWord.word]?.text ?? '';
    }, [lines, loopWord]);

    const beginDrag = (row: Row) => (event: React.PointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.stopPropagation();
        setLoopWord(null);
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // capture is a nicety; dragging still works without it
        }
        setSelectedRows(new Set([row.line.index]));
        setSelectedWord(null);
        setSelectedGroup(null);
        setPushedWords(new Set());
        onWordSelect?.(null);
        onSelect?.(row.line.index);
        setDragging(row.line.index);
        dragRef.current = { index: row.line.index, startY: event.clientY, originMs: row.start, startMs: row.start, moved: false };
        setStarts(previous => new Map(previous).set(row.line.index, row.start));
    };

    const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        const deltaMs = ((event.clientY - drag.startY) / PX_PER_SEC) * 1000;
        if (Math.abs(event.clientY - drag.startY) > 2) drag.moved = true;
        const next = clamp(Math.round((drag.originMs + deltaMs) / 10) * 10, 0, duration - MIN_LINE_MS);
        setStarts(previous => new Map(previous).set(drag.index, next));
    };

    /** 拖完收尾：没真的拖动过就是「点了一下珠子」，这时才跳播放头（点空白什么都不发生）。 */
    const endDrag = () => {
        const drag = dragRef.current;
        dragRef.current = null;
        setDragging(null);
        if (!drag || drag.moved) return;
        if (mode === 'test' && onSeek) seekTo(drag.startMs);
    };

    /**
     * 挪选中的行：整组按同一个位移走，所以组内相对间距不变。
     * 允许的位移由「最上面那行的上方邻居」和「最下面那行的下方邻居」决定，一组行不会压到别人身上。
     */
    const nudgeLines = (deltaMs: number) => {
        if (selectedRows.size === 0) return;
        setLoopWord(null);
        const positions = rows
            .map((row, position) => ({ row, position }))
            .filter(item => selectedRows.has(item.row.line.index))
            .sort((a, b) => a.position - b.position);
        if (positions.length === 0) return;
        const first = positions[0];
        const last = positions[positions.length - 1];
        const blockStart = startOf(first.row.line);
        const blockSpan = Math.max(0, last.row.line.endMs - last.row.line.startMs);
        const blockEnd = startOf(last.row.line) + blockSpan;
        const floor = first.position === 0 ? 0 : rows[first.position - 1].start + LINE_GAP_MS;
        const ceiling = last.position === rows.length - 1
            ? duration - MIN_LINE_MS
            : rows[last.position + 1].start - LINE_GAP_MS;
        const low = floor - blockStart;
        const high = ceiling - blockEnd;
        if (high < low) return;
        const value = clamp(Math.round(deltaMs / 10) * 10, low, Math.max(low, high));
        if (value === 0) return;
        const next = new Map(starts);
        positions.forEach(item => next.set(item.row.line.index, Math.max(0, startOf(item.row.line) + value)));
        if (mode === 'test') {
            commit(next);
            return;
        }
        setStarts(next);
    };

    const firstStartOf = (row: Row): number => row.line.words?.[0]?.startMs ?? row.start;
    const lastStartOf = (row: Row): number => {
        const words = row.line.words;
        return words && words.length > 0 ? words[words.length - 1].startMs : row.start;
    };

    /** 词/字共用的行边界：上一个词与下一行首词之间各留 LINE_GAP_MS。 */
    const wordLimits = (position: number): { headLimit: number; tailLimit: number } => {
        const previousLine = position > 0 ? rows[position - 1] : null;
        const nextLine = position < rows.length - 1 ? rows[position + 1] : null;
        return {
            headLimit: previousLine ? lastStartOf(previousLine) + LINE_GAP_MS : 0,
            tailLimit: nextLine ? firstStartOf(nextLine) - LINE_GAP_MS : duration,
        };
    };

    /** 把算好的起点数组落成草稿：末词终点夹在下一行起点之前，其余词的终点取下一个词的起点。 */
    const writeWordStarts = (
        row: Row,
        position: number,
        out: ReadonlyArray<number>,
        pushed: ReadonlyArray<number>,
    ): void => {
        const words = row.line.words;
        if (!words) return;
        setLoopWord(null);
        const count = words.length;
        const nextLine = position < rows.length - 1 ? rows[position + 1] : null;
        const nextLineStart = nextLine ? firstStartOf(nextLine) : duration;
        const nextWords = words.map((word, index) => {
            const startMs = out[index];
            const endMs = index + 1 < count
                ? out[index + 1]
                : Math.max(startMs + WORD_GAP_MS, Math.min(nextLineStart, word.endMs));
            return { ...word, startMs, endMs };
        });
        setPushedWords(new Set(pushed.map(index => `${row.line.index}:${index}`)));
        const next = writeWordTimings(fia, new Map([[row.line.index, nextWords]]));
        if (!next) return;
        onSave(next);
    };

    /**
     * 挪一个字（←→）。两条硬规则：
     *   · 同一行里相邻两个块至少隔 WORD_GAP_MS；
     *   · 一行最后一个字到下一行第一个字至少隔 LINE_GAP_MS。
     * 碰壁时不原地卡住，而是把挡路的邻居一起推走（推箱子）；被推的字用同样的高亮标出来，
     * 所以「它为什么跟着动了」是看得见的。推箱子的算法只有一份：`nudgeWordBlock`。
     */
    const nudgeWord = (deltaMs: number) => {
        if (!selectedWord) return;
        const position = rows.findIndex(row => row.line.index === selectedWord.line);
        if (position < 0) return;
        const row = rows[position];
        const words = row.line.words;
        if (!words || selectedWord.word >= words.length) return;
        const result = nudgeWordBlock({
            starts: words.map(word => word.startMs),
            from: selectedWord.word,
            to: selectedWord.word,
            deltaMs,
            gapMs: WORD_GAP_MS,
            ...wordLimits(position),
        });
        if (!result.moved) return;
        writeWordStarts(row, position, result.starts, result.pushed);
    };

    /**
     * 挪选中的整个词（Ctrl+↑↓）：组内每个字按同一位移走，组内相对间距不变；组外的邻居只在被碰到时
     * 才让开，规则与单字微调完全一样（同一个 `nudgeWordBlock`）。
     */
    const nudgeGroup = (deltaMs: number) => {
        if (!selectedGroup) return;
        const position = rows.findIndex(row => row.line.index === selectedGroup.line);
        if (position < 0) return;
        const row = rows[position];
        const words = row.line.words;
        if (!words || words.length === 0) return;
        const groups = groupsByLine.get(row.line.index) ?? [];
        const range = groupWordRange(groups, selectedGroup.group);
        if (!range) return;
        const result = nudgeWordBlock({
            starts: words.map(word => word.startMs),
            from: range.from,
            to: range.to,
            deltaMs,
            gapMs: WORD_GAP_MS,
            ...wordLimits(position),
        });
        if (!result.moved) return;
        writeWordStarts(row, position, result.starts, result.pushed);
    };

    /**
     * 键盘：面板开着就在 window 的捕获阶段接管。
     * 卡片墙自己也监听方向键（挪磁贴焦点），所以这里必须 stopPropagation，否则按 ↑↓ 只会看到卡片墙
     * 在跳、时间轴一点没动——用户报的「方向键吃不到」就是这个原因。
     * 输入框/弹出层里一律不拦（`isTextEntryTarget` / `hasOpenSheet` / `hasBlockingWindow`），
     * 否则在搜索框里打字会被当成挪字。
     */
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (hasBlockingWindow() || hasOpenSheet()) return;
            const target = event.target instanceof HTMLElement ? event.target : null;
            if (isTextEntryTarget(event.target)) return;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                if (!selectedWord) return;
                event.preventDefault();
                event.stopPropagation();
                nudgeWord(event.key === 'ArrowLeft' ? -stepMs : stepMs);
                return;
            }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                // Ctrl+↑↓ 只挪选中的词组；没有选中组时保持原来的行级位移语义，不被 Ctrl 顺手改掉。
                if (event.ctrlKey && selectedGroup) {
                    event.preventDefault();
                    event.stopPropagation();
                    nudgeGroup(event.key === 'ArrowUp' ? -stepMs : stepMs);
                    return;
                }
                if (selectedRows.size === 0) return;
                event.preventDefault();
                event.stopPropagation();
                nudgeLines(event.key === 'ArrowUp' ? -stepMs : stepMs);
                return;
            }
            // J/K：在词之间前后跳（词=时间轴上的词框）。不带修饰键，也不抢 Space（Space 是全局播放/暂停）。
            // 大小写都认（Shift+J 也是 J），所以这里不看 shiftKey。
            if (!event.ctrlKey && !event.altKey && !event.metaKey) {
                if (event.key === 'j' || event.key === 'J') {
                    event.preventDefault();
                    event.stopPropagation();
                    moveWordSelection(1);
                    return;
                }
                if (event.key === 'k' || event.key === 'K') {
                    event.preventDefault();
                    event.stopPropagation();
                    moveWordSelection(-1);
                    return;
                }
                // Enter：循环选中的那个词（不抢 Space，见 docs 里的键位说明）。
                if (event.key === 'Enter' && selectedWord) {
                    const role = target?.getAttribute('role');
                    const tag = target?.tagName;
                    if (tag === 'BUTTON' || tag === 'A' || role === 'button'
                        || role === 'slider' || role === 'checkbox') return;
                    event.preventDefault();
                    event.stopPropagation();
                    toggleWordLoop();
                    return;
                }
            }
            if (event.key === 'Escape' && loopWord) {
                event.preventDefault();
                event.stopPropagation();
                setLoopWord(null);
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    });

    // 跟着播放走：高亮行跑出视野时把它拉回中间（第三步/第四步都跟）。
    useEffect(() => {
        if (activeIndex < 0) return;
        cardRefs.current.get(activeIndex)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, [activeIndex]);

    // 行内容变了（保存后重读）就把越界的字选择丢掉，否则键盘会去挪一个不存在的字。
    useEffect(() => {
        if (!selectedWord) return;
        const row = lines.find(item => item.index === selectedWord.line);
        const count = row?.words?.length ?? 0;
        if (selectedWord.word < count) return;
        setSelectedWord(null);
        setLoopWord(null);
        onWordSelect?.(null);
    }, [lines, selectedWord, onWordSelect]);

    // 同理：组号越界（重新分段/换行）就把组选择丢掉，否则 Ctrl+↑↓ 会去挪一个不存在的组。
    useEffect(() => {
        if (!selectedGroup) return;
        const groups = groupsByLine.get(selectedGroup.line);
        if (groups && selectedGroup.group < groups.length) return;
        setSelectedGroup(null);
    }, [groupsByLine, selectedGroup]);

    const timedRows = rows.filter(row => row.timed).length;
    const selectedWords = selectedWord
        ? rows.find(row => row.line.index === selectedWord.line)?.line.words ?? null
        : null;
    const selectedGroupInfo = selectedGroup ? groupsByLine.get(selectedGroup.line)?.[selectedGroup.group] ?? null : null;
    const selectionHint = selectedGroupInfo
        ? t('lyricsWorkspace.timelineGroupSelected', {
            count: selectedGroupInfo.words.length,
            time: formatWordClock(selectedGroupInfo.startTime),
            step: stepMs / 1000,
        })
        : selectedWord && selectedWords
            ? t('lyricsWorkspace.timelineWordSelected', {
                line: selectedWord.line + 1,
                time: formatWordClock(selectedWords[selectedWord.word]?.startMs ?? 0),
                step: stepMs / 1000,
            })
            : selectedRows.size > 0
                ? t('lyricsWorkspace.timelineSelected', { count: selectedRows.size, step: stepMs / 1000 })
                : '';

    return (
        <div
            className={`flex min-h-0 flex-col gap-1.5 ${fill ? 'h-full' : ''}`}
            data-lyrics-line-timeline=""
            data-lyrics-line-mode={mode}
            data-lyrics-word-loop={loopActive ? 'on' : 'off'}
        >
            <div
                ref={scrollRef}
                tabIndex={0}
                
                data-lyrics-line-scroller=""
                className={`relative overflow-y-auto rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] outline-none focus-visible:border-[color:var(--st-t3)] ${
                    fill ? 'min-h-0 flex-1' : 'max-h-[420px]'
                }`}
            >
                <div
                    ref={contentRef}
                    className="relative select-none"
                    style={{ height: contentHeight }}
                    onClick={event => {
                        // 点空白处（刻度、轴、卡片之间的缝）只清掉组选择，绝不把播放头踢走。
                        const target = event.target as HTMLElement | null;
                        if (!target?.closest('[data-lyrics-line-block], [data-lyrics-word-group], [data-lyrics-line-handle]')) {
                            setSelectedGroup(null);
                        }
                    }}
                >
                    {/* 刻度：有时间轴才有意义 */}
                    {ticks.map(tick => (
                        <span
                            key={tick.ratio}
                            className="absolute left-0 w-12 -translate-y-1/2 pr-1 text-right text-[10px] tabular-nums text-[color:var(--st-t3)]"
                            style={{ top: tick.y }}
                        >
                            {tick.label}
                        </span>
                    ))}

                    {/* 轴只画线：点空白不跳播放头，只有点珠子（那个圆点）才跳到对应行。 */}
                    <div
                        data-lyrics-line-rail=""
                        className="absolute w-6 -translate-x-1/2 rounded-full bg-[var(--st-fill2)]"
                        style={{ left: RAIL_LEFT, top: PAD_TOP - 10, height: Math.max(40, contentHeight - PAD_TOP) }}
                    >
                        <div className="absolute top-1 bottom-1 left-1/2 w-px -translate-x-1/2 bg-[var(--st-fill3,rgba(255,255,255,0.12))]" />
                    </div>

                    {rows.map(row => {
                        // 播放跟随：两种模式都亮（第三步也传 activeIndex 了），没在播放时 activeIndex=-1。
                        const active = row.line.index === activeIndex;
                        const chosen = selectedRows.has(row.line.index);
                        const moved = row.start !== row.line.startMs;
                        const isDragging = dragging === row.line.index;
                        const words = row.line.words && row.line.words.length > 0 ? row.line.words : null;
                        // 量出来的首字时间与原行级时间差得远时，给一个「采用首字」入口：整行按这个
                        // 位移搬过去（行时长与词时间一起走），而不是只改行首把一个字推到外面。
                        const firstWordMs = words ? words[0].startMs : null;
                        const adoptMs = row.timed && firstWordMs !== null && Math.abs(firstWordMs - row.line.startMs) >= ADOPT_DRIFT_MS
                            ? firstWordMs
                            : null;
                        // 人声证据（只提示）：行首与最近起音的差、行尾按包络收短了多少。
                        // 键是行起点毫秒而不是行号——行号会随增删行变化，起点不会。
                        const lineStartMs = Math.round(row.line.startMs);
                        const startDrift = timingEvidence?.startDriftMs[lineStartMs] ?? null;
                        const trimmedMs = timingEvidence?.trimmedMs[lineStartMs] ?? null;
                        // 两个复选框：只选这一行 / 选这一行和它后面的所有行（整段一起挪）。
                        const pickOnly = () => {
                            setLoopWord(null);
                            setSelectedRows(previous => {
                                const next = new Set(previous);
                                if (next.has(row.line.index)) next.delete(row.line.index);
                                else next.add(row.line.index);
                                return next;
                            });
                        };
                        const pickThrough = () => {
                            setLoopWord(null);
                            setSelectedRows(previous => {
                                const next = new Set(previous);
                                const from = rows.findIndex(item => item.line.index === row.line.index);
                                rows.slice(Math.max(0, from)).forEach(item => next.add(item.line.index));
                                return next;
                            });
                        };
                        // 点组内任意字：选中整组（高亮整块），同时保留单字选择，←→ 还是只微调这一个字。
                        const pickWord = (wordIndex: number) => {
                            setLoopWord(null);
                            setSelectedRows(new Set([row.line.index]));
                            setPushedWords(new Set());
                            onSelect?.(row.line.index);
                            const groups = groupsByLine.get(row.line.index) ?? [];
                            const groupIndex = groupIndexAt(groups, wordIndex);
                            const picked = selectedWord !== null
                                && selectedWord.line === row.line.index
                                && selectedWord.word === wordIndex;
                            const next = picked ? null : { line: row.line.index, word: wordIndex };
                            setSelectedWord(next);
                            setSelectedGroup(picked || groupIndex < 0 ? null : { line: row.line.index, group: groupIndex });
                            onWordSelect?.(next);
                            // 点词就跳过去：连续听、连续跳是校对流的核心；只点珠子能 seek 太费手。
                            const wordStart = row.line.words?.[wordIndex]?.startMs;
                            if (!picked && wordStart !== undefined) seekTo(wordStart);
                            // 点字时把焦点留在时间轴上：方向键要由这里的捕获监听接住，
                            // 否则焦点跑到卡片墙上，按 ←→ 就变成挪磁贴了。
                            scrollRef.current?.focus({ preventScroll: true });
                        };
                        return (
                            <React.Fragment key={row.line.index}>
                                {/* 珠子：与卡片同一个 y */}
                                <div
                                    role="slider"
                                    tabIndex={0}
                                    aria-label={row.line.text}
                                    aria-orientation="vertical"
                                    aria-valuemin={0}
                                    aria-valuemax={duration}
                                    aria-valuenow={row.timed ? row.start : 0}
                                    data-lyrics-line-handle={row.line.index}
                                    data-active={active || chosen || undefined}
                                    onPointerDown={beginDrag(row)}
                                    onPointerMove={moveDrag}
                                    onPointerUp={endDrag}
                                    onPointerCancel={endDrag}
                                    title={`${row.line.text} · ${row.timed ? formatClock(row.start) : t('lyricsWorkspace.timelineUntimedBadge')}`}
                                    className={`absolute z-10 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize rounded-full border transition-[width,height] ${
                                        active
                                            ? 'h-3.5 w-3.5 border-[var(--st-t1)] bg-[var(--st-t1)]'
                                            : chosen || isDragging
                                                ? 'h-3.5 w-3.5 border-[var(--st-t2)] bg-[var(--st-t2)]'
                                                : 'h-2.5 w-2.5 border-[var(--st-t3)] bg-[var(--st-fill1,#151515)] hover:border-[var(--st-t1)]'
                                    }`}
                                    style={{ left: RAIL_LEFT, top: row.y }}
                                />

                                {/* 卡片：就是挂在这颗珠子上的节点 */}
                                <div
                                    ref={element => {
                                        if (element) cardRefs.current.set(row.line.index, element);
                                        else cardRefs.current.delete(row.line.index);
                                    }}
                                    data-lyrics-line-block={row.line.index}
                                    data-active={active || undefined}
                                    data-selected={chosen || undefined}
                                    data-anchor={row.line.index === anchorIndex || undefined}
                                    onClick={() => {
                                        // 点卡片只选行，不跳播放头：暂停时随手点一下画面不该把播放位置踢走。
                                        setLoopWord(null);
                                        setSelectedRows(new Set([row.line.index]));
                                        setSelectedWord(null);
                                        setSelectedGroup(null);
                                        setPushedWords(new Set());
                                        onWordSelect?.(null);
                                        onSelect?.(row.line.index);
                                    }}
                                    className={`absolute right-2 -translate-y-1/2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                                        active
                                            ? 'bg-[var(--st-fill2)] shadow-[inset_2px_0_0_var(--st-t1)]'
                                            : chosen
                                                ? 'bg-[var(--st-fill2)]'
                                                : 'hover:bg-[var(--st-fill1)]'
                                    } ${row.line.index === anchorIndex ? 'shadow-[inset_0_0_0_1px_var(--st-t1)]' : ''}`}
                                    style={{ left: CARD_LEFT, top: row.y }}
                                >
                                    <div className="flex w-full items-start gap-2 text-left">
                                        {/* 两个复选框：一个只选自己，一个选自己到结尾（副歌整段挪）。 */}
                                        {mode === 'test' ? (
                                            <span className="flex shrink-0 flex-col gap-0.5 pt-1">
                                                <button
                                                    type="button"
                                                    data-select-self={row.line.index}
                                                    data-checked={chosen || undefined}
                                                    aria-pressed={chosen}
                                                    title={t('lyricsWorkspace.timelineSelectSelf')}
                                                    onClick={event => { event.stopPropagation(); pickOnly(); }}
                                                    className={`grid h-3.5 w-3.5 place-items-center rounded-[3px] border text-[9px] leading-none ${
                                                        chosen ? 'border-[var(--st-t1)] bg-[var(--st-t1)] text-[var(--st-fill1,#151515)]' : 'border-[var(--st-t3)] text-transparent'
                                                    }`}
                                                >
                                                    ✓
                                                </button>
                                                <button
                                                    type="button"
                                                    data-select-through={row.line.index}
                                                    title={t('lyricsWorkspace.timelineSelectAfter')}
                                                    onClick={event => { event.stopPropagation(); pickThrough(); }}
                                                    className="grid h-3.5 w-3.5 place-items-center rounded-[3px] border border-[var(--st-t3)] text-[8px] leading-none text-[color:var(--st-t3)] hover:text-[color:var(--st-t1)]"
                                                >
                                                    ⇣
                                                </button>
                                            </span>
                                        ) : null}
                                        <span
                                            className={`w-16 shrink-0 pt-0.5 text-[12px] tabular-nums ${
                                                moved ? 'text-[color:var(--st-t1)]' : row.timed ? 'text-[color:var(--st-t2)]' : 'text-[color:var(--st-t3)]'
                                            }`}
                                        >
                                            {row.timed ? formatClock(row.start) : '--:--'}
                                        </span>
                                        <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left">
                                            {/* 有逐字时间就只画逐字块（每块自带时间戳），不再重复画整行文本。
                                                结构相邻的字先归成一个「词组」，整组一个外框；点组内任意字选中整组。 */}
                                            {words ? (
                                                <WordGroupStrip
                                                    lineIndex={row.line.index}
                                                    words={words}
                                                    groups={groupsByLine.get(row.line.index) ?? []}
                                                    selectedGroup={selectedGroup !== null && selectedGroup.line === row.line.index
                                                        ? selectedGroup.group
                                                        : null}
                                                    selectedWord={selectedWord !== null && selectedWord.line === row.line.index
                                                        ? selectedWord.word
                                                        : null}
                                                    liveWord={liveWord !== null && liveWord.line === row.line.index
                                                        ? liveWord.word
                                                        : null}
                                                    pushedWords={pushedWords}
                                                    formatWordClock={formatWordClock}
                                                    onPickWord={pickWord}
                                                />
                                            ) : (
                                                <span className="block w-full text-left text-[14px] leading-[18px] text-[color:var(--st-t1)]">{row.line.text}</span>
                                            )}
                                            {row.line.translation ? (
                                                <span className="block w-full text-left text-[12.5px] leading-[17px] text-[color:var(--st-t2)]" data-line-translation={row.line.index}>
                                                    {row.line.translation}
                                                </span>
                                            ) : null}
                                            {row.line.romanization ? (
                                                <span className="block w-full text-left text-[12.5px] leading-[17px] italic text-[color:var(--st-t3)]" data-line-romanization={row.line.index}>
                                                    {row.line.romanization}
                                                </span>
                                            ) : null}
                                        </span>
                                        {/* 原行级时间与首字时间不一致时，用户可以直接采纳量出来的那个：
                                            整行搬过去，行时长与词时间一起走（不是只挪行首）。 */}
                                        {adoptMs !== null ? (
                                            <button
                                                type="button"
                                                data-adopt-first-word={row.line.index}
                                                title={t('lyricsWorkspace.timelineAdoptFirstWordHint', { drift: (adoptMs / 1000).toFixed(2) })}
                                                onClick={event => {
                                                    event.stopPropagation();
                                                    commit(new Map([[row.line.index, adoptMs]]));
                                                }}
                                                className="shrink-0 self-center rounded-md border border-[color:var(--st-line)] px-1.5 py-0.5 text-[10.5px] leading-4 text-[color:var(--st-t3)] hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]"
                                            >
                                                {t('lyricsWorkspace.timelineAdoptFirstWord')}
                                            </button>
                                        ) : null}
                                        {/* 人声对账：行首与最近起音差得远时给一个淡徽章。只提示、不可点——
                                            自动抬行首会让人以为它一直就是对的，而它其实是被我们猜的。 */}
                                        {startDrift !== null && Math.abs(startDrift) >= START_DRIFT_BADGE_MS ? (
                                            <span
                                                data-line-start-drift={row.line.index}
                                                title={t('lyricsWorkspace.lineStartDriftHint', { seconds: (startDrift / 1000).toFixed(2) })}
                                                className="shrink-0 self-center rounded px-1 text-[10px] leading-4 tabular-nums text-[color:var(--st-t3)] opacity-80"
                                            >
                                                {startDrift > 0 ? '+' : '−'}{Math.abs(startDrift / 1000).toFixed(2)}s
                                            </span>
                                        ) : null}
                                        {/* 行尾被包络收短得多说明这段歌词窗口本身偏长（两行之间有一大段没人唱）。 */}
                                        {trimmedMs !== null && trimmedMs >= TRIM_BADGE_MS ? (
                                            <span
                                                data-line-trimmed={row.line.index}
                                                title={t('lyricsWorkspace.lineTrimmedHint', { seconds: (trimmedMs / 1000).toFixed(1) })}
                                                className="shrink-0 self-center rounded px-1 text-[10px] leading-4 tabular-nums text-[color:var(--st-t3)] opacity-80"
                                            >
                                                −{(trimmedMs / 1000).toFixed(1)}s
                                            </span>
                                        ) : null}
                                    </div>
                                </div>
                            </React.Fragment>
                        );
                    })}
                </div>
            </div>

            {selectedWord && selectedRange ? (
                <div className="flex flex-wrap items-center gap-2">
                    {/* 循环这个词：开启后只在这一个词的窗口里来回，再点一次/切词/改时间就停。 */}
                    <button
                        type="button"
                        data-lyrics-word-loop-toggle=""
                        aria-pressed={loopActive}
                        title={t('lyricsWorkspace.timelineLoopHint', {
                            word: selectedWords?.[selectedWord.word]?.text ?? '',
                            start: formatWordClock(selectedRange.start),
                            end: formatWordClock(selectedRange.end),
                        })}
                        onClick={toggleWordLoop}
                        className={`rounded-md border px-2 py-0.5 text-[11px] leading-4 transition-colors ${
                            loopActive
                                ? 'border-[var(--st-t1)] bg-[var(--st-t1)] text-[var(--st-fill1,#151515)]'
                                : 'border-[color:var(--st-line)] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]'
                        }`}
                    >
                        {loopActive
                            ? t('lyricsWorkspace.timelineLoopOff', { word: selectedWords?.[selectedWord.word]?.text ?? '' })
                            : t('lyricsWorkspace.timelineLoopOn', { word: selectedWords?.[selectedWord.word]?.text ?? '' })}
                    </button>
                    <Hint>
                        {loopActive
                            ? t('lyricsWorkspace.timelineLoopHint', {
                                word: loopWordText || (selectedWords?.[selectedWord.word]?.text ?? ''),
                                start: formatWordClock(loopRange?.start ?? selectedRange.start),
                                end: formatWordClock(loopRange?.end ?? selectedRange.end),
                            })
                            : t('lyricsWorkspace.timelineWordKeys')}
                    </Hint>
                </div>
            ) : null}
            {selectionHint ? <Hint>{selectionHint}</Hint> : null}
            {anyTimed && timedRows < lines.length ? (
                <Hint>{t('lyricsWorkspace.timelinePartiallyTimed', { count: lines.length - timedRows })}</Hint>
            ) : null}
        </div>
    );
});

LineTimeline.displayName = 'LineTimeline';

export default LineTimeline;
