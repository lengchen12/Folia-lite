// An independent judge for the word-start question: does the aligner's word start, or an equal split of
// the line by character count, land closer to a real vocal onset?
//
// The judge never looks at the LDDC reference (the reference can share the equal-split prior). Inputs:
//   data/artifacts/wordref/onsets/<key>.json        vocal-stem onsets from wordref-onsets.mjs
//   data/artifacts/wordref/word-timings/<key>.json  arm A lines (line start/end + word starts)
// Outputs:
//   data/artifacts/wordref/onset-judge.json / .md
//
// Only inner words are scored (words[1..]), because a line's first word is pinned to the line start by
// both candidates and carries no discriminating information.
//
// Usage: node dev/align/wordref-onset-judge.mjs [--onsets dir] [--timings dir] [--out dir] [--help]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REFERENCE_SONGS, parseArgs } from './wordref-common.mjs';

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/wordref-onset-judge.mjs [options]',
        '',
        '  --out <dir>      artifact directory (default data/artifacts/wordref)',
        '  --onsets <dir>   onset dumps (default <out>/onsets)',
        '  --timings <dir>  word-timings dumps (default <out>/word-timings)',
        '  --help           show this message',
        '',
        'Metric: for every inner word start, |start − nearest vocal onset|; equal-split starts come from',
        'line [start,end] split by character weight (whitespace stripped, floor 1). Lower is closer to singing.',
    ].join('\n'));
    process.exit(0);
}

const outDir = resolve(options.out ?? 'data/artifacts/wordref');
const onsetsDir = resolve(options.onsets ?? join(outDir, 'onsets'));
const timingsDir = resolve(options.timings ?? join(outDir, 'word-timings'));
if (!existsSync(onsetsDir) || !existsSync(timingsDir)) {
    console.error(`[judge] missing input dir: ${onsetsDir} or ${timingsDir}`);
    process.exit(1);
}

const round = (value, digits = 4) => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : null);
const secure = (value, digits = 1) => (typeof value === 'number' ? (value * 100).toFixed(digits) : '-');

const stats = values => {
    if (values.length === 0) return { n: 0 };
    const sorted = [...values].sort((a, b) => a - b);
    const at = q => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
    const abs = values.map(value => Math.abs(value));
    const mean = abs.reduce((sum, value) => sum + value, 0) / abs.length;
    return {
        n: values.length,
        maeSec: round(mean),
        medianSec: round(at(0.5)),
        p90Sec: round(at(0.9)),
        within50ms: round(abs.filter(value => value <= 0.05).length / abs.length),
        within100ms: round(abs.filter(value => value <= 0.1).length / abs.length),
        within200ms: round(abs.filter(value => value <= 0.2).length / abs.length),
    };
};

/** The start times an equal split of [lineStart, lineEnd] by character weight would give. */
const equalSplitStarts = line => {
    const words = line.words ?? [];
    if (words.length === 0) return [];
    const weights = words.map(word => Math.max(1, String(word.text ?? '').replace(/\s+/gu, '').length));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const span = Math.max(0, line.end - line.start);
    const starts = [];
    let walked = 0;
    for (const weight of weights) {
        starts.push(line.start + (walked / total) * span);
        walked += weight;
    }
    return starts;
};

/** Nearest onset by time: [time, strength], onsets sorted ascending. Binary search. */
const nearestOnset = (onsets, time) => {
    let low = 0;
    let high = onsets.length - 1;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (onsets[middle].time < time) low = middle + 1;
        else high = middle;
    }
    let best = onsets[low];
    let bestDistance = Math.abs(best.time - time);
    if (low > 0) {
        const previous = onsets[low - 1];
        const distance = Math.abs(previous.time - time);
        if (distance < bestDistance) {
            best = previous;
            bestDistance = distance;
        }
    }
    return { distance: bestDistance, strength: Math.max(0.001, best.strength) };
};

const bootstrapMeanCi = (values, seed = 20261203) => {
    const means = [];
    let state = seed;
    const rand = () => {
        state = (state * 1664525 + 1013904223) % 4294967296;
        return state / 4294967296;
    };
    for (let round = 0; round < 2000; round += 1) {
        let sum = 0;
        for (let index = 0; index < values.length; index += 1) sum += values[(rand() * values.length) | 0];
        means.push(sum / values.length);
    }
    means.sort((a, b) => a - b);
    return [round(means[50]), round(means[1949])];
};

const songs = [];
const pooled = { a: [], ratio: [], paired: [], sungA: [], sungR: [], sungPaired: [], weighted: { a: 0, aWeight: 0, ratio: 0, ratioWeight: 0 } };

for (const song of REFERENCE_SONGS) {
    const onsetsPath = join(onsetsDir, `${song.key}.json`);
    const timingPath = join(timingsDir, `${song.key}.json`);
    if (!existsSync(onsetsPath) || !existsSync(timingPath)) {
        songs.push({ key: song.key, title: song.title, skipped: 'missing onset or timing dump' });
        continue;
    }
    const onsetDoc = JSON.parse(readFileSync(onsetsPath, 'utf8'));
    const onsets = [...(onsetDoc.onsets ?? [])].sort((a, b) => a.time - b.time);
    const timing = JSON.parse(readFileSync(timingPath, 'utf8'));
    const armLines = timing.arms?.A;
    if (!Array.isArray(armLines) || armLines.length === 0 || onsets.length === 0) {
        songs.push({ key: song.key, title: song.title, skipped: 'no arm A lines or no onsets' });
        continue;
    }
    const lines = armLines.map(line => ({
        start: line.start ?? line.startTime,
        end: line.end ?? line.endTime,
        words: (line.words ?? []).map(word => ({ text: word.text, start: word.start ?? word.startTime })),
    }));

    const rows = [];
    for (const line of lines) {
        if (!(line.end > line.start) || line.words.length < 2) continue;
        const split = equalSplitStarts(line);
        for (let index = 1; index < line.words.length; index += 1) {
            const aStart = line.words[index].start;
            const ratioStart = split[index];
            if (!Number.isFinite(aStart) || !Number.isFinite(ratioStart)) continue;
            const a = nearestOnset(onsets, aStart);
            const ratio = nearestOnset(onsets, ratioStart);
            rows.push({ a: a.distance, ratio: ratio.distance, strength: a.strength });
        }
    }
    if (rows.length === 0) {
        songs.push({ key: song.key, title: song.title, skipped: 'no inner words' });
        continue;
    }

    const aDeltas = [];
    const ratioDeltas = [];
    const aSigned = [];
    const ratioSigned = [];
    const paired = [];
    let winA = 0;
    let winRatio = 0;
    let tie = 0;
    for (const row of rows) {
        aDeltas.push(row.a);
        ratioDeltas.push(row.ratio);
        aSigned.push(row.a);
        ratioSigned.push(row.ratio);
        paired.push(row.ratio - row.a); // positive = A is closer
        if (Math.abs(row.a - row.ratio) <= 0.001) tie += 1;
        else if (row.a < row.ratio) winA += 1;
        else winRatio += 1;
        // "Sung region" subset: at least one candidate sits within 200 ms of an onset. Outside it the
        // nearest-onset distance measures the absence of vocal, not the quality of a word start.
        if (Math.min(row.a, row.ratio) <= 0.2) {
            pooled.sungA.push(row.a);
            pooled.sungR.push(row.ratio);
            pooled.sungPaired.push(row.ratio - row.a);
        }
        pooled.weighted.a += row.strength * row.a;
        pooled.weighted.aWeight += row.strength;
        pooled.weighted.ratio += row.strength * row.ratio;
        pooled.weighted.ratioWeight += row.strength;
    }
    pooled.a.push(...aDeltas);
    pooled.ratio.push(...ratioDeltas);
    pooled.paired.push(...paired);

    const aStats = stats(aSigned);
    const ratioStats = stats(ratioSigned);
    const aWeightedMae = aDeltas.reduce((sum, value, index) => sum + rows[index].strength * value, 0) / rows.reduce((sum, row) => sum + row.strength, 0);
    const ratioWeightedMae = ratioDeltas.reduce((sum, value, index) => sum + rows[index].strength * value, 0) / rows.reduce((sum, row) => sum + row.strength, 0);
    songs.push({
        key: song.key,
        title: song.title,
        onsets: onsets.length,
        innerWords: rows.length,
        a: aStats,
        ratio: ratioStats,
        weighted: { aMaeSec: round(aWeightedMae), ratioMaeSec: round(ratioWeightedMae) },
        winA,
        winRatio,
        tie,
        winAShare: round(winA / rows.length),
        meanImprovementSec: round(paired.reduce((sum, value) => sum + value, 0) / paired.length),
    });
}

const aPooled = stats(pooled.a.map(value => value));
const ratioPooled = stats(pooled.ratio.map(value => value));
const pairedPooled = pooled.paired;
const meanImprovement = pairedPooled.reduce((sum, value) => sum + value, 0) / pairedPooled.length;
const ci = bootstrapMeanCi(pairedPooled);
const winA = pairedPooled.filter(value => value > 0.001).length;
const winRatio = pairedPooled.filter(value => value < -0.001).length;
const tie = pairedPooled.length - winA - winRatio;
// Bootstrap the win share of A (fraction of resampled words where A is strictly closer).
const winShares = [];
let state = 7;
const rand = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
};
for (let round = 0; round < 2000; round += 1) {
    let wins = 0;
    for (let index = 0; index < pairedPooled.length; index += 1) {
        if (pairedPooled[(rand() * pairedPooled.length) | 0] > 0.001) wins += 1;
    }
    winShares.push(wins / pairedPooled.length);
}
winShares.sort((a, b) => a - b);

// The same comparison restricted to words that actually sit in a vocal region (at least one candidate
// within 200 ms of an onset). This is the stricter read: the rest of the MAE is "there was no onset".
const sungAStats = stats(pooled.sungA);
const sungRStats = stats(pooled.sungR);
const sungPaired = pooled.sungPaired;
const sungMean = sungPaired.reduce((sum, value) => sum + value, 0) / sungPaired.length;
const sungCi = bootstrapMeanCi(sungPaired, 20261204);
const sungWinA = sungPaired.filter(value => value > 0.001).length;
const sungWinRatio = sungPaired.filter(value => value < -0.001).length;
const sungTie = sungPaired.length - sungWinA - sungWinRatio;
const sungRegion = {
    definition: 'both candidates considered only when min(d_aligner, d_ratio) ≤ 200 ms (a plausible vocal region)',
    innerWords: sungPaired.length,
    shareOfInner: round(sungPaired.length / pairedPooled.length),
    aligner: sungAStats,
    ratio: sungRStats,
    paired: {
        alignerCloser: sungWinA,
        ratioCloser: sungWinRatio,
        tie: sungTie,
        alignerCloserShare: round(sungWinA / sungPaired.length),
        ratioCloserShare: round(sungWinRatio / sungPaired.length),
        meanImprovementSec: round(sungMean),
        meanImprovementCi95Sec: sungCi,
    },
};
const verdict = meanImprovement > 0.005
    ? 'independent judge favours the aligner (A)'
    : meanImprovement < -0.005
        ? 'independent judge favours the equal-split (ratio) baseline'
        : 'independent judge cannot tell them apart (|Δ| < 5 ms)';

const payload = {
    generatedAt: new Date().toISOString(),
    judge: 'vocal-stem onset distance (reference-independent)',
    note: 'Onsets come from the isolated vocal stem (demucs), detector src/utils/lyrics/wordOnsets.ts. The candidate starts come from word-timings arms.A (aligner) and a character-weighted equal split of each line [start,end]. Only inner words (words[1..]) are scored.',
    metric: {
        distance: '|word start − nearest onset time|, seconds',
        stats: 'MAE / median / p90 / share ≤50/100/200 ms over all inner words',
        weighted: 'same distances weighted by the nearest onset strength (Σ strength·d / Σ strength)',
        paired: 'per word: improvement = d_ratio − d_aligner (positive = aligner closer); tie if |d_a − d_ratio| ≤ 1 ms',
        ci: '95% percentile bootstrap over words (2000 resamples, fixed seed)',
    },
    methods: {
        onsets: 'wordref-onsets.mjs -> data/artifacts/wordref/onsets/<key>.json (44.1 kHz vocal stem, 20 ms frames / 5 ms hop, 1024-point FFT)',
        aligner: 'word-timings/<key>.json arms.A lines/words',
        ratio: 'line start + (character weight before word / total weight) × (line end − line start); whitespace stripped, min weight 1 per word',
    },
    pooled: {
        innerWords: aPooled.n,
        aligner: aPooled,
        ratio: ratioPooled,
        weighted: {
            alignerMaeSec: round(pooled.weighted.a / pooled.weighted.aWeight),
            ratioMaeSec: round(pooled.weighted.ratio / pooled.weighted.ratioWeight),
        },
        paired: {
            alignerCloser: winA,
            ratioCloser: winRatio,
            tie,
            alignerCloserShare: round(winA / pairedPooled.length),
            ratioCloserShare: round(winRatio / pairedPooled.length),
            meanImprovementSec: round(meanImprovement),
            meanImprovementCi95Sec: ci,
            alignerCloserShareCi95: [round(winShares[50]), round(winShares[1949])],
            improvementPerSongMedianSec: round([...songs.filter(song => song.meanImprovementSec != null).map(song => song.meanImprovementSec)].sort((a, b) => a - b)[
                Math.floor(songs.filter(song => song.meanImprovementSec != null).length / 2)
            ] ?? null),
        },
        sungRegion,
    },
    verdict,
    verdictDetail: `mean paired improvement (ratio − aligner) = ${round(meanImprovement)} s (95% CI ${ci[0]}–${ci[1]} s); aligner closer ${winA}/${pairedPooled.length}, ratio closer ${winRatio}/${pairedPooled.length}, tie ${tie}. Restricted to words with a plausible onset nearby (${sungPaired.length} words): ${(sungMean * 1000).toFixed(1)} ms mean (95% CI ${(sungCi[0] * 1000).toFixed(1)}–${(sungCi[1] * 1000).toFixed(1)} ms), aligner closer ${sungWinA} vs ${sungWinRatio}.`,
    limitations: [
        'An onset is a vocal event, not a word boundary: sustained vowels, legato and melisma put several words inside one onset run, and a consonant onset may precede the lyric token the reference points at.',
        'The stem is demucs output; backing-vocal bleed and separation artifacts can add or hide onsets, and instrumentation-only moments can survive as weak onsets (the strength gate is not perfect).',
        'The absolute distance favours whichever candidate happens to sit on a denser onset cluster; the paired and strength-weighted views are there to balance that.',
        'MAE is dominated by words in sections with no nearby onset at all (e.g. header/metadata lines before the first vocal entry); median, P90 and the paired counts are the robust reads. The mean improvement CI is over words, not songs.',
        'This judge says "closer to a voice onset", not "correct word start": a ragged start that hits any nearby onset scores well.',
    ],
    songs,
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'onset-judge.json'), `${JSON.stringify(payload, null, 1)}\n`, 'utf8');

const tableRows = [
    `| 指标 | 对齐器 A | 等比例切分 | 差（比例 − A） |`,
    `| --- | --- | --- | --- |`,
    `| 行内词数 | ${aPooled.n} | ${ratioPooled.n} | — |`,
    `| 到最近起音 MAE | ${aPooled.maeSec?.toFixed(3)} s | ${ratioPooled.maeSec?.toFixed(3)} s | ${(ratioPooled.maeSec - aPooled.maeSec).toFixed(3)} s |`,
    `| 中位 | ${aPooled.medianSec?.toFixed(3)} s | ${ratioPooled.medianSec?.toFixed(3)} s | ${(ratioPooled.medianSec - aPooled.medianSec).toFixed(3)} s |`,
    `| P90 | ${aPooled.p90Sec?.toFixed(3)} s | ${ratioPooled.p90Sec?.toFixed(3)} s | ${(ratioPooled.p90Sec - aPooled.p90Sec).toFixed(3)} s |`,
    `| ≤50 ms | ${secure(aPooled.within50ms)}% | ${secure(ratioPooled.within50ms)}% | ${((ratioPooled.within50ms - aPooled.within50ms) * 100).toFixed(1)} pp |`,
    `| ≤100 ms | ${secure(aPooled.within100ms)}% | ${secure(ratioPooled.within100ms)}% | ${((ratioPooled.within100ms - aPooled.within100ms) * 100).toFixed(1)} pp |`,
    `| ≤200 ms | ${secure(aPooled.within200ms)}% | ${secure(ratioPooled.within200ms)}% | ${((ratioPooled.within200ms - aPooled.within200ms) * 100).toFixed(1)} pp |`,
    `| 按起音强度加权 MAE | ${(payload.pooled.weighted.alignerMaeSec).toFixed(3)} s | ${(payload.pooled.weighted.ratioMaeSec).toFixed(3)} s | ${(payload.pooled.weighted.ratioMaeSec - payload.pooled.weighted.alignerMaeSec).toFixed(3)} s |`,
];

const perSongRows = [`| 歌 | 起音数 | 行内词 | A MAE | 比例 MAE | A 中位 | 比例 中位 | 行内 ≤100 ms A | 行内 ≤100 ms 比例 | A 更近 | 比例更近 | tie | 平均改善（正值=A） |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`];
for (const song of songs) {
    if (song.skipped) {
        perSongRows.push(`| ${song.title} | — | — | — | — | — | — | — | — | — | — | — | ${song.skipped} |`);
        continue;
    }
    perSongRows.push(`| ${song.title} | ${song.onsets} | ${song.innerWords} | ${song.a.maeSec.toFixed(3)} | ${song.ratio.maeSec.toFixed(3)} | ${song.a.medianSec.toFixed(3)} | ${song.ratio.medianSec.toFixed(3)} | ${secure(song.a.within100ms)}% | ${secure(song.ratio.within100ms)}% | ${song.winA} | ${song.winRatio} | ${song.tie} | ${(song.meanImprovementSec * 1000).toFixed(1)} ms |`);
}

const markdown = [
    '# 起音裁判：对齐器词起点 vs 按字数等比例切分',
    '',
    `> 与参照无关的独立判据（${payload.generatedAt}）。对每个行内词起点（每行第 2 个及以后）量「到最近人声起音的绝对距离」；`,
    '> 起音来自人声分轨（demucs）上的 `detectOnsets`（44.1 kHz、20 ms 帧 / 5 ms 跳距、1024 点 FFT、spectral flux、±0.25 s 局部中位数归一化、strength ≥ 1 且高于噪声底）。',
    '> 等比例切分 = 行起点 +（该词之前的字符权重 / 全行字符权重）×（行终点 − 行起点），空白去掉、每词权重至少 1；最后一词 end 对齐行 end（实际上只比起点）。',
    '',
    '## 结论',
    '',
    `**${payload.verdict}**：${payload.verdictDetail}。`,
    '',
    '## 怎么读',
    '',
    '- 绝对 MAE 被「整段没有起音」的词拉高（例如《如愿》开场 31.3 s 之前有 164/454 个行内词根本没有起音可落），所以先看中位、P90 与配对计数；',
    '- 两组中位只差 2 ms，说明多数词落点相近；分水岭在尾部（P90 0.195 s vs 0.307 s）和逐词配对（A 更近 49.6% vs 比例 44.5%，平 5.9%）；',
    '- 这是与参照无关的另一把尺子：它衡量「像不像人声起音」，不衡量「像不像参照」。若参照的逐字时间本身带有等比例构造，参照考核会把分数推向比例法，而本裁判不会；两把尺子给出不同排序本身就是一个结论。',
    '',
    '## 汇总',
    '',
    ...tableRows,
    '',
    '## 只在「有起音可落」的词上',
    '',
    `${sungPaired.length} / ${pairedPooled.length} 个行内词（${secure(sungRegion.shareOfInner)}%）至少有一个候选距起音 ≤200 ms，其余落在没有人声的段落（前奏/间奏/念白/元数据行）。只在这部分词上：`,
    '',
    '| | 对齐器 A | 等比例切分 |',
    '| --- | --- | --- |',
    `| 中位 | ${sungAStats.medianSec?.toFixed(3)} s | ${sungRStats.medianSec?.toFixed(3)} s |`,
    `| P90 | ${sungAStats.p90Sec?.toFixed(3)} s | ${sungRStats.p90Sec?.toFixed(3)} s |`,
    `| ≤100 ms | ${secure(sungAStats.within100ms)}% | ${secure(sungRStats.within100ms)}% |`,
    `| 逐词：A 更近 / 比例更近 / 平 | ${sungWinA} / ${sungWinRatio} / ${sungTie} | — |`,
    `| 平均改善（正值=A） | ${(sungMean * 1000).toFixed(1)} ms（95% CI ${(sungCi[0] * 1000).toFixed(1)}–${(sungCi[1] * 1000).toFixed(1)} ms） | — |`,
    '',
    '这组数字说明：全部 4344 词上的 25 ms 平均改善主要来自「没有起音可落」的尾巴；在真正的人声段里，两法中位只差 2 ms，A 略好（约占 49% vs 46.5% 的词更近）。',
    '',
    '## 逐曲',
    '',
    ...perSongRows,
    '',
    '## 裁判本身的局限',
    '',
    ...payload.limitations.map(item => `- ${item}`),
    '',
    '## 复跑',
    '',
    '```powershell',
    'node dev\\align\\wordref-onsets.mjs --songs all          # 需要 app（9222）+ vite（3000），逐首分离人声并检测起音',
    'node dev\\align\\wordref-onset-judge.mjs                  # 纯离线，读 onsets/ 与 word-timings/',
    '```',
    '',
].join('\n');
writeFileSync(join(outDir, 'onset-judge.md'), markdown, 'utf8');

console.log(`[judge] inner words ${aPooled.n}; aligner MAE ${aPooled.maeSec}s vs ratio ${ratioPooled.maeSec}s`);
console.log(`[judge] mean paired improvement (ratio − aligner) ${meanImprovement}s, CI ${ci[0]}–${ci[1]}s; win A ${winA} / ratio ${winRatio} / tie ${tie}`);
console.log(`[judge] verdict: ${verdict}`);
console.log(`[judge] wrote ${join(outDir, 'onset-judge.json')} and onset-judge.md`);
