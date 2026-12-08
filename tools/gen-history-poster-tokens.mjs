// tools/gen-history-poster-tokens.mjs
// 把 src/assets/history/poster/tokens.json 编译成 CSS 自定义属性。
//
// 为什么要有这一层：海报的色板 / 字号 / 间距 / 柱高全由美工给的 JSON 决定，
// 组件里只写 var(--hb-…)，改设计不用碰 React，也不用我重新读一遍代码。
//
// 用法：
//   node tools/gen-history-poster-tokens.mjs            # 编译并写文件
//   node tools/gen-history-poster-tokens.mjs --check    # 只校验，不写（CI 用）
//
// 退出码：0 成功 / 1 令牌不合法 / 2 参数不认识。
// 约定：本脚本零依赖、不出网、只读 tokens.json、只写下面这一个 CSS 文件。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_PATH = resolve(ROOT, 'src/assets/history/poster/tokens.json');
const OUTPUT_PATH = resolve(ROOT, 'src/library/suites/bravais/history/historyPosterTokens.css');

const args = process.argv.slice(2);
for (const arg of args) {
    if (arg !== '--check') {
        console.error(`不认识的参数：${arg}`);
        console.error('用法：node tools/gen-history-poster-tokens.mjs [--check]');
        process.exit(2);
    }
}
const checkOnly = args.includes('--check');

/** 解析失败就抛错并带上路径，别让美工看到 "undefined is not an object"。 */
function readTokens() {
    let raw;
    try {
        raw = readFileSync(TOKENS_PATH, 'utf8');
    } catch (error) {
        fail(`读不到令牌文件：${TOKENS_PATH}（${error.code ?? error.message}）`);
    }
    try {
        return JSON.parse(raw);
    } catch (error) {
        fail(`tokens.json 不是合法 JSON：${error.message}`);
    }
}

const problems = [];
function fail(message) {
    console.error(`✗ ${message}`);
    process.exit(1);
}

function isColor(value) {
    return typeof value === 'string' && (/^#[0-9a-f]{3,8}$/i.test(value) || /^rgba?\(/.test(value));
}

/** #rgb / #rrggbb → [r,g,b]；rgba 原样返回 null（调用方自己处理）。 */
function hexToRgb(value) {
    const hex = value.slice(1);
    if (hex.length === 3) {
        return [0, 1, 2].map(index => Number.parseInt(hex[index] + hex[index], 16));
    }
    if (hex.length === 6) {
        return [0, 2, 4].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
    }
    return null;
}

/** 给极光球用：色值 + 透明度 → "rgba(r, g, b, a)"。 */
function withAlpha(color, alpha) {
    const rgb = hexToRgb(color);
    if (!rgb) return color.startsWith('rgba(') ? color : color.replace(/^rgb\(/, 'rgba(').replace(/\)$/, `, ${alpha})`);
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function need(object, path) {
    const value = path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), object);
    if (value === undefined || value === null || value === '') {
        problems.push(`缺少 ${path}`);
        return undefined;
    }
    return value;
}

function needNumber(object, path, { min = -Infinity, max = Infinity } = {}) {
    const value = need(object, path);
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        problems.push(`${path} 必须是数字（现在是 ${JSON.stringify(value)}）`);
        return undefined;
    }
    if (value < min || value > max) {
        problems.push(`${path} 应在 ${min}–${max} 之间（现在是 ${value}）`);
        return undefined;
    }
    return value;
}

function needColor(object, path) {
    const value = need(object, path);
    if (value === undefined) return undefined;
    if (!isColor(value)) {
        problems.push(`${path} 必须是 #hex 或 rgba(...)（现在是 ${JSON.stringify(value)}）`);
        return undefined;
    }
    return value;
}

function kebab(name) {
    return name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
}

const tokens = readTokens();

if (tokens.version !== 1) {
    problems.push(`version 必须是 1（现在是 ${JSON.stringify(tokens.version)}）`);
}

const lines = [];
const put = (name, value) => lines.push(`    --hb-${name}: ${value};`);

/* ── 地面 ───────────────────────────────────────────────────────── */
const groundTop = needColor(tokens, 'ground.top');
const groundMid = needColor(tokens, 'ground.mid');
const groundBottom = needColor(tokens, 'ground.bottom');
const vignette = needNumber(tokens, 'ground.vignette', { min: 0, max: 1 });
const reflection = needNumber(tokens, 'ground.reflection', { min: 0, max: 1 });
if (groundTop && groundMid && groundBottom) {
    put('ground-top', groundTop);
    put('ground-mid', groundMid);
    put('ground-bottom', groundBottom);
    put('ground', `linear-gradient(180deg, ${groundTop} 0%, ${groundMid} 55%, ${groundBottom} 100%)`);
}
if (vignette !== undefined) put('vignette-alpha', String(vignette));
if (reflection !== undefined) put('reflection-alpha', String(reflection));

/* ── 极光雾（0–4 团，缺失就是没有） ──────────────────────────────── */
if (tokens.aurora !== undefined) {
    if (!Array.isArray(tokens.aurora)) {
        problems.push('aurora 必须是数组');
    } else if (tokens.aurora.length > 4) {
        problems.push('aurora 最多 4 团（再多性能与观感都扛不住）');
    } else {
        tokens.aurora.forEach((blob, index) => {
            const position = `aurora.${index}`;
            const color = needColor(blob, 'color');
            const x = need(blob, 'x');
            const y = need(blob, 'y');
            const radius = need(blob, 'radius');
            const opacity = typeof blob.opacity === 'number' ? blob.opacity : undefined;
            const blur = typeof blob.blur === 'number' ? blob.blur : undefined;
            const drift = typeof blob.drift === 'number' ? blob.drift : undefined;
            if (opacity === undefined || opacity < 0 || opacity > 1) problems.push(`${position}.opacity 应在 0–1`);
            if (blur === undefined || blur < 0) problems.push(`${position}.blur 应为非负数字（px）`);
            if (drift === undefined || drift < 0) problems.push(`${position}.drift 应为非负数字（px）`);
            if (!color || x === undefined || y === undefined || radius === undefined) return;
            if (opacity === undefined) return;
            put(`aurora-${index + 1}`, `radial-gradient(circle at ${x} ${y}, ${withAlpha(color, opacity)} 0%, ${withAlpha(color, 0)} ${radius})`);
            if (blur !== undefined) put(`aurora-${index + 1}-blur`, `${blur}px`);
            if (drift !== undefined) put(`aurora-${index + 1}-drift`, `${drift}px`);
        });
    }
}

/* ── 墨色 / 强调 / 描边 ─────────────────────────────────────────── */
for (const key of ['primary', 'secondary', 'faint', 'ghost']) {
    const value = needColor(tokens, `ink.${key}`);
    if (value) put(`ink-${key}`, value);
}
const accentFrom = needColor(tokens, 'accent.from');
const accentVia = needColor(tokens, 'accent.via');
const accentTo = needColor(tokens, 'accent.to');
if (accentFrom && accentVia && accentTo) {
    put('accent-from', accentFrom);
    put('accent-via', accentVia);
    put('accent-to', accentTo);
    put('accent', `linear-gradient(90deg, ${accentFrom} 0%, ${accentVia} 52%, ${accentTo} 100%)`);
}
for (const key of ['card', 'divider', 'baseline', 'topLight']) {
    const value = needColor(tokens, `stroke.${key}`);
    if (value) put(`stroke-${kebab(key)}`, value);
}

/* ── 圆角 / 间距 ────────────────────────────────────────────────── */
for (const key of ['card', 'panel', 'thumb', 'bar', 'ring']) {
    const value = needNumber(tokens, `radius.${key}`, { min: 0, max: 64 });
    if (value !== undefined) put(`radius-${key}`, `${value}px`);
}
const spaceKeys = { pageX: 'page-x', pageY: 'page-y', block: 'block', inner: 'inner' };
for (const [key, name] of Object.entries(spaceKeys)) {
    const value = needNumber(tokens, `space.${key}`, { min: 0, max: 160 });
    if (value !== undefined) put(`space-${name}`, `${value}px`);
}

/* ── 字阶 ───────────────────────────────────────────────────────── */
const TYPE_KEYS = ['title', 'eyebrow', 'hero', 'heroUnit', 'sectionTitle', 'body', 'small', 'rank', 'streakHero', 'stamp'];
for (const key of TYPE_KEYS) {
    const entry = need(tokens, `type.${key}`);
    if (entry === undefined) continue;
    const name = kebab(key);
    if (typeof entry === 'number') {
        if (entry <= 0) problems.push(`type.${key} 必须大于 0`);
        else put(`type-${name}`, `${entry}px`);
        continue;
    }
    const size = needNumber(entry, 'size', { min: 6, max: 200 });
    if (size !== undefined) put(`type-${name}`, `${size}px`);
    if (entry.weight !== undefined) {
        const weight = needNumber(entry, 'weight', { min: 100, max: 900 });
        if (weight !== undefined) put(`type-${name}-weight`, String(weight));
    }
    if (entry.tracking !== undefined) put(`type-${name}-tracking`, String(entry.tracking));
    if (entry.lineHeight !== undefined) put(`type-${name}-line-height`, String(entry.lineHeight));
}

/* ── 柱条 / 表盘 / 动效 ─────────────────────────────────────────── */
for (const [key, name] of Object.entries({ height: 'height', width: 'width', gap: 'gap', radius: 'radius', minStub: 'min-stub' })) {
    const value = needNumber(tokens, `bar.${key}`, { min: 0, max: 320 });
    if (value !== undefined) put(`bar-${name}`, `${value}px`);
}
const growMs = needNumber(tokens, 'bar.growMs', { min: 0, max: 4000 });
if (growMs !== undefined) put('bar-grow-ms', `${growMs}ms`);
for (const [key, name] of Object.entries({ diameter: 'diameter', tickWidth: 'tick-width', minTickPx: 'min-tick' })) {
    const value = needNumber(tokens, `ring.${key}`, { min: 0, max: 400 });
    if (value !== undefined) put(`ring-${name}`, `${value}px`);
}
const tickGap = needNumber(tokens, 'ring.tickGapDeg', { min: 0, max: 30 });
if (tickGap !== undefined) put('ring-tick-gap', `${tickGap}deg`);
for (const [key, name] of Object.entries({ enterMs: 'enter', enterStepMs: 'enter-step', reduceMs: 'reduce' })) {
    const value = needNumber(tokens, `motion.${key}`, { min: 0, max: 4000 });
    if (value !== undefined) put(`motion-${name}`, `${value}ms`);
}
const risePx = needNumber(tokens, 'motion.enterRisePx', { min: 0, max: 120 });
if (risePx !== undefined) put('motion-enter-rise', `${risePx}px`);

/* ── 断点 ───────────────────────────────────────────────────────── */
for (const [key, name] of Object.entries({ twoColumn: 'two-column', stack: 'stack', wide: 'wide' })) {
    const value = needNumber(tokens, `breakpoints.${key}`, { min: 240, max: 4000 });
    if (value !== undefined) put(`bp-${name}`, `${value}px`);
}

if (problems.length > 0) {
    console.error('✗ tokens.json 有问题：');
    for (const problem of problems) console.error(`  · ${problem}`);
    console.error('\n改完再跑一次：node tools/gen-history-poster-tokens.mjs');
    process.exit(1);
}

const css = [
    '/* 由 tools/gen-history-poster-tokens.mjs 从 src/assets/history/poster/tokens.json 生成，别手改。 */',
    '/* 改设计：编辑 tokens.json，然后 node tools/gen-history-poster-tokens.mjs。 */',
    '',
    ':root {',
    ...lines,
    '}',
    '',
].join('\n');

if (checkOnly) {
    let current = '';
    try {
        current = readFileSync(OUTPUT_PATH, 'utf8');
    } catch {
        // 文件还不存在：当作与生成结果不一致，下面会报出来。
    }
    if (current !== css) {
        console.error(`✗ ${relative(ROOT, OUTPUT_PATH)} 与 tokens.json 不一致，跑 node tools/gen-history-poster-tokens.mjs 重新生成`);
        process.exit(1);
    }
    console.log(`✓ 令牌与产物一致（${lines.length} 个变量）`);
    process.exit(0);
}

mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
writeFileSync(OUTPUT_PATH, css, 'utf8');
console.log(`✓ 写入 ${relative(ROOT, OUTPUT_PATH)}（${lines.length} 个变量）`);
