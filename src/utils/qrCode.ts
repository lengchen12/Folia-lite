import { encode } from 'uqr';

// src/utils/qrCode.ts
// Thin wrapper around uqr (MIT): the library owns the QR encoding, the settings page only draws
// the matrix. The payload is the LAN remote URL (ASCII); the module count is the raw code without
// the quiet zone, which the QrCode view adds around it.

export type QrEccLevel = 'L' | 'M' | 'Q' | 'H';

export type QrMatrix = {
    /** Modules per side, without the quiet zone. */
    size: number;
    /** QR version (1–40); the settings page refuses anything above QR_MAX_VERSION. */
    version: number;
    /** Quiet zone in modules that a renderer must leave around the matrix. */
    quietZone: number;
    /** Whether the module at (row, col) is dark. Out-of-range coordinates are light. */
    isDark: (row: number, col: number) => boolean;
};

/** Version 10 keeps the generated code small on screen while fitting any LAN remote URL. */
export const QR_MAX_VERSION = 10;
/** Four modules of white around the code, as required by ISO/IEC 18004. */
export const QR_QUIET_ZONE = 4;

export const encodeQrMatrix = (value: string, ecc: QrEccLevel = 'M'): QrMatrix => {
    if (typeof value !== 'string' || value.length === 0) {
        throw new RangeError('QR value must be a non-empty string');
    }
    const result = encode(value, { ecc, maxVersion: QR_MAX_VERSION, border: 0 });
    const size = result.size;
    const data = result.data;
    return {
        size,
        version: result.version,
        quietZone: QR_QUIET_ZONE,
        isDark: (row, col) => row >= 0 && row < size && col >= 0 && col < size && data[row][col],
    };
};
