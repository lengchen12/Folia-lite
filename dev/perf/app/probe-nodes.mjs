import fs from 'node:fs';
import path from 'node:path';

import { log, sleep } from '../rig.mjs';
import { APP_BUILD_DIR, PROFILES_DIR, attachPage, copyProfile, launchApp, removeFolder } from './launch.mjs';
import { AT, KEYS, ask, atHome, clickOn, clickWallTile, isThere, leaveCollection, openCollection, waitUntil } from './drive.mjs';

// dev/perf/app/probe-nodes.mjs
// Where the DOM of one page-switch round grows, and in which container.
//
// It starts the real app once from a copy of a prepared profile (run.mjs makes those), gets it to
// Home with a song playing, then does the same round `measureMemory` does — out of a folder's page
// and back, the player page and back, Settings open and shut, the search open and shut — and before
// and after each single action reads the page's node count and the identity of every element.
//
// The identity part is what names the container: every element is given a number the first time it
// is seen (an expando, not an attribute), so after an action the elements whose number is new are
// the ones that action added; the topmost of those is a root of a new subtree, and the element it
// was put under is the container that kept it. Nothing in the app is changed; the numbers live in
// one page of one throwaway profile.
//
//   node dev/perf/app/probe-nodes.mjs [--profile=large|songs] [--rounds=3] [--settle=800] [--out=file]
//
// --profile is which prepared profile to copy: `large` (324 tracks, the one `measureMemory` uses),
// `songs` (24 tracks). No build, no import: the profiles are used as run.mjs left them.
//
// --retainers answers a different question: after the app unmounts the wall, WHICH object still
// holds it. It takes a V8 heap snapshot of the renderer and walks the retainer edges up to a GC
// root (DevTools' "retainers" panel, by script). It stops after the one action that leaks, so it
// is ~1 minute and ~200 MB of snapshot, not a measurement run.

const TEMPLATE = { large: path.join(PROFILES_DIR, 'template-large'), songs: path.join(PROFILES_DIR, 'template-songs') };
/** The name the fixture's first folder is imported under (dev/perf/app/fixtures.mjs, ALBUMS' folder). */
const SONGS_FOLDER = 'Perf Library';

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
    const [name, value] = arg.replace(/^--/, '').split('=');
    return [name, value === undefined ? true : value];
}));
const PROFILE_KIND = String(args.profile ?? 'large');
const ROUNDS = Number(args.rounds ?? 3);
const SETTLE_MS = Number(args.settle ?? 800);
const WARMUP = args.warmup === undefined ? 1 : Number(args.warmup);
const OUT_FILE = args.out ? path.resolve(String(args.out)) : path.join(APP_BUILD_DIR, `probe-nodes-${PROFILE_KIND}.json`);
const RETAINERS = Boolean(args.retainers);
const HEAP_FILE = args['heap-out'] ? path.resolve(String(args['heap-out'])) : path.join(APP_BUILD_DIR, 'wall-leak.heapsnapshot');

if (!TEMPLATE[PROFILE_KIND]) {
    throw new Error(`--profile must be one of ${Object.keys(TEMPLATE).join(', ')}, not "${PROFILE_KIND}"`);
}
if (!fs.existsSync(path.join(TEMPLATE[PROFILE_KIND], 'template.json'))) {
    throw new Error(`[probe] ${TEMPLATE[PROFILE_KIND]} has no template.json: run "node dev/perf/app/run.mjs --baseline" once (or a run with --no-build after the profiles exist), it costs minutes`);
}

// ---------------------------------------------------------------------------------------------
// The page-side half: element identities and the count the app is measured on
// ---------------------------------------------------------------------------------------------

// `window.__perfApp` is the recorder entry.cjs puts in the page (probe.cjs): this probe reads the
// page itself and drives it through drive.mjs, it does not add to the recorder.
const INJECT = String.raw`(() => {
    if (window.__domProbe) {
        return 'already';
    }
    let nextId = 1;
    let markId = 0;
    let markTotal = 0;
    let markSnapshot = null;
    let markParent = null;
    const all = () => document.getElementsByTagName('*');
    const pid = (element) => {
        const have = element.__domProbeId;
        if (have) {
            return have;
        }
        const id = nextId;
        nextId += 1;
        element.__domProbeId = id;
        return id;
    };
    const short = (value, want) => (value === null || value === undefined ? '' : String(value).slice(0, want || 40));
    const desc = (element) => {
        if (!element) { return 'null'; }
        if (element === document.body) { return 'BODY'; }
        if (element === document.documentElement) { return 'HTML'; }
        if (element.nodeType === 3) { return '#text'; }
        if (element.nodeType !== 1) { return '#' + (element.nodeName || '?'); }
        let out = element.tagName.toLowerCase();
        if (element.id) { out += '#' + short(element.id, 30); }
        const classes = (element.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
        if (classes.length) { out += '.' + classes.join('.'); }
        const attributes = [];
        for (const attribute of element.attributes || []) {
            if (attribute.name.startsWith('data-') || attribute.name === 'role' || attribute.name.startsWith('aria-')) {
                attributes.push(attribute.name + '=' + short(attribute.value, 34));
            }
            if (attributes.length >= 4) { break; }
        }
        if (attributes.length) { out += '[' + attributes.join(' ') + ']'; }
        return out.slice(0, 240);
    };
    const chain = (element, depth) => {
        const out = [];
        let node = element;
        for (let step = 0; step < depth && node && node !== document.documentElement; step += 1) {
            out.push(desc(node));
            node = node.parentElement;
        }
        return out;
    };
    const subtree = element => (element ? element.getElementsByTagName('*').length + 1 : 0);
    const descendantsOf = list => { let count = 0; for (const element of list) { count += subtree(element); } return count; };
    const selectors = () => {
        const stages = document.querySelectorAll('[data-library-stage="bravais"]');
        const dialogs = document.querySelectorAll('[role="dialog"]');
        const searches = document.querySelectorAll('[data-bravais-search]');
        return {
            stageRoots: stages.length,
            stageAll: descendantsOf(stages),
            dialogRoots: dialogs.length,
            dialogAll: descendantsOf(dialogs),
            searchRoots: searches.length,
            searchAll: descendantsOf(searches),
            homeSurfaces: document.querySelectorAll('[data-library-surface="home"]').length,
            collectionSurfaces: document.querySelectorAll('[data-library-surface="collection"]').length,
            playerPages: document.querySelectorAll('[data-player-page]').length,
            iframes: document.querySelectorAll('iframe').length,
        };
    };
    const bodyChildren = () => Array.from(document.body.children).map(element => ({ what: desc(element), size: subtree(element) }));
    window.__domProbe = {
        /** Numbers every element that is in the page now, and remembers where the line is. */
        mark() {
            const nodes = all();
            markSnapshot = [];
            markParent = new Map();
            for (let index = 0; index < nodes.length; index += 1) {
                pid(nodes[index]);
                markSnapshot.push(nodes[index]);
                markParent.set(nodes[index], nodes[index].parentElement);
            }
            markId = nextId;
            markTotal = markSnapshot.length;
            return { total: markTotal, selectors: selectors(), bodyChildren: bodyChildren() };
        },
        /** What is new since mark(): how many, under which kept parent, and a piece of its HTML. */
        diff() {
            const nodes = all();
            const now = nodes.length;
            const fresh = [];
            for (let index = 0; index < now; index += 1) {
                if (pid(nodes[index]) > markId) { fresh.push(nodes[index]); }
            }
            const freshSet = new Set(fresh);
            const groups = new Map();
            for (const element of fresh) {
                let top = element;
                let parent = element.parentElement;
                while (parent && freshSet.has(parent)) { top = parent; parent = parent.parentElement; }
                let group = groups.get(top);
                if (!group) {
                    group = { root: desc(top), container: chain(parent, 5), size: 0, sample: null, html: '' };
                    groups.set(top, group);
                }
                group.size += 1;
                if (!group.sample && top !== element) { group.sample = desc(element); }
            }
            const ordered = Array.from(groups.values()).sort((left, right) => right.size - left.size);
            // What the action took out of the document, and the element it was taken out of: the
            // parents as they were at mark(), because a removed element has no parent any more.
            const removedRoots = new Map();
            let removedElements = 0;
            if (markSnapshot) {
                for (let index = 0; index < markSnapshot.length; index += 1) {
                    const element = markSnapshot[index];
                    if (element.isConnected) { continue; }
                    removedElements += 1;
                    let top = element;
                    let parent = markParent.get(element);
                    while (parent && !parent.isConnected) { top = parent; parent = markParent.get(parent); }
                    let group = removedRoots.get(top);
                    if (!group) {
                        group = { what: desc(top), size: 0, container: chain(parent, 4), containerAttached: !!(parent && parent.isConnected) };
                        removedRoots.set(top, group);
                    }
                    group.size += 1;
                }
            }
            const gone = Array.from(removedRoots.values()).sort((left, right) => right.size - left.size).slice(0, 5);
            // Released, so the audit that follows measures what the app still holds, not the probe.
            markSnapshot = null;
            markParent = null;
            return {
                total: now,
                delta: now - markTotal,
                added: fresh.length,
                removed: markTotal + fresh.length - now,
                removedElements,
                removedRoots: gone,
                selectors: selectors(),
                bodyChildren: bodyChildren(),
                groups: ordered.slice(0, 5),
                roots: ordered.length,
            };
        },
        counts() { return { total: all().length, selectors: selectors(), bodyChildren: bodyChildren() }; },
    };
    return 'installed';
})()`;

const metricsOf = async (page) => {
    const metrics = await page.metrics();
    return {
        cdpNodes: metrics.Nodes,
        cdpListeners: metrics.JSEventListeners,
        cdpDocuments: metrics.Documents,
        cdpLayoutObjects: metrics.LayoutObjects,
    };
};

const readState = async (page) => ({ ...(await page.evaluate('window.__domProbe.counts()')), ...(await metricsOf(page)) });

/** The collection `measureMemory` does before every reading, so what grows is what is still held. */
const collectGarbage = async (page) => {
    await page.send('HeapProfiler.collectGarbage');
    await page.send('HeapProfiler.collectGarbage');
};

/**
 * The elements that are in the renderer but not in the document: `document.getElementsByTagName('*')`
 * cannot see them, `Performance.getMetrics().Nodes` counts them, and after a forced collection only a
 * real reference keeps them alive. Each one is put under the topmost detached ancestor still in its
 * tree, so a group is one leaked subtree; a subtree's node count is what it adds to `Nodes`.
 */
const DETACHED_FN = String.raw`function (limit) {
    const describe = (element) => {
        if (!element || !element.tagName) { return String(element && element.nodeName); }
        let out = element.tagName.toLowerCase();
        if (element.id) { out += '#' + String(element.id).slice(0, 30); }
        const classes = (element.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
        if (classes.length) { out += '.' + classes.join('.'); }
        const attributes = [];
        for (const attribute of element.attributes || []) {
            if (attribute.name.startsWith('data-') || attribute.name === 'role') { attributes.push(attribute.name + '=' + String(attribute.value).slice(0, 40)); }
            if (attributes.length >= 3) { break; }
        }
        if (attributes.length) { out += '[' + attributes.join(' ') + ']'; }
        return out.slice(0, 220);
    };
    const chain = (element, depth) => {
        const out = [];
        let node = element && element.parentElement;
        for (let step = 0; step < depth && node; step += 1) { out.push(describe(node) + (node.isConnected ? ' (attached)' : '')); node = node.parentElement; }
        return out;
    };
    const owners = (element) => {
        let key = null;
        for (const name of Object.keys(element)) { if (name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$')) { key = name; break; } }
        if (!key) { return null; }
        const names = [];
        let fiber = element[key];
        for (let step = 0; step < 60 && fiber; step += 1) {
            const type = fiber.type;
            const name = typeof type === 'string' ? null : (type && (type.displayName || type.name));
            if (name && names[names.length - 1] !== name) { names.push(name); }
            fiber = fiber.return;
        }
        return names.slice(0, 8).join(' < ') || null;
    };
    const sizeOf = (element) => {
        let elements = 0;
        let nodes = 0;
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_ALL);
        while (walker.nextNode()) { nodes += 1; if (walker.currentNode.nodeType === 1) { elements += 1; } }
        return { elements: elements + 1, nodes: nodes + 1 };
    };
    let attached = 0;
    let detached = 0;
    let bad = 0;
    const badWhy = [];
    const groups = new Map();
    const signatures = new Map();
    const samples = [];
    for (let index = 0; index < this.length; index += 1) {
        const element = this[index];
        // The heap holds prototype objects too; reading a DOM getter off one throws "Illegal invocation".
        let tag = '';
        try { tag = String(element && element.tagName || ''); } catch (error) { tag = ''; }
        if (!tag) {
            bad += 1;
            if (badWhy.length < 3) { badWhy.push(Object.prototype.toString.call(element) + ' ' + (element && element.constructor && element.constructor.name)); }
            continue;
        }
        if (element.isConnected) { attached += 1; continue; }
        detached += 1;
        let top = element;
        let parent = element.parentElement;
        while (parent && !parent.isConnected) { top = parent; parent = parent.parentElement; }
        let group = groups.get(top);
        if (!group) { group = { what: describe(top), size: 0, parents: chain(top, 4), owner: owners(top) }; groups.set(top, group); }
        group.size += 1;
        const classes = ((element.getAttribute && element.getAttribute('class')) || '').trim().split(/\s+/).filter(Boolean);
        const signature = element.tagName.toLowerCase() + (classes[0] ? '.' + classes[0] : '');
        signatures.set(signature, (signatures.get(signature) || 0) + 1);
        if (samples.length < limit) { samples.push({ what: describe(element), parents: chain(element, 3), owner: owners(element) }); }
    }
    const roots = Array.from(groups.entries()).map(([top, group]) => ({ ...group, ...sizeOf(top) })).sort((left, right) => right.nodes - left.nodes);
    const top = Array.from(signatures.entries()).map(([what, count]) => ({ what, count })).sort((left, right) => right.count - left.count);
    return {
        attached,
        detached,
        bad,
        badWhy,
        detachedSubtreeNodes: roots.reduce((sum, root) => sum + root.nodes, 0),
        roots: roots.slice(0, 8),
        signatures: top.slice(0, 10),
        samples,
    };
}`;

const detachedAudit = async (page) => {
    const prototypes = [];
    for (const expression of ['Element.prototype']) {
        const { result } = await page.send('Runtime.evaluate', { expression });
        prototypes.push(result.objectId);
    }
    const totals = { attached: 0, bad: 0, badWhy: [], detached: 0, detachedSubtreeNodes: 0, roots: [], signatures: [], samples: [] };
    for (const prototypeObjectId of prototypes) {
        const { objects } = await page.send('Runtime.queryObjects', { prototypeObjectId });
        const { result, exceptionDetails } = await page.send('Runtime.callFunctionOn', {
            objectId: objects.objectId,
            functionDeclaration: DETACHED_FN,
            arguments: [{ value: 4 }],
            returnByValue: true,
        });
        await page.send('Runtime.releaseObject', { objectId: objects.objectId }).catch(() => {});
        if (exceptionDetails) {
            throw new Error(`[probe] the detached audit failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
        }
        const value = result.value;
        totals.attached += value.attached;
        totals.bad += value.bad;
        totals.badWhy.push(...(value.badWhy || []).slice(0, 3 - totals.badWhy.length));
        totals.detached += value.detached;
        totals.detachedSubtreeNodes += value.detachedSubtreeNodes;
        totals.roots.push(...value.roots);
        totals.signatures.push(...value.signatures);
        totals.samples.push(...value.samples);
    }
    totals.roots = totals.roots.sort((left, right) => right.nodes - left.nodes).slice(0, 8);
    totals.signatures = totals.signatures.sort((left, right) => right.count - left.count).slice(0, 10);
    return totals;
};

// ---------------------------------------------------------------------------------------------
// Getting the app to where a round starts
// ---------------------------------------------------------------------------------------------

const waitForUsable = async (page) => {
    let usable = null;
    await waitUntil(async () => {
        usable = await ask(page, 'usable');
        return usable.decidedAt;
    }, { timeoutMs: 180_000, everyMs: 500, what: 'the first page to be usable' });
    return usable;
};

/**
 * `usable` is about the first page having settled, not about the wall having drawn its cards: wait
 * for tiles of the wall itself before a click on one, or a slow start fails as "no such folder".
 */
const waitForWall = async (page, { timeoutMs = 90_000 } = {}) => waitUntil(async () => {
    const tiles = await ask(page, 'count', { selector: '.bravais-tile' });
    return tiles > 5 ? tiles : null;
}, { what: 'the wall to draw its cards', timeoutMs, everyMs: 300 });

/** Home -> the imported folder -> one album's page (the player page needs a real album page under it). */
const openAlbumPage = async (page) => {
    if (!(await atHome(page))) {
        await leaveCollection(page);
    }
    for (let attempt = 1; ; attempt += 1) {
        await waitForWall(page);
        try {
            await openCollection(page, SONGS_FOLDER);
            break;
        } catch (error) {
            if (attempt >= 3) {
                throw error;
            }
            log(`  (the wall did not open "${SONGS_FOLDER}" on attempt ${attempt}: ${String(error.message ?? error).slice(0, 200)})`);
            await sleep(2000);
        }
    }
    await clickWallTile(page, 'track');
    await waitUntil(async () => (await isThere(page, { selector: '[data-bravais-action="open-album"]' })) || (await isThere(page, AT.seamPlay)),
        { what: 'the album page to offer Play', timeoutMs: 20_000 });
    if (await isThere(page, { selector: '[data-bravais-action="open-album"]' })) {
        await clickOn(page, { selector: '[data-bravais-action="open-album"]' });
    } else if (!(await ask(page, 'hash')).startsWith('#collection')) {
        await page.press(KEYS.escape);
    }
    await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), { what: 'the album page', timeoutMs: 20_000 });
    await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'the wall to settle', timeoutMs: 20_000 });
};

/** Escape and Home until the wall is in front with nothing over it. */
const recoverToHome = async (page) => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
        const hash = await ask(page, 'hash');
        const over = (await ask(page, 'count', AT.settings)) + (await ask(page, 'count', AT.searchSeam));
        if (!over && (hash === '' || hash === '#home') && (await atHome(page))) {
            return;
        }
        if (!over && hash.startsWith('#collection') && (await ask(page, 'count', AT.seamHome))) {
            await clickOn(page, AT.seamHome).catch(() => {});
        } else {
            await page.press(KEYS.escape);
        }
        await sleep(1200);
    }
    throw new Error('[probe] could not get back to Home');
};

const waitForSound = async (page) => waitUntil(async () => {
    const audio = (await ask(page, 'audio')).find(element => !element.paused && element.src);
    return audio && audio.currentTime > 0.2 ? audio : null;
}, { what: 'a song to play', timeoutMs: 20_000 });

/**
 * Puts the home wall on one of its five sections. The seam's section tabs only exist in the
 * `home-spine` shape (in the default shape the middle band is `display: none`, so they cannot be
 * clicked), so this uses the same handle the panel's list view uses: the home surface registers
 * `setSection` and the list panel calls it when someone picks a section there.
 */
const openHomeSection = async (page, key) => {
    await waitUntil(async () => page.evaluate(async section => {
        const storeModulePath = '/src/library/core/home/useLibraryHomeSurfaceStore.ts';
        const { useLibraryHomeSurfaceStore } = await import(/* @vite-ignore */ storeModulePath);
        const list = useLibraryHomeSurfaceStore.getState().list;
        if (!list) {
            return false;
        }
        list.setSection(section);
        return true;
    }, key), { what: `the home wall to switch to "${key}"`, timeoutMs: 15_000 });
    await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'the wall to settle', timeoutMs: 20_000 });
    await sleep(400);
};

/**
 * Opens the TOP 10 door of the history section, when the profile has listening history to fill it.
 * The door is one of the wall's cards (`data-library-card` ends in its id), so it is clicked the way
 * every other card is; a profile with no plays has no doors, and then there is nothing to open.
 */
const openHistoryDoor = async (page) => {
    const door = page.evaluate(() => {
        const tiles = [...document.querySelectorAll('.bravais-tile[data-library-card$=":history-top10"]')];
        const shown = tiles
            .map(tile => ({ tile, rect: tile.getBoundingClientRect() }))
            .filter(entry => entry.rect.width >= 40 && entry.rect.height >= 40)
            .sort((left, right) => Math.hypot(left.rect.x - 960, left.rect.y - 540) - Math.hypot(right.rect.x - 960, right.rect.y - 540));
        if (shown.length === 0) {
            return null;
        }
        return { x: shown[0].rect.x + shown[0].rect.width / 2, y: shown[0].rect.y + shown[0].rect.height / 2 };
    });
    const point = await door;
    if (!point) {
        log('  (this profile has no listening history, so the history wall shows no door to open)');
        return false;
    }
    await page.click(point.x, point.y);
    await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), { what: 'the ranking page', timeoutMs: 30_000 });
    await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'the wall to settle', timeoutMs: 20_000 });
    return true;
};

/** The round `measureMemory` does, cut into the single actions whose growth is what this probe is for. */
const ROUND_ACTIONS = [
    {
        id: 'homeToCollection',
        run: async (page) => {
            await openCollection(page, SONGS_FOLDER);
        },
    },
    {
        id: 'collectionToHome',
        run: async (page) => {
            await leaveCollection(page);
        },
    },
    {
        id: 'homeToAlbumPage',
        run: async (page) => {
            await openAlbumPage(page);
        },
    },
    {
        id: 'albumToPlayer',
        run: async (page) => {
            await clickOn(page, AT.seamPlay);
            await waitUntil(async () => await isThere(page, AT.playerPage), { what: 'the player page', timeoutMs: 20_000 });
            await waitForSound(page);
        },
    },
    {
        id: 'playerToCollection',
        run: async (page) => {
            await page.press(KEYS.escape);
            await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), { what: 'the album page', timeoutMs: 15_000 });
        },
    },
    {
        id: 'collectionToHome2',
        run: async (page) => {
            await leaveCollection(page);
            await waitUntil(async () => await isThere(page, AT.homeSurface), { what: 'the home surface', timeoutMs: 15_000 });
            await sleep(600);
        },
    },
    {
        id: 'openSettings',
        run: async (page) => {
            await clickOn(page, AT.settingsButton);
            await waitUntil(async () => await isThere(page, AT.settings), { what: 'Settings', timeoutMs: 15_000 });
        },
    },
    {
        id: 'closeSettings',
        run: async (page) => {
            await page.press(KEYS.escape);
            await waitUntil(async () => !(await isThere(page, AT.settings)), { what: 'Settings to go', timeoutMs: 15_000 });
        },
    },
    {
        id: 'openSearch',
        run: async (page) => {
            await clickOn(page, AT.searchButton);
            await waitUntil(async () => await isThere(page, AT.searchSeam), { what: 'the search', timeoutMs: 15_000 });
        },
    },
    {
        id: 'closeSearch',
        run: async (page) => {
            await page.press(KEYS.escape);
            await waitUntil(async () => !(await isThere(page, AT.searchSeam)), { what: 'the search to go', timeoutMs: 15_000 });
        },
    },
    // The fifth home section: entering it re-renders the wall with a different card set, and a door
    // opens a virtual album — the two things a person does there, and the two things that could
    // leave nodes behind. The probe template has no listening history, so the door step is a no-op
    // there and only the section switch is measured; a used profile measures both.
    {
        id: 'homeToHistorySection',
        run: async (page) => {
            await openHomeSection(page, 'history');
        },
    },
    {
        id: 'openHistoryDoor',
        run: async (page) => {
            await openHistoryDoor(page);
        },
    },
    {
        id: 'historyToHome',
        run: async (page) => {
            await leaveCollection(page);
            await waitUntil(async () => await isThere(page, AT.homeSurface), { what: 'the home surface', timeoutMs: 15_000 });
            await openHomeSection(page, 'folders');
        },
    },
];

// ---------------------------------------------------------------------------------------------
// One action, measured
// ---------------------------------------------------------------------------------------------

const measureAction = async (page, action, round, index) => {
    // Collected first, so the "before" is what is held and the delta is what the action leaves held.
    await collectGarbage(page);
    const before = { ...(await page.evaluate('window.__domProbe.mark()')), ...(await metricsOf(page)), detached: await detachedAudit(page) };
    const startedAt = Date.now();
    let failure = null;
    try {
        await action.run(page);
    } catch (error) {
        failure = String(error.message ?? error).slice(0, 300);
        await recoverToHome(page).catch(() => {});
    }
    await sleep(SETTLE_MS);
    // diff() reads the before/after trees itself and lets go of the old one, then the collection
    // runs, so a subtree the app has released is not counted as held by the probe's own snapshot.
    const diff = await page.evaluate('window.__domProbe.diff()');
    await collectGarbage(page);
    const after = { ...diff, ...(await metricsOf(page)), detached: await detachedAudit(page) };
    const entry = {
        round,
        action: action.id,
        index,
        startedAt,
        seconds: Math.round((Date.now() - startedAt) / 100) / 10,
        before: { total: before.total, cdpNodes: before.cdpNodes, cdpListeners: before.cdpListeners, detached: before.detached.detached, detachedNodes: before.detached.detachedSubtreeNodes },
        after: { total: after.total, cdpNodes: after.cdpNodes, cdpListeners: after.cdpListeners, detached: after.detached.detached, detachedNodes: after.detached.detachedSubtreeNodes },
        delta: after.total - before.total,
        cdpDelta: after.cdpNodes - before.cdpNodes,
        listenersDelta: after.cdpListeners - before.cdpListeners,
        detachedDelta: after.detached.detached - before.detached.detached,
        detachedNodesDelta: after.detached.detachedSubtreeNodes - before.detached.detachedSubtreeNodes,
        added: after.added,
        removed: after.removed,
        removedElements: after.removedElements,
        removedRoots: after.removedRoots,
        selectors: after.selectors,
        bodyChildren: after.bodyChildren,
        groups: after.groups,
        roots: after.roots,
        detached: after.detached,
        ...(failure ? { failure } : {}),
    };
    const biggest = entry.groups[0] ?? null;
    log(`  ${String(action.id).padEnd(20)} doc ${String(entry.before.total).padStart(5)} -> ${String(entry.after.total).padStart(5)} (${String(entry.delta).padStart(5)})  cdp ${String(entry.before.cdpNodes).padStart(6)} -> ${String(entry.after.cdpNodes).padStart(6)} (${String(entry.cdpDelta).padStart(5)})  detached ${String(entry.before.detached).padStart(5)} -> ${String(entry.after.detached).padStart(5)} (${String(entry.detachedDelta).padStart(5)})  lis ${String(entry.listenersDelta).padStart(4)}${failure ? `  FAILED: ${failure}` : ''}`);
    if (biggest && biggest.size >= 20) {
        log(`      document growth, biggest new subtree ${biggest.size}: ${biggest.root} under ${biggest.container[0]}`);
    }
    if (entry.removedElements >= 20 && entry.removedRoots[0]) {
        const gone = entry.removedRoots[0];
        log(`      document loss ${entry.removedElements}: biggest removed subtree ${gone.size} ${gone.what} out of ${gone.container[0] ?? '(nowhere)'}${gone.containerAttached ? '' : ' (that container is gone too)'}`);
    }
    if (entry.detachedDelta !== 0 && entry.detached.roots[0]) {
        const roots = entry.detached.roots.slice(0, 3).map(root => `${root.nodes}n/${root.size}el ${root.what}`).join(' | ');
        log(`      detached roots now: ${roots}`);
        const held = entry.detached.roots[0];
        if (entry.detachedDelta > 0) {
            log(`      held root ${held.what} sits in: ${(held.parents || []).join(' < ') || '(no parent: it is the root of its own detached tree)'}`);
            log(`      held root react owner: ${held.owner ?? '(no react fiber: the tree is not React-rendered element by element)'}`);
        }
    }
    return entry;
};

// ---------------------------------------------------------------------------------------------
// Retainers: after the app unmounts the wall, which object still holds it (`--retainers`)
// ---------------------------------------------------------------------------------------------

/** Writes the renderer's whole heap to `file` in the V8 snapshot format DevTools reads. */
const takeHeapSnapshot = async (running, page, file) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const fd = fs.openSync(file, 'w');
    let bytes = 0;
    const listener = (method, params) => {
        if (method !== 'HeapProfiler.addHeapSnapshotChunk') { return; }
        const chunk = Buffer.from(params.chunk, 'utf8');
        fs.writeSync(fd, chunk);
        bytes += chunk.length;
    };
    running.cdp.listeners.add(listener);
    try {
        await page.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }, 600_000);
    } finally {
        running.cdp.listeners.delete(listener);
        fs.closeSync(fd);
    }
    return bytes;
};

const NODE_TYPE_NAMES = ['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic', 'concatenated string', 'sliced string', 'symbol', 'bigint', 'object shape'];
const EDGE_TYPE_NAMES = ['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'];

const scanInts = (buffer, from, to, onValue) => {
    let value = 0;
    let digits = 0;
    for (let at = from; at < to; at += 1) {
        const code = buffer[at];
        if (code >= 48 && code <= 57) {
            value = value * 10 + (code - 48);
            digits += 1;
        } else if (digits) {
            onValue(value);
            value = 0;
            digits = 0;
        }
    }
    if (digits) { onValue(value); }
};

/**
 * Reads the four arrays the retainer walk needs out of a snapshot file. `JSON.parse` of the whole
 * file would need the whole file twice over, so the numbers are scanned in place and only the
 * strings are parsed.
 */
const parseSnapshot = (file) => {
    const buffer = fs.readFileSync(file);
    const nodesKey = buffer.indexOf('"nodes":');
    if (nodesKey < 0) { throw new Error(`[probe] ${file} is not a V8 heap snapshot`); }
    const meta = JSON.parse(buffer.toString('utf8', 0, nodesKey).replace(/,\s*$/, '') + '}').snapshot;
    const nodeFields = meta.meta.node_fields.length;
    const edgeFields = meta.meta.edge_fields.length;
    const nodesAt = buffer.indexOf('[', nodesKey) + 1;
    const nodesEnd = buffer.indexOf(']', nodesAt);
    const edgesAt = buffer.indexOf('[', buffer.indexOf('"edges":', nodesEnd)) + 1;
    const edgesEnd = buffer.indexOf(']', edgesAt);
    const stringsAt = buffer.indexOf('[', buffer.indexOf('"strings":', edgesEnd)) + 1;
    // `strings` is the last member of the snapshot object, so the last ']' closes it.
    const stringsEnd = buffer.lastIndexOf(']');
    const strings = JSON.parse('[' + buffer.toString('utf8', stringsAt, stringsEnd) + ']');
    const nodeType = new Uint8Array(meta.node_count);
    const nodeName = new Uint32Array(meta.node_count);
    const nodeEdges = new Uint32Array(meta.node_count);
    const nodeId = new Float64Array(meta.node_count);
    const nodeDetached = new Uint8Array(meta.node_count);
    const detachedField = meta.meta.node_fields.indexOf('detachedness');
    let node = 0;
    let nodeField = 0;
    scanInts(buffer, nodesAt, nodesEnd, (value) => {
        if (nodeField === 0) { nodeType[node] = value; }
        else if (nodeField === 1) { nodeName[node] = value; }
        else if (nodeField === 2) { nodeId[node] = value; }
        else if (nodeField === 4) { nodeEdges[node] = value; }
        else if (nodeField === detachedField) { nodeDetached[node] = value; }
        nodeField += 1;
        if (nodeField === nodeFields) { nodeField = 0; node += 1; }
    });
    const edgeType = new Uint8Array(meta.edge_count);
    const edgeName = new Uint32Array(meta.edge_count);
    const edgeTo = new Uint32Array(meta.edge_count);
    let edge = 0;
    let edgeField = 0;
    scanInts(buffer, edgesAt, edgesEnd, (value) => {
        if (edgeField === 0) { edgeType[edge] = value; }
        else if (edgeField === 1) { edgeName[edge] = value; }
        else { edgeTo[edge] = Math.floor(value / nodeFields); }
        edgeField += 1;
        if (edgeField === edgeFields) { edgeField = 0; edge += 1; }
    });
    // Node `n` owns edges [edgeStart[n], edgeStart[n + 1]).
    const edgeStart = new Uint32Array(meta.node_count + 1);
    let edgeCursor = 0;
    for (let index = 0; index < meta.node_count; index += 1) {
        edgeStart[index] = edgeCursor;
        edgeCursor += nodeEdges[index];
    }
    edgeStart[meta.node_count] = edgeCursor;
    return { nodeCount: meta.node_count, edgeCount: meta.edge_count, nodeType, nodeName, nodeEdges, nodeId, nodeDetached, edgeStart, edgeType, edgeName, edgeTo, strings };
};

const nodeText = (snapshot, index) => {
    const type = NODE_TYPE_NAMES[snapshot.nodeType[index]] ?? String(snapshot.nodeType[index]);
    const name = snapshot.strings[snapshot.nodeName[index]] ?? '';
    return { type, name: name.length > 160 ? `${name.slice(0, 160)}…` : name };
};

const edgeText = (snapshot, edge) => {
    const type = EDGE_TYPE_NAMES[edge.type] ?? String(edge.type);
    // 2=element and 5=hidden carry a numeric index in `name_or_index`; the rest carry a string index.
    if (edge.type === 1 || edge.type === 4) { return `${type}[${edge.nameIndex}]`; }
    const name = snapshot.strings[edge.nameIndex] ?? '';
    return `${type}:${name.length > 70 ? `${name.slice(0, 70)}…` : name}`;
};

/** Every edge that points at one of `wanted` (node indexes): those nodes are its retainers. */
const retainersOf = (snapshot, wanted) => {
    const found = [];
    let edge = 0;
    for (let index = 0; index < snapshot.nodeCount; index += 1) {
        const count = snapshot.nodeEdges[index];
        if (count === 0) { continue; }
        for (let step = 0; step < count; step += 1, edge += 1) {
            if (!wanted.has(snapshot.edgeTo[edge])) { continue; }
            if (snapshot.edgeType[edge] === 6 || snapshot.edgeType[edge] === 7) { continue; } // weak/invisible edges keep nothing alive
            found.push({ from: index, to: snapshot.edgeTo[edge], type: snapshot.edgeType[edge], nameIndex: snapshot.edgeName[edge] });
        }
    }
    return found;
};

const ROOT_NAMES = new Set(['(GC roots)', '(Global handles)', '(Stack roots)', 'Window', 'global', 'Document']);
const isRootNode = (snapshot, index) => snapshot.nodeType[index] === 9 || ROOT_NAMES.has(snapshot.strings[snapshot.nodeName[index]] ?? '');

/**
 * The shortest retaining path from `targetIndex` up to a GC root, level by level, and the chain
 * that ends there (DevTools' retainer list, nearest first). `skipIds` are snapshot node ids that
 * are the probe's own references, so the answer is the app's reference and not this script's.
 */
const retainerChain = (snapshot, targetIndex, { maxDepth = 15, maxFrontier = 400, skipIds = new Set() } = {}) => {
    const skip = new Set();
    for (const id of skipIds) {
        const at = snapshot.nodeId.indexOf(id);
        if (at >= 0) { skip.add(at); }
    }
    const seen = new Set([targetIndex]);
    const parent = new Map();
    const levels = [];
    let frontier = new Set([targetIndex]);
    let terminal = null;
    for (let depth = 1; depth <= maxDepth && frontier.size && terminal === null; depth += 1) {
        const level = [];
        for (const edge of retainersOf(snapshot, frontier)) {
            if (seen.has(edge.from) || skip.has(edge.from)) { continue; }
            seen.add(edge.from);
            level.push(edge);
            if (!parent.has(edge.from)) { parent.set(edge.from, edge); }
        }
        levels.push(level);
        const root = level.find(edge => isRootNode(snapshot, edge.from));
        if (root) { terminal = root.from; }
        frontier = new Set(level.slice(0, maxFrontier).map(edge => edge.from));
    }
    const chain = [];
    let at = terminal;
    while (at !== null && parent.has(at)) {
        const edge = parent.get(at);
        chain.push(edge);
        if (edge.to === targetIndex) { break; }
        at = edge.to;
    }
    return { levels, chain, terminal };
};

/**
 * One sweep from the synthetic GC roots over every strong edge: the first edge that reaches a node.
 * Following `parentStep` from any node is a real retaining path to the roots, without re-scanning the
 * whole edge graph once per target.
 */
const rootSpanningTree = (snapshot, { skipWeakContainers = false } = {}) => {
    const { nodeCount, nodeType, edgeStart, edgeType, edgeTo, nodeName, strings } = snapshot;
    const skipNode = new Uint8Array(nodeCount);
    if (skipWeakContainers) {
        // V8 lists a WeakMap's ephemeron table in the graph; walking it proves nothing about who keeps
        // the value alive, so a second sweep that does not descend into weak containers is the real test.
        for (let index = 0; index < nodeCount; index += 1) {
            const name = strings[nodeName[index]] ?? '';
            if (/^(WeakMap|WeakSet|WeakRef|EphemeronHashTable)$/.test(name)) { skipNode[index] = 1; }
        }
    }
    // parentEdge[n] is the edge that first reaches n from the roots; parentFrom[n] is its source.
    const parentEdge = new Int32Array(nodeCount).fill(-1);
    const parentFrom = new Int32Array(nodeCount).fill(-1);
    const queue = new Uint32Array(nodeCount);
    let head = 0;
    let tail = 0;
    for (let index = 0; index < nodeCount; index += 1) {
        if (nodeType[index] === 9) { parentEdge[index] = -2; queue[tail] = index; tail += 1; }
    }
    while (head < tail) {
        const node = queue[head];
        head += 1;
        if (skipNode[node] === 1) { continue; }
        for (let edge = edgeStart[node]; edge < edgeStart[node + 1]; edge += 1) {
            if (edgeType[edge] === 6 || edgeType[edge] === 7) { continue; } // 6=weak, 7=invisible: they keep nothing alive
            const to = edgeTo[edge];
            if (parentEdge[to] !== -1) { continue; }
            parentEdge[to] = edge;
            parentFrom[to] = node;
            queue[tail] = to;
            tail += 1;
        }
    }
    return { parentEdge, parentFrom };
};

/** The retaining path root -> target (nearest last); empty when the node is not reachable from a root. */
const pathSteps = (snapshot, tree, index) => {
    const steps = [];
    let at = index;
    while (at >= 0 && tree.parentEdge[at] >= 0) {
        const edge = tree.parentEdge[at];
        steps.push({ from: tree.parentFrom[at], to: at, type: snapshot.edgeType[edge], nameIndex: snapshot.edgeName[edge] });
        at = tree.parentFrom[at];
        if (steps.length > 80) { break; }
    }
    return steps.reverse();
};

const ELEMENT_NAME_RE = /^(HTML|SVG|MathML|Text|Document|Comment|ShadowRoot)\w*/;

/**
 * Groups the detached DOM wrappers in the snapshot by the retaining path that holds them. A leak is
 * one large group, and the path names the holder: module-level variable, closure, native observer...
 * `detachedness` is 0 unknown, 1 attached, 2 detached.
 */
const analyzeDetached = (snapshot, tree) => {
    const groups = new Map();
    const byName = new Map();
    const layerRoots = [];
    // The probe stamps the leaked home layer root with `data-probe-leak-root="1"` right before the
    // snapshot, so the exact node can be found by name instead of by class-name guesswork.
    const markedRoots = [];
    let detachedKnown = 0;
    let longest = 0;
    for (let index = 0; index < snapshot.nodeCount; index += 1) {
        if (snapshot.nodeDetached[index] !== 2) { continue; }
        detachedKnown += 1;
        const name = snapshot.strings[snapshot.nodeName[index]] ?? '';
        if (!name) { continue; }
        byName.set(name, (byName.get(name) ?? 0) + 1);
        if (name.includes('data-probe-leak-root')) {
            markedRoots.push({ index, steps: pathSteps(snapshot, tree, index), leaf: name });
        }
        if (!ELEMENT_NAME_RE.test(name)) { continue; }
        const steps = pathSteps(snapshot, tree, index);
        if (steps.length > longest) { longest = steps.length; }
        // The root side of the path is what holds this wrapper: that is the grouping key.
        const key = steps.slice(0, 4).map(step => `${nodeText(snapshot, step.from).name.slice(0, 40)} --${edgeText(snapshot, step)}-->`).join(' ');
        if (!groups.has(key)) { groups.set(key, { key, count: 0, sample: index, steps, leaf: name }); }
        groups.get(key).count += 1;
        // The home layer root (Home.tsx's `div.absolute.inset-0`) is the leaked subtree's top node.
        if (layerRoots.length < 6 && /class="absolute inset-0"$/.test(name)) {
            layerRoots.push({ index, steps, leaf: name });
        }
    }
    const ranked = [...groups.values()].sort((left, right) => right.count - left.count).slice(0, 6);
    const names = [...byName.entries()].sort((left, right) => right[1] - left[1]).slice(0, 12);
    return { detachedKnown, longest, names, groups: ranked, layerRoots, markedRoots };
};

/** Every non-weak edge that points at one of the given nodes: "who holds this, and through which label". */
const directRetainers = (snapshot, wanted) => {
    const targets = new Set(wanted);
    const found = [];
    for (let node = 0; node < snapshot.nodeCount; node += 1) {
        for (let edge = snapshot.edgeStart[node]; edge < snapshot.edgeStart[node + 1]; edge += 1) {
            if (snapshot.edgeType[edge] === 6) { continue; }
            if (targets.has(snapshot.edgeTo[edge])) { found.push({ from: node, edge }); }
        }
    }
    return found;
};

const runRetainers = async (running, page) => {
    await openAlbumPage(page);
    await waitForWall(page);
    // The wall's landmarks are held from inside the page, so their identity survives the unmount;
    // these references are the probe's and are skipped when the retainers are read.
    const held = await page.evaluate(`(() => {
        const find = (selector) => document.querySelector(selector);
        window.__probeHeld = {
            tile: find('.bravais-tile'),
            poster: find('article.lattice-poster'),
            world: find('div.lattice-world'),
            wall: find('[data-library-stage="bravais"]'),
            homeLayer: find('[data-wall-handoff-layer="home"]'),
        };
        return Object.fromEntries(Object.entries(window.__probeHeld).map(([name, element]) => [name, Boolean(element)]));
    })()`);
    log(`held from Home: ${JSON.stringify(held)}`);

    // The one action that leaks: play from the album page. Home is unmounted under the player page.
    await clickOn(page, AT.seamPlay);
    await waitUntil(async () => await isThere(page, AT.playerPage), { what: 'the player page', timeoutMs: 20_000 });
    await waitForSound(page);
    await sleep(1500);
    await collectGarbage(page);
    const gone = await page.evaluate(`(() => {
        const top = (element) => { let node = element; while (node && node.parentElement) { node = node.parentElement; } return node ? { connected: node.isConnected, tag: node.tagName, cls: String(node.className).slice(0, 80) } : null; };
        return { tile: window.__probeHeld.tile && top(window.__probeHeld.tile), wall: window.__probeHeld.wall && top(window.__probeHeld.wall) };
    })()`);
    log(`after the player page: ${JSON.stringify(gone)}`);

    // Name the leaked root in the DOM itself: the serialized start tag travels into the heap snapshot as
    // the wrapper's name, so the snapshot can be pointed at THIS node instead of guessing by class.
    const marked = await page.evaluate(`(() => {
        const tile = window.__probeHeld.tile;
        let top = tile;
        while (top && top.parentElement) { top = top.parentElement; }
        if (!top) { return null; }
        top.setAttribute('data-probe-leak-root', '1');
        const chain = [];
        let node = tile;
        while (node && chain.length < 14) {
            const cls = String(node.className || '').split(/\\s+/).filter(Boolean).slice(0, 3).join('.');
            chain.push(node.tagName.toLowerCase() + (cls ? '.' + cls : ''));
            node = node.parentElement;
        }
        const field = top.querySelector('div.lattice-field');
        const track = top.querySelector('.bravais-seam-track');
        const contains = (outer, inner) => Boolean(outer && inner && (outer === inner || outer.contains(inner)));
        const parentOf = (element) => element && element.parentElement ? element.parentElement.tagName.toLowerCase() + '.' + String(element.parentElement.className).slice(0, 60) : null;
        return {
            marked: top.tagName.toLowerCase() + '|' + String(top.className),
            chain,
            fieldParent: parentOf(field),
            trackParent: parentOf(track),
            trackContainsField: contains(track, field),
            fieldContainsTrack: contains(field, track),
        };
    })()`);
    log(`marked the leaked root: ${JSON.stringify(marked)}`);

    const targets = [];
    // The heap profiler has to be on, or getHeapObjectId answers 0 for every object.
    await page.send('HeapProfiler.enable');
    const evaluateObject = async (expression, name) => {
        const { result } = await page.send('Runtime.evaluate', { expression, objectGroup: 'probe-held' });
        if (!result || !result.objectId) { return null; }
        const response = await page.send('HeapProfiler.getHeapObjectId', { objectId: result.objectId });
        const raw = response ? response.heapSnapshotObjectId : null;
        const entry = { name, heapId: raw === undefined || raw === null || raw === '' ? null : Number(raw), raw };
        targets.push(entry);
        return entry;
    };
    await evaluateObject('(() => { let node = window.__probeHeld.tile; while (node && node.parentElement) { node = node.parentElement; } return node; })()', 'leakedWallRoot');
    await evaluateObject('window.__probeHeld.tile', 'tile');
    await evaluateObject('window.__probeHeld.wall', 'wallStage');
    const self = await evaluateObject('window.__probeHeld', 'probeReference');
    await page.send('Runtime.releaseObjectGroup', { objectGroup: 'probe-held' }).catch(() => {});
    log(`heap ids: ${targets.map(target => `${target.name}=${target.raw === undefined ? 'undefined' : JSON.stringify(target.raw)}`).join(', ')}`);
    // The landmarks above are this probe's own references: drop them (and the inspector handles) before
    // the snapshot, or every retaining path would end in `window.__probeHeld` instead of in the app.
    await page.evaluate('window.__probeHeld = null; true');
    await collectGarbage(page);
    log('dropped the probe references and collected garbage before the snapshot');

    log(`taking the heap snapshot: ${HEAP_FILE}`);
    const bytes = await takeHeapSnapshot(running, page, HEAP_FILE);
    const snapshot = parseSnapshot(HEAP_FILE);
    log(`snapshot: ${(bytes / 1048576).toFixed(1)} MB, ${snapshot.nodeCount} nodes, ${snapshot.edgeCount} edges, ${snapshot.strings.length} strings`);

    // Retaining paths from one sweep over the heap graph: this works even when the CDP object handles
    // cannot be resolved (getHeapObjectId answered 0 for every object in the runs so far).
    const tree = rootSpanningTree(snapshot);
    const detached = analyzeDetached(snapshot, tree);
    log(`detachedness=2 nodes: ${detached.detachedKnown}; longest retaining path ${detached.longest}; names: ${detached.names.map(([name, count]) => `${count}x ${name.slice(0, 44)}`).join(' | ')}`);
    const printPath = (steps, label, { full = false } = {}) => {
        log(`    ${label}: ${steps.length} steps from a GC root`);
        const show = (step, at) => {
            const holder = nodeText(snapshot, step.from);
            log(`      ${String(at + 1).padStart(2)}. ${holder.type.padEnd(9)} ${holder.name.slice(0, 110)}`);
            log(`          --${edgeText(snapshot, step)}-->`);
        };
        if (full) {
            steps.forEach((step, at) => show(step, at));
            return;
        }
        const head = steps.slice(0, 10);
        const tail = steps.length > 18 ? steps.slice(-8) : [];
        head.forEach((step, at) => show(step, at));
        if (tail.length) {
            log(`      ... ${steps.length - head.length - tail.length} steps ...`);
            tail.forEach((step, at) => show(step, head.length + (steps.length - head.length - tail.length) + at));
        }
    };
    for (let rank = 0; rank < detached.groups.length; rank += 1) {
        const group = detached.groups[rank];
        log(`  detached group ${rank + 1}: ${group.count} wrappers, sample leaf ${group.leaf.slice(0, 80)}`);
        printPath(group.steps, `group ${rank + 1} path`, { full: rank === 0 });
    }
    detached.layerRoots.forEach((root, index) => {
        log(`  home-layer root ${index + 1}: ${root.leaf}`);
        printPath(root.steps, `layer root ${index + 1} path`);
    });
    // The decisive read: the exact node the probe stamped, its holder(s), and the full path to a GC root.
    const markedReport = [];
    const strictTree = rootSpanningTree(snapshot, { skipWeakContainers: true });
    for (const root of detached.markedRoots.slice(0, 3)) {
        log(`  MARKED leaked root: ${root.leaf.slice(0, 140)}`);
        printPath(root.steps, 'marked root path', { full: true });
        const holders = directRetainers(snapshot, [root.index]);
        const asText = holders.map(holder => ({ holder: nodeText(snapshot, holder.from), edge: edgeText(snapshot, holder.edge) }));
        log(`    direct retainers (${asText.length}): ${asText.map(item => `${item.holder.type} ${item.holder.name.slice(0, 90)} --${item.edge}-->`).join(' || ')}`);
        // Same node, re-walked without descending into WeakMap tables: if it is still reachable, this is
        // the path that would have to be cut to free the tree.
        const strictSteps = pathSteps(snapshot, strictTree, root.index);
        log(`    STRICT path (no WeakMap/BFS shortcut): ${strictSteps.length} steps`);
        printPath(strictSteps, 'strict marked-root path', { full: true });
        markedReport.push({ leaf: root.leaf, steps: root.steps.map(step => ({ holder: nodeText(snapshot, step.from), edge: edgeText(snapshot, step), holds: nodeText(snapshot, step.to).name.slice(0, 80) })), strictSteps: strictSteps.map(step => ({ holder: nodeText(snapshot, step.from), edge: edgeText(snapshot, step), holds: nodeText(snapshot, step.to).name.slice(0, 80) })), directRetainers: asText });
    }
    log(`  marked roots in the heap: ${detached.markedRoots.length}`);

    // What the heap itself says about the three suspects and about native holders.
    const interesting = ['ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'Animation', 'KeyframeEffect', 'HTMLCanvasElement', 'Detached'];
    const seenNames = new Map();
    for (let index = 0; index < snapshot.nodeCount; index += 1) {
        const name = snapshot.strings[snapshot.nodeName[index]] ?? '';
        if (!name) { continue; }
        for (const word of interesting) {
            if (name.includes(word)) { seenNames.set(`${word} ${name.slice(0, 60)}`, (seenNames.get(`${word} ${name.slice(0, 60)}`) ?? 0) + 1); break; }
        }
    }
    const natives = [...seenNames.entries()].sort((left, right) => right[1] - left[1]).slice(0, 12);

    const report = { at: new Date().toISOString(), profile: PROFILE_KIND, heapFile: HEAP_FILE, bytes, held, gone, marked, markedRoots: markedReport, snapshot: { nodes: snapshot.nodeCount, edges: snapshot.edgeCount, strings: snapshot.strings.length }, natives, detached: { known: detached.detachedKnown, names: detached.names, groups: detached.groups.map(group => ({ count: group.count, heldVia: group.key })) }, targets: [] };
    const skipIds = new Set(self && self.heapId !== null ? [self.heapId] : []);
    for (const target of targets) {
        const index = target.heapId === null ? -1 : snapshot.nodeId.indexOf(target.heapId);
        if (index < 0) { log(`  ${target.name}: not in the snapshot`); continue; }
        const description = nodeText(snapshot, index);
        const { chain, levels, terminal } = retainerChain(snapshot, index, { skipIds });
        const read = {
            name: target.name,
            heapId: target.heapId,
            description,
            directRetainers: levels[0].map(edge => ({ holder: nodeText(snapshot, edge.from), edge: edgeText(snapshot, edge) })),
            chain: chain.map(step => ({ holder: nodeText(snapshot, step.from), edge: edgeText(snapshot, step), holds: nodeText(snapshot, step.to).name.slice(0, 80) })),
            terminal: terminal === null ? null : nodeText(snapshot, terminal),
        };
        report.targets.push(read);
        log('');
        log(`${target.name}: ${description.type} ${description.name}`);
        log(`  distance 1..${read.chain.length}${read.terminal ? `, reaching ${read.terminal.type} ${read.terminal.name}` : ' (no path to a GC root)'}:`);
        read.chain.forEach((step, depth) => {
            log(`  ${String(depth + 1).padStart(2)}. ${step.holder.type.padEnd(9)} ${step.holder.name.slice(0, 90)}`);
            log(`      via ${step.edge}  (holds ${step.holds})`);
        });
        if (read.directRetainers.length > 3) {
            log(`  (${read.directRetainers.length} direct retainers; first 3: ${read.directRetainers.slice(0, 3).map(item => `${item.holder.name.slice(0, 40)} via ${item.edge}`).join(' | ')})`);
        }
        const chainText = read.chain.map(step => `${step.holder.type}:${step.holder.name} ${step.edge}`).join(' <- ');
        const holds = {
            playerOverlayLayoutEntriesMap: /Map|entries|read|register/.test(chainText),
            wallHandoffPeerSlot: /peer/i.test(chainText),
            temperaInkCanvasArray: /HTMLCanvasElement|inkCanvas/i.test(chainText),
        };
        read.holds = holds;
        log(`  suspects: playerOverlayLayout entries/Map=${holds.playerOverlayLayoutEntriesMap}  useWallHandoffStore peer=${holds.wallHandoffPeerSlot}  temperaInkFlash inkCanvases=${holds.temperaInkCanvasArray}`);
    }

    const textFile = path.join(APP_BUILD_DIR, 'probe-retainers.txt');
    const lines = [];
    lines.push(`retainer report ${report.at}, heap ${report.heapFile} (${(bytes / 1048576).toFixed(1)} MB)`);
    for (const read of report.targets) {
        lines.push('');
        lines.push(`${read.name}: ${read.description.type} ${read.description.name}`);
        for (let depth = 0; depth < read.chain.length; depth += 1) {
            const step = read.chain[depth];
            lines.push(`  ${String(depth + 1).padStart(2)}. ${step.holder.type} ${step.holder.name}   via ${step.edge}   (holds ${step.holds})`);
        }
        if (read.terminal) { lines.push(`  -> ${read.terminal.type} ${read.terminal.name}`); }
        else { lines.push('  -> no path to a GC root'); }
    }
    lines.push('', 'native-ish nodes in the heap:');
    for (const [name, count] of natives) { lines.push(`  ${String(count).padStart(6)}  ${name}`); }
    fs.writeFileSync(textFile, lines.join('\n'));
    fs.writeFileSync(path.join(APP_BUILD_DIR, 'probe-retainers.json'), JSON.stringify(report, null, 1));
    log('');
    log(`native-ish nodes by name (heap): ${natives.map(([name, count]) => `${count}x ${name}`).join(' | ') || 'none'}`);
    log(`written: ${textFile}`);
};

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

const profileDir = copyProfile(TEMPLATE[PROFILE_KIND], `probe-nodes-${PROFILE_KIND}`);
const homePictures = (() => {
    const file = path.join(TEMPLATE[PROFILE_KIND], 'template.json');
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')).homePictures ?? 0) : 0;
})();

const startedAt = Date.now();
const running = await launchApp({ profileDir, homePictures });
const entries = [];
const roundTotals = [];
let startup;
try {
    await running.waitFor('did-finish-load', 120_000);
    const page = await attachPage(running);
    startup = await waitForUsable(page);
    await page.enable();
    await page.evaluate(INJECT);
    const injected = await page.evaluate('window.__domProbe ? "ok" : "missing"');
    log(`probe page-side installed: ${injected}; profile ${PROFILE_KIND} (${profileDir})`);

    if (RETAINERS) {
        await runRetainers(running, page);
    } else {
    // The player page needs a song, as in `readyForSwitches`.
        await openAlbumPage(page);
        await clickOn(page, AT.seamPlay);
        await waitForSound(page);
        await sleep(3000);
        await page.press(KEYS.escape);
        await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), { what: 'the album page', timeoutMs: 15_000 });
        await sleep(800);
        await leaveCollection(page);
        await sleep(800);

        const start = await readState(page);
        log(`start: ${start.total} elements (CDP Nodes ${start.cdpNodes}, listeners ${start.cdpListeners}, documents ${start.cdpDocuments}); selectors ${JSON.stringify(start.selectors)}`);
        log(`body children: ${start.bodyChildren.map(child => `${child.what}(${child.size})`).join(' | ') || 'none'}`);
        const startDetached = await detachedAudit(page);
        log(`start detached: ${startDetached.detached} elements held outside the document, in ${startDetached.detachedSubtreeNodes} nodes; attached ${startDetached.attached}`);

        for (let round = 0; round <= ROUNDS; round += 1) {
            const measured = round > WARMUP - 1 && round >= WARMUP;
            if (round === 0) {
                log(`warm-up round${WARMUP > 1 ? ` of ${WARMUP}` : ''} (not recorded)`);
            }
            const roundTotal = { round, measured, actions: [], delta: 0, cdpDelta: 0, listenersDelta: 0 };
            if (round > 0 && (await isThere(page, { selector: '[data-bravais-settling]' }))) {
                await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'the wall to settle', timeoutMs: 20_000 });
            }
            for (let index = 0; index < ROUND_ACTIONS.length; index += 1) {
                const action = ROUND_ACTIONS[index];
                if (measured) {
                    const entry = await measureAction(page, action, round, index);
                    roundTotal.actions.push(entry);
                } else {
                    try {
                        await action.run(page);
                        await sleep(SETTLE_MS);
                    } catch (error) {
                        log(`  (warm-up ${action.id} failed: ${String(error.message ?? error).slice(0, 200)})`);
                        await recoverToHome(page).catch(() => {});
                    }
                }
            }
            if (measured) {
                roundTotal.delta = roundTotal.actions.reduce((sum, entry) => sum + entry.delta, 0);
                roundTotal.cdpDelta = roundTotal.actions.reduce((sum, entry) => sum + entry.cdpDelta, 0);
                roundTotal.listenersDelta = roundTotal.actions.reduce((sum, entry) => sum + entry.listenersDelta, 0);
                roundTotal.detachedDelta = roundTotal.actions.reduce((sum, entry) => sum + entry.detachedDelta, 0);
                roundTotal.detachedNodesDelta = roundTotal.actions.reduce((sum, entry) => sum + entry.detachedNodesDelta, 0);
                roundTotals.push(roundTotal);
                log(`round ${round} total: document ${roundTotal.delta}, cdp Nodes ${roundTotal.cdpDelta}, detached elements ${roundTotal.detachedDelta}, detached subtree nodes ${roundTotal.detachedNodesDelta}, listeners ${roundTotal.listenersDelta}`);
            }
        }

        const end = await readState(page);
        await collectGarbage(page);
        const endDetached = await detachedAudit(page);
        log(`end: ${end.total} elements in the document (CDP Nodes ${end.cdpNodes}, listeners ${end.cdpListeners}); ${endDetached.detached} elements detached and held, in ${endDetached.roots.length ? `${endDetached.roots.length}+ subtrees, ${endDetached.detachedSubtreeNodes} nodes` : 'no subtree'}; attached ${endDetached.attached}`);
        for (const root of endDetached.roots.slice(0, 6)) {
            log(`  held subtree: ${String(root.nodes).padStart(6)} nodes/${String(root.size).padStart(5)} elements  ${root.what}`);
            log(`    it sits in: ${(root.parents || []).join(' < ') || '(no parent: the root of its own detached tree)'}`);
            log(`    react owner of the root: ${root.owner ?? '(none)'}`);
        }
        for (const signature of endDetached.signatures.slice(0, 8)) {
            log(`  held elements with signature: ${String(signature.count).padStart(5)}  ${signature.what}`);
        }
        for (const sample of endDetached.samples.slice(0, 3)) {
            log(`  sample: ${sample.what}`);
            log(`    in: ${sample.parents.join(' < ')}`);
            log(`    react owners: ${sample.owner ?? '(no react fiber)'}`);
        }

        // What the probe is for, said as verdicts rather than numbers a reader has to compare: nothing a
        // round did is still held outside the document, and the document does not grow round to round
        // (a round that nets +hundreds of nodes each time is the shape of a leak, even when each single
        // action looks small).
        const detachedLeaks = entries.filter(entry => entry.detachedDelta !== 0 || entry.detachedNodesDelta !== 0);
        const documentPerRound = roundTotals.map(round => round.delta);
        const cdpPerRound = roundTotals.map(round => round.cdpDelta);
        const documentGrowsRoundToRound = roundTotals.length >= 2
        && roundTotals[roundTotals.length - 1].delta > roundTotals[0].delta + 50;
        const nodeChecks = {
            detachedFree: detachedLeaks.length === 0,
            detachedLeaks: detachedLeaks.map(entry => ({
                action: entry.action,
                round: entry.round,
                elements: entry.detachedDelta,
                nodes: entry.detachedNodesDelta,
            })),
            documentPerRound,
            cdpNodesPerRound: cdpPerRound,
            documentGrowsRoundToRound,
            cdpNodesFrom: start.cdpNodes,
            cdpNodesTo: end.cdpNodes,
        };
        log(`checks: detached-free ${nodeChecks.detachedFree ? 'yes' : `no (${detachedLeaks.length} of ${entries.length} actions)`}; document per round ${documentPerRound.join(', ') || '-'}; CDP Nodes ${start.cdpNodes} -> ${end.cdpNodes}${documentGrowsRoundToRound ? ' (grows round to round)' : ''}`);

        // Per action, over the measured rounds: what it costs and where.
        const byAction = new Map();
        for (const entry of entries) {
            if (!byAction.has(entry.action)) {
                byAction.set(entry.action, []);
            }
            byAction.get(entry.action).push(entry);
        }
        const actionSummary = [...byAction.entries()].map(([id, list]) => ({
            id,
            rounds: list.length,
            delta: list.map(entry => entry.delta),
            cdpDelta: list.map(entry => entry.cdpDelta),
            listenersDelta: list.map(entry => entry.listenersDelta),
            detachedDelta: list.map(entry => entry.detachedDelta),
            detachedNodesDelta: list.map(entry => entry.detachedNodesDelta),
            added: list.map(entry => entry.added),
            removed: list.map(entry => entry.removed),
            removedRoots: list.flatMap(entry => (entry.removedRoots || []).slice(0, 2).map(root => ({ size: root.size, what: root.what, out: root.container[0] ?? null, containerAttached: root.containerAttached }))),
            containers: list.flatMap(entry => entry.groups.slice(0, 2).map(group => ({ size: group.size, root: group.root, under: group.container[0] ?? 'BODY' }))),
            detachedRoots: list.flatMap(entry => entry.detached.roots.slice(0, 3).map(root => ({ nodes: root.nodes, elements: root.size, what: root.what }))),
        }));

        const result = {
            area: 'probe-nodes',
            at: new Date().toISOString(),
            tookSeconds: Math.round((Date.now() - startedAt) / 1000),
            profile: { kind: PROFILE_KIND, template: TEMPLATE[PROFILE_KIND], dir: profileDir, homePictures },
            startup: { usable: startup, start: { ...start, bodyChildren: start.bodyChildren, detached: startDetached }, end, endDetached },
            rounds: roundTotals,
            actions: entries,
            actionSummary,
            checks: nodeChecks,
        };
        fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
        fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 1));
        log(`written: ${OUT_FILE}`);

        // The table this probe exists for, on the console.
        log('');
        log('action                round  docDelta  cdpNodes  detachedEl  detachedNodes  listeners  biggest held subtree after the action');
        for (const entry of entries) {
            const held = entry.detached.roots[0];
            log(`${String(entry.action).padEnd(21)} ${String(entry.round).padStart(5)} ${String(entry.delta).padStart(9)} ${String(entry.cdpDelta).padStart(9)} ${String(entry.detachedDelta).padStart(11)} ${String(entry.detachedNodesDelta).padStart(14)} ${String(entry.listenersDelta).padStart(10)}  ${held ? `${held.nodes}n ${held.what}` : '-'}`);
        }
    }
} finally {
    await running.close().catch(() => {});
    removeFolder(profileDir);
    log(`the app is closed; ${Math.round((Date.now() - startedAt) / 1000)} s in all`);
}
