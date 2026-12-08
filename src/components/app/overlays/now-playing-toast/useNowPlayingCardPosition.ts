import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { useMotionValue, type MotionValue } from 'framer-motion';
import { clampCardPoint, resolveCardPoint, type CardViewport, type NowPlayingCardPosition } from '../../../../utils/nowPlayingCardPosition';

// The card only lives in an OBS browser source now, which hands it the position it was configured
// with. Pointer-frequency writes stay in MotionValues so the follow of the bottom bar is free.
export const useNowPlayingCardPosition = (
    frame: RefObject<HTMLDivElement | null>,
    size: { width: number; height: number },
    bottom: MotionValue<number>,
    visible: boolean,
    invalidate: () => void,
    /** A position from elsewhere (an OBS source has no copy of the settings store); undefined reads the store. */
    savedOverride?: NowPlayingCardPosition | null,
) => {
    const saved = savedOverride ?? null;
    const left = useMotionValue(24);
    const top = useMotionValue(0);
    const viewport = (): CardViewport => ({
        width: window.innerWidth, height: window.innerHeight,
        cardWidth: frame.current?.offsetWidth ?? size.width,
        cardHeight: frame.current?.offsetHeight ?? size.height,
    });
    const apply = () => {
        const point = clampCardPoint(resolveCardPoint(saved, viewport(), bottom.get()), viewport());
        left.set(point.x);
        top.set(point.y);
        invalidate();
    };

    useLayoutEffect(() => {
        if (!visible) return;
        apply();
        const unsubscribe = bottom.on('change', () => {
            if (saved === null) apply();
        });
        window.addEventListener('resize', apply);
        return () => { unsubscribe(); window.removeEventListener('resize', apply); };
    }, [saved, visible, size.width, size.height]);
    useEffect(() => {
        if (!visible) return;
        invalidate();
    }, [visible, invalidate]);

    return { style: saved !== null ? { left, top } : { left: 24, bottom } };
};
