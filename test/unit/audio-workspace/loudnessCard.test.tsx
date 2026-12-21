// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';

// test/unit/audio-workspace/loudnessCard.test.tsx
// C4: loudness card reads the stored TrackProfile, falls back to 「开始分析」 (on-demand analysis),
// listens to early program measurements, and reports failures without crashing.

const api = vi.hoisted(() => ({
    readStoredTrackProfile: vi.fn(),
    ensureTrackProfileOnDemand: vi.fn(),
    onProgramMeasured: vi.fn(),
}));

vi.mock('@/services/automix/profileService', () => ({
    readStoredTrackProfile: api.readStoredTrackProfile,
    ensureTrackProfileOnDemand: api.ensureTrackProfileOnDemand,
    onProgramMeasured: api.onProgramMeasured,
}));
vi.mock('@/services/playbackRecovery/representationRegistry', () => ({
    getPlaybackAnalysisKey: () => 'ak1',
}));

import { LoudnessCard } from '@/components/audio-workspace/inspect/LoudnessCard';

const song = { id: 's1', name: 'S', artists: [], album: { id: 'a', name: 'A' }, durationMs: 60000 } as never;
const flush = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

describe('LoudnessCard', () => {
    let root: Root;
    let place: HTMLElement;
    let emit: ((measurement: { key: string; loudness: number; peak: number }) => void) | null;

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
        emit = null;
        api.readStoredTrackProfile.mockReset();
        api.ensureTrackProfileOnDemand.mockReset();
        api.onProgramMeasured.mockReset();
        api.readStoredTrackProfile.mockResolvedValue(null);
        api.onProgramMeasured.mockImplementation((listener: typeof emit) => {
            emit = listener;
            return () => { emit = null; };
        });
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        vi.clearAllMocks();
    });

    it('shows the empty message and no analyse button without a song', async () => {
        act(() => root.render(React.createElement(LoudnessCard, { song: null, active: true })));
        await flush();
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectLoudnessEmpty'));
        expect(place.querySelector('[data-loudness-analyse]')).toBeNull();
        expect(api.readStoredTrackProfile).not.toHaveBeenCalled();
    });

    it('shows stored integrated loudness and sample peak without a button', async () => {
        api.readStoredTrackProfile.mockResolvedValue({ programLoudness: -14.2, peak: 0.5, loudness: -18, partial: false });
        act(() => root.render(React.createElement(LoudnessCard, { song, active: true })));
        await flush();
        expect(place.querySelector('[data-loudness-value="integrated"]')?.textContent).toContain('−14.2 LUFS');
        expect(place.querySelector('[data-loudness-value="peak"]')?.textContent).toContain('−6.0 dBFS');
        expect(place.querySelector('[data-loudness-analyse]')).toBeNull();
    });

    it('runs the on-demand analysis from the analyse button and then shows numbers', async () => {
        let stored: unknown = null;
        api.readStoredTrackProfile.mockImplementation(async () => stored);
        api.ensureTrackProfileOnDemand.mockImplementation(async () => {
            stored = { programLoudness: -9.5, peak: 1, loudness: -12.3, partial: false };
        });
        act(() => root.render(React.createElement(LoudnessCard, { song, active: true })));
        await flush();
        expect(place.querySelector('[data-loudness-status="idle"]')?.textContent).toContain(i18n.t('audioWorkspace.inspectLoudnessHint'));
        const button = place.querySelector('[data-loudness-analyse]') as HTMLButtonElement;
        expect(button.textContent).toBe(i18n.t('audioWorkspace.inspectLoudnessAnalyse'));
        act(() => button.click());
        await flush();
        expect(api.ensureTrackProfileOnDemand).toHaveBeenCalledWith(song);
        expect(place.querySelector('[data-loudness-value="integrated"]')?.textContent).toContain('−9.5 LUFS');
        expect(place.querySelector('[data-loudness-value="peak"]')?.textContent).toContain('0.0 dBFS');
    });

    it('shows the unavailable message when the analysis throws or stores nothing', async () => {
        api.ensureTrackProfileOnDemand.mockRejectedValueOnce(new Error('no file'));
        act(() => root.render(React.createElement(LoudnessCard, { song, active: true })));
        await flush();
        act(() => (place.querySelector('[data-loudness-analyse]') as HTMLButtonElement).click());
        await flush();
        expect(place.querySelector('[data-loudness-status="failed"]')?.textContent).toContain(
            i18n.t('audioWorkspace.inspectLoudnessUnavailable'),
        );
        // A second press succeeds; stored result still missing → still unavailable.
        api.ensureTrackProfileOnDemand.mockResolvedValueOnce(undefined);
        act(() => (place.querySelector('[data-loudness-analyse]') as HTMLButtonElement).click());
        await flush();
        expect(place.querySelector('[data-loudness-status="failed"]')).not.toBeNull();
    });

    it('shows early program measurements for the current song and ignores other keys', async () => {
        act(() => root.render(React.createElement(LoudnessCard, { song, active: true })));
        await flush();
        act(() => emit?.({ key: 'other', loudness: -3, peak: 1 }));
        expect(place.querySelector('[data-loudness-analyse]')).not.toBeNull();
        act(() => emit?.({ key: 'ak1', loudness: -11.1, peak: 0.25 }));
        expect(place.querySelector('[data-loudness-value="integrated"]')?.textContent).toContain('−11.1 LUFS');
        expect(place.querySelector('[data-loudness-analyse]')).toBeNull();
    });
});
