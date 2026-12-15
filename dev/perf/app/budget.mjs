// dev/perf/app/budget.mjs
// Judges a results folder from run.mjs against the laptop budgets of docs/plans/perf-budget.md §4.
// It only judges: the numbers stay in the plan, and nothing here edits them.
//
//   node dev/perf/app/run.mjs --check [folder] [--profile laptop]
//
// A check is PASS, FAIL, or MISSING (the area was not measured, or the field is not in the JSON).
// Missing areas are not failures: --only pages leaves startup, songs and memory MISSING on purpose.
//
// The harness measures these budgets:
//   - idle memory: point1 process tree private (≤ 600 MB)
//   - idle growth after 20 page rounds: point4 - point1, tree private and GPU process private (≤ 5% each)
//   - playing memory: point2 process tree private (≤ 800 MB)
//   - cold start to home usable (≤ 2500 ms)
//   - song change to first sound on the player page (≤ 150 ms)
//   - page switch first frame (≤ 100 ms) and frame p95 (≤ 20 ms), for each switch
// The plan also has budgets the harness cannot measure (separation memory, main CPU, import, data dir);
// they are listed as NOT MEASURED by the report so the gap is visible, never silently passed.

import fs from 'node:fs';
import path from 'node:path';

const readJson = (file) => {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
};

const medianOf = (entry) => (typeof entry?.median === 'number' && Number.isFinite(entry.median) ? entry.median : null);
const round = (value, digits = 1) => (value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits);

const check = (id, label, actual, limit, unit, note = '') => ({
    id,
    label,
    actual,
    limit,
    unit,
    status: actual === null ? 'MISSING' : actual <= limit ? 'PASS' : 'FAIL',
    note,
});

/**
 * Pure judging of one profile's parsed result files. `results` is
 * `{ startup, songs, pages, memory }`, each the parsed JSON file or null.
 */
export const evaluateBudget = (results) => {
    const startup = results?.startup ?? null;
    const songs = results?.songs ?? null;
    const pages = results?.pages ?? null;
    const memory = results?.memory ?? null;
    const checks = [];

    const memo = memory?.summary ?? null;
    const point = (index, key) => medianOf(memo?.[`point${index}.processes.${key}`]);
    const idle = point(1, 'total.private');
    checks.push(check('memory.idle', '空闲内存（进程树私有）', round(idle, 0), 600, 'MB'));
    checks.push(check('memory.play', '播放内存（进程树私有）', round(point(2, 'total.private'), 0), 800, 'MB'));

    const growth = (index) => {
        const before = point(1, index);
        const after = point(4, index);
        if (before === null || after === null || before <= 0) {
            return null;
        }
        return round(((after - before) / before) * 100, 1);
    };
    checks.push(check('memory.idleGrowth', '20 轮换页后总内存增长', growth('total.private'), 5, '%', 'point4 相对 point1'));
    checks.push(check('memory.idleGrowthGpu', '20 轮换页后 GPU 进程私有内存增长', growth('gpuProcess.private'), 5, '%', 'point4 相对 point1'));

    const cold = medianOf(startup?.kinds?.cold?.summary?.['milestones.homeUsable']);
    checks.push(check('startup.cold', '冷启动到首页可用', round(cold, 0), 2500, 'ms'));

    const firstSound = medianOf(songs?.summary?.nextOnPlayer?.soundMs);
    checks.push(check('songs.firstSound', '播放页换歌到第一声', round(firstSound, 0), 150, 'ms'));

    const switches = Array.isArray(pages?.switches) ? pages.switches : [];
    const frame = (name) => {
        const values = switches.map(entry => medianOf(entry.summary?.[name])).filter(value => value !== null);
        return values.length ? { worst: Math.max(...values), complete: values.length === switches.length && switches.length > 0 } : null;
    };
    const firstFrame = frame('firstFrameMs');
    const p95 = frame('frames.p95Ms');
    checks.push(check('pages.firstFrame', '换页首帧（各换页中最差）', firstFrame ? round(firstFrame.worst, 0) : null, 100, 'ms', firstFrame && !firstFrame.complete ? '有换页没测到' : ''));
    checks.push(check('pages.frameP95', '换页帧时 p95（各换页中最差）', p95 ? round(p95.worst, 1) : null, 20, 'ms', p95 && !p95.complete ? '有换页没测到' : ''));

    const failed = checks.some(entry => entry.status === 'FAIL');
    const missing = checks.filter(entry => entry.status === 'MISSING').map(entry => entry.id);
    return { checks, failed, missing, passed: checks.filter(entry => entry.status === 'PASS').length };
};

/** Budgets in docs/plans/perf-budget.md §4 that the app harness cannot measure yet. */
export const NOT_MEASURED = [
    { id: 'separation.memory', label: '人声/伴奏分离时的内存（≤ 1.2 GB）' },
    { id: 'main.cpu', label: '主线程与分隔任务 CPU（≤ 20%，播放时保持空闲）' },
    { id: 'import.write', label: '导入写盘（≤ 曲库文件总量 8%）' },
    { id: 'data.dir', label: '数据目录（≤ 7 GB）' },
];

/** Which profile folders exist in a results folder (anything with a _run.json inside). */
export const profilesOf = (folder) => {
    if (!fs.existsSync(folder)) {
        return [];
    }
    return fs.readdirSync(folder, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'startup.json'))
            || entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'songs.json'))
            || entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'pages.json'))
            || entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'memory.json')))
        .map(entry => entry.name)
        .sort();
};

/** Reads a results folder and judges one profile (default laptop). */
export const checkBudget = (folder, { profile = 'laptop' } = {}) => {
    const dir = path.join(folder, profile);
    const results = {
        startup: readJson(path.join(dir, 'startup.json')),
        songs: readJson(path.join(dir, 'songs.json')),
        pages: readJson(path.join(dir, 'pages.json')),
        memory: readJson(path.join(dir, 'memory.json')),
    };
    return { folder, profile, ...evaluateBudget(results) };
};

/** One line per check, PASS / FAIL / MISSING, for the terminal. */
export const formatBudget = (result) => {
    const lines = [`budget check: ${result.folder} [${result.profile}]`];
    for (const entry of result.checks) {
        const actual = entry.actual === null ? '—' : `${entry.actual} ${entry.unit}`;
        lines.push(`  ${entry.status.padEnd(7)} ${entry.label}: ${actual} (limit ${entry.limit} ${entry.unit})${entry.note ? ` — ${entry.note}` : ''}`);
    }
    lines.push(`  PASS ${result.passed}/${result.checks.length}${result.failed ? ', FAIL' : ''}${result.missing.length ? `, MISSING: ${result.missing.join(', ')}` : ''}`);
    for (const entry of NOT_MEASURED) {
        lines.push(`  NOT MEASURED ${entry.label}`);
    }
    return lines.join('\n');
};
