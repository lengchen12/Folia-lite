import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import {
    cycleIndex,
    homeScanPercent,
    isHomeImportBusy,
    resolveHomeDirectoryKey,
    resolveHomeHiddenScope,
    resolveHomeTabs,
    resolveLocalUnavailableReason,
    translateHomeMessage,
    translateHomeTabs,
} from '@/library/core/home/homeSources';
import type { LibraryHomeTab } from '@/library/core/home/homeModel.contract';

// test/unit/library/core/homeSources.test.ts
// 首页来源与页签（纯规则）：离线版只剩本地一个来源，测试页签、可用性原因、
// 文案翻译、目录会话 key、导入的「忙」与扫描百分比。

const t = ((key: string, values?: Record<string, unknown>) => (
    values ? `${key}(${Object.entries(values).map(([name, value]) => `${name}=${String(value)}`).join(',')})` : key
)) as unknown as TFunction;

const supported = { supported: true, reason: null } as const;
const unsupported = (reason: 'insecure-http' | 'file-system-api-unavailable') => ({ supported: false, reason });

const tabsFor = (patch: Partial<Parameters<typeof resolveHomeTabs>[0]> = {}) => resolveHomeTabs({
    localAvailability: supported,
    ...patch,
});

describe('home tabs', () => {
    it('offers local alone', () => {
        expect(tabsFor().map(tab => tab.key)).toEqual(['local']);
    });

    it('marks local unusable with the reason instead of dropping it', () => {
        const [local] = tabsFor({ localAvailability: unsupported('insecure-http') });
        expect(local.key).toBe('local');
        expect(local.disabledReason).toEqual({ key: 'localMusic.insecureHttpDisabled' });
    });
});

describe('local availability reason', () => {
    it('has no reason when supported', () => {
        expect(resolveLocalUnavailableReason(supported)).toBeUndefined();
    });

    it('names the insecure context', () => {
        expect(resolveLocalUnavailableReason(unsupported('insecure-http'))).toEqual({ key: 'localMusic.insecureHttpDisabled' });
    });

    it('names a missing file system API', () => {
        expect(resolveLocalUnavailableReason(unsupported('file-system-api-unavailable'))).toEqual({ key: 'localMusic.importNotSupported' });
    });
});

describe('translating tabs', () => {
    it('falls back when the translation is empty', () => {
        expect(translateHomeMessage(t, { key: 'localMusic.folder', fallback: 'Local' })).toBe('localMusic.folder');
        const empty = ((() => '') as unknown) as TFunction;
        expect(translateHomeMessage(empty, { key: 'localMusic.folder', fallback: 'Local' })).toBe('Local');
    });

    it('passes values through', () => {
        expect(translateHomeMessage(t, { key: 'localMusic.trackCount', values: { count: 3 } })).toBe('localMusic.trackCount(count=3)');
    });

    it('translates both the label and the disabled reason', () => {
        const tabs: LibraryHomeTab[] = [
            { key: 'local', label: { key: 'localMusic.folder' }, disabledReason: { key: 'localMusic.importNotSupported' } },
        ];
        expect(translateHomeTabs(tabs, t)).toEqual([
            { key: 'local', label: 'localMusic.folder', disabledReason: 'localMusic.importNotSupported' },
        ]);
    });
});

describe('cycling tabs', () => {
    const items = ['a', 'b', 'c'];

    it('wraps forward and backward', () => {
        expect(cycleIndex(items, 2, 1, () => true)).toBe(0);
        expect(cycleIndex(items, 0, -1, () => true)).toBe(2);
    });

    it('skips disabled entries', () => {
        expect(cycleIndex(items, 0, 1, item => item !== 'b')).toBe(2);
    });

    it('starts at the first enabled entry when the current one is unknown', () => {
        expect(cycleIndex(items, -1, 1, item => item === 'b')).toBe(1);
        expect(cycleIndex(items, -1, -1, item => item === 'b')).toBe(1);
    });

    it('reports -1 when nothing is enabled', () => {
        expect(cycleIndex(items, 0, 1, () => false)).toBe(-1);
    });
});

describe('import busy state', () => {
    const idle = { importingFolder: false, refreshingFolders: false, importingPlaylist: false, scan: null };

    it('is idle when nothing runs', () => {
        expect(isHomeImportBusy(idle)).toBe(false);
    });

    it('counts every import as busy', () => {
        expect(isHomeImportBusy({ ...idle, importingFolder: true })).toBe(true);
        expect(isHomeImportBusy({ ...idle, refreshingFolders: true })).toBe(true);
        expect(isHomeImportBusy({ ...idle, importingPlaylist: true })).toBe(true);
    });

    it('counts a running scan as busy', () => {
        expect(isHomeImportBusy({ ...idle, scan: { active: true, folderName: 'Music', totalSongs: 10, completedSongs: 2 } })).toBe(true);
    });
});

describe('scan percent', () => {
    it('is zero without a scan', () => {
        expect(homeScanPercent(null)).toBe(0);
        expect(homeScanPercent({ active: true, folderName: 'Music', totalSongs: 0, completedSongs: 0 })).toBe(0);
    });

    it('rounds and never exceeds 100', () => {
        expect(homeScanPercent({ active: true, folderName: 'Music', totalSongs: 3, completedSongs: 1 })).toBe(33);
        expect(homeScanPercent({ active: true, folderName: 'Music', totalSongs: 10, completedSongs: 12 })).toBe(100);
    });
});

describe('directory session key', () => {
    it('keys the local directory by its section', () => {
        expect(resolveHomeDirectoryKey({ localSection: 'albums' })).toBe('home:local:albums');
        expect(resolveHomeDirectoryKey({ localSection: 'folders' })).toBe('home:local:folders');
    });
});

describe('hidden scope', () => {
    it('scopes hidden items to the local source', () => {
        expect(resolveHomeHiddenScope()).toBe('local');
    });
});
