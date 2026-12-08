#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedFiles, resolveForkPoint } from './changed.mjs';
import { ensureRuntime } from './fixStyle.mjs';
import { LINT_TARGETS, isLintTarget, spawnEslint } from './run.mjs';
// dev/dedicatus/eslint/prune.mjs
// npm run lint:prune：修好旧违规以后，把 eslint-suppressions.json 里记多了的条目删掉（只删不加），D002 让跑的就是它。
// 默认只看这次改过的文件（相对目标分支的分叉点，见 changed.mjs）：全仓跑一遍要 7 GB 内存，有的机器会 OOM。
// 已经不存在的文件的条目 ESLint 总会一并删掉。改了全仓都受影响的规则配置以后用 --all 全仓清一次。
//   npm run lint:prune                    只清这次改过的文件
//   npm run lint:prune -- --all           全仓（要 7 GB 左右的内存）
//   npm run lint:prune -- --base <ref>    换目标分支
//   npm run lint:prune -- --dry-run       只说会删哪些条目、一条都不写（想看清单又不想动文件时用）
//
// --dry-run 必须先跑一次 ESLint（它只会顺手写文件，没有只读模式），所以做法是：把抑制文件原样备份，跑完把
// “会删掉的条目”算出来，再把文件还原。中途出错也还原（finally），不会留下半个文件。

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** 抑制文件按「文件 × 规则」记计数；返回 { 文件: { 规则: 条数 } }。 */
function readCounts(file) {
    if (!fs.existsSync(file)) return {};
    try {
        const table = JSON.parse(fs.readFileSync(file, 'utf8'));
        const counts = {};
        for (const [target, rules] of Object.entries(table)) {
            counts[target] = {};
            for (const [rule, entry] of Object.entries(rules ?? {})) counts[target][rule] = Number(entry?.count ?? 0);
        }
        return counts;
    } catch {
        return {};
    }
}

/** 这次会删掉的条目：before 有、after 没有或变小。 */
function removedEntries(before, after) {
    const removed = [];
    for (const [target, rules] of Object.entries(before)) {
        for (const [rule, count] of Object.entries(rules)) {
            const left = after[target]?.[rule] ?? 0;
            if (left < count) removed.push({ target, rule, count, left });
        }
    }
    return removed;
}

function main(args) {
    const dryRun = args.includes('--dry-run');
    let targets = LINT_TARGETS;
    if (!args.includes('--all')) {
        const point = resolveForkPoint(root, args);
        if ('error' in point) {
            console.error(point.error);
            console.error('[Dedicatus] 也可以用 npm run lint:prune -- --all 全仓清（要 7 GB 左右的内存）。');
            return 2;
        }
        targets = [...new Set(changedFiles(root, point.forkPoint).map(({ file }) => file).filter(isLintTarget))].sort();
        console.log(`[Dedicatus] 相对 ${point.base}（分叉点 ${point.forkPoint.slice(0, 9)}）改过 ${targets.length} 个代码文件，只清它们的抑制条目。`);
    }
    if (!ensureRuntime()) {
        console.error('[Dedicatus] ESLint 的隔离环境没装上，先手动跑 npm run lint:install。');
        return 2;
    }
    const file = path.join(root, 'eslint-suppressions.json');
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const countsBefore = readCounts(file);
    try {
        const result = spawnEslint(root, ['--prune-suppressions', ...(targets === LINT_TARGETS ? [] : ['--no-warn-ignored']), ...(targets.length > 0 ? targets : ['package.json'])], { capture: true });
        if (result.status === 2) {
            console.error(result.stderr || result.stdout || '[Dedicatus] ESLint 没跑起来。');
            return 2;
        }
        const after = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
        if (!dryRun) {
            console.log(after === before ? '[Dedicatus] 没有记多的条目。' : '[Dedicatus] 已删掉记多的抑制条目（eslint-suppressions.json），和代码一起提交。');
            return 0;
        }
        const removed = removedEntries(countsBefore, readCounts(file));
        if (removed.length === 0) {
            console.log('[Dedicatus] 没有记多的条目（--dry-run：什么都没写）。');
            return 0;
        }
        removed.sort((a, b) => b.count - a.count || a.target.localeCompare(b.target));
        const total = removed.reduce((sum, entry) => sum + entry.count, 0);
        console.log(`[Dedicatus] 会删掉 ${removed.length} 条记多的抑制（合计 ${total} 次违规），涉及 ${new Set(removed.map(entry => entry.target)).size} 个文件（--dry-run：什么都没写）：`);
        for (const entry of removed) console.log(`  ${entry.target}  ${entry.rule}  ${entry.count} → ${entry.left}`);
        return 0;
    } finally {
        // --prune-suppressions 没有只读模式，跑完一定把文件还原成跑之前的样子。
        if (dryRun) {
            if (before) fs.writeFileSync(file, before);
            else if (fs.existsSync(file)) fs.unlinkSync(file);
        }
    }
}

process.exitCode = main(process.argv.slice(2));
