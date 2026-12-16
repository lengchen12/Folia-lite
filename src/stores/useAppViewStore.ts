import { create } from 'zustand';
import type React from 'react';
import type { PanelTab } from '../components/UnifiedPanel';
import type { LibraryQueryPort } from '../library/core/shared/session.contract';
import type { SmartPlaylistId } from '../types/localDiscover';
import { DEFAULT_SMART_PLAYLIST_ID } from '../services/discover/smartPlaylists';
import { dayKeyOf } from '../services/discover/seededDraw';
import { getStoredString, readStoredString, setStoredString } from './storagePrimitives';
import { parseSearchHash } from '../library/search/searchRoute';
import { defaultSmartPlaylist } from './useSmartPlaylistSettingsStore';
import { startupPageOf } from './useStartupPageStore';

// src/stores/useAppViewStore.ts
// Which surface the app is showing, and the unified panel's own open/tab state.
//
// `view` was a useState inside useAppNavigation and reached ~25 places in App.tsx; the panel state
// was two more useStates in App.tsx handed down through the player-panel model. Both are read far
// from where they were declared, which is exactly what a store is for.
//
// The navigation *actions* deliberately stay in useAppNavigation: they drive window.history and
// carry refs, and nothing outside that hook should be able to move the view without going through
// them. This store is the readable truth about where the app is, not a second way to navigate.

/**
 * The 换一批 counter, kept for the day it belongs to.
 *
 * It seeds the whole discover page, so a reload that reset it to zero would draw a different set of
 * songs — and, before the review learned to follow the day, a second review. Reloading a page is not
 * a request for another page, so the counter is remembered; the day it was counted on is remembered
 * with it, and a new day starts from zero.
 */
const NONCE_KEY = 'discover_nonce';

const readStoredNonce = (): number => {
    try {
        const raw = getStoredString(NONCE_KEY, '');
        if (!raw) return 0;
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return 0;
        const { day, nonce } = parsed as { day?: unknown; nonce?: unknown };
        if (day !== dayKeyOf(Date.now())) return 0;
        return typeof nonce === 'number' && Number.isFinite(nonce) && nonce > 0 ? Math.floor(nonce) : 0;
    } catch {
        return 0;
    }
};

const rememberNonce = (nonce: number): void => {
    try {
        setStoredString(NONCE_KEY, JSON.stringify({ day: dayKeyOf(Date.now()), nonce }));
    } catch {
        // A counter that cannot be saved costs a redraw, not the page.
    }
};

export type AppView = 'home' | 'player' | 'lattice';

/**
 * What the wall (the 'lattice' view) shows: the play queue, the entries of the explore page, or
 * the random discovery page (M3-06a).
 */
export type LatticeSource = 'queue' | 'discover';

/**
 * A surface that reads typed characters as filter input — today the three home grids. It hands the
 * palette everything needed to stand in as its filter box, so there is one input, one command and
 * one place that knows what typing means, instead of a keydown listener and an `<input>` copied
 * into every grid.
 *
 * `getAnchor` is the element the palette portals its inline shell into. Each grid already places
 * its own box, and the palette borrowing that position is what keeps the box exactly where it was.
 */
/** What a surface can ask the palette for. See `commandPaletteRequest`. */
export type CommandPaletteRequest =
    | { seq: number; kind: 'filter' | 'dismiss-filter' | 'root' }
    // A button pointed at one specific command, so the palette opens straight into its surface.
    // Carrying the id here rather than threading a callback keeps buttons deep in the panel tree
    // from needing a prop chain back to the palette hook.
    | { seq: number; kind: 'command'; commandId: string };

/**
 * Where the palette's inline box goes. Only the renderer knows that — it is a DOM element — so it is
 * kept apart from the query itself, which may come from Library Core (a browse session) and must
 * not drag `HTMLElement` into it.
 */
export type CommandFilterAnchor = {
    getAnchor: () => HTMLElement | null;
    /**
     * ↓ in the filter box hands the keyboard to the first result on screen (the bravais wall's rank 0). Returns
     * true when it took the key — the palette then swallows it, so the same press does not also move the
     * wall's own focus one step further. Surfaces without it keep the box's default arrow handling.
     */
    focusResults?: () => boolean;
    /**
     * The surface draws its own filter input (the bravais seam) instead of borrowing the palette's inline box.
     * Bare typing and `openCommandFilter` requests go to it; the palette keeps its own keys (`:`, the opt-in `s`)
     * and the `filter-view` command itself — picked from the list or by its hotkey it still opens the palette's
     * box (as the overlay, since such a surface gives no anchor), with the `--play` / `--add` dialect.
     */
    ownInput?: {
        /**
         * A modifier-free printable key (or an IME's opening `Process`) pressed outside any text field. Returns true
         * when the surface took it; it calls preventDefault itself only when the keystroke must not land anywhere.
         * Returning false leaves the key alone (Space, a key the surface reserves for something else).
         */
        takeKey: (event: KeyboardEvent) => boolean;
        /** Put the input up and focus it. */
        open: () => void;
    };
};

/** The registered owner of typed characters: a query port (read/write the filter text) plus its anchor. */
export type CommandFilterHandle = LibraryQueryPort & CommandFilterAnchor;

type AppViewState = {
    view: AppView;
    /**
     * What the wall shows. It belongs to the wall's entry in the history, which carries it: Back
     * to a wall shows what that wall showed. Not kept across a restart.
     */
    latticeSource: LatticeSource;
    /**
     * The tile whose collection page the wall was left for. The wall is taken down while that
     * page is shown; come back to, it opens on this tile again. Null for any other opening.
     */
    latticeReturnTileId: string | null;
    /**
     * The discovery page's session, kept out of the history entry on purpose: Back returns to the
     * wall it was opened from, and coming back to a wall that is still up shows the same batch.
     * `discoverNonce` is the 「换一批」 counter the batch's seed is made of.
     */
    discoverPlaylist: SmartPlaylistId;
    discoverNonce: number;
    /**
     * Whether the wall is being left for a collection's page: from the press of its tile's Open
     * button until that page has made its entrance (wallLayer.ts), and for no longer than the
     * app stays in the page's view. `latticeReturnTileId` does not say this: it is kept for as
     * long as no wall is put up.
     */
    isLatticeLeftForPage: boolean;
    isPanelOpen: boolean;
    panelTab: PanelTab;
    /**
     * 热力图点开的「那一天」（天号，见 services/history/historyDay）；null = 没打开。
     * 这块内容是独立的悬浮面板（components/app/overlays/history-day），
     * 和侧边面板开没开、在哪个页签都无关，所以开关面板不再清它。
     */
    historyDay: number | null;
    /** The home surface has finished animating out, so it can stop rendering entirely. */
    isHomeFullyHidden: boolean;

    /** The surface that currently owns typed characters, or null when nothing does. */
    commandFilter: CommandFilterHandle | null;
    /** True while the palette is standing in as that surface's filter box. */
    isCommandFilterOpen: boolean;
    /**
     * A surface asking the palette to do something, without knowing anything about it: put this
     * surface's filter box up, take it down, or open the ordinary command list. The counter is
     * what makes two identical requests in a row both land.
     */
    commandPaletteRequest: CommandPaletteRequest;

    /** Written only by useAppNavigation, which owns the history transitions. */
    setView: (view: AppView) => void;
    /** Written only by useAppNavigation, with the view. */
    setLatticeSource: (source: LatticeSource) => void;
    /** Written when a discovery session is opened from a mode node or the command palette. */
    setDiscoverPlaylist: (playlist: SmartPlaylistId) => void;
    /** 「换一批」: moves the seed's counter, not the library and not the queue. */
    rerollDiscover: () => void;
    setLatticeReturnTileId: (tileId: string | null) => void;
    setIsLatticeLeftForPage: (isLeft: boolean) => void;
    setIsPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setPanelTab: React.Dispatch<React.SetStateAction<PanelTab>>;
    setHistoryDay: (day: number | null) => void;
    /** 打开某一天的悬浮面板。 */
    openHistoryDay: (day: number) => void;
    setIsHomeFullyHidden: React.Dispatch<React.SetStateAction<boolean>>;
    /** Returns the unregister function. Registering replaces whoever held it. */
    registerCommandFilter: (handle: CommandFilterHandle) => () => void;
    setIsCommandFilterOpen: (isOpen: boolean) => void;
    requestCommandPalette: (kind: 'filter' | 'dismiss-filter' | 'root') => void;
    requestCommandPaletteCommand: (commandId: string) => void;
};

const resolve = <T,>(next: React.SetStateAction<T>, previous: T): T => (
    typeof next === 'function' ? (next as (prev: T) => T)(previous) : next
);

// 启动落点 (B1)：设置里的「启动进播放页」由 useAppNavigation 的导航 effect 按队列恢复情况改写初始历史记录，
// 「启动页 = 探索/队列」则第一帧就直接进 Lattice——省掉先画一屏用不上的 home 墙、600ms 后再切走和迟到加载 chunk。
// 地址上是首页搜索（#search/…）时仍是 home：搜索只认地址（M2-08 D）。
const resolveInitialView = (): { view: AppView; latticeSource: LatticeSource; discoverPlaylist: SmartPlaylistId } => {
    const openPlayerOnLaunch = readStoredString('open_player_on_launch') === 'true';
    const startupPage = startupPageOf();
    const searchRoute = typeof window === 'undefined' ? null : parseSearchHash(window.location.hash);
    const startsOnLattice = !openPlayerOnLaunch && searchRoute === null
        && (startupPage === 'explore' || startupPage === 'queue');
    return {
        view: startsOnLattice ? 'lattice' : 'home',
        latticeSource: startupPage === 'explore' ? 'discover' : 'queue',
        discoverPlaylist: startupPage === 'explore' ? defaultSmartPlaylist() : DEFAULT_SMART_PLAYLIST_ID,
    };
};

const initialViewState = resolveInitialView();

export const useAppViewStore = create<AppViewState>((set, get) => ({
    view: initialViewState.view,
    latticeSource: initialViewState.latticeSource,
    latticeReturnTileId: null,
    discoverPlaylist: initialViewState.discoverPlaylist,
    discoverNonce: readStoredNonce(),
    isLatticeLeftForPage: false,
    isPanelOpen: false,
    panelTab: 'cover',
    // 面板按钮第一次打开落在控制页；之后切到过哪一页（或者别处指定了一页），这一次运行里再打开就还是那一页。

    historyDay: null,
    isHomeFullyHidden: false,
    commandFilter: null,
    isCommandFilterOpen: false,
    commandPaletteRequest: { seq: 0, kind: 'filter' },

    // A page is in the home view. In the player, or with a wall up, no wall is being left for one.
    setView: (view) => set(view === 'home' ? { view } : { view, isLatticeLeftForPage: false }),
    setLatticeSource: (source) => set({ latticeSource: source }),
    setDiscoverPlaylist: (playlist) => set({ discoverPlaylist: playlist }),
    rerollDiscover: () => set(state => {
        const next = state.discoverNonce + 1;
        rememberNonce(next);
        return { discoverNonce: next };
    }),
    setLatticeReturnTileId: (tileId) => set({ latticeReturnTileId: tileId }),
    setIsLatticeLeftForPage: (isLeft) => set({ isLatticeLeftForPage: isLeft }),
    setIsPanelOpen: (next) => set({ isPanelOpen: resolve(next, get().isPanelOpen) }),
    setPanelTab: (next) => set({ panelTab: resolve(next, get().panelTab) }),
    setHistoryDay: (day) => set({ historyDay: day }),
    openHistoryDay: (day) => set({ historyDay: day }),
    setIsHomeFullyHidden: (next) => set({ isHomeFullyHidden: resolve(next, get().isHomeFullyHidden) }),
    registerCommandFilter: (handle) => {
        set({ commandFilter: handle });
        // Grids unmount in either order during a view change, so a late teardown from an owner
        // that has already been replaced must not clear the new one.
        return () => {
            if (get().commandFilter === handle) {
                set({ commandFilter: null, isCommandFilterOpen: false });
            }
        };
    },
    setIsCommandFilterOpen: (isOpen) => set({ isCommandFilterOpen: isOpen }),
    requestCommandPalette: (kind) => set({ commandPaletteRequest: { seq: get().commandPaletteRequest.seq + 1, kind } }),
    requestCommandPaletteCommand: (commandId) => set({
        commandPaletteRequest: { seq: get().commandPaletteRequest.seq + 1, kind: 'command', commandId },
    }),
}));

// Module-level handles for the assembly layer: these are actions, so they need no subscription.
// Importing them where they are used keeps App.tsx out of the chain (see setStatusMessage).
export const setIsPanelOpen: AppViewState['setIsPanelOpen'] = (next) => useAppViewStore.getState().setIsPanelOpen(next);
export const setPanelTab: AppViewState['setPanelTab'] = (next) => useAppViewStore.getState().setPanelTab(next);

/**
 * 打开「歌曲信息」：面板的封面页。面板只在播放页存在（App 会把不在播放页时的面板收起来），
 * 所以任何场景调用它都要先落到播放页。槽位的「歌曲信息」按钮从这里进。
 */
export const openSongInfoPanel = (): void => {
    const store = useAppViewStore.getState();
    store.setView('player');
    store.setPanelTab('cover');
    store.setIsPanelOpen(true);
};
export const registerCommandFilter: AppViewState['registerCommandFilter'] = (handle) => useAppViewStore.getState().registerCommandFilter(handle);
export const setIsCommandFilterOpen: AppViewState['setIsCommandFilterOpen'] = (isOpen) => useAppViewStore.getState().setIsCommandFilterOpen(isOpen);
/** Put this surface's filter box back up — it is already filtered, or a button asked for it. */
export const openCommandFilter = () => useAppViewStore.getState().requestCommandPalette('filter');
/** Take it down again, for the clicks that used to dismiss a grid's own box. */
export const closeCommandFilter = () => useAppViewStore.getState().requestCommandPalette('dismiss-filter');
/** Open the ordinary command list, for the affordances that can be pointed at it instead. */
export const openCommandPalette = () => useAppViewStore.getState().requestCommandPalette('root');
/** Open the palette straight into one command's surface, for buttons that stand in for it. */
export const openCommandPaletteCommand = (commandId: string) => (
    useAppViewStore.getState().requestCommandPaletteCommand(commandId)
);
