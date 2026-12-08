import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { Theme } from '../../../types';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLyricSegmentationStore } from '../../../stores/useLyricSegmentationStore';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { isLyricSegmentationAiAvailable } from '../../../services/aiText';
import { resetLyricSegmentation, saveLyricSegmentation } from '../../app/playback/lyricSegmentationActions';
import LyricsTabView from './LyricsTabView';

// src/components/panelTab/lyrics/LyricsTab.tsx
// The word-segmentation editor, as a panel tab.
//
// It used to be a command-palette surface: the palette's own input box doubled as the import box and
// as a command line for `--ai` / `--copy-prompt` / `--copy-seg`. That made a text field do three
// jobs and swallowed the newlines a pasted segmentation needs, so the editor moved here — the
// buttons are the same, the paste is handled by the editor itself (see LyricsTabView).
//
// Save/reset still belong to the app shell (they need a fresh lyric preview and the setter that
// lays the lyrics out again), so they arrive through the small registry in
// components/app/playback/lyricSegmentationActions.

type LyricsTabProps = {
    isDaylight: boolean;
    theme: Theme;
};

const LyricsTab = ({ isDaylight, theme }: LyricsTabProps) => {
    const { t } = useTranslation();
    // The editor was written against a two-argument translate helper; keep its signature.
    const translate = useCallback(
        (key: string, fallback?: string) => (fallback === undefined ? t(key) : t(key, { defaultValue: fallback })),
        [t],
    );
    const lyrics = usePlaybackStore(state => state.lyrics);
    const record = useLyricSegmentationStore(state => state.record);
    return (
        <LyricsTabView
            isDaylight={isDaylight}
            theme={theme}
            t={translate}
            lyrics={lyrics}
            setStatusMsg={setStatusMessage}
            record={record}
            isAiAvailable={isLyricSegmentationAiAvailable()}
            onSave={saveLyricSegmentation}
            onReset={resetLyricSegmentation}
        />
    );
};

export default LyricsTab;
