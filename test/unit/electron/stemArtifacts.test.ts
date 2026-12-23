import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
    canonicalStemFileName,
    listStemArtifacts,
    saveStemArtifact,
} = require('../../../electron/stemArtifacts.cjs');

const roots: string[] = [];
const makeRoot = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-stems-'));
    roots.push(root);
    return root;
};

afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('stem artifacts', () => {
    it('strips the vocal percentage from the canonical file name', () => {
        expect(canonicalStemFileName('陈奕迅 - 歌手 - instrumental (vocals 25%).wav')).toBe('陈奕迅 - 歌手 - instrumental.wav');
        expect(canonicalStemFileName('a/b:c.wav')).toBe('a_b_c.wav');
    });

    it('keeps one WAV per song and overwrites it on every save', async () => {
        const root = makeRoot();
        const first = await saveStemArtifact(root, Buffer.from('old'), '陈奕迅 - 歌手 - instrumental (vocals 25%).wav', 'song-1');
        const second = await saveStemArtifact(root, Buffer.from('new'), '陈奕迅 - 歌手 - instrumental.wav', 'song-1');
        expect(first.path).toBe(second.path);
        expect(fs.readdirSync(path.dirname(second.path))).toEqual(['陈奕迅 - 歌手 - instrumental.wav']);
        expect(fs.readFileSync(second.path, 'utf8')).toBe('new');
        expect(await listStemArtifacts(root, ['song-1'])).toEqual({
            'song-1': [{ path: second.path, name: '陈奕迅 - 歌手 - instrumental.wav', bytes: 3 }],
        });
    });

    it('deletes legacy hash-sharded instrumentals and all but one WAV in a per-song folder', async () => {
        const root = makeRoot();
        const legacy = path.join(root, 'ab');
        fs.mkdirSync(legacy, { recursive: true });
        fs.writeFileSync(path.join(legacy, 'a'.repeat(64) + '.wav'), 'legacy');
        fs.writeFileSync(path.join(legacy, 'keep.txt'), 'not ours');

        const songDir = path.join(root, 'by-song', 'song-1');
        fs.mkdirSync(songDir, { recursive: true });
        fs.writeFileSync(path.join(songDir, '歌 - instrumental (vocals 25%).wav'), 'old');
        fs.writeFileSync(path.join(songDir, '歌 - instrumental (vocals 75%).wav'), 'old');

        const listed = await listStemArtifacts(root, ['song-1']);
        expect(fs.existsSync(path.join(legacy, 'a'.repeat(64) + '.wav'))).toBe(false);
        expect(fs.existsSync(path.join(legacy, 'keep.txt'))).toBe(true);
        expect(fs.readdirSync(songDir)).toEqual(['歌 - instrumental.wav']);
        expect(listed['song-1']).toEqual([{ path: path.join(songDir, '歌 - instrumental.wav'), name: '歌 - instrumental.wav', bytes: 3 }]);
    });
});
