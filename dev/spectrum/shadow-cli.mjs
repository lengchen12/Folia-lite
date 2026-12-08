#!/usr/bin/env node
// M3-25 S1 harness: one song in, one .frames file out.
//
//   node dev/spectrum/shadow-cli.mjs --file "D:\音乐\歌.flac" [--out out.frames]
//        [--mpv "C:\path\mpv.exe"] [--keep-pcm] [--duration-ms 274091]
//
// Prints a JSON summary so the numbers can be checked without a UI. The PCM
// temp file is deleted unless --keep-pcm is passed.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const analysis = require('../../electron/spectrum/analysis.cjs');
const sidecar = require('../../electron/spectrum/sidecar.cjs');

function argValue(name) {
    const index = process.argv.indexOf(name);
    if (index === -1) return null;
    return process.argv[index + 1] ?? null;
}

function hasFlag(name) {
    return process.argv.includes(name);
}

function fail(message) {
    console.error(`shadow-cli: ${message}`);
    process.exit(2);
}

const file = argValue('--file');
if (!file) fail('--file is required');
const absolute = path.resolve(file);
if (!fs.existsSync(absolute)) fail(`file not found: ${absolute}`);

const mpv = argValue('--mpv') ?? undefined;
const keepPcm = hasFlag('--keep-pcm');
const expectedDurationMs = argValue('--duration-ms') ? Number(argValue('--duration-ms')) : undefined;
const durationFromName = (() => {
    const value = Number(argValue('--duration-ms'));
    return Number.isFinite(value) && value > 0 ? value : expectedDurationMs;
})();

const defaultOut = path.join(process.cwd(), '.tmp', 'spectrum', `${path.parse(absolute).name}.frames`);
const out = path.resolve(argValue('--out') ?? defaultOut);
fs.mkdirSync(path.dirname(out), { recursive: true });

const started = Date.now();
let decode = null;
try {
    decode = await sidecar.decodeToPcm({
        file: absolute,
        mpvPath: mpv,
        expectedDurationMs: durationFromName,
        onProgress: null,
    });

    const analyzeStart = Date.now();
    const pcm = fs.readFileSync(decode.pcmPath);
    const analyzed = analysis.analyzePcmBuffer(pcm);
    const analyzeMs = Date.now() - analyzeStart;

    const encoded = analysis.encodeFrames(analyzed);
    fs.writeFileSync(out, encoded);

    const checksum = (() => {
        const parsed = analysis.parseFramesFile(fs.readFileSync(out));
        const middle = Math.floor(parsed.header.frameCount / 2);
        const sampleBars = index => {
            const { bars } = analysis.frameAt(parsed.frames, index, parsed.header.bandCount, parsed.header.aggregateCount, parsed.header.barCount);
            // Every 12th bar is enough to eyeball the shape in the JSON.
            return Array.from({ length: 6 }, (_, slot) => bars[slot * 12]);
        };
        return {
            header: parsed.header,
            frameBytes: parsed.frames.length,
            firstFrame: Array.from(analysis.frameAt(parsed.frames, 0).aggregates),
            middleFrame: Array.from(analysis.frameAt(parsed.frames, middle).aggregates),
            lastFrame: Array.from(analysis.frameAt(parsed.frames, parsed.header.frameCount - 1).aggregates),
            firstBars: sampleBars(0),
            middleBars: sampleBars(middle),
        };
    })();

    const fps = analyzed.durationMs > 0 ? analyzed.frameCount / (analyzed.durationMs / 1000) : 0;
    console.log(
        JSON.stringify(
            {
                file: absolute,
                out,
                mpv: decode.mpv,
                pcmBytes: decode.pcmBytes,
                pcmDurationMs: decode.durationMs,
                decodeMs: decode.elapsedMs,
                analyzeMs,
                totalMs: Date.now() - started,
                decodeSpeedup: decode.durationMs / Math.max(1, decode.elapsedMs),
                frames: analyzed.frameCount,
                bytesPerFrame: analysis.FRAME_BYTES,
                framesFileBytes: encoded.length,
                framesPerSecond: Number(fps.toFixed(2)),
                megabytesPerHour: Number(((encoded.length / (analyzed.durationMs / 1000)) * 3600 / 1024 / 1024).toFixed(2)),
                output: checksum,
                keptPcm: keepPcm ? decode.pcmPath : null,
            },
            null,
            2,
        ),
    );
} finally {
    if (decode && !keepPcm) decode.cleanup();
}
