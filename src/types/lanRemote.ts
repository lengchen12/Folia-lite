export interface LanRemoteAddress {
    address: string;
    iface: string;
}

export interface LanRemoteError {
    code: string;
    detail?: string;
}

export interface LanRemoteStatus {
    enabled: boolean;
    running: boolean;
    port: number;
    urls: string[];
    addresses: LanRemoteAddress[];
    token: string | null;
    error: LanRemoteError | null;
    clients: number;
    pin?: string | null;
    onlineCount?: number;
    idleTimeoutMinutes?: number;
}

export interface LanRemoteCoverRequest {
    requestId: string;
    trackKey: string;
}

export interface LanRemoteCoverReply {
    requestId: string;
    mime: string;
    bytes: ArrayBuffer;
}

export interface LanRemoteQueryTrack {
    songId: string;
    key: string;
    title: string;
    artist: string;
    album: string;
    durationMs: number;
    coverUrl: string | null;
}

export type LanRemoteQueryError = 'invalid' | 'not-found' | 'timeout' | 'unavailable';

export type LanRemoteQueryPayload =
    | { kind: 'search'; query: string }
    | { kind: 'playlist'; playlistId: string };

export type LanRemoteQueryRequest = { requestId: string } & LanRemoteQueryPayload;

export type LanRemoteQueryResult =
    | {
        kind: 'search';
        query: string;
        tracks: LanRemoteQueryTrack[];
        total: number;
        truncated: boolean;
    }
    | {
        kind: 'playlist';
        playlist: {
            id: string;
            name: string;
            total: number;
            truncated: boolean;
            tracks: LanRemoteQueryTrack[];
        };
    };

export type LanRemoteQueryReply =
    | ({ requestId: string; ok: true } & LanRemoteQueryResult)
    | { requestId: string; ok: false; error: LanRemoteQueryError };
