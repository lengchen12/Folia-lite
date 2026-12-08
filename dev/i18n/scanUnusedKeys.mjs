#!/usr/bin/env node
// dev/i18n/scanUnusedKeys.mjs
//
// 找出 locale 里已经没人用的键（「死键」），可选地把它们从三个 locale 文件里删掉。
//
// 判定方式：把 src/、electron/、shared/ 里所有「长得像 i18n 键」的地方算作引用——
//   · 任何引号里形如 a.b.c 的字符串（t('a.b')、titleKey: 'a.b'、注册表里的键表都算）；
//   · t(`a.${x}.b`) 这类模板字面量 → 通配模式；
//   · t(`a.b.${x}`) 这类「父键 + 变量子键」→ 父键算在用（典型是数组型的占位词表）；
//   · t('a.' + x) 这类拼接 → 「前缀 + 一段」模式。
// 复合键（复数 x_one / x_other）按 base 判定：base 在用，它们就算在用。
//
// --prune 做的是按行的树级手术，保住原来的排版：
//   ① 整棵子树都死了 → 整块删；② 活子树里的死叶子 → 只删那一行；
//   ③ 内联对象（`"k": { … }` 一行写完）里的键全死 → 删这一行，否则跳过并在报告里列出；
//   ④ 删空了对象 → 连壳删；⑤ 逗号规整（每个对象最后一个成员不带尾逗号）。
//
// 三种结论：
//   used-literal / used-pattern  有人在用（或被模板覆盖）
//   unsafe-dynamic               只被「开头就是 ${}」的松散模板覆盖，无法证明
//   unused                       哪儿都没被引用
//
// 另外两类「死键」的证据：
//   ① 整个命名空间在运行时代码里一次都没被静态提到（例如移除在线平台后留下的 login.*）
//      —— 这种即使被松散模板覆盖，也不可能真的取到（模板要拼出它，代码里得出现那个前缀）。
//   ② 只被测试或 dev 探针引用 —— 只报告，不自动删。
//
// 用法：
//   node dev/i18n/scanUnusedKeys.mjs                     # 报告
//   node dev/i18n/scanUnusedKeys.mjs --list 200          # 额外列出前 200 条死键
//   node dev/i18n/scanUnusedKeys.mjs --patterns           # 打印模板/拼接模式与出处
//   node dev/i18n/scanUnusedKeys.mjs --json out.json      # 完整结果（含被删的与保留的）
//   node dev/i18n/scanUnusedKeys.mjs --check              # 有可删的死键时退出码 1（给门禁用）
//   node dev/i18n/scanUnusedKeys.mjs --prune              # 先备份到 .tmp/，再从 en/zh-CN/in 删掉死键
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LOCALES_DIR = path.join(REPO, 'src/i18n/locales');
const LOCALE_FILES = {
    en: path.join(LOCALES_DIR, 'en.ts'),
    'zh-CN': path.join(LOCALES_DIR, 'zh-CN.ts'),
    in: path.join(LOCALES_DIR, 'in.ts'),
};

const RUNTIME_ROOTS = ['src', 'electron', 'shared'];
const OTHER_ROOTS = { tests: ['test'], dev: ['dev/probes'] };
const SKIP_DIRS = new Set([
    'node_modules', '.git', '.runtime', 'dist', 'release', 'test-results', 'playwright-report',
    'claude-notes', 'locales', '.build',
]);
const SKIP_FILES = new Set(['virtualModules.d.ts', 'vite-env.d.ts']);

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const KEY_SHAPE = /^[A-Za-z][\w-]*(?:\.[\w-]+)+$/;
const VALUE_KEY_PROP = /\b\w*[Kk]ey\w*\s*:\s*(['"`])([A-Za-z][\w-]*(?:\.[\w-]+)+)\1/g;

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const valueOf = (flag, fallback) => {
    const index = argv.indexOf(flag);
    return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : fallback;
};

// ---------------------------------------------------------------- locale

const flatten = (node, prefix = '', out = new Map()) => {
    for (const [key, value] of Object.entries(node)) {
        const dotted = prefix ? `${prefix}.${key}` : key;
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) flatten(value, dotted, out);
        else out.set(dotted, value);
    }
    return out;
};

const loadLocale = async (file) => flatten((await import(`file://${file.replace(/\\/g, '/')}?t=${Date.now()}`)).default);

const locales = {};
for (const [name, file] of Object.entries(LOCALE_FILES)) locales[name] = await loadLocale(file);

const TOP_NAMESPACES = new Set(Object.keys((await import(`file://${LOCALE_FILES.en.replace(/\\/g, '/')}?t=${Date.now()}`)).default));

// ---------------------------------------------------------------- 扫引用

const walk = (dir, out = []) => {
    let names;
    try {
        names = readdirSync(dir);
    } catch {
        return out;
    }
    for (const name of names) {
        if (SKIP_DIRS.has(name)) continue;
        const file = path.join(dir, name);
        let stat;
        try {
            stat = statSync(file);
        } catch {
            continue;
        }
        if (stat.isDirectory()) walk(file, out);
        else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|html)$/.test(name) && !SKIP_FILES.has(name)) out.push(file);
    }
    return out;
};

const collectRoots = (roots) => roots.flatMap((root) => walk(path.join(REPO, root)));

const QUOTED = /(['"`])([A-Za-z][\w-]*(?:\.[\w-]+)+)\1/g;
// 只有真的送进 t() 的模板才算键模式：CSS 类名、日志里的 `a.${b}` 都不该把死键救活。
const I18N_TEMPLATE = /(?:\bi18n\.t|\bt)\(\s*`((?:[^`$]|\$(?!\{))*(?:\$\{[^}]*\}(?:[^`$]|\$(?!\{))*)+)`/g;
const KEY_PROP_TEMPLATE = /\b\w*[Kk]ey\w*\s*:\s*`([^`]*\$\{[^}]*\}[^`]*)`/g;
const I18N_CONCAT_PREFIX = /(?:\bi18n\.t|\bt)\(\s*(['"])([A-Za-z][\w-]*\.)\1\s*\+/g;
// 任意模板 / 任意拼接：只有「静态前缀首段是真命名空间」时才当作间接构造键。
const ANY_TEMPLATE = /`([^`]*)`/g;
const ANY_CONCAT_PREFIX = /(['"])([A-Za-z][\w-]*\.)\1\s*\+/g;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const compilePattern = (raw) => {
    const segments = raw.split(/\$\{[^}]*\}/);
    return {
        source: `\`${raw}\``,
        regex: new RegExp(`^${segments.map(escapeRegex).join('[^.]+')}$`),
        leadingDynamic: segments[0] === '',
        staticTail: segments.slice(1).join('.'),
        staticLength: segments.join('').replace(/\./g, '').length,
    };
};

const scanFiles = (files) => {
    const literal = new Map();
    const strictPatterns = [];
    const loosePatterns = [];
    const prefixPatterns = [];
    // 「父键本身是叶子，但代码用变量拼出它的子键」——典型是数组型的占位词表：
    // t(`commandPalette.idlePlaceholders.${index}`)。这类父键不能判死，否则会删掉整张表。
    const dynamicParents = new Set();
    const namespaceMentions = new Map();

    const record = (map, key, where) => {
        const list = map.get(key);
        if (list) {
            if (list.length < 3) list.push(where);
        } else map.set(key, [where]);
    };

    for (const file of files) {
        const text = readFileSync(file, 'utf8');
        const where = (index) => `${path.relative(REPO, file)}:${text.slice(0, index).split('\n').length}`;

        for (const match of text.matchAll(QUOTED)) {
            if (!KEY_SHAPE.test(match[2])) continue;
            record(literal, match[2], where(match.index ?? 0));
            const top = match[2].split('.')[0];
            namespaceMentions.set(top, (namespaceMentions.get(top) ?? 0) + 1);
        }
        for (const match of text.matchAll(VALUE_KEY_PROP)) {
            if (!KEY_SHAPE.test(match[2])) continue;
            record(literal, match[2], where(match.index ?? 0));
            const top = match[2].split('.')[0];
            namespaceMentions.set(top, (namespaceMentions.get(top) ?? 0) + 1);
        }

        const addPattern = (raw, index) => {
            if (!raw.includes('${')) return;
            const pattern = compilePattern(raw);
            pattern.where = where(index ?? 0);
            if (pattern.leadingDynamic) loosePatterns.push(pattern);
            else strictPatterns.push(pattern);
        };
        const addDynamicParent = (raw) => {
            const cut = raw.indexOf('${');
            if (cut <= 0) return;
            const prefix = raw.slice(0, cut);
            if (!prefix.endsWith('.')) return;
            const parent = prefix.slice(0, -1);
            if (!KEY_SHAPE.test(parent)) return;
            if (!TOP_NAMESPACES.has(parent.split('.')[0])) return;
            dynamicParents.add(parent);
        };
        for (const match of text.matchAll(I18N_TEMPLATE)) {
            addPattern(match[1], match.index);
            addDynamicParent(match[1]);
        }
        for (const match of text.matchAll(KEY_PROP_TEMPLATE)) {
            addPattern(match[1], match.index);
            addDynamicParent(match[1]);
        }

        // 间接构造：键先拼成变量再交给 t()（`status.${code}`、'menu.' + id），
        // 只要静态前缀的首段是真命名空间，就当成「可能用到」，不删。
        for (const match of text.matchAll(ANY_TEMPLATE)) {
            const raw = match[1];
            const cut = raw.indexOf('${');
            if (cut <= 0) continue;
            const prefix = raw.slice(0, cut);
            if (!prefix.includes('.') || !TOP_NAMESPACES.has(prefix.split('.')[0])) continue;
            addDynamicParent(raw);
            const pattern = {
                source: `\`${prefix}\${…}\``,
                regex: new RegExp(`^${escapeRegex(prefix)}[^.]+$`),
                leadingDynamic: false,
                staticTail: prefix,
                staticLength: prefix.length,
                where: where(match.index ?? 0),
                indirect: true,
            };
            strictPatterns.push(pattern);
        }

        for (const match of text.matchAll(I18N_CONCAT_PREFIX)) {
            const prefix = match[2];
            prefixPatterns.push({
                source: `'${prefix}' + …`,
                regex: new RegExp(`^${escapeRegex(prefix)}[^.]+$`),
                where: where(match.index ?? 0),
            });
            const top = prefix.split('.')[0];
            namespaceMentions.set(top, (namespaceMentions.get(top) ?? 0) + 1);
        }

        for (const match of text.matchAll(ANY_CONCAT_PREFIX)) {
            const prefix = match[2];
            if (!TOP_NAMESPACES.has(prefix.split('.')[0])) continue;
            prefixPatterns.push({
                source: `'${prefix}' + …`,
                regex: new RegExp(`^${escapeRegex(prefix)}[^.]+$`),
                where: where(match.index ?? 0),
                indirect: true,
            });
        }
    }

    return { literal, strictPatterns, loosePatterns, prefixPatterns, dynamicParents, namespaceMentions };
};

const runtime = scanFiles(collectRoots(RUNTIME_ROOTS));
const others = {
    tests: scanFiles(collectRoots(OTHER_ROOTS.tests)),
    dev: scanFiles(collectRoots(OTHER_ROOTS.dev)),
};

// ---------------------------------------------------------------- 判定

const matchesIn = (scan, key) => ({
    literal: scan.literal.has(key),
    strict: scan.strictPatterns.filter((pattern) => pattern.regex.test(key)),
    prefix: scan.prefixPatterns.filter((pattern) => pattern.regex.test(key)),
    loose: scan.loosePatterns.filter((pattern) => pattern.regex.test(key)),
});

const usedElsewhere = (key) => ['tests', 'dev']
    .filter((name) => {
        const hit = matchesIn(others[name], key);
        return hit.literal || hit.strict.length || hit.prefix.length || hit.loose.length;
    });

const classify = (key) => {
    const hit = matchesIn(runtime, key);
    if (hit.literal) return { state: 'used-literal' };
    if (hit.strict.length) return { state: 'used-pattern', by: hit.strict[0].source };
    if (hit.prefix.length) return { state: 'used-pattern', by: hit.prefix[0].source };
    if (runtime.dynamicParents.has(key)) {
        return { state: 'used-pattern', by: 'children built from a variable' };
    }

    const base = key.replace(PLURAL_SUFFIX, '');
    if (base !== key) {
        const baseHit = matchesIn(runtime, base);
        if (baseHit.literal || baseHit.strict.length || baseHit.prefix.length) {
            return { state: 'used-pattern', by: 'plural base' };
        }
    }

    const elsewhere = usedElsewhere(key);
    if (elsewhere.length) return { state: 'used-elsewhere', by: elsewhere.join('+') };
    if (hit.loose.length) {
        const top = key.split('.')[0];
        return {
            state: 'unsafe-dynamic',
            by: hit.loose[0].source,
            namespaceMentions: runtime.namespaceMentions.get(top) ?? 0,
        };
    }
    return { state: 'unused' };
};

const rows = [];
for (const key of locales.en.keys()) {
    const verdict = classify(key);
    rows.push({
        key,
        ...verdict,
        namespaceMentions: runtime.namespaceMentions.get(key.split('.')[0]) ?? 0,
    });
}

// 「命名空间整个没人提」：这些键就算被松散模板覆盖，也删得掉
const deadNamespace = (row) => row.namespaceMentions === 0;

const prunable = rows.filter((row) => row.state === 'unused' || deadNamespace(row));
const prunableUnused = prunable.filter((row) => row.state === 'unused');
const prunableNamespace = prunable.filter((row) => row.state !== 'unused');
const unsafe = rows.filter((row) => row.state === 'unsafe-dynamic' && !deadNamespace(row));
const usedElsewhereRows = rows.filter((row) => row.state === 'used-elsewhere');

const byState = rows.reduce((acc, row) => {
    acc[row.state] = (acc[row.state] ?? 0) + 1;
    return acc;
}, {});

const extraInLocale = {};
const missingInLocale = {};
for (const name of ['zh-CN', 'in']) {
    extraInLocale[name] = [...locales[name].keys()].filter((key) => !locales.en.has(key));
    missingInLocale[name] = [...locales.en.keys()].filter((key) => !locales[name].has(key));
}

// ---------------------------------------------------------------- 报告

const topOf = (key) => key.split('.')[0];
const groupTop = (list) => list.reduce((acc, row) => {
    const top = topOf(row.key);
    acc[top] = (acc[top] ?? 0) + 1;
    return acc;
}, {});
const formatGroups = (map, limit = 99) => Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([top, count]) => `  ${top}: ${count}`)
    .join('\n');

console.log(`locale 键总数（en）：${locales.en.size}（zh-CN ${locales['zh-CN'].size}，in ${locales.in.size}）`);
console.log('判定分布：', byState);
console.log('');
console.log(`可删（死键）：${prunable.length}`);
console.log(`  ① 完全没被引用：${prunableUnused.length}`);
console.log(formatGroups(groupTop(prunableUnused)));
console.log(`  ② 命名空间在运行时代码里一次没被提到：${prunableNamespace.length}`);
console.log(formatGroups(groupTop(prunableNamespace)));
console.log('');
console.log(`保留（被模板覆盖但无法证明）：${unsafe.length}`);
console.log(formatGroups(groupTop(unsafe)));
console.log('');
console.log(`只被测试或 dev 探针引用（保留，供人工判断）：${usedElsewhereRows.length}`);
if (usedElsewhereRows.length) console.log(usedElsewhereRows.slice(0, 15).map((row) => `  ${row.key}  ← ${row.by}`).join('\n'));
console.log('');
for (const name of ['zh-CN', 'in']) {
    console.log(`${name}：en 没有的键 ${extraInLocale[name].length} 条；en 有而它没有 ${missingInLocale[name].length} 条`);
}

const listLimit = Number(valueOf('--list', '0')) || 0;
if (listLimit) {
    console.log('');
    console.log(`死键清单（前 ${listLimit} 条）：`);
    console.log(prunable.slice(0, listLimit).map((row) => `  ${row.key}${row.state === 'unused' ? '' : `  [${row.state}]`}`).join('\n'));
}

if (has('--patterns')) {
    const describe = (patterns, limit) => patterns.slice(0, limit).map((pattern) => {
        const sample = rows.filter((row) => pattern.regex.test(row.key)).slice(0, 3).map((row) => row.key);
        return `  ${pattern.source}  ← ${pattern.where}  (例：${sample.join(', ') || '无匹配'})`;
    }).join('\n');
    console.log('');
    console.log(`严格模式：${runtime.strictPatterns.length} 条`);
    console.log(describe(runtime.strictPatterns, 60));
    console.log(`拼接模式：${runtime.prefixPatterns.length} 条`);
    console.log(describe(runtime.prefixPatterns, 60));
    console.log(`松散模式（开头就是 \${}）：${runtime.loosePatterns.length} 条`);
    console.log(describe(runtime.loosePatterns, 60));
}

const jsonPath = valueOf('--json', null);
if (jsonPath) {
    writeFileSync(jsonPath, `${JSON.stringify({
        generatedAt: new Date().toISOString(),
        counts: { en: locales.en.size, 'zh-CN': locales['zh-CN'].size, in: locales.in.size },
        byState,
        prunable,
        unsafeDynamic: unsafe,
        usedElsewhere: usedElsewhereRows,
        extraInLocale,
        missingInLocale,
    }, null, 2)}\n`, 'utf8');
    console.log(`\nJSON 写到 ${path.relative(REPO, jsonPath)}`);
}

// ---------------------------------------------------------------- 删（--prune）

// 三份 locale 的排版是稳定的：每行一个叶子（少量内联对象），2 空格缩进，末成员无尾逗号。
// 这里按行做「树级手术」，只为保住这份排版，不重新格式化整个文件。
const parseLocaleText = (text) => {
    const lines = text.split('\n');
    const leaves = [];
    const objects = [];
    const inline = [];
    const stack = [];

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const open = /^(\s*)"((?:[^"\\]|\\.)*)":\s*\{\s*$/.exec(line);
        if (open) {
            stack.push({ key: open[2], kind: 'object', indent: open[1].length, line: index });
            continue;
        }
        const openArray = /^(\s*)"((?:[^"\\]|\\.)*)":\s*\[\s*$/.exec(line);
        if (openArray) {
            stack.push({ key: openArray[2], kind: 'array', indent: openArray[1].length, line: index });
            continue;
        }
        const closeArray = /^(\s*)\],?\s*$/.exec(line);
        if (closeArray && stack.length && stack[stack.length - 1].kind === 'array') {
            const top = stack.pop();
            const parent = stack.map((entry) => entry.key).join('.');
            leaves.push({
                path: parent ? `${parent}.${top.key}` : top.key,
                parent,
                line: index,
                startLine: top.line,
                opaque: true,
            });
            continue;
        }
        const close = /^(\s*)\},?\s*$/.exec(line);
        if (close && stack.length && stack[stack.length - 1].kind === 'object') {
            const top = stack.pop();
            const parent = stack.map((entry) => entry.key).join('.');
            objects.push({ path: parent ? `${parent}.${top.key}` : top.key, parent, startLine: top.line, endLine: index });
            continue;
        }
        if (stack.length && stack[stack.length - 1].kind === 'array') continue; // 数组元素：不参与树手术
        // 单行对象 / 单行数组：当成一个整体成员参与逗号规整，但永不删它（里面的键会被跳过并报告）
        const inlineMember = /^(\s*)"((?:[^"\\]|\\.)*)":\s*(\{[^\n]*\}|\[[^\n]*\]),?\s*$/.exec(line);
        if (inlineMember) {
            const parent = stack.map((entry) => entry.key).join('.');
            const path_ = parent ? `${parent}.${inlineMember[2]}` : inlineMember[2];
            leaves.push({ path: path_, parent, line: index, inline: true });
            inline.push({ path: path_, parent, line: index });
            continue;
        }
        const leaf = /^(\s*)"((?:[^"\\]|\\.)*)":\s*("(?:[^"\\]|\\.)*"|[^,{}]+),?\s*$/.exec(line);
        if (leaf) {
            const parent = stack.map((entry) => entry.key).join('.');
            leaves.push({ path: parent ? `${parent}.${leaf[2]}` : leaf[2], parent, line: index });
            continue;
        }
    }

    return { lines, leaves, objects, inline };
};

const pruneText = (text, deadKeys, allKeys) => {
    const parsed = parseLocaleText(text);
    const dead = new Set(deadKeys);
    const drop = new Set();
    const skipped = [];

    // ① 整棵子树都死了：整块删（含 `"ns": {` 到 `},`）
    const deadObjects = parsed.objects.filter((object) => {
        const prefix = `${object.path}.`;
        const under = parsed.leaves.filter((leaf) => leaf.path.startsWith(prefix));
        return under.length > 0 && under.every((leaf) => dead.has(leaf.path));
    });
    for (const object of deadObjects) {
        for (let index = object.startLine; index <= object.endLine; index += 1) drop.add(index);
    }

    // ② 活子树里的死叶子：只删那一行
    const leafByKey = new Map(parsed.leaves.map((leaf) => [leaf.path, leaf]));
    const all = new Set(allKeys ?? []);
    const underAllDead = (path) => {
        const prefix = `${path}.`;
        const descendants = [...all].filter((key) => key.startsWith(prefix));
        return descendants.length > 0 && descendants.every((key) => dead.has(key));
    };
    const inlineLines = new Map(parsed.inline.map((node) => [node.path, node.line]));
    const dropInline = (path) => {
        if (!underAllDead(path) || !inlineLines.has(path)) return false;
        drop.add(inlineLines.get(path));
        return true;
    };

    for (const key of dead) {
        const leaf = leafByKey.get(key);
        if (leaf) {
            if (leaf.inline) {
                if (dropInline(leaf.path)) continue;
                skipped.push(key);
                continue;
            }
            if (leaf.opaque) {
                for (let index = leaf.startLine ?? leaf.line; index <= leaf.line; index += 1) drop.add(index);
                continue;
            }
            drop.add(leaf.line);
            continue;
        }
        if (deadObjects.some((object) => key.startsWith(`${object.path}.`))) continue;
        // 键可能是某个内联成员里的子键：只有那个内联成员整棵都死，才删这一行
        const inlineAncestor = parsed.inline.find((node) => key.startsWith(`${node.path}.`));
        if (inlineAncestor && dropInline(inlineAncestor.path)) continue;
        skipped.push(key);
    }

    let kept = parsed.lines.filter((_, index) => !drop.has(index));

    // ③ 删空了对象：整块删，反复直到没有空对象
    for (let pass = 0; pass < 50; pass += 1) {
        const reparsed = parseLocaleText(kept.join('\n'));
        const empty = reparsed.objects.filter((object) => (
            !reparsed.leaves.some((leaf) => leaf.parent === object.path)
      && !reparsed.objects.some((child) => child.parent === object.path)
        ));
        if (!empty.length) break;
        const lines = new Set();
        for (const object of empty) {
            for (let index = object.startLine; index <= object.endLine; index += 1) lines.add(index);
        }
        kept = kept.filter((_, index) => !lines.has(index));
    }

    // ④ 逗号规整：每个对象里，最后一个成员不带尾逗号，其余都带
    for (let pass = 0; pass < 3; pass += 1) {
        const reparsed = parseLocaleText(kept.join('\n'));
        const memberLine = (node) => (node.endLine ?? node.line);
        const byParent = new Map();
        for (const leaf of reparsed.leaves) {
            if (!byParent.has(leaf.parent)) byParent.set(leaf.parent, []);
            byParent.get(leaf.parent).push(leaf);
        }
        for (const object of reparsed.objects) {
            if (!byParent.has(object.parent)) byParent.set(object.parent, []);
            byParent.get(object.parent).push(object);
        }
        const fixes = [];
        for (const [parent, members] of byParent) {
            const sorted = [...members].sort((a, b) => memberLine(a) - memberLine(b));
            sorted.forEach((member, index) => {
                const lineIndex = memberLine(member);
                const isLast = index === sorted.length - 1;
                const line = kept[lineIndex];
                if (line === undefined) return;
                const hasComma = /,\s*$/.test(line);
                if (isLast && hasComma) fixes.push([lineIndex, line.replace(/,\s*$/, '')]);
                if (!isLast && !hasComma) fixes.push([lineIndex, `${line},`]);
            });
            void parent;
        }
        for (const [lineIndex, next] of fixes) kept[lineIndex] = next;
        if (!fixes.length) break;
    }

    return { text: kept.join('\n'), skipped: skipped.sort(), inline: parsed.inline };
};

if (has('--prune')) {
    const dryRun = has('--dry-run');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(REPO, '.tmp', `i18n-backup-${stamp}`);
    mkdirSync(backupDir, { recursive: true });

    let totalRemoved = 0;
    const report = {};
    for (const [name, file] of Object.entries(LOCALE_FILES)) {
        const original = readFileSync(file, 'utf8');
        copyFileSync(file, path.join(backupDir, `${name}.ts`));

        const dead = prunable
            .map((row) => row.key)
            .filter((key) => locales[name].has(key) || locales[name].has(key.replace(PLURAL_SUFFIX, '')));
        // 复数变体：只展开这个 locale 里真实存在的后缀（中文/印尼语常常只有 base）
        const expanded = new Set();
        for (const key of dead) {
            const suffixes = ['_zero', '_one', '_two', '_few', '_many', '_other']
                .filter((suffix) => locales[name].has(`${key}${suffix}`));
            if (!suffixes.length) expanded.add(key);
            for (const suffix of suffixes) expanded.add(`${key}${suffix}`);
        }

        const { text, skipped, inline } = pruneText(original, expanded, [...locales[name].keys()]);
        if (dryRun) {
            const dryFile = path.join(backupDir, `pruned-${name}.ts`);
            writeFileSync(dryFile, text, 'utf8');
            void dryFile;
        } else {
            writeFileSync(file, text, 'utf8');
        }

        const target = dryRun ? path.join(backupDir, `pruned-${name}.ts`) : file;
        const after = flatten((await import(`file://${target.replace(/\\/g, '/')}?t=${Date.now()}`)).default);
        const expected = new Set([...locales[name].keys()]);
        for (const key of expanded) expected.delete(key);
        const stillThere = [...expected].filter((key) => !after.has(key));
        const unexpected = [...after.keys()].filter((key) => !locales[name].has(key));

        report[name] = {
            before: locales[name].size,
            after: after.size,
            removed: locales[name].size - after.size,
            keptEverythingElse: stillThere.length === 0,
            lostByMistake: stillThere.slice(0, 10),
            added: unexpected.length,
            skipped,
            inline,
        };
        totalRemoved += report[name].removed;
    }

    console.log(`\n${dryRun ? '【dry-run】' : ''}已删除死键 ${totalRemoved} 条（备份在 ${path.relative(REPO, backupDir)}）`);
    for (const [name, row] of Object.entries(report)) {
        console.log(`  ${name}: ${row.before} → ${row.after}（−${row.removed}）` +
      `${row.keptEverythingElse ? '' : `  ⚠ 误删 ${row.keptEverythingElse ? '' : row.lostByMistake.join(', ')}`}` +
      `${row.added ? `  ⚠ 多出 ${row.added} 条` : ''}` +
      `${row.skipped.length ? `  跳过 ${row.skipped.length} 条（父级是内联对象）` : ''}`);
        if (row.skipped.length) console.log(`      跳过清单：${row.skipped.slice(0, 10).join(', ')}${row.skipped.length > 10 ? ' …' : ''}`);
    }
    if (Object.values(report).some((row) => !row.keptEverythingElse || row.added)) process.exitCode = 1;
}

if (has('--check') && prunable.length) process.exitCode = 1;
