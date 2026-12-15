import i18n from '../i18n/config';
import type { LyricData, ReplayGainMode, SongResult } from '../types';
import { isLocalPlaybackSong } from './appPlaybackGuards';

export { hasRenderableLyrics } from './lyrics/validity';

// Pure helpers for playback state, debug snapshots, and lyric timing.
export const clampMediaVolume = (value: number) => Math.min(1, Math.max(0, value));

export const findLatestActiveLineIndex = (lines: LyricData['lines'], time: number) => {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        if (!line || time < line.startTime) {
            continue;
        }
        if (time <= (line.renderHints?.renderEndTime ?? line.endTime)) {
            return index;
        }
    }
    return -1;
};

export const formatTime = (time: number) => {
    if (isNaN(time)) return '00:00';
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
};

export const getReplayGainModeLabel = (mode: ReplayGainMode): string => i18n.t(`replayGain.${mode}`);
export const getReplayGainModeSubtitle = (): string => i18n.t('replayGain.subtitle');

export const getAudioSrcKind = (audioSrc: string | null): 'empty' | 'blob' | 'http' | 'other' => {
    if (!audioSrc) {
        return 'empty';
    }

    if (audioSrc.startsWith('blob:')) {
        return 'blob';
    }

    if (audioSrc.startsWith('http://') || audioSrc.startsWith('https://')) {
        return 'http';
    }

    return 'other';
};

export const toSafeRemoteUrl = (url: string | null | undefined): string | null | undefined => {
    if (!url) {
        return url;
    }

    const normalizedUrl = url.split(/,\s*(?=https?:\/\/)/i)[0]?.trim() || url;

    if (normalizedUrl.startsWith('http:') && normalizedUrl.includes('music.126.net')) {
        return normalizedUrl.replace('http:', 'https:');
    }

    try {
        const parsedUrl = new URL(normalizedUrl);
        if (
            parsedUrl.protocol === 'http:' &&
            parsedUrl.hostname.startsWith('fs.') &&
            parsedUrl.hostname.endsWith('.kugou.com')
        ) {
            return normalizedUrl.replace(/^http:/, 'https:');
        }
    } catch {
        return normalizedUrl;
    }

    return normalizedUrl;
};

// Keeps KuGou's original HTTP media URL only in Electron; Web/PWA retains HTTPS normalization.
export const toSafePlaybackUrl = (
    url: string | null | undefined,
    isElectron = typeof window !== 'undefined' && Boolean(window.electron)
): string | null | undefined => {
    if (!url || !isElectron) {
        return toSafeRemoteUrl(url);
    }

    const normalizedUrl = url.split(/,\s*(?=https?:\/\/)/i)[0]?.trim() || url;
    try {
        const parsedUrl = new URL(normalizedUrl);
        if (
            parsedUrl.protocol === 'http:' &&
            parsedUrl.hostname.startsWith('fs.') &&
            parsedUrl.hostname.endsWith('.kugou.com')
        ) {
            return normalizedUrl;
        }
    } catch {
        return normalizedUrl;
    }

    return toSafeRemoteUrl(normalizedUrl);
};

export const resolveDebugSongSource = (song: SongResult | null): 'none' | 'local' => {
    if (isLocalPlaybackSong(song)) {
        return 'local';
    }

    return 'none';
};

export const resolveDebugLyricsSource = (
    _song: SongResult | null,
    lyrics: LyricData | null
): 'none' | 'local' => (lyrics ? 'local' : 'none');
