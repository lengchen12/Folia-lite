import { useEffect, useRef } from 'react';
import { getPlaybackSongKey } from '../utils/appPlaybackGuards';
import { resolvePlaybackSongCoverUrl } from '../utils/playbackSongMeta';
import { selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import type { LanRemoteCoverReply, LanRemoteCoverRequest } from '../types/lanRemote';
import type { LocalSong } from '../types';
import type { LocalLibraryDisplayCatalog } from '../services/playbackAdapters';
import { buildLocalQueue } from '../services/playbackAdapters';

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

export interface LanRemoteCoverLibrary {
    songs: readonly LocalSong[];
    catalog?: LocalLibraryDisplayCatalog;
}

export const resolveLanRemoteCoverUrlForTrack = (
    trackKey: string,
    library?: LanRemoteCoverLibrary,
): string | null => {
    const state = usePlaybackStore.getState();
    const displaySong = selectDisplaySong(state);
    if (displaySong && getPlaybackSongKey(displaySong) === trackKey) {
        // `cachedCoverUrl` is written asynchronously when `currentSong` changes, so for a short
        // window after a track switch it still holds the previous track's cover. The responder
        // caches replies by `trackKey`, so trusting it here would permanently cache the old cover
        // under the new song. Only the transition display's cover is paired atomically with its
        // song; otherwise resolve from the song itself.
        if (state.transitionDisplay && state.transitionDisplay.song === displaySong) {
            return state.transitionDisplay.coverUrl || resolvePlaybackSongCoverUrl(displaySong);
        }
        return resolvePlaybackSongCoverUrl(displaySong);
    }
    const queued = state.playQueue.find(song => getPlaybackSongKey(song) === trackKey);
    if (queued) {
        return resolvePlaybackSongCoverUrl(queued);
    }
    if (state.currentSong && getPlaybackSongKey(state.currentSong) === trackKey) {
        return resolvePlaybackSongCoverUrl(state.currentSong);
    }
    if (trackKey.startsWith('local:') && library) {
        const song = library.songs.find(item => item.id === trackKey.slice('local:'.length));
        if (song) {
            const unified = buildLocalQueue([song], undefined, library.catalog)[0];
            return resolvePlaybackSongCoverUrl(unified);
        }
    }
    return null;
};

const answerCoverRequest = async (
    request: LanRemoteCoverRequest,
    reply: (payload: LanRemoteCoverReply) => void,
    resolveCoverUrl: (trackKey: string) => string | null,
): Promise<void> => {
    const coverUrl = resolveCoverUrl(request.trackKey);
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

export const useLanRemoteCoverResponder = (library?: LanRemoteCoverLibrary): void => {
    const libraryRef = useRef(library);
    libraryRef.current = library;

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
            void answerCoverRequest(
                { requestId: candidate.requestId, trackKey: candidate.trackKey },
                payload => {
                    if (!active) return;
                    window.electron?.replyLanRemoteCover(payload);
                },
                trackKey => resolveLanRemoteCoverUrlForTrack(trackKey, libraryRef.current),
            ).catch(() => {
                // The hub times its cover requests out on its own; a failed read just leaves it unanswered.
            });
        });
        return () => {
            active = false;
            unsubscribe();
        };
    }, []);
};
