import { describe, expect, it } from 'vitest';
import path from 'node:path';
import type * as NodeFs from 'node:fs';
import { LOCAL_PATH_KIND, resolveLocalPathSource, resolveLocalPathUrl, toFileUrl } from '../../../electron/hifi/localPathSource.cjs';

// 只实现被测代码用到的那一个方法；用断言而不是 mock 整个 fs 类型。
const asFs = (partial: { statSync: (target: string) => { isFile: () => boolean; size: number } }) => partial as unknown as typeof NodeFs;

const fakeFs = (files: Record<string, { size: number }>) => asFs({
    statSync: (target: string) => {
        const found = files[target];
        if (!found) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return { isFile: () => true, size: found.size };
    },
});

const dirFs = (dirs: string[]) => asFs({
    statSync: (target: string) => {
        if (dirs.includes(target)) return { isFile: () => false, size: 0 };
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    },
});

describe('resolveLocalPathSource', () => {
    it('accepts an absolute path to a real file and reports its size', () => {
        const filePath = path.join('D:', 'Music', 'a.flac');
        const resolved = resolveLocalPathSource(
            { kind: LOCAL_PATH_KIND, filePath },
            { fs: fakeFs({ [filePath]: { size: 30233938 } }) },
        );
        expect(resolved).toMatchObject({ filePath, size: 30233938, fileName: 'a.flac' });
    });

    it('rejects a relative path: its meaning would depend on the working directory', () => {
        const resolved = resolveLocalPathSource(
            { kind: LOCAL_PATH_KIND, filePath: path.join('Artist', 'Album', 'a.flac') },
            { fs: fakeFs({ [path.join('Artist', 'Album', 'a.flac')]: { size: 1 } }) },
        );
        expect(resolved).toBeNull();
    });

    it('rejects a path that no longer exists, so the caller can fall back to the byte bridge', () => {
        const resolved = resolveLocalPathSource(
            { kind: LOCAL_PATH_KIND, filePath: path.join('D:', 'Music', 'gone.flac') },
            { fs: fakeFs({}) },
        );
        expect(resolved).toBeNull();
    });

    it('rejects a directory', () => {
        const filePath = path.join('D:', 'Music');
        expect(resolveLocalPathSource({ kind: LOCAL_PATH_KIND, filePath }, { fs: dirFs([filePath]) })).toBeNull();
    });

    it('rejects the wrong kind, an empty path and an oversized path', () => {
        const fs = fakeFs({ [path.join('D:', 'a.flac')]: { size: 1 } });
        expect(resolveLocalPathSource({ kind: 'local', filePath: path.join('D:', 'a.flac') }, { fs })).toBeNull();
        expect(resolveLocalPathSource({ kind: LOCAL_PATH_KIND, filePath: '' }, { fs })).toBeNull();
        expect(resolveLocalPathSource({ kind: LOCAL_PATH_KIND, filePath: `D:\\${'x'.repeat(5000)}.flac` }, { fs })).toBeNull();
        expect(resolveLocalPathSource(null, { fs })).toBeNull();
    });
});

describe('toFileUrl', () => {
    it('escapes spaces, hashes and non-ascii so mpv reads the right file', () => {
        const url = toFileUrl(path.join('D:', 'Music', 'A B#1', '晴天.flac'));
        expect(url.startsWith('file:///D:/')).toBe(true);
        expect(url).not.toContain(' ');
        expect(url).not.toContain('#');
        expect(decodeURIComponent(url)).toContain('晴天.flac');
    });

    it('round-trips through resolveLocalPathUrl', () => {
        const filePath = path.join('D:', 'Music', 'x.flac');
        const resolved = resolveLocalPathUrl(
            { kind: LOCAL_PATH_KIND, filePath },
            { fs: fakeFs({ [filePath]: { size: 7 } }) },
        );
        expect(resolved).toMatchObject({ size: 7, fileName: 'x.flac' });
        expect(resolved?.url.startsWith('file:///')).toBe(true);
    });
});
