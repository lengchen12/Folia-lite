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
