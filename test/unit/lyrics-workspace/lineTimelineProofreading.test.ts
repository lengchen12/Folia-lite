// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LineTimeline from '@/components/lyrics-workspace/LineTimeline';
import { readDraftLines } from '@/utils/lyrics/lyricsDraftEdit';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '@/utils/lyrics/foliaLyricDocument';
import type { LyricData } from '@/types';

// test/unit/lyrics-workspace/lineTimelineProofreading.test.ts
// 校对流：点词循环（只循环这一个词、不抢播放头）、J/K 在词之间跳、输入框里不拦键、
// 改时间/换词自动退出循环。播放头本身用 onSeek 记录，不碰真实音频。

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 没有实现滚动，J/K 会把选中的行滚到中间。
Element.prototype.scrollIntoView = vi.fn();

const draftOf = (lines: LyricData['lines']): string => serializeFoliaLyricDocument(
    buildFoliaLyricDocument({ lines }, { source: 'asr', song: { title: 'Song', artist: 'Someone' } }),
);

// 一行四个字：甲(1.0) 乙(1.22) 世(2.0) 界(2.6)。甲/乙是一个词（20ms），世、界各是一个词。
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
let seeks: number[];
let plays: number;

const mount = async (mode: 'edit' | 'test' = 'edit', playing = false) => {
    act(() => {
        root.render(createElement(LineTimeline, {
            fia,
            lines,
            durationMs: 10_000,
            mode,
            playing,
            onSeek: (ms: number) => { seeks.push(ms); },
            onPlay: () => { plays += 1; },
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

const press = (key: string, target: EventTarget = window) => {
    act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
};

const word = (index: number): HTMLElement | null => container.querySelector(`[data-word="${index}"]`);
const loopState = (): string | null => container
    .querySelector('[data-lyrics-line-timeline]')
    ?.getAttribute('data-lyrics-word-loop') ?? null;
const loopToggle = (): HTMLElement | null => container.querySelector('[data-lyrics-word-loop-toggle]');

beforeEach(() => {
    saved = null;
    selectRow = null;
    selectWord = null;
    seeks = [];
    plays = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('LineTimeline proofreading loop', () => {
    it('starts a loop on Enter, seeks to the padded window head and plays when paused', async () => {
        await mount();
        expect(loopState()).toBe('off');
        click(word(0));
        expect(loopToggle()).not.toBeNull();

        press('Enter');
        expect(loopState()).toBe('on');
        // 点词先跳到这个词（1000），再按 Enter 到窗口头 1.0 - 0.3 = 0.7s。
        expect(seeks).toEqual([1000, 700]);
        expect(plays).toBe(1);
        expect(loopToggle()?.getAttribute('aria-pressed')).toBe('true');

        // 再按一次 Enter 停。
        press('Enter');
        expect(loopState()).toBe('off');
        expect(seeks).toEqual([1000, 700]);
    });

    it('leaves the loop when another word is picked', async () => {
        await mount();
        click(word(0));
        press('Enter');
        expect(loopState()).toBe('on');

        click(word(1));
        expect(loopState()).toBe('off');
        expect(selectWord).toEqual({ line: 0, word: 1 });
    });

    it('leaves the loop on Escape', async () => {
        await mount();
        click(word(0));
        press('Enter');
        expect(loopState()).toBe('on');
        press('Escape');
        expect(loopState()).toBe('off');
    });

    it('leaves the loop as soon as the selected word start is edited', async () => {
        await mount();
        click(word(0));
        press('Enter');
        expect(loopState()).toBe('on');

        // ←→ 挪字会把新的起点写回草稿，循环必须让位。
        press('ArrowRight');
        expect(saved).not.toBeNull();
        expect(loopState()).toBe('off');
        expect(readDraftLines(saved as string)[0].words?.[0].startMs).toBe(1050);
    });
});

describe('LineTimeline word navigation', () => {
    it('jumps between words with J/K and seeks to their start', async () => {
        await mount();

        press('j');
        expect(selectWord).toEqual({ line: 0, word: 0 });
        expect(selectRow).toBe(0);
        expect(seeks).toEqual([1000]);

        press('j');
        expect(selectWord).toEqual({ line: 0, word: 2 });
        expect(seeks).toEqual([1000, 2000]);

        press('K');
        expect(selectWord).toEqual({ line: 0, word: 0 });
        expect(seeks).toEqual([1000, 2000, 1000]);
    });

    it('does not intercept J/K while the focus is in a text field', async () => {
        await mount();
        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();

        press('j', input);
        press('K', input);
        press('Enter', input);

        expect(selectWord).toBeNull();
        expect(seeks).toEqual([]);
        expect(loopState()).toBe('off');
    });
});
