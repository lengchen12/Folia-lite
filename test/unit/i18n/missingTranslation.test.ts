import { describe, expect, it } from 'vitest';
import { resolveMissingTranslation } from '../../../src/i18n/missingTranslation';
import { resolvePlayerControlSlot } from '../../../src/components/floating-player/playerControlSlotActions';
import en from '../../../src/i18n/locales/en';
import zhCN from '../../../src/i18n/locales/zh-CN';

// test/unit/i18n/missingTranslation.test.ts
// Verifies the missing-key fallback order used by the global i18n configuration.

describe('missing translation fallback', () => {
    const fallbacks = { 'known.key': '中文兜底' };

    it('prefers the bundled Chinese fallback', () => {
        expect(resolveMissingTranslation(fallbacks, 'known.key', 'Runtime default')).toBe('中文兜底');
    });

    it('uses the runtime default before exposing the translation key', () => {
        expect(resolveMissingTranslation(fallbacks, 'dynamic.key', 'Runtime default')).toBe('Runtime default');
        expect(resolveMissingTranslation(fallbacks, 'dynamic.key')).toBe('dynamic.key');
    });
});


describe('player and playlist controls translations', () => {
    const playerControlKeys = [
        'play',
        'pause',
        'like',
        'unlike',
        'loopOff',
        'loopAll',
        'loopOne',
    ] as const;

    it.each(playerControlKeys)('defines player.%s in both locales', key => {
        expect((en.player as Record<string, string>)[key]).toBeTruthy();
        expect((zhCN.player as Record<string, string>)[key]).toBeTruthy();
    });

    it('defines ui.generateAITheme as 生成AI主题 / Generate AI Theme', () => {
        expect(en.ui.generateAITheme).toBe('Generate AI Theme');
        expect(zhCN.ui.generateAITheme).toBe('生成AI主题');
    });
});

describe('player control slot loop action resolution', () => {
    it.each([
        ['list-play', 'player.loopListPlay'],
        ['list-loop', 'player.loopAll'],
        ['shuffle', 'player.loopShuffle'],
        ['one-loop', 'player.loopOne'],
        ['one-play', 'player.loopOnePlay'],
    ] as const)('resolves loop slot labelKey for playMode=%s', (playMode, expectedKey) => {
        const slot = resolvePlayerControlSlot('loop', {
            playMode,
            onToggleLoop: () => {},
            canPrev: true,
            canNext: true,
            onPrev: () => {},
            onNext: () => {},
            onLike: () => {},
            isLiked: false,
            songRating: null,
            likeDisabled: false,
            onTasteVote: () => {},
            canVoteTaste: false,
            canAddToPlaylist: false,
            onAddToPlaylist: () => { },
            openSongInfo: () => {},
            invokeCommandById: () => {},
            canInvokeCommandById: () => true,
        });
        expect(slot.labelKey).toBe(expectedKey);
    });
});


