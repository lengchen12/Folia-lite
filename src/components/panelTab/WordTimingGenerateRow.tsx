import React, { useEffect, useRef, useState } from 'react';
import { Check, Trash2, Wand2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../types';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { lyricsAlignModels, type LyricsAlignModels } from '../../services/analysis/lyricsAlign';
import {
    cancelWordTimingGeneration,
    generateWordTimingLyrics,
    wordTimingFileName,
    type WordTimingFailure,
    type WordTimingProgress,
} from '../../services/lyrics/wordTimingRun';
import { deleteLyricsDraft, getLyricsDraft, saveLyricsDraft } from '../../services/lyrics/lyricsDraft';
import { GroupLine } from './shell/GroupLine';
import { PanelButton } from './shell/PanelButton';
import { PanelRow } from './shell/PanelRow';

// src/components/panelTab/WordTimingGenerateRow.tsx
// 「歌曲信息」页（封面页签）的逐字歌词入口：一次只跑一首，进度和失败原因都写在这一行里。
// 生成结果和听写一样先落草稿（services/lyrics/lyricsDraft.ts），点「采用」才写进曲库记录。

type WordTimingState =
    | { kind: 'idle' }
    | { kind: 'running'; progress: WordTimingProgress }
    | { kind: 'ready'; draft: { fia: string; alignedLines: number; totalLines: number } }
    | { kind: 'accepted' }
    | { kind: 'failed'; failure: WordTimingFailure | 'unexpected'; detail?: string };

type Props = {
    song: SongResult;
    onUpdateLocalLyrics: (content: string, isTranslation: boolean, fileName?: string) => Promise<boolean>;
};

const songIdOf = (song: SongResult): string | null => (
    isLocalPlaybackSong(song) ? song.localRef.songId : null
);

const hintFor = (
    state: WordTimingState,
    modelsMissing: boolean,
    t: (key: string, options?: Record<string, unknown>) => string,
): string => {
    if (state.kind === 'running') {
        const progress = state.progress;
        if (progress.phase === 'separating') {
            return t('panel.wordTiming.separating', { done: progress.done ?? 0, count: progress.count ?? 0 });
        }
        return t(progress.phase === 'aligning' ? 'panel.wordTiming.aligning' : 'panel.wordTiming.writing');
    }
    if (state.kind === 'ready') {
        return t('panel.wordTiming.draftReady', {
            aligned: state.draft.alignedLines,
            total: state.draft.totalLines,
        });
    }
    if (state.kind === 'accepted') return t('panel.wordTiming.accepted');
    if (state.kind === 'failed') {
        const reason = t(`panel.wordTiming.failure.${state.failure}`);
        return state.detail ? `${reason} (${state.detail})` : reason;
    }
    if (modelsMissing) return t('panel.wordTiming.modelsMissing');
    return t('panel.wordTiming.hint');
};

export const WordTimingGenerateRow: React.FC<Props> = ({ song, onUpdateLocalLyrics }) => {
    const { t } = useTranslation();
    const [models, setModels] = useState<LyricsAlignModels | null>(null);
    const [state, setState] = useState<WordTimingState>({ kind: 'idle' });
    const aliveRef = useRef(true);
    const savingRef = useRef(false);
    const acceptTokenRef = useRef(0);
    const [saving, setSaving] = useState(false);
    const songId = songIdOf(song);

    useEffect(() => {
        aliveRef.current = true;
        void lyricsAlignModels().then(next => {
            if (aliveRef.current) setModels(next);
        });
        return () => {
            aliveRef.current = false;
        };
    }, []);

    useEffect(() => {
        if (!songId) return;
        let cancelled = false;
        void getLyricsDraft(songId).then(draft => {
            if (cancelled || !draft || draft.kind !== 'wordTiming') return;
            setState({
                kind: 'ready',
                draft: { fia: draft.fia, alignedLines: draft.lines, totalLines: draft.lines },
            });
        });
        return () => {
            cancelled = true;
        };
    }, [songId]);

    useEffect(() => {
        acceptTokenRef.current += 1;
        savingRef.current = false;
        setSaving(false);
    }, [songId]);

    const running = state.kind === 'running';
    const ready = state.kind === 'ready';
    const modelsMissing = models !== null && !models.align_en && !models.align_zh;

    const run = async () => {
        if (running) return;
        setState({ kind: 'running', progress: { phase: 'separating' } });
        try {
            const result = await generateWordTimingLyrics(song, {
                onProgress: progress => {
                    if (aliveRef.current) setState({ kind: 'running', progress });
                },
            });
            if (!result.ok) {
                setState({ kind: 'failed', failure: result.failure, detail: result.detail });
                return;
            }
            const draft = {
                fia: result.fia,
                alignedLines: result.alignedLines,
                totalLines: result.totalLines,
            };
            if (songId) {
                await saveLyricsDraft({
                    songId,
                    kind: 'wordTiming',
                    fia: draft.fia,
                    lines: draft.alignedLines,
                    chars: draft.fia.length,
                    refined: true,
                });
            }
            if (aliveRef.current) setState({ kind: 'ready', draft });
        } catch (error) {
            console.error('[WordTiming] generation failed', error);
            setState({ kind: 'failed', failure: 'unexpected' });
        }
    };

    const accept = async () => {
        if (state.kind !== 'ready' || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        const token = ++acceptTokenRef.current;
        try {
            const saved = await onUpdateLocalLyrics(state.draft.fia, false, wordTimingFileName(song));
            if (!saved || token !== acceptTokenRef.current || !aliveRef.current) return;
            if (songId) void deleteLyricsDraft(songId);
            setState({ kind: 'accepted' });
        } catch (error) {
            console.error('[WordTiming] save failed', error);
        } finally {
            if (token === acceptTokenRef.current) {
                savingRef.current = false;
                if (aliveRef.current) setSaving(false);
            }
        }
    };

    const discard = () => {
        acceptTokenRef.current += 1;
        savingRef.current = false;
        setSaving(false);
        if (songId) void deleteLyricsDraft(songId);
        setState({ kind: 'idle' });
    };

    return (
        <>
            <GroupLine />
            <PanelRow label={t('panel.wordTiming.title')} hint={hintFor(state, modelsMissing, t)}>
                {running ? (
                    <PanelButton icon={X} onClick={() => cancelWordTimingGeneration()}>
                        {t('panel.wordTiming.cancel')}
                    </PanelButton>
                ) : ready ? (
                    <>
                        <PanelButton icon={Check} disabled={saving} onClick={() => void accept()}>
                            {t('panel.wordTiming.accept')}
                        </PanelButton>
                        <PanelButton icon={Trash2} disabled={saving} onClick={discard}>
                            {t('panel.wordTiming.discard')}
                        </PanelButton>
                    </>
                ) : (
                    <PanelButton
                        icon={Wand2}
                        disabled={models === null || modelsMissing}
                        onClick={() => void run()}
                    >
                        {state.kind === 'accepted' ? t('panel.wordTiming.regenerate') : t('panel.wordTiming.generate')}
                    </PanelButton>
                )}
            </PanelRow>
        </>
    );
};

export default WordTimingGenerateRow;
