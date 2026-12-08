import { describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_LIBRARY_SUITE_ID,
    forgetLibraryLayouts,
    getLibrarySuite,
    hasLibrarySuite,
    listLibrarySuiteOverlays,
    listLibrarySuites,
    resolveLibraryStage,
    resolveLibrarySurface,
    resolveLibrarySurfaceActions,
} from '@/library/registry';
import { LIBRARY_SURFACE_IDS, LIBRARY_ACTION_IDS, LIBRARY_ARTIST_ACTION_IDS, LIBRARY_HOME_ACTION_IDS } from '@/library/core/suite/librarySuites';

// test/unit/library/registry.test.ts
// 真实的 suite 注册表（eager glob 发现 suites/*/entry.ts）。离线版只剩 bravais 一套库界面，
// 所以这里只验证「找到 bravais、它是默认、未知 id 回落到它、各层动作声明齐全」；
// 多套 suite 的合并与回退规则由 core/librarySuites.test.ts 用假清单覆盖。

describe('library suite registry', () => {
    it('discovers bravais as the only suite and the default', () => {
        expect(listLibrarySuites().map(suite => suite.id)).toEqual(['bravais']);
        expect(DEFAULT_LIBRARY_SUITE_ID).toBe('bravais');
        expect(hasLibrarySuite('bravais')).toBe(true);
        expect(hasLibrarySuite('grid')).toBe(false);
        expect(hasLibrarySuite('tui')).toBe(false);
        expect(getLibrarySuite('bravais')?.labelKey).toBe('libraryBravais.suiteName');
    });

    it('declares the three surfaces offline still has, and no account surface', () => {
        expect(LIBRARY_SURFACE_IDS).toEqual(['home', 'collection', 'artist']);
        const bravais = getLibrarySuite('bravais');
        for (const surface of LIBRARY_SURFACE_IDS) {
            expect(bravais?.surfaces[surface]).toBeDefined();
            expect(resolveLibrarySurface(surface, 'bravais')).toMatchObject({ suiteId: 'bravais', isFallback: false });
        }
        expect(Object.keys(bravais!.surfaces).sort()).toEqual(['artist', 'collection', 'home']);
    });

    it('answers every unknown suite id with bravais, without allocating new results', () => {
        const defaultSurface = resolveLibrarySurface('collection', DEFAULT_LIBRARY_SUITE_ID);
        for (let index = 0; index < 1000; index += 1) {
            const unknownSurface = resolveLibrarySurface('collection', `unknown-suite-${index}`);
            expect(unknownSurface).toBe(defaultSurface);
            expect(unknownSurface.isFallback).toBe(false);
        }
        // 未知 id 回退 bravais，而 bravais 有 stage：回退时生效的就是它的。
        expect(resolveLibraryStage('nope')?.suiteId).toBe('bravais');
    });

    it('declares every action of each surface itself (no fallback left)', () => {
        expect([...resolveLibrarySurfaceActions('home', 'bravais').actions].sort()).toEqual([...LIBRARY_HOME_ACTION_IDS].sort());
        expect([...resolveLibrarySurfaceActions('collection', 'bravais').actions].sort()).toEqual([...LIBRARY_ACTION_IDS].sort());
        expect(resolveLibrarySurfaceActions('collection', 'bravais').extraActions).toEqual([]);
        expect([...resolveLibrarySurfaceActions('artist', 'bravais').actions].sort()).toEqual([...LIBRARY_ARTIST_ACTION_IDS].sort());
    });

    it('hands out stable results so the host can pass them as props', () => {
        expect(resolveLibrarySurface('collection', 'bravais')).toBe(resolveLibrarySurface('collection', 'bravais'));
        expect(resolveLibrarySurfaceActions('home', 'bravais')).toBe(resolveLibrarySurfaceActions('home', 'bravais'));
    });

    it('forgets one layer of bravais layout records and leaves the others', () => {
        const values = new Map<string, string>();
        vi.stubGlobal('sessionStorage', {
            getItem: (name: string) => values.get(name) ?? null,
            setItem: (name: string, value: string) => { values.set(name, value); },
            removeItem: (name: string) => { values.delete(name); },
            clear: () => values.clear(),
        });
        const key = 'local:folder:1';
        sessionStorage.setItem(`folia_bravais_layout:v1:${key}`, '{}');
        sessionStorage.setItem('folia_bravais_layout:v1:local:folder:2', '{}');
        expect(getLibrarySuite('bravais')?.layout?.forget).toBeTypeOf('function');

        forgetLibraryLayouts(key);
        expect(sessionStorage.getItem(`folia_bravais_layout:v1:${key}`)).toBeNull();
        expect(sessionStorage.getItem('folia_bravais_layout:v1:local:folder:2')).toBe('{}');
        vi.unstubAllGlobals();
    });

    it('brings no transition overlay layer, and mounts the stage for bravais', () => {
        expect(listLibrarySuiteOverlays()).toEqual([]);
        expect(listLibrarySuites().filter(suite => suite.stage).map(suite => suite.id)).toEqual(['bravais']);
        expect(resolveLibraryStage('bravais')?.suiteId).toBe('bravais');
        expect(resolveLibraryStage('bravais')?.component).toBe(getLibrarySuite('bravais')?.stage);
    });
});
