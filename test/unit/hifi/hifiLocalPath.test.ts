import { describe, expect, it } from 'vitest';
import { localPathSourceFor } from '@/services/hifi/hifiLocalPath';
import type { LocalSong } from '@/types';

const song = (filePath: string) => ({ filePath }) as Pick<LocalSong, 'filePath'>;

describe('localPathSourceFor', () => {
    it('returns a path source for a Windows absolute path', () => {
        expect(localPathSourceFor(song('D:\\Music\\Beyond\\a.flac'))).toEqual({
            kind: 'local-path',
            filePath: 'D:\\Music\\Beyond\\a.flac',
        });
    });

    it('accepts forward slashes and POSIX paths', () => {
        expect(localPathSourceFor(song('D:/Music/a.flac'))?.kind).toBe('local-path');
        expect(localPathSourceFor(song('/home/me/a.flac'))?.kind).toBe('local-path');
        expect(localPathSourceFor(song('\\\\server\\share\\a.flac'))?.kind).toBe('local-path');
    });

    it('refuses a library-relative path so the caller keeps using the byte bridge', () => {
        expect(localPathSourceFor(song('Artist/Album/a.flac'))).toBeNull();
    });

    it('refuses empty, missing and oversized paths', () => {
        expect(localPathSourceFor(song(''))).toBeNull();
        expect(localPathSourceFor(null)).toBeNull();
        expect(localPathSourceFor(undefined)).toBeNull();
        expect(localPathSourceFor(song(`D:\\${'x'.repeat(5000)}.flac`))).toBeNull();
    });
});
