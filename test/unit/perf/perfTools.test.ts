// test/unit/perf/perfTools.test.ts
// 性能工装的纯模块：报告统计（rig.mjs）、场景清单与内置可视化模式一致（scenarios.mjs）、
// 以及 dev/perf/app/run.mjs 的参数校验（走 --plan，不启动 Electron）。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    flattenNumbers,
    mean,
    median,
    percentile,
    summarize,
} from '../../../dev/perf/rig.mjs';
import {
    BENCHMARK_SCENARIO,
    NOISE_SCENARIOS,
    SCENARIOS,
    TRUTH_SCENARIO,
    findScenarios,
} from '../../../dev/perf/scenarios.mjs';
import { BUILTIN_VISUALIZER_MODES } from '@/types/visualizerModes';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RUN = path.join(ROOT, 'dev', 'perf', 'app', 'run.mjs');

describe('perf report statistics', () => {
    it('gives the mean, median and percentile of a series without changing it', () => {
        const values = [3, 1, 4, 2];
        expect(mean(values)).toBe(2.5);
        expect(mean([])).toBe(0);
        expect(median(values)).toBe(2.5);
        expect(median([5, 1, 3])).toBe(3);
        expect(median([])).toBe(0);
        expect(values).toEqual([3, 1, 4, 2]);

        expect(percentile(values, 0)).toBe(1);
        expect(percentile(values, 0.5)).toBe(3);
        expect(percentile(values, 1)).toBe(4);
        expect(percentile(values, 2)).toBe(4);
        expect(percentile([], 0.9)).toBe(0);
    });

    it('flattens nested numbers under dotted names and leaves arrays and non-finite values out', () => {
        expect(flattenNumbers({ a: 1, b: { c: 2, d: [3, 4] }, e: 'x', f: Number.NaN, g: Number.POSITIVE_INFINITY }))
            .toEqual({ a: 1, 'b.c': 2 });
        expect(flattenNumbers(null)).toEqual({});
        expect(flattenNumbers({})).toEqual({});
    });

    it('summarizes only the fields the first record has, with median, min and max', () => {
        const summary = summarize([
            { a: 1, b: { c: 2 } },
            { a: 3, b: { c: 4 }, extra: 100 },
            { a: 5, b: { c: 0 } },
        ]);
        expect(summary).toEqual({
            a: { median: 3, min: 1, max: 5 },
            'b.c': { median: 2, min: 0, max: 4 },
        });
        expect(summarize([])).toEqual({});
    });
});

describe('perf scenarios', () => {
    it('has a style scenario for every builtin visualizer mode, and nothing else', () => {
        const styleScenarios = SCENARIOS.filter(scenario => scenario.id.startsWith('style-')).map(scenario => scenario.style);
        expect([...styleScenarios].sort()).toEqual([...BUILTIN_VISUALIZER_MODES].sort());
        for (const mode of BUILTIN_VISUALIZER_MODES) {
            const scenario = SCENARIOS.find(entry => entry.id === `style-${mode}`);
            expect(scenario, `style-${mode}`).toBeDefined();
            expect(scenario!.style).toBe(mode);
        }
    });

    it('has unique ids and every referenced scenario exists', () => {
        const ids = SCENARIOS.map(scenario => scenario.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of [...NOISE_SCENARIOS, TRUTH_SCENARIO, BENCHMARK_SCENARIO]) {
            expect(ids).toContain(id);
        }
        const songChanges = SCENARIOS.filter(scenario => scenario.id.startsWith('songchange-'));
        expect(songChanges.length).toBeGreaterThan(0);
        for (const scenario of songChanges) {
            expect(BUILTIN_VISUALIZER_MODES).toContain(scenario.style);
        }
    });

    it('selects scenarios by --only and set, and refuses unknown names', () => {
        expect(findScenarios({ only: 'style-tune,style-monet', set: undefined }).map(scenario => scenario.id))
            .toEqual(['style-tune', 'style-monet']);
        expect(findScenarios({ only: undefined, set: 'core' }).every(scenario => scenario.set === 'core')).toBe(true);
        expect(() => findScenarios({ only: 'style-nope', set: undefined })).toThrow(/no scenario named style-nope/);
        expect(findScenarios({ only: undefined, set: 'all' })).toHaveLength(SCENARIOS.length);
    });
});

describe('perf app command line', () => {
    const plan = (...args: string[]) => spawnSync(process.execPath, [RUN, '--plan', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });

    it('accepts --plan with a valid --only and --set-setting on a non-startup area without starting anything', () => {
        const child = plan('--only', 'songs', '--set-setting', 'canvas_dpr_cap=1.5');
        expect(child.status, child.stderr).toBe(0);
        expect(child.stdout).toContain('songs');
    });

    it('refuses an unknown area and --set-setting with the startup area before doing any work', () => {
        const unknown = plan('--only', 'nope');
        expect(unknown.status).not.toBe(0);
        expect(unknown.stderr).toContain('no area named nope');
        expect(unknown.stderr).toContain('startup, songs, pages, memory');

        const startup = plan('--set-setting', 'canvas_dpr_cap=1.5');
        expect(startup.status).not.toBe(0);
        expect(startup.stderr).toContain('cannot be used with the startup area');
    });
});
