#!/usr/bin/env node
// tools/check-glass.mjs
//
// 「玻璃只在一个地方写」的门禁。
//
// 规则：
//   1. `backdrop-filter` 只允许出现在两个地方：
//      - src/components/glass/**（材质本身）
//      - 带 data-glass 的文件（那是关闭折射时的回退样式，必须和 data-glass 成对出现）
//   2. 内联 `backdropFilter` 只允许出现在 src/components/glass/**：面板自己写内联会绕过 useGlassSurface 的判定。
//   3. 面板里出现 `position: fixed` 且同文件用了 useGlassSurface = 容器没接管，只警告不失败。
//
// 存量债务写在 tools/check-glass-baseline.json：门禁只保证「不再新增」。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');
const GLASS_DIR = join(SRC, 'components', 'glass') + sep;
const BASELINE_PATH = join(ROOT, 'tools', 'check-glass-baseline.json');

const codeExt = new Set(['.ts', '.tsx', '.js', '.jsx', '.css', '.scss']);
const skipDirs = new Set(['node_modules', '.git', 'dist', 'dev-dist', 'data', 'design', '.runtime', 'test-results']);

const walk = (dir, out = []) => {
    for (const entry of readdirSync(dir)) {
        if (skipDirs.has(entry)) continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (codeExt.has(full.slice(full.lastIndexOf('.')))) out.push(full);
    }
    return out;
};

let known = new Set();
if (existsSync(BASELINE_PATH)) {
    const parsed = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
    known = new Set(Array.isArray(parsed) ? parsed : parsed.known ?? []);
}

const errors = [];
const warnings = [];
const violations = [];

for (const file of walk(SRC)) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const inGlass = file.startsWith(GLASS_DIR);
    const text = readFileSync(file, 'utf8');

    // 只看「真的在画玻璃」的声明；`backdrop-filter: none` 是把模糊关掉的复位。
    const glassDeclarations = [...text.matchAll(/(?<!-webkit-)backdrop-filter\s*:\s*([^;]+)/g)]
        .map(match => match[1].trim())
        .filter(value => value.toLowerCase() !== 'none');
    if (glassDeclarations.length > 0) {
        const isFallback = text.includes('data-glass');
        if (!inGlass && !isFallback) {
            violations.push(rel);
            if (!known.has(rel)) {
                errors.push(`${rel}: bare backdrop-filter outside the glass part (and no data-glass fallback in sight)`);
            }
        }
    }

    if (/backdropFilter\s*:/.test(text) && !inGlass) {
        errors.push(`${rel}: inline backdropFilter outside the glass part — panels must go through useGlassSurface`);
    }

    if (!inGlass && text.includes('useGlassSurface') && /position:\s*fixed/.test(text)) {
        warnings.push(`${rel}: fixed positioning next to useGlassSurface — container should own it`);
    }
}

for (const warning of warnings) console.warn(`warning: ${warning}`);
const knownLeft = violations.filter(file => known.has(file)).length;
if (knownLeft > 0) console.warn(`check-glass: ${knownLeft} file(s) still on the old baseline`);

if (errors.length > 0) {
    for (const error of errors) console.error(`error: ${error}`);
    console.error(`\ncheck-glass: ${errors.length} new violation(s)`);
    process.exit(1);
}
console.log(`check-glass: 0 new violations, ${knownLeft} known file(s), ${warnings.length} warning(s)`);
