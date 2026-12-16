import { useEffect, useMemo, useRef, useState } from 'react';
import { MOTION_MS } from '../../motion/tokens';
import { COVER_MAX_SIZE, COVER_SIZE_STEPS, getSizedCoverUrl, resolveCoverSizeStep } from '../../utils/coverUrl';
import { markStartupOnce } from '../../services/debug/startupTrace';

// src/components/wall/useWallPosterArtwork.ts
// Picks which variant of a cover one poster paints. The wall draws the same list (the play queue,
// or the explore page's entries) at four gears and repeats it across the plane, so handing every
// card the provider's original meant a full-size decode per instance; a card asks for the step its
// own box needs instead.

/**
 * Variants known to have decoded. A poster that pans back in, or one of the other instances of the
 * same song that a repeating wall always has, can paint one of these on its first frame instead of
 * fading up from the empty card colour. Insertion ordered, oldest evicted first; only upgrades are
 * recorded, so this stays far smaller than the number of posters on screen.
 */
const MAX_TRACKED_VARIANTS = 20000;
/**
 * How long a failed decode is remembered. Long enough that a genuinely missing cover does not get
 * asked for on every re-render, short enough that a failure caused by a busy renderer heals itself.
 */
const FAILURE_MEMORY_MS = 4000;
const decodedVariants = new Map<string, true>();
/** In-flight decodes, so one URL is fetched once however many posters want it at the same moment. */
const decodingVariants = new Map<string, Promise<boolean>>();
/**
 * Variants that would not load. A local cover whose binary is missing from the asset store answers
 * 404 for every size, and without this a card would ask again on each gear change and each press.
 * Bounded like the decoded set, and for the same reason.
 */
const failedVariants = new Map<string, true>();
/**
 * What each cover was last painted as, across every poster and across remounts.
 *
 * The wall rebuilds its tiles whenever the library finishes a load or a slot changes content, and
 * every rebuild used to start each poster from "nothing decoded": the picture it had been showing
 * vanished, then came back once the variant decoded again. That is the wall flickering blank a few
 * seconds after it looked fine. Remembering the painted URL per cover makes a rebuilt tile paint
 * the same picture on its first frame - the browser already holds the bitmap, so there is no fetch
 * and no blank frame.
 */
const paintedVariants = new Map<string, PosterArtwork>();

const rememberPainted = (artwork: PosterArtwork): void => {
    if (!artwork.cover || !artwork.url) return;
    paintedVariants.delete(artwork.cover);
    paintedVariants.set(artwork.cover, artwork);
    while (paintedVariants.size > MAX_TRACKED_VARIANTS) {
        const oldest = paintedVariants.keys().next().value;
        if (oldest === undefined) break;
        paintedVariants.delete(oldest);
    }
};

/** Ladder step the URL was cut at; `Infinity` stands for `COVER_MAX_SIZE`, never the provider's own asset. */
type PosterArtwork = {
    /** Cover this variant came from. A queue shift can point one slot at a different song. */
    cover: string;
    step: number;
    url: string;
};

const remember = (registry: Map<string, true>, url: string): void => {
    registry.delete(url);
    registry.set(url, true);
    while (registry.size > MAX_TRACKED_VARIANTS) {
        const oldest = registry.keys().next().value;
        if (oldest === undefined) break;
        registry.delete(oldest);
    }
};

const variantUrl = (cover: string, step: number): string => (
    getSizedCoverUrl(cover, Number.isFinite(step) ? step : COVER_MAX_SIZE)
);

// Waits for a decoded frame rather than a load event: the swap that follows is then a repaint of
// something already rasterized, instead of a decode landing in the middle of the expansion spring.
const decodeVariant = (url: string): Promise<boolean> => {
    if (!url || typeof Image === 'undefined' || failedVariants.has(url)) return Promise.resolve(false);
    const pending = decodingVariants.get(url);
    if (pending) return pending;

    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    const request = (typeof image.decode === 'function'
        ? image.decode()
        : new Promise<void>((resolve, reject) => {
            image.onload = () => resolve();
            image.onerror = () => reject(new Error(`Cover variant failed: ${url}`));
        }))
        .then(() => {
            remember(decodedVariants, url);
            markStartupOnce('firstCover');
            return true;
        })
        .catch(() => {
            remember(failedVariants, url);
            // A decode that fails while the renderer is under load (a batch of bitmap evictions, a
            // resize storm) says nothing about the file. Forget the verdict after a few seconds so
            // the tile tries again instead of staying blank for the rest of the session.
            setTimeout(() => { failedVariants.delete(url); }, FAILURE_MEMORY_MS);
            return false;
        })
        .finally(() => { decodingVariants.delete(url); });
    decodingVariants.set(url, request);
    return request;
};

/**
 * Best variant of `cover` this box can paint without waiting: its own step when that is already
 * decoded, otherwise the sharpest decoded step below it, which is blurry for a moment but beats an
 * empty card. Stand-ins are only ever coarser - reaching for a decoded step above the box would
 * hand a thumbnail-sized card the full-size bitmap some other card pulled, which is the cost this
 * whole path exists to avoid. With nothing decoded the box's own step is returned and simply loads.
 */
const pickDisplay = (cover: string, targetStep: number): PosterArtwork => {
    const painted = paintedVariants.get(cover);
    if (painted) return painted;
    const targetUrl = variantUrl(cover, targetStep);
    if (decodedVariants.has(targetUrl)) return { cover, step: targetStep, url: targetUrl };

    for (let index = COVER_SIZE_STEPS.length - 1; index >= 0; index -= 1) {
        const step = COVER_SIZE_STEPS[index];
        if (step >= targetStep) continue;
        const url = variantUrl(cover, step);
        if (decodedVariants.has(url)) return { cover, step, url };
    }

    // Nothing decoded yet, so the target size pays for its own resize: on a cold wall that is a
    // full-size decode, a downscale and a JPEG encode behind a queue two deep, and the tile sits on
    // its empty colour for the whole of it. A local cover already has its 256px file on disk, so the
    // first frame paints that and the upgrade above takes over as soon as the sharper copy is
    // decoded. Providers are not asked twice for one box: their URLs are the same picture at any
    // size, so the extra fetch buys nothing here.
    if (cover.startsWith('folia-cover:') && targetStep > COVER_SIZE_STEPS[0]) {
        return { cover, step: COVER_SIZE_STEPS[0], url: variantUrl(cover, COVER_SIZE_STEPS[0]) };
    }

    return { cover, step: targetStep, url: targetUrl };
};

/** 这个尺寸的封面已经判定读不出来（本地资源丢了、文件坏了）。卡片据此换成程序化封面。 */
export const hasWallPosterArtworkFailed = (url: string): boolean => failedVariants.has(url);

/** Fetches the variant a box of `sizePx` will need, off the path of the interaction that opens it. */
export const prewarmWallPosterArtwork = (cover: string | undefined, sizePx: number): void => {
    if (!cover) return;
    const url = variantUrl(cover, resolveCoverSizeStep(sizePx));
    if (!url || decodedVariants.has(url) || failedVariants.has(url)) return;
    void decodeVariant(url);
};

/**
 * Artwork one poster should paint for a box `sizePx` device pixels across.
 *
 * The returned URL moves up to the step the box deserves only once that step has finished decoding,
 * so a card that changes gear keeps painting what it already had for the length of the reflow
 * instead of blanking. It never trades back down either: a collapsed card holding a sharper copy
 * costs nothing to keep, while dropping to a smaller variant would buy a refetch and a second swap.
 */
const usePosterArtworkUrl = (cover: string | undefined, sizePx: number): string => {
    const lastPainted = useRef<{ cover: string; url: string }>({ cover: '', url: '' });
    const source = cover ?? '';
    const targetStep = resolveCoverSizeStep(sizePx);
    const [ready, setReady] = useState<PosterArtwork>(() => pickDisplay(source, targetStep));
    // Recomputed only when this slot changes song; the artwork of the previous one must not linger.
    const current = useMemo(
        () => (ready.cover === source ? ready : pickDisplay(source, targetStep)),
        [ready, source, targetStep],
    );

    useEffect(() => {
        if (!source || (current.cover === source && current.step >= targetStep)) return;
        const url = variantUrl(source, targetStep);
        const upgrade = () => setReady({ cover: source, step: targetStep, url });
        if (decodedVariants.has(url)) {
            upgrade();
            return;
        }
        let cancelled = false;
        void decodeVariant(url).then(decoded => {
            if (decoded && !cancelled) upgrade();
        });
        return () => { cancelled = true; };
    }, [current, source, targetStep]);

    // A tile always has an address to paint: with nothing decoded yet, hand the browser the box's
    // own variant and let it load. Waiting for decode() first is what left a wall of empty frames.
    const resolved = current.url || (source ? variantUrl(source, targetStep) : '');
    if (source && resolved) {
        rememberPainted({ cover: source, step: current.cover === source ? current.step : targetStep, url: resolved });
    }
    // Whatever this slot was already painting stays on screen. A registry miss, a gear change or a
    // remount used to paint nothing for as long as the next variant took to arrive, and a wall of
    // sixty cards showed sixty empty frames for it. Only a different cover may empty this slot.
    const remembered = lastPainted.current;
    if (resolved) {
        if (remembered.cover !== source || remembered.url !== resolved) lastPainted.current = { cover: source, url: resolved };
    } else if (remembered.cover !== source) {
        lastPainted.current = { cover: source, url: '' };
    }
    return lastPainted.current.url;
};

/** The URL alone: for callers that paint it in one layer and do not care about the swap. */
export const useWallPosterArtwork = (cover: string | undefined, sizePx: number): string => (
    usePosterArtworkUrl(cover, sizePx)
);

/**
 * What one poster paints, split into the layer it already had and the one arriving.
 *
 * The ladder swaps variants as they decode, and until this split that swap was a straight
 * `background-image` assignment: the blurry stand-in vanished and the sharp copy appeared in the
 * same frame. It is cheap - both bitmaps are decoded by then - but it reads as a flicker, and on a
 * cold start it is the only thing happening on the poster, so it reads as the cover "arriving".
 *
 * `base` is what the box paints; `incoming`, when set, is a second layer the caller draws over it
 * and fades in. Once the fade is over both are the same picture and the layer is dropped, so a
 * settled poster is exactly one background again - the wall repeats a poster dozens of times and
 * must not pay for a second layer at rest.
 */
export type WallArtworkFade = {
    /** Variant painted underneath right now; empty when there is nothing to paint yet. */
    base: string;
    /** Variant fading in over `base`; null once the swap has been taken. */
    incoming: string | null;
};

export const useWallPosterArtworkFade = (cover: string | undefined, sizePx: number): WallArtworkFade => {
    const url = usePosterArtworkUrl(cover, sizePx);
    const source = cover ?? '';
    // 只给最大那一档画那一层。播放页那张卡、展开后的那张都落在这一档，而墙上一屏几十个小格随时在同一次
    // 换档里一起变——那里多一层 220ms 的合成不值得，也正是这个仓库一直在省的东西。
    // 状态仍然一直跟着走：小格长大成最大一档时（展开那张卡），base 必须是它刚才画的那张，否则卡会在
    // 长大的那一刻先掉回兜底色、再淡进来。
    const fade = resolveCoverSizeStep(sizePx) >= COVER_SIZE_STEPS[COVER_SIZE_STEPS.length - 1];
    const [state, setState] = useState<{ cover: string; base: string; incoming: string | null }>(
        () => ({ cover: source, base: '', incoming: url || null }),
    );

    // A slot that starts pointing at another song must not fade the old picture into the new one:
    // there is nothing to cross-fade between two different covers, so the new one starts from the
    // card's own fallback colour.
    const held = state.cover === source ? state : { cover: source, base: '', incoming: url || null };

    // 小格时期画的是哪一张。展开成最大一档的那一刻，这一张就是淡入的底——少了它，卡会先掉回兜底色
    // 再淡进来，比直换还难看。写在这里而不是渲染里，是因为它只需要「上一帧画过什么」。
    const previousUrl = useRef('');
    useEffect(() => {
        if (!fade) previousUrl.current = url;
    }, [fade, url]);

    useEffect(() => {
        setState(prev => {
            if (prev.cover !== source) return { cover: source, base: '', incoming: url || null };
            if (prev.incoming === url) return prev;
            if (prev.base === url) return prev.incoming ? { ...prev, incoming: null } : prev;
            return { ...prev, incoming: url || null };
        });
    }, [source, url]);

    // The layer is only there for the length of the fade; after that the base is the picture and the
    // caller stops drawing a second one. Owned here rather than by an animation-end event so a
    // poster that leaves the viewport mid-fade still settles.
    useEffect(() => {
        const landing = held.incoming;
        if (!landing) return undefined;
        const timer = window.setTimeout(() => {
            setState(prev => (
                prev.incoming === landing
                    ? { cover: prev.cover, base: landing, incoming: null }
                    : prev
            ));
        }, MOTION_MS.coverCrossFade + 40);
        return () => window.clearTimeout(timer);
    }, [held.incoming]);

    return { base: fade ? (held.base || previousUrl.current) : url, incoming: fade ? held.incoming : null };
};
