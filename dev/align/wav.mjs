// Minimal RIFF/WAVE reader + writer for the probe. PCM 16-bit only (all our fixtures are that).
import { readFileSync, writeFileSync } from 'node:fs';

export function readWav(path) {
    const buf = readFileSync(path);
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
        throw new Error(`not a RIFF/WAVE file: ${path}`);
    }
    let offset = 12;
    const chunks = [];
    let fmt = null;
    let data = null;
    while (offset + 8 <= buf.length) {
        const id = buf.toString('ascii', offset, offset + 4);
        const size = buf.readUInt32LE(offset + 4);
        const body = offset + 8;
        chunks.push({ id, size, at: body });
        if (id === 'fmt ') {
            fmt = {
                formatTag: buf.readUInt16LE(body),
                channels: buf.readUInt16LE(body + 2),
                sampleRate: buf.readUInt32LE(body + 4),
                byteRate: buf.readUInt32LE(body + 8),
                blockAlign: buf.readUInt16LE(body + 10),
                bitsPerSample: buf.readUInt16LE(body + 14),
            };
        } else if (id === 'data') {
            data = { at: body, size };
        }
        offset = body + size + (size % 2); // chunk padding
    }
    if (!fmt || !data) throw new Error(`missing fmt/data chunk: ${path}`);
    const n = Math.floor(data.size / 2);
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) samples[i] = buf.readInt16LE(data.at + i * 2) / 32768;
    return { ...fmt, samples, durationSec: n / fmt.sampleRate, chunks: chunks.map((c) => `${c.id}:${c.size}`) };
}

export function writeWav(path, samples, sampleRate) {
    const n = samples.length;
    const buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write('WAVE', 8, 'ascii');
    buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20); // PCM
    buf.writeUInt16LE(1, 22); // mono
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) {
        const v = Math.max(-1, Math.min(1, samples[i]));
        buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
    }
    writeFileSync(path, buf);
}

/** Resample by linear interpolation. Fine for a probe; the product would resample once with a proper filter. */
export function resampleLinear(samples, from, to) {
    if (from === to) return samples;
    const ratio = from / to;
    const n = Math.floor(samples.length / ratio);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const x = i * ratio;
        const i0 = Math.floor(x);
        const i1 = Math.min(i0 + 1, samples.length - 1);
        const f = x - i0;
        out[i] = samples[i0] * (1 - f) + samples[i1] * f;
    }
    return out;
}
