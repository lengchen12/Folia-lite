import type { PersonalFmLaunch } from './personalFm';
import type { LyricData, ReplayGainInfo, UnifiedSong } from '../types';

// src/types/onlineMusic.ts

export type MediaId = string | number;
export type OnlineProviderId = 'netease' | (string & {});
// The provider that is active where none was chosen, or where the one chosen is not there.
export const DEFAULT_ONLINE_PROVIDER_ID: OnlineProviderId = 'netease';
// Lowest first as `omni` orders them: standard, high, ultra, lossless, hires. 'ultra' is a level
// only for a provider that lists it (YouTube Music, for a Premium member); everywhere else a stored
// 'ultra' stands for 'high'.
export type AudioQualityPreference = 'standard' | 'high' | 'ultra' | 'lossless' | 'hires';
export type ProviderCatalogEntityKind = 'album' | 'artist' | 'playlist';

export interface ProviderCatalogRef {
    providerId: OnlineProviderId;
    kind: ProviderCatalogEntityKind;
    id: MediaId;
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type PlaybackSourceRef =
    | {
        kind: 'online';
        providerId: OnlineProviderId;
        mediaId: string;
        variant?: string;
        providerData?: Record<string, JsonValue>;
    }
    | { kind: 'local'; mediaId: string }
    | { kind: 'navidrome'; mediaId: string }
    | { kind: 'stage'; mediaId: string };

export interface ProviderCapabilities {
    search: boolean;
    playback: boolean;
    lyrics: boolean;
    auth: boolean;
    userLibrary: boolean;
    playlists: boolean;
    albums: boolean;
    artists: boolean;
    recommendations: boolean;
    mutations: boolean;
    /** Personal FM can be steered by mode/scene, i.e. `getPersonalFm` honours PersonalFmRequestOptions. */
    personalFmModes?: boolean;
    wordByWordLyrics: boolean;
    userCloud?: boolean;
    /**
     * The account's listening ranking as the platform counts it (`library.getListeningRankCollections`,
     * `catalog.getListeningRankTracks`): not the plays Folia keeps of its own.
     */
    listeningRank?: boolean;
    historyRecommendations?: boolean;
    /** Daily recommendations can be narrowed to styles the account picks (`recommendations.getDailyStyle*`). */
    dailyStyleRecommendations?: boolean;
    /**
     * The account keeps preferences that steer what the provider recommends, read and saved through
     * `recommendations.getRecommendationPreferences` / `saveRecommendationPreferences`; where the app
     * offers them is `recommendations.preferenceEntries`.
     */
    recommendationPreferences?: boolean;
    playlistSubscription?: boolean;
    playlistTrackMutations?: boolean;
    likes?: boolean;
    userAlbums?: boolean;
    /** The provider accepts a listening report for a track the user actually played. */
    playbackReports?: boolean;
    /** The provider has a recommendation page of its own, read through `explore`. */
    explore?: boolean;
    /**
     * The provider sounds its songs in a player of its own outside this app. `externalPlayback`
     * steers that player; `playback.getAudioSource` is not used.
     */
    externalPlayback?: boolean;
    /**
     * The provider can look a song up by id with `playback.getSongDetail`; absent reads as true
     * wherever `playback` is there.
     */
    songDetail?: boolean;
}

export interface ProviderPage<T> {
    items: T[];
    total?: number;
    hasMore: boolean;
    nextOffset: number;
}

export interface ProviderAudioSource {
    url: string;
    fetchedAt: number;
    expiresAt?: number;
    quality: AudioQualityPreference;
    replayGain?: ReplayGainInfo;
    /**
     * The URL plays a preview clip of the song, not the whole of it: what a platform gives an account
     * that may not play the whole song. The clip plays with a notice and is never stored as the song. Omni notes it with the URL (`omni.isPreviewAudioSource`), which is where
     * playback and the media cache ask.
     */
    preview?: boolean;
    /**
     * Where the preview clip starts inside the song, in milliseconds. Only meaningful with `preview`;
     * absent means the clip starts at the song's start. Playback reads it with the URL
     * (`omni.previewClipStartMsOfAudioSource`) to line the lyrics up with the clip.
     */
    clipStartMs?: number;
}

export interface ChorusRange {
    startTime: number;
    endTime: number;
}

export interface ProviderLyricsResult {
    lyrics: LyricData | null;
    mainText?: string | null;
    wordByWordText?: string | null;
    translationText?: string | null;
    romanizationText?: string | null;
    isPureMusic: boolean;
    chorusRanges?: ChorusRange[];
}

export interface ProviderAlbumSummary {
    id: MediaId;
    name: string;
    coverUrl?: string;
    entityId?: string;
    catalogRef?: ProviderCatalogRef;
}

export interface ProviderSongMetadata {
    artists: ProviderArtistSummary[];
    album: ProviderAlbumSummary;
    durationMs: number;
    coverUrl?: string;
    aliases: string[];
    translatedNames: string[];
}

export interface ProviderUser {
    id: MediaId;
    nickname: string;
    avatarUrl?: string;
    backgroundUrl?: string;
    vipType?: number;
}

export interface ProviderArtistSummary {
    id: MediaId;
    name: string;
    entityId?: string;
    catalogRef?: ProviderCatalogRef;
}

/** The span a listening ranking counts plays over: the last week, or all the account's time. */
export type ListeningRankRange = 'week' | 'all';

export interface ProviderCollection {
    /** A provider's named radio stream: selecting the card starts FM with this mode. */
    personalFm?: PersonalFmLaunch;
    /** The account's listening ranking over this span (type `listening_rank`): read-only, made by the platform. */
    listeningRank?: ListeningRankRange;
    providerId: OnlineProviderId;
    id: MediaId;
    name: string;
    /**
     * `artist_songs` is every song of the artist whose id this is (the artist page's "all songs", #918):
     * a read-only list the app makes, read through `catalog.getArtistSongs`.
     */
    type: 'playlist' | 'album' | 'artist' | 'radio' | 'cloud' | 'listening_rank' | 'artist_songs' | string;
    coverUrl?: string;
    description?: string;
    trackCount?: number;
    albumCount?: number;
    isOwned?: boolean;
    creator?: ProviderUser;
    artists?: ProviderArtistSummary[];
    aliases?: string[];
    publishedAt?: number;
    publisher?: string;
    playCount?: number;
    updatedAt?: number;
    tracksUpdatedAt?: number;
    isLiked?: boolean;
    providerData?: Record<string, JsonValue>;
}

// 一首在线歌要播放地址、一个集合读歌曲没有成功时能分出的情况。每一种停不停播放、给不给重试，
// 见 services/onlineMusic/failure/onlineFailureCase.ts 的表。
export type OnlineFailureCaseId =
    | 'unreachable' | 'local-service-stopped' | 'retry-later'
    | 'sign-in-needed' | 'account-refused' | 'subscription-required' | 'purchase-required' | 'entitlement-required'
    | 'preview-only' | 'region-restricted' | 'not-configured'
    | 'taken-down' | 'no-audio' | 'audio-unplayable' | 'not-public'
    | 'refused' | 'unknown';

export type ProviderErrorCode =
    | 'auth-required'
    | 'unsupported'
    // 集合设为不公开，当前这条读取路径没资格读它。与 `unsupported`（这个后端或 provider 没有这项能力）
    // 分开，界面才能只在这种情况下给出「不是公开歌单」的解释。
    | 'not-public'
    // 平台或它的服务没能接下这次请求（没有配置、没有在跑、拒绝了）；从不表示歌曲下架。
    | 'unavailable'
    // 平台答了，却没给这首歌的音频，为什么不知道。
    | 'not-playable'
    | 'preview-only'
    // The platform plays for paying accounts only, and this account does not pay.
    | 'subscription-required'
    | 'region-restricted'
    | 'network'
    | 'invalid-response';

export class OnlineProviderError extends Error {
    constructor(
        public readonly code: ProviderErrorCode,
        message: string,
        public readonly providerId?: OnlineProviderId,
        public readonly cause?: unknown,
        /** 非 2xx 响应的 HTTP 状态，与响应体里的 code 分开；只有按 HTTP 状态分流的 transport 会传。 */
        public readonly httpStatus?: number,
        /** 后端要求的冷却时长（429 退避）；只有能读出它的 transport 会传。 */
        public readonly retryAfterMs?: number,
    ) {
        super(message);
        this.name = 'OnlineProviderError';
    }
}

// —— 平台的配置清单 ——
// 登录之外、要用的人一步步做完的事（例如装一个本机程序、填一把密钥），登录窗口按平台给的清单逐步画出来。
// 清单只有数据：每一步的状态、说明和操作都由平台决定，窗口不认识任何平台。

/**
 * Personal FM tuning, provider-neutral on purpose: only NetEase's `/personal/fm/mode` understands
 * these, and a provider without the concept ignores them rather than failing the call.
 */
export interface PersonalFmRequestOptions {
    mode?: string;
    submode?: string | null;
    /** One of the provider's extra radios; absent for its Personal FM. A provider without stations ignores it. */
    station?: string | null;
}

/**
 * The styles daily recommendations can be narrowed to, in the provider's own groups (genre, mood,
 * scene, language…) and words. Ids are the provider's, written as strings.
 */
export interface DailyStyleGroup {
    id: string;
    name: string;
    tags: { id: string; name: string }[];
}

/** The styles an account has picked: some tags of one group (a provider takes tags of a single group only). */
export interface DailyStyleSelection {
    groupId: string;
    tagIds: string[];
}

/**
 * One entry of a recommendation page: a song to play, or a card that opens a collection.
 * `wideCoverUrl` is the address of the entry's wide picture (a video still), where it has
 * one: the picture's content is its central 16:9, and what lies outside may be padding.
 * Without it the entry's own cover is its picture, and is taken for a square.
 * `isMix` marks a list the provider makes up anew every time it is opened. No library keeps
 * one, so a card names it as something else than a playlist.
 * `subtitle` is the entry's second line where the provider words it itself (Spotify's adapter
 * does). Without it the line is the artists' names or the list's maker, else what the entry is.
 */
export type ProviderExploreItem =
    | { kind: 'song'; song: UnifiedSong; wideCoverUrl?: string; subtitle?: string }
    | { kind: 'collection'; collection: ProviderCollection; wideCoverUrl?: string; isMix?: boolean; subtitle?: string };

export interface ProviderExploreSection {
    id: string;
    /** The provider's own heading, in the language its pages are read in. May be empty. */
    title: string;
    items: ProviderExploreItem[];
    /** Present when the section has further items; handed back to `getSectionItems`. */
    moreCursor?: string;
    /**
     * Set on a section the provider makes up anew for every read of the page, under another
     * heading. Read anew, the page gives the place of such a section to one of these that the
     * new read brought, in the order they stand and came; it does not keep the one and add the other.
     */
    changesWithRead?: boolean;
}

export interface ProviderExplorePage {
    sections: ProviderExploreSection[];
    /** Present when the page has further sections; handed back to `getFeed`. */
    nextCursor?: string;
    /**
     * Set on the answer to a read from the start by a provider whose page changes only by being
     * read anew: "refresh" then reads the page anew at once, and asks no section to go on through
     * its `moreCursor`, which serves the section's "more" alone. Without it "refresh" is as
     * `OnlineExploreProvider` says.
     */
    refreshReadsAnew?: boolean;
}

export interface ProviderExploreItemsPage {
    items: ProviderExploreItem[];
    moreCursor?: string;
}

/**
 * The provider's own recommendation page (its "home" or "discover"): sections it picks for the
 * account, each a heading over songs and collections of any type. A provider decides what the
 * sections are; the cursors are opaque to callers.
 * Not part of it: the provider's record of what the account itself played ("recently played",
 * "listen again"). The explore page has those sections from the app's own record of plays, the
 * same under every provider; a provider whose page brings such sections leaves them out.
 * A provider need not make the page up anew for every read. "Refresh" therefore shows a
 * section's further items first (`getSectionItems`): a section that has more than it first hands
 * out names them with `moreCursor`, or it has nothing to change to until the page is read anew.
 * A provider whose sections change only with such a read says so with the page it answers
 * (`ProviderExplorePage.refreshReadsAnew`, NetEase's adapter does): every "refresh" is then a
 * read anew, and a `moreCursor` only opens further items of its section ("more").
 * A cursor, of a section or of the page, stands only until the page is next read from its start
 * (`getFeed()` without one). A provider whose cursors name places on the page rather than
 * sections (YouTube's do) must answer one of an earlier read with nothing, never with what
 * stands at that place now. The explore page asks with none of an earlier read once a later one
 * has arrived; after one that failed it may still ask with those it holds.
 * `listened` comes with a read from the start: songs of this provider the listener played in
 * the app, the ones they come back to first. A provider may make sections of its own out of
 * them (YouTube's and Spotify's adapters: the songs like one of them).
 */
export interface OnlineExploreProvider {
    getFeed(cursor?: string, listened?: UnifiedSong[]): Promise<ProviderExplorePage>;
    getSectionItems?(cursor: string): Promise<ProviderExploreItemsPage>;
    /**
     * Of the songs played here, as the app recorded them, which song the platform shows each as, by
     * the id of each: another song (a music video as its song version), or null for the song itself.
     * One the platform could not be asked about is left out. The app's own record of the songs
     * played is set right with them, once a run (ownSections.ts).
     */
    songsShownAs?(songs: UnifiedSong[]): Promise<Map<string, UnifiedSong | null>>;
}

// Public canonical contract consumed through the omni facade. Provider-prefixed
// names above remain internal adapter vocabulary while the migration completes.
export type OmniProviderId = OnlineProviderId;
export type OmniCollection = ProviderCollection;
export type OmniExploreItem = ProviderExploreItem;
export type OmniExploreSection = ProviderExploreSection;
export { OnlineProviderError as OmniError };
