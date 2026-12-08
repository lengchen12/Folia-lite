import { describe, expect, it } from 'vitest';
import {
    buildLibrarySuiteIndex,
    DEFAULT_LIBRARY_SUITE_ID,
    intersectDeclaredActions,
    isLibrarySuiteChoiceAvailable,
    LIBRARY_SUITE_INITIAL_CHOICE,
    LIBRARY_ACTION_IDS,
    LIBRARY_ACTION_MUTATION_CAPABILITY,
    LIBRARY_ARTIST_ACTION_IDS,
    LIBRARY_SURFACE_IDS,
    resolveDeclaredMutationActions,
    resolveLibrarySuiteInitialChoice,
} from '@/library/core/suite/librarySuites';
import { EMPTY_COLLECTION_MUTATION_SNAPSHOT } from '@/library/core/collection/mutations/collectionMutationCapabilities';
import type { LibraryActionId, LibrarySuiteManifest } from '@/library/core/suite/suite.contract';
import type { CollectionMutationCapabilities } from '@/library/core/collection/mutations/mutations.contract';

// test/unit/library/core/librarySuites.test.ts
// suite 清单的纯规则：回退默认 suite、清单自检、声明与 core 能力取交集。喂的是假清单，不经过 glob。
// 离线版只剩一套库界面（bravais），但规则本身仍按「任意套数」实现，所以这里用一个默认套 + 一个只有集合页的假套验证。

const component = (name: string) => Object.assign(() => name, { displayName: name });

const defaultLike = (): LibrarySuiteManifest => ({
    id: DEFAULT_LIBRARY_SUITE_ID,
    labelKey: 'default',
    surfaces: {
        home: { component: component('default-home'), actions: [] },
        collection: { component: component('default-collection'), actions: ['play', 'play-scope', 'resync-folder'], extraActions: ['toggle-info-panel'] },
        artist: { component: component('default-artist'), actions: ['play'] },
    },
});

const listLike = (overrides: Partial<LibrarySuiteManifest> = {}): LibrarySuiteManifest => ({
    id: 'list',
    labelKey: 'list',
    surfaces: { collection: { component: component('list-collection'), actions: ['play', 'play-scope'] } },
    ...overrides,
});

const DEFAULT = DEFAULT_LIBRARY_SUITE_ID;

describe('library suite index', () => {
    it('resolves a surface to the selected suite and falls back to the default one', () => {
        const index = buildLibrarySuiteIndex([listLike(), defaultLike()]);
        const collection = index.resolve('collection', 'list');
        expect(collection.suite.id).toBe('list');
        expect(collection.isFallback).toBe(false);
        expect(collection.declaredActions).toEqual({ actions: ['play', 'play-scope'], extraActions: [] });

        for (const surface of ['home', 'artist'] as const) {
            const resolved = index.resolve(surface, 'list');
            expect(resolved.suite.id).toBe(DEFAULT);
            expect(resolved.isFallback).toBe(true);
            // 回退时用的就是默认 suite 自己的那份声明（同一个对象）。
            expect(resolved.declaredActions).toBe(index.resolve(surface, DEFAULT).declaredActions);
        }
        expect(index.resolve('collection', 'unknown').suite.id).toBe(DEFAULT);
    });

    it('answers with the same object every time, so the result can be passed as props', () => {
        const index = buildLibrarySuiteIndex([defaultLike(), listLike()]);
        expect(index.resolve('collection', DEFAULT)).toBe(index.resolve('collection', DEFAULT));
        expect(index.resolve('collection', DEFAULT).declaredActions.extraActions).toEqual(['toggle-info-panel']);
    });

    it('lists the default suite first and drops unavailable suites', () => {
        const index = buildLibrarySuiteIndex([listLike({ id: 'b' }), listLike({ id: 'a' }), defaultLike(), listLike({ id: 'off', available: false })]);
        expect(index.suites.map(suite => suite.id)).toEqual([DEFAULT, 'a', 'b']);
        expect(index.has('off')).toBe(false);
        expect(index.resolve('collection', 'off').suite.id).toBe(DEFAULT);
        expect(index.defaultSuite.id).toBe(DEFAULT_LIBRARY_SUITE_ID);
    });

    it('refuses broken manifests at startup', () => {
        expect(() => buildLibrarySuiteIndex([defaultLike(), defaultLike()])).toThrow(/Duplicate/);
        expect(() => buildLibrarySuiteIndex([listLike()])).toThrow(new RegExp(`Default suite "${DEFAULT}" is missing`));
        const partial = defaultLike();
        expect(() => buildLibrarySuiteIndex([{ ...partial, surfaces: { collection: partial.surfaces.collection } }]))
            .toThrow(/must implement every surface; missing home, artist/);
        expect(() => buildLibrarySuiteIndex([defaultLike(), listLike({
            surfaces: { collection: { component: component('x'), actions: ['teleport' as LibraryActionId] } },
        })])).toThrow(/unknown action "teleport"/);
        expect(() => buildLibrarySuiteIndex([defaultLike(), listLike({
            surfaces: { search: { component: component('x'), actions: [] } } as unknown as LibrarySuiteManifest['surfaces'],
        })])).toThrow(/unknown surface "search"/);
        expect(() => buildLibrarySuiteIndex([defaultLike(), listLike({
            surfaces: { account: { component: component('x'), actions: [] } } as unknown as LibrarySuiteManifest['surfaces'],
        })])).toThrow(/unknown surface "account"/);
    });

    it('checks artist declarations against the artist action list (P4.2)', () => {
        // 每个页面有自己的动作清单：集合页的 sort 在歌手页上是未知动作，首页的 directory-filter 在集合页上也是
        // （open-album / open-artist 两个页面都有：P4.4 起集合的曲目行 / 卡片上也能打开专辑 / 歌手）。
        expect(() => buildLibrarySuiteIndex([defaultLike(), listLike({
            surfaces: { artist: { component: component('x'), actions: ['play-scope', 'open-album', 'open-artist', 'resume-sync'] } },
        })])).not.toThrow();
        expect(() => buildLibrarySuiteIndex([defaultLike(), listLike({
            surfaces: { artist: { component: component('x'), actions: ['sort'] } },
        })])).toThrow(/unknown action "sort" on artist/);
        expect(() => buildLibrarySuiteIndex([defaultLike(), listLike({
            surfaces: { collection: { component: component('x'), actions: ['open-album', 'open-artist'] } },
        })])).not.toThrow();
        expect(() => buildLibrarySuiteIndex([defaultLike(), listLike({
            surfaces: { collection: { component: component('x'), actions: ['directory-filter' as LibraryActionId] } },
        })])).toThrow(/unknown action "directory-filter" on collection/);
        expect(new Set(LIBRARY_ARTIST_ACTION_IDS).size).toBe(LIBRARY_ARTIST_ACTION_IDS.length);
    });

    it('knows the three surfaces offline still has', () => {
        expect(LIBRARY_SURFACE_IDS).toEqual(['home', 'collection', 'artist']);
    });
});

describe('declared actions and core capabilities', () => {
    it('keeps only the actions the suite declared, in the order core reports them', () => {
        const declared = { actions: ['play-scope', 'reload', 'sort'] as LibraryActionId[], extraActions: [] };
        expect(intersectDeclaredActions(declared, ['sort', 'play-scope', 'enqueue-scope', 'remove-entry'])).toEqual(['sort', 'play-scope']);
    });

    it('maps every mutation capability except the renderer-owned edit mode to an action id', () => {
        const capabilityKeys = Object.keys(EMPTY_COLLECTION_MUTATION_SNAPSHOT.capabilities).filter(key => key !== 'editCollection');
        expect(Object.values(LIBRARY_ACTION_MUTATION_CAPABILITY).sort()).toEqual(capabilityKeys.sort());
        for (const action of Object.keys(LIBRARY_ACTION_MUTATION_CAPABILITY)) {
            expect(LIBRARY_ACTION_IDS).toContain(action);
        }
        expect(new Set(LIBRARY_ACTION_IDS).size).toBe(LIBRARY_ACTION_IDS.length);
    });

    it('offers a mutation action only when the suite declares it and the collection supports it', () => {
        const supported = { supported: true, enabled: false, pending: true } as const;
        const capabilities: CollectionMutationCapabilities = {
            ...EMPTY_COLLECTION_MUTATION_SNAPSHOT.capabilities,
            removeEntry: supported,
            subscribe: supported,
            rename: supported,
        };
        const declared = { actions: ['play', 'remove-entry', 'rename', 'export-playlist'] as LibraryActionId[], extraActions: [] };
        // 进行中（enabled=false）仍然出现；声明了但不支持的（export-playlist）、支持但没声明的（subscribe）不出现。
        expect(resolveDeclaredMutationActions(declared, capabilities)).toEqual(['remove-entry', 'rename']);
    });
});

describe('initial choice and the effective suite (B0)', () => {
    it('keeps the fallback suite and the initial choice apart', () => {
        expect(DEFAULT_LIBRARY_SUITE_ID).toBe('bravais');
        expect(LIBRARY_SUITE_INITIAL_CHOICE).toBe('bravais');
        expect(resolveLibrarySuiteInitialChoice(undefined)).toBe('bravais');
        expect(resolveLibrarySuiteInitialChoice('')).toBe('bravais');
        expect(resolveLibrarySuiteInitialChoice('  ')).toBe('bravais');
        expect(resolveLibrarySuiteInitialChoice(' bravais ')).toBe('bravais');
        expect(resolveLibrarySuiteInitialChoice(true)).toBe('bravais');
    });

    it('resolves an unavailable initial choice and unknown ids to the default suite', () => {
        const index = buildLibrarySuiteIndex([defaultLike(), listLike()]);
        expect(index.resolveId('list')).toBe('list');
        expect(index.resolveId(DEFAULT)).toBe(DEFAULT);
        expect(index.resolveId('nope')).toBe(DEFAULT);
        // available: false 等于不存在。
        expect(buildLibrarySuiteIndex([defaultLike(), listLike({ available: false })]).resolveId('list')).toBe(DEFAULT);
    });

    it('offers a choice only when more than one suite is available', () => {
        expect(isLibrarySuiteChoiceAvailable(buildLibrarySuiteIndex([defaultLike()]).suites)).toBe(false);
        expect(isLibrarySuiteChoiceAvailable(buildLibrarySuiteIndex([defaultLike(), listLike({ available: false })]).suites)).toBe(false);
        expect(isLibrarySuiteChoiceAvailable(buildLibrarySuiteIndex([defaultLike(), listLike()]).suites)).toBe(true);
    });
});

describe('suite stage (B1)', () => {
    it('resolves the stage of the effective suite only', () => {
        const stage = component('list-stage');
        const index = buildLibrarySuiteIndex([defaultLike(), listLike({ stage })]);
        const resolved = index.resolveStage('list');
        expect(resolved).toEqual({ suiteId: 'list', component: stage });
        // 同一套 suite 总是同一个对象（宿主把它当 props 传给 memo 的挂载位）。
        expect(index.resolveStage('list')).toBe(resolved);
        // 默认 suite 没有 stage；未知 id 回退到它，也就没有 stage。
        expect(index.resolveStage(DEFAULT)).toBeNull();
        expect(index.resolveStage('nope')).toBeNull();
    });

    it('does not borrow a stage: a suite without one gets none, an unavailable one counts as absent', () => {
        const stage = component('list-stage');
        expect(buildLibrarySuiteIndex([defaultLike(), listLike()]).resolveStage('list')).toBeNull();
        expect(buildLibrarySuiteIndex([defaultLike(), listLike({ stage, available: false })]).resolveStage('list')).toBeNull();
        // 默认 suite 若声明了 stage，未知 id 回退时生效的就是它的；选中的 suite 没声明时不借默认 suite 的。
        const defaultStage = component('default-stage');
        const index = buildLibrarySuiteIndex([{ ...defaultLike(), stage: defaultStage }, listLike()]);
        expect(index.resolveStage('nope')).toEqual({ suiteId: DEFAULT, component: defaultStage });
        expect(index.resolveStage('list')).toBeNull();
    });

    it('keeps surface resolution unchanged when a suite brings a stage', () => {
        const index = buildLibrarySuiteIndex([defaultLike(), listLike({ stage: component('list-stage') })]);
        expect(index.resolve('collection', 'list').suite.id).toBe('list');
        expect(index.resolve('artist', 'list')).toMatchObject({ isFallback: true });
        expect(index.resolve('artist', 'list').suite.id).toBe(DEFAULT);
    });
});
