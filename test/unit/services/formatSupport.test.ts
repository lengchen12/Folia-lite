import { describe, expect, it } from 'vitest';
import {
    KNOWN_AUDIO_FORMATS,
    audioExtensionOf,
    classifyAudioFile,
    isBrowserPlayableAudioFile,
    isHifiOnlyAudioFile,
    isKnownAudioFile,
    stripAudioExtension,
} from '@/services/formatSupport';

// test/unit/services/formatSupport.test.ts
// The one answer to "can this app play that file, and with which engine?". The scanner indexes a
// file with this answer and playback starts it with the same one, so a format cannot be indexed as
// a song and then handed to a decoder that refuses it.

describe('classifyAudioFile', () => {
    it.each(['song.mp3', 'song.FLAC', 'take.m4a', 'loop.wav', 'field.ogg', 'voice.opus', 'radio.aac'])(
        'sends %s to the element',
        (name) => {
            expect(classifyAudioFile(name)).toBe('web');
        },
    );

    it.each(['master.alac', 'rip.ape', 'live.wv', 'take.tta', 'old.wma', 'mix.aif', 'mix.aiff', 'studio.caf', 'one.dsf', 'one.dff'])(
        'sends %s to the HiFi engine only',
        (name) => {
            expect(classifyAudioFile(name)).toBe('hifi-only');
        },
    );

    it('calls anything else unknown rather than unplayable', () => {
        expect(classifyAudioFile('notes.txt')).toBe('unknown');
        expect(classifyAudioFile('cover.jpg')).toBe('unknown');
        expect(classifyAudioFile('no-extension')).toBe('unknown');
    });

    it('reads the last extension of a path, not the first', () => {
        expect(classifyAudioFile('live.2024.ape')).toBe('hifi-only');
        expect(classifyAudioFile('album.flac.lrc')).toBe('unknown');
    });
});

describe('isKnownAudioFile', () => {
    it('is true for every format the app indexes', () => {
        for (const format of KNOWN_AUDIO_FORMATS) {
            expect(isKnownAudioFile(`track.${format}`)).toBe(true);
        }
    });

    it('is false for the sidecars that sit next to a track', () => {
        expect(isKnownAudioFile('track.lrc')).toBe(false);
        expect(isKnownAudioFile('cover.jpg')).toBe(false);
    });
});

describe('the engine questions', () => {
    it('splits the two engines over the same list the scanner uses', () => {
        for (const format of KNOWN_AUDIO_FORMATS) {
            const name = `track.${format}`;
            expect(isBrowserPlayableAudioFile(name) !== isHifiOnlyAudioFile(name)).toBe(true);
        }
    });
});

describe('stripAudioExtension', () => {
    it('removes the audio extension and keeps the rest of the path', () => {
        expect(stripAudioExtension('Artist/Album/01 Track.flac')).toBe('Artist/Album/01 Track');
        expect(stripAudioExtension('Artist/Album/01 Track.APE')).toBe('Artist/Album/01 Track');
    });

    it('leaves a name it does not recognise alone', () => {
        expect(stripAudioExtension('Artist/Album/cover.jpg')).toBe('Artist/Album/cover.jpg');
    });
});

describe('audioExtensionOf', () => {
    it('answers in lower case without the dot', () => {
        expect(audioExtensionOf('Track.DSF')).toBe('dsf');
        expect(audioExtensionOf('no-extension')).toBeNull();
    });
});
