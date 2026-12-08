import type { Page } from '@playwright/test';

// 纯本地播放要真的能拿到音频：`playSong` 在 `<audio>` 起不来时返回 false，播放核会按「文件坏了」
// 直接 `queueRef.current.next()`（src/player/usePlayerCore.ts:107-110），队列就少一首、正在播放也偏一位。
// e2e 里的本地曲目没有真实文件，`getAudioFromLocalSong` 会走 `getAccessibleFileHandle`
// （src/services/localMusicService.ts:1396-1409）：它先看模块内的 fileHandleMap，其次才看 song.fileHandle。
// 这条 helper 给每首歌塞一个只存在于内存里的 file handle 并调一次 `getAudioFromLocalSong`，
// 把 handle 记进那张 map——之后从 IndexedDB 读回来的记录即使不带 handle，也能按 songId 命中。
// 只在页面里改测试数据，不碰任何产品分支。
const PRIME_LOCAL_AUDIO = async (songIds: string[]) => {
    const dbModulePath = '/src/services/db.ts';
    const serviceModulePath = '/src/services/localMusicService.ts';
    const { getLocalSong } = await import(dbModulePath);
    const { getAudioFromLocalSong } = await import(serviceModulePath);

    for (const songId of songIds) {
        const song = await getLocalSong(songId);
        if (!song) {
            throw new Error(`primeLocalAudio: no local song ${songId}`);
        }
        const handle = {
            kind: 'file' as const,
            name: song.fileName,
            async getFile() {
                // 44 字节的 wav 头加一小段静音，足够让浏览器造出一个 blob URL。
                const bytes = new Uint8Array(64);
                bytes.set([82, 73, 70, 70, 56, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32], 0);
                return new File([bytes], song.fileName, { type: 'audio/wav' });
            },
        };
        const url = await getAudioFromLocalSong({ ...song, fileHandle: handle as unknown as FileSystemFileHandle });
        if (!url) {
            throw new Error(`primeLocalAudio: could not mint audio for ${songId}`);
        }
    }
};

export async function primeLocalAudio(page: Page, songIds: string[]) {
    await page.evaluate(PRIME_LOCAL_AUDIO, songIds);
}
