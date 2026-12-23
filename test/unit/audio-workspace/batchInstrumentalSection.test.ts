// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/localPlaylistService', () => ({
    getLocalPlaylists: vi.fn().mockResolvedValue([{ id: 'p1', name: 'Night drive', songIds: ['s1', 's2'] }]),
}));
vi.mock('@/services/analysis/modelAvailability', () => ({
    subscribeModelAvailability: () => () => undefined,
}));

const startStemBatch = vi.fn();
const previewStemBatch = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const batchState = {
    running: false,
    cancelling: false,
    playlistId: null,
    playlistName: '',
    total: 0,
    completed: 0,
    rows: [],
    error: null,
};
vi.mock('@/services/stemMixer/stemBatch', () => ({
    cancelStemBatch: vi.fn(),
    canSeparateStemsForBatch: () => true,
    getStemBatchState: () => batchState,
    previewStemBatch,
    resetStemBatch: vi.fn(),
    startStemBatch: (...args: unknown[]) => startStemBatch(...args),
    stemBatchAvailable: () => true,
    subscribeStemBatch: () => () => undefined,
}));

import i18n from '@/i18n/config';
import BatchInstrumentalSection from '@/components/audio-workspace/sections/BatchInstrumentalSection';

// test/unit/audio-workspace/batchInstrumentalSection.test.ts
// 批量伴奏分区：歌单读出来后能选中并开始，空列表给出去曲库建歌单的提示。

describe('BatchInstrumentalSection', () => {
    let root: Root;
    let place: HTMLElement;

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        previewStemBatch.mockClear();
        startStemBatch.mockClear();
        await i18n.changeLanguage('zh-CN');
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
    });

    it('loads playlists and starts a batch for the selected one', async () => {
        const { getLocalPlaylists } = await import('@/services/localPlaylistService');
        vi.mocked(getLocalPlaylists).mockResolvedValue([{ id: 'p1', name: 'Night drive', songIds: ['s1', 's2'] }] as never);
        await act(async () => {
            root.render(React.createElement(BatchInstrumentalSection));
            await Promise.resolve();
        });

        expect(place.textContent).toContain(i18n.t('audioWorkspace.batchTitle'));
        expect(place.textContent).toContain('Night drive');
        expect(place.textContent).toContain(i18n.t('audioWorkspace.batchVocalVolume'));
        expect(previewStemBatch).toHaveBeenCalledWith('p1', 0);
        const start = Array.from(place.querySelectorAll('button')).find(button => button.textContent?.includes(i18n.t('audioWorkspace.batchStart')));
        expect(start).toBeDefined();
        expect(start?.disabled).toBe(false);
        act(() => { start?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(startStemBatch).toHaveBeenCalledWith('p1', 0);
    });

    it('explains an empty library instead of offering a start button', async () => {
        const { getLocalPlaylists } = await import('@/services/localPlaylistService');
        vi.mocked(getLocalPlaylists).mockResolvedValueOnce([]);
        await act(async () => {
            root.render(React.createElement(BatchInstrumentalSection));
            await Promise.resolve();
        });

        expect(place.textContent).toContain(i18n.t('audioWorkspace.batchNoPlaylists'));
        const start = Array.from(place.querySelectorAll('button')).find(button => button.textContent?.includes(i18n.t('audioWorkspace.batchStart')));
        expect(start?.disabled).toBe(true);
    });
});
