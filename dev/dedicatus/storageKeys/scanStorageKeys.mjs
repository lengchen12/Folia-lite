import fs from 'node:fs';
import path from 'node:path';
// dev/dedicatus/storageKeys/scanStorageKeys.mjs
// 读出仓库里持久化的键（D507）：渲染进程的 localStorage / sessionStorage（含 `storage()?.getItem` 这类本地包装）、
// storagePrimitives、providerStorage、useOneTimeHint，主进程 electron-store 的 store.get / set / delete / has，
// 以及渲染进程经 saveSettings 写进主进程的键。
// 按文本扫描：键是字符串字面量，或者 `const NAME = '字面量'` 定义的常量。常量先认本文件的定义，
// 再认从相对路径导入的那个文件的定义，最后才认全仓唯一的同名定义（同名不同值的常量各文件都有：SESSION_KEY、STORAGE_KEY）。
// 模板字符串、`NAME + 变量` 只记到变化部分之前的前缀，写成 `前缀*`。
// 认不出的（变量拼的键、函数返回的键）不记。src/stores 和 tuning 经 helper 拼出来的键由 D501（storeContract 快照）管。

const SOURCE = /\.(ts|tsx|js|mjs|cjs)$/;
const SKIP = /(^|\/)(node_modules|dist|release)\/|\.test\.|\.spec\.|\.d\.ts$/;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.js', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js'];

const listFiles = (root, dir) => {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) return [];
    return fs.readdirSync(full, { withFileTypes: true }).flatMap(entry => {
        const relative = path.posix.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listFiles(root, relative);
        return SOURCE.test(entry.name) && !SKIP.test(relative) ? [relative] : [];
    });
};

/** 本文件 `const NAME = '字面量'` 的定义。 */
const ownConstants = text => {
    const values = new Map();
    for (const match of text.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*(['"])([^'"]+)\2/g)) {
        if (!values.has(match[1])) values.set(match[1], match[3]);
    }
    return values;
};

/** 本文件从相对路径导入的名字 → { from: 那个文件, name: 它在那边的名字 }（ES 的具名导入和 CJS 的解构 require）。 */
const importedNames = (root, file, text) => {
    const names = new Map();
    const add = (list, specifier) => {
        if (!specifier.startsWith('.')) return;
        const base = path.posix.join(path.posix.dirname(file), specifier);
        const from = RESOLVE_SUFFIXES.map(suffix => base + suffix).find(candidate => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile());
        if (!from) return;
        for (const part of list.split(',')) {
            const [original, local = original] = part.replace(/\btype\s+/, '').split(/\s+as\s+|\s*:\s*/).map(name => name.trim());
            if (original) names.set(local, { from, name: original });
        }
    };
    for (const match of text.matchAll(/\bimport\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) add(match[1], match[2]);
    for (const match of text.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) add(match[1], match[2]);
    return names;
};

/**
 * 常量的解析器：本文件 → 导入来源 → 全仓唯一。
 * @returns {(file: string, name: string) => string | null}
 */
const constantResolver = (root, files) => {
    const texts = new Map(files.map(file => [file, fs.readFileSync(path.join(root, file), 'utf8')]));
    const own = new Map([...texts].map(([file, text]) => [file, ownConstants(text)]));
    const imports = new Map([...texts].map(([file, text]) => [file, importedNames(root, file, text)]));
    const unique = new Map();
    const conflicted = new Set();
    for (const values of own.values()) {
        for (const [name, value] of values) {
            if (unique.has(name) && unique.get(name) !== value) conflicted.add(name);
            unique.set(name, value);
        }
    }
    for (const name of conflicted) unique.delete(name);
    const resolve = (file, name, seen = new Set()) => {
        if (seen.has(`${file}#${name}`)) return null;
        seen.add(`${file}#${name}`);
        const local = own.get(file)?.get(name);
        if (local !== undefined) return local;
        const imported = imports.get(file)?.get(name);
        if (imported && own.has(imported.from)) return resolve(imported.from, imported.name, seen);
        return unique.get(name) ?? null;
    };
    return { texts, resolve };
};

/** 一个键参数的写法 → 键（或 `前缀*`）；认不出返回 null。 */
const keyOf = (raw, file, resolve) => {
    const text = raw.trim();
    const literal = /^(['"])([^'"]*)\1$/.exec(text);
    if (literal) return literal[2];
    const template = /^`([^`$]*)(\$\{)?/.exec(text);
    if (template) return template[2] ? `${template[1]}*` : template[1];
    if (/^[A-Za-z_$][\w$]*$/.test(text)) return resolve(file, text);
    const prefixed = /^([A-Za-z_$][\w$]*)\s*\+/.exec(text);
    if (prefixed) {
        const prefix = resolve(file, prefixed[1]);
        return prefix === null ? null : `${prefix}*`;
    }
    return null;
};

/**
 * `for (const key of [CURRENT_KEY, LEGACY_KEY]) { localStorage.getItem(key) }`：循环变量既不是字面量、也不是
 * 能解析出值的常量名，但数组里每一项都是。旧存档的只读迁移常这么写（同一段代码处理当前键与上一版键）。
 * @returns {Map<string, string[]>} 循环变量名 → 数组里的各项原文
 */
const loopKeyLists = text => {
    const lists = new Map();
    for (const match of text.matchAll(/\bfor\s*\(\s*(?:const|let|var)\s+(\w+)\s+of\s+\[([^\]]*)\]\s*\)/g)) {
        if (lists.has(match[1])) continue;
        lists.set(match[1], match[2].split(',').filter(part => part.trim()));
    }
    return lists;
};

/** 函数体：从 `{` 开始按花括号配对取到对应的 `}`（只处理带花括号的写法，键包装都这么写）。 */
const bracedBody = (text, start) => {
    const open = text.indexOf('{', start);
    if (open === -1) return null;
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') {
            depth -= 1;
            if (depth === 0) return text.slice(open + 1, i);
        }
    }
    return null;
};

/** 形参表 → 名字（去掉类型与默认值）。 */
const parameterNames = params => params
    .split(',')
    .map(part => part.split(/[:=]/)[0].trim().replace(/^\.\.\./, ''))
    .filter(name => /^[A-Za-z_$][\w$]*$/.test(name));

/**
 * 把存储键当参数传进来的本地包装：`const readWindow = (key, fallback) => { localStorage.getItem(key) }`，
 * 调用点写 `readWindow(SINGLE_WINDOW_KEY, 'standard')`。存储调用那一行只有形参名，键的常量在调用点，
 * 单看那一行认不出来（2026-12-04：听写窗口的两个偏好就是这么丢的）。
 * @returns {Map<string, number>} 包装函数名 → 第几个参数是键
 */
const keyWrappers = text => {
    const wrappers = new Map();
    const declarations = [
        /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(([^)]*)\)\s*(?::[^=]+)?=>/g,
        /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g,
    ];
    for (const pattern of declarations) {
        for (const match of text.matchAll(pattern)) {
            const body = bracedBody(text, match.index + match[0].length);
            if (!body) continue;
            const names = parameterNames(match[2]);
            for (const [index, name] of names.entries()) {
                if (wrappers.has(match[1])) break;
                const usedAsKey = RENDERER_READ_WRITE_CALLS.some(call => {
                    for (const hit of body.matchAll(call)) {
                        if (hit[1].trim() === name) return true;
                    }
                    return false;
                });
                if (usedAsKey) wrappers.set(match[1], index);
            }
        }
    }
    return wrappers;
};

/** 调用点第 index 个实参的原文（按顶层逗号切，跳过括号与字符串里的逗号）。 */
const argumentAt = (text, openIndex, index) => {
    const args = [];
    let depth = 0;
    let start = openIndex + 1;
    let quote = '';
    for (let i = openIndex + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (ch === quote && text[i - 1] !== '\\') quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            continue;
        }
        if ('([{'.includes(ch)) depth += 1;
        else if (')]}'.includes(ch)) {
            if (depth === 0) {
                args.push(text.slice(start, i));
                break;
            }
            depth -= 1;
        } else if (ch === ',' && depth === 0) {
            args.push(text.slice(start, i));
            start = i + 1;
        }
    }
    return args[index];
};

/** 一个键参数的写法 → 零到多个键（循环变量会展开成数组里的每一项）。 */
const keysOf = (raw, file, resolve, loops) => {
    const key = keyOf(raw, file, resolve);
    if (key) return [key];
    const name = raw.trim();
    if (!/^[A-Za-z_$][\w$]*$/.test(name) || !loops.has(name)) return [];
    return loops.get(name).map(part => keyOf(part, file, resolve)).filter(Boolean);
};

const RENDERER_READ_WRITE_CALLS = [
    // 键在第一个参数。`storage()?.getItem`、`storage.getItem` 是各文件对 localStorage 的本地包装。
    /\b(?:localStorage|sessionStorage|storage(?:\(\))?)\??\.(?:getItem|setItem)\(\s*([^,)]+)/g,
    /\b(?:getStoredBoolean|setStoredBoolean|getStoredString|setStoredString|getStoredJson|setStoredJson|useOneTimeHint)\(\s*([^,)]+)/g,
];
/**
 * 只删不读写的调用：退役一个键时会清掉存量值（`removeStoredKey(旧键)`）。
 * 这种键不是「在用的键」——否则登记表里永远删不掉它，迁移就没法落地（D507 的「做好迁移后再删掉」）。
 */
const RENDERER_REMOVAL_CALLS = [
    /\b(?:localStorage|sessionStorage|storage(?:\(\))?)\??\.removeItem\(\s*([^,)]+)/g,
    /\bremoveStoredKey\(\s*([^,)]+)/g,
];
/** providerStorage：键是“平台:键”。 */
const PROVIDER_CALL = /\b(?:readProviderSessionValue|writeProviderSessionValue|removeProviderSessionValue)\(\s*([^,)]+),\s*([^,)]+)/g;
/**
 * 渲染进程经 `window.electron.saveSettings(键, 值)` 写进主进程 electron-store 的键：主进程那边是通用的
 * `store.set(key, value)`，扫不出键名，只能在这里认（2026-11-08 演习：#668 直接读已有的 STAGE_MODE_SOURCE 被当成新键）。
 */
const MAIN_FROM_RENDERER_CALL = /\bsaveSettings\??\.?\(\s*([^,)]+)/g;
const MAIN_CALL = /\bstore\.(?:get|set|delete|has)\(\s*([^,)]+)/g;
/** 键的读写本身就在这些文件里（参数是变量），不当成键的出处。 */
const HELPER_FILES = new Set(['src/stores/storagePrimitives.ts', 'src/services/onlineMusic/providerStorage.ts', 'src/hooks/useOneTimeHint.ts']);

/**
 * @returns {{ keys: string[], retiredOnly: string[] }} keys 是读写的键；retiredOnly 是只剩删除调用的键
 * （排在 keys 之后的、`web:` 前缀的退役候选）。
 */
function scan(root) {
    const rendererFiles = ['src', 'shared'].flatMap(dir => listFiles(root, dir));
    const mainFiles = listFiles(root, 'electron');
    const { texts, resolve } = constantResolver(root, [...rendererFiles, ...mainFiles]);
    const keys = new Set();
    const removed = new Set();
    for (const file of rendererFiles) {
        if (HELPER_FILES.has(file)) continue;
        const text = texts.get(file);
        const loops = loopKeyLists(text);
        for (const pattern of RENDERER_READ_WRITE_CALLS) {
            for (const match of text.matchAll(pattern)) {
                for (const key of keysOf(match[1], file, resolve, loops)) keys.add(`web:${key}`);
            }
        }
        for (const pattern of RENDERER_REMOVAL_CALLS) {
            for (const match of text.matchAll(pattern)) {
                for (const key of keysOf(match[1], file, resolve, loops)) removed.add(`web:${key}`);
            }
        }
        for (const match of text.matchAll(PROVIDER_CALL)) {
            const provider = keyOf(match[1], file, resolve);
            const key = keyOf(match[2], file, resolve);
            if (provider && key) keys.add(`provider:${provider}:${key}`);
        }
        for (const match of text.matchAll(MAIN_FROM_RENDERER_CALL)) {
            const key = keyOf(match[1], file, resolve);
            if (key) keys.add(`main:${key}`);
        }
        // 键经本地包装传进去的：在调用点把实参解析成键（形参那一行只有变量名）。
        for (const [name, index] of keyWrappers(text)) {
            for (const hit of text.matchAll(new RegExp(`\\b${name}\\(`, 'g'))) {
                const argument = argumentAt(text, hit.index + hit[0].length - 1, index);
                if (argument === undefined) continue;
                for (const key of keysOf(argument, file, resolve, loops)) keys.add(`web:${key}`);
            }
        }
    }
    for (const file of mainFiles) {
        for (const match of texts.get(file).matchAll(MAIN_CALL)) {
            const key = keyOf(match[1], file, resolve);
            if (key) keys.add(`main:${key}`);
        }
    }
    return {
        keys: [...keys].sort(),
        retiredOnly: [...removed].filter(key => !keys.has(key)).sort(),
    };
}

/**
 * @returns {string[]} 排好序的键，写成 `web:键`、`provider:平台:键`、`main:键`
 */
export function scanStorageKeys(root) {
    return scan(root).keys;
}

/**
 * 只剩删除调用、没有任何读写的键：退役迁移留下的清理目标。
 * 注意登记表里已发布的键可能在这里（`i18nextLng` 由 i18next 自己写，本仓只清），它们仍算在用。
 * @returns {string[]}
 */
export function scanRetiredStorageKeys(root) {
    return scan(root).retiredOnly;
}

/** store 里常见的本地包装：`readStored(KEY)`、`writeStored(KEY, …)`、`readStoredFlag(KEY)`。 */
const STORE_HELPER_CALL = /\b(?:readStored\w*|writeStored\w*)\(\s*([^,)]+)/g;

/**
 * 几个文件各自读写的 localStorage 键（D511 用：外观 store 的持久化字段）。除了 scanStorageKeys 认的写法，
 * 还认 store 文件里的本地包装（readStored / writeStored），以及文件里定义的 `const …KEY… = '字面量'`。
 * @returns {Map<string, string[]>} 文件 → 排好序的键
 */
export function storageKeysInFiles(root, files) {
    const all = [...['src', 'shared'].flatMap(dir => listFiles(root, dir)), ...listFiles(root, 'electron')];
    const { texts, resolve } = constantResolver(root, all);
    return new Map(files.map(file => {
        const text = texts.get(file) ?? '';
        const keys = new Set();
        const loops = loopKeyLists(text);
        for (const pattern of [...RENDERER_READ_WRITE_CALLS, ...RENDERER_REMOVAL_CALLS, STORE_HELPER_CALL]) {
            for (const match of text.matchAll(pattern)) {
                for (const key of keysOf(match[1], file, resolve, loops)) keys.add(key);
            }
        }
        for (const match of text.matchAll(/\bconst\s+[A-Z0-9_]*KEY[A-Z0-9_]*\s*=\s*(['"])([^'"]+)\1/g)) keys.add(match[2]);
        return [file, [...keys].sort()];
    }));
}
