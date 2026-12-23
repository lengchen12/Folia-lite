import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { encodeQrMatrix, QR_MAX_VERSION, QR_QUIET_ZONE } from '../../../src/utils/qrCode';
import QrCode from '../../../src/components/shared/QrCode';

// test/unit/components/qrCode.test.ts
// The QR wrapper only decodes what uqr produces into the matrix the settings page draws. These
// cases pin the quiet zone, the hard version ceiling (too long is rejected instead of drawing a
// dense code), the module bounds, and the SVG contract the phone scanner sees.

const LAN_TOKEN = 'a'.repeat(43);
const LAN_URL = `http://192.168.100.200:32110/#t=${LAN_TOKEN}`;

describe('encodeQrMatrix', () => {
    it('returns the uqr matrix with a four-module quiet zone and no padding inside the matrix', () => {
        const matrix = encodeQrMatrix('HELLO', 'M');
        expect(matrix.quietZone).toBe(QR_QUIET_ZONE);
        expect(matrix.quietZone).toBe(4);
        expect(matrix.version).toBe(1);
        expect(matrix.size).toBe(21);
        expect(matrix.size).toBe(matrix.version * 4 + 17);
        expect(matrix.isDark(0, 0)).toBe(true);
        expect(matrix.isDark(-1, 0)).toBe(false);
        expect(matrix.isDark(0, -1)).toBe(false);
        expect(matrix.isDark(matrix.size, 0)).toBe(false);
        expect(matrix.isDark(0, matrix.size)).toBe(false);
        // The three finder corners are dark and the separator beside them is light.
        expect(matrix.isDark(7, 7)).toBe(false);
    });

    it('fits the real LAN remote URL at ECC M inside the version ceiling', () => {
        const matrix = encodeQrMatrix(LAN_URL, 'M');
        expect(matrix.version).toBeLessThanOrEqual(QR_MAX_VERSION);
        expect(matrix.version).toBe(5);
        expect(matrix.size).toBe(37);
    });

    it('supports every ECC level and rejects empty or over-long input', () => {
        for (const ecc of ['L', 'M', 'Q', 'H'] as const) {
            const matrix = encodeQrMatrix(LAN_URL, ecc);
            expect(matrix.version, ecc).toBeLessThanOrEqual(QR_MAX_VERSION);
            expect(matrix.size, ecc).toBe(matrix.version * 4 + 17);
        }
        expect(() => encodeQrMatrix('', 'M')).toThrow(RangeError);
        expect(() => encodeQrMatrix('x'.repeat(4000), 'M')).toThrow();
    });
});

describe('QrCode', () => {
    it('draws an accessible svg path with an opaque white background and crisp modules', () => {
        const markup = renderToStaticMarkup(React.createElement(QrCode, {
            value: 'HELLO',
            label: LAN_URL,
            size: 208,
        }));
        expect(markup).toContain('<svg');
        expect(markup).toContain('role="img"');
        expect(markup).toContain(`aria-label="${LAN_URL}"`);
        expect(markup).toContain('viewBox="0 0 29 29"');
        expect(markup).toContain('width="208"');
        expect(markup).toContain('height="208"');
        expect(markup).toContain('data-qr-version="1"');
        expect(markup).toContain('data-qr-size="21"');
        expect(markup).toContain('shape-rendering="crispEdges"');
        expect(markup).toContain('fill="#fff"');
        expect(markup).toContain('<path d="M');
        expect(markup).toContain('fill="#000"');
        expect(markup).not.toContain('<rect x="1"');
    });

    it('places the first module inside the quiet zone', () => {
        const markup = renderToStaticMarkup(React.createElement(QrCode, { value: 'HELLO', label: 'HELLO' }));
        // Module (0,0) is dark for every valid QR code and lands at (4,4) after the quiet zone.
        expect(markup).toContain('d="M4 4h1v1h-1z');
    });

    it('shows the too-long message instead of a broken code', () => {
        const markup = renderToStaticMarkup(React.createElement(QrCode, {
            value: 'x'.repeat(4000),
            label: 'too long',
            tooLongText: 'TOO_LONG',
        }));
        expect(markup).toContain('role="alert"');
        expect(markup).toContain('TOO_LONG');
        expect(markup).not.toContain('<svg');
    });
});
