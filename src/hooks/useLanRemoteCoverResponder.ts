import { useEffect } from 'react';
import { getPlaybackSongKey } from '../utils/appPlaybackGuards';
import { resolvePlaybackSongCoverUrl } from '../utils/playbackSongMeta';
import { selectDisplayCoverUrl, selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import type { LanRemoteCoverReply, LanRemoteCoverRequest } from '../types/lanRemote';

const MAX_COVER_BYTES = 512 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const normalizeMime = (value: string | null | undefined): string | null => {
    if (!value) return null;
    const mime = value.split(';')[0].trim().toLowerCase();
    if (mime === 'image/jpg') return 'image/jpeg';
    return ALLOWED_MIME.has(mime) ? mime : null;
};

const sniffImageMime = (bytes: ArrayBuffer): string | null => {
    const view = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12));
    if (view.length >= 8 && view[0] === 0x89 && view[1] === 0x50 && view[2] === 0x4e && view[3] === 0x47) {
        return 'image/png';
    }
    if (view.length >= 3 && view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff) {
        return 'image/jpeg';
    }
    if (
        view.length >= 12
        && view[0] === 0x52 && view[1] === 0x49 && view[2] === 0x46 && view[3] === 0x46
        && view[8] === 0x57 && view[9] === 0x45 && view[10] === 0x42 && view[11] === 0x50
    ) {
        return 'image/webp';
    }
    return null;
};

const mimeFromUrl = (url: string): string | null => {
    const clean = url.split(/[?#]/)[0].toLowerCase();
    if (clean.endsWith('.png')) return 'image/png';
    if (clean.endsWith('.webp')) return 'image/webp';
    if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
    return null;
};

/** Only local cover sources are readable here: never an arbitrary remote URL from song metadata. */
export const isAllowedLanRemoteCoverUrl = (url: string): boolean => {
    if (!url || typeof url !== 'string') return false;
    if (url.startsWith('folia-cover://') || url.startsWith('blob:') || url.startsWith('data:image/')) {
        return true;
    }
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:') return false;
        return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
    } catch {
        return false;
    }
};

export const resolveLanRemoteCoverUrlForTrack = (trackKey: string): string | null => {
    const state = usePlaybackStore.getState();
    const displaySong = selectDisplaySong(state);
    if (displaySong && getPlaybackSongKey(displaySong) === trackKey) {
        return selectDisplayCoverUrl(state) || resolvePlaybackSongCoverUrl(displaySong);
    }
    const queued = state.playQueue.find(song => getPlaybackSongKey(song) === trackKey);
    if (queued) {
        return resolvePlaybackSongCoverUrl(queued);
    }
    if (state.currentSong && getPlaybackSongKey(state.currentSong) === trackKey) {
        return resolvePlaybackSongCoverUrl(state.currentSong);
    }
    return null;
};

const answerCoverRequest = async (
    request: LanRemoteCoverRequest,
    reply: (payload: LanRemoteCoverReply) => void,
): Promise<void> => {
    const coverUrl = resolveLanRemoteCoverUrlForTrack(request.trackKey);
    if (!coverUrl || !isAllowedLanRemoteCoverUrl(coverUrl)) return;
    const response = await fetch(coverUrl);
    if (!response.ok) return;
    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_COVER_BYTES) return;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_COVER_BYTES) return;
    const mime = sniffImageMime(bytes)
        || normalizeMime(response.headers.get('content-type'))
        || mimeFromUrl(coverUrl)
        || 'image/jpeg';
    reply({ requestId: request.requestId, mime, bytes });
};

export const useLanRemoteCoverResponder = (): void => {
    useEffect(() => {
        if (!window.electron?.onLanRemoteCoverRequest) {
            return;
        }
        let active = true;
        const unsubscribe = window.electron.onLanRemoteCoverRequest((request) => {
            const candidate = request as unknown as Partial<LanRemoteCoverRequest> | null | undefined;
            if (!candidate || typeof candidate.requestId !== 'string' || typeof candidate.trackKey !== 'string') {
                return;
            }
            void answerCoverRequest({ requestId: candidate.requestId, trackKey: candidate.trackKey }, payload => {
                if (!active) return;
                window.electron?.replyLanRemoteCover(payload);
            }).catch(() => {
                // The hub times its cover requests out on its own; a failed read just leaves it unanswered.
            });
        });
        return () => {
            active = false;
            unsubscribe();
        };
    }, []);
};
