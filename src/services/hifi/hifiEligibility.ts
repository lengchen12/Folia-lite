import type { SongResult } from '../../types';
import type { PlaybackRoute } from '../../types/hifi';
import type { AudioFileClass } from '../formatSupport';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';

// src/services/hifi/hifiEligibility.ts
// 一首歌该走哪套引擎：只有本地曲库里的歌走 mpv，其余一律留在 Web 引擎。
// 离线版只剩本机文件，所以这里只有「本地」与「其他」两种，不再按平台分派。

export type PlaybackKind = 'local' | 'other';

export type HifiRouteContext = {
    /** 桌面版且 preload 暴露了 window.electron.hifi。 */
    supported: boolean;
    /** 设置里开了 HiFi。 */
    enabled: boolean;
    /** 找到了可用的 mpv。 */
    runtimeAvailable: boolean;
    /** 本次会话 mpv 连续崩溃，熔断后整段会话回落 Web。 */
    circuitOpen: boolean;
    /** 这首歌在本次会话里 HiFi 起播失败过，已回落 Web。 */
    forcedWeb: boolean;
};

export const playbackKindOfSong = (song: SongResult): PlaybackKind => (
    isLocalPlaybackSong(song) ? 'local' : 'other'
);

export const resolvePlaybackRoute = (kind: PlaybackKind, context: HifiRouteContext): PlaybackRoute => {
    if (!context.supported || !context.enabled || !context.runtimeAvailable) return 'web';
    if (context.circuitOpen || context.forcedWeb) return 'web';
    return kind === 'local' ? 'hifi' : 'web';
};

/**
 * Why a song went where it went, so the screen can say something useful instead of "playback
 * failed". `format-needs-hifi` is the case the listener can act on: the file (APE, WV, TTA, WMA,
 * DSD) can only be decoded by the HiFi engine, and some gate kept the song off it.
 */
export type PlaybackRouteReason =
    | 'hifi'
    | 'not-local'
    | 'unsupported'
    | 'disabled'
    | 'runtime-missing'
    | 'circuit-open'
    | 'forced-web'
    | 'format-needs-hifi';

export type PlaybackRouteDecision = {
    route: PlaybackRoute;
    reason: PlaybackRouteReason;
    /** The file needs mpv to decode at all, whatever the settings currently say. */
    needsHifi: boolean;
};

const gateReason = (context: HifiRouteContext): PlaybackRouteReason | null => {
    if (!context.supported) return 'unsupported';
    if (!context.enabled) return 'disabled';
    if (!context.runtimeAvailable) return 'runtime-missing';
    if (context.circuitOpen) return 'circuit-open';
    if (context.forcedWeb) return 'forced-web';
    return null;
};

/**
 * The route plus the reason for it. A file only mpv can decode gets `format-needs-hifi` instead of
 * the gate's own reason, because that is what the listener needs to hear: the format is the
 * problem, not (only) the setting. `unknown` formats keep the gate's reason: this app cannot tell
 * whether the element would refuse them, so it lets the element try.
 */
export const resolvePlaybackRouteDecision = (
    kind: PlaybackKind,
    context: HifiRouteContext,
    format: AudioFileClass = 'unknown',
): PlaybackRouteDecision => {
    if (kind !== 'local') return { route: 'web', reason: 'not-local', needsHifi: false };
    const gate = gateReason(context);
    if (gate === null) return { route: 'hifi', reason: 'hifi', needsHifi: format === 'hifi-only' };
    return {
        route: 'web',
        reason: format === 'hifi-only' ? 'format-needs-hifi' : gate,
        needsHifi: format === 'hifi-only',
    };
};
