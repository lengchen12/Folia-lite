// dev/perf/app/probe-artwork-swaps.mjs
// How long does a wall poster stay blurry after the page loads, and why?
//
// F5 (or a production launch) clears the module-level "already decoded" map in
// src/components/wall/useWallPosterArtwork.ts. Two things then happen on screen:
//
//   1. A poster paints a stand-in — for the album-wall mosaic the element carries TWO backgrounds,
//      `url(big), url(512)` (BravaisTile.tsx:411-413), so the 512 copy is stretched across a 3272 px
//      block until the big one arrives. The background-image string never changes, so watching it for
//      swaps sees nothing: what changes is which layer is on top.
//   2. The stand-in itself is chosen by `pickDisplay`, which can hand a coarser decoded step to a box
//      that wants a sharper one.
//
// This probe measures the real thing: it patches `HTMLImageElement.prototype.decode` before the app
// loads (that is exactly what useWallPosterArtwork calls), records when each cover URL finished
// decoding, and records when each slot first painted which URLs. From those two it derives, per tile,
// how long the visible (top) bitmap was missing after the tile had already painted.
//
//   node dev/perf/app/probe-artwork-swaps.mjs [--profile laptop] [--seconds 10] [--no-build]
//
// Writes dev/perf/.build/app/probe-artwork-swaps.json and prints the summary.

import fs from 'node:fs';
import path from 'node:path';
import { resolveProfile, sleep } from '../rig.mjs';
import { PROFILES_DIR, buildApp } from './launch.mjs';
import { openCollection } from './drive.mjs';
import { openSession } from './measure.mjs';

const argv = process.argv.slice(2);
const args = {};
for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const [key, inline] = token.slice(2).split('=');
    if (inline !== undefined) { args[key] = inline; continue; }
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) { args[key] = next; index += 1; } else { args[key] = true; }
}
const profileName = typeof args.profile === 'string' ? args.profile : 'laptop';
const seconds = Number(typeof args.seconds === 'string' ? args.seconds : 10);
const deviceScale = Number(typeof args.dpr === 'string' ? args.dpr : 1);
const outFile = path.join(process.cwd(), 'dev/perf/.build/app/probe-artwork-swaps.json');
const shots = Number(typeof args.shots === 'string' ? args.shots : 0);
const shotsDir = path.join(process.cwd(), 'dev/perf/.build/app/probe-artwork-shots');
const look = typeof args.look === 'string' ? args.look : null;
const album = typeof args.album === 'string' ? args.album : null;

// Installed on every new document, before the app's bundle.
const SAMPLER = `(() => {
    const state = { t0: performance.now(), mountedAt: null, settles: [], paints: [], decodes: [], failures: [], fallbacks: [], fallbackSeen: [] };
    window.__artworkSwaps = state;
    const at = () => Number((performance.now() - state.t0).toFixed(1));

    const stepOf = (url) => {
        const query = /[?&](?:size|w|param)=?(\\d+)/.exec(url);
        if (query) return Number(query[1]);
        const px = /(\\d{2,4})x(\\d{2,4})/.exec(url);
        return px ? Number(px[1]) : null;
    };

    const nativeDecode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function tracedDecode() {
        const url = this.currentSrc || this.src || '';
        const startedAt = at();
        return nativeDecode.call(this).then(
            () => { state.decodes.push({ url, step: stepOf(url), startedAt, endedAt: at(), ok: true }); },
            (error) => {
                state.failures.push({ url, step: stepOf(url), startedAt, endedAt: at() });
                throw error;
            },
        );
    };

    // The wall's camera settles over the first second or so. A cover that is painted while the plane is
    // still scaled up is stretched, and looks soft until the plane comes back down; that is a geometry
    // effect with no URL change at all, so record the plane transform and one slot's box alongside.
    const frames = [];
    const frameKey = () => {
        const stage = document.querySelector('[data-library-stage="bravais"]');
        if (!stage) return null;
        const world = stage.firstElementChild;
        const transform = world ? getComputedStyle(world).transform : 'none';
        const box = stage.querySelector('[data-bravais-slot]');
        const rect = box ? box.getBoundingClientRect() : null;
        return { transform, width: rect ? Number(rect.width.toFixed(1)) : null, height: rect ? Number(rect.height.toFixed(1)) : null };
    };
    const noteFrame = () => {
        const key = frameKey();
        if (!key || frames.length > 400) return;
        const previous = frames[frames.length - 1];
        if (previous && previous.transform === key.transform && previous.width === key.width) return;
        frames.push({ t: at(), ...key });
        state.frames = frames;
    };
    const urlsOf = (value) => (value && value !== 'none' ? [...value.matchAll(/"([^"]+)"/g)].map(match => match[1]) : []);
    const painted = new Map();
    const sample = () => {
        const stage = document.querySelector('[data-library-stage="bravais"]');
        if (!stage) return;
        if (state.mountedAt === null) state.mountedAt = at();
        for (const slot of stage.querySelectorAll('[data-bravais-slot]')) {
            const paints = slot.querySelectorAll('[style*="background-image"]');
            if (!paints.length) continue;
            const node = paints[paints.length - 1];
            const css = node.style.backgroundImage || '';
            const id = slot.getAttribute('data-bravais-slot');
            if (painted.get(id) === css) continue;
            painted.set(id, css);
            state.paints.push({ id, css, urls: urlsOf(css), t: at(), settling: stage.getAttribute('data-bravais-settling') === 'true' });
            const fallback = slot.querySelector('.bravais-tile-fallback > img');
            if (fallback && !state.fallbackSeen.includes(id)) state.fallbackSeen.push(id);
            if (fallback) state.fallbacks.push({ id, src: fallback.getAttribute('src') || '', t: at(), gone: false });
            else if ((state.fallbackSeen || []).includes(id)) state.fallbacks.push({ id, src: '', t: at(), gone: true });
        }
    };
    const loop = () => { try { noteFrame(); sample(); } catch (error) { state.error = String(error); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    const watch = () => {
        const stage = document.querySelector('[data-library-stage="bravais"]');
        if (!stage) { requestAnimationFrame(watch); return; }
        const observer = new MutationObserver(() => {
            if (stage.getAttribute('data-bravais-settling') !== 'true') state.settles.push(at());
        });
        observer.observe(stage, { attributes: true, attributeFilter: ['data-bravais-settling'] });
    };
    requestAnimationFrame(watch);
})();`;

const quantile = (values, fraction) => {
    if (!values.length) return null;
    const sorted = [...values].sort((left, right) => left - right);
    return Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))].toFixed(1));
};
const median = (values) => quantile(values, 0.5);
const bucket = (counts) => JSON.stringify(Object.fromEntries([...counts.entries()].sort((left, right) => right[1] - left[1])));

const build = buildApp({ skip: Boolean(args['no-build']) });
console.log(`[probe] build ${build.skipped ? 'skipped' : 'done'}`);

const session = await openSession({
    profile: resolveProfile(profileName),
    template: path.join(PROFILES_DIR, 'template-large'),
    name: 'probe-artwork-swaps',
    viewport: { deviceScale },
});
try {
    if (look) {
        // The wall's see-through gears draw a blurred copy of the cover under the sharp one; that is the
        // only place a per-cover soft-to-sharp transition can happen, so let a run pick the gear.
        await session.page.evaluate(`localStorage.setItem('library_wall_look', ${JSON.stringify(look)}); 'ok'`);
    }
    await session.page.send('Page.enable');
    await session.page.send('Page.addScriptToEvaluateOnNewDocument', { source: SAMPLER });
    const startedAt = Date.now();
    // A screencast is the only cheap way to see what the user sees: captureScreenshot blocks while the
    // page is navigating, so the first second after F5 — the interesting one — is gone by the time it
    // returns. The screencast pushes frames as the compositor produces them, timestamps included.
    const screencastFrames = [];
    if (shots > 0) {
        fs.mkdirSync(shotsDir, { recursive: true });
        const onFrame = (method, params) => {
            if (method !== 'Page.screencastFrame') return;
            screencastFrames.push({ t: params.metadata.timestamp, data: params.data });
            void session.page.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
        };
        session.running.cdp.listeners.add(onFrame);
        await session.page.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1600, maxHeight: 900, everyNthFrame: 1 });
        console.log('[probe] screencast started');
    }
    await session.page.send('Page.reload', { ignoreCache: false });
    for (let attempt = 0; attempt < 300; attempt += 1) {
        if (await session.page.evaluate(`Boolean(document.querySelector('[data-library-stage="bravais"]'))`)) break;
        await sleep(100);
    }
    if (album) {
        // The mosaic gear only exists on an album's own page (src/library/suites/bravais/BravaisStage.tsx:578,618),
        // and that is the one place a poster paints a 512 stand-in under the full-size block cover.
        await session.page.evaluate('window.__artworkSwaps.paints.length = 0');
        const openedAt = Date.now();
        await openCollection(session.page, album);
        await sleep(Math.max(1500, (Date.now() - openedAt) + 1500));
        console.log('[probe] opened album', album);
    }
    await sleep(seconds * 1000);
    const raw = await session.page.evaluate('JSON.stringify(window.__artworkSwaps ?? null)');
    const state = raw ? JSON.parse(raw) : null;
    if (!state) throw new Error('[probe] the sampler was not installed');

    const decodedAt = new Map();
    for (const decode of state.decodes) decodedAt.set(decode.url, Math.min(decodedAt.get(decode.url) ?? Infinity, decode.endedAt));

    // One record per tile: the first paint it ever made, and the last paint it ended up with.
    const firstPaint = new Map();
    const lastPaint = new Map();
    for (const paint of state.paints) {
        if (!firstPaint.has(paint.id)) firstPaint.set(paint.id, paint);
        lastPaint.set(paint.id, paint);
    }
    const tiles = [...firstPaint.values()].map((first) => {
        const last = lastPaint.get(first.id);
        const visible = last.urls[0] ?? '';
        const visibleReady = decodedAt.get(visible);
        const standIn = last.urls[1];
        const standInReady = standIn ? decodedAt.get(standIn) : undefined;
        // Sharp once the top bitmap is decoded AND at least one frame has painted after that.
        const sharpAt = visibleReady === undefined ? null : Math.max(visibleReady, first.t);
        return {
            id: first.id,
            firstPaintAt: first.t,
            settledWhilePainting: first.settling,
            topUrl: visible,
            topStep: (() => { const query = /[?&](?:size|w|param)=?(\d+)/.exec(visible); return query ? Number(query[1]) : null; })(),
            standInStep: standIn ? (() => { const query = /[?&](?:size|w|param)=?(\d+)/.exec(standIn); return query ? Number(query[1]) : null; })() : null,
            standInDecodedBeforePaint: standInReady !== undefined && standInReady <= first.t,
            blurMs: sharpAt === null ? null : Number(Math.max(0, sharpAt - first.t).toFixed(1)),
            stillBlurry: sharpAt === null || sharpAt > Date.now() - startedAt,
        };
    });

    // A cover painted while the plane is still zoomed is stretched on screen and reads as soft, then
    // sharpens as the camera settles, with no URL change. Compare the slot box at paint time to its box
    // at the end of the window.
    const frames = state.frames ?? [];
    const frameAt = (t) => frames.find(frame => frame.t >= t) ?? frames[frames.length - 1] ?? null;
    for (const tile of tiles) {
        const atPaint = frameAt(tile.firstPaintAt);
        const last = frames[frames.length - 1] ?? null;
        tile.paintedWidth = atPaint ? atPaint.width : null;
        tile.finalWidth = last ? last.width : null;
        tile.stretchedBy = tile.paintedWidth && tile.finalWidth ? Number((tile.paintedWidth / tile.finalWidth).toFixed(3)) : null;
    }
    const stretched = tiles.filter(tile => tile.stretchedBy !== null && Math.abs(tile.stretchedBy - 1) > 0.02);
    // The blurred fallback layer, per tile: first seen, and when it was replaced by the sharp bitmap.
    const fallbackFirst = new Map();
    const fallbackGoneAt = new Map();
    for (const record of state.fallbacks ?? []) {
        if (!record.gone && !fallbackFirst.has(record.id)) fallbackFirst.set(record.id, record.t);
        if (record.gone && !fallbackGoneAt.has(record.id)) fallbackGoneAt.set(record.id, record.t);
    }
    const softWindows = [...fallbackFirst.entries()].map(([id, firstAt]) => {
        const goneAt = fallbackGoneAt.get(id);
        return { id, firstAt, goneAt: goneAt ?? null, softMs: goneAt === undefined ? null : Number((goneAt - firstAt).toFixed(1)) };
    });
    const softDurations = softWindows.map(window => window.softMs).filter(value => value !== null);
    const blurWindows = tiles.map(tile => tile.blurMs).filter(value => value !== null && value > 0);
    const stepHistogram = tiles.reduce((counts, tile) => counts.set(tile.topStep ?? 'none', (counts.get(tile.topStep ?? 'none') ?? 0) + 1), new Map());
    const paintCounts = new Map();
    for (const paint of state.paints) paintCounts.set(paint.id, (paintCounts.get(paint.id) ?? 0) + 1);
    const decodeByStep = new Map();
    for (const decode of state.decodes) {
        const key = decode.step ?? 'none';
        if (!decodeByStep.has(key)) decodeByStep.set(key, []);
        decodeByStep.get(key).push(decode.endedAt - decode.startedAt);
    }

    const result = {
        profile: profileName,
        seconds,
        deviceScale,
        look,
        album,
        elapsedMs: Date.now() - startedAt,
        mountedAt: state.mountedAt,
        settles: state.settles,
        tiles: tiles.length,
        paints: state.paints.length,
        tilesRepainted: [...paintCounts.values()].filter(count => count > 1).length,
        paintCountHistogram: bucket(paintCounts),
        topStepHistogram: bucket(stepHistogram),
        tilesWithStandIn: tiles.filter(tile => tile.standInStep !== null).length,
        tilesWithFallback: softWindows.length,
        softWindowMs: { median: median(softDurations), p90: quantile(softDurations, 0.9), max: softDurations.length ? Math.max(...softDurations) : null },
        softStillThereAtEnd: softWindows.filter(window => window.goneAt === null).length,
        softWindows: softWindows.sort((left, right) => (right.softMs ?? -1) - (left.softMs ?? -1)).slice(0, 20),
        camera: { first: frames[0] ?? null, atFirstPaint: frameAt(tiles.length ? Math.min(...tiles.map(tile => tile.firstPaintAt)) : 0), last: frames[frames.length - 1] ?? null, frames: frames.length },
        tilesPaintedBeforeSettle: stretched.length,
        stretchRatios: stretched.length ? { min: Math.min(...stretched.map(tile => tile.stretchedBy)), max: Math.max(...stretched.map(tile => tile.stretchedBy)) } : null,
        tilesBlurredAfterPaint: blurWindows.length,
        blurMs: { median: median(blurWindows), p90: quantile(blurWindows, 0.9), max: blurWindows.length ? Math.max(...blurWindows) : null },
        standInDecodedBeforePaint: tiles.filter(tile => tile.standInDecodedBeforePaint).length,
        decodeDurationsMs: Object.fromEntries([...decodeByStep.entries()].map(([step, values]) => [step, { count: values.length, median: median(values), max: Math.max(...values) }])),
        failures: state.failures.length,
        slowest: [...tiles].sort((left, right) => Math.abs((right.stretchedBy ?? 1) - 1) - Math.abs((left.stretchedBy ?? 1) - 1)).slice(0, 12),
        tilesAll: tiles,
        paintsAll: state.paints,
        decodesAll: state.decodes,
    };
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');

    console.log(`[probe] wall mounted at ${result.mountedAt} ms, settled at ${result.settles.join(', ') || 'never'} ms`);
    console.log(`[probe] ${result.tiles} tiles, ${result.paints} paints, ${result.tilesRepainted} painted more than once`);
    console.log(`[probe] top bitmap step: ${result.topStepHistogram}`);
    console.log(`[probe] stand-in present on ${result.tilesWithStandIn} tiles; already decoded when painted on ${result.standInDecodedBeforePaint}`);
    console.log(`[probe] blurred after paint: ${result.tilesBlurredAfterPaint} tiles, median ${result.blurMs.median} ms, p90 ${result.blurMs.p90} ms, max ${result.blurMs.max} ms`);
    console.log(`[probe] blurred fallback layer: ${result.tilesWithFallback} tiles, median ${result.softWindowMs.median} ms, p90 ${result.softWindowMs.p90} ms, max ${result.softWindowMs.max} ms, still there at end ${result.softStillThereAtEnd}`);
    console.log(`[probe] camera: first ${JSON.stringify(result.camera.first)} -> last ${JSON.stringify(result.camera.last)} (${result.camera.frames} changes)`);
    console.log(`[probe] tiles painted while stretched: ${result.tilesPaintedBeforeSettle}${result.stretchRatios ? ` (x${result.stretchRatios.min} to x${result.stretchRatios.max})` : ''}`);
    console.log(`[probe] decode durations: ${JSON.stringify(result.decodeDurationsMs)}`);
    for (const tile of result.slowest.slice(0, 6)) console.log(`[probe]   ${tile.id} step ${tile.topStep} after ${tile.blurMs} ms (first paint ${tile.firstPaintAt} ms)`);
    if (shots > 0) {
        await session.page.send('Page.stopScreencast').catch(() => {});
        const shotLog = screencastFrames.map((frame, index) => {
            const file = path.join(shotsDir, `frame-${String(index).padStart(3, '0')}.jpg`);
            fs.writeFileSync(file, Buffer.from(frame.data, 'base64'));
            return { index, at: Number(frame.t.toFixed(3)), file };
        });
        fs.writeFileSync(path.join(shotsDir, 'shots.json'), JSON.stringify(shotLog, null, 2), 'utf8');
        console.log(`[probe] ${shotLog.length} screencast frames into ${shotsDir}`);
    }
    console.log(`[probe] written to ${outFile}`);
} finally {
    await session.close();
}
