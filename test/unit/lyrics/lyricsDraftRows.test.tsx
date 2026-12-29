// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';
import type { SongResult } from '@/types';

vi.mock('@/services/lyrics/lyricsDraft', () => ({
    getLyricsDraft: vi.fn(),
    deleteLyricsDraft: vi.fn(async () => {}),
    saveLyricsDraft: vi.fn(async () => {}),
}));
vi.mock('@/services/lyrics/asrLyricsRun', () => ({
    asrLyricsAvailable: vi.fn(async () => true),
    cancelAsrLyricsGeneration: vi.fn(),
    generateAsrLyrics: vi.fn(),
    asrLyricsFileName: () => 'song.fia',
}));
vi.mock('@/services/lyrics/wordTimingRun', () => ({
    cancelWordTimingGeneration: vi.fn(),
    generateWordTimingLyrics: vi.fn(),
    wordTimingFileName: () => 'song.fia',
}));
vi.mock('@/services/analysis/lyricsAlign', () => ({
    lyricsAlignModels: vi.fn(async () => ({ align_en: true, align_zh: true })),
}));

import { getLyricsDraft, deleteLyricsDraft } from '@/services/lyrics/lyricsDraft';
import { AsrLyricsDraftRow } from '@/components/panelTab/AsrLyricsDraftRow';
import { WordTimingGenerateRow } from '@/components/panelTab/WordTimingGenerateRow';

// Lyrics draft accept must stay single-flight and must not mark a discarded draft accepted.
const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(next => { resolve = next; });
    return { promise, resolve };
};

const song = { isLocal: true, localRef: { songId: 'song-1' } } as unknown as SongResult;
const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
});
const findButton = (root: HTMLElement, label: string) => (
    [...root.querySelectorAll('button')].find(button => button.textContent?.includes(label))
);

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
});

describe('lyrics draft accept', () => {
    it('keeps ASR accept single-flight and disables both actions while saving', async () => {
        vi.mocked(getLyricsDraft).mockResolvedValue({
            kind: 'asr', fia: 'fia', lines: 1, chars: 1, refined: true,
        } as never);
        const save = deferred<boolean>();
        const onUpdate = vi.fn(() => save.promise);
        await act(async () => {
            root.render(<AsrLyricsDraftRow song={song} hasLyrics={false} onUpdateLocalLyrics={onUpdate} />);
        });
        await flush();
        const accept = findButton(container, i18n.t('panel.asrLyrics.accept'));
        const discard = findButton(container, i18n.t('panel.asrLyrics.discard'));
        expect(accept).toBeDefined();
        await act(async () => {
            accept?.click();
            accept?.click();
        });
        expect(onUpdate).toHaveBeenCalledTimes(1);
        expect(accept?.disabled).toBe(true);
        expect(discard?.disabled).toBe(true);
        await act(async () => {
            save.resolve(true);
            await flush();
        });
        expect(vi.mocked(deleteLyricsDraft)).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain(i18n.t('panel.asrLyrics.accepted'));
    });

    it('disables discard while saving a word-timing draft', async () => {
        vi.mocked(getLyricsDraft).mockResolvedValue({
            kind: 'wordTiming', fia: 'fia', lines: 1, chars: 1, refined: true,
        } as never);
        const save = deferred<boolean>();
        const onUpdate = vi.fn(() => save.promise);
        await act(async () => {
            root.render(<WordTimingGenerateRow song={song} onUpdateLocalLyrics={onUpdate} />);
        });
        await flush();
        const accept = findButton(container, i18n.t('panel.wordTiming.accept'));
        const discard = findButton(container, i18n.t('panel.wordTiming.discard'));
        await act(async () => {
            accept?.click();
        });
        expect(discard?.disabled).toBe(true);
        await act(async () => {
            discard?.click();
        });
        expect(vi.mocked(deleteLyricsDraft)).not.toHaveBeenCalled();
        await act(async () => {
            save.resolve(true);
            await flush();
        });
        expect(vi.mocked(deleteLyricsDraft)).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain(i18n.t('panel.wordTiming.accepted'));
    });
});
