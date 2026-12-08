#!/usr/bin/env node
/**
 * 图标契约巡检：扫指定目录里的 tsx，报告不符合 iconTokens 契约的尺寸 / 描边。
 *
 *   node tools/check-icon-contract.mjs                 # 默认扫中间栏 + 播放胶囊
 *   node tools/check-icon-contract.mjs src/components  # 也可以指定目录
 *
 * 判据（见 docs/plans/icon-contract.md）：
 *   - size={N}          N 必须属于 {14, 16, 19, 24}
 *   - strokeWidth={N}   N 只允许 0（实心）或 1.7
 *
 * 只认字面量数值。写成 `size={ICON_SIZE.sm}`、`strokeWidth={ICON_STROKE_WIDTH}` 的，
 * 以及圆盘挖孔（spec.stroke）这类 24 栅格内的比例值，都不在检查范围内。
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DIRS = [
    'src/library/suites/bravais/middleBar',
    'src/components/floating-player/capsule',
];

const OK_SIZES = new Set([14, 16, 19, 24]);
const OK_STROKES = new Set([0, 1.7]);

const dirs = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_DIRS;
const violations = [];

function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full);
        } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
            scan(full);
        }
    }
}

function scan(file) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
        for (const match of line.matchAll(/size=\{(\d+(?:\.\d+)?)\}/g)) {
            const value = Number(match[1]);
            if (!OK_SIZES.has(value)) {
                violations.push(`${file}:${index + 1}  size={${value}}  ${line.trim()}`);
            }
        }
        for (const match of line.matchAll(/strokeWidth=\{(\d+(?:\.\d+)?)\}/g)) {
            const value = Number(match[1]);
            if (!OK_STROKES.has(value)) {
                violations.push(`${file}:${index + 1}  strokeWidth={${value}}  ${line.trim()}`);
            }
        }
    });
}

for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
        console.error(`跳过不存在的目录：${dir}`);
        continue;
    }
    walk(dir);
}

if (violations.length > 0) {
    console.error(`图标契约偏差 ${violations.length} 处：\n` + violations.join('\n'));
    process.exit(1);
}
console.log(`图标契约 OK（扫了 ${dirs.length} 个目录）`);
