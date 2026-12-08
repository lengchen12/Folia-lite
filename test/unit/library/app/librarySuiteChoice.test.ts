import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/library/registry';
import {
    chooseLibrarySuite,
    getActiveLibrarySuiteId,
    hasOnboardingLibrarySuiteChoice,
    LIBRARY_HOME_SESSION_KEY,
    listLibrarySuiteOptions,
    listOnboardingLibrarySuiteIds,
    pickOnboardingLibrarySuiteIds,
    resolveCurrentLibrarySessionKey,
} from '@/library/app/librarySuiteChoice';
import { switchLibrarySuite } from '@/library/app/switchLibrarySuite';
import { hasLibrarySuiteChoice, resolveActiveLibrarySuiteId } from '@/library/registry';
import { useLibrarySuiteStore } from '@/library/core/suite/useLibrarySuiteStore';
import { registerLibrarySessionFlush } from '@/library/core/shared/useLibraryBrowseSessionStore';
import { useCollectionNavigationStore } from '@/stores/useCollectionNavigationStore';

// test/unit/library/app/librarySuiteChoice.test.ts
// 离线版只剩 bravais 一套库界面：存储里的旧值（grid / tui / 任意 garbage）一律生效为 bravais，
// 没有「两套可选」的界面，切换等价于幂等写入。规则本身仍按「任意套数」实现，多套的行为在 core/librarySuites.test.ts。

const localCollection = (id: string) => ({
    source: 'local',
    id,
    name: `Folder ${id}`,
    type: 'playlist',
} as never);

let storage: Map<string, string>;

beforeEach(() => {
    storage = new Map();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
    });
    useCollectionNavigationStore.getState().clear();
});

afterEach(() => {
    vi.unstubAllGlobals();
    useLibrarySuiteStore.setState({ suite: 'bravais' });
    useCollectionNavigationStore.getState().clear();
});

describe('effective library suite', () => {
    it('resolves every stored id, including retired ones, to bravais', () => {
        for (const id of ['bravais', 'grid', 'tui', 'retired', 'renderer', '']) {
            expect(resolveActiveLibrarySuiteId(id)).toBe('bravais');
        }
        useLibrarySuiteStore.setState({ suite: 'grid' });
        expect(getActiveLibrarySuiteId()).toBe('bravais');
    });

    it('lists bravais as the only option, with a stable reference', () => {
        expect(listLibrarySuiteOptions()).toEqual([{ id: 'bravais', labelKey: 'libraryBravais.suiteName' }]);
        expect(listLibrarySuiteOptions()).toBe(listLibrarySuiteOptions());
    });
});

describe('switching suites', () => {
    it('treats choosing the suite already in effect as no choice: nothing flushed, nothing written', () => {
        useLibrarySuiteStore.setState({ suite: 'bravais' });
        const flush = vi.fn();
        const unregister = registerLibrarySessionFlush('home', flush);

        switchLibrarySuite('home', 'bravais');

        expect(flush).not.toHaveBeenCalled();
        expect(storage.has('library_suite')).toBe(false);
        unregister();
    });

    it('treats a stale id that already resolves to bravais as no choice either', () => {
        useLibrarySuiteStore.setState({ suite: 'grid' });
        const flush = vi.fn();
        const unregister = registerLibrarySessionFlush('home', flush);

        switchLibrarySuite('home', 'bravais');

        expect(flush).not.toHaveBeenCalled();
        expect(useLibrarySuiteStore.getState().suite).toBe('grid');
        expect(storage.has('library_suite')).toBe(false);
        unregister();
    });

    it('ignores ids this build does not have', () => {
        useLibrarySuiteStore.setState({ suite: 'bravais' });
        switchLibrarySuite('home', 'grid');
        switchLibrarySuite('home', 'nope');
        expect(useLibrarySuiteStore.getState().suite).toBe('bravais');
        expect(storage.has('library_suite')).toBe(false);
    });
});

describe('current session key', () => {
    it('is the home key on the home screen and the top layer of the stack otherwise', () => {
        expect(resolveCurrentLibrarySessionKey()).toBe(LIBRARY_HOME_SESSION_KEY);
        useCollectionNavigationStore.getState().openRoot(localCollection('a'), 'home');
        expect(resolveCurrentLibrarySessionKey()).toBe('local:playlist:a');
        useCollectionNavigationStore.getState().push(localCollection('b'));
        expect(resolveCurrentLibrarySessionKey()).toBe('local:playlist:b');
    });

    it('is what the settings choice would flush — but with one suite there is nothing to flush', () => {
        useCollectionNavigationStore.getState().openRoot(localCollection('a'), 'home');
        const flush = vi.fn();
        const unregister = registerLibrarySessionFlush('local:playlist:a', flush);

        chooseLibrarySuite('bravais');

        expect(flush).not.toHaveBeenCalled();
        expect(useLibrarySuiteStore.getState().suite).toBe('bravais');
        unregister();
    });
});

describe('whether there is a choice', () => {
    it('offers none with a single suite', () => {
        expect(hasLibrarySuiteChoice()).toBe(false);
    });
});

describe('first-run onboarding suite page', () => {
    it('disappears with a single suite: the only candidate is bravais', () => {
        expect(listOnboardingLibrarySuiteIds()).toEqual(['bravais']);
        expect(hasOnboardingLibrarySuiteChoice()).toBe(false);
        expect(pickOnboardingLibrarySuiteIds(['tui', 'bravais', 'grid'])).toEqual(['bravais']);
        expect(pickOnboardingLibrarySuiteIds(['grid', 'tui'])).toEqual([]);
    });
});
