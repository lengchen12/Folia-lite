import { describe, expect, it } from 'vitest';
import type { LocalSong } from '@/types';
import { applyUploadedLocalLyrics } from '@/utils/lyrics/localLyricsUpload';

const buildLocalSong = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'local-1',
    fileName: '春日影.flac',
    fileSize: 1024,
    ...overrides,
} as LocalSong);

describe('applyUploadedLocalLyrics', () => {
    it('stores the uploaded lyrics and pins the source to local', () => {
        const updated = applyUploadedLocalLyrics(buildLocalSong(), {
            content: '[00:01.00]line',
            isTranslation: false,
            fileName: 'song.lrc',
        });

        expect(updated.hasLocalLyrics).toBe(true);
        expect(updated.localLyricsContent).toBe('[00:01.00]line');
        expect(updated.lyricsSource).toBe('local');
        expect(updated.localLyricsOrigin).toBe('upload');
    });

    it('stamps the moment the lyrics were written into the library', () => {
        // 元数据工作台靠这个时刻判断「之后内嵌/外挂又变过，逐字稿可能过期」。
        const before = Date.now();
        const updated = applyUploadedLocalLyrics(buildLocalSong(), {
            content: '[00:01.00]line',
            isTranslation: false,
            fileName: 'song.lrc',
        });

        expect(typeof updated.localLyricsIngestedAt).toBe('number');
        expect(updated.localLyricsIngestedAt).toBeGreaterThanOrEqual(before);
    });

    it('does not stamp a main-lyrics ingest time for a translation upload', () => {
        const updated = applyUploadedLocalLyrics(buildLocalSong(), {
            content: 'translation',
            isTranslation: true,
            fileName: 'song.t.lrc',
        });

        expect(updated.localLyricsIngestedAt).toBeUndefined();
    });

    it('keeps the explicit timed format of the uploaded file', () => {
        const updated = applyUploadedLocalLyrics(buildLocalSong(), {
            content: 'content',
            isTranslation: false,
            fileName: 'song.yrc',
        });

        expect(updated.localLyricsFormat).toBe('yrc');
    });

    it('switches a record left on the online source back to the uploaded file', () => {
        const updated = applyUploadedLocalLyrics(
            buildLocalSong({ lyricsSource: 'online', hasLocalLyrics: true, localLyricsContent: 'old' }),
            { content: 'new', isTranslation: false, fileName: 'song.lrc' },
        );

        expect(updated.localLyricsContent).toBe('new');
        expect(updated.lyricsSource).toBe('local');
    });

    it('adds a translation upload without claiming the song has main local lyrics', () => {
        const updated = applyUploadedLocalLyrics(buildLocalSong({ lyricsSource: 'online' }), {
            content: 'translation',
            isTranslation: true,
            fileName: 'song.t.lrc',
        });

        expect(updated.hasLocalTranslationLyrics).toBe(true);
        expect(updated.localTranslationLyricsContent).toBe('translation');
        expect(updated.localTranslationLyricsOrigin).toBe('upload');
        expect(updated.hasLocalLyrics).toBeUndefined();
        expect(updated.localLyricsOrigin).toBeUndefined();
        expect(updated.lyricsSource).toBe('online');
    });

    it('pins the source to local when a translation joins existing local lyrics', () => {
        const updated = applyUploadedLocalLyrics(
            buildLocalSong({ lyricsSource: 'online', hasLocalLyrics: true, localLyricsContent: 'main' }),
            { content: 'translation', isTranslation: true, fileName: 'song.t.lrc' },
        );

        expect(updated.lyricsSource).toBe('local');
    });

    it('does not mutate the source record', () => {
        const original = buildLocalSong({ lyricsSource: 'online' });
        applyUploadedLocalLyrics(original, { content: 'new', isTranslation: false, fileName: 'song.lrc' });

        expect(original.lyricsSource).toBe('online');
        expect(original.localLyricsContent).toBeUndefined();
    });

    it('moves an old sidecar slot into the mirror before the upload takes the slot', () => {
        // 老记录没有镜像字段、上传前也没重扫过：上传会把播放槽位从 sidecar 换成 upload，
        // 不给它补一次镜像，「外挂」这个身份就永久丢了。
        const updated = applyUploadedLocalLyrics(buildLocalSong({
            hasLocalLyrics: true,
            localLyricsContent: '[00:06.78]Lyrics by: Someone',
            localLyricsFormat: 'vtt',
            localLyricsOrigin: 'sidecar',
        }), {
            content: '[00:01.00]写回的逐字稿',
            isTranslation: false,
            fileName: 'song.fia',
        });

        expect(updated.hasLocalSidecarLyrics).toBe(true);
        expect(updated.localSidecarLyricsContent).toBe('[00:06.78]Lyrics by: Someone');
        expect(updated.localSidecarLyricsFormat).toBe('vtt');
        expect(updated.localLyricsContent).toBe('[00:01.00]写回的逐字稿');
        expect(updated.localLyricsOrigin).toBe('upload');
    });

    it('leaves an existing mirror alone when the playback slot is already an upload', () => {
        const updated = applyUploadedLocalLyrics(buildLocalSong({
            hasLocalLyrics: true,
            localLyricsContent: '上一版写回',
            localLyricsOrigin: 'upload',
            hasLocalSidecarLyrics: true,
            localSidecarLyricsContent: '[00:06.78]外挂',
            localSidecarLyricsFormat: 'vtt',
        }), {
            content: '这一版写回',
            isTranslation: false,
            fileName: 'song.fia',
        });

        expect(updated.localSidecarLyricsContent).toBe('[00:06.78]外挂');
        expect(updated.localSidecarLyricsFormat).toBe('vtt');
        expect(updated.localLyricsContent).toBe('这一版写回');
    });
});
