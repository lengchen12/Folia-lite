// src/services/formatSupport.ts
//
// One place that says which audio formats this app knows, and which engine can decode them.
// The library scanner and the playback path used to keep three copies of these expressions; when
// they drift apart a file is indexed as a song and then fails to make a sound. Everything that has
// to answer "can we play this?" now asks this file.

/** What can decode a file this app indexed: Chromium's own decoders, mpv only, or nothing known. */
export type AudioFileClass = 'web' | 'hifi-only' | 'unknown';

/** Formats Chromium decodes on its own: the `<audio>` element can play these. */
const WEB_AUDIO_FORMATS = ['mp3', 'flac', 'm4a', 'wav', 'ogg', 'opus', 'aac'] as const;

/**
 * Formats Chromium's decoder refuses but mpv decodes (the library still indexes them: the HiFi
 * route hands the file straight to mpv). Without mpv installed they stay unplayable.
 */
const HIFI_ONLY_AUDIO_FORMATS = ['alac', 'ape', 'wv', 'tta', 'wma', 'aif', 'aiff', 'caf', 'dsf', 'dff'] as const;

const WEB_AUDIO_EXTENSIONS = new RegExp(`\\.(${WEB_AUDIO_FORMATS.join('|')})$`, 'i');
const HIFI_ONLY_AUDIO_EXTENSIONS = new RegExp(`\\.(${HIFI_ONLY_AUDIO_FORMATS.join('|')})$`, 'i');
const KNOWN_AUDIO_EXTENSIONS = new RegExp(`\\.(${[...WEB_AUDIO_FORMATS, ...HIFI_ONLY_AUDIO_FORMATS].join('|')})$`, 'i');

/** Every extension this app indexes, browser-playable first. */
export const KNOWN_AUDIO_FORMATS: readonly string[] = [...WEB_AUDIO_FORMATS, ...HIFI_ONLY_AUDIO_FORMATS];

/** The extension of a file name, lower case, without the dot; `null` when there is none. */
export const audioExtensionOf = (name: string): string | null => {
    const match = /\.([A-Za-z0-9]+)$/.exec(name);
    return match ? match[1].toLowerCase() : null;
};

/**
 * Which engine has to decode this file. `unknown` is not "unplayable": it means this app does not
 * index that extension at all, so the answer depends on Chromium — which is what playback already
 * assumes when it hands the element a URL.
 */
export const classifyAudioFile = (name: string): AudioFileClass => {
    if (WEB_AUDIO_EXTENSIONS.test(name)) return 'web';
    if (HIFI_ONLY_AUDIO_EXTENSIONS.test(name)) return 'hifi-only';
    return 'unknown';
};

/** True for both formats this app indexes; the scanner's "is this file a song?" question. */
export const isKnownAudioFile = (name: string): boolean => KNOWN_AUDIO_EXTENSIONS.test(name);

/** True when the `<audio>` element is expected to decode the file. */
export const isBrowserPlayableAudioFile = (name: string): boolean => WEB_AUDIO_EXTENSIONS.test(name);

/** True when only the HiFi engine (mpv) can decode the file. */
export const isHifiOnlyAudioFile = (name: string): boolean => HIFI_ONLY_AUDIO_EXTENSIONS.test(name);

/** A path or file name with its audio extension removed (sidecar lyric and cover lookups use it). */
export const stripAudioExtension = (name: string): string => name.replace(KNOWN_AUDIO_EXTENSIONS, '');
