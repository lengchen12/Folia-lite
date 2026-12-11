import { describe, expect, it } from 'vitest';
import type { LocalSong } from '@/types';
import { readLocalSongLyricInventory } from '@/utils/lyrics/localSongLyricInventory';

// test/unit/lyrics/localSongLyricInventory.test.ts
// 一首歌可以同时有内嵌 / 外挂 / 曲库写回三种歌词。播放槽位只有一个，所以「外挂」必须靠
// `localSidecarLyrics*` 镜像独立记账；这里钉住三种来源互不排斥，以及老记录（没有镜像字段）
// 的回落口径——上传过的老行仍然要能被认成「有外挂」，不能靠一次性迁移改库。

const buildSong = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    fileName: 'My Heart Will Go On.flac',
    fileSize: 1024,
    ...overrides,
} as LocalSong);

describe('readLocalSongLyricInventory', () => {
    it('reports no source for a bare record', () => {
        expect(readLocalSongLyricInventory(buildSong())).toEqual({});
    });

    it('keeps the sidecar mirror visible after an upload takes the playback slot', () => {
        const inventory = readLocalSongLyricInventory(buildSong({
            hasLocalSidecarLyrics: true,
            localSidecarLyricsContent: '[00:06.78]Lyrics by: Someone',
            localSidecarLyricsFormat: 'vtt',
            hasLocalLyrics: true,
            localLyricsContent: '[00:01.00]上传的逐字稿',
            localLyricsFormat: 'yrc',
            localLyricsOrigin: 'upload',
        }));

        expect(inventory.sidecar).toEqual({
            content: '[00:06.78]Lyrics by: Someone',
            format: 'vtt',
            translation: undefined,
        });
        expect(inventory.system).toEqual({
            content: '[00:01.00]上传的逐字稿',
            format: 'yrc',
            translation: undefined,
        });
    });

    it('counts a sidecar-origin playback slot as library lyrics too', () => {
        const inventory = readLocalSongLyricInventory(buildSong({
            hasLocalLyrics: true,
            localLyricsContent: '[00:01.00]外挂',
            localLyricsFormat: 'vtt',
            localLyricsOrigin: 'sidecar',
            localTranslationLyricsContent: '[00:01.00]译文',
        }));

        // 正文就在库里：外挂那一格说明「音频旁边也有」，库这一格说明「这份正文存住了」。
        expect(inventory.sidecar).toMatchObject({
            content: '[00:01.00]外挂',
            format: 'vtt',
            translation: '[00:01.00]译文',
        });
        expect(inventory.system).toMatchObject({
            content: '[00:01.00]外挂',
            format: 'vtt',
            translation: '[00:01.00]译文',
        });
    });

    it('treats a record with no origin and a payload as library lyrics (the old metadata rule)', () => {
        const inventory = readLocalSongLyricInventory(buildSong({
            hasLocalLyrics: true,
            localLyricsContent: '[00:01.00]旧库',
        }));

        expect(inventory.system).toMatchObject({ content: '[00:01.00]旧库' });
        expect(inventory.sidecar).toBeUndefined();
    });

    it('keeps a flagged embedded source with a stripped payload visible for the repair path', () => {
        const inventory = readLocalSongLyricInventory(buildSong({
            hasEmbeddedLyrics: true,
            embeddedLyricsContent: undefined,
        }));

        expect(inventory.embedded).toEqual({ content: undefined, translation: undefined });
    });

    it('reports all three when all three exist', () => {
        const inventory = readLocalSongLyricInventory(buildSong({
            hasEmbeddedLyrics: true,
            embeddedLyricsContent: '[00:01.00]内嵌',
            hasLocalSidecarLyrics: true,
            localSidecarLyricsContent: '[00:02.00]外挂',
            hasLocalLyrics: true,
            localLyricsContent: '[00:03.00]写回',
            localLyricsOrigin: 'upload',
        }));

        expect(Object.keys(inventory).sort()).toEqual(['embedded', 'sidecar', 'system']);
    });
});
