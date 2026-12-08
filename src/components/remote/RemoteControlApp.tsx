import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { PlayerState } from '../../types';
import { useReducedMotionFor } from '../../hooks/useReducedMotionFor';
import RemoteDesktopBackdrop from './RemoteDesktopBackdrop';
import { REMOTE_DRAG_STYLE } from './remoteWindowBridge';
import RemoteKeyRow from './RemoteKeyRow';
import RemoteLyricBlock from './RemoteLyricBlock';
import RemoteProgressLine from './RemoteProgressLine';
import RemoteQueue from './RemoteQueue';
import RemoteSongLine, { RemoteCoverFaces, RemoteOutgoingRecede } from './RemoteSongLine';
import RemoteWindowTools, { type RemoteBackgroundMode } from './RemoteWindowTools';
import { useGlassSurface } from '../glass/useGlassSurface';
import {
    sendRemoteCommand,
    useLingering,
    useRemotePointerInside,
    useRemoteSnapshot,
    useRemoteWindowPresentation,
} from './remoteWindowBridge';
import { useRemoteClock } from './useRemoteClock';
import { useRemoteCoverArt } from './useRemoteCoverArt';
import { useRemoteLyricLine } from './useRemoteLyricLine';
import { useRemoteQueue } from './useRemoteQueue';
import { useRemoteSleeve } from './useRemoteSleeve';
import { useRemoteTrackHandoff } from './useRemoteTrackHandoff';
import './remote.css';

// src/components/remote/RemoteControlApp.tsx
// Electron-only companion window for controlling the single real player instance.
//
// One card, one surface. The card is the only thing that paints: it sits 4 px from the window's
// edges, is 420 px wide while the sleeve is closed, and opens to 594 px — the cover and the panel
// together — when it is not, so no empty holder is left behind a small cover. Behind its contents
// is at most one backdrop (the cover's colours, or the captured desktop in the fourth background)
// and, over that, the glass. Nothing else: no second pane, no ring, no window tint.
//
// The type, the line that is also the progress bar, and the keys live in `.remote-pane`, which is
// the glass surface. The queue hangs off the card.

const REMOTE_CONTROL_DOCUMENT_TITLE = 'Folia Mini Player';
const REMOTE_BACKGROUND_MODE_STORAGE_KEY = 'remote_background_mode';
/** What the pointer lit stays lit this long after the pointer leaves. */
const LIT_LINGER_MS = 800;

const readStoredBackgroundMode = (): RemoteBackgroundMode => {
    if (typeof window !== 'undefined') {
        const stored = window.localStorage.getItem(REMOTE_BACKGROUND_MODE_STORAGE_KEY);
        if (stored === 'cover' || stored === 'aura' || stored === 'transparent' || stored === 'default') {
            return stored;
        }
    }
    return 'default';
};

const RemoteControlApp: React.FC = () => {
    const { t } = useTranslation();
    const reduceMotion = useReducedMotionFor('uiMicroMotion');
    const snapshot = useRemoteSnapshot();
    const presentation = useRemoteWindowPresentation();
    const pointerInside = useRemotePointerInside(presentation.clickThrough);
    const pointerLingers = useLingering(pointerInside, LIT_LINGER_MS);
    const [hasKeyboardFocus, setHasKeyboardFocus] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<RemoteBackgroundMode>(readStoredBackgroundMode);
    const cardRef = useRef<HTMLDivElement | null>(null);
    const glassRef = useRef<HTMLDivElement | null>(null);

    const isPlaying = snapshot.playerState === PlayerState.PLAYING;
    const duration = Number.isFinite(snapshot.duration) && snapshot.duration > 0 ? snapshot.duration : 0;
    const primaryDisabled = snapshot.controlsDisabled || !snapshot.hasTrack;
    const title = snapshot.title || (snapshot.hasTrack ? 'Folia' : t('remote.noTrack'));
    const artist = snapshot.artist || (snapshot.hasTrack ? t('remote.unknownArtist') : '');

    const clock = useRemoteClock({
        updatedAt: snapshot.updatedAt,
        trackKey: snapshot.trackKey,
        clockRevision: snapshot.clockRevision,
        currentTime: snapshot.currentTime,
        duration,
        playerState: snapshot.playerState,
    });
    const lyricOffsetSec = (snapshot.lyricOffsetMs || 0) / 1000;
    const lyric = useRemoteLyricLine(snapshot.hasTrack ? snapshot.lyrics : null, clock, lyricOffsetSec);
    const handoff = useRemoteTrackHandoff({ snapshot, title, artist, isPlaying });
    // Past the audio crossover the outgoing song's line has receded: the stage turns to the incoming
    // song's title card there, inside the blend, rather than when the blend settles.
    const lyricGivesWay = handoff.isHandoffActive && handoff.isIncomingDominant;
    const shownLine = lyricGivesWay ? null : lyric.line;
    useRemoteCoverArt({
        prevTrackCoverUrl: snapshot.prevTrackCoverUrl,
        nextTrackCoverUrl: snapshot.nextTrackCoverUrl,
    });

    // A click-through window is a display: nothing lights up and nothing opens.
    const isDisplayOnly = presentation.clickThrough;
    const isLit = !isDisplayOnly && (pointerLingers || hasKeyboardFocus);
    const queue = useRemoteQueue({
        queueLength: snapshot.queue?.length ?? 0,
        pointerInside,
        isDisplayOnly,
        isSheetOpen: false,
    });
    // The card in use is the window lit up, or the queue hanging off it. Idle puts the line where
    // the keys were; the switch "expand cover" decides whether it also opens the sleeve.
    const isIdle = useRemoteSleeve(!isLit && !queue.isOpen, reduceMotion, cardRef);
    const isSleeve = isIdle && presentation.expandCover;
    // The switch "text shade", off by default: a display-only window has nothing to sit on.
    const hasTextShade = backgroundMode === 'transparent' && presentation.textShade;

    useEffect(() => {
        document.body.style.backgroundColor = 'transparent';
        document.documentElement.style.backgroundColor = 'transparent';
        document.body.style.overflow = 'visible';
        document.title = REMOTE_CONTROL_DOCUMENT_TITLE;
    }, []);

    useEffect(() => {
        window.localStorage.setItem(REMOTE_BACKGROUND_MODE_STORAGE_KEY, backgroundMode);
    }, [backgroundMode]);

    // The glass can bend what is painted behind it in this document: the cover's colours, or the
    // captured desktop. The other two backgrounds have nothing behind the type to bend.
    const wantsGlass = backgroundMode === 'cover' || backgroundMode === 'aura';
    const glass = useGlassSurface({
        preset: 'overlay-panel',
        targetRef: glassRef,
        daylight: snapshot.isDaylight,
    });
    const glassOn = wantsGlass && glass.on;

    const navigateTrack = (direction: 'prev' | 'next') => {
        handoff.recordNavIntent(direction);
        sendRemoteCommand({ type: direction === 'prev' ? 'previous' : 'next' });
    };

    return (
        <main
            className="remote-window"
            data-theme={snapshot.isDaylight ? 'light' : 'dark'}
            data-bg={backgroundMode}
            data-lit={isLit && !isIdle}
            data-idle={isIdle}
            data-sleeve={isSleeve}
            data-shade={hasTextShade}
            data-paused={snapshot.hasTrack && !isPlaying}
            data-notitle={presentation.hideTitlebar || isDisplayOnly}
            data-queue={queue.direction ?? undefined}
            data-shifting={queue.isShifting}
            onFocus={event => setHasKeyboardFocus(event.target.matches(':focus-visible'))}
            onBlur={() => setHasKeyboardFocus(false)}
        >
            <div ref={cardRef} className="remote-card" style={REMOTE_DRAG_STYLE}>
                <div className="remote-backdrop" data-kind={backgroundMode}>
                    {backgroundMode === 'cover' && (
                        <>
                            <RemoteCoverFaces handoff={handoff} imageClassName="remote-wash" reduceMotion={reduceMotion} />
                            <div className="remote-wash-shade" />
                        </>
                    )}
                    {backgroundMode === 'aura' && <RemoteDesktopBackdrop />}
                </div>

                <div
                    ref={glassRef}
                    className="remote-glass-layer"
                    style={wantsGlass && glassOn ? glass.style : undefined}
                    data-glass={wantsGlass ? (glassOn ? 'on' : 'off') : undefined}
                    data-glass-reason={wantsGlass ? glass.reason : undefined}
                >
                    {wantsGlass && glass.defs}
                </div>

                <div className="remote-pane">
                    <div className="remote-stage">
                        <RemoteSongLine mode={shownLine ? 'line' : 'card'} handoff={handoff} reduceMotion={reduceMotion} shade={hasTextShade} />
                        <RemoteOutgoingRecede handoff={handoff} reduceMotion={reduceMotion}>
                            <RemoteLyricBlock
                                line={shownLine}
                                nextLine={lyricGivesWay ? null : lyric.nextLine}
                                isSinging={lyric.isSinging}
                                subtitleContentMode={snapshot.subtitleContentMode}
                                clock={clock}
                                lyricOffsetSec={lyricOffsetSec}
                                reduceMotion={reduceMotion}
                                shade={hasTextShade}
                            />
                        </RemoteOutgoingRecede>
                    </div>

                    <RemoteWindowTools
                        backgroundMode={backgroundMode}
                        alwaysOnTopSupported={presentation.alwaysOnTopSupported}
                        onCycleBackgroundMode={() => setBackgroundMode(previous => (
                            previous === 'default' ? 'cover'
                                : previous === 'cover' ? 'aura'
                                    : previous === 'aura' ? 'transparent'
                                        : 'default'
                        ))}
                    />

                    <RemoteProgressLine
                        clock={clock}
                        duration={duration}
                        disabled={primaryDisabled || isDisplayOnly}
                        isTransitionGlowActive={handoff.isTransitionGlowActive}
                        seekLabel={t('ui.seek')}
                        onSeek={time => sendRemoteCommand({ type: 'seek', time })}
                    />

                    {!isDisplayOnly && (
                        <RemoteKeyRow
                            snapshot={snapshot}
                            clock={clock}
                            primaryDisabled={primaryDisabled}
                            isQueueOpen={queue.isOpen}
                            onToggleQueue={queue.toggle}
                            onNavigate={navigateTrack}
                        />
                    )}
                </div>
            </div>

            <AnimatePresence>
                {queue.isShown && queue.direction && (
                    <RemoteQueue
                        key="queue"
                        direction={queue.direction}
                        height={queue.panelHeight}
                        items={snapshot.queue ?? []}
                        currentKey={snapshot.trackKey}
                        playingKey={snapshot.queuePlayingKey ?? null}
                        disabled={snapshot.controlsDisabled}
                        query={queue.query}
                        onQueryChange={queue.setQuery}
                        reduceMotion={reduceMotion}
                    />
                )}
            </AnimatePresence>
        </main>
    );
};

export default RemoteControlApp;
