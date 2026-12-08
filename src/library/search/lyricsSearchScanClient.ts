import { runLyricsSearchScan, type LyricsSearchInput, type LyricsSearchScan } from './lyricsSearch';
import { readLocalSongs } from '../../services/repositories/localSongRepository';
import type { LyricsSearchRequest, LyricsSearchResponse } from '../../workers/lyricsSearch.worker';

// src/library/search/lyricsSearchScanClient.ts
// The window side of the lyric scan (M3-07): the lyric text of the loaded library, cached across
// queries, and one worker hop per submitted query.
//
// Why the text is loaded here instead of riding on the props: the home/library load path reads song
// summaries (payloads stripped) so the first screen does not pull every lyric into memory. Turning
// the lyric switch on is the one moment where the text is genuinely needed, so it is read once from
// the table and kept until the library changes - not re-read per keystroke.

let cachedInputs: LyricsSearchInput[] | null = null;

/** The library changed (import, rescan, delete): the next scan re-reads the table. */
export const invalidateLyricsSearchInputs = (): void => {
    cachedInputs = null;
};

export const loadLyricsSearchInputs = async (): Promise<LyricsSearchInput[]> => {
    if (cachedInputs) return cachedInputs;
    const songs = await readLocalSongs();
    cachedInputs = songs.map(song => ({
        songId: song.id,
        // Sidecar lyrics win over the embedded copy, the same order the player uses.
        text: song.localLyricsContent ?? song.embeddedLyricsContent ?? null,
    }));
    return cachedInputs;
};

let worker: Worker | null = null;
let requestId = 0;
const pending = new Map<number, (scan: LyricsSearchScan) => void>();

const safeSpawnWorker = (): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    try {
        const created = new Worker(new URL('../../workers/lyricsSearch.worker.ts', import.meta.url), { type: 'module' });
        created.onmessage = (event: MessageEvent<LyricsSearchResponse>) => {
            const response = event.data;
            const id = (response as { requestId?: number }).requestId;
            const resolve = id === undefined ? undefined : pending.get(id);
            if (!resolve || id === undefined) return;
            pending.delete(id);
            resolve({ results: response.results, scanned: response.scanned, matched: response.matched });
        };
        return created;
    } catch {
        // No worker (tests, CSP edge): the caller falls back to the same scan on this thread.
        return null;
    }
};

/**
 * Runs the lyric scan for one query. Never rejects: a broken worker falls back to a synchronous
 * scan, because the switch is a convenience, not a reason to lose the results.
 */
export const scanLyricsOffThread = (
    songs: readonly LyricsSearchInput[],
    query: string,
    maxSongs?: number,
): Promise<LyricsSearchScan> => {
    const request: LyricsSearchRequest = { songs: songs as LyricsSearchInput[], query, maxSongs };
    worker ??= safeSpawnWorker();
    if (!worker) return Promise.resolve(runLyricsSearchScan(songs, query, maxSongs));
    // `worker` 是模块级变量，闭包里保住这次判过 null 的那个实例。
    const active = worker;
    const id = requestId + 1;
    requestId = id;
    return new Promise<LyricsSearchScan>(resolve => {
        pending.set(id, resolve);
        active.postMessage({ ...request, requestId: id });
    });
};
