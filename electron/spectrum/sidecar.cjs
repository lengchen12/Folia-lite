'use strict';

// Runs a second, throwaway mpv next to the playback engine to decode one file
// into raw PCM. The PCM AO is "untimed": mpv decodes as fast as it can, writes
// the samples, and exits without ever opening an audio device. That property is
// the whole reason the shadow spectrum does not have to touch the playing mpv.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PCM_SAMPLE_RATE = 44100;
const PCM_CHANNELS = 1;
const PCM_BYTES_PER_SAMPLE = 2;
const PCM_BYTES_PER_SECOND = PCM_SAMPLE_RATE * PCM_CHANNELS * PCM_BYTES_PER_SAMPLE;

const DEFAULT_TIMEOUT_MS = 120000;
const MIN_PCM_BYTES = 4096;
const STDERR_LIMIT = 8192;

function decodeArgs(file, pcmPath, { sampleRate = PCM_SAMPLE_RATE, channels = PCM_CHANNELS, endSeconds } = {}) {
    const args = [
        '--no-config',
        '--vo=null',
        '--audio-display=no',
        '--ao=pcm',
        `--ao-pcm-file=${pcmPath}`,
        '--ao-pcm-waveheader=no',
        `--audio-samplerate=${sampleRate}`,
        `--audio-channels=${channels === 1 ? 'mono' : channels}`,
        '--audio-format=s16',
        '--really-quiet',
    ];
    if (typeof endSeconds === 'number' && Number.isFinite(endSeconds)) {
        args.push(`--end=${Math.max(0, endSeconds).toFixed(3)}`);
    }
    args.push(file);
    return args;
}

// The CLI may be pointed at an installed mpv; in-app callers pass the path the
// HiFi runtime already resolved. Never downloads anything here.
function resolveMpvExecutable({ manualPath, env = process.env } = {}) {
    if (manualPath && String(manualPath).trim()) return String(manualPath).trim();
    if (env.FOLIA_MPV_PATH && env.FOLIA_MPV_PATH.trim()) return env.FOLIA_MPV_PATH.trim();
    return 'mpv';
}

function makeTempDir(tempRoot) {
    const root = tempRoot || os.tmpdir();
    fs.mkdirSync(root, { recursive: true });
    return fs.mkdtempSync(path.join(root, 'folia-spectrum-'));
}

function killQuietly(child) {
    if (!child || child.exitCode !== null) return;
    try {
        child.kill();
    } catch {
    // the process is already gone; nothing to do
    }
}

// Decodes `file` into a temporary PCM file and returns its path plus the facts
// the caller needs to trust it. The caller owns cleanup(): the PCM is deleted
// after analysis, never kept as a copy of the user's audio.
function decodeToPcm({
    file,
    mpvPath,
    sampleRate = PCM_SAMPLE_RATE,
    channels = PCM_CHANNELS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    expectedDurationMs,
    signal,
    tempRoot,
} = {}) {
    if (!file) throw new Error('a file is required');
    const absolute = path.resolve(file);
    if (!fs.existsSync(absolute)) throw new Error(`file not found: ${absolute}`);
    const executable = resolveMpvExecutable({ manualPath: mpvPath });
    const tempDir = makeTempDir(tempRoot);
    const pcmPath = path.join(tempDir, 'audio.pcm');
    const started = Date.now();

    const cleanup = () => {
        try {
            fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {
            // a leftover temp directory is harmless; the OS cleans it up eventually
        }
    };

    return new Promise((resolve, reject) => {
        const args = decodeArgs(absolute, pcmPath, { sampleRate, channels });
        let stderr = '';
        let settled = false;
        let timer = null;
        let child;

        const fail = (error, code) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onAbort);
            killQuietly(child);
            cleanup();
            if (code) error.code = code;
            reject(error);
        };

        const succeed = () => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onAbort);

            let bytes;
            try {
                bytes = fs.statSync(pcmPath).size;
            } catch {
                fail(new Error('mpv produced no PCM file'));
                return;
            }
            if (bytes < MIN_PCM_BYTES) {
                fail(new Error(`mpv produced only ${bytes} PCM bytes`));
                return;
            }
            const durationMs = Math.round((bytes / PCM_BYTES_PER_SECOND) * 1000);
            if (typeof expectedDurationMs === 'number' && expectedDurationMs > 0) {
                const tolerance = Math.max(1000, expectedDurationMs * 0.03);
                if (Math.abs(durationMs - expectedDurationMs) > tolerance) {
                    fail(new Error(`PCM is ${durationMs} ms but the track claims ${expectedDurationMs} ms`));
                    return;
                }
            }
            resolve({
                file: absolute,
                mpv: executable,
                pcmPath,
                pcmBytes: bytes,
                sampleRate,
                channels,
                durationMs,
                elapsedMs: Date.now() - started,
                tempDir,
                stderr,
                cleanup,
            });
        };

        const onAbort = () => fail(new Error('spectrum decode was cancelled'), 'aborted');
        if (signal) {
            if (signal.aborted) {
                cleanup();
                reject(Object.assign(new Error('spectrum decode was cancelled'), { code: 'aborted' }));
                return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
        }

        try {
            child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        } catch (error) {
            fail(new Error(`could not start ${executable}: ${error.message}`), 'spawn');
            return;
        }

        if (timeoutMs > 0) {
            timer = setTimeout(() => fail(new Error(`mpv did not finish in ${timeoutMs} ms`), 'timeout'), timeoutMs);
        }

        child.stderr.on('data', (chunk) => {
            stderr = (stderr + chunk.toString()).slice(-STDERR_LIMIT);
        });
        child.on('error', (error) => fail(new Error(`could not start ${executable}: ${error.message}`), 'spawn'));
        child.on('close', (code) => {
            if (code !== 0) {
                fail(new Error(`mpv exited with ${code}: ${stderr.split('\n').slice(-4).join(' | ')}`), 'exit');
                return;
            }
            succeed();
        });
    });
}

module.exports = {
    PCM_SAMPLE_RATE,
    PCM_CHANNELS,
    PCM_BYTES_PER_SECOND,
    DEFAULT_TIMEOUT_MS,
    MIN_PCM_BYTES,
    decodeArgs,
    resolveMpvExecutable,
    decodeToPcm,
};
