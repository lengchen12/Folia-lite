// tools/check-history-poster-assets.mjs
// 校验美工交付到 src/assets/history/poster/ 的素材是否符合 docs/plans/history-poster-asset-contract.md。
//
// 用法：
//   node tools/check-history-poster-assets.mjs
//
// 退出码：0 通过（含「还没交付任何素材」）／1 有不符合契约的文件／2 参数不认识。
// 约定：零依赖、不出网；只读 manifest.json、tokens.json 与清单里列出的文件。

import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ASSET_DIR = resolve(ROOT, 'src/assets/history/poster');
const MANIFEST_PATH = resolve(ASSET_DIR, 'manifest.json');
const TOKENS_PATH = resolve(ASSET_DIR, 'tokens.json');

if (process.argv.length > 2) {
    console.error(`不认识的参数：${process.argv.slice(2).join(' ')}`);
    console.error('用法：node tools/check-history-poster-assets.mjs');
    process.exit(2);
}

/** 每类素材的体积与尺寸上限，和契约文档里那张表必须一致。 */
const LIMITS = {
    icon: { bytes: 8 * 1024, square: true },
    texture: { bytes: 120 * 1024, minSide: 128, maxSide: 1024 },
    decoration: { bytes: 200 * 1024, minSide: 64, maxSide: 2048 },
};

const problems = [];
const warnings = [];
const seen = new Set();

function readJson(path, label) {
    let raw;
    try {
        raw = readFileSync(path, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        problems.push(`读不到 ${label}：${error.code ?? error.message}`);
        return null;
    }
    try {
        return JSON.parse(raw);
    } catch (error) {
        problems.push(`${label} 不是合法 JSON：${error.message}`);
        return null;
    }
}

/* ── 1. tokens.json（数值层，缺了生成器也没法跑） ─────────────────── */
const tokens = readJson(TOKENS_PATH, 'src/assets/history/poster/tokens.json');
if (!tokens) {
    problems.push('缺少 tokens.json —— 先照契约第四节填一份（可以直接拷仓库里那份基线改数值）');
} else if (tokens.version !== 1) {
    problems.push(`tokens.json 的 version 必须是 1（现在是 ${JSON.stringify(tokens.version)}）`);
}

/* ── 2. manifest.json（素材清单，可以晚交） ───────────────────────── */
const manifest = readJson(MANIFEST_PATH, 'src/assets/history/poster/manifest.json');
if (!manifest) {
    console.log('· 还没有 manifest.json —— 素材尚未交付，跳过文件校验。');
    reportAndExit();
}

if (manifest.version !== 1) {
    problems.push(`manifest.json 的 version 必须是 1（现在是 ${JSON.stringify(manifest.version)}）`);
}
if (!Array.isArray(manifest.files)) {
    problems.push('manifest.json 的 files 必须是数组');
    reportAndExit();
}

for (const entry of manifest.files) {
    if (!entry || typeof entry !== 'object') {
        problems.push(`files 里有一项不是对象：${JSON.stringify(entry)}`);
        continue;
    }
    const { path, kind } = entry;
    if (typeof path !== 'string' || path.length === 0) {
        problems.push('files 里有一项缺少 path');
        continue;
    }
    if (seen.has(path)) {
        problems.push(`manifest 里重复登记：${path}`);
        continue;
    }
    seen.add(path);

    const limits = LIMITS[kind];
    if (!limits) {
        problems.push(`${path} 的 kind 只能是 ${Object.keys(LIMITS).join(' / ')}（现在是 ${JSON.stringify(kind)}）`);
        continue;
    }
    if (path.startsWith('/') || path.includes('..')) {
        problems.push(`${path} 必须是相对 src/assets/history/poster/ 的路径，且不能跳出该目录`);
        continue;
    }

    const absolute = resolve(ASSET_DIR, path);
    let stat;
    try {
        stat = statSync(absolute);
    } catch {
        problems.push(`${path} 在清单里登记了，但文件不存在`);
        continue;
    }
    if (!stat.isFile()) {
        problems.push(`${path} 不是文件`);
        continue;
    }
    if (stat.size > limits.bytes) {
        problems.push(`${path} ${formatBytes(stat.size)}，超过 ${formatBytes(limits.bytes)} 上限`);
    }

    if (path.endsWith('.svg')) {
        checkSvg(absolute, path, limits);
    } else if (path.endsWith('.png')) {
        const size = readPngSize(absolute);
        if (!size) {
            problems.push(`${path} 不是能识别的 PNG`);
        } else {
            checkDimensions(size, path, limits, entry);
        }
    } else if (path.endsWith('.webp')) {
        const size = readWebpSize(absolute);
        if (size) checkDimensions(size, path, limits, entry);
        else warnings.push(`${path} 读不出 WebP 尺寸（可能不是标准 VP8/VP8L/VP8X），请手工确认宽高`);
    } else {
        problems.push(`${path} 的格式不在契约里（只收 .svg / .png / .webp）`);
    }
}

function checkDimensions(size, path, limits, entry) {
    if (entry.width !== undefined && entry.width !== size.width) {
        problems.push(`${path} 清单写宽 ${entry.width}，实际 ${size.width}`);
    }
    if (entry.height !== undefined && entry.height !== size.height) {
        problems.push(`${path} 清单写高 ${entry.height}，实际 ${size.height}`);
    }
    if (limits.square && size.width !== size.height) {
        problems.push(`${path} 图标必须是正方形（实际 ${size.width}×${size.height}）`);
    }
    if (limits.minSide !== undefined) {
        const shortSide = Math.min(size.width, size.height);
        const longSide = Math.max(size.width, size.height);
        if (shortSide < limits.minSide) problems.push(`${path} 短边 ${shortSide} 小于 ${limits.minSide}`);
        if (longSide > limits.maxSide) problems.push(`${path} 长边 ${longSide} 超过 ${limits.maxSide}`);
    }
}

function checkSvg(absolute, path, limits) {
    const source = readFileSync(absolute, 'utf8');
    if (limits.square) {
        const viewBox = /viewBox="([^"]+)"/.exec(source);
        if (!viewBox) {
            problems.push(`${path} 缺少 viewBox（图标必须能缩放，例如 viewBox="0 0 24 24"）`);
        } else {
            const [, , width, height] = viewBox[1].trim().split(/[\s,]+/).map(Number);
            if (!(width > 0) || !(height > 0)) problems.push(`${path} 的 viewBox 不是四个数字：${viewBox[1]}`);
            else if (width !== height) problems.push(`${path} 的 viewBox 必须是正方形（现在是 ${viewBox[1]}）`);
        }
        if (!/currentColor/.test(source)) {
            problems.push(`${path} 没有用 currentColor —— 图标要跟着文字颜色走，不能写死颜色`);
        }
        if (/\bfill="(?!none)[^"]+"/.test(source.replace(/fill="currentColor"/g, ''))) {
            problems.push(`${path} 有写死的 fill —— 只描边，fill 用 none`);
        }
        if (/<image\b/.test(source)) problems.push(`${path} 里嵌了位图，图标不允许`);
        if (/https?:\/\//.test(source)) problems.push(`${path} 里有外链地址（零出网，禁止）`);
    }
}

function readPngSize(path) {
    const buffer = readFileSync(path);
    if (buffer.length < 24) return null;
    const signature = buffer.subarray(0, 8).toString('hex');
    if (signature !== '89504e470d0a1a0a') return null;
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function readWebpSize(path) {
    const buffer = readFileSync(path);
    if (buffer.length < 30) return null;
    if (buffer.subarray(0, 4).toString('ascii') !== 'RIFF') return null;
    if (buffer.subarray(8, 12).toString('ascii') !== 'WEBP') return null;
    const chunk = buffer.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X') {
        return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
    }
    if (chunk === 'VP8 ') {
        return {
            width: buffer.readUInt16LE(26) & 0x3fff,
            height: buffer.readUInt16LE(28) & 0x3fff,
        };
    }
    if (chunk === 'VP8L') {
        const bits = buffer.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
}

function reportAndExit() {
    for (const warning of warnings) console.log(`! ${warning}`);
    if (problems.length > 0) {
        console.error('\n✗ 素材不符合契约：');
        for (const problem of problems) console.error(`  · ${problem}`);
        console.error('\n契约：docs/plans/history-poster-asset-contract.md');
        process.exit(1);
    }
    console.log(`✓ 素材通过校验（${seen.size} 个文件）`);
    process.exit(0);
}

reportAndExit();
