import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const analysis = require('../../../electron/spectrum/analysis.cjs');
const cacheModule = require('../../../electron/spectrum/cache.cjs');

const created: string[] = [];

function tempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-spectrum-cache-'));
    created.push(dir);
    return dir;
}

afterEach(() => {
    while (created.length > 0) {
        const dir = created.pop();
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
});

function framesBuffer(seconds = 0.5) {
    const samples = new Float32Array(analysis.SAMPLE_RATE * seconds);
    for (let i = 0; i < samples.length; i += 1) samples[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / analysis.SAMPLE_RATE);
    return analysis.encodeFrames(analysis.analyzeSamples(samples));
}

describe('spectrum cache key', () => {
    it('is stable for the same signature and parameters', () => {
        const a = cacheModule.cacheKeyFor({ fileSignature: 'D:/m/a.flac::1234::99' });
        const b = cacheModule.cacheKeyFor({ fileSignature: 'D:/m/a.flac::1234::99' });
        expect(a).toBe(b);
        expect(a).toMatch(/^[0-9a-f]{40}$/);
    });

    it('changes when the signature or the algorithm version changes', () => {
        const base = cacheModule.cacheKeyFor({ fileSignature: 'D:/m/a.flac::1234::99' });
        expect(cacheModule.cacheKeyFor({ fileSignature: 'D:/m/a.flac::1235::99' })).not.toBe(base);
        expect(cacheModule.cacheKeyFor({ fileSignature: 'D:/m/a.flac::1234::99', algorithmVersion: 2 })).not.toBe(base);
    });

    it('refuses an empty signature and a non-hex key', () => {
        expect(() => cacheModule.cacheKeyFor({ fileSignature: '  ' })).toThrow(/signature/);
        expect(() => cacheModule.cacheFilePath('D:/tmp', '../../etc/passwd')).toThrow(/bad key/);
    });
});

describe('spectrum cache store', () => {
    it('writes atomically, reads back, and reports stats', () => {
        const dir = tempDir();
        const cache = cacheModule.createSpectrumCache({ dir });
        const key = cache.keyFor({ fileSignature: 'sig-1' });
        const buffer = framesBuffer();
        cache.write(key, buffer);

        expect(cache.has(key)).toBe(true);
        const read = cache.read(key);
        expect(read?.length).toBe(buffer.length);
        // No temp file survives a successful write.
        expect(fs.readdirSync(dir).filter(name => name.includes('.incoming-'))).toEqual([]);

        const stats = cache.stats();
        expect(stats.files).toBe(1);
        expect(stats.bytes).toBe(buffer.length);
        expect(stats.maxBytes).toBe(cacheModule.DEFAULT_MAX_BYTES);
    });

    it('deletes a corrupt file instead of returning it', () => {
        const dir = tempDir();
        const cache = cacheModule.createSpectrumCache({ dir });
        const key = cache.keyFor({ fileSignature: 'sig-2' });
        const target = cache.pathFor(key);
        fs.writeFileSync(target, Buffer.from('not a frames file'));

        expect(cache.read(key)).toBeNull();
        expect(fs.existsSync(target)).toBe(false);
    });

    it('refuses to write a buffer that is not a frames file', () => {
        const dir = tempDir();
        const cache = cacheModule.createSpectrumCache({ dir });
        expect(() => cache.write(cache.keyFor({ fileSignature: 'sig-3' }), Buffer.from('nope'))).toThrow();
        expect(fs.readdirSync(dir)).toEqual([]);
    });

    it('prunes the oldest strips until the byte budget fits', async () => {
        const dir = tempDir();
        const buffer = framesBuffer(0.5);
        const cache = cacheModule.createSpectrumCache({ dir, maxBytes: buffer.length * 2 });
        const keys = ['a', 'b', 'c'].map(signature => cache.keyFor({ fileSignature: signature }));

        for (const key of keys) {
            cache.write(key, buffer);
            // ISO-ish spacing: the LRU order is mtime, and a fast loop can land on the same tick.
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        expect(cache.stats().files).toBe(3);

        const pruned = cache.prune();
        const stats = cache.stats();
        expect(stats.files).toBe(2);
        expect(stats.bytes).toBeLessThanOrEqual(buffer.length * 2);
        expect(pruned.removed).toHaveLength(1);
        // The oldest write is the one that went.
        expect(cache.has(keys[0])).toBe(false);
        expect(cache.has(keys[2])).toBe(true);
    });

    it('removes stale incoming files left by a crash', async () => {
        const dir = tempDir();
        const cache = cacheModule.createSpectrumCache({ dir });
        const stale = path.join(dir, `deadbeef${cacheModule.FILE_SUFFIX}.incoming-1-1`);
        fs.writeFileSync(stale, Buffer.from('half'));
        const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
        fs.utimesSync(stale, old, old);

        cache.prune();
        expect(fs.existsSync(stale)).toBe(false);
    });

    it('clears every strip and the leftovers, and reports what it freed', () => {
        const dir = tempDir();
        const cache = cacheModule.createSpectrumCache({ dir });
        const buffer = framesBuffer();
        cache.write(cacheModule.cacheKeyFor({ fileSignature: 'a' }), buffer);
        cache.write(cacheModule.cacheKeyFor({ fileSignature: 'b' }), buffer);
        fs.writeFileSync(path.join(dir, `deadbeef${cacheModule.FILE_SUFFIX}.incoming-9-9`), Buffer.from('half'));

        const cleared = cache.clearAll();
        expect(cleared.removed).toBe(3);
        expect(cleared.bytes).toBe(buffer.length * 2 + 4);
        expect(cache.stats().files).toBe(0);
        expect(fs.readdirSync(dir)).toEqual([]);
    });
});
