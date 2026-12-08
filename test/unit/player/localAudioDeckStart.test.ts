import { describe, expect, it, vi } from 'vitest';
import { playDeckUntilRunning, whenDeckCarriesSource } from '@/player/useLocalAudio';

// test/unit/player/localAudioDeckStart.test.ts
// The two waits that keep `playSong` honest on the Web engine:
// - the deck's `src` comes from React (`audioSrc`), so playback must wait for that commit;
// - React writes the attribute a second time and Chromium silently resets the element, so a
//   `play()` that resolved is not proof that the song is running.

type FakeDeck = {
    paused: boolean;
    play: ReturnType<typeof vi.fn>;
    getAttribute: (name: string) => string | null;
    currentSrc: string;
    src: string;
};

const fakeDeck = (options: { resets?: number; rejections?: number } = {}): FakeDeck => {
    let resets = options.resets ?? 0;
    let rejections = options.rejections ?? 0;
    const deck: FakeDeck = {
        paused: true,
        currentSrc: 'blob:old',
        src: '',
        getAttribute: () => null,
        play: vi.fn(async () => {
            if (rejections > 0) {
                rejections -= 1;
                throw new DOMException('The play() request was interrupted by a new load request.', 'AbortError');
            }
            deck.paused = false;
            if (resets > 0) {
                resets -= 1;
                // The commit lands right after this play() resolved: the element is reset silently.
                setTimeout(() => { deck.paused = true; }, 0);
            }
        }),
    };
    return deck;
};

describe('whenDeckCarriesSource', () => {
    it('returns as soon as the commit wrote this URL', async () => {
        const deck = fakeDeck();
        deck.getAttribute = name => (name === 'src' ? 'blob:new' : null);
        await expect(whenDeckCarriesSource(deck as unknown as HTMLAudioElement, 'blob:new')).resolves.toBe(true);
        expect(deck.src).toBe('');
    });

    it('writes the attribute itself when no commit arrives', async () => {
        vi.useFakeTimers();
        try {
            const deck = fakeDeck();
            const pending = whenDeckCarriesSource(deck as unknown as HTMLAudioElement, 'blob:new');
            await vi.advanceTimersByTimeAsync(700);
            await expect(pending).resolves.toBe(false);
            expect(deck.src).toBe('blob:new');
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('playDeckUntilRunning', () => {
    it('resolves once the element is running', async () => {
        const deck = fakeDeck();
        await expect(playDeckUntilRunning(deck as unknown as HTMLAudioElement)).resolves.toBeUndefined();
        expect(deck.play).toHaveBeenCalledOnce();
        expect(deck.paused).toBe(false);
    });

    it('plays again when the commit reset the element', async () => {
        const deck = fakeDeck({ resets: 1 });
        await expect(playDeckUntilRunning(deck as unknown as HTMLAudioElement)).resolves.toBeUndefined();
        expect(deck.play.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(deck.paused).toBe(false);
    });

    it('rethrows when every attempt is interrupted', async () => {
        const deck = fakeDeck({ rejections: 4 });
        await expect(playDeckUntilRunning(deck as unknown as HTMLAudioElement)).rejects.toMatchObject({ name: 'AbortError' });
    });
});
