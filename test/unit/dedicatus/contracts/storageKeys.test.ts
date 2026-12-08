import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../../../dev/dedicatus/storageKeys.mjs';
import { scanRetiredStorageKeys, scanStorageKeys } from '../../../../dev/dedicatus/storageKeys/scanStorageKeys.mjs';

// test/unit/dedicatus/contracts/storageKeys.test.ts
// D507：持久化的键（渲染进程、平台会话、主进程 electron-store）都登记在 dev/dedicatus/storageKeys.mjs。
// 已经发布的键不改名、不删（改名只会让用户的设置或登录静默丢失）；新键追加进登记表，diff 里看得见。
// D501（src/stores 与 tuning.ts 的键快照，storeContract.test.ts）管经 helper 拼出来的 store 键。

const ROOT = path.resolve(__dirname, '../../../..');

describe('D507 every persisted key is registered', () => {
    const current = scanStorageKeys(ROOT);
    const retiredOnly = scanRetiredStorageKeys(ROOT);

    it('reads the keys, so the patterns still match something', () => {
        expect(current.some(key => key.startsWith('web:'))).toBe(true);
        expect(current.some(key => key.startsWith('main:'))).toBe(true);
        expect(current.length).toBeGreaterThan(250);
        // 这几个键是经各文件同名的常量（SESSION_KEY、STORAGE_KEY）或本地包装（storage()?.getItem、useOneTimeHint）读写的
        expect(current).toEqual(expect.arrayContaining([
            'main:AI_PROVIDER',
            'main:WINDOW_BOUNDS',
            'web:lyric_timeline_offsets',
            'web:folia_recent_plays',
        ]));
    });

    it('still uses every registered key under the same name', () => {
        const now = new Set([...current, ...retiredOnly]);
        // 只剩清理调用的已发布键（i18nextLng、歌词字体回退名单）仍算在用：它们由库或 helper 读写
        expect(STORAGE_KEYS.filter(key => !now.has(key)), 'D507：已发布的键不改名、不删；确要废弃，做好迁移后再从登记表删掉').toEqual([]);
    });

    it('registers every key in use', () => {
        const registered = new Set(STORAGE_KEYS);
        expect(current.filter(key => !registered.has(key)), 'D507：新键追加进 dev/dedicatus/storageKeys.mjs').toEqual([]);
    });
});

describe('D507 scanner resolves constants per file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'd507-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const write = (file: string, text: string) => {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), text);
    };
    write('electron/a/session.cjs', "const SESSION_KEY = 'A_SESSION';\nstore.get(SESSION_KEY);\n");
    write('electron/b/session.cjs', "const SESSION_KEY = 'B_SESSION';\nstore.set(SESSION_KEY, 1);\n");
    write('src/keys.ts', "export const SHARED_KEY = 'shared_key';\nexport const PREFIX = 'pre:';\n");
    write('src/use.ts', "import { SHARED_KEY as KEY, PREFIX } from './keys';\nlocalStorage.getItem(KEY);\nstorage()?.setItem(PREFIX + id, '1');\n");
    write('src/other.ts', "const SHARED_KEY = 'other_value';\n");
    write('src/settings.ts', "await window.electron?.saveSettings?.('CLOSE_TO_TRAY', true);\nwindow.electron.saveSettings(FLAG_KEY, 1);\nconst FLAG_KEY = 'SOME_FLAG';\n");
    write('src/legacy.ts', "const CURRENT_KEY = 'current_key';\nconst LEGACY_KEY = 'legacy_key';\nfor (const key of [CURRENT_KEY, LEGACY_KEY]) {\n  localStorage.getItem(key);\n}\n");
    write('src/retired.ts', "removeStoredKey('retired_key');\nlocalStorage.removeItem('also_retired_key');\n");

    it('keeps both keys when two files define the same constant name', () => {
        expect(scanStorageKeys(dir)).toEqual(expect.arrayContaining(['main:A_SESSION', 'main:B_SESSION']));
    });

    it('follows a renamed relative import, and a constant plus a variable becomes a prefix', () => {
        expect(scanStorageKeys(dir)).toEqual(expect.arrayContaining(['web:shared_key', 'web:pre:*']));
    });

    // 只读迁移常把当前键与上一版键放进同一个数组循环读写：两个都算在用的键
    it('expands a key variable bound to a list of constants', () => {
        expect(scanStorageKeys(dir)).toEqual(expect.arrayContaining(['web:current_key', 'web:legacy_key']));
    });

    // 退役的键只剩清理调用：它不是「在用的键」，否则登记表里永远删不掉它
    it('does not count a key that is only removed', () => {
        const keys = scanStorageKeys(dir);
        expect(keys).not.toContain('web:retired_key');
        expect(keys).not.toContain('web:also_retired_key');
    });

    // 主进程那边是通用的 store.set(key, value)，键名只在渲染进程的 saveSettings 调用里（#668 演习）
    it('reads the main-process keys the renderer writes through saveSettings', () => {
        expect(scanStorageKeys(dir)).toEqual(expect.arrayContaining(['main:CLOSE_TO_TRAY', 'main:SOME_FLAG']));
    });

    // 小包装把键当第一个参数传进来，存储调用那一行只有形参名：键的常量在调用点（听写窗口的两个偏好就这么写的）
    write('src/window.ts', [
        "const SINGLE_WINDOW_KEY = 'single_window';",
        'const readWindow = (key, fallback) => {',
        '    try { return window.localStorage.getItem(key) ?? fallback; } catch { return fallback; }',
        '};',
        "export const readSingle = () => readWindow(SINGLE_WINDOW_KEY, 'standard');",
    ].join('\n'));

    it('follows a key through a local wrapper that takes it as an argument', () => {
        expect(scanStorageKeys(dir)).toEqual(expect.arrayContaining(['web:single_window']));
    });
});
