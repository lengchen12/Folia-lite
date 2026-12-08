import React from 'react';
import { useTranslation } from 'react-i18next';
import { groupWordRange, type LyricWordGroup } from '../../utils/lyrics/wordGroups';
import type { EditableDraftWord } from '../../utils/lyrics/lyricsDraftEdit';

// src/components/lyrics-workspace/WordGroupStrip.tsx
// 一行逐字块的呈现层：先按 `wordGroups` 把字分组成「词」，每个词一个外框；框内仍是原来那种
// 「字 + 时间戳」的小块。分组只影响外框与间距，不改任何时间数据——挪动仍然按字/按组写回草稿。
//
// 外框自己也能换行（`max-w-full flex-wrap`）：英文长词按字拆开后可能比卡片还宽，硬撑会把
// 整行推出卡片；允许框内折行，外框始终是「这个词」的边界。

type WordGroupStripProps = {
    lineIndex: number;
    words: EditableDraftWord[];
    groups: LyricWordGroup[];
    /** 当前选中的组号（`null` 表示没选组）。 */
    selectedGroup: number | null;
    /** 当前选中的字下标（`null` 表示没选字）。 */
    selectedWord: number | null;
    /** 正在唱的那个字（播放跟随：第三步、第四步都会传）。 */
    liveWord: number | null;
    /** 被推箱子推动的字（`线:字` 键）。 */
    pushedWords: ReadonlySet<string>;
    formatWordClock: (ms: number) => string;
    onPickWord: (wordIndex: number) => void;
};

const WordGroupStrip = ({
    lineIndex,
    words,
    groups,
    selectedGroup,
    selectedWord,
    liveWord,
    pushedWords,
    formatWordClock,
    onPickWord,
}: WordGroupStripProps) => {
    const { t } = useTranslation();
    return (
        <span
            className="flex min-h-[36px] w-full flex-wrap items-start justify-start gap-[6px] text-left"
            data-line-words={lineIndex}
            title={t('lyricsWorkspace.timelineWordCount', { words: words.length })}
        >
            {groups.map((group, groupIndex) => {
                const range = groupWordRange(groups, groupIndex);
                if (!range) return null;
                const groupPicked = selectedGroup === groupIndex;
                // 播放跟随：正在唱的字落在这个词组里时，整组外框也亮一下（字块本身仍高亮那个字）。
                const groupLive = !groupPicked && liveWord !== null
                    && liveWord >= range.from && liveWord <= range.to;
                return (
                    <span
                        key={`${groupIndex}-${group.startTime}`}
                        data-lyrics-word-group={`${lineIndex}:${groupIndex}`}
                        data-selected={groupPicked || undefined}
                        data-live={groupLive || undefined}
                        className={`flex max-w-full shrink-0 flex-wrap items-start gap-[2px] rounded-[6px] p-0.5 text-left transition-colors ${
                            groupPicked
                                ? 'bg-[var(--st-fill1)] shadow-[inset_0_0_0_1px_var(--st-t2)]'
                                : groupLive
                                    ? 'bg-[var(--st-fill1)] shadow-[inset_0_0_0_1px_var(--st-t3)]'
                                    : 'hover:bg-[var(--st-fill1)]'
                        }`}
                    >
                        {group.words.map((_groupWord, offset) => {
                            const wordIndex = range.from + offset;
                            const word = words.at(wordIndex);
                            if (!word) return null;
                            const live = liveWord === wordIndex;
                            const picked = selectedWord === wordIndex;
                            const pushed = pushedWords.has(`${lineIndex}:${wordIndex}`);
                            const chipClass = live
                                ? 'bg-[var(--st-t1)] text-[var(--st-fill1,#151515)]'
                                : picked || pushed
                                    ? 'bg-[var(--st-fill3)] text-[color:var(--st-t1)] shadow-[inset_0_0_0_1px_var(--st-t1)]'
                                    : 'bg-[var(--st-fill1)] text-[color:var(--st-t2)]';
                            // 横向按字数平分：一个字的块就一个字的宽度，两个字就两倍。
                            // 真实时间写在字下面，不再按时间比例拉伸——那样长音块会把邻居压扁。
                            const chars = Math.max(1, word.text.trim().length);
                            return (
                                <button
                                    key={`${wordIndex}-${word.startMs}`}
                                    type="button"
                                    data-word={wordIndex}
                                    data-word-start={word.startMs}
                                    data-live={live || undefined}
                                    data-selected={picked || undefined}
                                    data-pushed={pushed || undefined}
                                    aria-pressed={picked}
                                    title={`${word.text} · ${formatWordClock(word.startMs)}`}
                                    onClick={event => {
                                        event.stopPropagation();
                                        onPickWord(wordIndex);
                                    }}
                                    className={`flex shrink-0 flex-col items-start rounded-[4px] px-1.5 py-[2px] text-left ${chipClass}`}
                                    style={{ minWidth: `${chars * 15}px` }}
                                >
                                    <span className="whitespace-nowrap text-[13px] leading-[16px]">{word.text}</span>
                                    <span className="whitespace-nowrap text-[9.5px] leading-[11px] tabular-nums opacity-70">
                                        {formatWordClock(word.startMs)}
                                    </span>
                                </button>
                            );
                        })}
                    </span>
                );
            })}
        </span>
    );
};

export default WordGroupStrip;
