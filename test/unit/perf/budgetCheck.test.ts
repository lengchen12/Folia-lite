// test/unit/perf/budgetCheck.test.ts
// 基线结果的预算判定（dev/perf/app/budget.mjs）与命令行解析（args.mjs）。这些是纯函数：判定错了，
// 报告会把「超预算」印成 PASS，所以每条预算的边界都在这里钉死；真正的整机测量在别处。
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkBudget, evaluateBudget, formatBudget, NOT_MEASURED, profilesOf } from '../../../dev/perf/app/budget.mjs';
import { parseArgs, parseSettings } from '../../../dev/perf/app/args.mjs';

const median = (value: number) => ({ median: value, min: value, max: value, runs: [value] });

/** 一组全部在预算内的结果；每个用例只改它关心的那一项。 */
const passing = () => ({
    startup: { kinds: { cold: { summary: { 'milestones.homeUsable': median(1500) } } } },
    songs: { summary: { nextOnPlayer: { soundMs: median(100) } } },
    pages: {
        switches: [
            { id: 'library', summary: { firstFrameMs: median(30), 'frames.p95Ms': median(10) } },
            { id: 'player', summary: { firstFrameMs: median(40), 'frames.p95Ms': median(12) } },
        ],
    },
    memory: {
        summary: {
            'point1.processes.total.private': median(500),
            'point2.processes.total.private': median(700),
            'point1.processes.gpuProcess.private': median(200),
            'point4.processes.total.private': median(505),
            'point4.processes.gpuProcess.private': median(204),
        },
    },
});
const statusOf = (result: ReturnType<typeof evaluateBudget>, id: string) => result.checks.find(entry => entry.id === id)?.status;

const tempDirs: string[] = [];
const tempFolder = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-budget-'));
    tempDirs.push(dir);
    return dir;
};
afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

describe('evaluateBudget', () => {
    it('passes a result that is inside every laptop budget', () => {
        const result = evaluateBudget(passing());
        expect(result.checks.map(entry => [entry.id, entry.status])).toEqual([
            ['memory.idle', 'PASS'],
            ['memory.play', 'PASS'],
            ['memory.idleGrowth', 'PASS'],
            ['memory.idleGrowthGpu', 'PASS'],
            ['startup.cold', 'PASS'],
            ['songs.firstSound', 'PASS'],
            ['pages.firstFrame', 'PASS'],
            ['pages.frameP95', 'PASS'],
        ]);
        expect(result.failed).toBe(false);
        expect(result.missing).toEqual([]);
        expect(result.passed).toBe(8);
    });

    it('fails idle and playing memory just over 600 / 800 MB, and passes them exactly on the limit', () => {
        const onLimit = passing();
        onLimit.memory.summary['point1.processes.total.private'] = median(600);
        onLimit.memory.summary['point2.processes.total.private'] = median(800);
        expect(statusOf(evaluateBudget(onLimit), 'memory.idle')).toBe('PASS');
        expect(statusOf(evaluateBudget(onLimit), 'memory.play')).toBe('PASS');

        const over = passing();
        over.memory.summary['point1.processes.total.private'] = median(601);
        over.memory.summary['point2.processes.total.private'] = median(801);
        const result = evaluateBudget(over);
        expect(statusOf(result, 'memory.idle')).toBe('FAIL');
        expect(statusOf(result, 'memory.play')).toBe('FAIL');
        expect(result.failed).toBe(true);
    });

    it('measures growth from point1 to point4 as a percentage, separately for total and GPU private', () => {
        const result = passing();
        result.memory.summary['point1.processes.total.private'] = median(500);
        result.memory.summary['point4.processes.total.private'] = median(540);
        result.memory.summary['point1.processes.gpuProcess.private'] = median(200);
        result.memory.summary['point4.processes.gpuProcess.private'] = median(215);

        const judged = evaluateBudget(result);
        expect(judged.checks.find(entry => entry.id === 'memory.idleGrowth')).toMatchObject({ actual: 8, limit: 5, status: 'FAIL' });
        expect(judged.checks.find(entry => entry.id === 'memory.idleGrowthGpu')).toMatchObject({ actual: 7.5, limit: 5, status: 'FAIL' });

        // 5% 正好在预算内；而且「降了」是负增长，也算通过。
        result.memory.summary['point4.processes.total.private'] = median(525);
        result.memory.summary['point4.processes.gpuProcess.private'] = median(190);
        const ok = evaluateBudget(result);
        expect(statusOf(ok, 'memory.idleGrowth')).toBe('PASS');
        expect(ok.checks.find(entry => entry.id === 'memory.idleGrowthGpu')).toMatchObject({ actual: -5, status: 'PASS' });
    });

    it('calls an unmeasured area or field MISSING rather than PASS, and a missing area is not a failure', () => {
        const empty = evaluateBudget({});
        expect(empty.failed).toBe(false);
        expect(empty.passed).toBe(0);
        expect(empty.missing).toEqual([
            'memory.idle', 'memory.play', 'memory.idleGrowth', 'memory.idleGrowthGpu',
            'startup.cold', 'songs.firstSound', 'pages.firstFrame', 'pages.frameP95',
        ]);

        // 只有播放页没测：其他照常判，缺的那项是 MISSING，不是 FAIL。
        const partial = passing();
        partial.songs = { summary: {} } as never;
        const judged = evaluateBudget(partial);
        expect(statusOf(judged, 'songs.firstSound')).toBe('MISSING');
        expect(statusOf(judged, 'memory.idle')).toBe('PASS');
        expect(judged.failed).toBe(false);
    });

    it('judges page switches by the worst switch, and marks an incomplete set in the note', () => {
        const worst = passing();
        worst.pages.switches = [
            { id: 'library', summary: { firstFrameMs: median(30), 'frames.p95Ms': median(10) } },
            { id: 'player', summary: { firstFrameMs: median(140), 'frames.p95Ms': median(22) } },
            { id: 'history', summary: { firstFrameMs: median(50), 'frames.p95Ms': median(15) } },
        ];
        const judged = evaluateBudget(worst);
        expect(judged.checks.find(entry => entry.id === 'pages.firstFrame')).toMatchObject({ actual: 140, status: 'FAIL', note: '' });
        expect(judged.checks.find(entry => entry.id === 'pages.frameP95')).toMatchObject({ actual: 22, status: 'FAIL', note: '' });

        // 某个换页没测到：实际值取测到的最大值（不能因为漏测就把最差值拉低），并在 note 里说明。
        worst.pages.switches[1] = { id: 'player', summary: {} } as never;
        const incomplete = evaluateBudget(worst);
        expect(incomplete.checks.find(entry => entry.id === 'pages.firstFrame')).toMatchObject({ actual: 50, status: 'PASS', note: '有换页没测到' });
        // 列表里一个换页都没有时，是 MISSING。
        const none = passing();
        none.pages.switches = [];
        expect(statusOf(evaluateBudget(none), 'pages.firstFrame')).toBe('MISSING');
    });

    it('rounds startup, sound and frame numbers the way the report prints them', () => {
        const result = passing();
        result.startup.kinds.cold.summary['milestones.homeUsable'] = median(1500.6);
        result.songs.summary.nextOnPlayer.soundMs = median(100.04);
        result.pages.switches[0].summary.firstFrameMs = median(30.6);
        const judged = evaluateBudget(result);
        expect(judged.checks.find(entry => entry.id === 'startup.cold')?.actual).toBe(1501);
        expect(judged.checks.find(entry => entry.id === 'songs.firstSound')?.actual).toBe(100);
        expect(judged.checks.find(entry => entry.id === 'pages.firstFrame')?.actual).toBe(40);
    });
});

describe('reading a results folder', () => {
    it('reads one profile out of disk, lists the profiles with result files, and prints NOT MEASURED lines', () => {
        const folder = tempFolder();
        fs.mkdirSync(path.join(folder, 'laptop'));
        const results = passing();
        fs.writeFileSync(path.join(folder, 'laptop', 'startup.json'), JSON.stringify(results.startup));
        fs.writeFileSync(path.join(folder, 'laptop', 'songs.json'), JSON.stringify(results.songs));
        fs.writeFileSync(path.join(folder, 'laptop', 'pages.json'), JSON.stringify(results.pages));
        fs.writeFileSync(path.join(folder, 'laptop', 'memory.json'), JSON.stringify(results.memory));
        fs.mkdirSync(path.join(folder, 'empty')); // 没有结果文件的不算一个 profile

        expect(profilesOf(folder)).toEqual(['laptop']);
        expect(profilesOf(path.join(folder, 'missing'))).toEqual([]);

        const judged = checkBudget(folder);
        expect(judged.folder).toBe(folder);
        expect(judged.profile).toBe('laptop');
        expect(judged.passed).toBe(8);
        expect(judged.failed).toBe(false);

        const text = formatBudget(judged);
        expect(text).toContain('budget check:');
        expect(text).toContain('[laptop]');
        expect(text).toContain('PASS');
        expect(text).toContain('PASS 8/8');
        for (const entry of NOT_MEASURED) {
            expect(text).toContain(`NOT MEASURED ${entry.label}`);
        }
    });

    it('reports a profile folder that does not exist as all MISSING', () => {
        const folder = tempFolder();
        const judged = checkBudget(folder, { profile: 'host' });
        expect(judged.profile).toBe('host');
        expect(judged.passed).toBe(0);
        expect(judged.missing).toHaveLength(8);
    });
});

describe('command line', () => {
    it('parses booleans, values and camelCase names', () => {
        expect(parseArgs([])).toEqual({});
        expect(parseArgs(['--baseline', '--dpr', '1.5', '--label', 'app-baseline-3', '--only', 'songs,pages'])).toEqual({
            baseline: true,
            dpr: '1.5',
            label: 'app-baseline-3',
            only: 'songs,pages',
        });
        expect(parseArgs(['--no-build', '--allow-disturbed', '--plan'])).toEqual({ noBuild: true, allowDisturbed: true, plan: true });
    });

    it('collects repeatable --set-setting pairs and rejects one without a value', () => {
        expect(parseArgs(['--set-setting', 'canvasDprCap=1.25', '--set-setting', 'lowEnd=1'])).toMatchObject({ setSetting: ['canvasDprCap=1.25', 'lowEnd=1'] });
        expect(() => parseArgs(['--set-setting'])).toThrow(/key=value/);
        expect(() => parseArgs(['--set-setting', '--baseline'])).toThrow(/key=value/);
    });

    it('accepts --check with or without a folder', () => {
        expect(parseArgs(['--check']).check).toBe(true);
        expect(parseArgs(['--check', 'dev/perf/results/data/app-baseline-3']).check).toBe('dev/perf/results/data/app-baseline-3');
        expect(parseArgs(['--check', '--baseline'])).toEqual({ check: true, baseline: true });
    });

    it('rejects a bare positional argument', () => {
        expect(() => parseArgs(['app-baseline-3'])).toThrow(/unexpected argument/);
    });
});

describe('parseSettings', () => {
    it('splits key=value pairs on the first equals, keeping any later equals in the value', () => {
        expect(parseSettings(undefined)).toEqual({});
        expect(parseSettings(['canvasDprCap=1.25', 'theme=x=y'])).toEqual({ canvasDprCap: '1.25', theme: 'x=y' });
    });

    it('rejects a pair without a usable key', () => {
        expect(() => parseSettings(['nope'])).toThrow(/key=value/);
        expect(() => parseSettings(['=1'])).toThrow(/key=value/);
    });
});
