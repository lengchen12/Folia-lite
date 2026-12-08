import { getLocalSong, saveLocalSong } from '../db';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../localMusicService';
import { applyUploadedLocalLyrics } from '../../utils/lyrics/localLyricsUpload';
import { deleteLyricsDraft, getLyricsDraft, readAllLyricsDrafts } from './lyricsDraft';
import { resolveLocalSongLyrics } from '../../utils/lyrics/localSongLyrics';
import {
    buildFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../utils/lyrics/foliaLyricDocument';
import type { LyricsDraft } from './lyricsDraftModel';
import type { SongResult } from '../../types';

// src/services/lyrics/lyricsDraftActions.ts
// 草稿的「接受」与列表查询。D1 的两处面板行在拿到 SongResult 时直接回填；工作台只有 songId，
// 所以这里自己走「读本地记录 → 套上歌词 → 存回 → 删草稿」，与按钮那条路落点相同。

export type DraftRow = {
    draft: LyricsDraft;
    title: string;
    artist: string;
    missing: boolean;
};

/** One workspace view's lyrics, plus where they came from: a pending draft or the library. */
export type WorkspaceLyrics = {
    fia: string;
    fromDraft: boolean;
    draft: LyricsDraft | null;
};

const titleOf = (song: SongResult | undefined): { title: string; artist: string } => {
    const fallback = { title: '', artist: '' };
    if (!song) return fallback;
    const record = song as unknown as {
        title?: unknown;
        artist?: unknown;
        importedMetadata?: { title?: unknown; artistNames?: unknown };
    };
    const title = typeof record.title === 'string' && record.title.trim() ? record.title : '';
    const imported = record.importedMetadata;
    const artist = typeof record.artist === 'string' && record.artist.trim()
        ? record.artist
        : Array.isArray(imported?.artistNames) && typeof imported.artistNames[0] === 'string'
            ? imported.artistNames[0]
            : '';
    return { title, artist };
};

/** Every draft with the song name it belongs to, newest first. */
export const loadDraftRows = async (): Promise<DraftRow[]> => {
    const drafts = await readAllLyricsDrafts();
    const rows: DraftRow[] = [];
    for (const draft of drafts) {
        const local = await getLocalSong(draft.songId);
        const named = titleOf(local as unknown as SongResult | undefined);
        rows.push({
            draft,
            title: named.title || draft.songId,
            artist: named.artist,
            missing: !local,
        });
    }
    return rows;
};

/** The song's current lyric lines (local first, then embedded), or null when it has none. */
export const loadCurrentLyricLines = async (songId: string): Promise<string[] | null> => {
    const local = await getLocalSong(songId);
    if (!local) return null;
    const localLyrics = await resolveLocalSongLyrics(local, 'local');
    if (localLyrics.lyrics) return localLyrics.lyrics.lines.map(line => line.fullText);
    const embedded = await resolveLocalSongLyrics(local, 'embedded');
    return embedded.lyrics ? embedded.lyrics.lines.map(line => line.fullText) : null;
};

/**
 * The song's current lyrics as a `.fia` document, so the timeline editor can move line
 * times and hand the result back as a draft. Local lyrics win over embedded lyrics.
 */
export const loadCurrentLyricsFia = async (songId: string): Promise<string | null> => {
    const local = await getLocalSong(songId);
    if (!local) return null;
    const localLyrics = await resolveLocalSongLyrics(local, 'local');
    const embedded = localLyrics.lyrics ? null : await resolveLocalSongLyrics(local, 'embedded');
    const lyrics = localLyrics.lyrics ?? embedded?.lyrics ?? null;
    if (!lyrics) return null;
    const record = local as unknown as {
        title?: unknown;
        importedMetadata?: { title?: unknown; artistNames?: unknown };
    };
    const title = typeof record.title === 'string' ? record.title : undefined;
    const imported = record.importedMetadata;
    const artist = Array.isArray(imported?.artistNames) && typeof imported.artistNames[0] === 'string'
        ? imported.artistNames[0]
        : undefined;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(lyrics, {
        song: { title: title ?? imported?.title as string | undefined, artist },
        source: localLyrics.lyrics ? 'local' : 'embedded',
    }));
};

/**
 * What a workspace page should show: a pending draft wins over the library copy.
 *
 * The timeline and test pages both read through here, so "generate word timings, then look at
 * them" is one step. Reading the library copy instead made a freshly generated draft invisible:
 * the pages promised to preview the draft and quietly showed the old line-level lyrics.
 */
export const loadWorkspaceLyrics = async (songId: string): Promise<WorkspaceLyrics | null> => {
    const draft = await getLyricsDraft(songId);
    if (draft) return { fia: draft.fia, fromDraft: true, draft };
    const fia = await loadCurrentLyricsFia(songId);
    return fia ? { fia, fromDraft: false, draft: null } : null;
};

/**
 * Writes a draft into the library as the song's local lyrics and drops the draft.
 * Returns false when the song is no longer in the library (the draft is left alone).
 */
export const acceptLyricsDraft = async (draft: LyricsDraft): Promise<boolean> => {
    const local = await getLocalSong(draft.songId);
    if (!local) return false;
    // 文件名只用来让 applyUploadedLocalLyrics 认出这是 `.fia`（它按扩展名定格式）。
    const base = (local.title || draft.songId).trim().replace(/[\\/:*?"<>|]/g, '_') || 'lyrics';
    const fileName = `${base}.fia`;
    const updated = applyUploadedLocalLyrics(local, {
        content: draft.fia,
        isTranslation: false,
        fileName,
    });
    await saveLocalSong(updated);
    await deleteLyricsDraft(draft.songId);
    window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT));
    return true;
};
