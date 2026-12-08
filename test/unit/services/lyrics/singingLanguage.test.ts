// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
    SINGING_LANGUAGE_STORAGE_KEY,
    getSingingLanguage,
    setSingingLanguage,
} from '../../../../src/services/lyrics/singingLanguage';

describe('singing language override', () => {
    afterEach(() => {
        window.localStorage.clear();
    });

    it('starts with nothing chosen: auto', () => {
        expect(getSingingLanguage('song-1')).toBeNull();
    });

    it('remembers a choice per song', () => {
        setSingingLanguage('song-1', 'zh');
        setSingingLanguage('song-2', 'en');
        expect(getSingingLanguage('song-1')).toBe('zh');
        expect(getSingingLanguage('song-2')).toBe('en');
        expect(getSingingLanguage('song-3')).toBeNull();
    });

    it('forgets the choice when set back to auto', () => {
        setSingingLanguage('song-1', 'zh');
        setSingingLanguage('song-1', null);
        expect(getSingingLanguage('song-1')).toBeNull();
    });

    it('treats a broken payload as auto instead of throwing', () => {
        window.localStorage.setItem(SINGING_LANGUAGE_STORAGE_KEY, '{not json');
        expect(getSingingLanguage('song-1')).toBeNull();
        window.localStorage.setItem(SINGING_LANGUAGE_STORAGE_KEY, JSON.stringify({ 'song-1': 'klingon' }));
        expect(getSingingLanguage('song-1')).toBeNull();
    });
});
