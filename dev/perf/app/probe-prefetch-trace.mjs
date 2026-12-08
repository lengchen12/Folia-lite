// dev/perf/app/probe-prefetch-trace.mjs
//
// M2-24 "首帧预取与预合成": where does the ~50 ms between "the card is pressed" and
// "the new layer's first frame" actually go — rasterising the new layer, or the
// main thread (style, layout, paint, commit, React)?
//
// It runs the production build (dist/), presses a card on the Home wall, and records a
// Chrome trace over exactly that interval:
//   press mark → new-layer mark (first animation frame in which data-bravais-layer changed)
//   → +450 ms (time for the new layer's content to be rasterised and composited).
// The two marks are `performance.mark()` calls, so the trace itself carries both ends:
// no clock correlation guesswork. Everything is driven through CDP (trusted input), the
// window is the harness' off-screen one, and the profile is a copy — no product file changes.
//
// Output: console table + `<out>/prefetch-trace.json`, per-run aggregate (not the raw trace).
// The raw trace of one run can be kept with --save-trace=<file> (large: tens of MB).
//
// Usage:
//   & '.runtime\node\node.exe' dev/perf/app/probe-prefetch-trace.mjs
//   & '.runtime\node\node.exe' dev/perf/app/probe-prefetch-trace.mjs --rounds=10 --profile=songs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { holdMeasuringLock } from '../lock.mjs';
import { log, sleep } from '../rig.mjs';
import { ask, atHome, awayFromSongEnd, isThere, leaveCollection, waitForHome, waitUntil } from './drive.mjs';
import { PROFILES_DIR, attachPage, copyProfile, launchApp, removeFolder } from './launch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const OUT_DIR = path.resolve(ROOT, process.env.PREFETCH_TRACE_OUT ?? 'data/artifacts/m2-24-prefetch-trace');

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
const OUT_FILE = argument('out', path.join(OUT_DIR, 'prefetch-trace.json'));
const SAVE_TRACE = argument('save-trace', null);
const TEMPLATE_NAME = { songs: 'template-songs', large: 'template-large' }[PROFILE];
const DISCARD = argument('warmup', '1') === '0' ? 0 : 1;

// Only what the question needs: main-thread timeline events, the two page marks, the
// compositor/raster/viz streams, and the GPU process. No screenshots, no JS stacks.
const TRACE_CATEGORIES = ['devtools.timeline', 'blink.user_timing', 'toplevel', 'cc', 'viz', 'gpu'];

// Marks and the layer change, all in the page. `performance.mark()` lands in the trace
// (blink.user_timing), which is what makes the interval exact.
const TRACKER = String.raw`(() => {
    if (window.__layerTrace) {
        return 'already';
    }
    const state = { base: null, first: null, loop: 0, frames: 0 };
    const layerOf = () => {
        const stage = document.querySelector('[data-library-stage="bravais"]');
        return stage ? stage.getAttribute('data-bravais-layer') : null;
    };
    const tick = () => {
        state.frames += 1;
        const layer = layerOf();
        if (state.first === null && state.base !== null && layer !== state.base) {
            state.first = { layer, at: performance.now(), frames: state.frames };
            performance.mark('probe-layer');
        }
        state.loop = requestAnimationFrame(tick);
    };
    window.__layerTrace = {
        begin() {
            state.base = layerOf();
            state.first = null;
            state.frames = 0;
            if (!state.loop) {
                state.loop = requestAnimationFrame(tick);
            }
            performance.mark('probe-begin');
            return { base: state.base, hash: location.hash };
        },
        state() {
            return { base: state.base, first: state.first, frames: state.frames, layer: layerOf() };
        },
        stop() {
            if (state.loop) {
                cancelAnimationFrame(state.loop);
            }
            state.loop = 0;
            return { base: state.base, first: state.first };
        },
    };
    return 'installed';
})()`;

// The two ends of the interval must be the real input events, not the moment a CDP call
// returns: `Input.dispatchMouseEvent` takes ~100 ms to reach the renderer here (the window
// is off-screen), so a mark taken before the call would add that latency to the press end.
// One-shot trusted listeners mark `probe-press` / `probe-release` inside the events themselves.
const MARKS = String.raw`(() => {
    if (window.__traceMarks) {
        window.__traceMarks.arm();
        return 're-armed';
    }
    const state = { press: null, release: null, handlers: [] };
    const listen = (type, key) => {
        const handler = (event) => {
            if (!event.isTrusted) {
                return;
            }
            state[key] = performance.now();
            performance.mark('probe-' + key);
            window.removeEventListener(type, handler, true);
        };
        state.handlers.push([type, handler]);
        window.addEventListener(type, handler, true);
    };
    window.__traceMarks = {
        arm() {
            for (const [type, handler] of state.handlers) {
                window.removeEventListener(type, handler, true);
            }
            state.handlers = [];
            state.press = null;
            state.release = null;
            listen('pointerdown', 'press');
            listen('pointerup', 'release');
        },
        read() {
            return { press: state.press, release: state.release };
        },
    };
    window.__traceMarks.arm();
    return 'installed';
})()`;

// The same card selection rule as the M2-23 probe: a scrub-able tile, reachable, folder
// first, then the biggest one near the middle. It returns coordinates only.
const FIND_TARGET = String.raw`(() => {
    const view = { width: window.innerWidth, height: window.innerHeight };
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
        candidates.push({ x, y, kind, rank: rankOf[kind] ?? 5, area: rect.width * rect.height });
    }
    if (!candidates.length) {
        return null;
    }
    candidates.sort((left, right) => left.rank - right.rank || right.area - left.area);
    const found = candidates[0];
    return { x: Math.round(found.x), y: Math.round(found.y), kind: found.kind, area: Math.round(found.area), candidates: candidates.length };
})()`;

// ---------------------------------------------------------------------------
const mouseMove = (page, x, y) =>
    page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }, 5000);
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

const prepareHome = async (page) => {
    if (!(await atHome(page))) {
        await leaveCollection(page);
    }
    await waitForHome(page);
    await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), {
        what: 'the wall to stop flipping',
        timeoutMs: 25_000,
    });
    await awayFromSongEnd(page, 10);
    await sleep(320);
    const target = await page.evaluate(FIND_TARGET);
    if (!target) {
        throw new Error('no scrub-able card on the wall');
    }
    await sleep(140);
    return target;
};

// ---------------------------------------------------------------------------
// Tracing over the browser connection (Tracing is a browser-domain, not a page-domain).
// ---------------------------------------------------------------------------
const collectTrace = async (cdp, action) => {
    const chunks = [];
    let onComplete = null;
    const completed = new Promise((resolve) => {
        onComplete = resolve;
    });
    const listener = (method, params) => {
        if (method === 'Tracing.dataCollected') {
            for (const event of params.value ?? []) {
                chunks.push(event);
            }
        } else if (method === 'Tracing.tracingComplete') {
            onComplete(params);
        }
    };
    cdp.listeners.add(listener);
    try {
        await cdp.send(
            'Tracing.start',
            {
                transferMode: 'ReportEvents',
                traceConfig: {
                    includedCategories: TRACE_CATEGORIES,
                    excludedCategories: ['disabled-by-default-devtools.screenshot', 'disabled-by-default-devtools.timeline.invalidationTracking'],
                },
            },
            undefined,
            20_000,
        );
        // A little idle before the press, so the trace has a baseline and any start-up
        // trace noise is outside the window.
        await sleep(150);
        const result = await action();
        await cdp.send('Tracing.end', {}, undefined, 10_000);
        const info = await Promise.race([
            completed,
            sleep(20_000).then(() => {
                throw new Error('[prefetch-trace] Tracing.tracingComplete did not arrive');
            }),
        ]);
        return { events: chunks, info, ...result };
    } finally {
        cdp.listeners.delete(listener);
    }
};

// ---------------------------------------------------------------------------
const NAMED = [
    'Layout',
    'UpdateLayoutTree',
    'RecalculateStyles',
    'Paint',
    'PrePaint',
    'Layerize',
    'Commit',
    'FunctionCall',
    'TimerFire',
    'RunTask',
    'FireAnimationFrame',
    'EventDispatch',
    'HitTest',
    'UpdateLayerTree',
    'CompositeLayers',
    'Rasterize',
    'RasterTask',
    'RasterizeImage',
    'ImageDecodeTask',
    'DrawFrame',
    'ActivateLayerTree',
    'BeginFrame',
    'BeginMainFrame',
];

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
    return lower === upper ? sorted[lower] : sorted[lower] + (sorted[upper] - sorted[lower]) * (rank - lower);
};
const stat = (values) => {
    const usable = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
    return { n: usable.length, min: round(quantile(usable, 0)), p50: round(quantile(usable, 0.5)), p95: round(quantile(usable, 0.95)), max: round(quantile(usable, 1)) };
};

// Chrome writes `performance.mark()` as an instant event whose top-level `name` is the
// mark name (`ph: 'I'`, `cat: 'blink.user_timing'`), not as a `TimeStamp` event with the
// name in its args.
const findMark = (events, name) => {
    for (const event of events) {
        if (typeof event.cat !== 'string' || !event.cat.includes('blink.user_timing')) {
            continue;
        }
        if (event.name === name) {
            return event;
        }
    }
    return null;
};

// Build the named-event table, the per-thread split and the two windows around the
// new-layer mark. Everything is in milliseconds relative to the press mark.
const analyzeTrace = (events, markPress, markRelease, markLayer, traceStartTs) => {
    const startTs = markPress.ts;
    const layerTs = markLayer.ts;
    const releaseTs = markRelease?.ts ?? null;
    const endTs = startTs + Math.max(layerTs - startTs + 450_000, 450_000);
    const toMs = (ts) => round((ts - startTs) / 1000, 2);

    const threadNames = new Map();
    const processNames = new Map();
    for (const event of events) {
        if (event.ph !== 'M') {
            continue;
        }
        if (event.name === 'thread_name' && event.args?.name) {
            threadNames.set(`${event.pid}:${event.tid}`, event.args.name);
        }
        if (event.name === 'process_name' && event.args?.name) {
            processNames.set(event.pid, event.args.name);
        }
    }
    const nameOf = (pid, tid) => threadNames.get(`${pid}:${tid}`) ?? `thread ${tid}`;
    const processOf = (pid) => processNames.get(pid) ?? `pid ${pid}`;

    const complete = events.filter((event) => event.ph === 'X' && typeof event.dur === 'number');
    const inTrace = complete.filter((event) => event.ts >= startTs && event.ts <= endTs);
    const inWindow = (from, to) => inTrace.filter((event) => event.ts >= from && event.ts <= to);

    const table = (from, to, accept = null) => {
        const window = inWindow(from, to).filter((event) => accept === null || accept(event));
        const names = {};
        for (const event of window) {
            const entry = (names[event.name] ??= { count: 0, totalMs: 0, maxMs: 0, threads: new Set(), fns: new Map() });
            entry.count += 1;
            entry.totalMs += event.dur / 1000;
            entry.maxMs = Math.max(entry.maxMs, event.dur / 1000);
            entry.threads.add(`${nameOf(event.pid, event.tid)} (${processOf(event.pid)})`);
            if (event.name === 'FunctionCall') {
                const fn = event.args?.data?.functionName ?? event.args?.data?.url ?? '(unknown)';
                entry.fns.set(fn, (entry.fns.get(fn) ?? 0) + event.dur / 1000);
            }
        }
        const out = {};
        for (const [name, entry] of Object.entries(names)) {
            out[name] = {
                count: entry.count,
                totalMs: round(entry.totalMs, 2),
                maxMs: round(entry.maxMs, 2),
                threads: [...entry.threads].slice(0, 6),
                ...(entry.fns.size
                    ? {
                        topFns: [...entry.fns]
                            .sort((left, right) => right[1] - left[1])
                            .slice(0, 5)
                            .map(([fn, ms]) => ({ fn, ms: round(ms, 2) })),
                    }
                    : {}),
            };
        }
        // Only the names the question asks about, in a fixed order, plus the busiest rest.
        const named = {};
        for (const name of NAMED) {
            if (out[name]) {
                named[name] = out[name];
            }
        }
        const top = Object.entries(out)
            .sort((left, right) => right[1].totalMs - left[1].totalMs)
            .slice(0, 12)
            .map(([name, entry]) => ({ name, ...entry }));
        return { named, top, events: window.length };
    };

    const before = table(startTs, layerTs);
    const after = table(layerTs, endTs);

    const threads = {};
    for (const event of inTrace) {
        const key = `${event.pid}:${event.tid}`;
        const entry = (threads[key] ??= { pid: event.pid, tid: event.tid, name: nameOf(event.pid, event.tid), process: processOf(event.pid), events: 0, totalMs: 0, names: {} });
        entry.events += 1;
        entry.totalMs += event.dur / 1000;
        entry.names[event.name] = (entry.names[event.name] ?? 0) + event.dur / 1000;
    }
    const threadList = Object.entries(threads)
        .map(([key, entry]) => ({
            key,
            pid: entry.pid,
            tid: entry.tid,
            name: entry.name,
            process: entry.process,
            events: entry.events,
            totalMs: round(entry.totalMs, 2),
            top: Object.entries(entry.names)
                .sort((left, right) => right[1] - left[1])
                .slice(0, 6)
                .map(([name, ms]) => ({ name, ms: round(ms, 2) })),
        }))
        .sort((left, right) => right.totalMs - left.totalMs);

    const mainKey = `${markPress.pid}:${markPress.tid}`;
    const main = threads[mainKey];
    const roleOf = (entry) => {
        const name = `${entry.name} ${entry.process}`;
        if (entry.key === mainKey) {
            return 'main';
        }
        if (/compositor/i.test(name)) {
            return 'compositor';
        }
        if (/tileworker|raster|threadpool/i.test(name)) {
            return 'raster';
        }
        if (/gpu/i.test(entry.process)) {
            return 'gpu';
        }
        return 'other';
    };
    // Over every thread in the window, not only the busiest fourteen, so the split adds up.
    const byRole = { main: 0, compositor: 0, raster: 0, gpu: 0, other: 0 };
    for (const entry of threadList) {
        byRole[roleOf(entry)] += entry.totalMs;
    }

    const firstAfterLayer = (names) => {
        const hits = inTrace
            .filter((event) => names.includes(event.name) && event.ts >= layerTs)
            .sort((left, right) => left.ts - right.ts);
        const hit = hits[0];
        return hit ? { name: hit.name, atMs: toMs(hit.ts), durMs: round(hit.dur / 1000, 2), thread: nameOf(hit.pid, hit.tid) } : null;
    };
    const sumAfterLayer = (names) =>
        round(
            inTrace.filter((event) => names.includes(event.name) && event.ts >= layerTs).reduce((total, event) => total + event.dur / 1000, 0),
            2,
        );
    const countAfterLayer = (names) => inTrace.filter((event) => names.includes(event.name) && event.ts >= layerTs).length;

    const mainRunTaskBefore = round(
        inTrace.filter((event) => event.name === 'RunTask' && `${event.pid}:${event.tid}` === mainKey && event.ts <= layerTs).reduce((total, event) => total + event.dur / 1000, 0),
        2,
    );
    const mainRunTaskAfter = round(
        inTrace.filter((event) => event.name === 'RunTask' && `${event.pid}:${event.tid}` === mainKey && event.ts >= layerTs).reduce((total, event) => total + event.dur / 1000, 0),
        2,
    );

    // Role of each thread, and the union of its busy intervals. Nested events (a RunTask
    // contains its children) make naive sums exceed the window length, so merge intervals.
    const roleByKey = new Map(threadList.map((entry) => [entry.key, roleOf(entry)]));
    const unionMs = (intervals) => {
        const sorted = intervals.slice().sort((left, right) => left[0] - right[0]);
        let total = 0;
        let from = null;
        let to = null;
        for (const [start, end] of sorted) {
            if (from === null) {
                from = start;
                to = end;
            } else if (start <= to) {
                to = Math.max(to, end);
            } else {
                total += to - from;
                from = start;
                to = end;
            }
        }
        if (from !== null) {
            total += to - from;
        }
        return round(total / 1000, 2);
    };
    const roleIntervals = { main: [], compositor: [], raster: [], gpu: [], other: [] };
    const clip = (from, to, event) => [Math.max(event.ts, from), Math.min(event.ts + event.dur, to)];
    for (const event of inTrace) {
        roleIntervals[roleByKey.get(`${event.pid}:${event.tid}`) ?? 'other'].push(clip(startTs, endTs, event));
    }
    const roleUnions = Object.fromEntries(Object.entries(roleIntervals).map(([role, intervals]) => [role, unionMs(intervals)]));

    const onMain = (event) => `${event.pid}:${event.tid}` === mainKey;
    const roleSpan = (from, to) => {
        const spans = { main: [], compositor: [], raster: [], gpu: [], other: [] };
        for (const event of inTrace) {
            if (event.ts + event.dur < from || event.ts > to) {
                continue;
            }
            spans[roleByKey.get(`${event.pid}:${event.tid}`) ?? 'other'].push(clip(from, to, event));
        }
        return Object.fromEntries(Object.entries(spans).map(([role, list]) => [role, unionMs(list)]));
    };
    const roleUnionsBefore = roleSpan(startTs, layerTs);
    const roleUnionsAfter = roleSpan(layerTs, endTs);
    const beforeMain = table(startTs, layerTs, onMain);
    const afterMain = table(layerTs, endTs, onMain);
    const afterOther = table(layerTs, endTs, (event) => !onMain(event));

    const mainRunTask = inTrace.filter((event) => onMain(event) && /RunTask$/.test(event.name));
    const mainBusyBeforeMs = unionMs(mainRunTask.filter((event) => event.ts <= layerTs).map((event) => clip(startTs, layerTs, event)));
    const mainBusyAfterMs = unionMs(mainRunTask.filter((event) => event.ts >= layerTs).map((event) => clip(layerTs, endTs, event)));

    // `Commit` reaches the trace as an async b/e pair, not as a complete ('X') event.
    const asyncSpans = (name) => {
        const open = new Map();
        const spans = [];
        for (const event of events) {
            if (event.name !== name || (event.ph !== 'b' && event.ph !== 'e')) {
                continue;
            }
            const key = `${event.pid}:${event.tid}:${event.id}`;
            if (event.ph === 'b') {
                open.set(key, event.ts);
                continue;
            }
            const fromTs = open.get(key);
            if (fromTs === undefined) {
                continue;
            }
            open.delete(key);
            if (event.ts >= startTs && fromTs <= endTs) {
                spans.push({ name, pid: event.pid, tid: event.tid, ts: fromTs, dur: event.ts - fromTs });
            }
        }
        return spans;
    };
    const commitSpans = asyncSpans('Commit');
    const commitSplit = (from, to) => {
        let total = 0;
        for (const span of commitSpans) {
            const begin = Math.max(span.ts, from);
            const end = Math.min(span.ts + span.dur, to);
            if (end > begin) {
                total += end - begin;
            }
        }
        return round(total / 1000, 2);
    };

    const paintsAfter = inTrace.filter((event) => event.name === 'Paint' && event.ts >= layerTs);
    const largestPaint = paintsAfter.slice().sort((left, right) => right.dur - left.dur)[0];
    const paintAfterLargest = largestPaint
        ? {
            count: paintsAfter.length,
            atMs: toMs(largestPaint.ts),
            durMs: round(largestPaint.dur / 1000, 2),
            sumMs: round(paintsAfter.reduce((total, event) => total + event.dur, 0) / 1000, 2),
            thread: nameOf(largestPaint.pid, largestPaint.tid),
        }
        : null;

    return {
        interval: {
            pressToLayerMs: round((layerTs - startTs) / 1000, 2),
            releaseToLayerMs: releaseTs === null ? null : round((layerTs - releaseTs) / 1000, 2),
            pressToReleaseMs: releaseTs === null ? null : round((releaseTs - startTs) / 1000, 2),
            tracedAfterLayerMs: round((endTs - layerTs) / 1000, 2),
        },
        before,
        after,
        threads: threadList,
        roleUnions,
        roleUnionsBefore,
        roleUnionsAfter,
        beforeMain,
        afterMain,
        afterOther,
        mainBusyBeforeMs,
        mainBusyAfterMs,
        commitMs: { before: commitSplit(startTs, layerTs), after: commitSplit(layerTs, endTs) },
        paintAfterLargest,
        mainThread: main ? { key: mainKey, name: main.name, process: main.process, events: main.events, totalMs: round(main.totalMs, 2), top: main.top } : null,
        mainRunTaskBefore,
        mainRunTaskAfter,
        firstAfterLayer: {
            commit: firstAfterLayer(['Commit']),
            composite: firstAfterLayer(['CompositeLayers', 'DrawFrame', 'ActivateLayerTree']),
            raster: firstAfterLayer(['RasterTask', 'Rasterize', 'RasterizeImage']),
            imageDecode: firstAfterLayer(['ImageDecodeTask']),
        },
        afterLayerWork: {
            rasterMs: sumAfterLayer(['RasterTask', 'Rasterize', 'RasterizeImage']),
            rasterTasks: countAfterLayer(['RasterTask', 'Rasterize', 'RasterizeImage']),
            imageDecodeMs: sumAfterLayer(['ImageDecodeTask']),
            imageDecodes: countAfterLayer(['ImageDecodeTask']),
            commitMs: sumAfterLayer(['Commit']),
            paintMs: sumAfterLayer(['Paint']),
            compositeMs: sumAfterLayer(['CompositeLayers', 'ActivateLayerTree']),
        },
        trace: { events: events.length, namedEvents: inTrace.length, startMs: toMs(traceStartTs), layerAtMs: toMs(layerTs) },
    };
};

// ---------------------------------------------------------------------------
const main = async () => {
    if (!TEMPLATE_NAME) {
        throw new Error(`unknown --profile=${PROFILE} (songs | large)`);
    }
    const templateDir = path.join(PROFILES_DIR, TEMPLATE_NAME);
    if (!fs.existsSync(path.join(templateDir, 'template.json'))) {
        throw new Error(`missing ${templateDir}/template.json — run node dev/perf/app/run.mjs --baseline --no-build once`);
    }
    const template = JSON.parse(fs.readFileSync(path.join(templateDir, 'template.json'), 'utf8'));

    await holdMeasuringLock(`dev/perf/app/probe-prefetch-trace.mjs ${process.argv.slice(2).join(' ')}`);
    const profileDir = copyProfile(templateDir, `probe-prefetch-trace-${Date.now().toString(36)}`);
    const running = await launchApp({ profileDir, homePictures: template.homePictures ?? 0 });
    const startedAt = new Date();
    let page = null;
    const runs = [];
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
        await page.evaluate(TRACKER);
        await page.evaluate(MARKS);

        const total = ROUNDS + DISCARD;
        let lastEvents = null;
        for (let index = 0; index < total; index += 1) {
            try {
                const target = await prepareHome(page);
                const trace = await collectTrace(running.cdp, async () => {
                    await page.evaluate('window.__layerTrace.begin()');
                    await ask(page, 'begin', { bare: true, startOn: ['pointerdown'] });
                    // Re-arm inside the traced action: `prepareHome` may click, and the
                    // listeners are one-shot.
                    await page.evaluate(MARKS);
                    // Approach the card, then press. `probe-press` and `probe-release` are
                    // placed by the trusted pointer listeners above, `probe-layer` by the
                    // runtime tracker at the first frame in which the layer key changed.
                    await mouseMove(page, target.x - 40, target.y - 26);
                    await sleep(70);
                    await mouseMove(page, target.x, target.y);
                    await sleep(40);
                    await mouseDown(page, target.x, target.y);
                    await sleep(60);
                    await mouseUp(page, target.x, target.y);
                    const state = await page.evaluate(
                        `new Promise((resolve) => {
                            const check = () => {
                                const state = window.__layerTrace.state();
                                if (state.first) { resolve(state); return; }
                                setTimeout(check, 8);
                            };
                            check();
                        })`,
                        15_000,
                    );
                    const marks = await page.evaluate('window.__traceMarks.read()');
                    await sleep(450);
                    await page.evaluate('window.__layerTrace.stop()');
                    const recorder = await ask(page, 'end');
                    return { target, marks, state, recorder };
                });
                const { events } = trace;
                lastEvents = events;
                const markPress = findMark(events, 'probe-press');
                const markRelease = findMark(events, 'probe-release');
                const markLayer = findMark(events, 'probe-layer');
                if (!markPress || !markLayer) {
                    const cats = new Map();
                    for (const event of events) {
                        const cat = typeof event.cat === 'string' ? event.cat : '(none)';
                        cats.set(cat, (cats.get(cat) ?? 0) + 1);
                    }
                    const top = [...cats].sort((left, right) => right[1] - left[1]).slice(0, 8).map(([cat, n]) => `${cat}:${n}`).join(', ');
                    const timingNames = events
                        .filter((event) => typeof event.cat === 'string' && event.cat.includes('blink.user_timing'))
                        .map((event) => event.name)
                        .slice(0, 12)
                        .join(', ');
                    log(`[prefetch-trace] diagnostics: ${events.length} events; top cats ${top}; user timing [${timingNames}]`);
                    throw new Error(`trace marks missing (press ${Boolean(markPress)}, layer ${Boolean(markLayer)}) among ${events.length} events`);
                }
                if (trace.marks.press === null || trace.marks.release === null) {
                    throw new Error('the trusted pointer listeners did not fire (press or release missing)');
                }
                const analysis = analyzeTrace(events, markPress, markRelease, markLayer, trace.info?.traceStartTs ?? markPress.ts - 150_000);
                const run = {
                    label: `trace-${index + 1}`,
                    target: trace.target,
                    page: {
                        pressAt: round(trace.marks.press, 2),
                        releaseAt: round(trace.marks.release, 2),
                        layerAt: round(trace.state.first?.at ?? null, 2),
                        downToLayerMs:
                            trace.state.first && trace.marks.press ? round(trace.state.first.at - trace.marks.press, 1) : null,
                        releaseToLayerMs:
                            trace.state.first && trace.marks.release ? round(trace.state.first.at - trace.marks.release, 1) : null,
                    },
                    recorded: analysis,
                    longTasks: (trace.recorder?.longTasks ?? []).map((entry) => ({ start: round(entry.start), duration: round(entry.duration) })),
                };
                runs.push(run);
                if (SAVE_TRACE !== null) {
                    fs.mkdirSync(path.dirname(path.resolve(SAVE_TRACE)), { recursive: true });
                    fs.writeFileSync(path.resolve(SAVE_TRACE), JSON.stringify({ traceEvents: events }));
                }
                log(
                    `[prefetch-trace] ${run.label}: press→layer ${analysis.interval.pressToLayerMs} ms (page ${run.page.downToLayerMs}), ` +
                        `main RunTask ${analysis.mainRunTaskBefore} ms, layout ${analysis.before.named.Layout?.totalMs ?? 0}, ` +
                        `style ${analysis.before.named.UpdateLayoutTree?.totalMs ?? analysis.before.named.RecalculateStyles?.totalMs ?? 0}, ` +
                        `paint ${analysis.before.named.Paint?.totalMs ?? 0}, commit ${analysis.before.named.Commit?.totalMs ?? 0}, ` +
                        `raster after layer ${analysis.afterLayerWork.rasterMs} ms, composite after layer ${analysis.afterLayerWork.compositeMs} ms`,
                );
                if (index >= DISCARD) {
                    // keep (the loop already appended)
                }
                if (index < DISCARD) {
                    runs.pop();
                }
                await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), { what: 'the collection page', timeoutMs: 20_000 });
                await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'settle', timeoutMs: 30_000 });
                await sleep(200);
                await leaveCollection(page);
                await waitForHome(page);
            } catch (error) {
                failures.push({ index, message: error.message });
                log(`[prefetch-trace] run ${index + 1} failed: ${error.message}`);
                if (SAVE_TRACE !== null && lastEvents) {
                    fs.mkdirSync(path.dirname(path.resolve(SAVE_TRACE)), { recursive: true });
                    fs.writeFileSync(path.resolve(SAVE_TRACE), JSON.stringify({ traceEvents: lastEvents }));
                    log(`[prefetch-trace] saved ${lastEvents.length} events to ${SAVE_TRACE}`);
                }
                try {
                    if (!(await atHome(page))) {
                        await leaveCollection(page);
                    }
                } catch {
                    // next prepareHome retries
                }
            }
        }
    } finally {
        try {
            await running.close();
        } catch (error) {
            log(`[prefetch-trace] close failed: ${error.message}`);
        }
        await sleep(500);
        try {
            removeFolder(profileDir);
        } catch (error) {
            log(`[prefetch-trace] could not remove ${profileDir}: ${error.message}`);
        }
    }

    const pick = (key) => runs.map((run) => run.recorded?.[key] ?? null);
    const medianOf = (key, sub = null) =>
        stat(
            runs.map((run) => {
                const recorded = run.recorded ?? {};
                return sub === null ? recorded[key] : recorded[key]?.[sub] ?? null;
            }),
        );
    const tableMedian = (table, name) =>
        stat(
            runs.map((run) => {
                const entry = run.recorded?.[table]?.named?.[name];
                return entry ? entry.totalMs : null;
            }),
        );
    const summary = {
        runs: runs.length,
        pressToLayerMs: medianOf('interval', 'pressToLayerMs'),
        releaseToLayerMs: medianOf('interval', 'releaseToLayerMs'),
        pageDownToLayerMs: stat(runs.map((run) => run.page?.downToLayerMs)),
        pageReleaseToLayerMs: stat(runs.map((run) => run.page?.releaseToLayerMs)),
        mainBusyBeforeMs: stat(pick('mainBusyBeforeMs')),
        mainBusyAfterMs: stat(pick('mainBusyAfterMs')),
        beforeMain: {
            Layout: tableMedian('beforeMain', 'Layout'),
            UpdateLayoutTree: tableMedian('beforeMain', 'UpdateLayoutTree'),
            Paint: tableMedian('beforeMain', 'Paint'),
            PrePaint: tableMedian('beforeMain', 'PrePaint'),
            Layerize: tableMedian('beforeMain', 'Layerize'),
            FunctionCall: tableMedian('beforeMain', 'FunctionCall'),
            TimerFire: tableMedian('beforeMain', 'TimerFire'),
            EventDispatch: tableMedian('beforeMain', 'EventDispatch'),
            FireAnimationFrame: tableMedian('beforeMain', 'FireAnimationFrame'),
        },
        afterMain: {
            Layout: tableMedian('afterMain', 'Layout'),
            UpdateLayoutTree: tableMedian('afterMain', 'UpdateLayoutTree'),
            Paint: tableMedian('afterMain', 'Paint'),
            PrePaint: tableMedian('afterMain', 'PrePaint'),
            Layerize: tableMedian('afterMain', 'Layerize'),
            FunctionCall: tableMedian('afterMain', 'FunctionCall'),
            TimerFire: tableMedian('afterMain', 'TimerFire'),
            EventDispatch: tableMedian('afterMain', 'EventDispatch'),
            FireAnimationFrame: tableMedian('afterMain', 'FireAnimationFrame'),
        },
        afterOther: {
            RasterTask: tableMedian('afterOther', 'RasterTask'),
            RasterTaskImpl: tableMedian('afterOther', 'RasterizerTaskImpl::RunOnWorkerThread'),
            RasterGpuPlayback: tableMedian('afterOther', 'GpuRasterBuffer::Playback'),
            Commit: tableMedian('afterOther', 'Commit'),
            ImageDecodeTask: tableMedian('afterOther', 'ImageDecodeTask'),
            DrawFrame: tableMedian('afterOther', 'DirectRenderer::DrawFrame'),
        },
        commitBeforeMs: stat(runs.map((run) => run.recorded?.commitMs?.before)),
        commitAfterMs: stat(runs.map((run) => run.recorded?.commitMs?.after)),
        paintAfterLargest: {
            count: stat(runs.map((run) => run.recorded?.paintAfterLargest?.count)),
            durMs: stat(runs.map((run) => run.recorded?.paintAfterLargest?.durMs)),
            sumMs: stat(runs.map((run) => run.recorded?.paintAfterLargest?.sumMs)),
        },
        afterLayerWork: {
            rasterMs: stat(runs.map((run) => run.recorded?.afterLayerWork?.rasterMs)),
            rasterTasks: stat(runs.map((run) => run.recorded?.afterLayerWork?.rasterTasks)),
            imageDecodeMs: stat(runs.map((run) => run.recorded?.afterLayerWork?.imageDecodeMs)),
            imageDecodes: stat(runs.map((run) => run.recorded?.afterLayerWork?.imageDecodes)),
            compositeMs: stat(runs.map((run) => run.recorded?.afterLayerWork?.compositeMs)),
            paintMs: stat(runs.map((run) => run.recorded?.afterLayerWork?.paintMs)),
            commitMs: stat(runs.map((run) => run.recorded?.afterLayerWork?.commitMs)),
        },
        layerToFirstCompositeMs: stat(runs.map((run) => run.recorded?.firstAfterLayer?.composite?.atMs)),
        threadRoles: {
            main: stat(runs.map((run) => run.recorded?.roleUnions?.main)),
            compositor: stat(runs.map((run) => run.recorded?.roleUnions?.compositor)),
            raster: stat(runs.map((run) => run.recorded?.roleUnions?.raster)),
            gpu: stat(runs.map((run) => run.recorded?.roleUnions?.gpu)),
            other: stat(runs.map((run) => run.recorded?.roleUnions?.other)),
        },
        roleBefore: Object.fromEntries(
            ['main', 'compositor', 'raster', 'gpu', 'other'].map((role) => [role, stat(runs.map((run) => run.recorded?.roleUnionsBefore?.[role]))]),
        ),
        roleAfter: Object.fromEntries(
            ['main', 'compositor', 'raster', 'gpu', 'other'].map((role) => [role, stat(runs.map((run) => run.recorded?.roleUnionsAfter?.[role]))]),
        ),
        traceEventMedian: stat(runs.map((run) => run.recorded?.trace?.events)),
        failures,
    };

    fs.mkdirSync(path.dirname(path.resolve(OUT_FILE)), { recursive: true });
    fs.writeFileSync(
        path.resolve(OUT_FILE),
        `${JSON.stringify(
            {
                measuredAt: startedAt.toISOString(),
                env: {
                    profile: PROFILE,
                    rounds: ROUNDS,
                    warmupDiscarded: DISCARD,
                    build: 'dist/ built with ELECTRON=true ELECTRON_DEV=false',
                    window: { width: 1920, height: 1080, deviceScale: 1, offscreen: true },
                    categories: TRACE_CATEGORIES,
                },
                summary,
                runs,
            },
            null,
            2,
        )}\n`,
    );

    const line = (label, value) => log(`  ${label.padEnd(38)} ${value.n ? `${value.p50} / ${value.p95} (min ${value.min}, max ${value.max})` : '—'}`);
    log('');
    log('[prefetch-trace] M2-24 trace readings (ms, p50 / p95 over runs)');
    line('press → new-layer mark (trace)', summary.pressToLayerMs);
    line('release → new-layer mark (trace)', summary.releaseToLayerMs);
    line('press → new-layer mark (page clock)', summary.pageDownToLayerMs);
    log('  --- main thread, before the new layer (commit / layout path) ---');
    line('busy, union of tasks', summary.mainBusyBeforeMs);
    for (const name of ['Layout', 'UpdateLayoutTree', 'Paint', 'PrePaint', 'Layerize', 'FunctionCall', 'TimerFire', 'EventDispatch', 'FireAnimationFrame']) {
        line(name, summary.beforeMain[name] ?? { n: 0 });
    }
    line('Commit (async span, all threads)', summary.commitBeforeMs);
    log('  --- main thread, after the new layer mark ---');
    line('busy, union of tasks', summary.mainBusyAfterMs);
    for (const name of ['Layout', 'UpdateLayoutTree', 'Paint', 'FunctionCall', 'FireAnimationFrame']) {
        line(name, summary.afterMain[name] ?? { n: 0 });
    }
    log('  --- other threads, after the new layer mark (raster path) ---');
    for (const name of ['RasterTask', 'RasterTaskImpl', 'RasterGpuPlayback', 'Commit', 'ImageDecodeTask', 'DrawFrame']) {
        line(name, summary.afterOther[name] ?? { n: 0 });
    }
    line('after-layer raster total (nested sum)', summary.afterLayerWork.rasterMs);
    line('after-layer raster task count', summary.afterLayerWork.rasterTasks);
    line('after-layer image decode total', summary.afterLayerWork.imageDecodeMs);
    line('after-layer composite total', summary.afterLayerWork.compositeMs);
    line('largest Paint after layer', summary.paintAfterLargest.durMs);
    log('  --- busy time by thread role inside the window (union, ms) ---');
    line('main thread', summary.threadRoles.main);
    line('compositor', summary.threadRoles.compositor);
    line('raster / tile workers', summary.threadRoles.raster);
    line('gpu process', summary.threadRoles.gpu);
    line('everything else', summary.threadRoles.other);
    log('  --- same split, before / after the new layer mark (union, ms) ---');
    for (const role of ['main', 'compositor', 'raster', 'gpu', 'other']) {
        log(`  ${role.padEnd(12)} before ${summary.roleBefore[role].p50 ?? '—'} / after ${summary.roleAfter[role].p50 ?? '—'}`);
    }
    if (failures.length) {
        log(`[prefetch-trace] ${failures.length} run(s) failed — see ${OUT_FILE}`);
    }
    log(`[prefetch-trace] wrote ${path.resolve(OUT_FILE)}`);
    return { summary, failures };
};

main().then(
    ({ failures }) => {
        if (failures.length) {
            process.exitCode = 2;
        }
    },
    (error) => {
        log(`[prefetch-trace] failed: ${error.stack ?? error.message}`);
        process.exitCode = 1;
    },
);
