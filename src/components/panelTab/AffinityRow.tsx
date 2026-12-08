import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongAffinity } from '../../types/taste';
import { manualVotesLeft } from '../../services/taste/affinityModel';
import {
    applyLongPressDislike,
    getAffinity,
    peekLastManualVote,
    recordManualEvidence,
    undoLastManualVote,
} from '../../services/taste/affinityStore';
import { dayOf } from '../../services/history/historyDay';
import './tasteVote.css';

// src/components/panelTab/AffinityRow.tsx
// 「喜爱度」：手动投一票，或者按住「不喜欢」给一记重罚。
// 这一行只做表态，不解释算法 —— 说清「今天还能投几票」「刚才那票能撤」就够了。

const LONG_PRESS_MS = 700;

type Notice = 'liked' | 'disliked' | 'long-press' | 'quota' | 'disabled' | 'failed' | 'undone' | null;

type AffinityRowProps = {
    songId: string;
};

const AffinityRow: React.FC<AffinityRowProps> = ({ songId }) => {
    const { t } = useTranslation();
    const [row, setRow] = useState<SongAffinity | null>(null);
    const [notice, setNotice] = useState<Notice>(null);
    const [canUndo, setCanUndo] = useState(false);
    const [busy, setBusy] = useState(false);
    const holdTimer = useRef<number | null>(null);
    const longPressed = useRef(false);
    const mounted = useRef(true);

    const today = dayOf(Date.now());

    const refresh = useCallback(async (id: string) => {
        const loaded = await getAffinity(id);
        if (!mounted.current) return;
        setRow(loaded);
        setCanUndo(peekLastManualVote()?.songId === id);
    }, []);

    useEffect(() => {
        mounted.current = true;
        void refresh(songId);
        return () => {
            mounted.current = false;
        };
    }, [refresh, songId]);

    const run = useCallback(
        async (work: () => Promise<void>) => {
            if (busy) return;
            setBusy(true);
            try {
                await work();
            } finally {
                if (mounted.current) setBusy(false);
            }
        },
        [busy],
    );

    const vote = (kind: 'manual-like' | 'manual-dislike') =>
        run(async () => {
            const outcome = await recordManualEvidence(songId, kind);
            if (!mounted.current) return;
            if (!outcome.ok) {
                setNotice(outcome.reason === 'quota' ? 'quota' : outcome.reason === 'disabled' ? 'disabled' : 'failed');
                return;
            }
            setRow(outcome.row);
            setCanUndo(true);
            setNotice(kind === 'manual-like' ? 'liked' : 'disliked');
        });

    const longPress = () =>
        run(async () => {
            const outcome = await applyLongPressDislike(songId);
            if (!mounted.current) return;
            if (!outcome.ok) {
                setNotice(outcome.reason === 'disabled' ? 'disabled' : 'failed');
                return;
            }
            setRow(outcome.row);
            setCanUndo(true);
            setNotice('long-press');
        });

    const undo = () =>
        run(async () => {
            const restored = await undoLastManualVote();
            if (!mounted.current) return;
            if (restored) setRow(restored);
            setCanUndo(false);
            setNotice('undone');
        });

    const startHold = () => {
        longPressed.current = false;
        holdTimer.current = window.setTimeout(() => {
            longPressed.current = true;
            void longPress();
        }, LONG_PRESS_MS);
    };

    const endHold = (fireClick: boolean) => {
        if (holdTimer.current !== null) {
            window.clearTimeout(holdTimer.current);
            holdTimer.current = null;
        }
        // 长按已经罚过了，抬手时不要再补一次普通的踩。
        if (!fireClick || longPressed.current) return;
        void vote('manual-dislike');
    };

    const meta = (() => {
        switch (notice) {
            case 'liked':
                return t('options.tasteVotedLike');
            case 'disliked':
                return t('options.tasteVotedDislike');
            case 'long-press':
                return t('options.tasteLongPressDone');
            case 'quota':
                return t('options.tasteQuotaExhausted');
            case 'disabled':
                return t('options.tasteDisabled');
            case 'failed':
                return t('options.tasteWriteFailed');
            case 'undone':
                return t('options.tasteUndone');
            case null:
                break;
        }
        if (!row) return t('options.tasteNoVotesYet');
        return t('options.tasteVotesLeft', {
            like: manualVotesLeft(row, 'like', today),
            dislike: manualVotesLeft(row, 'dislike', today),
        });
    })();

    return (
        <div className="taste-vote" data-taste-row="true">
            <div className="taste-vote__buttons">
                <button
                    type="button"
                    className="taste-vote__button"
                    data-taste-vote="like"
                    aria-label={t('options.tasteLike')}
                    title={t('options.tasteLike')}
                    disabled={busy}
                    onClick={() => void vote('manual-like')}
                >
                    <ThumbsUp size={15} />
                </button>
                <button
                    type="button"
                    className="taste-vote__button"
                    data-taste-vote="dislike"
                    aria-label={t('options.tasteDislike')}
                    title={`${t('options.tasteDislike')} · ${t('options.tasteLongPressHint')}`}
                    disabled={busy}
                    onPointerDown={startHold}
                    onPointerUp={() => endHold(true)}
                    onPointerLeave={() => endHold(false)}
                    onContextMenu={event => event.preventDefault()}
                >
                    <ThumbsDown size={15} />
                </button>
                {canUndo && (
                    <button
                        type="button"
                        className="taste-vote__button taste-vote__button--undo"
                        data-taste-vote="undo"
                        aria-label={t('options.tasteUndo')}
                        title={t('options.tasteUndo')}
                        disabled={busy}
                        onClick={() => void undo()}
                    >
                        <RotateCcw size={14} />
                    </button>
                )}
            </div>
            <p className="taste-vote__meta" data-taste-notice={notice ?? 'idle'}>
                {meta}
            </p>
        </div>
    );
};

export default AffinityRow;
