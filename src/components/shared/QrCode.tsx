import React, { useMemo } from 'react';
import { encodeQrMatrix, type QrEccLevel } from '../../utils/qrCode';

// src/components/shared/QrCode.tsx
// A scannable QR code drawn from the uqr matrix as one SVG path. Black modules on an opaque white
// square with the four-module quiet zone around them: the code stays scannable under any theme,
// so the colours here never follow the app theme or invert.

type QrCodeProps = {
    /** The text to encode. The LAN remote URL is ASCII. */
    value: string;
    /** Outer size of the SVG in CSS pixels (including the quiet zone). */
    size?: number;
    /** Accessible name: what scanning the code opens. */
    label: string;
    ecc?: QrEccLevel;
    className?: string;
    /** Shown instead of the code when the value exceeds the maximum QR version. */
    tooLongText?: string;
};

export const QrCode: React.FC<QrCodeProps> = ({ value, size = 200, label, ecc = 'M', className, tooLongText = '地址过长，无法生成二维码' }) => {
    const matrix = useMemo(() => {
        try {
            return encodeQrMatrix(value, ecc);
        } catch {
            return null;
        }
    }, [value, ecc]);

    if (!matrix) {
        return (
            <div role="alert" className="w-fit rounded-lg border border-[var(--st-line)] px-3 py-2 text-xs text-[color:var(--st-t2)]">
                {tooLongText}
            </div>
        );
    }

    const quietZone = matrix.quietZone;
    const viewBoxSize = matrix.size + quietZone * 2;
    const segments: string[] = [];
    for (let row = 0; row < matrix.size; row += 1) {
        for (let col = 0; col < matrix.size; col += 1) {
            if (matrix.isDark(row, col)) {
                segments.push(`M${col + quietZone} ${row + quietZone}h1v1h-1z`);
            }
        }
    }

    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
            width={size}
            height={size}
            role="img"
            aria-label={label}
            data-qr-version={matrix.version}
            data-qr-size={matrix.size}
            shapeRendering="crispEdges"
            className={className}
            style={{ display: 'block', borderRadius: 8, backgroundColor: '#fff' }}
        >
            <rect width={viewBoxSize} height={viewBoxSize} fill="#fff" />
            <path d={segments.join('')} fill="#000" />
        </svg>
    );
};

export default QrCode;
