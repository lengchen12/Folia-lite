import React, { useEffect, useRef, useState } from 'react';
import { Check, MicVocal, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../types';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import {
    asrLyricsAvailable,
    cancelAsrLyricsGeneration,
    generateAsrLyrics,
    asrLyricsFileName,
    type AsrLyricsFailure,
    type AsrLyricsProgress,
} from '../../services/lyrics/asrLyricsRun';
import { deleteLyricsDraft, getLyricsDraft, saveLyricsDraft } from '../../services/lyrics/lyricsDraft';
import { GroupLine } from './shell/GroupLine';
import { PanelButton } from './shell/PanelButton';
import { PanelRow } from './shell/PanelRow';

// src/components/panelTab/AsrLyricsDraftRow.tsx
// 「歌曲信息」页（封面页签）的听写入口：给还没有歌词的歌生成一份草稿。
// 只在没有歌词时出现——这条流水线永不覆盖，所以对已有歌词的歌直接不画这一行，而不是给一个点了
// 会失败（或更糟、悄悄替换）的按钮。
//
// 生成结果先落「草稿」（services/lyrics/lyricsDraft.ts，和 analysis 缓存同层，关掉面板也在）：
// 只有点「采用」才写进曲库记录。这样生成一次不理想的听写不会先把库里的东西换掉。

type AsrLyricsState =
    | { kind: 'idle' }
    | { kind: 'running'; progress: AsrLyricsProgress }
    | { kind: 'ready'; draft: { fia: string; lines: number; chars: number; refined: boolean } }
    | { kind: 'accepted' }
    | { kind: 'failed'; failure: AsrLyricsFailure | 'unexpected'; detail?: string };

type Props = {
    song: SongResult;
    /** Songs that already have lyrics never get this row: the pipeline refuses to overwrite. */
    hasLyrics: boolean;
    onUpdateLocalLyrics: (content: string, isTranslation: boolean, fileName?: string) => Promise<boolean>;
};

const songIdOf = (song: SongResult): string | null => (
    isLocalPlaybackSong(song) ? song.localRef.songId : null
);

const hintFor = (
    state: AsrLyricsState,
    modelsMissing: boolean,
    t: (key: string, options?: Record<string, unknown>) => string,
): string => {
    if (state.kind === 'running') {
        const progress = state.progress;
        if (progress.phase === 'separating') {
            return t('panel.asrLyrics.separating', { done: progress.done ?? 0, count: progress.count ?? 0 });
        }
        return t(`panel.asrLyrics.${progress.phase}`);
    }
    if (state.kind === 'ready') {
        return state.draft.refined
            ? t('panel.asrLyrics.draftReadyRefined', { lines: state.draft.lines })
            : t('panel.asrLyrics.draftReady', { lines: state.draft.lines, chars: state.draft.chars });
    }
    if (state.kind === 'accepted') return t('panel.asrLyrics.accepted');
    if (state.kind === 'failed') {
        const reason = t(`panel.asrLyrics.failure.${state.failure}`);
        return state.detail ? `${reason} (${state.detail})` : reason;
    }
    if (modelsMissing) return t('panel.asrLyrics.modelsMissing');
    return t('panel.asrLyrics.hint');
};

export const AsrLyricsDraftRow: React.FC<Props> = ({ song, hasLyrics, onUpdateLocalLyrics }) => {
    const { t } = useTranslation();
    const [modelsPresent, setModelsPresent] = useState<boolean | null>(null);
    const [state, setState] = useState<AsrLyricsState>({ kind: 'idle' });
    const aliveRef = useRef(true);
    const savingRef = useRef(false);
    const acceptTokenRef = useRef(0);
    const [saving, setSaving] = useState(false);
    const songId = songIdOf(song);

    useEffect(() => {
        aliveRef.current = true;
        void asrLyricsAvailable().then(present => {
            if (aliveRef.current) setModelsPresent(present);
        });
        return () => {
            aliveRef.current = false;
        };
    }, []);

    // A draft from a previous visit (the panel was closed mid-way) comes back as-ready.
    useEffect(() => {
        if (!songId) return;
        let cancelled = false;
        void getLyricsDraft(songId).then(draft => {
            if (cancelled || !draft || draft.kind !== 'asr') return;
            setState({
                kind: 'ready',
                draft: { fia: draft.fia, lines: draft.lines, chars: draft.chars, refined: draft.refined },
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
    const modelsMissing = modelsPresent === false;

    const run = async () => {
        if (running) return;
        setState({ kind: 'running', progress: { phase: 'separating' } });
        try {
            const result = await generateAsrLyrics(song, {
                onProgress: progress => {
                    if (aliveRef.current) setState({ kind: 'running', progress });
                },
            });
            if (!result.ok) {
                setState({ kind: 'failed', failure: result.failure, detail: result.detail });
                return;
            }
            const draft = { fia: result.fia, lines: result.lines, chars: result.chars, refined: result.refined };
            if (songId) await saveLyricsDraft({ songId, kind: 'asr', ...draft });
            if (aliveRef.current) setState({ kind: 'ready', draft });
        } catch (error) {
            console.error('[AsrLyrics] draft failed', error);
            setState({ kind: 'failed', failure: 'unexpected' });
        }
    };

    const accept = async () => {
        if (state.kind !== 'ready' || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        const token = ++acceptTokenRef.current;
        try {
            const saved = await onUpdateLocalLyrics(state.draft.fia, false, asrLyricsFileName(song));
            if (!saved || token !== acceptTokenRef.current || !aliveRef.current) return;
            if (songId) void deleteLyricsDraft(songId);
            setState({ kind: 'accepted' });
        } catch (error) {
            console.error('[AsrLyrics] save failed', error);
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

    if (hasLyrics) return null;

    return (
        <>
            <GroupLine />
            <PanelRow label={t('panel.asrLyrics.title')} hint={hintFor(state, modelsMissing, t)}>
                {running ? (
                    <PanelButton icon={X} onClick={() => cancelAsrLyricsGeneration()}>
                        {t('panel.asrLyrics.cancel')}
                    </PanelButton>
                ) : ready ? (
                    <>
                        <PanelButton icon={Check} disabled={saving} onClick={() => void accept()}>
                            {t('panel.asrLyrics.accept')}
                        </PanelButton>
                        <PanelButton icon={Trash2} disabled={saving} onClick={discard}>
                            {t('panel.asrLyrics.discard')}
                        </PanelButton>
                    </>
                ) : (
                    <PanelButton
                        icon={MicVocal}
                        disabled={modelsPresent === null || modelsMissing}
                        onClick={() => void run()}
                    >
                        {state.kind === 'accepted' ? t('panel.asrLyrics.regenerate') : t('panel.asrLyrics.generate')}
                    </PanelButton>
                )}
            </PanelRow>
        </>
    );
};

export default AsrLyricsDraftRow;
