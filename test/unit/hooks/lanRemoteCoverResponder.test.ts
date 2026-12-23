// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong, SongResult } from '../../../src/types';
import type { LanRemoteCoverReply, LanRemoteCoverRequest } from '../../../src/types/lanRemote';
import { usePlaybackStore } from '../../../src/stores/usePlaybackStore';
import {
    isAllowedLanRemoteCoverUrl,
    resolveLanRemoteCoverUrlForTrack,
    useLanRemoteCoverResponder,
    type LanRemoteCoverLibrary,
} from '../../../src/hooks/useLanRemoteCoverResponder';

// test/unit/hooks/lanRemoteCoverResponder.test.ts
// The renderer half of the cover proxy: only keys that are the song being shown or a member of the
// current queue are answered, only local cover sources are fetched, the payload is capped at
// 512 KiB and sniffed as JPEG/PNG/WebP, and unmounting silences late replies.

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);

const songOf = (id: string, coverUrl?: string): SongResult => ({
    id,
    name: `Song ${id}`,
    sourceRef: { kind: 'local', mediaId: id },
    artists: [],
    album: { id: 0, name: '', coverUrl },
    durationMs: 1000,
} as unknown as SongResult);

const responseOf = (bytes: Uint8Array, contentType: string | null = 'image/png', contentLength?: string) => ({
    ok: true,
    headers: {
        get: (name: string) => {
            const lower = name.toLowerCase();
            if (lower === 'content-type') return contentType;
            if (lower === 'content-length') return contentLength ?? null;
            return null;
        },
    },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
}) as unknown as Response;

let root: Root | null = null;
let host: HTMLDivElement;
let listener: ((request: LanRemoteCoverRequest) => void) | null = null;
const unsubscribe = vi.fn();
const reply = vi.fn<(payload: LanRemoteCoverReply) => void>();
const fetchMock = vi.fn();

const Probe = ({ library }: { library?: LanRemoteCoverLibrary }) => {
    useLanRemoteCoverResponder(library);
    return null;
};

const mount = async (library?: LanRemoteCoverLibrary) => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
        root!.render(React.createElement(Probe, { library }));
    });
};

const librarySongOf = (id: string, coverAssetId: string): LocalSong => ({
    id,
    fileName: `${id}.mp3`,
    filePath: `Music/${id}.mp3`,
    title: `Song ${id}`,
    titleOrigin: 'import',
    importedMetadata: { title: `Song ${id}`, titleSource: 'embedded', artistNames: [] },
    duration: 1000,
    fileSize: 1,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    localCoverAssetId: coverAssetId,
});

const emit = async (request: LanRemoteCoverRequest) => {
    await act(async () => {
        listener?.(request);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
};

beforeEach(() => {
    listener = null;
    unsubscribe.mockReset();
    reply.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    (window as unknown as { electron: unknown }).electron = {
        onLanRemoteCoverRequest: (callback: (request: LanRemoteCoverRequest) => void) => {
            listener = callback;
            return unsubscribe;
        },
        replyLanRemoteCover: reply,
        hasLocalCoverAsset: () => true,
    };
    usePlaybackStore.setState({
        currentSong: songOf('track-1', 'folia-cover://cover/1'),
        playQueue: [songOf('track-1', 'folia-cover://cover/1'), songOf('track-2', 'blob:http://localhost/2')],
        transitionDisplay: null,
        cachedCoverUrl: null,
    });
});

afterEach(async () => {
    await act(async () => {
        root?.unmount();
    });
    root = null;
    host?.remove();
    vi.unstubAllGlobals();
    delete (window as unknown as { electron?: unknown }).electron;
});

describe('isAllowedLanRemoteCoverUrl', () => {
    it('allows local cover schemes and loopback http only', () => {
        expect(isAllowedLanRemoteCoverUrl('folia-cover://cover/1')).toBe(true);
        expect(isAllowedLanRemoteCoverUrl('blob:http://localhost/abc')).toBe(true);
        expect(isAllowedLanRemoteCoverUrl('data:image/png;base64,AAAA')).toBe(true);
        expect(isAllowedLanRemoteCoverUrl('http://127.0.0.1:3000/cover.png')).toBe(true);
        expect(isAllowedLanRemoteCoverUrl('http://localhost:3000/cover.png')).toBe(true);
        expect(isAllowedLanRemoteCoverUrl('http://[::1]:3000/cover.png')).toBe(true);
        expect(isAllowedLanRemoteCoverUrl('https://example.com/cover.png')).toBe(false);
        expect(isAllowedLanRemoteCoverUrl('http://192.168.1.2/cover.png')).toBe(false);
        expect(isAllowedLanRemoteCoverUrl('data:text/html,<script>')).toBe(false);
        expect(isAllowedLanRemoteCoverUrl('file:///C:/cover.png')).toBe(false);
        expect(isAllowedLanRemoteCoverUrl('')).toBe(false);
    });
});

describe('resolveLanRemoteCoverUrlForTrack', () => {
    it('answers the shown song and current queue members, not unknown keys', () => {
        expect(resolveLanRemoteCoverUrlForTrack('local:track-1')).toBe('folia-cover://cover/1');
        expect(resolveLanRemoteCoverUrlForTrack('local:track-2')).toBe('blob:http://localhost/2');
        expect(resolveLanRemoteCoverUrlForTrack('local:unknown')).toBeNull();
        expect(resolveLanRemoteCoverUrlForTrack('')).toBeNull();
    });

    it('prefers the transition display cover for the incoming song', () => {
        usePlaybackStore.setState({
            transitionDisplay: {
                song: songOf('track-9', 'folia-cover://cover/9'),
                coverUrl: 'blob:http://localhost/transition',
                lyrics: [],
                duration: 0,
            } as never,
        });
        expect(resolveLanRemoteCoverUrlForTrack('local:track-9')).toBe('blob:http://localhost/transition');
        // Queue members remain answerable while the transition display owns the picture.
        expect(resolveLanRemoteCoverUrlForTrack('local:track-1')).toBe('folia-cover://cover/1');
        expect(resolveLanRemoteCoverUrlForTrack('local:not-in-queue')).toBeNull();
    });

    it('ignores a cached cover left over from the previous song after a track switch', () => {
        usePlaybackStore.setState({
            currentSong: songOf('track-2', 'folia-cover://cover/2'),
            cachedCoverUrl: 'folia-cover://cover/1',
            transitionDisplay: null,
        });

        expect(resolveLanRemoteCoverUrlForTrack('local:track-2')).toBe('folia-cover://cover/2');
    });
});

describe('useLanRemoteCoverResponder', () => {
    it('answers a local cover request with sniffed MIME and the raw bytes', async () => {
        fetchMock.mockResolvedValue(responseOf(PNG, 'application/octet-stream'));
        await mount();
        await emit({ requestId: 'r1', trackKey: 'local:track-1' });
        expect(fetchMock).toHaveBeenCalledWith('folia-cover://cover/1');
        expect(reply).toHaveBeenCalledTimes(1);
        const payload = reply.mock.calls[0][0];
        expect(payload.requestId).toBe('r1');
        expect(payload.mime).toBe('image/png');
        expect(new Uint8Array(payload.bytes)).toEqual(PNG);
    });

    it('falls back to songs in the local library when the track is not playing or queued', async () => {
        const library: LanRemoteCoverLibrary = {
            songs: [librarySongOf('lib-1', `sha256:${'c'.repeat(64)}`)],
            catalog: { entities: [], assignments: [] },
        };
        const expected = resolveLanRemoteCoverUrlForTrack('local:lib-1', library);
        expect(expected).toMatch(/^folia-cover:\/\/asset\/sha256(%3A|:)c{64}/);
        usePlaybackStore.setState({
            currentSong: null,
            playQueue: [],
            transitionDisplay: null,
        });
        fetchMock.mockResolvedValue(responseOf(PNG, 'image/png'));
        await mount(library);
        await emit({ requestId: 'r-lib', trackKey: 'local:lib-1' });
        expect(fetchMock).toHaveBeenCalledWith(expected);
        expect(reply.mock.calls[0][0]).toMatchObject({ requestId: 'r-lib', mime: 'image/png' });
    });

    it('falls back to content-type and URL extension when bytes are not a recognized image', async () => {
        fetchMock.mockResolvedValue(responseOf(new Uint8Array([1, 2, 3]), 'image/jpeg'));
        await mount();
        await emit({ requestId: 'r2', trackKey: 'local:track-2' });
        expect(reply.mock.calls[0][0]).toMatchObject({ requestId: 'r2', mime: 'image/jpeg' });

        // Bytes that look like JPEG win over a mismatching header.
        fetchMock.mockResolvedValue(responseOf(JPEG, 'image/png'));
        await emit({ requestId: 'r3', trackKey: 'local:track-2' });
        expect(reply.mock.calls[1][0]).toMatchObject({ requestId: 'r3', mime: 'image/jpeg' });
    });

    it('drops unknown keys, disallowed URLs, failed responses, empty and over-size payloads', async () => {
        await mount();
        await emit({ requestId: 'r1', trackKey: 'local:unknown' });
        expect(fetchMock).not.toHaveBeenCalled();

        usePlaybackStore.setState({
            currentSong: songOf('remote', 'https://example.com/cover.jpg'),
        });
        await emit({ requestId: 'r2', trackKey: 'local:remote' });
        expect(fetchMock).not.toHaveBeenCalled();

        fetchMock.mockResolvedValue({ ok: false, headers: { get: () => null }, arrayBuffer: async () => PNG.buffer });
        await emit({ requestId: 'r3', trackKey: 'local:track-1' });
        expect(reply).not.toHaveBeenCalled();

        fetchMock.mockResolvedValue(responseOf(PNG, 'image/png', String(512 * 1024 + 1)));
        await emit({ requestId: 'r4', trackKey: 'local:track-1' });
        expect(reply).not.toHaveBeenCalled();

        fetchMock.mockResolvedValue(responseOf(new Uint8Array(512 * 1024 + 1), 'image/png'));
        await emit({ requestId: 'r5', trackKey: 'local:track-1' });
        expect(reply).not.toHaveBeenCalled();

        fetchMock.mockResolvedValue(responseOf(new Uint8Array(0), 'image/png'));
        await emit({ requestId: 'r6', trackKey: 'local:track-1' });
        expect(reply).not.toHaveBeenCalled();
    });

    it('ignores malformed requests and stops replying after unmount', async () => {
        fetchMock.mockResolvedValue(responseOf(PNG, 'image/png'));
        await mount();
        await act(async () => {
            listener?.(null as unknown as LanRemoteCoverRequest);
            listener?.({ requestId: 1, trackKey: 'local:track-1' } as unknown as LanRemoteCoverRequest);
        });
        expect(fetchMock).not.toHaveBeenCalled();

        let resolveFetch: (value: Response) => void = () => {};
        fetchMock.mockReturnValue(new Promise<Response>((resolve) => { resolveFetch = resolve; }));
        await emit({ requestId: 'late', trackKey: 'local:track-1' });
        await act(async () => {
            root?.unmount();
        });
        root = null;
        expect(unsubscribe).toHaveBeenCalledTimes(1);
        await act(async () => {
            resolveFetch(responseOf(PNG, 'image/png'));
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(reply).not.toHaveBeenCalled();
    });
});
