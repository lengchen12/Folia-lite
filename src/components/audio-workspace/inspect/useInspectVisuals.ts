import React from 'react';
import type { SongResult } from '../../../types';
import { getPlaybackAnalysisKey } from '../../../services/playbackRecovery/representationRegistry';
import {
    ensureInspectVisuals,
    readStoredInspectVisuals,
    type InspectVisualsStage,
} from '../../../services/analysis/inspectVisualsService';
import type { InspectVisuals } from '../../../services/analysis/inspectVisuals';

// src/components/audio-workspace/inspect/useInspectVisuals.ts
// The one analysis behind the waveform card and the vectorscope card: both cards read the same
// result from the same hook call, so clicking «开始分析» once fills both and never decodes twice.
//
// On a song change the cached row is read (no decode); a miss leaves the cards idle until the user
// asks. Anything that arrives for a song that is no longer playing is dropped.

export type InspectVisualsStatus = 'idle' | 'analysing' | 'ready' | 'failed';

export interface InspectVisualsState {
    status: InspectVisualsStatus;
    visuals: InspectVisuals | null;
    stage: InspectVisualsStage | null;
    reason: string | null;
    /** Starts the analysis for the current song; a no-op while one is already running. */
    analyse: () => void;
}

export const useInspectVisuals = (song: SongResult | null, active: boolean): InspectVisualsState => {
    const analysisKey = song ? getPlaybackAnalysisKey(song) : null;
    const [status, setStatus] = React.useState<InspectVisualsStatus>('idle');
    const [visuals, setVisuals] = React.useState<InspectVisuals | null>(null);
    const [stage, setStage] = React.useState<InspectVisualsStage | null>(null);
    const [reason, setReason] = React.useState<string | null>(null);
    const runningRef = React.useRef<string | null>(null);
    const songRef = React.useRef(song);
    songRef.current = song;
    const activeRef = React.useRef(active);
    activeRef.current = active;

    const loadedKeyRef = React.useRef<string | null>(null);
    React.useEffect(() => {
        let live = true;
        const keyChanged = loadedKeyRef.current !== analysisKey;
        loadedKeyRef.current = analysisKey;
        if (keyChanged) {
            setStatus('idle');
            setVisuals(null);
            setStage(null);
            setReason(null);
            runningRef.current = null;
        }
        if (!analysisKey || !active) return () => { live = false; };
        void readStoredInspectVisuals(analysisKey).then(stored => {
            if (!live || !stored) return;
            // A button press may have started the analysis before the cache read answered; its
            // result is the same or newer, so don't overwrite it with the stored row.
            if (runningRef.current === analysisKey) return;
            setVisuals(stored);
            setStatus('ready');
        });
        return () => { live = false; };
    }, [analysisKey, active]);

    const analyse = React.useCallback(() => {
        const currentSong = songRef.current;
        const key = currentSong ? getPlaybackAnalysisKey(currentSong) : null;
        if (!currentSong || !key || !activeRef.current) return;
        if (runningRef.current === key) return;
        runningRef.current = key;
        setStatus('analysing');
        setStage('reading');
        setReason(null);
        void ensureInspectVisuals(currentSong, {
            onProgress: progress => {
                if (runningRef.current === key) setStage(progress.stage);
            },
        }).then(result => {
            if (runningRef.current !== key) return;
            runningRef.current = null;
            if (result.status === 'ready') {
                setVisuals(result.visuals);
                setStatus('ready');
                setStage(null);
            } else {
                setStatus('failed');
                setStage(null);
                setReason(result.reason);
            }
        }).catch((error: unknown) => {
            if (runningRef.current !== key) return;
            runningRef.current = null;
            setStatus('failed');
            setStage(null);
            setReason(String(error));
        });
    }, []);

    return { status, visuals, stage, reason, analyse };
};

export default useInspectVisuals;
