import { afterEach, describe, expect, it } from 'vitest';
import '@/library/registry';
import {
    BRAVAIS_LIBRARY_SUITE_ID,
    isBravaisLibraryActive,
    isBravaisLibrarySuite,
} from '@/library/app/bravaisLibraryActive';
import { useLibrarySuiteStore } from '@/library/core/suite/useLibrarySuiteStore';

// test/unit/library/app/bravaisLibraryActive.test.ts
// 「当前是 bravais」的共享谓词：透光设置分区与两条命令都用它。离线版只有 bravais 一套库界面，
// 所以它对任何存储值（含 grid / tui / 未知 id）都生效为真——这正是「只剩卡片墙」的直接后果。

afterEach(() => {
    useLibrarySuiteStore.setState({ suite: 'bravais' });
});

describe('isBravaisLibrarySuite', () => {
    it('matches only the bravais id', () => {
        expect(BRAVAIS_LIBRARY_SUITE_ID).toBe('bravais');
        expect(isBravaisLibrarySuite('bravais')).toBe(true);
        for (const other of ['grid', 'tui', 'Bravais', '']) expect(isBravaisLibrarySuite(other)).toBe(false);
    });
});

describe('isBravaisLibraryActive with the real registry', () => {
    it('is true for bravais and for any stale id that now resolves to it', () => {
        useLibrarySuiteStore.setState({ suite: 'bravais' });
        expect(isBravaisLibraryActive()).toBe(true);
        // 旧存档里存的 grid / tui 现在都生效为 bravais。
        for (const stale of ['grid', 'tui', 'retired']) {
            useLibrarySuiteStore.setState({ suite: stale });
            expect(isBravaisLibraryActive(), stale).toBe(true);
        }
    });
});
