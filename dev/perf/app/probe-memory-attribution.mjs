// dev/perf/app/probe-memory-attribution.mjs
// Where the GPU process's private memory goes after the first page-switch round, and in which
// object it is held. One launch of the real app behind the guard (as run.mjs does), then the
// eight page switches of `measurePages` one at a time, with a snapshot before and after each:
// every process's private bytes and video memory, the page's heap / DOM nodes / listeners, and
// the compositor's layer tree (CDP LayerTree).
//
//   node dev/perf/app/probe-memory-attribution.mjs [--profile laptop] [--dpr 1.5] [--rounds 2]
//       [--idle 30] [--settle 2] [--label name] [--out folder] [--no-build]
//
// The profile comes from the prepared templates (template-large, as the memory series uses), so
// run the app once with `node dev/perf/app/run.mjs --baseline` or a trial before the first use.
// Exit codes: 0 finished; 1 probe failed (read the log); 2 another measurement holds the lock;
// 130 stopped by signal. Output goes to dev/perf/results/data/<label>/ (_run.json + report.md).

import fs from 'node:fs';
import path from 'node:path';
import { holdMeasuringLock } from '../lock.mjs';
import { gitState, keepAwake, log, resultsDir, resolveProfile, sleep } from '../rig.mjs';
import { AT, ask, clickOn, waitForSound } from './drive.mjs';
import { writeLibrary } from './fixtures.mjs';
import { PROFILES_DIR, buildApp, processTree } from './launch.mjs';
import {
    SWITCHES,
    measureSwitch,
    memoryOfTree,
    openAlbumPage,
    openSession,
    recoverToHome,
    toHome,
} from './measure.mjs';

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
const rounds = Number(args.rounds ?? 2);
const idleSeconds = Number(args.idle ?? 30);
const settleMs = Number(args.settle ?? 2000);
const label = String(args.label ?? 'probe-memory-attribution');
const out = path.resolve(String(args.out ?? path.join(resultsDir(), 'data', label)));
const template = path.join(PROFILES_DIR, 'template-large');

if (!fs.existsSync(path.join(template, 'template.json'))) {
    throw new Error(`[probe] ${template} has no template.json: run "node dev/perf/app/run.mjs --trial --only memory --memory-series 1 --memory-rounds 1" once so the profiles and template are made`);
}
if (!['laptop', 'host', 'old'].includes(profileName)) {
    throw new Error(`--profile must be one of laptop, host, old; got "${profileName}"`);
}
if (!(rounds >= 1)) {
    throw new Error('--rounds must be at least 1');
}

const round1 = (value) => Math.round(value * 10) / 10;
const mb = (bytes) => round1(bytes / 1024 / 1024);

const pageMemoryOf = async (page) => {
    const metrics = await page.metrics();
    return {
        jsHeapUsed: mb(metrics.JSHeapUsedSize ?? 0),
        jsHeapTotal: mb(metrics.JSHeapTotalSize ?? 0),
        domNodes: metrics.Nodes ?? 0,
        listeners: metrics.JSEventListeners ?? 0,
        documents: metrics.Documents ?? 0,
        layoutObjects: metrics.LayoutObjects ?? 0,
    };
};

const processesOf = (tree) => {
    const summary = memoryOfTree(tree);
    const gpu = tree.find(entry => entry.kind === 'gpu-process') ?? null;
    return {
        gpuPrivateMb: gpu?.privateMb ?? null,
        gpuWorkingSetMb: gpu?.workingSetMb ?? null,
        gpuVideoMemoryMb: gpu?.videoMemoryMb ?? null,
        summary,
        entries: tree.map(entry => ({
            pid: entry.pid,
            parent: entry.parent,
            name: entry.name,
            kind: entry.kind,
            privateMb: entry.privateMb,
            workingSetMb: entry.workingSetMb,
            videoMemoryMb: entry.videoMemoryMb,
            sharedVideoMemoryMb: entry.sharedVideoMemoryMb,
        })),
    };
};

const summarizeLayers = (layers) => {
    if (!layers) {
        return { known: false };
    }
    let area = 0;
    let drawsContent = 0;
    let invisible = 0;
    const entries = layers.map((layer) => {
        const width = Number(layer.width ?? 0);
        const height = Number(layer.height ?? 0);
        const layerArea = width * height;
        area += layerArea;
        if (layer.drawsContent) drawsContent += 1;
        if (layer.invisible) invisible += 1;
        return {
            layerId: layer.layerId ?? null,
            backendNodeId: layer.backendNodeId ?? null,
            width,
            height,
            area: Math.round(layerArea),
            drawsContent: Boolean(layer.drawsContent),
            invisible: Boolean(layer.invisible),
        };
    });
    entries.sort((left, right) => right.area - left.area);
    return { known: true, count: layers.length, drawsContent, invisible, totalArea: Math.round(area), top: entries.slice(0, 12) };
};

const run = async () => {
    await holdMeasuringLock(`dev/perf/app/probe-memory-attribution.mjs ${process.argv.slice(2).join(' ')}`);
    const identity = gitState();
    log(`measuring commit ${identity.commit ?? '(unknown)'}${identity.dirty ? ', with changes that are not committed' : ''}`);
    buildApp({ skip: Boolean(args.noBuild) });
    const library = writeLibrary();

    const awake = keepAwake();
    const open = new Set([awake]);
    if (await awake.ready) {
        await sleep(2000);
    }

    const session = await openSession({
        profile: resolveProfile(profileName),
        template,
        name: `probe-memory-attribution-${profileName}`,
        viewport: { deviceScale },
    });
    open.add(session);
    const { page, running } = session;
    const snapshots = [];
    const failures = [];
    const startedAt = Date.now();
    let layerState = null;
    let layerEvents = 0;
    running.cdp.listeners.add((method, params) => {
        if (method === 'LayerTree.layerTreeDidChange') {
            layerEvents += 1;
            if (params.layers) {
                layerState = params.layers;
            }
        }
    });

    const sample = async (point, extra = {}) => {
        const entry = {
            point,
            atMs: Math.round((Date.now() - startedAt) / 1000),
            hash: await ask(page, 'hash'),
            page: await pageMemoryOf(page),
            processes: processesOf(processTree(running)),
            dom: await ask(page, 'counts'),
            layers: summarizeLayers(layerState),
            layerEvents,
            ...extra,
        };
        snapshots.push(entry);
        log(`${point}: GPU private ${entry.processes.gpuPrivateMb ?? '?'} MB, total private ${entry.processes.summary.total.private} MB, renderer ${entry.processes.summary.renderer.private} MB, layers ${entry.layers.known ? entry.layers.count : '?'}, DOM nodes ${entry.page.domNodes}, heap ${entry.page.jsHeapUsed} MB${entry.hash ? ` (${entry.hash})` : ''}`);
        return entry;
    };

    try {
        try {
            await page.send('LayerTree.enable');
        } catch (error) {
            failures.push(`LayerTree.enable: ${error.message}`);
        }
        await sleep(idleSeconds * 1000);
        await sample('idle at Home before any navigation', { phase: 'idle' });

        // The state a round starts from: a song playing, Home in front. Snapshots separate the two
        // navigations on the way there (the album page and the player page) from the page switches.
        await openAlbumPage(page, library);
        await sleep(settleMs);
        await sample('after the album page opens (setup)', { phase: 'setup' });
        await clickOn(page, AT.seamPlay);
        await waitForSound(page);
        await sleep(3000);
        await sleep(settleMs);
        await sample('after Play starts the song (setup)', { phase: 'setup' });
        await toHome(page);
        await sleep(800);
        await sleep(settleMs);
        await sample('after Home on the seam (setup)', { phase: 'setup' });

        for (let round = 0; round < rounds; round += 1) {
            for (const entry of SWITCHES) {
                const name = `round ${round + 1} ${entry.id}`;
                await sample(`before ${name}`, { phase: 'switch-before', switchId: entry.id, round: round + 1 });
                try {
                    await measureSwitch(session, library, entry);
                    await sleep(settleMs);
                    await sample(`after ${name}`, { phase: 'switch-after', switchId: entry.id, round: round + 1 });
                } catch (error) {
                    failures.push(`${name}: ${error.message}`.slice(0, 400));
                    await recoverToHome(session);
                    await sleep(settleMs);
                    await sample(`after ${name} (failed)`, { phase: 'switch-failed', switchId: entry.id, round: round + 1 });
                }
            }
        }
    } finally {
        await Promise.allSettled([...open].map(thing => thing.close()));
    }

    // Per-switch deltas: the snapshot right after each switch against the one right before it.
    const deltas = [];
    for (let index = 1; index < snapshots.length; index += 1) {
        const before = snapshots[index - 1];
        const after = snapshots[index];
        if (after.phase !== 'switch-after' || before.phase !== 'switch-before') {
            continue;
        }
        if (before.switchId !== after.switchId || before.round !== after.round) {
            continue;
        }
        const delta = (left, right) => (typeof left === 'number' && typeof right === 'number' ? round1(right - left) : null);
        deltas.push({
            round: after.round,
            switchId: after.switchId,
            gpuPrivateMb: delta(before.processes.gpuPrivateMb, after.processes.gpuPrivateMb),
            totalPrivateMb: delta(before.processes.summary.total.private, after.processes.summary.total.private),
            rendererPrivateMb: delta(before.processes.summary.renderer.private, after.processes.summary.renderer.private),
            videoMemoryMb: delta(before.processes.summary.videoMemory, after.processes.summary.videoMemory),
            layers: delta(before.layers.count, after.layers.count),
            layersArea: delta(before.layers.totalArea, after.layers.totalArea),
            domNodes: delta(before.page.domNodes, after.page.domNodes),
            jsHeapUsed: delta(before.page.jsHeapUsed, after.page.jsHeapUsed),
        });
    }

    const endedAt = Date.now();
    const record = {
        area: 'probe-memory-attribution',
        profile: profileName,
        ...identity,
        deviceScale,
        rounds,
        idleSeconds,
        settleMs,
        startedAt: new Date(startedAt).toISOString(),
        endedAt: new Date(endedAt).toISOString(),
        tookSeconds: Math.round((endedAt - startedAt) / 1000),
        failures,
        snapshots,
        deltas,
    };
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, '_run.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(out, 'report.md'), renderReport(record), 'utf8');
    log(`results in ${out}`);
    if (failures.length) {
        log(`FAILURES: ${failures.length} (see report)`.slice(0, 400));
        process.exitCode = 1;
    }
};

const renderReport = (record) => {
    const lines = [
        '# Memory attribution probe',
        '',
        `- profile: ${record.profile}; deviceScale: ${record.deviceScale}; commit: ${record.commit ?? '(unknown)'}${record.dirty ? ' (dirty)' : ''}`,
        `- rounds: ${record.rounds}; idle before navigation: ${record.idleSeconds} s; settle after each switch: ${record.settleMs} ms`,
        '- memory is Windows private bytes per process (whole tree); video memory is Windows dedicated GPU counter',
        '',
        '## Snapshots',
        '',
        '| point | hash | GPU private MB | total private MB | renderer MB | video MB | layers | layers area | DOM nodes | heap MB | listeners |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ];
    for (const entry of record.snapshots) {
        lines.push(`| ${entry.point} | ${entry.hash || 'home'} | ${entry.processes.gpuPrivateMb ?? '—'} | ${entry.processes.summary.total.private} | ${entry.processes.summary.renderer.private} | ${entry.processes.summary.videoMemory ?? '—'} | ${entry.layers.known ? entry.layers.count : '—'} | ${entry.layers.known ? entry.layers.totalArea : '—'} | ${entry.page.domNodes} | ${entry.page.jsHeapUsed} | ${entry.page.listeners} |`);
    }
    lines.push('', '## Deltas per switch (after minus before)', '', '| round | switch | GPU MB | total MB | renderer MB | video MB | layers | layer area | DOM nodes | heap MB |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const entry of record.deltas) {
        lines.push(`| ${entry.round} | ${entry.switchId} | ${entry.gpuPrivateMb ?? '—'} | ${entry.totalPrivateMb ?? '—'} | ${entry.rendererPrivateMb ?? '—'} | ${entry.videoMemoryMb ?? '—'} | ${entry.layers ?? '—'} | ${entry.layersArea ?? '—'} | ${entry.domNodes ?? '—'} | ${entry.jsHeapUsed ?? '—'} |`);
    }
    const last = record.snapshots.at(-1);
    if (last?.layers?.known && last.layers.top?.length) {
        lines.push('', '## Largest layers at the end', '', '| layerId | backendNodeId | width | height | area | draws content | invisible |', '| --- | --- | --- | --- | --- | --- | --- |');
        for (const layer of last.layers.top) {
            lines.push(`| ${layer.layerId} | ${layer.backendNodeId ?? '—'} | ${layer.width} | ${layer.height} | ${layer.area} | ${layer.drawsContent} | ${layer.invisible} |`);
        }
    }
    if (record.failures.length) {
        lines.push('', '## Failures', '', ...record.failures.map(failure => `- ${failure}`));
    }
    lines.push('', 'Exit codes: 0 finished; 1 probe failed (see Failures); 2 another measurement holds the lock; 130 stopped by signal.', '');
    return lines.join('\n');
};

run().then(() => process.exit(process.exitCode ?? 0), async (error) => {
    console.error('[probe]', error.stack ?? error.message ?? error);
    process.exit(1);
});
