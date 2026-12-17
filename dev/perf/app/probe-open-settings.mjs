// dev/perf/app/probe-open-settings.mjs
//
// W4-b: where does the ~52 ms long task of "open Settings" go? One launch of the real app behind
// the guard (as run.mjs does), Home in front and a song playing, then a CDP CPU profile and a
// Chrome trace around the click on Settings, per round. The profile attributes main-thread JS
// self/inclusive time to function and file; the trace breaks the longest task into
// FunctionCall / UpdateLayoutTree / Layout / Paint / PrePaint / Layerize.
//
//   node dev/perf/app/probe-open-settings.mjs [--profile laptop] [--dpr 1.5] [--rounds 3]
//       [--label name] [--out folder] [--no-build]
//
// Output: dev/perf/results/data/<label>/open-settings-profile.json (_run.json + report.md alike).

import fs from 'node:fs';
import path from 'node:path';
import { holdMeasuringLock } from '../lock.mjs';
import { gitState, keepAwake, log, resultsDir, resolveProfile, sleep } from '../rig.mjs';
import { AT, clickOn, isThere, waitFor, waitGone } from './drive.mjs';
import { writeLibrary } from './fixtures.mjs';
import { PROFILES_DIR, buildApp } from './launch.mjs';
import { openSession, readyForSwitches } from './measure.mjs';

const parseArgs = (argv) => {
    const args = {};
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index];
        if (!token.startsWith('--')) continue;
        const [key, inline] = token.slice(2).split('=');
        if (inline !== undefined) {
            args[key] = inline;
            continue;
        }
        const next = argv[index + 1];
        if (next !== undefined && !next.startsWith('--')) {
            args[key] = next;
            index += 1;
        } else {
            args[key] = true;
        }
    }
    return args;
};

const args = parseArgs(process.argv.slice(2));
const profileName = String(args.profile ?? 'laptop');
const deviceScale = Number(args.dpr ?? 1.5);
const rounds = Math.max(1, Number(args.rounds ?? 3));
const label = String(args.label ?? 'probe-open-settings');
const out = path.resolve(String(args.out ?? path.join(resultsDir(), 'data', label)));
const template = path.join(PROFILES_DIR, 'template-songs');
if (!fs.existsSync(path.join(template, 'template.json'))) {
    throw new Error(`[probe] ${template} has no template.json: run "node dev/perf/app/run.mjs --trial --only songs" once so the profiles and template are made`);
}
if (!['laptop', 'host', 'old'].includes(profileName)) {
    throw new Error(`--profile must be one of laptop, host, old; got "${profileName}"`);
}

const round1 = (value) => Math.round(value * 10) / 10;
const ms = (us) => round1(us / 1000);
const TRACE_CATEGORIES = ['devtools.timeline', 'blink.user_timing', 'v8', 'toplevel'];
const TAIL_MS = 2000;

/** Aggregate a CDP CPU profile into self and inclusive time per function, in ms. */
const summarizeProfile = (profile, windowMs = Infinity) => {
    const nodes = new Map(profile.nodes.map(node => [node.id, node]));
    const self = new Map();
    const inclusive = new Map();
    const keyOf = (node) => {
        const frame = node.callFrame;
        const url = frame.url ? frame.url.replace(/^https?:\/\/[^/]+/, '') : '(native)';
        return `${frame.functionName || '(anonymous)'} @ ${url}:${frame.lineNumber + 1}:${frame.columnNumber ?? 0}`;
    };
    const parents = new Map();
    for (const node of profile.nodes) {
        for (const child of node.children ?? []) {
            parents.set(child, node.id);
        }
    }
    let elapsedUs = 0;
    profile.samples?.forEach((id, index) => {
        const deltaUs = profile.timeDeltas?.[index] ?? 0;
        elapsedUs += deltaUs;
        if (elapsedUs > windowMs * 1000) return;
        const delta = deltaUs / 1000;
        const node = nodes.get(id);
        if (!node) return;
        const key = keyOf(node);
        self.set(key, (self.get(key) ?? 0) + delta);
        let current = id;
        const seen = new Set();
        while (current !== undefined) {
            const currentKey = keyOf(nodes.get(current));
            if (!seen.has(currentKey)) {
                seen.add(currentKey);
                inclusive.set(currentKey, (inclusive.get(currentKey) ?? 0) + delta);
            }
            current = parents.get(current);
        }
    });
    const top = (map, count = 20) => [...map.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, count)
        .map(([name, value]) => ({ name, ms: round1(value) }));
    return {
        startTimeUs: profile.startTime,
        endTimeUs: profile.endTime,
        totalMs: round1((profile.endTime - profile.startTime) / 1000),
        bySelf: top(self),
        byInclusive: top(inclusive),
    };
};

/** Long main-thread RunTasks over the capture, with their children by event name. */
const summarizeTrace = (events, markName) => {
    // The performance mark sits on the renderer's main thread: use its pid/tid to pick that
    // thread out of the multi-process trace (RunTask also runs on the browser and GPU threads).
    const mark = events.find(event => event.name === markName);
    const onMain = mark ? events.filter(event => event.pid === mark.pid && event.tid === mark.tid) : events;
    const fromUs = typeof mark?.ts === 'number' ? mark.ts : 0;
    const inWindow = onMain.filter(event => typeof event.ts === 'number').sort((a, b) => a.ts - b.ts);
    const tasks = inWindow.filter(event => /(^|::)RunTask$/.test(event.name) && typeof event.dur === 'number' && event.dur >= 20_000);
    return tasks.map((task) => {
        const start = task.ts;
        const end = task.ts + task.dur;
        const children = inWindow.filter(event => event !== task && event.ts >= start && event.ts <= end && typeof event.dur === 'number');
        const byName = new Map();
        const elementCounts = [];
        for (const child of children) {
            byName.set(child.name, (byName.get(child.name) ?? 0) + child.dur);
            if (child.name === 'UpdateLayoutTree') {
                const count = child.args?.elementCount ?? child.args?.beginData?.elementCount;
                if (typeof count === 'number') elementCounts.push(count);
            }
        }
        return {
            atMs: round1((task.ts - fromUs) / 1000),
            durMs: ms(task.dur),
            restyledElements: elementCounts,
            children: [...byName.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 8)
                .map(([name, value]) => ({ name, ms: ms(value) })),
        };
    });
};

const run = async () => {
    await holdMeasuringLock(`dev/perf/app/probe-open-settings.mjs ${process.argv.slice(2).join(' ')}`);
    const identity = gitState();
    log(`measuring commit ${identity.commit ?? '(unknown)'}${identity.dirty ? ', with changes that are not committed' : ''}`);
    buildApp({ skip: Boolean(args.noBuild) });
    const library = writeLibrary();
    const awake = keepAwake();
    const open = new Set([awake]);
    if (await awake.ready) await sleep(2000);

    const session = await openSession({
        profile: resolveProfile(profileName),
        template,
        name: `probe-open-settings-${profileName}`,
        viewport: { deviceScale },
    });
    open.add(session);
    const { page, running } = session;
    const roundsOut = [];
    try {
        await readyForSwitches(session, library);
        await sleep(800);
        await page.send('Profiler.enable');
        await page.send('Profiler.setSamplingInterval', { interval: 100 });
        for (let round = 0; round < rounds; round += 1) {
            // Trace collection for this round.
            const traceEvents = [];
            // Tracing is a browser-domain command: start it, and listen for its events, on the
            // browser connection (not the page session).
            const browser = running.cdp;
            const listener = (method, params) => {
                if (method === 'Tracing.dataCollected' && Array.isArray(params.value)) {
                    traceEvents.push(...params.value);
                }
            };
            browser.listeners.add(listener);
            let traceDone = null;
            const traceComplete = new Promise((resolve) => { traceDone = resolve; });
            const completeListener = (method) => { if (method === 'Tracing.tracingComplete') traceDone(); };
            browser.listeners.add(completeListener);
            await browser.send('Tracing.start', {
                transferMode: 'ReportEvents',
                traceConfig: { includedCategories: TRACE_CATEGORIES },
            });
            await page.send('Profiler.start');
            const markStart = `probe-open-settings-${round}`;
            await page.evaluate(`performance.mark(${JSON.stringify(markStart)})`);
            const startedAt = Date.now();
            await clickOn(page, AT.settingsButton);
            await waitFor(page, AT.settings, { timeoutMs: 3000 });
            const openedMs = Date.now() - startedAt;
            const workerEnv = await page.evaluate(`(async () => {
                const entry = performance.getEntriesByType('resource').find(item => /glassDisplacement\\.worker/.test(item.name));
                let smoke = 'no-url';
                if (entry) {
                    smoke = await new Promise((resolve) => {
                        try {
                            const worker = new Worker(entry.name, { type: 'module' });
                            worker.onmessage = (event) => {
                                resolve(event.data && event.data.error ? 'worker-error:' + event.data.error : 'ok');
                                worker.terminate();
                            };
                            worker.onerror = (event) => {
                                resolve('load-error:' + (event.message || 'unknown'));
                                worker.terminate();
                            };
                            worker.postMessage({ id: 1, options: { width: 100, height: 60, radius: 10, bevel: 6, warp: 0, scale: 0.5 } });
                            setTimeout(() => resolve('timeout'), 3000);
                        } catch (error) {
                            resolve('throw:' + error.message);
                        }
                    });
                }
                return {
                    worker: typeof Worker,
                    offscreen: typeof OffscreenCanvas,
                    smoke,
                    workerRequests: performance.getEntriesByType('resource')
                        .filter(item => /glassDisplacement/.test(item.name))
                        .map(item => ({ name: item.name, duration: Math.round(item.duration) })),
                };
            })()`);
            await sleep(TAIL_MS);
            const { profile } = await page.send('Profiler.stop');
            await browser.send('Tracing.end');
            await Promise.race([traceComplete, sleep(10_000)]);
            browser.listeners.delete(listener);
            browser.listeners.delete(completeListener);
            const clock = await page.evaluate(`(() => {
                const mark = performance.getEntriesByName(${JSON.stringify(markStart)}).pop();
                return { at: mark ? mark.startTime : 0, now: performance.now() };
            })()`);
            // The profile runs through the 2 s idle tail: sum the opening stretch only.
            const OPEN_WINDOW_MS = 1200;
            const summary = summarizeProfile(profile, OPEN_WINDOW_MS);
            // Trace timestamps are monotonic microseconds; performance.now() shares the same clock.
            // Find the mark event itself for an exact anchor.
            // Trace timestamps and performance.now() do not share an origin across sessions;
            // report the long RunTasks over the whole capture (click + tail).
            const tasks = summarizeTrace(traceEvents, markStart);
            const nameCounts = new Map();
            for (const event of traceEvents) nameCounts.set(event.name, (nameCounts.get(event.name) ?? 0) + 1);
            const topNames = [...nameCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, count]) => `${name}×${count}`);
            roundsOut.push({
                round: round + 1,
                openedMs,
                clickToDialogMs: openedMs,
                markPerformanceNow: clock.at,
                profileStartUs: profile.startTime,
                profileEndUs: profile.endTime,
                traceEventCount: traceEvents.length,
                topTraceNames: topNames,
                profile: summary,
                longTasks: tasks,
                workerEnv,
            });
            log(`round ${round + 1}: Settings dialog present after ${openedMs} ms; trace events ${traceEvents.length} (${topNames.join(', ')}); profile total ${summary.totalMs} ms; top self ${summary.bySelf.slice(0, 6).map(entry => `${entry.name} ${entry.ms}`).join(' | ')}; worker requests ${JSON.stringify(workerEnv)}`);
            for (const task of tasks.slice(0, 4)) {
                log(`  task @${task.atMs} ms ${task.durMs} ms (restyled ${task.restyledElements.join('+') || '?'} el): ${task.children.map(child => `${child.name} ${child.ms}`).join(', ')}`);
            }
            await page.press({ key: 'Escape', code: 'Escape', keyCode: 27 });
            await waitGone(page, AT.settings, { timeoutMs: 3000 });
            // 第一次开设置会弹一条常驻提示（主题生成改用封面取色），浮在中栏的设置/搜索图标上，
            // 不关掉它下一轮的点击会被挡住。点它自己的关闭按钮。
            if (await isThere(page, AT.toastClose)) {
                await clickOn(page, AT.toastClose);
                await waitGone(page, AT.toastClose, { timeoutMs: 3000 });
            }
            await sleep(800);
        }
    } finally {
        await session.close();
        awake.stop?.();
    }
    if (roundsOut.length === 0) {
        throw new Error('[probe] no round completed');
    }
    fs.mkdirSync(out, { recursive: true });
    const result = {
        at: new Date().toISOString(),
        commit: identity.commit ?? null,
        dirty: Boolean(identity.dirty),
        profile: profileName,
        deviceScale,
        rounds: roundsOut,
    };
    fs.writeFileSync(path.join(out, 'open-settings-profile.json'), `${JSON.stringify(result, null, 2)}\n`);
    log(`written ${path.join(out, 'open-settings-profile.json')}`);
};

run().then(() => process.exit(0)).catch((error) => {
    log(`[probe] FAILED: ${error?.stack ?? error}`);
    process.exit(1);
});
