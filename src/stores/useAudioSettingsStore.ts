// src/stores/useAudioSettingsStore.ts
// Audio output and the media cache: stream quality, output device, the equalizer, how queued
// songs are added, and the cache ceiling.
//
// volume / isMuted / loopMode live here too. They are playback state rather than settings, but
// they are audio-output state, and this is their nearest owner until the Phase B transport store
// exists — at which point they may move once more.

import { create } from 'zustand';
import type { AudioQualityPreference } from '../types/onlineMusic';
import { type QueueAddBehavior } from '../types';
import { DEFAULT_SHUFFLE_QUEUE_SIZE, isShuffleQueueSize, type ShuffleQueueSize } from '../services/shuffleQueue';
import type { StartupQueueMode } from '../types/playback';
import { DEFAULT_PLAY_MODE, isPlayMode, loopOfPlayMode, nextPlayMode, type PlayMode } from '../player/sequencing';
import { areAudioEqualizerSettingsEqual, planAudioSoundPreset, readStoredAudioEqualizerSettings, resolveAudioEqualizerSettings, writeStoredAudioEqualizerSettings, type AudioEqualizerCustomSlotId, type AudioEqualizerModeId, type AudioEqualizerSettings } from '../utils/audioEqualizer';
import {
    areAudioEqualizerModCurvesEqual,
    isSameOwnSound,
    normalizeAudioEqualizerModCurveGains,
    parseStoredAudioEqualizerModCurve,
    saveAudioEqualizerModCurveToSlot,
    serializeAudioEqualizerModCurve,
    type AudioEqualizerChangeOrigin,
    type AudioEqualizerModCurve,
} from '../utils/audioEqualizerModCurve';
import { getStoredBoolean, getStoredString, removeStoredKey, setStoredBoolean, setStoredString } from './storagePrimitives';
import { setStatusMessage } from './useStatusMessageStore';
import i18n from '../i18n/config';


export const ENABLE_MEDIA_CACHE_KEY = 'folia_enable_media_cache';

/** What the toggle used to write to, before it was corrected to the prefixed key above. */
export const LEGACY_ENABLE_MEDIA_CACHE_KEY = 'enable_media_cache';

const MEDIA_CACHE_LIMIT_GB_KEY = 'folia_media_cache_limit_gb';

/** Lab switch: start the restored last session playing instead of waiting for a press. */
const AUTO_PLAY_ON_LAUNCH_KEY = 'folia_auto_play_on_launch';


/** Whether finished plays of online NetEase tracks are reported to the signed-in account. */
const NETEASE_SCROBBLE_KEY = 'folia_netease_scrobble';

/** Whether pause fades out and resume fades in (services/playbackFade). On unless switched off. */
const PLAYBACK_FADE_KEY = 'folia_playback_fade_enabled';

/**
 * Whether a song that cannot be played for an account restriction or an unknown reason counts down to
 * a skip, like a taken-down one (services/onlineMusic/failure/onlineFailureCase). Off unless asked for.
 */
export const AUTO_SKIP_UNPLAYABLE_KEY = 'folia_auto_skip_unplayable';

/**
 * 集合里开着筛选时点一首歌：开着只把筛出的歌放进队列；关着（默认）放整个集合的可播放曲目，从点的这首开始。
 * 筛选只是临时缩小显示，「播放全部 / 随机 / 入队」这类批量操作照旧只作用于筛出的歌，不看这个开关。
 */
export const TRACK_CLICK_FILTERED_QUEUE_KEY = 'folia_track_click_filtered_queue';

/**
 * Folium 1.7: the equalizer curve a mod put in place over the listener's own sound (utils/audioEqualizerModCurve.ts),
 * removed when the listener's own sound plays again. audio_equalizer_settings never holds it.
 */
export const AUDIO_EQUALIZER_MOD_CURVE_KEY = 'folia_audio_equalizer_mod_curve';

/** Gigabytes of cached audio to keep. Zero is the listener asking for no ceiling at all. */
export const DEFAULT_MEDIA_CACHE_LIMIT_GB = 5;

export type AudioQuality = AudioQualityPreference;

export const resolveStoredAudioQuality = (saved: string | null): AudioQuality => (
    saved === 'standard' || saved === 'ultra' || saved === 'lossless' || saved === 'hires' ? saved : 'high'
);

/**
 * Reads the media cache toggle, honouring the key its own setter used to write to.
 *
 * The setter wrote a bare 'enable_media_cache' while startup read the folia-prefixed key, so the
 * setting silently reverted to off on every restart. Anyone who switched it on has their real
 * preference sitting under the legacy key, and simply correcting the setter would throw that
 * away once more - so read it as a fallback and promote it to the canonical key.
 */
export const readStoredEnableMediaCache = (): boolean => {
    if (typeof window === 'undefined') {
        return false;
    }

    const canonical = getStoredString(ENABLE_MEDIA_CACHE_KEY, '');
    if (canonical !== '') {
        return canonical === 'true';
    }

    const legacy = getStoredString(LEGACY_ENABLE_MEDIA_CACHE_KEY, '');
    if (legacy === '') {
        return false;
    }

    setStoredString(ENABLE_MEDIA_CACHE_KEY, legacy);
    return legacy === 'true';
};

export const readStoredMediaCacheLimitGb = (): number => {
    if (typeof window === 'undefined') {
        return DEFAULT_MEDIA_CACHE_LIMIT_GB;
    }

    const saved = getStoredString(MEDIA_CACHE_LIMIT_GB_KEY, '');
    const parsed = saved === '' ? NaN : Number(saved);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MEDIA_CACHE_LIMIT_GB;
};

const readStoredAudioQuality = (): AudioQuality => {
    if (typeof window === 'undefined') {
        return 'high';
    }

    const saved = getStoredString('default_audio_quality', '');
    const quality = resolveStoredAudioQuality(saved === '' ? null : saved);
    if (saved === 'exhigh') {
        setStoredString('default_audio_quality', 'high');
    }
    return quality;
};

const readStoredQueueAddBehavior = (): QueueAddBehavior => {
    if (typeof window === 'undefined') {
        return 'append';
    }

    const saved = getStoredString('queue_add_behavior', 'append');
    return saved === 'next' ? 'next' : 'append';
};

const readStoredShuffleQueueSize = (): ShuffleQueueSize => {
    if (typeof window === 'undefined') {
        return DEFAULT_SHUFFLE_QUEUE_SIZE;
    }

    const saved = getStoredString('shuffle_queue_size', DEFAULT_SHUFFLE_QUEUE_SIZE);
    return isShuffleQueueSize(saved) ? saved : DEFAULT_SHUFFLE_QUEUE_SIZE;
};

const isStartupQueueMode = (value: string | null): value is StartupQueueMode => (
    value === 'off' || value === 'shuffle' || value === 'familiar' || value === 'stranger'
);

const readStoredStartupQueueMode = (): StartupQueueMode => {
    const saved = getStoredString('startup_queue_mode', 'off');
    return isStartupQueueMode(saved) ? saved : 'off';
};

const readStoredAutoPlayGeneratedQueue = (): boolean => (
    getStoredBoolean('auto_play_generated_queue', true)
);

const readStoredAudioOutputDeviceId = (): string => {
    if (typeof window === 'undefined') {
        return '';
    }

    return getStoredString('audio_output_device_id', '');
};

const readStoredLoopMode = (): 'off' | 'all' | 'one' => {
    if (typeof window === 'undefined') {
        return 'off';
    }

    const saved = getStoredString('player_loop_mode', 'off');
    return saved === 'all' || saved === 'one' ? saved : 'off';
};

/**
 * The five-way playback mode kept from the last run. Builds that predate it saved only the three
 * repeat modes, so those are carried over: repeat-all became list-loop, repeat-one became one-loop
 * and repeat-off became list-play (the old "off" stopped at the end of the queue, which is what
 * list-play does now).
 */
const readStoredPlayMode = (): PlayMode => {
    if (typeof window === 'undefined') {
        return DEFAULT_PLAY_MODE;
    }

    const saved = getStoredString('player_play_mode', '');
    if (isPlayMode(saved)) {
        return saved;
    }

    const legacy = readStoredLoopMode();
    if (legacy === 'one') return 'one-loop';
    if (legacy === 'all') return 'list-loop';
    return 'list-play';
};

/** The i18n key naming a mode, for the toast the repeat button shows. */
const playModeLabelKey = (mode: PlayMode): string => {
    if (mode === 'list-play') return 'player.loopListPlay';
    if (mode === 'shuffle') return 'player.loopShuffle';
    if (mode === 'one-loop') return 'player.loopOne';
    if (mode === 'one-play') return 'player.loopOnePlay';
    return 'player.loopAll';
};

/**
 * The mod curve kept from the last run, checked against the listener's own sound: one saved by a later
 * version is left in place unused (going back to that version finds it again), a broken one is removed, and
 * so is one whose base the listener's sound no longer matches (it was changed where nothing ended the curve,
 * an older version for one: the listener has chosen since).
 */
const readStoredAudioEqualizerModCurve = (settings: AudioEqualizerSettings): AudioEqualizerModCurve | null => {
    const raw = getStoredString(AUDIO_EQUALIZER_MOD_CURVE_KEY, '');
    if (!raw) {
        return null;
    }

    const stored = parseStoredAudioEqualizerModCurve(raw);
    if ('ignore' in stored) {
        console.info(`[AudioEqualizer] kept a mod curve saved by a later version (v=${String(stored.version)}); not used here`);
        return null;
    }
    if ('drop' in stored) {
        console.info('[AudioEqualizer] dropped a stored mod curve that could not be read');
        removeStoredKey(AUDIO_EQUALIZER_MOD_CURVE_KEY);
        return null;
    }
    if (!isSameOwnSound(stored.curve.base, settings)) {
        console.info(`[AudioEqualizer] dropped the curve of ${stored.curve.modId}: your own sound changed since it was applied`);
        removeStoredKey(AUDIO_EQUALIZER_MOD_CURVE_KEY);
        return null;
    }
    return stored.curve;
};

const writeStoredAudioEqualizerModCurve = (curve: AudioEqualizerModCurve | null) => {
    if (curve) {
        setStoredString(AUDIO_EQUALIZER_MOD_CURVE_KEY, serializeAudioEqualizerModCurve(curve));
    } else {
        removeStoredKey(AUDIO_EQUALIZER_MOD_CURVE_KEY);
    }
};

const USER_ORIGIN: AudioEqualizerChangeOrigin = { kind: 'user' };
const COMMAND_ORIGIN: AudioEqualizerChangeOrigin = { kind: 'command' };
const HOST_ORIGIN: AudioEqualizerChangeOrigin = { kind: 'host' };

const readStoredVolume = () => {
    if (typeof window === 'undefined') {
        return 1;
    }

    const saved = getStoredString('player_volume', '');
    const parsed = saved !== '' ? parseFloat(saved) : 1;
    return Number.isFinite(parsed) ? parsed : 1;
};

/** 音效窗口里可以被直接定位的一节（设置页的入口指过来）；null 表示不特别指向。 */
export type AudioEqualizerFocus = 'stemMixer' | null;

export type AudioSettingsState = {
    audioQuality: AudioQuality;
    enableMediaCache: boolean;
    /** Gigabytes of cached audio to keep before the oldest is dropped. Zero means no ceiling. */
    mediaCacheLimitGb: number;
    queueAddBehavior: QueueAddBehavior;
    /** How long a queue the random button builds: songs first, duration as a band around it. */
    shuffleQueueSize: ShuffleQueueSize;
    /** Which machine queue the app draws when it launches with nothing to restore. */
    startupQueueMode: StartupQueueMode;
    /** Whether a drawn queue starts sounding right away, or waits for the play button. */
    autoPlayGeneratedQueue: boolean;
    /** Whether entering the app starts the restored session by itself. Off unless asked for. */
    autoPlayOnLaunch: boolean;
    /** Electron-only recovery for local and Navidrome formats Chromium cannot decode. */
    /** Report finished plays of online NetEase tracks to the signed-in account. Off by default. */
    neteaseScrobbleEnabled: boolean;
    /** Short fade when pausing and resuming instead of cutting the sound. On by default. */
    playbackFadeEnabled: boolean;
    /** Count down to a skip when a song is restricted or fails for an unknown reason. Off by default. */
    autoSkipUnplayable: boolean;
    /** With a collection filtered, clicking a song queues only the filtered songs instead of the whole collection. Off by default. */
    trackClickPlaysFilteredOnly: boolean;
    audioOutputDeviceId: string;
    /** The listener's own sound, always: a mod's curve is never written into it. */
    audioEqualizerSettings: AudioEqualizerSettings;
    /** A curve a mod put in place over the listener's own sound; null while the listener's own sound plays. Persisted. */
    audioEqualizerModCurve: AudioEqualizerModCurve | null;
    /**
     * True while the mod of that curve is disabled or removed: the curve is kept but not heard. Not persisted; the
     * Folium host layer sets it from the mod list (runtime/equalizer/hostEqualizer.ts). False whenever there is no curve.
     */
    audioEqualizerModCurveSuspended: boolean;
    /** Who made the last equalizer change; not persisted. Read by the Folium host layer and the audio bridge. */
    audioEqualizerChangeOrigin: AudioEqualizerChangeOrigin;
    isAudioEqualizerOpen: boolean;
    /**
     * 音效窗口这一次为哪一节打开：不为 null 时那一节挂载后把自己滚进视野（设置页的入口用它），
     * 滚过之后由那一节清掉。描述的是「这一次打开」，所以不持久化。
     */
    audioEqualizerFocus: AudioEqualizerFocus;
    volume: number;
    isMuted: boolean;
    loopMode: 'off' | 'all' | 'one';
    /** The five-way playback mode; `loopMode` above is its three-way projection. */
    playMode: PlayMode;
    setAudioQuality: (quality: AudioQuality) => void;
    handleToggleMediaCache: (enable: boolean) => void;
    handleSetMediaCacheLimitGb: (gigabytes: number) => void;
    handleSetQueueAddBehavior: (behavior: QueueAddBehavior) => void;
    handleSetShuffleQueueSize: (size: ShuffleQueueSize) => void;
    handleSetStartupQueueMode: (mode: StartupQueueMode) => void;
    handleToggleAutoPlayGeneratedQueue: (enable: boolean) => void;
    handleToggleAutoPlayOnLaunch: (enable: boolean) => void;
    handleToggleNeteaseScrobble: (enable: boolean) => void;
    handleTogglePlaybackFade: (enable: boolean) => void;
    handleToggleAutoSkipUnplayable: (enable: boolean) => void;
    handleToggleTrackClickPlaysFilteredOnly: (enable: boolean) => void;
    handleSetAudioOutputDeviceId: (deviceId: string) => void;
    /*
     * The equalizer actions below return whether anything changed: the listener's settings they leave
     * (compared field by field) or the mod curve record. When nothing did they neither set nor save.
     * Each change is one set, with the origin beside the settings.
     */
    /** Writes the listener's whole sound (the window: a preset, the reset, an edit); ends a mod's curve. */
    handleSetAudioEqualizerSettings: (settings: AudioEqualizerSettings, origin?: AudioEqualizerChangeOrigin) => boolean;
    /** Flips only the processing switch; a mod's curve stays. */
    handleSetAudioEqualizerEnabled: (enabled: boolean, origin?: AudioEqualizerChangeOrigin) => boolean;
    /**
     * Applies a built-in sound or a saved custom slot and ends a mod's curve. Turns processing on unless
     * `keepEnabled` (a mod's write never touches the switch). The origin is `command` unless given.
     */
    handleApplyAudioSoundPreset: (
        modeId: AudioEqualizerModeId,
        options?: { origin?: AudioEqualizerChangeOrigin; keepEnabled?: boolean },
    ) => boolean;
    /** Folium 1.7: puts a mod's curve in place over the listener's own sound, which stays as it is. */
    handleApplyModEqualizerCurve: (curve: { modId: string; modName: string; gains: readonly number[] }) => boolean;
    /** Takes the mod curve off, back to the listener's own sound; false when there is none. */
    handleReleaseModEqualizerCurve: (origin: AudioEqualizerChangeOrigin) => boolean;
    /** The window's "save to custom N": that slot becomes the curve with the listener's effects, and is chosen. */
    handleSaveModEqualizerCurveToSlot: (slotId: AudioEqualizerCustomSlotId) => boolean;
    /** For the Folium host layer only: holds the curve back while its mod is disabled or removed. No-op without a curve. */
    handleSetAudioEqualizerModCurveSuspended: (suspended: boolean) => boolean;
    openAudioEqualizer: () => void;
    /** 打开音效窗口，并让某一节自己滚进视野；为此新开一次窗口，不沿用上次的定位。 */
    openAudioEqualizerAt: (focus: AudioEqualizerFocus) => void;
    clearAudioEqualizerFocus: () => void;
    closeAudioEqualizer: () => void;
    handleSetVolume: (val: number) => void;
    /** Sets the mute switch; the same value is a no-op. */
    handleSetMuted: (muted: boolean) => void;
    handleToggleMute: () => void;
    /** Sets the repeat mode and toasts it like the repeat button; the mode already in effect is a no-op. */
    handleSetLoopMode: (mode: 'off' | 'all' | 'one') => void;
    handleToggleLoopMode: () => void;
    /**
     * The five-way playback mode: list loop, list play, shuffle, one loop, one play. The repeat
     * mode above is kept in step with it, because the HiFi path only understands those three.
     */
    handleSetPlayMode: (mode: PlayMode) => void;
};

/*
 * One equalizer change: the listener's settings it leaves and the mod curve record after it. Nothing
 * changes when both are the same as now: then no set and nothing saved, and false. Otherwise what changed
 * is saved and set at once, with the origin. A curve that changes is heard (the mod putting it there runs,
 * and with none there is nothing to hold back), so the suspension goes with it.
 */
const commitAudioEqualizerChange = (
    get: () => AudioSettingsState,
    set: (partial: Partial<AudioSettingsState>) => void,
    settings: AudioEqualizerSettings,
    curve: AudioEqualizerModCurve | null,
    origin: AudioEqualizerChangeOrigin,
): boolean => {
    const current = get();
    const settingsChanged = !areAudioEqualizerSettingsEqual(settings, current.audioEqualizerSettings);
    const curveChanged = !areAudioEqualizerModCurvesEqual(curve, current.audioEqualizerModCurve);
    if (!settingsChanged && !curveChanged) {
        return false;
    }

    if (settingsChanged) {
        writeStoredAudioEqualizerSettings(settings);
    }
    if (curveChanged) {
        writeStoredAudioEqualizerModCurve(curve);
    }
    set({
        ...(settingsChanged ? { audioEqualizerSettings: settings } : {}),
        ...(curveChanged ? { audioEqualizerModCurve: curve, audioEqualizerModCurveSuspended: false } : {}),
        audioEqualizerChangeOrigin: origin,
    });
    return true;
};

const initialAudioEqualizerSettings = readStoredAudioEqualizerSettings();

export const useAudioSettingsStore = create<AudioSettingsState>((set, get) => ({
    audioQuality: readStoredAudioQuality(),
    enableMediaCache: readStoredEnableMediaCache(),
    mediaCacheLimitGb: readStoredMediaCacheLimitGb(),
    queueAddBehavior: readStoredQueueAddBehavior(),
    shuffleQueueSize: readStoredShuffleQueueSize(),
    startupQueueMode: readStoredStartupQueueMode(),
    autoPlayGeneratedQueue: readStoredAutoPlayGeneratedQueue(),
    autoPlayOnLaunch: getStoredBoolean(AUTO_PLAY_ON_LAUNCH_KEY, false),
    // Off unless asked for: it writes to the listener's music account, so it is never a default.
    neteaseScrobbleEnabled: getStoredBoolean(NETEASE_SCROBBLE_KEY, false),
    playbackFadeEnabled: getStoredBoolean(PLAYBACK_FADE_KEY, true),
    // Off unless asked for: skipping a song the listener picked is not something to do by default.
    autoSkipUnplayable: getStoredBoolean(AUTO_SKIP_UNPLAYABLE_KEY, false),
    trackClickPlaysFilteredOnly: getStoredBoolean(TRACK_CLICK_FILTERED_QUEUE_KEY, false),
    audioOutputDeviceId: readStoredAudioOutputDeviceId(),
    audioEqualizerSettings: initialAudioEqualizerSettings,
    audioEqualizerModCurve: readStoredAudioEqualizerModCurve(initialAudioEqualizerSettings),
    audioEqualizerModCurveSuspended: false,
    audioEqualizerChangeOrigin: HOST_ORIGIN,
    isAudioEqualizerOpen: false,
    audioEqualizerFocus: null,
    volume: readStoredVolume(),
    isMuted: getStoredBoolean('player_is_muted', false),
    loopMode: readStoredLoopMode(),
    playMode: readStoredPlayMode(),
    setAudioQuality: (quality) => {
        setStoredString('default_audio_quality', quality);
        set({ audioQuality: quality });
    },
    handleToggleMediaCache: (enable) => {
        setStoredBoolean(ENABLE_MEDIA_CACHE_KEY, enable);
        set({ enableMediaCache: enable });
    },
    handleSetMediaCacheLimitGb: (gigabytes) => {
        const next = Number.isFinite(gigabytes) && gigabytes >= 0 ? gigabytes : DEFAULT_MEDIA_CACHE_LIMIT_GB;
        setStoredString(MEDIA_CACHE_LIMIT_GB_KEY, String(next));
        set({ mediaCacheLimitGb: next });
    },
    handleSetQueueAddBehavior: (behavior) => {
        setStoredString('queue_add_behavior', behavior);
        set({ queueAddBehavior: behavior });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (behavior === 'next' ? 'queueInsertNext' : 'queueAppend')),
        });
    },
    handleSetShuffleQueueSize: (size) => {
        setStoredString('shuffle_queue_size', size);
        set({ shuffleQueueSize: size });
    },
    handleSetStartupQueueMode: (mode) => {
        setStoredString('startup_queue_mode', mode);
        set({ startupQueueMode: mode });
    },
    handleToggleAutoPlayGeneratedQueue: (enable) => {
        setStoredBoolean('auto_play_generated_queue', enable);
        set({ autoPlayGeneratedQueue: enable });
    },
    handleToggleAutoPlayOnLaunch: (enable) => {
        setStoredBoolean(AUTO_PLAY_ON_LAUNCH_KEY, enable);
        set({ autoPlayOnLaunch: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'autoPlayOnLaunchOn' : 'autoPlayOnLaunchOff')),
        });
    },
    handleToggleNeteaseScrobble: (enable) => {
        setStoredBoolean(NETEASE_SCROBBLE_KEY, enable);
        set({ neteaseScrobbleEnabled: enable });
    },
    handleTogglePlaybackFade: (enable) => {
        setStoredBoolean(PLAYBACK_FADE_KEY, enable);
        set({ playbackFadeEnabled: enable });
    },
    handleToggleAutoSkipUnplayable: (enable) => {
        setStoredBoolean(AUTO_SKIP_UNPLAYABLE_KEY, enable);
        set({ autoSkipUnplayable: enable });
    },
    handleToggleTrackClickPlaysFilteredOnly: (enable) => {
        setStoredBoolean(TRACK_CLICK_FILTERED_QUEUE_KEY, enable);
        set({ trackClickPlaysFilteredOnly: enable });
    },
    handleSetAudioOutputDeviceId: (deviceId) => {
        set({ audioOutputDeviceId: deviceId });
        if (deviceId) {
            setStoredString('audio_output_device_id', deviceId);
        } else {
            removeStoredKey('audio_output_device_id');
        }
    },
    handleSetAudioEqualizerSettings: (settings, origin = USER_ORIGIN) => (
        commitAudioEqualizerChange(get, set, resolveAudioEqualizerSettings(settings), null, origin)
    ),
    // The switch stops the processing and keeps every value, a mod's curve included.
    handleSetAudioEqualizerEnabled: (enabled, origin = USER_ORIGIN) => {
        const current = get();
        return commitAudioEqualizerChange(
            get,
            set,
            { ...current.audioEqualizerSettings, enabled },
            current.audioEqualizerModCurve,
            origin,
        );
    },
    // Applies a built-in sound preset or a saved custom slot, and turns processing on.
    handleApplyAudioSoundPreset: (modeId, options = {}) => {
        const next = planAudioSoundPreset(get().audioEqualizerSettings, modeId, { keepEnabled: options.keepEnabled });
        if (!next) {
            return false;
        }
        return commitAudioEqualizerChange(get, set, next, null, options.origin ?? COMMAND_ORIGIN);
    },
    // The listener's own settings stay as they are: the curve lies over them and is taken off again whole.
    handleApplyModEqualizerCurve: ({ modId, modName, gains }) => {
        const settings = get().audioEqualizerSettings;
        const curve: AudioEqualizerModCurve = {
            modId,
            modName,
            gains: normalizeAudioEqualizerModCurveGains(gains),
            base: {
                preset: settings.preset,
                gains: [...settings.gains],
                effects: { ...settings.effects },
                preampDb: settings.preampDb,
                preampAuto: settings.preampAuto,
            },
        };
        return commitAudioEqualizerChange(get, set, settings, curve, { kind: 'mod', modId });
    },
    handleReleaseModEqualizerCurve: (origin) => {
        const current = get();
        if (!current.audioEqualizerModCurve) {
            return false;
        }
        return commitAudioEqualizerChange(get, set, current.audioEqualizerSettings, null, origin);
    },
    handleSaveModEqualizerCurveToSlot: (slotId) => {
        const current = get();
        if (!current.audioEqualizerModCurve) {
            return false;
        }
        return commitAudioEqualizerChange(
            get,
            set,
            saveAudioEqualizerModCurveToSlot(current.audioEqualizerSettings, current.audioEqualizerModCurve, slotId),
            null,
            USER_ORIGIN,
        );
    },
    // Not saved: the host layer works it out again from the mod list at every start.
    handleSetAudioEqualizerModCurveSuspended: (suspended) => {
        const current = get();
        const next = current.audioEqualizerModCurve ? suspended : false;
        if (next === current.audioEqualizerModCurveSuspended) {
            return false;
        }
        set({ audioEqualizerModCurveSuspended: next, audioEqualizerChangeOrigin: HOST_ORIGIN });
        return true;
    },
    openAudioEqualizer: () => set({ isAudioEqualizerOpen: true, audioEqualizerFocus: null }),
    openAudioEqualizerAt: (focus) => set({ isAudioEqualizerOpen: true, audioEqualizerFocus: focus }),
    clearAudioEqualizerFocus: () => {
        if (get().audioEqualizerFocus !== null) {
            set({ audioEqualizerFocus: null });
        }
    },
    closeAudioEqualizer: () => set({ isAudioEqualizerOpen: false }),
    handleSetVolume: (val) => {
        setStoredString('player_volume', String(val));
        // 静音中把音量调到 0 以上就是解除静音（和键盘音量键、命令面板的音量加减同一条规矩）：
        // 不然静音里拖音量条，音量记上去了 isMuted 还在，输出按 getTargetPlaybackVolume 仍是 0，
        // 界面显示静音、滑杆回弹，预览留下的 gain 却让声音真的在放。
        // 音量变化和解除静音要落在同一次 set 里：订阅方（视图、宿主桥接）是同步派发的，分两次 set
        // 会让它们收到一个从未存在过的中间状态（旧音量 + 已解除静音）。
        if (val > 0 && get().isMuted) {
            setStoredBoolean('player_is_muted', false);
            set({ volume: val, isMuted: false });
            return;
        }
        set({ volume: val });
    },
    // The toggles below delegate to these setters, so persistence and the toast live in one place
    // (Folium's playback.setMuted / setLoopMode call the setters directly).
    handleSetMuted: (muted) => {
        if (muted === get().isMuted) {
            return;
        }
        setStoredBoolean('player_is_muted', muted);
        set({ isMuted: muted });
    },
    handleToggleMute: () => {
        get().handleSetMuted(!get().isMuted);
    },
    handleSetLoopMode: (mode) => {
        // The repeat mode is a projection of the playback mode now; the three-way callers (the HiFi
        // path, the remote window) go through the same setter so there is one source of truth.
        get().handleSetPlayMode(mode === 'one' ? 'one-loop' : mode === 'all' ? 'list-loop' : 'list-play');
    },
    handleToggleLoopMode: () => {
        get().handleSetPlayMode(nextPlayMode(get().playMode));
    },
    handleSetPlayMode: (mode) => {
        const loopMode = loopOfPlayMode(mode);
        if (mode === get().playMode && loopMode === get().loopMode) {
            return;
        }
        setStoredString('player_play_mode', mode);
        setStoredString('player_loop_mode', loopMode);
        set({ playMode: mode, loopMode });
        setStatusMessage({
            type: 'success',
            text: i18n.t(playModeLabelKey(mode)),
            nonce: Date.now(),
        });
    },
}));

/**
 * The AudioSettings half of the former settings snapshot, for the surfaces that
 * legitimately edit this whole domain at once. Ordinary consumers select one field instead.
 */
export const selectAudioSettingsSnapshot = (state: AudioSettingsState) => ({
    audioQuality: state.audioQuality,
    enableMediaCache: state.enableMediaCache,
    mediaCacheLimitGb: state.mediaCacheLimitGb,
    queueAddBehavior: state.queueAddBehavior,
    autoPlayOnLaunch: state.autoPlayOnLaunch,
    neteaseScrobbleEnabled: state.neteaseScrobbleEnabled,
    playbackFadeEnabled: state.playbackFadeEnabled,
    autoSkipUnplayable: state.autoSkipUnplayable,
    trackClickPlaysFilteredOnly: state.trackClickPlaysFilteredOnly,
    audioOutputDeviceId: state.audioOutputDeviceId,
    audioEqualizerSettings: state.audioEqualizerSettings,
    isAudioEqualizerOpen: state.isAudioEqualizerOpen,
    volume: state.volume,
    isMuted: state.isMuted,
    loopMode: state.loopMode,
    playMode: state.playMode,
    setAudioQuality: state.setAudioQuality,
    handleToggleMediaCache: state.handleToggleMediaCache,
    handleSetMediaCacheLimitGb: state.handleSetMediaCacheLimitGb,
    handleSetQueueAddBehavior: state.handleSetQueueAddBehavior,
    handleToggleAutoPlayOnLaunch: state.handleToggleAutoPlayOnLaunch,
    handleToggleNeteaseScrobble: state.handleToggleNeteaseScrobble,
    handleTogglePlaybackFade: state.handleTogglePlaybackFade,
    handleToggleAutoSkipUnplayable: state.handleToggleAutoSkipUnplayable,
    handleToggleTrackClickPlaysFilteredOnly: state.handleToggleTrackClickPlaysFilteredOnly,
    handleSetAudioOutputDeviceId: state.handleSetAudioOutputDeviceId,
    handleSetAudioEqualizerSettings: state.handleSetAudioEqualizerSettings,
    handleApplyAudioSoundPreset: state.handleApplyAudioSoundPreset,
    openAudioEqualizer: state.openAudioEqualizer,
    closeAudioEqualizer: state.closeAudioEqualizer,
    handleSetVolume: state.handleSetVolume,
    handleToggleMute: state.handleToggleMute,
    handleToggleLoopMode: state.handleToggleLoopMode,
});

// Module-level handles for the assembly layer; actions need no subscription, so importing them
// where they are used keeps App.tsx out of the chain (see setStatusMessage).
export const handleSetVolume = (val: number) => useAudioSettingsStore.getState().handleSetVolume(val);
export const handleToggleMute = () => useAudioSettingsStore.getState().handleToggleMute();
export const setAudioQuality = (quality: AudioQuality) => useAudioSettingsStore.getState().setAudioQuality(quality);
