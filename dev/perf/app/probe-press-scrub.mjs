// dev/perf/app/probe-press-scrub.mjs
//
// M2-23 "手势即进度": what "tap a card → the collection page opens" feels like,
// measured on the production build instead of argued about.
//
// It answers three questions with numbers and one with a checklist:
//   1. from pointerdown (and from the 8 px / 12 px crossings) to the first
//      frame in which the card has actually lifted;
//   2. does the 12 px scrub threshold make the card jump — the first painted
//      frame after the crossing is therefore recorded with its scale and dy;
//   3. from release to the first frame of the new layer, for both exits of the
//      press: commit (drag far enough / fast enough) and rebound (let it go);
//   plus p50/p95 over ten consecutive presses per path.
//
// What it does NOT do: change any product file. It copies a prepared profile,
// starts the production build from dev/perf/.build, and drives the real window
// through CDP `Input.dispatchMouseEvent`, so the same code path runs as under a
// human hand. Its own rAF sampler lives in the page (installed at runtime only,
// removed by relaunching), and the recorder in probe.cjs is armed with
// `bare:true` so only one frame loop (the sampler) costs main-thread time.
//
// Usage (the Node that ships with the repo):
//   & '.runtime\node\node.exe' dev/perf/app/probe-press-scrub.mjs
//   & '.runtime\node\node.exe' dev/perf/app/probe-press-scrub.mjs --rounds=10 --profile=songs
//   & '.runtime\node\node.exe' dev/perf/app/probe-press-scrub.mjs --out=data/artifacts/m2-23
//
// Output: console table + `<out>/press-scrub.json` with every sample kept.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { holdMeasuringLock } from '../lock.mjs';
import { log, sleep } from '../rig.mjs';
import {
    ask,
    atHome,
    awayFromSongEnd,
    isThere,
    leaveCollection,
    waitForHome,
    waitUntil,
} from './drive.mjs';
import { PROFILES_DIR, attachPage, copyProfile, launchApp, removeFolder } from './launch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const OUT_DIR = path.resolve(ROOT, process.env.PRESS_SCRUB_OUT ?? 'data/artifacts/m2-23-press-scrub');

const argument = (name, fallback) => {
    const inline = process.argv.find((value) => value.startsWith(`--${name}=`));
    if (inline) {
        return inline.slice(name.length + 3);
    }
    const index = process.argv.indexOf(`--${name}`);
    const next = index >= 0 ? process.argv[index + 1] : null;
    return next && !next.startsWith('--') ? next : fallback;
};

const ROUNDS = Math.max(2, Number(argument('rounds', 10)) || 10);
const PROFILE = argument('profile', 'songs');
const OUT_FILE = argument('out', path.join(OUT_DIR, 'press-scrub.json'));
const TEMPLATE_NAME = { songs: 'template-songs', large: 'template-large' }[PROFILE];
const DISCARD = argument('warmup', '1') === '0' ? 0 : 1;
// A press that reaches 0.35 of the 240 px travel has committed; the tile is
// 102 px from where the pointer went down. The rebound path never leaves the
// first tenth of the travel, so it must land under 0.35 and under 0.6 px/ms.
const COMMIT_TRAVEL = 102;
const REBOUND_TRAVEL = 20;

// ---------------------------------------------------------------------------
// In-page sampler. One record per animation frame, plus the raw pointer events,
// so every latency below can be read against the frame that actually painted.
// ---------------------------------------------------------------------------
const PROBE = String.raw`(() => {
    if (window.__pressScrub) {
        return 'already';
    }
    const state = {
        baseLayer: null,
        samples: [],
        events: [],
        marks: [],
        loop: 0,
        listening: false,
        down: null,
        last: null,
        cost: { frames: 0, ms: 0, worst: 0 },
    };
    const layerOf = () => {
        const stage = document.querySelector('[data-library-stage="bravais"]');
        return stage ? stage.getAttribute('data-bravais-layer') : null;
    };
    const veilOf = () => {
        for (let index = 0; index < document.body.children.length; index += 1) {
            const element = document.body.children[index];
            if (element.style && element.style.zIndex === '2147482000') {
                return element;
            }
        }
        return null;
    };
    const targetOf = () => document.querySelector('[data-press-scrub-target]');
    const scaleOf = (transform) => {
        if (!transform || transform === 'none') {
            return 1;
        }
        const match = /matrix\(([^)]+)\)/.exec(transform);
        if (!match) {
            return 1;
        }
        const values = match[1].split(',').map(Number);
        return Number.isFinite(values[0]) ? values[0] : 1;
    };
    const sample = () => {
        const startedAt = performance.now();
        const element = targetOf();
        const veil = veilOf();
        const record = {
            at: performance.now(),
            layer: layerOf(),
            settling: Boolean(document.querySelector('[data-bravais-settling]')),
            transform: element ? element.style.transform : '',
            scale: scaleOf(element ? getComputedStyle(element).transform : 'none'),
            veil: veil ? Number(getComputedStyle(veil).opacity) : null,
            hash: location.hash,
            dy: state.down && state.last ? state.last.y - state.down.y : null,
        };
        const took = performance.now() - startedAt;
        state.cost.frames += 1;
        state.cost.ms += took;
        state.cost.worst = Math.max(state.cost.worst, took);
        state.samples.push(record);
    };
    const onEvent = (event) => {
        state.events.push({
            type: event.type,
            at: performance.now(),
            stamp: event.timeStamp,
            x: event.clientX,
            y: event.clientY,
        });
        if (event.type === 'pointerdown') {
            state.down = { at: performance.now(), x: event.clientX, y: event.clientY };
            state.last = { x: event.clientX, y: event.clientY };
        } else if (event.type === 'pointermove' && state.down) {
            state.last = { x: event.clientX, y: event.clientY };
        }
    };
    window.__pressScrub = {
        begin() {
            state.baseLayer = layerOf();
            state.samples = [];
            state.events = [];
            state.marks = [];
            state.cost = { frames: 0, ms: 0, worst: 0 };
            state.down = null;
            state.last = null;
            if (!state.listening) {
                ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].forEach((type) => {
                    window.addEventListener(type, onEvent, true);
                });
                state.listening = true;
            }
            if (!state.loop) {
                const tick = () => {
                    sample();
                    state.loop = requestAnimationFrame(tick);
                };
                state.loop = requestAnimationFrame(tick);
            }
            return {
                baseLayer: state.baseLayer,
                hash: location.hash,
                reducedMotion: document.documentElement.dataset.reduceMotion ?? '',
                target: Boolean(targetOf()),
            };
        },
        mark(name) {
            state.marks.push({ name, at: performance.now() });
        },
        stop() {
            if (state.loop) {
                cancelAnimationFrame(state.loop);
            }
            state.loop = 0;
            const anchor = state.down ? state.down.at : (state.events.length ? state.events[0].at : performance.now());
            const relative = (value) => Math.round((value - anchor) * 100) / 100;
            return {
                t0: Math.round(anchor * 10) / 10,
                baseLayer: state.baseLayer,
                samples: state.samples.map((record) => ({
                    t: relative(record.at),
                    layer: record.layer,
                    settling: record.settling,
                    transform: record.transform,
                    scale: Math.round(record.scale * 10000) / 10000,
                    veil: record.veil === null ? null : Math.round(record.veil * 1000) / 1000,
                    hash: record.hash,
                    dy: record.dy === null ? null : Math.round(record.dy * 100) / 100,
                })),
                events: state.events.map((event) => ({
                    type: event.type,
                    t: relative(event.at),
                    stamp: relative(event.stamp),
                    x: event.x,
                    y: event.y,
                })),
                marks: state.marks.map((mark) => ({ name: mark.name, t: relative(mark.at) })),
                cost: {
                    frames: state.cost.frames,
                    ms: Math.round(state.cost.ms * 10) / 10,
                    worst: Math.round(state.cost.worst * 100) / 100,
                    perFrame: state.cost.frames ? Math.round((state.cost.ms / state.cost.frames) * 100) / 100 : 0,
                },
            };
        },
    };
    return 'installed';
})()`;

// Pick a scrub-able card that the pointer can really reach: a folder first (the
// commit path opens a collection), then the biggest card nearest the middle.
// The chosen face gets a runtime-only attribute so the sampler knows what to read.
const FIND_TARGET = String.raw`(() => {
    for (const previous of document.querySelectorAll('[data-press-scrub-target]')) {
        previous.removeAttribute('data-press-scrub-target');
    }
    const view = { width: window.innerWidth, height: window.innerHeight };
    // Same rule as canScrubTile(): a kind, not a track, not a heading/window/see-through card.
    const rankOf = { folder: 0, playlist: 1, album: 2, wall: 3, artist: 4 };
    const skipKinds = new Set(['track', 'heading', 'window']);
    const candidates = [];
    for (const tile of document.querySelectorAll('.bravais-tile')) {
        const kind = tile.getAttribute('data-bravais-kind') || '';
        if (!kind || skipKinds.has(kind)) {
            continue;
        }
        if (tile.hasAttribute('data-bravais-heading') || tile.hasAttribute('data-bravais-see-through')) {
            continue;
        }
        const face = tile.querySelector('.bravais-tile-face');
        if (!face) {
            continue;
        }
        const rect = tile.getBoundingClientRect();
        if (rect.width < 110 || rect.height < 110) {
            continue;
        }
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        if (x < 60 || y < 60 || x > view.width - 60 || y > view.height - 60) {
            continue;
        }
        const stack = document.elementsFromPoint(x, y);
        if (!stack.includes(tile) || !stack.includes(face)) {
            continue;
        }
        candidates.push({ tile, face, x, y, kind, rank: rankOf[kind] ?? 5, area: rect.width * rect.height, width: rect.width, height: rect.height });
    }
    if (!candidates.length) {
        return null;
    }
    candidates.sort((left, right) => left.rank - right.rank || right.area - left.area);
    const found = candidates[0];
    found.face.setAttribute('data-press-scrub-target', '');
    return {
        x: Math.round(found.x),
        y: Math.round(found.y),
        kind: found.kind,
        width: Math.round(found.width),
        height: Math.round(found.height),
        area: Math.round(found.area),
        candidates: candidates.length,
    };
})()`;

// ---------------------------------------------------------------------------
// Mouse, exactly as a hand would send it (CDP input is trusted; a synthetic
// PointerEvent from page JS is not and the wall ignores it).
// ---------------------------------------------------------------------------
const mouseMove = (page, x, y, pressed) =>
    page.send(
        'Input.dispatchMouseEvent',
        { type: 'mouseMoved', x, y, button: pressed ? 'left' : 'none', buttons: pressed ? 1 : 0 },
        5000,
    );
const mouseDown = (page, x, y) =>
    page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, 5000);
const mouseUp = (page, x, y) =>
    page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, 5000);

const waitForUsable = async (page) =>
    waitUntil(
        async () => {
            const usable = await ask(page, 'usable');
            if (!usable) {
                return false;
            }
            return typeof usable !== 'object' || usable.decidedAt !== undefined;
        },
        { what: 'the app to become usable', timeoutMs: 180_000, everyMs: 500 },
    );

// A landed Home, nothing flipping, no song about to end, and one card to press.
const prepareHome = async (page) => {
    if (!(await atHome(page))) {
        await leaveCollection(page);
    }
    await waitForHome(page);
    await waitUntil(
        async () => !(await isThere(page, { selector: '[data-bravais-settling]' })),
        { what: 'the wall to stop flipping', timeoutMs: 25_000 },
    );
    await awayFromSongEnd(page, 10);
    await sleep(320);
    const target = await page.evaluate(FIND_TARGET);
    if (!target) {
        throw new Error('no scrub-able card on the wall');
    }
    await sleep(140);
    return target;
};

const beginMeasure = async (page) => {
    await ask(page, 'begin', { bare: true, startOn: ['pointerdown'] });
    const probe = await page.evaluate('window.__pressScrub.begin()');
    if (!probe || !probe.target) {
        throw new Error('the runtime sampler has no scrub target');
    }
    return probe;
};

const ladder = (from, to, step, waitMs) => {
    const steps = [];
    for (let dy = from; dy <= to; dy += step) {
        steps.push({ dy, waitMs });
    }
    return steps;
};
const oneByOne = (to, waitMs) => ladder(1, to, 1, waitMs);

// Press, drag along `steps`, release; stop sampling after `waitAfterMs`.
const pressAndDrag = async (page, target, { steps, waitAfterMs, pressHoldMs = 24, label }) => {
    await beginMeasure(page);
    await mouseMove(page, target.x - 40, target.y - 26, false);
    await sleep(70);
    await mouseMove(page, target.x, target.y, false);
    await sleep(40);
    await page.evaluate("window.__pressScrub.mark('press')");
    await mouseDown(page, target.x, target.y);
    await sleep(pressHoldMs);
    for (const step of steps) {
        await mouseMove(page, target.x, target.y + step.dy, true);
        await sleep(step.waitMs);
    }
    const finalDy = steps.length ? steps[steps.length - 1].dy : 0;
    await page.evaluate("window.__pressScrub.mark('release')");
    await mouseUp(page, target.x, target.y + finalDy);
    await sleep(waitAfterMs);
    const probe = await page.evaluate('window.__pressScrub.stop()');
    const recorder = await ask(page, 'end');
    return { label, target, finalDy, probe, recorder };
};

// Press and let go without moving: the plain click path.
const pressAndTap = async (page, target, { waitAfterMs, label }) => {
    await beginMeasure(page);
    await mouseMove(page, target.x - 40, target.y - 22, false);
    await sleep(80);
    await mouseMove(page, target.x, target.y, false);
    await sleep(120);
    await page.evaluate("window.__pressScrub.mark('press')");
    await mouseDown(page, target.x, target.y);
    await sleep(60);
    await page.evaluate("window.__pressScrub.mark('release')");
    await mouseUp(page, target.x, target.y);
    await sleep(waitAfterMs);
    const probe = await page.evaluate('window.__pressScrub.stop()');
    const recorder = await ask(page, 'end');
    return { label, target, finalDy: 0, probe, recorder };
};

// ---------------------------------------------------------------------------
// Turning one run's samples into the numbers the document quotes.
// ---------------------------------------------------------------------------
const round = (value, digits = 1) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10 ** digits) / 10 ** digits : null;

const quantile = (values, q) => {
    const sorted = values.filter((value) => typeof value === 'number' && Number.isFinite(value)).sort((left, right) => left - right);
    if (!sorted.length) {
        return null;
    }
    if (sorted.length === 1) {
        return sorted[0];
    }
    const rank = (sorted.length - 1) * q;
    const lower = Math.floor(rank);
    const upper = Math.ceil(rank);
    if (lower === upper) {
        return sorted[lower];
    }
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (rank - lower);
};
const stat = (values) => {
    const usable = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
    return {
        n: usable.length,
        min: round(quantile(usable, 0)),
        p50: round(quantile(usable, 0.5)),
        p95: round(quantile(usable, 0.95)),
        max: round(quantile(usable, 1)),
    };
};

const analyzeRun = (run) => {
    const { probe, recorder } = run;
    const samples = probe.samples;
    const events = probe.events;
    const down = events.find((event) => event.type === 'pointerdown') ?? null;
    const up = events.find((event) => event.type === 'pointerup') ?? null;
    const first = (test, from = -Infinity) => samples.find((sample) => sample.t >= from && test(sample)) ?? null;

    const pierced = down
        ? events.find((event) => event.type === 'pointermove' && event.t >= down.t && Math.abs(event.y - down.y) >= 8)
        : null;
    const scrubbed = down
        ? events.find((event) => event.type === 'pointermove' && event.t >= down.t && Math.abs(event.y - down.y) >= 12)
        : null;
    // The scrub is the only writer of an inline `scale(...)` on the face. Reading the
    // inline style (not the computed matrix) keeps hover/entrance animation scales out:
    // those are applied to ancestors or by WAAPI, never as an inline transform on this face.
    const lifted = first((sample) => sample.t >= (down ? down.t : -Infinity) && sample.transform.includes('scale('));
    const veiled = first((sample) => typeof sample.veil === 'number' && sample.veil > 0.002);
    const layerFrame = first((sample) => sample.layer !== probe.baseLayer);
    const settling = first((sample) => sample.settling);
    const settled = settling ? first((sample) => !sample.settling, settling.t) : null;
    const beforeUp = up ? samples.filter((sample) => sample.t <= up.t) : samples;
    const lastHeld = [...beforeUp].reverse().find((sample) => sample.transform !== '') ?? null;
    const tweenEnd = up ? first((sample) => sample.transform === '' && sample.t > up.t + 1, up.t) : null;
    const veilGone = up ? first((sample) => (sample.veil === null || sample.veil <= 0.01) && sample.t > up.t + 1, up.t) : null;

    const gaps = [];
    const windowStart = up ? up.t - 200 : -200;
    const windowEnd = up ? up.t + 300 : 300;
    for (let index = 1; index < samples.length; index += 1) {
        const gap = samples[index].t - samples[index - 1].t;
        if (samples[index].t >= windowStart && samples[index].t <= windowEnd) {
            gaps.push(gap);
        }
    }

    const clickTiming = (recorder?.eventTimings ?? []).find((entry) => entry.name === 'click') ?? null;
    const longTasks = (recorder?.longTasks ?? []).filter((entry) => entry.duration >= 50);

    return {
        label: run.label,
        target: run.target,
        finalDy: run.finalDy,
        baseLayer: probe.baseLayer,
        layerAfter: (samples[samples.length - 1] ?? {}).layer ?? null,
        downT: down ? down.t : null,
        upT: up ? up.t : null,
        pressT: (probe.marks.find((mark) => mark.name === 'press') ?? {}).t ?? null,
        releaseMarkT: (probe.marks.find((mark) => mark.name === 'release') ?? {}).t ?? null,
        // card lift
        liftFirstMs: lifted ? lifted.t : null,
        liftFromDownMs: lifted && down ? round(lifted.t - down.t) : null,
        liftFrom8Ms: lifted && pierced ? round(lifted.t - pierced.t) : null,
        liftFrom12Ms: lifted && scrubbed ? round(lifted.t - scrubbed.t) : null,
        liftDy: lifted ? lifted.dy : null,
        liftTransform: lifted ? lifted.transform : null,
        liftScale: lifted ? lifted.scale : null,
        scaleAtUp: lastHeld ? lastHeld.scale : null,
        transformAtUp: lastHeld ? lastHeld.transform : null,
        // veil
        veilFirstMs: veiled ? veiled.t : null,
        veilGoneMs: veilGone ? round(veilGone.t - (up ? up.t : 0)) : null,
        veilFromDownMs: veiled ? round(veiled.t - (down ? down.t : 0)) : null,
        heldMs: down && up ? round(up.t - down.t) : null,
        // release paths
        reboundEndMs: tweenEnd && up ? round(tweenEnd.t - up.t) : null,
        layerFirstMs: layerFrame ? layerFrame.t : null,
        downToLayerMs: layerFrame && down ? round(layerFrame.t - down.t) : null,
        releaseToLayerMs: layerFrame && up ? round(layerFrame.t - up.t) : null,
        afterTweenToLayerMs: layerFrame && tweenEnd ? round(layerFrame.t - tweenEnd.t) : null,
        settlingFirstMs: settling ? round(settling.t - (up ? up.t : 0)) : null,
        releaseToSettledMs: settled && up ? round(settled.t - up.t) : null,
        layerSettling: layerFrame ? layerFrame.settling : null,
        // frame health while the press is happening
        frameGaps: {
            n: gaps.length,
            p50: round(quantile(gaps, 0.5)),
            p95: round(quantile(gaps, 0.95)),
            worst: round(quantile(gaps, 1)),
            over50: gaps.filter((gap) => gap >= 50).length,
        },
        clickToNextPaintMs: clickTiming ? round(clickTiming.toNextPaint) : null,
        clickInputDelayMs: clickTiming ? round(clickTiming.inputDelay) : null,
        clickProcessingMs: clickTiming ? round(clickTiming.processing) : null,
        longTasks: longTasks.map((entry) => ({ start: round(entry.start), duration: round(entry.duration) })),
        inputs: recorder?.inputs ?? [],
        probeCost: probe.cost,
        // Kept so a reader of the JSON can re-derive every number above (and so the
        // document's frame-by-frame claims can be checked without rerunning the app).
        raw: { samples, events, marks: probe.marks },
    };
};

const summarize = (runs) => {
    const pick = (key) => runs.map((run) => run[key]);
    return {
        runs: runs.length,
        liftFromDownMs: stat(pick('liftFromDownMs')),
        liftFrom8Ms: stat(pick('liftFrom8Ms')),
        liftFrom12Ms: stat(pick('liftFrom12Ms')),
        liftFirstMs: stat(pick('liftFirstMs')),
        veilFirstMs: stat(pick('veilFirstMs')),
        veilFromDownMs: stat(pick('veilFromDownMs')),
        downToLayerMs: stat(pick('downToLayerMs')),
        releaseToLayerMs: stat(pick('releaseToLayerMs')),
        afterTweenToLayerMs: stat(pick('afterTweenToLayerMs')),
        releaseToSettledMs: stat(pick('releaseToSettledMs')),
        reboundEndMs: stat(pick('reboundEndMs')),
        veilGoneMs: stat(pick('veilGoneMs')),
        clickToNextPaintMs: stat(pick('clickToNextPaintMs')),
        frameP95: stat(runs.map((run) => run.frameGaps.p95)),
        framesOver50: runs.reduce((total, run) => total + run.frameGaps.over50, 0),
        longTasks: runs.reduce((total, run) => total + run.longTasks.length, 0),
        liftScale: stat(pick('liftScale')),
        scaleAtUp: stat(pick('scaleAtUp')),
    };
};

const formatStat = (statistic) =>
    !statistic || statistic.n === 0 ? '—' : `${statistic.p50} / ${statistic.p95} (min ${statistic.min}, max ${statistic.max})`;
const logStat = (label, statistic, unit = 'ms') =>
    log(`  ${label.padEnd(34)} p50 / p95 ${formatStat(statistic)} ${statistic && statistic.n ? unit : ''}`);

// ---------------------------------------------------------------------------
const main = async () => {
    if (!TEMPLATE_NAME) {
        throw new Error(`unknown --profile=${PROFILE} (songs | large)`);
    }
    const templateDir = path.join(PROFILES_DIR, TEMPLATE_NAME);
    if (!fs.existsSync(path.join(templateDir, 'template.json'))) {
        throw new Error(
            `missing ${templateDir}/template.json — run node dev/perf/app/run.mjs --baseline --no-build once to prepare it`,
        );
    }
    const template = JSON.parse(fs.readFileSync(path.join(templateDir, 'template.json'), 'utf8'));

    await holdMeasuringLock(`dev/perf/app/probe-press-scrub.mjs ${process.argv.slice(2).join(' ')}`);
    const profileDir = copyProfile(templateDir, `probe-press-scrub-${Date.now().toString(36)}`);
    const running = await launchApp({ profileDir, homePictures: template.homePictures ?? 0 });
    const startedAt = new Date();
    let page = null;
    let probeMeta;
    const runs = { threshold: [], commit: [], rebound: [], tap: [] };
    const failures = [];

    try {
        await running.waitFor('did-finish-load', 120_000);
        page = await attachPage(running);
        await page.enable();
        await waitForUsable(page);
        await waitUntil(async () => (await ask(page, 'count', { selector: '.bravais-tile' })) > 5, {
            what: 'the card wall to appear',
            timeoutMs: 60_000,
        });
        await sleep(1500);
        await page.evaluate(PROBE);
        const beginInfo = await page.evaluate('window.__pressScrub.begin()');
        probeMeta = await page.evaluate(FIND_TARGET);
        if (!probeMeta || !probeMeta.candidates) {
            throw new Error('no scrub-able card after the wall appeared');
        }
        probeMeta = { ...probeMeta, reducedMotion: beginInfo?.reducedMotion ?? '', hash: beginInfo?.hash ?? '' };
        log(`[press-scrub] target ${probeMeta.kind} ${probeMeta.width}×${probeMeta.height} at ${probeMeta.x},${probeMeta.y} (${probeMeta.candidates} candidates)`);

        const roundTrip = async (run) => {
            await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), {
                what: 'the collection page to open',
                timeoutMs: 20_000,
            });
            await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), {
                what: 'the new layer to settle',
                timeoutMs: 30_000,
            });
            await sleep(220);
            await leaveCollection(page);
            await waitForHome(page);
            return run;
        };

        // A. Threshold scan: 1 px per 45 ms, up to 40 px — slow enough that every
        //    painted frame can be paired with the dy that caused it. n=2.
        for (let index = 0; index < 2; index += 1) {
            try {
                const target = await prepareHome(page);
                const run = await pressAndDrag(page, target, {
                    steps: oneByOne(40, 45),
                    waitAfterMs: 600,
                    label: `threshold-${index + 1}`,
                });
                runs.threshold.push(analyzeRun(run));
            } catch (error) {
                failures.push({ phase: 'threshold', index, message: error.message });
                log(`[press-scrub] threshold ${index + 1} failed: ${error.message}`);
            }
            await sleep(350);
        }

        // B. Commit: drag 6 px per frame to 102 px (progress 0.375), release.
        //    The tile tween is 120 ms and only then asks for the new layer.
        const total = ROUNDS + DISCARD;
        for (let index = 0; index < total; index += 1) {
            try {
                const target = await prepareHome(page);
                const run = await pressAndDrag(page, target, {
                    steps: ladder(6, COMMIT_TRAVEL, 6, 16),
                    waitAfterMs: 1600,
                    label: `commit-${index + 1}`,
                });
                if (index >= DISCARD) {
                    runs.commit.push(analyzeRun(run));
                }
                await roundTrip(run);
            } catch (error) {
                failures.push({ phase: 'commit', index, message: error.message });
                log(`[press-scrub] commit ${index + 1} failed: ${error.message}`);
                try {
                    if (!(await atHome(page))) {
                        await leaveCollection(page);
                    }
                } catch {
                    // keep going; the next prepareHome retries
                }
            }
        }

        // C. Rebound: drag 5 px per 50 ms to 20 px, hold still, release.
        for (let index = 0; index < total; index += 1) {
            try {
                const target = await prepareHome(page);
                const run = await pressAndDrag(page, target, {
                    steps: ladder(5, REBOUND_TRAVEL, 5, 50),
                    waitAfterMs: 520,
                    label: `rebound-${index + 1}`,
                });
                if (index >= DISCARD) {
                    runs.rebound.push(analyzeRun(run));
                }
                await sleep(320);
            } catch (error) {
                failures.push({ phase: 'rebound', index, message: error.message });
                log(`[press-scrub] rebound ${index + 1} failed: ${error.message}`);
            }
        }

        // D. Tap: press 60 ms, release without moving. The click handler asks for
        //    the layer straight away (no scrub tween in the way).
        for (let index = 0; index < total; index += 1) {
            try {
                const target = await prepareHome(page);
                const run = await pressAndTap(page, target, {
                    waitAfterMs: 1700,
                    label: `tap-${index + 1}`,
                });
                if (index >= DISCARD) {
                    runs.tap.push(analyzeRun(run));
                }
                await roundTrip(run);
            } catch (error) {
                failures.push({ phase: 'tap', index, message: error.message });
                log(`[press-scrub] tap ${index + 1} failed: ${error.message}`);
                try {
                    if (!(await atHome(page))) {
                        await leaveCollection(page);
                    }
                } catch {
                    // keep going
                }
            }
        }
    } finally {
        try {
            await running.close();
        } catch (error) {
            log(`[press-scrub] close failed: ${error.message}`);
        }
        await sleep(500);
        try {
            removeFolder(profileDir);
        } catch (error) {
            log(`[press-scrub] could not remove ${profileDir}: ${error.message}`);
        }
    }

    const summary = Object.fromEntries(
        Object.entries(runs).map(([phase, phaseRuns]) => [phase, summarize(phaseRuns)]),
    );
    const report = {
        measuredAt: startedAt.toISOString(),
        env: {
            profile: PROFILE,
            rounds: ROUNDS,
            warmupDiscarded: DISCARD,
            build: 'dist/ built with ELECTRON=true ELECTRON_DEV=false',
            window: { width: 1920, height: 1080, deviceScale: 1, offscreen: true },
            reducedMotion: probeMeta?.reducedMotion ?? '',
            target: probeMeta,
            note: 'window is the harness off-screen window; rasterisation still runs (frames were sampled)',
        },
        summary,
        failures,
        runs,
    };
    fs.mkdirSync(path.dirname(path.resolve(OUT_FILE)), { recursive: true });
    fs.writeFileSync(path.resolve(OUT_FILE), `${JSON.stringify(report, null, 2)}\n`);

    log('');
    log('[press-scrub] M2-23 readings (all in ms unless stated)');
    log('A. threshold scan, 1 px / 45 ms (n=' + runs.threshold.length + ')');
    logStat('pointerdown → first lifted frame', summary.threshold.liftFromDownMs);
    logStat('8 px crossing → lifted frame', summary.threshold.liftFrom8Ms);
    logStat('12 px crossing → lifted frame', summary.threshold.liftFrom12Ms);
    logStat('pointerdown → veil first frame', summary.threshold.veilFromDownMs);
    logStat('release → tween back finished', summary.threshold.reboundEndMs);
    log(`  painted lift scale                  ${runs.threshold.map((run) => run.liftScale).join(', ')} (transform: ${runs.threshold.map((run) => run.liftTransform).join(' | ')})`);
    log(`  dy when the first lift painted      ${runs.threshold.map((run) => run.liftDy).join(', ')} px`);
    log('B. commit path (n=' + runs.commit.length + ')');
    logStat('pointerdown → first lifted frame', summary.commit.liftFromDownMs);
    logStat('12 px crossing → lifted frame', summary.commit.liftFrom12Ms);
    logStat('release → new layer first frame', summary.commit.releaseToLayerMs);
    logStat('release → tween finished', summary.commit.reboundEndMs);
    logStat('tween finished → layer first frame', summary.commit.afterTweenToLayerMs);
    logStat('release → new layer settled', summary.commit.releaseToSettledMs);
    logStat('pointerdown → new layer first frame', summary.commit.downToLayerMs);
    log(`  tween end / veil gone (last run)    ${runs.commit.at(-1)?.reboundEndMs} / ${runs.commit.at(-1)?.veilGoneMs}`);
    log('C. rebound path (n=' + runs.rebound.length + ')');
    logStat('release → tween back finished', summary.rebound.reboundEndMs);
    logStat('release → veil gone', summary.rebound.veilGoneMs);
    logStat('pointerdown → first lifted frame', summary.rebound.liftFromDownMs);
    log('D. tap path (n=' + runs.tap.length + ')');
    logStat('release → new layer first frame', summary.tap.releaseToLayerMs);
    logStat('press → new layer first frame', summary.tap.downToLayerMs);
    logStat('release → new layer settled', summary.tap.releaseToSettledMs);
    logStat('click → next paint (event timing)', summary.tap.clickToNextPaintMs);
    logStat('click input delay (event timing)', summary.tap.clickInputDelayMs);
    log('');
    for (const phase of ['threshold', 'commit', 'rebound', 'tap']) {
        log(`[press-scrub] ${phase}: frame gap p95 ${summary[phase].frameP95.p50} / ${summary[phase].frameP95.p95} ms (p50/p95 of run p95), gaps ≥50 ms ${summary[phase].framesOver50}, long tasks ${summary[phase].longTasks}`);
    }
    if (failures.length) {
        log(`[press-scrub] ${failures.length} run(s) failed — see failures in ${OUT_FILE}`);
    }
    log(`[press-scrub] wrote ${path.resolve(OUT_FILE)}`);
    return report;
};

main().then(
    (report) => {
        if (report.failures.length) {
            process.exitCode = 2;
        }
    },
    (error) => {
        log(`[press-scrub] failed: ${error.stack ?? error.message}`);
        process.exitCode = 1;
    },
);
