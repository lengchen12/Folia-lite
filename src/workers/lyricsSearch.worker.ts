import { runLyricsSearchScan, type LyricsSearchInput, type LyricsSearchScan } from '../library/search/lyricsSearch';

// src/workers/lyricsSearch.worker.ts
// The lyric side of the search box's scan (M3-07), off the window's thread: the songs and their lyric
// text in, one aggregated answer out. Lyrics are 2-30 KB a song and ten thousand of them are a few
// hundred milliseconds of parsing; the window must not spend that on the keystroke.
//
// Text is in the message because the window already holds it (the loaded library); the worker keeps
// nothing between queries, so a change of library means a new array, not a stale index.

export interface LyricsSearchRequest {
    songs: LyricsSearchInput[];
    query: string;
    maxSongs?: number;
    /** Echoed back so the window can match an answer to the query it asked. */
    requestId?: number;
}

export interface LyricsSearchResponse extends LyricsSearchScan {
    type: 'result';
    requestId?: number;
    /** `performance.now()` around the scan, so the report can say what a big library costs. */
    elapsedMs: number;
}

if (typeof self !== 'undefined') {
    self.onmessage = (event: MessageEvent<LyricsSearchRequest>) => {
        const { songs, query, maxSongs, requestId } = event.data;
        const startedAt = performance.now();
        const scan = runLyricsSearchScan(songs, query, maxSongs);
        const response: LyricsSearchResponse = {
            type: 'result',
            ...(requestId === undefined ? {} : { requestId }),
            ...scan,
            elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
        };
        self.postMessage(response);
    };
}
