import { describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '../../../../src/types';
import {
    TRADITIONAL_TAG_SHARE,
    hanScriptShareOf,
    looksMojibake,
    looksTraditional,
} from '../../../../src/services/metadata/tagScript';
import { issuesOf } from '../../../../src/services/metadata/metadataWorkspace';

vi.mock('../../../../src/stores/useLyricSettingsStore', () => ({
    useLyricSettingsStore: { getState: () => ({ instrumentalGenres: [] }) },
}));

// src/services/metadata/tagScript.test.ts
// 两个判断都是启发式，所以测试钉的是「哪些形态必须命中、哪些绝不能误伤」：
// 乱码看三种被读坏的字节对，繁体看系统简繁映射生成的字表算出来的占比。

const TRADITIONAL = '這是一首關於愛情的歌，我們都記得那個夏天的風，後來誰也沒有再提起。';
const SIMPLIFIED = '这是一首关于爱情的歌，我们都记得那个夏天的风，后来谁也没有再提起。';

const song = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    fileName: 'a.flac',
    filePath: 'D:/music/a.flac',
    duration: 180_000,
    fileSize: 10_000_000,
    mimeType: 'audio/flac',
    addedAt: 1_700_000_000_000,
    title: '晴天',
    titleOrigin: 'import',
    releaseYear: 2003,
    importedMetadata: {
        title: '晴天',
        titleSource: 'embedded',
        artistNames: ['周杰伦'],
        albumName: '叶惠美',
        comment: '',
    },
    ...overrides,
} as unknown as LocalSong);

describe('looksMojibake', () => {
    it('catches the three byte-pair shapes', () => {
        expect(looksMojibake('锟斤拷锟斤拷')).toBe(true);
        expect(looksMojibake('\uFFFD\uFFFD')).toBe(true);
        expect(looksMojibake('Ã©tude')).toBe(true);
        expect(looksMojibake('â€™s')).toBe(true);
        expect(looksMojibake('æ˜ŸæœŸ')).toBe(true);
    });

    it('leaves real accents and CJK alone', () => {
        expect(looksMojibake('café')).toBe(false);
        expect(looksMojibake('Björk')).toBe(false);
        expect(looksMojibake('Straße')).toBe(false);
        expect(looksMojibake('周杰倫')).toBe(false);
        expect(looksMojibake('')).toBe(false);
    });
});

describe('hanScriptShareOf / looksTraditional', () => {
    it('counts only han characters in the denominator', () => {
        const { han, traditional, share } = hanScriptShareOf(`${TRADITIONAL} 2003 (Live)`);
        expect(han).toBe(30);
        expect(traditional).toBe(10);
        expect(share).toBeCloseTo(10 / 30, 5);
    });

    it('reports traditional text and stays quiet on simplified', () => {
        expect(looksTraditional(TRADITIONAL)).toBe(true);
        expect(looksTraditional(SIMPLIFIED)).toBe(false);
    });

    it('needs enough han characters before the ratio means anything', () => {
        expect(looksTraditional('這首歌')).toBe(false);
    });

    it('does not trip on characters that are shared in both scripts', () => {
        // 著 / 瞭 / 祇 会被系统折成别的字，但简体文本里同样常用，字表故意排除它们。
        expect(looksTraditional('这张专辑是著名作曲家的代表作，显著地影响了后来的音乐。')).toBe(false);
    });

    it('threshold sits at ten percent', () => {
        expect(TRADITIONAL_TAG_SHARE).toBe(0.1);
    });
});

describe('issuesOf: tag script', () => {
    it('flags mojibake in the title or artists', () => {
        expect(issuesOf(song({ title: 'æ™´å¤©' }))).toContain('mojibake-tags');
        expect(issuesOf(song({ importedMetadata: { ...song().importedMetadata, artistNames: ['å‘¨æ°ä¼¦'] } })))
            .toContain('mojibake-tags');
        expect(issuesOf(song())).not.toContain('mojibake-tags');
    });

    it('flags traditional tags together with the lyrics', () => {
        expect(issuesOf(song({ title: '晴天', localLyricsOrigin: 'upload', localLyricsContent: TRADITIONAL })))
            .toContain('traditional-tags');
        expect(issuesOf(song({ title: '晴天', localLyricsOrigin: 'upload', localLyricsContent: SIMPLIFIED })))
            .not.toContain('traditional-tags');
    });
});
