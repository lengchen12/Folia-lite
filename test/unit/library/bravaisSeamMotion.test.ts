import { describe, expect, it, vi } from 'vitest';
import { playSeamFlipOut } from '@/library/suites/bravais/bravaisSeamMotion';
import { BRAVAIS_REDUCED_FADE_MS, BRAVAIS_SEAM_FLIP_OUT_MS } from '@/library/suites/bravais/bravaisConstants';

const fakeElement = () => {
    const animate = vi.fn(() => ({}));
    return {
        animate,
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
    } as unknown as HTMLElement & { animate: ReturnType<typeof vi.fn> };
};

describe('playSeamFlipOut', () => {
    it('uses the shared flip-out duration', () => {
        const element = fakeElement();
        playSeamFlipOut(element, 'y', false);
        expect(element.animate).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({ duration: BRAVAIS_SEAM_FLIP_OUT_MS }),
        );
    });

    it('keeps the reduced-motion fade duration whatever the override says', () => {
        const element = fakeElement();
        playSeamFlipOut(element, 'y', true);
        expect(element.animate).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({ duration: BRAVAIS_REDUCED_FADE_MS / 2 }),
        );
        expect(element.setAttribute).toHaveBeenCalledWith('data-bravais-seam-flip', 'fade-out');
    });
});
