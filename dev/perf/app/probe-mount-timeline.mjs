// The first two seconds of the wall, sampled every frame: when the tiles mount, what
// data-bravais-shift says they arrived as, and how a tile's opacity travels.
//
//   node dev/perf/app/probe-mount-timeline.mjs [--dpr 1.5] [--seconds 3]

import path from 'node:path';
import { resolveProfile, sleep } from '../rig.mjs';
import { PROFILES_DIR } from './launch.mjs';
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
const deviceScale = Number(typeof args.dpr === 'string' ? args.dpr : 1.5);
const seconds = Number(typeof args.seconds === 'string' ? args.seconds : 3);

const SAMPLER = `(() => {
    const samples = [];
    const started = performance.now();
    const tick = () => {
        const stage = document.querySelector('[data-library-stage="bravais"]');
        const slots = document.querySelectorAll('[data-bravais-slot]');
        const firstFace = document.querySelector('[data-bravais-slot] .bravais-tile-face');
        samples.push({
            t: Math.round(performance.now() - started),
            stage: stage ? 1 : 0,
            shift: stage ? stage.getAttribute('data-bravais-shift') : null,
            settling: stage ? stage.getAttribute('data-bravais-settling') : null,
            slots: slots.length,
            opacity: firstFace ? Number(getComputedStyle(firstFace).opacity).toFixed(3) : null,
            transform: firstFace ? getComputedStyle(firstFace).transform.slice(0, 60) : null,
        });
        if (performance.now() - started < 6000) requestAnimationFrame(tick);
    };
    window.__mountTimeline = samples;
    requestAnimationFrame(tick);
})();`;

const session = await openSession({
    profile: resolveProfile('laptop'),
    template: path.join(PROFILES_DIR, 'template-large'),
    name: 'probe-mount-timeline',
    viewport: { deviceScale },
});
try {
    await session.page.send('Page.enable');
    await session.page.send('Page.addScriptToEvaluateOnNewDocument', { source: SAMPLER });
    await session.page.send('Page.reload', { ignoreCache: false });
    await sleep(seconds * 1000);
    const raw = await session.page.evaluate('JSON.stringify(window.__mountTimeline || [])');
    const samples = JSON.parse(raw);
    console.log(`${samples.length} frames`);
    let previous = null;
    for (const sample of samples) {
        const state = `${sample.stage ? 'stage' : '-'} shift=${sample.shift} settling=${sample.settling} slots=${sample.slots} opacity=${sample.opacity} transform=${sample.transform}`;
        if (state !== previous) {
            console.log(`${String(sample.t).padStart(5)} ms  ${state}`);
            previous = state;
        }
    }
} finally {
    await session.close();
}
