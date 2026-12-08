import type { LocalSong } from '../../types';

// Builds credential-free source revisions shared by playback selection and recovery caching.

export const buildLocalSourceRevision = (
    song: Pick<LocalSong, 'id' | 'fileSize' | 'fileLastModified'>,
    file?: Pick<File, 'size' | 'lastModified'>,
): string => `${song.id}:${file?.size ?? song.fileSize}:${file?.lastModified ?? song.fileLastModified ?? 0}`;
