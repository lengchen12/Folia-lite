import { sleep } from '../rig.mjs';

// dev/perf/app/drive.mjs
// What a person does in the app, done through the DevTools protocol: real mouse clicks at the place
// an element is drawn and real key presses. Nothing here calls into the app's code; the app is
// found by what it shows (the English names of its buttons: the app is started with --lang=en-US).

/** Calls one function of the recorder in the page (dev/perf/app/probe.cjs). */
export const ask = (page, name, ...args) => page.evaluate(`window.__perfApp.${name}(${args.map(arg => JSON.stringify(arg)).join(', ')})`);

export const KEYS = {
    escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
    enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
    // Ctrl + arrow: the app's keys for the next and the previous track.
    nextTrack: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, modifiers: 2 },
    previousTrack: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, modifiers: 2 },
    selectAll: { key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 },
};

/** The places of the app the runner looks for, by what the app shows. */
export const AT = {
    releaseNotesClose: { selector: '[data-testid=release-notes-close]' },
    useThisView: { selector: 'button', text: 'Use this', exact: true },
    ponderOpen: { selector: '[data-testid=ponder-onboarding-open-button]' },
    ponderStage: { selector: '[data-testid=ponder-stage]' },
    // The home page's 「…」 menu, which is where the folder import lives since the old info strip's
    // Folder tab went (2026-11-15). Three ways to the same menu, in the order tried: the seam dock's
    // own More button (a data attribute, so the surest), the middle bar's More icon, and the middle
    // bar's icon column by position (the middle bar's buttons carry no data attribute).
    seamMore: { selector: '[data-bravais-seam-action="more"]' },
    homeMenu: { selector: 'button', label: 'More', labelExact: true },
    midBarMore: { selector: '.mb-root .mb-c4__icons .mb-icon', nth: 1 },
    importFolder: { selector: '[data-bravais-seam-action="home-import-folder"]' },
    // The middle bar: the places a person goes from the wall without touching a card. Two ways in —
    // the seam dock's own tools (data attributes, but they are folded away while the seam is a
    // spine or hidden) and the middle bar's row (always there, but labelled in hardcoded Chinese, and
    // which of its three shapes is mounted depends on the window's width). Both are listed; the
    // look for a click skips whatever is hidden, so whichever is on screen is the one that is used.
    settingsButton: { selector: '[data-bravais-seam-action="settings"], .mb-icon[aria-label="设置"], .mb-slim__icon[aria-label="设置"], .mb-search[aria-label="设置"]' },
    searchButton: { selector: '[data-bravais-seam-action="search"], .mb-search, .mb-slim__icon[aria-label="搜索"]' },
    queueButton: { selector: '[data-bravais-seam-action="queue"], .mb-nav__item--queue' },
    // The queue collage has its own way in: the seam's queue tool calls `onOpenLattice` and turns the
    // wall itself into the collage (useBravaisHomeChrome.ts, `id: 'queue'`). The middle bar's queue
    // item is a different place — it opens the queue panel over the page — so it is not offered here.
    queueCollage: { selector: '[data-bravais-seam-action="queue"]' },
    // The wall itself: one stage, and the surface it is showing. Only the collection and artist
    // surfaces carry `data-library-renderer`; the home wall is `[data-library-surface="home"]`.
    stage: { selector: '[data-library-stage="bravais"]' },
    homeSurface: { selector: '[data-library-surface="home"]' },
    collectionSurface: { selector: '[data-library-surface="collection"]' },
    artistSurface: { selector: '[data-library-surface="artist"]' },
    // The seam: its title, the way back out of a collection, and the Play of the scope in front.
    seamTitle: { selector: '[data-bravais-seam-title]' },
    seamHome: { selector: '[data-bravais-seam-action="folder-home"], [data-bravais-seam-action="home"], [data-bravais-seam-action="album-home"], [data-bravais-seam-action="artist-home"]' },
    seamPlay: { selector: '[data-bravais-seam-action="play-scope"]' },
    seamList: { selector: '[data-bravais-seam-action="list"]' },
    // What the middle bar's tools bring up.
    settings: { selector: '[role=dialog]' },
    // 一条不会自己消失的状态提示（例如第一次开设置时「主题生成已切换为封面取色」），浮在中栏
    // 图标上方，不关掉就会挡住下一次点击。
    toastClose: { selector: '.status-toast-close' },
    searchSeam: { selector: '[data-bravais-search]' },
    searchBox: { selector: '[data-bravais-search] input[name="bravais-search"]' },
    searchPage: { selector: '[data-bravais-search-list]' },
    // The queue collage: its section, and the App-level layer that only exists while it is up (the
    // cheapest "it is open" probe — the wall and the collage share `.lattice-root`).
    queueRoot: { selector: 'section.lattice-queue-root' },
    queueLayer: { selector: '[data-wall-handoff-layer="lattice"]' },
    // The player page is a page of its own since 2026-11-18 (`data-player-page` only while it shows).
    // Its node is `display: contents`, so it has no box of its own: a look for it must not ask for one.
    playerPage: { selector: '[data-player-page]', shown: false },
    // The song that is playing, named by the capsule: the in-app card that used to say it is gone.
    // The bar has three shapes (wide, compact, and the next-up preview) and no data attribute on the
    // title itself. What the title row shows is split in layers inside the title navigator
    // (TrackTitleNavigator.tsx): the current title and, while a change is being previewed, the one
    // it will go to. Both are read here. The width-basis span next to them is `visibility: hidden`
    // on purpose and the recorder only reads what is shown, so it is no use here.
    // Plain selector strings: a watch's `scope` / `selector` is handed to querySelectorAll as it is.
    songName: '[data-ponder="player-bar"] [class~="group/title"] div.absolute.inset-0 span, [data-ponder="player-bar"] .capsule__title',
    songBar: { selector: '[data-ponder="player-bar"]' },
    // The capsule's cover: the bead on the rail at rest, the cover button once the bar is open.
    songCover: '.capsule__bead img, .capsule__cover img',
    // What a person reaches without leaving the wall: the capsule's bead at rest, then the buttons the
    // open bar names. The cover is also its play/pause button (`CapsuleCoverButton.tsx`).
    capsuleBead: { selector: '.capsule__bead' },
    capsulePause: { selector: 'button', label: 'Pause', labelExact: true },
    capsuleCover: { selector: '.capsule__cover' },
};

export const waitUntil = async (test, { timeoutMs = 20_000, everyMs = 100, what = 'a condition' } = {}) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const value = await test();
        if (value) {
            return value;
        }
        if (Date.now() > deadline) {
            throw new Error(`[perf] waited ${timeoutMs} ms for ${what}`);
        }
        await sleep(everyMs);
    }
};

/**
 * Where an element is, once it is in the page, inside the window, nothing lies over it and it has
 * stopped moving: `looks` looks 120 ms apart find it in the same place with nothing over it. A
 * button that is still flying in, or that other things still fly across, would not be under the
 * click any more.
 */
export const locate = async (page, query, { timeoutMs = 15_000, looks = 2 } = {}) => {
    let last = null;
    try {
        return await waitUntil(async () => {
            last = await ask(page, 'locate', query);
            if (!last?.reachable) {
                return null;
            }
            for (let look = 1; look < looks; look += 1) {
                await sleep(120);
                const again = await ask(page, 'locate', query);
                if (!again?.reachable || again.x !== last.x || again.y !== last.y || again.width !== last.width) {
                    return null;
                }
            }
            return last;
        }, { timeoutMs, what: JSON.stringify(query) });
    } catch (error) {
        const offered = await ask(page, 'list', { selector: 'button, [role=button], input, [data-testid]' }, 30);
        throw new Error(`${error.message}${last ? ' (it is there, but something lies over it)' : ''}; the page offers: ${offered.map(entry => entry.label || entry.text || entry.testId).filter(Boolean).join(' | ').slice(0, 600)}`);
    }
};

export const clickOn = async (page, query, options) => {
    const at = await locate(page, query, options);
    await page.click(at.x, at.y);
    return at;
};

export const isThere = async (page, query) => (await ask(page, 'count', query)) > 0;
export const waitFor = (page, query, options = {}) => waitUntil(() => isThere(page, query), { what: JSON.stringify(query), ...options });
export const waitGone = (page, query, options = {}) => waitUntil(async () => !(await isThere(page, query)), { what: `${JSON.stringify(query)} to go`, ...options });

/** The home page is the one with no hash of its own: a collection, the settings and the search all have one. */
export const atHome = async (page) => {
    const hash = await ask(page, 'hash');
    return hash === '' || hash === '#home';
};
export const waitForHome = (page, options = {}) => waitUntil(() => atHome(page), { what: 'the home page', ...options });

/**
 * A new user's first minutes: the release notes, the choice of the view Play opens (the default,
 * the visualizer, is kept) and the Ponder introduction. Each is answered the way a person would,
 * so the profile that is measured afterwards is one that has been used.
 */
export const passFirstRun = async (page) => {
    const done = [];
    let quietRounds = 0;
    while (quietRounds < 6) {
        if (await isThere(page, AT.releaseNotesClose)) {
            await clickOn(page, AT.releaseNotesClose);
            done.push('release notes closed');
        } else if (await isThere(page, AT.useThisView)) {
            await clickOn(page, AT.useThisView);
            done.push('view opened by Play: the default kept');
        } else if (await isThere(page, AT.ponderStage)) {
            await page.press(KEYS.escape);
            done.push('Ponder introduction left');
        } else if (await isThere(page, AT.ponderOpen)) {
            await clickOn(page, AT.ponderOpen);
            await waitFor(page, AT.ponderStage);
            done.push('Ponder introduction opened');
        } else {
            quietRounds += 1;
            await sleep(500);
            continue;
        }
        quietRounds = 0;
        await sleep(900);
    }
    return done;
};

/**
 * Opens the home page's 「…」 menu, the one that holds Import Folder. Pressing 「…」 while the seam is
 * folded unfolds it and opens the menu in the same press, so the menu is waited for rather than
 * assumed. Every trigger is a real click; the first one that brings the menu up wins.
 */
const openHomeMenu = async (page) => {
    if (await isThere(page, AT.importFolder)) {
        return;
    }
    for (const trigger of [AT.seamMore, AT.homeMenu, AT.midBarMore]) {
        if (!(await isThere(page, trigger))) {
            continue;
        }
        await clickOn(page, trigger).catch(() => {});
        const opened = await waitUntil(() => isThere(page, AT.importFolder), { timeoutMs: 6000, what: 'the home menu' }).catch(() => null);
        if (opened) {
            return;
        }
    }
    throw new Error('[perf] no menu with Import Folder on the home page (' + JSON.stringify(await ask(page, 'list', { selector: 'button' }, 40)) + ')');
};

/**
 * Imports a folder the way the app does it, with one step replaced: the system's folder dialog.
 * The folder is dropped on the page (a real drop of a real path, through the DevTools protocol),
 * which gives the page the same kind of handle the dialog would; `showDirectoryPicker` is then
 * made to answer with that handle, and the app's own Import Folder item is clicked. Everything
 * after the dialog is the app's: the scan, the metadata reader, the covers, the stored library.
 */
export const importFolder = async (page, folder) => {
    await page.evaluate(`(() => {
        window.__perfDropped = null;
        const onOver = (event) => { event.preventDefault(); event.stopPropagation(); };
        const onDrop = (event) => {
            event.preventDefault();
            event.stopPropagation();
            window.removeEventListener('dragover', onOver, true);
            window.removeEventListener('drop', onDrop, true);
            event.dataTransfer.items[0].getAsFileSystemHandle().then((handle) => { window.__perfDropped = handle; });
        };
        window.addEventListener('dragover', onOver, true);
        window.addEventListener('drop', onDrop, true);
    })()`);
    const data = { items: [], files: [folder], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await page.send('Input.dispatchDragEvent', { type, x: 960, y: 600, data });
        await sleep(100);
    }
    const name = await waitUntil(() => page.evaluate('window.__perfDropped ? window.__perfDropped.name : null'), { what: 'the dropped folder\'s handle' });
    await page.evaluate(`(() => {
        const handle = window.__perfDropped;
        const real = window.showDirectoryPicker;
        window.showDirectoryPicker = async () => { window.showDirectoryPicker = real; return handle; };
    })()`);
    await openHomeMenu(page);
    await clickOn(page, AT.importFolder);
    return name;
};

/**
 * The tiles of one kind on the wall, in the order the wall drew them, with the fields the recorder
 * gives every element (`reachable` says nothing else lies over its centre). The wall is a huge
 * world plane: most tiles of a card are off screen, and the ones on screen may be partly under the
 * seam, so "the first match" is not good enough — see clickWallTile.
 */
const wallTiles = async (page, kind, text = null) => {
    // `kind` may be one kind or several: the imported folder is a folder on the home wall, but the
    // albums inside it are album tiles, and a caller that only knows the name does not care which.
    const kinds = Array.isArray(kind) ? kind : [kind];
    const selector = kinds.map(one => `.bravais-tile[data-bravais-kind="${one}"]`).join(', ');
    const query = { selector, ...(text ? { text } : {}) };
    const tiles = await ask(page, 'list', query, 80);
    return tiles.filter(tile => tile.width >= 40 && tile.height >= 40);
};

/**
 * Clicks the tile of this kind (and, when given, whose text contains this) that sits most squarely
 * in the middle of the window and can be clicked where it is drawn: tiles further out lean away and
 * overlap their neighbours, and a click at their centre lands on whichever tile is drawn in front.
 */
export const wallTileAt = async (page, kind, text = null, { timeoutMs = 30_000 } = {}) => {
    return waitUntil(async () => {
        const tiles = (await wallTiles(page, kind, text)).filter(tile => tile.reachable);
        if (tiles.length === 0) {
            return null;
        }
        const middle = { x: 960, y: 540 };
        const distance = tile => Math.hypot(tile.x - middle.x, tile.y - middle.y);
        return [...tiles].sort((left, right) => distance(left) - distance(right))[0];
    }, { timeoutMs, what: `a clickable ${Array.isArray(kind) ? kind.join('/') : kind} tile${text ? ` saying "${text}"` : ''}` }).catch(async (error) => {
        const offered = await ask(page, 'list', { selector: '.bravais-tile' }, 20);
        throw new Error(`${error.message}; the wall shows: ${offered.map(tile => tile.text || tile.label).filter(Boolean).join(' | ').slice(0, 400)}`);
    });
};

export const clickWallTile = async (page, kind, text = null, options) => {
    const picked = await wallTileAt(page, kind, text, options);
    await page.click(picked.x, picked.y);
    return picked;
};

/**
 * Opens one folder from the wall: a click on its card, then the app's own push into the collection
 * (the page gets `#collection/...` and the wall switches to the collection surface).
 */
export const openCollection = async (page, name) => {
    // Both shapes are named the same way on the wall and both open a collection: the imported folder
    // (kind `folder`) and the albums inside it (kind `album`).
    await clickWallTile(page, ['folder', 'album'], name);
    await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), { what: `the page of "${name}"`, timeoutMs: 30_000 });
    // The wall's flip: wait for the stage to say it has settled, so a switch measured next is a
    // switch and not the end of this one.
    await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'the wall to settle', timeoutMs: 20_000 });
};

/**
 * Pushes one album on top of the collection in front, the way a person does it: a click on one of
 * its tracks opens the focus card, and the card's album button opens the album's own page.
 */
export const openAlbumOfTrack = async (page) => {
    await clickWallTile(page, 'track');
    await clickOn(page, { selector: '[data-bravais-action="open-album"]' });
    await waitUntil(async () => (await ask(page, 'hash')).startsWith('#collection'), { what: 'the album page', timeoutMs: 20_000 });
    await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'the wall to settle', timeoutMs: 20_000 });
};

/**
 * Leaves the pages in front for Home, the way a person does it: the seam's own way home, once per
 * layer. A folder opened from the wall sits on top of the folder it was opened from (the wall keeps
 * its stack), so one press of the seam's home goes up one layer, not to the top.
 */
export const leaveCollection = async (page) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        if (await atHome(page)) {
            return;
        }
        if (!(await isThere(page, AT.seamHome))) {
            break;
        }
        await clickOn(page, AT.seamHome);
        await waitUntil(async () => !(await isThere(page, { selector: '[data-bravais-settling]' })), { what: 'the wall to settle', timeoutMs: 20_000, everyMs: 150 });
        await sleep(500);
    }
    await waitForHome(page);
};

/** The pictures of the home page, and which of them is the widest (the card the wall put in front). */
export const homeCards = async (page) => {
    const pictures = (await ask(page, 'list', { selector: 'img' }, 80))
        .filter(picture => picture.width >= 60 && picture.width <= 500 && picture.y > 300 && picture.y < 700)
        .sort((left, right) => left.x - right.x);
    const centre = pictures.reduce((best, picture) => (!best || picture.width > best.width ? picture : best), null);
    return { pictures, centre };
};


/** The state of the audio element that is playing (the app has two; one is used at a time outside automix). */
export const playingAudio = async (page) => {
    const elements = await ask(page, 'audio');
    return elements.find(element => !element.paused && element.src) ?? null;
};

/** Waits until a song is playing and its clock moves. */
export const waitForSound = (page, options = {}) => waitUntil(async () => {
    const audio = await playingAudio(page);
    return audio && audio.currentTime > 0.2 ? audio : null;
}, { what: 'a song to play', ...options });

/**
 * Keeps a measurement away from the end of a song: when the playing song has less than `needSeconds`
 * left, it waits for the next one to have started. (The queue goes on by itself; a change of song in
 * the middle of a page switch would be measured as part of the switch.)
 */
export const awayFromSongEnd = async (page, needSeconds = 8) => {
    for (;;) {
        const audio = await playingAudio(page);
        if (!audio) {
            return false;
        }
        if (audio.duration - audio.currentTime >= needSeconds && audio.currentTime >= 4) {
            return true;
        }
        await sleep(500);
    }
};
