// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { playDeckUntilRunning, whenDeckCarriesSource } from '@/player/useLocalAudio';

// test/unit/player/localAudioDeckStart.test.ts
// The two waits that keep `playSong` honest on the Web engine:
// - the deck's `src` comes from React (`audioSrc`), so playback must wait for that commit;
// - React writes the attribute a second time and Chromium silently resets the element, so a
//   `play()` that resolved is not proof that the song is running.

type FakeDeck = {
    deck: HTMLAudioElement;
    play: ReturnType<typeof vi.fn>;
    isPaused: () => boolean;
};

const fakeDeck = (options: { resets?: number; rejections?: number } = {}): FakeDeck => {
    const deck = document.createElement('audio');
    let resets = options.resets ?? 0;
    let rejections = options.rejections ?? 0;
    let paused = true;
    Object.defineProperty(deck, 'paused', { configurable: true, get: () => paused });
    Object.defineProperty(deck, 'currentSrc', { configurable: true, get: () => deck.getAttribute('src') ?? '' });
    Object.defineProperty(deck, 'src', {
        configurable: true,
        get: () => deck.getAttribute('src') ?? '',
        set: (value: string) => { deck.setAttribute('src', value); },
    });
    const play = vi.fn(async () => {
        if (rejections > 0) {
            rejections -= 1;
            throw new DOMException('The play() request was interrupted by a new load request.', 'AbortError');
        }
        paused = false;
        if (resets > 0) {
            resets -= 1;
            // The commit lands right after this play() resolved: the element is reset silently.
            setTimeout(() => {
                paused = true;
                deck.dispatchEvent(new Event('pause'));
            }, 0);
        }
    });
    deck.play = play as unknown as HTMLMediaElement['play'];
    return { deck, play, isPaused: () => paused };
};

describe('whenDeckCarriesSource', () => {
    it('returns as soon as the commit wrote this URL', async () => {
        const { deck } = fakeDeck();
        deck.setAttribute('src', 'blob:new');
        await expect(whenDeckCarriesSource(deck, 'blob:new')).resolves.toBe(true);
        expect(deck.getAttribute('src')).toBe('blob:new');
    });

    it('hears the commit land after the wait began', async () => {
        const { deck } = fakeDeck();
        const pending = whenDeckCarriesSource(deck, 'blob:new');
        deck.setAttribute('src', 'blob:new');
        await expect(pending).resolves.toBe(true);
    });

    it('writes the attribute itself when no commit arrives', async () => {
        vi.useFakeTimers();
        try {
            const { deck } = fakeDeck();
            const pending = whenDeckCarriesSource(deck, 'blob:new');
            await vi.advanceTimersByTimeAsync(700);
            await expect(pending).resolves.toBe(false);
            expect(deck.getAttribute('src')).toBe('blob:new');
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('playDeckUntilRunning', () => {
    it('resolves once the element is running', async () => {
        const { deck, play, isPaused } = fakeDeck();
        await expect(playDeckUntilRunning(deck)).resolves.toBeUndefined();
        expect(play).toHaveBeenCalledOnce();
        expect(isPaused()).toBe(false);
    });

    it('plays again when the commit reset the element', async () => {
        const { deck, play, isPaused } = fakeDeck({ resets: 1 });
        await expect(playDeckUntilRunning(deck)).resolves.toBeUndefined();
        expect(play.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(isPaused()).toBe(false);
    });

    it('rethrows when every attempt is interrupted', async () => {
        const { deck } = fakeDeck({ rejections: 4 });
        await expect(playDeckUntilRunning(deck)).rejects.toMatchObject({ name: 'AbortError' });
    });
});
