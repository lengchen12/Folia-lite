// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist, LocalSong } from '../../../src/types';
import type { LanRemoteQueryReply, LanRemoteQueryRequest } from '../../../src/types/lanRemote';
import {
    resolveLanRemoteQuery,
    useLanRemoteQueryResponder,
    type LanRemoteQueryLibrary,
} from '../../../src/hooks/useLanRemoteQueryResponder';

// test/unit/hooks/lanRemoteQueryResponder.test.ts
// The renderer half of the LAN query channel: searches the in-memory local library,
// resolves playlist ids, enforces caps, and replies over the preload bridge.

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song = (id: string, title = `Title ${id}`): LocalSong => ({
    id,
    fileName: `${id}.mp3`,
    filePath: `Music/${id}.mp3`,
    title,
    titleOrigin: 'import',
    importedMetadata: { title, titleSource: 'embedded', artistNames: ['Artist'] },
    duration: 120000,
    fileSize: 1,
    mimeType: 'audio/mpeg',
    addedAt: 1,
});

const playlist = (id: string, songIds: string[], patch: Partial<LocalPlaylist> = {}): LocalPlaylist => ({
    id,
    name: `Playlist ${id}`,
    songIds,
    createdAt: 1,
    updatedAt: 1,
    kind: 'manual',
    ...patch,
});

const searchSongs = Array.from({ length: 45 }, (_, index) => song(`s${index}`, `Hit ${index}`));
const manySongs = Array.from({ length: 102 }, (_, index) => song(`m${index}`, `Many ${index}`));

describe('resolveLanRemoteQuery', () => {
    it('searches the local library, trims the query, and caps tracks at 40', () => {
        const reply = resolveLanRemoteQuery(
            { requestId: 'r1', kind: 'search', query: '  Hit  ' },
            { songs: searchSongs, playlists: [] },
        );
        expect(reply).toMatchObject({
            requestId: 'r1',
            ok: true,
            kind: 'search',
            query: 'Hit',
            total: 45,
            truncated: true,
        });
        if (!reply.ok || reply.kind !== 'search') throw new Error('expected search reply');
        expect(reply.tracks).toHaveLength(40);
        expect(reply.tracks[0]).toMatchObject({ songId: expect.any(String), key: expect.stringMatching(/^local:/) });
    });

    it('rejects blank searches and unknown or hidden playlists', () => {
        expect(resolveLanRemoteQuery(
            { requestId: 'r1', kind: 'search', query: '   ' },
            { songs: searchSongs, playlists: [] },
        )).toEqual({ requestId: 'r1', ok: false, error: 'invalid' });
        expect(resolveLanRemoteQuery(
            { requestId: 'r2', kind: 'playlist', playlistId: 'missing' },
            { songs: searchSongs, playlists: [playlist('hidden', [], { hidden: true })] },
        )).toEqual({ requestId: 'r2', ok: false, error: 'not-found' });
    });

    it('reports the full matched total even when the track list is capped at 200', () => {
        const dense = Array.from({ length: 230 }, (_, index) => song(`d${index}`, `Dense Hit ${index}`));
        const reply = resolveLanRemoteQuery(
            { requestId: 'r4', kind: 'search', query: 'Hit' },
            { songs: dense, playlists: [] },
        );
        expect(reply).toMatchObject({
            requestId: 'r4',
            ok: true,
            kind: 'search',
            total: 230,
            truncated: true,
        });
        if (!reply.ok || reply.kind !== 'search') throw new Error('expected search reply');
        expect(reply.tracks).toHaveLength(40);
    });

    it('resolves playlist membership in order and caps at 100 tracks', () => {
        const library: LanRemoteQueryLibrary = {
            songs: manySongs,
            playlists: [playlist('pl', ['m2', 'missing', 'm0', ...manySongs.slice(2).map(item => item.id)])],
        };
        const reply = resolveLanRemoteQuery(
            { requestId: 'r3', kind: 'playlist', playlistId: 'pl' },
            library,
        );
        expect(reply).toMatchObject({ requestId: 'r3', ok: true, kind: 'playlist' });
        if (!reply.ok || reply.kind !== 'playlist') throw new Error('expected playlist reply');
        expect(reply.playlist).toMatchObject({ id: 'pl', name: 'Playlist pl', total: 102, truncated: true });
        expect(reply.playlist.tracks).toHaveLength(100);
        expect(reply.playlist.tracks[0]).toMatchObject({ songId: 'm2', key: 'local:m2' });
        expect(reply.playlist.tracks[1]).toMatchObject({ songId: 'm0', key: 'local:m0' });
    });
});

let root: Root | null = null;
let host: HTMLDivElement;
let listener: ((request: LanRemoteQueryRequest) => void) | null = null;
const unsubscribe = vi.fn();
const reply = vi.fn<(payload: LanRemoteQueryReply) => void>();

const Probe = ({ library }: { library: LanRemoteQueryLibrary }) => {
    useLanRemoteQueryResponder(library);
    return null;
};

const mount = async (library: LanRemoteQueryLibrary) => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
        root!.render(React.createElement(Probe, { library }));
    });
};

beforeEach(() => {
    listener = null;
    unsubscribe.mockReset();
    reply.mockReset();
    (window as unknown as { electron: unknown }).electron = {
        onLanRemoteQueryRequest: (callback: (request: LanRemoteQueryRequest) => void) => {
            listener = callback;
            return unsubscribe;
        },
        replyLanRemoteQuery: reply,
    };
});

afterEach(async () => {
    await act(async () => {
        root?.unmount();
    });
    root = null;
    host?.remove();
    (window as unknown as { electron?: unknown }).electron = undefined;
});

describe('useLanRemoteQueryResponder', () => {
    it('answers incoming queries with the latest library and unsubscribes on unmount', async () => {
        const library: LanRemoteQueryLibrary = {
            songs: searchSongs,
            playlists: [playlist('pl', ['s0'])],
        };
        await mount(library);
        await act(async () => {
            listener?.({ requestId: 'q1', kind: 'search', query: 'Hit' });
        });
        expect(reply).toHaveBeenCalledTimes(1);
        expect(reply.mock.calls[0][0]).toMatchObject({
            requestId: 'q1',
            ok: true,
            kind: 'search',
        });
        await act(async () => {
            listener?.({ requestId: 'q2', kind: 'playlist', playlistId: 'pl' });
        });
        expect(reply.mock.calls[1][0]).toMatchObject({
            requestId: 'q2',
            ok: true,
            kind: 'playlist',
        });
        await act(async () => {
            root?.unmount();
        });
        root = null;
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
});
