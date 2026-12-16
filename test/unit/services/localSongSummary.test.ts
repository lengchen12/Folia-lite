import { describe, expect, it } from 'vitest';
import { stripSongPayloads } from '../../../src/services/localSongSummary';
import type { LocalSong } from '../../../src/types';

// test/unit/services/localSongSummary.test.ts
// 首屏摘要不携带歌词正文与内嵌封面：stripSongPayloads 返回浅拷贝并去掉重载荷字段，
// 原对象保持不变（调用方还要用整行）。

const heavySong = {
    id: 'local-1',
    title: 'Lighthouse',
    filePath: '/music/lighthouse.flac',
    localLyricsContent: '原始歌词',
    localSidecarLyricsContent: '旁边歌词',
    localTranslationLyricsContent: 'translation',
    embeddedLyricsContent: '内嵌歌词',
    embeddedTranslationLyricsContent: 'embedded translation',
    embeddedCover: { data: 'cover' },
    localCoverAssetId: 'cover-1',
} as unknown as LocalSong;

describe('stripSongPayloads', () => {
    it('drops every lyric payload and the embedded cover while keeping the row fields', () => {
        const summary = stripSongPayloads(heavySong);
        expect(summary).not.toBe(heavySong);
        expect(summary).toMatchObject({
            id: 'local-1',
            title: 'Lighthouse',
            filePath: '/music/lighthouse.flac',
            localCoverAssetId: 'cover-1',
        });
        for (const key of [
            'localLyricsContent',
            'localSidecarLyricsContent',
            'localTranslationLyricsContent',
            'embeddedLyricsContent',
            'embeddedTranslationLyricsContent',
            'embeddedCover',
        ]) {
            expect(summary).not.toHaveProperty(key);
        }
    });

    it('leaves the original song untouched', () => {
        stripSongPayloads(heavySong);
        expect(heavySong).toMatchObject({
            localLyricsContent: '原始歌词',
            localSidecarLyricsContent: '旁边歌词',
            localTranslationLyricsContent: 'translation',
            embeddedLyricsContent: '内嵌歌词',
            embeddedTranslationLyricsContent: 'embedded translation',
            embeddedCover: { data: 'cover' },
        });
    });

    it('is fine on a song that carries no payloads at all', () => {
        const light = { id: 'local-2', title: 'Quiet' } as unknown as LocalSong;
        expect(stripSongPayloads(light)).toEqual({ id: 'local-2', title: 'Quiet' });
    });
});
