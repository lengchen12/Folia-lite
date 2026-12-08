import { AmllDbPlatform, LyricData, LyricProviderSource, ReplayGainInfo, SongResult } from '../types';

// Navidrome/Subsonic API Configuration
export interface NavidromeConfig {
    serverUrl: string;
    username: string;
    // Stored as MD5 hash for token-based auth
    passwordHash: string;
    // Salt used for the last successful auth
    salt?: string;
}

// Artist
export interface SubsonicArtist {
    id: string;
    name: string;
    coverArt?: string;
    albumCount?: number;
    artistImageUrl?: string;
}

// Album
export interface SubsonicAlbum {
    id: string;
    name: string;
    artist: string;
    artistId: string;
    /** OpenSubsonic 扩展：专辑的每位歌手（Navidrome 0.53 起有；老服务器只有上面的 artist / artistId）。 */
    artists?: { id: string; name: string }[];
    coverArt?: string;
    songCount: number;
    duration: number;
    playCount?: number;
    created: string;
    starred?: string;
    year?: number;
    genre?: string;
    song?: SubsonicSong[];
}

// Song/Child
export interface SubsonicSong {
    id: string;
    parent?: string;
    isDir: boolean;
    title: string;
    album: string;
    artist: string;
    track?: number;
    year?: number;
    genre?: string;
    coverArt?: string;
    size: number;
    contentType: string;
    suffix: string;
    duration: number; // seconds
    bitRate?: number;
    // OpenSubsonic fields Navidrome sends; absent on older servers.
    bitDepth?: number;
    samplingRate?: number;
    channelCount?: number;
    path: string;
    playCount?: number;
    discNumber?: number;
    created: string;
    albumId: string;
    artistId: string;
    type: 'music' | 'podcast' | 'audiobook';
    isVideo: boolean;
    starred?: string;
    replayGain?: ReplayGainInfo;
}

export interface SubsonicPlaylist {
    id: string;
    name: string;
    comment?: string;
    owner?: string;
    public?: boolean;
    songCount: number;
    duration: number;
    created?: string;
    changed?: string;
    coverArt?: string;
    entry?: SubsonicSong[];
}

export interface StructuredLyricLine {
    start: number;
    value: string;
}

export interface StructuredLyricCue {
    start?: number;
    end?: number;
    value: string;
    byteStart?: number;
    byteEnd?: number;
}

export interface StructuredLyricCueLine {
    index: number;
    start?: number;
    end?: number;
    value: string;
    agentId?: string;
    cue?: StructuredLyricCue[];
}

export interface StructuredLyricAgent {
    id: string;
    role?: string;
    name?: string;
}

export interface StructuredLyric {
    displayArtist?: string;
    displayTitle?: string;
    lang?: string;
    kind?: 'main' | 'translation' | 'pronunciation' | string;
    line: StructuredLyricLine[];
    cueLine?: StructuredLyricCueLine[];
    agents?: StructuredLyricAgent[];
    offset?: number;
    synced?: boolean;
}

// Extended SongResult for Navidrome songs
export interface NavidromeSong extends SongResult {
    isNavidrome: true;
    navidromeData: {
        id: string;
        streamUrl: string;
        coverArtUrl?: string;
        albumId: string;
        artistId: string;
        path: string;
        bitRate?: number;
        suffix: string;
        // The original file's format, for the HiFi signal path (services/hifi/sourceSpec.ts).
        contentType?: string;
        bitDepth?: number;
        samplingRate?: number;
        channelCount?: number;
        starred?: string;
        replayGain?: SubsonicSong['replayGain'];
    };
    // For lyrics matching (similar to local songs)
    matchedSongId?: number;
    matchedLyrics?: LyricData;
    matchedIsPureMusic?: boolean;
    hasManualLyricSelection?: boolean;
    lyricsSource?: 'navi' | 'online';
    useOnlineCover?: boolean;
    useOnlineMetadata?: boolean;
    noAutoMatch?: boolean;
    matchedLyricsSource?: LyricProviderSource;
    matchedLyricsProviderPlatform?: AmllDbPlatform;
    cachedStructuredLyrics?: StructuredLyric | StructuredLyric[] | StructuredLyricLine[];
    cachedPlainLyrics?: string;
}
