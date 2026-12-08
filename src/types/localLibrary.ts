import type { PlatformLyricSource } from '../utils/lyrics/lyricSources';

// src/types/localLibrary.ts
// Defines stable local-library identities independently from file paths and online source ids.

export type LocalLibraryEntityKind = 'artist' | 'album';

export interface LocalLibraryEntity {
  id: string;
  kind: LocalLibraryEntityKind;
  displayName: string;
  aliases: string[];
  normalizedAliases: string[];
  mergedInto?: string;
  needsReview?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type LocalLibraryAssignmentOrigin = 'import' | 'auto-match' | 'manual-match' | 'manual' | 'split';

export type LocalSongTitleOrigin = 'import' | 'auto-match' | 'manual-match';
// Every lyric source that is a platform: a lyric matched from one brings that platform's metadata
// along. The metadata dialog searches NetEase, QQ and KuGou only; `spotify` comes only with lyrics
// matched from Spotify.
export type LocalSongMetadataSource = PlatformLyricSource;

export interface LocalSongImportedMetadata {
  title: string;
  titleSource: 'embedded' | 'filename';
  artistNames: string[];
  albumName?: string;
  /** 导入时读到的元数据备注（ID3 comment 等）；老记录没有这个字段。 */
  comment?: string;
}

/** 扫描时从文件头读到的音频规格（music-metadata 的 format）。老记录没有这个字段，重新扫库会补上。 */
export interface LocalSongAudioFormat {
  /** 编码格式，如 FLAC / MPEG 1 Layer 3 / AAC。 */
  codec?: string;
  /** 容器，如 FLAC / MPEG / MPEG-4。 */
  container?: string;
  /** 采样率（Hz）。 */
  sampleRate?: number;
  /** 位深（bit），仅无损格式有意义。 */
  bitsPerSample?: number;
  /** 声道数。 */
  channels?: number;
  /** 是否无损。 */
  lossless?: boolean;
}

export interface LocalSongOnlineMetadata {
  source: LocalSongMetadataSource;
  songId?: number | string;
  albumId?: number | string;
  title?: string;
  artists: Array<{ id?: number | string; name: string }>;
  album?: { id?: number | string; name: string };
  coverUrl?: string;
  matchMode: 'auto' | 'manual' | 'legacy';
  matchedAt: number;
}

export interface LocalSongReference {
  songId: string;
}

export interface LocalLibraryAssignment {
  songId: string;
  artistEntityIds: string[];
  artistOrigin: LocalLibraryAssignmentOrigin;
  albumEntityId?: string;
  albumOrigin: LocalLibraryAssignmentOrigin;
  updatedAt: number;
}

export interface LocalLibrarySplitTarget {
  entityId?: string;
  displayName: string;
}

export type LocalLibraryArtistAssignmentMode = 'append' | 'replace';

