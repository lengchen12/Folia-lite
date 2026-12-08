#!/usr/bin/env node
/**
 * 契约 C-5 的检查器：可视化核不得反向依赖界面 / 播放器 / 在线服务 / IPC。
 *
 * 用法：node tools/check-core-boundary.mjs
 * 退出码：0 = 通过；1 = 有违规；0 且带提示 = 核目录还不存在（M1.1 之前）
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const CORE_DIRS = ['src/visualizer-core'];

// 核内出现的路径片段即违规
const FORBIDDEN_PATH = [
    '/components/',
    '/stores/',
    '/hooks/',
    '/i18n/',
    '/mods/',
    '/library/',
    '/services/onlineMusic/',
    '/electron/',
];

// 核内允许直接 import 的裸包（其余一律走 ports.ts 注入）
const ALLOWED_BARE = new Set([
    'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
    'pixi.js', 'three', '@react-three/fiber', '@react-three/drei',
    'framer-motion', 'zustand', 'lucide-react', 'animejs', 'twgl.js',
    '@paper-design/shaders', '@paper-design/shaders-react',
    '@chenglou/pretext',
    'i18next', 'react-i18next',
]);

const IMPORT_RE = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;

const walk = (dir) =>
    readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        return statSync(p).isDirectory() ? walk(p) : [p];
    });

let violations = 0;
const hit = (file, line, message) => {
    console.log(`${relative(ROOT, file)}:${line}  ${message}`);
    violations++;
};

let found = false;
for (const dir of CORE_DIRS) {
    const abs = join(ROOT, dir);
    if (!existsSync(abs)) continue;
    found = true;

    for (const file of walk(abs).filter((f) => /\.(ts|tsx)$/.test(f))) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/);
        lines.forEach((text, i) => {
            const line = i + 1;
            for (const m of text.matchAll(IMPORT_RE)) {
                const spec = m[1];
                if (spec.startsWith('.')) {
                    if (spec.includes('../../..')) {
                        hit(file, line, `核内出现三级以上的相对路径，疑似跨层：${spec}`);
                    }
                    continue;
                }
                if (spec.startsWith('@/')) {
                    if (FORBIDDEN_PATH.some((f) => spec.includes(f))) {
                        hit(file, line, `核内跨层引用：${spec}`);
                    }
                    continue;
                }
                if (!ALLOWED_BARE.has(spec)) {
                    hit(file, line, `核内引用了未列入白名单的包：${spec}`);
                }
            }
            if (text.includes('window.electron')) {
                hit(file, line, '核内直接使用了 window.electron（应走 ports 注入）');
            }
        });
    }
}

if (!found) {
    console.log('核目录尚不存在（M1.1 之前），跳过检查。');
    process.exit(0);
}

if (violations) {
    console.log(`\n共 ${violations} 处违规（契约 C-5）。核只允许通过 props / ports 接收外部能力。`);
    process.exit(1);
}
console.log('核边界检查通过。');
