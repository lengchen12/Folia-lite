import { describe, expect, it } from 'vitest';
import {
    DEFAULT_INSTRUMENTAL_GENRES,
    INSTRUMENTAL_GENRE_LIMIT,
    instrumentalGenreOfSong,
    isInstrumentalGenre,
    matchedInstrumentalGenre,
    normalizeInstrumentalGenres,
} from '../../../src/services/instrumentalGenres';

// test/unit/services/instrumentalGenres.test.ts
// The rule that decides "this is a soundtrack, do not go looking for lyrics". It has to tolerate
// how tags are actually written (Soundtrack / Original Soundtrack / Soundtracks, "Score; BGM")
// without turning short names into false positives (OST inside Ghost, Score inside Underscore).

describe('normalizeInstrumentalGenres', () => {
    it('splits on the separators people actually type', () => {
        expect(normalizeInstrumentalGenres('Soundtrack, OST、Score; BGM\nInstrumental')).toEqual([
            'Soundtrack',
            'OST',
            'Score',
            'BGM',
            'Instrumental',
        ]);
    });

    it('drops empties and repeats, ignoring case', () => {
        expect(normalizeInstrumentalGenres('OST, , ost ,Soundtrack,  ')).toEqual(['OST', 'Soundtrack']);
    });

    it('keeps the list bounded', () => {
        const raw = Array.from({ length: INSTRUMENTAL_GENRE_LIMIT + 5 }, (_, index) => `genre-${index}`).join(',');
        expect(normalizeInstrumentalGenres(raw)).toHaveLength(INSTRUMENTAL_GENRE_LIMIT);
    });

    it('accepts an array and an empty input', () => {
        expect(normalizeInstrumentalGenres(['Score', ' score '])).toEqual(['Score']);
        expect(normalizeInstrumentalGenres(undefined)).toEqual([]);
        expect(normalizeInstrumentalGenres('')).toEqual([]);
    });
});

describe('matchedInstrumentalGenre', () => {
    const markers = DEFAULT_INSTRUMENTAL_GENRES;

    it('matches a genre that carries the marker as a prefix', () => {
        expect(matchedInstrumentalGenre(['Soundtracks'], markers)).toBe('Soundtracks');
        expect(matchedInstrumentalGenre(['Original Soundtrack'], markers)).toBe('Original Soundtrack');
    });

    it('does not match a short marker inside a longer word', () => {
        expect(matchedInstrumentalGenre(['Ghost'], markers)).toBeNull();
        expect(matchedInstrumentalGenre(['Underscore'], markers)).toBeNull();
    });

    it('matches a long marker as a word ending', () => {
        expect(matchedInstrumentalGenre(['Neo-Classical Score'], markers)).toBe('Neo-Classical Score');
    });

    it('returns null when nothing is set', () => {
        expect(matchedInstrumentalGenre(['Rock'], markers)).toBeNull();
        expect(matchedInstrumentalGenre([], markers)).toBeNull();
        expect(matchedInstrumentalGenre(['Soundtrack'], [])).toBeNull();
    });
});

describe('song helpers', () => {
    it('reads the genres off a song row', () => {
        expect(isInstrumentalGenre(['BGM'], DEFAULT_INSTRUMENTAL_GENRES)).toBe(true);
        expect(isInstrumentalGenre(['Pop'], DEFAULT_INSTRUMENTAL_GENRES)).toBe(false);
        expect(instrumentalGenreOfSong({ genres: ['Film Score'] }, DEFAULT_INSTRUMENTAL_GENRES)).toBe('Film Score');
        expect(instrumentalGenreOfSong({ genres: ['Pop'] }, DEFAULT_INSTRUMENTAL_GENRES)).toBeNull();
        expect(instrumentalGenreOfSong({}, DEFAULT_INSTRUMENTAL_GENRES)).toBeNull();
    });
});
