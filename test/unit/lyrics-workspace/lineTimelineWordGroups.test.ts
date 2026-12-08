// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LineTimeline from '@/components/lyrics-workspace/LineTimeline';
import { readDraftLines } from '@/utils/lyrics/lyricsDraftEdit';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '@/utils/lyrics/foliaLyricDocument';
import type { LyricData } from '@/types';

// test/unit/lyrics-workspace/lineTimelineWordGroups.test.ts
// 逐词块：相邻字先归成「词」再画外框；点组内任意字选中整组，Ctrl+↑↓ 只挪这一组，
// 组外的邻居按同一套「推箱子」规则让开。行级 ↑↓ 语义不能被 Ctrl 分支改掉。

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const draftOf = (lines: LyricData['lines']): string => serializeFoliaLyricDocument(
    buildFoliaLyricDocument({ lines }, { source: 'asr', song: { title: 'Song', artist: 'Someone' } }),
);

// 一行四个字：甲乙之间隔 20 ms（同一个词），乙→世隔 500 ms（另一个词），世→界隔 100 ms（又是另一个词）。
const fia = draftOf([{
    fullText: '甲乙世界',
    startTime: 1,
    endTime: 3,
    words: [
        { text: '甲', startTime: 1, endTime: 1.2 },
        { text: '乙', startTime: 1.22, endTime: 1.5 },
        { text: '世', startTime: 2, endTime: 2.5 },
        { text: '界', startTime: 2.6, endTime: 3 },
    ],
}]);

const lines = readDraftLines(fia);

let container: HTMLDivElement;
let root: Root;
let saved: string | null;
let selectRow: number | null;
let selectWord: { line: number; word: number } | null;

const mount = async (mode: 'edit' | 'test' = 'edit') => {
    act(() => {
        root.render(createElement(LineTimeline, {
            fia,
            lines,
            durationMs: 10_000,
            mode,
            onSelect: (index: number | null) => { selectRow = index; },
            onWordSelect: (word: { line: number; word: number } | null) => { selectWord = word; },
            onSave: (next: string) => { saved = next; },
        }));
    });
};

const click = (element: Element | null) => {
    expect(element).not.toBeNull();
    act(() => {
        element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
};

const press = (key: string, ctrlKey = false) => {
    act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true }));
    });
};

const word = (index: number): HTMLElement | null => container.querySelector(`[data-word="${index}"]`);
const group = (lineIndex: number, groupIndex: number): HTMLElement | null => (
    container.querySelector(`[data-lyrics-word-group="${lineIndex}:${groupIndex}"]`)
);

beforeEach(() => {
    saved = null;
    selectRow = null;
    selectWord = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('LineTimeline word groups', () => {
    it('draws one frame per structural word and keeps every char inside it', async () => {
        await mount();
        const first = group(0, 0);
        const second = group(0, 1);
        expect(first).not.toBeNull();
        expect(second).not.toBeNull();
        expect(first?.querySelectorAll('[data-word]')).toHaveLength(2);
        expect(second?.querySelectorAll('[data-word]')).toHaveLength(1);
        expect(group(0, 2)?.querySelectorAll('[data-word]')).toHaveLength(1);
        // 相邻的外框至少隔 6px，组内的字只隔 2px——组间距要肉眼能分出来。
        expect(first?.className).toContain('gap-[2px]');
        expect(first?.parentElement?.className).toContain('gap-[6px]');
    });

    it('selects the whole word when any of its chars is clicked, and clears it on blank space', async () => {
        await mount();
        click(word(1));
        expect(selectWord).toEqual({ line: 0, word: 1 });
        expect(group(0, 0)?.hasAttribute('data-selected')).toBe(true);
        expect(group(0, 1)?.hasAttribute('data-selected')).toBe(false);

        const content = container.querySelector('[data-lyrics-line-timeline] > div > div');
        click(content);
        expect(group(0, 0)?.hasAttribute('data-selected')).toBe(false);
    });

    it('moves the whole group with Ctrl+ArrowDown and leaves the other words alone', async () => {
        await mount();
        click(word(0));
        press('ArrowDown', true);
        expect(saved).not.toBeNull();
        const after = readDraftLines(saved as string)[0].words ?? [];
        expect(after.map(entry => entry.startMs)).toEqual([1050, 1270, 2000, 2600]);
        // 组内相对间隔不变；组外邻居没被碰到就不动。
        expect(after[1].startMs - after[0].startMs).toBe(220);
        expect(after[3].startMs).toBe(2600);
    });

    it('keeps the line-level ArrowDown working when Ctrl is not held', async () => {
        await mount('test');
        click(container.querySelector('[data-lyrics-line-block="0"]'));
        expect(selectRow).toBe(0);
        press('ArrowDown');
        expect(saved).not.toBeNull();
        const after = readDraftLines(saved as string)[0];
        expect(after.startMs).toBe(1050);
        expect(after.words?.[0].startMs).toBe(1050);
    });
});
