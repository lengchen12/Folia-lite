// src/library/suites/bravais/middleBar/MiddleBarNav.tsx
//
// 主导航：文件夹 / 艺术家 / 专辑 / 歌单。
//
// 它是**流式**的：一段网格，按能拿到多宽自己排成
//   一行四个 ／ 两行两列（田字格）／ 一列四个
// 三种形态。前两种里图标与文字横排，只有「一列」时文字才竖排——
// 竖排是窄条的语言（和上游二级切换一致），宽地方用横排更好读。
//
// 具体分几列由 CSS 容器查询决定（.mb-nav__grid 自己量），组件不参与算宽度。
//
// 「队列」这一格是三种手势：单击告诉你怎么用，双击进队列页，长按 1.5 秒清空队列。
// 鼠标没有原生的长按，所以这里自己数时间：按住期间在按钮底色上刷一条左→右的进度条，
// 走到头就执行；中途松手或移出即取消。按下与松开之间算一次点击，两次间隔 280ms 以内算双击。
// 进度条直接改 DOM（transform），不进 React state——每帧 setState 会让整条控制栏重渲染。

import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LucideIcon } from 'lucide-react';
import { BarChart3 } from 'lucide-react';
import { ICON } from '../../../../components/shared/iconTokens';
import type { MiddleBarNavItem, MiddleBarNavKey } from './middleBarTypes';
import { setStatusMessage } from '../../../../stores/useStatusMessageStore';
import { clearPlaybackQueue } from '../../../../player/playerCommands';

// 与 folia-major 首页缝的 SECTION_ICONS 一致（artists = MicVocal，playlists = Library）：
// 同一个东西在两个仓库里长得一样，用户不必学两套图标。
export const ICONS: Record<MiddleBarNavKey, LucideIcon> = {
    folders: ICON.folder,
    artists: ICON.artist,
    albums: ICON.album,
    playlists: ICON.playlist,
    dashboard: BarChart3,
    queue: ICON.queue,
};

/** 按住多久算长按：进度条走完就执行。 */
const LONG_PRESS_MS = 1500;
/** 两次点击间隔多久以内算双击。 */
const DOUBLE_CLICK_MS = 280;

type MiddleBarNavProps = {
    items: readonly MiddleBarNavItem[];
    active: MiddleBarNavKey | null;
    onNavigate: (key: MiddleBarNavKey) => void;
    /** 长按「歌单」：打开智能歌单页。没有接线时这一格只有单击。 */
    onOpenSmartPlaylists?: () => void;
};

export function MiddleBarNav({ items, active, onNavigate, onOpenSmartPlaylists }: MiddleBarNavProps) {
    const { t } = useTranslation();
    const longTimer = useRef<number | null>(null);
    const frame = useRef<number | null>(null);
    const holdStart = useRef(0);
    const holdBar = useRef<HTMLSpanElement | null>(null);
    const singleTimer = useRef<number | null>(null);
    const lastClickAt = useRef(0);
    const handled = useRef(false);
    // 「歌单」这一格只有两种手势：单击进歌单页，长按 1.5 秒进智能歌单页。
    // 进度条同样直接改 DOM，理由与队列那一段相同。
    const playTimer = useRef<number | null>(null);
    const playFrame = useRef<number | null>(null);
    const playHoldStart = useRef(0);
    const playHoldBar = useRef<HTMLSpanElement | null>(null);
    const playHandled = useRef(false);

    const clearTimers = useCallback(() => {
        if (longTimer.current !== null) {
            window.clearTimeout(longTimer.current);
            longTimer.current = null;
        }
        if (singleTimer.current !== null) {
            window.clearTimeout(singleTimer.current);
            singleTimer.current = null;
        }
    }, []);

    useEffect(() => clearTimers, [clearTimers]);

    const paintHold = (share: number) => {
        const bar = holdBar.current;
        if (bar) bar.style.transform = `scaleX(${share})`;
    };

    const stopHold = () => {
        if (frame.current !== null) {
            window.cancelAnimationFrame(frame.current);
            frame.current = null;
        }
        if (longTimer.current !== null) {
            window.clearTimeout(longTimer.current);
            longTimer.current = null;
        }
    };

    const queueDown = useCallback(() => {
        handled.current = false;
        holdStart.current = Date.now();
        paintHold(0);
        const tick = () => {
            const share = Math.min(1, (Date.now() - holdStart.current) / LONG_PRESS_MS);
            paintHold(share);
            if (share >= 1) {
                frame.current = null;
                return;
            }
            frame.current = window.requestAnimationFrame(tick);
        };
        frame.current = window.requestAnimationFrame(tick);
        longTimer.current = window.setTimeout(() => {
            longTimer.current = null;
            handled.current = true;
            lastClickAt.current = 0;
            if (singleTimer.current !== null) {
                window.clearTimeout(singleTimer.current);
                singleTimer.current = null;
            }
            if (frame.current !== null) {
                window.cancelAnimationFrame(frame.current);
                frame.current = null;
            }
            paintHold(0);
            clearPlaybackQueue();
            setStatusMessage({ type: 'info', text: t('status.modeCleared'), nonce: Date.now(), durationMs: 1600 });
        }, LONG_PRESS_MS);
    }, [t]);

    const queueUp = useCallback(() => {
        stopHold();
        paintHold(0);
        if (handled.current) return;
        const now = Date.now();
        if (now - lastClickAt.current <= DOUBLE_CLICK_MS) {
            if (singleTimer.current !== null) {
                window.clearTimeout(singleTimer.current);
                singleTimer.current = null;
            }
            lastClickAt.current = 0;
            onNavigate('queue');
            return;
        }
        lastClickAt.current = now;
        if (singleTimer.current !== null) window.clearTimeout(singleTimer.current);
        singleTimer.current = window.setTimeout(() => {
            singleTimer.current = null;
            lastClickAt.current = 0;
            setStatusMessage({ type: 'info', text: t('status.queueNodeHint'), nonce: Date.now(), durationMs: 2600 });
        }, DOUBLE_CLICK_MS);
    }, [onNavigate, t]);

    const queueCancel = useCallback(() => {
        stopHold();
        paintHold(0);
    }, []);

    const paintPlayHold = (share: number) => {
        const bar = playHoldBar.current;
        if (bar) bar.style.transform = `scaleX(${share})`;
    };

    const stopPlayHold = useCallback(() => {
        if (playFrame.current !== null) {
            window.cancelAnimationFrame(playFrame.current);
            playFrame.current = null;
        }
        if (playTimer.current !== null) {
            window.clearTimeout(playTimer.current);
            playTimer.current = null;
        }
        const bar = playHoldBar.current;
        if (bar) bar.style.transform = 'scaleX(0)';
    }, []);

    const playlistsDown = useCallback(() => {
        playHandled.current = false;
        playHoldStart.current = Date.now();
        paintPlayHold(0);
        const tick = () => {
            const share = Math.min(1, (Date.now() - playHoldStart.current) / LONG_PRESS_MS);
            paintPlayHold(share);
            if (share >= 1) {
                playFrame.current = null;
                return;
            }
            playFrame.current = window.requestAnimationFrame(tick);
        };
        playFrame.current = window.requestAnimationFrame(tick);
        playTimer.current = window.setTimeout(() => {
            playTimer.current = null;
            playHandled.current = true;
            if (playFrame.current !== null) {
                window.cancelAnimationFrame(playFrame.current);
                playFrame.current = null;
            }
            paintPlayHold(0);
            onOpenSmartPlaylists?.();
        }, LONG_PRESS_MS);
    }, [onOpenSmartPlaylists]);

    const playlistsUp = useCallback(() => {
        stopPlayHold();
        if (playHandled.current) {
            playHandled.current = false;
            return;
        }
        onNavigate('playlists');
    }, [onNavigate, stopPlayHold]);

    return (
        <nav className="mb-nav" role="tablist" aria-label={t('status.navPrimary')}>
            <div className="mb-nav__grid">
                {items.map((item) => {
                    const Icon = ICONS[item.key];
                    const selected = active === item.key;
                    if (item.key === 'playlists') {
                        const hint = `${item.label} · ${t('status.playlistsNodeHint')}`;
                        return (
                            <button
                                key={item.key}
                                type="button"
                                className={`mb-nav__item mb-nav__item--playlists${selected ? ' is-active' : ''}`}
                                onPointerDown={playlistsDown}
                                onPointerUp={playlistsUp}
                                onPointerLeave={stopPlayHold}
                                onPointerCancel={stopPlayHold}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' && event.shiftKey) {
                                        event.preventDefault();
                                        onOpenSmartPlaylists?.();
                                        return;
                                    }
                                    if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault();
                                        onNavigate('playlists');
                                    }
                                }}
                                data-tip={hint}
                                aria-label={hint}
                                role="tab"
                                aria-selected={selected}
                            >
                                <span
                                    ref={playHoldBar}
                                    aria-hidden
                                    className="mb-nav__hold"
                                />
                                <Icon size={19} strokeWidth={1.7} aria-hidden />
                                <span className="mb-nav__label">{item.label}</span>
                            </button>
                        );
                    }
                    if (item.key === 'queue') {
                        return (
                            <button
                                key={item.key}
                                type="button"
                                className={`mb-nav__item mb-nav__item--queue${selected ? ' is-active' : ''}`}
                                onPointerDown={queueDown}
                                onPointerUp={queueUp}
                                onPointerLeave={queueCancel}
                                onPointerCancel={queueCancel}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault();
                                        onNavigate('queue');
                                    }
                                }}
                                data-tip={t('status.queueNodeHint')}
                                aria-label={t('status.queueNodeHint')}
                                role="tab"
                                aria-selected={selected}
                            >
                                <span
                                    ref={holdBar}
                                    aria-hidden
                                    className="mb-nav__hold"
                                />
                                <Icon size={19} strokeWidth={1.7} aria-hidden />
                                <span className="mb-nav__label">{item.label}</span>
                            </button>
                        );
                    }
                    return (
                        <button
                            key={item.key}
                            type="button"
                            className={`mb-nav__item${selected ? ' is-active' : ''}`}
                            onClick={() => onNavigate(item.key)}
                            role="tab"
                            aria-selected={selected}
                        >
                            <Icon size={19} strokeWidth={1.7} aria-hidden />
                            <span className="mb-nav__label">{item.label}</span>
                        </button>
                    );
                })}
            </div>
        </nav>
    );
}
