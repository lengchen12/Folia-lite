import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { MotionValue } from 'framer-motion';
import { PlayerState, type SongResult, type LyricData } from '../../../types';
import type { OmniCollection, OmniProviderId } from '../../../types/onlineMusic';
import LatticePlaybackProvider, { type LatticePlaybackActions } from './LatticePlaybackProvider';
import { LatticeTransportContext, type LatticeTransport } from './LatticeTransportContext';
import PosterWall, { type SectionNav } from './PosterWall';
import LatticeSectionFinder from './LatticeSectionFinder';
import LatticeFocusButton from './LatticeFocusButton';
import WallBackButton from '../../wall/WallBackButton';
import { buildLatticeTiles, type LatticeTile } from './latticeModel';
import { useStableCallbacks } from '../../../hooks/useStableCallbacks';
import { useLatticeSettingsStore } from '../../../stores/useLatticeSettingsStore';
import { useAppViewStore } from '../../../stores/useAppViewStore';
import { countRender } from '../../../dev/renderCount';
import '../../wall/wall.css';
import './Lattice.css';
import LatticeLyricsProvider from './lyrics/LatticeLyricsProvider';
import type { LatticeLyricSource } from './lyrics/types';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import { isPrimaryModifierPressed, isSecondaryModifierPressed } from '../../../utils/platform';
import { isTextEntryTarget } from '../../../utils/keyboardTargets';
import { resolveWallHandoffRole, useWallHandoffStore } from '../../../stores/useWallHandoffStore';
import { useExploreWall } from './useExploreWall';
import { useDiscoverWall } from './useDiscoverWall';
import DiscoverControls from './DiscoverControls';
import LatticeChromeBar from './LatticeChromeBar';
import LatticeNavCluster from './LatticeNavCluster';
import LatticeMoreMenu from './LatticeMoreMenu';
import SmartPlaylistPicker from './SmartPlaylistPicker';
import { BookUser, Disc3, House, Languages, Settings, Type } from 'lucide-react';
import { openSettings } from '../../../stores/useSettingsModalStore';
import { openLyricsTranslationWorkspace, openLyricsWorkspace } from '../../../stores/useLyricsWorkspaceStore';
import { openMetadataWorkspace } from '../../../stores/useMetadataWorkspaceStore';
import { SMART_PLAYLISTS, smartPlaylistOf } from '../../../services/discover/smartPlaylists';
import { openQueuePanel } from '../../../stores/useQueuePanelStore';
import { requestHomeSection, type HomeSectionRow } from '../../../library/app/homeSectionRequest';
import { openSectionWhy } from '../../../stores/useSectionWhyStore';
import { DISCOVER_SECTION_IDS } from '../../../services/discover/sections';
import { useReducedMotionFor } from '../../../hooks/useReducedMotionFor';
import { isFlightBackArmed, planPageFromWall } from './wallFlight';
import { beginWallTrip, WallTripLog } from './wallTripLog';
import { LATTICE_WALL_ATTR } from '../../collectionFlight';
import {
    markStartupSurfaceReady,
    snapshotStartupReadiness,
    subscribeStartupReadiness,
} from '../../../services/startup/startupReadiness';

// The wall's display layer. It renders the play queue and never mutates it; opened as the smart
// playlist page (`latticeSource === 'discover'` in useAppViewStore) it renders that page's sections
// in the queue's place (useExploreWall.ts), and the queue stays what the player plays.
// 翻牌交接（设计稿 §7「进入队列」，与资料库墙 bravais）：根节点挂 data-wall-handoff（in / out）与阶段。叠在资料库墙上面的
// 这段时间里墙面底色不画（下面那面墙的墙面就是同一份），颗粒与暗角由上面这层统一画一份（见 Lattice.css）。

type LatticeProps = {
    controls: LatticePlaybackActions;
    lyrics: LyricData | null;
    lyricSource: LatticeLyricSource;
    lyricKeywordColoringEnabled: boolean;
    currentSong: SongResult | null;
    playerState: PlayerState;
    currentTime: MotionValue<number>;
    /** The lyric clock, for the lyric timeline: media time + preview clip start - manual lyric offset. */
    lyricCurrentTime: MotionValue<number>;
    playbackDuration: number;
    canTogglePlayback: boolean;
    queue: SongResult[];
    isDaylight: boolean;
    onBack: () => void;
    /** 工具面板的「主页」：总是回首页（左上角返回仍是历史返回）；缺省时没有那一格。 */
    onGoHome?: () => void;
    onOpenPlayer: () => void;
    onPlaySong: (song: SongResult, queue: SongResult[]) => void;
    onTogglePlayback: () => void;
    onSeek: (time: number) => void;
    /** For a wall of the explore page's entries: the provider and the account the explore tab shows its page for. */
    exploreProviderId?: OmniProviderId;
    exploreAccountId?: string;
    /** For a wall of the explore page's entries: opens a collection's page, as the explore tab does for a card. */
    onOpenCollection?: (collection: OmniCollection) => void;
};

export default function Lattice({
    controls,
    lyrics,
    lyricSource,
    lyricKeywordColoringEnabled,
    currentSong,
    playerState,
    currentTime,
    playbackDuration,
    canTogglePlayback,
    queue,
    isDaylight,
    onBack,
    onGoHome,
    onOpenPlayer,
    onPlaySong,
    onTogglePlayback,
    onSeek,
    exploreProviderId,
    exploreAccountId = '',
    onOpenCollection,
}: LatticeProps) {
    countRender('Lattice');
    const { t } = useTranslation();
    const vignette = useLatticeSettingsStore(state => state.latticeVignette);
    const lightsOn = useLatticeSettingsStore(state => state.latticeLightsOn);
    const posterTintEnabled = useLatticeSettingsStore(state => state.latticePosterTintEnabled);
    const posterTintUseCustomColor = useLatticeSettingsStore(state => state.latticePosterTintUseCustomColor);
    const posterTintColor = useLatticeSettingsStore(state => state.latticePosterTintColor);
    const posterTintIntensity = useLatticeSettingsStore(state => state.latticePosterTintIntensity);
    // Set by the way the wall was opened, and the same for as long as it is up.
    const latticeSource = useAppViewStore(state => state.latticeSource);
    const isDiscover = latticeSource === 'discover';
    const readiness = useSyncExternalStore(
        subscribeStartupReadiness,
        snapshotStartupReadiness,
        snapshotStartupReadiness,
    );
    // 智能歌单页：分块与卡片都来自 useDiscoverWall，这里只把它们摆上墙。
    const discover = useDiscoverWall({ isOn: isDiscover });
    // 启动门（discover 落地面）：真库到货 / 快照顶首屏 / 读库失败空墙都算，loading 结束后的那一帧打点。
    useEffect(() => {
        if (!isDiscover || discover.loading) return undefined;
        if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
            markStartupSurfaceReady('discover');
            return undefined;
        }
        const frame = window.requestAnimationFrame(() => markStartupSurfaceReady('discover'));
        return () => window.cancelAnimationFrame(frame);
    }, [isDiscover, discover.loading, discover.sections.length]);
    // 启动门（queue 落地面）：恢复流程已给队列结论，队列墙已按当前队列画出一帧。
    useEffect(() => {
        if (isDiscover || !readiness.restoreQueueKnown) return undefined;
        if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
            markStartupSurfaceReady('queue');
            return undefined;
        }
        const frame = window.requestAnimationFrame(() => markStartupSurfaceReady('queue'));
        return () => window.cancelAnimationFrame(frame);
    }, [isDiscover, readiness.restoreQueueKnown, queue]);
    const entries = useExploreWall({
        isOn: isDiscover,
        currentSong,
        providerId: exploreProviderId,
        accountId: exploreAccountId,
        ownSections: discover.sections,
        ownSectionIds: DISCOVER_SECTION_IDS,
        canRefresh: discover.canReroll,
        emptyTextKey: discover.emptyText ?? 'home.discoverEmpty',
        refresh: discover.reroll,
        ownNotes: discover.notes,
        ownTotals: discover.totals,
    });
    const queueTiles = useMemo(() => buildLatticeTiles({ queue, currentSong }), [currentSong, queue]);
    const tiles = isDiscover ? entries.tiles : queueTiles;
    // The smart playlist page's two menus: the playlist (first level) and the section of it the
    // window stands in (second level). The wall owns neither the flights nor the section, so it
    // reports the one and hands out the other (PosterWall's onSectionChange / onSectionNav).
    const [sectionIndex, setSectionIndex] = useState<number | null>(null);
    const sectionNavRef = useRef<SectionNav | null>(null);
    const handleSectionNav = useCallback((nav: SectionNav | null) => { sectionNavRef.current = nav; }, []);
    const handleSectionChoice = useCallback((section: number) => { sectionNavRef.current?.choose(section); }, []);
    // 区域标题上的三个动作：播放这些歌（整块换成队列）、列表展示（借队列面板）、为什么（打分与记录）。
    const handleSectionAction = useCallback((action: 'play' | 'list' | 'explain', songs: SongResult[], note?: string) => {
        if (songs.length === 0) return;
        if (action === 'play') {
            onPlaySong(songs[0], songs);
            return;
        }
        if (action === 'list') {
            openQueuePanel(songs);
            return;
        }
        openSectionWhy(songs, t(smartPlaylistOf(discover.playlist).titleKey), note);
    }, [discover.playlist, onPlaySong, t]);

    // The discovery page reads its data asynchronously, so its own hook knows when "no tiles" means
    // "still reading" rather than "the library is empty"; without this a first visit would flash the
    // empty-library line before the batch arrives.
    const emptyText = entries.emptyText;
    // The tile whose collection page the wall was left for, when this is the way back from that
    // page: the wall opens on it. Read once and let go of, so that no later opening starts there.
    // Let go of again when the view comes back to a wall that is still up: Back, pressed while
    // the wall leaves for the page, calls this same wall back, and nothing mounts to read the tile.
    const [startTileId] = useState(() => useAppViewStore.getState().latticeReturnTileId);
    useEffect(() => {
        useAppViewStore.getState().setLatticeReturnTileId(null);
        return useAppViewStore.subscribe((state, before) => {
            if (state.view === 'lattice' && before.view !== 'lattice') state.setLatticeReturnTileId(null);
        });
    }, []);
    const isReturn = startTileId !== null;
    // The cover of a collection's tile flies to the tile's page, and back from it
    // (the grid's morph, wallFlight.ts), unless motion is reduced for that flight or for the wall.
    const reducedMotion = useReducedMotionFor('lattice');
    const coverFlies = !useReducedMotionFor('collectionMorph') && !reducedMotion;
    // Come back to with a flight armed, the wall has the page under it and fades in over it.
    // With none armed nothing is under the wall, which may be the bare window (the app's
    // background can be see-through): it is put up at once. (wallLayer.ts asks the same, to keep
    // the visualizer under a wall that fades in until that wall covers it.)
    const [fadesIn] = useState(() => isReturn && isFlightBackArmed());
    const handoffSession = useWallHandoffStore(state => state.session);
    const handoffRole = resolveWallHandoffRole(handoffSession, 'lattice');
    const handoffPhase = handoffSession?.phase;
    const handoffFlip = handoffSession?.mode === 'flip';
    // 墙面底色：进来时整段不画（资料库墙在下面），离开时开翻起不画（下面的资料库墙已经画好）。
    const surfaceOff = handoffFlip && (handoffRole === 'in' || handoffPhase !== 'waiting');
    // 颗粒与暗角：进来的 closing 里交给下面的资料库墙（两份叠着会压暗两遍），开翻起由这层画；离开时一直由这层画，
    // 只有下面是透光档（没有颗粒）时颗粒在开翻后淡掉。
    const overlaysOff = handoffFlip && handoffRole === 'in' && handoffPhase === 'closing';
    const grainOff = overlaysOff || (handoffFlip && handoffRole === 'out' && handoffPhase !== 'waiting' && handoffSession.seeThrough === true);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            // 别处已经用掉的按键（defaultPrevented）与正在打字的输入框（例如工具面板队列浮岛的歌单名输入）里不接 Ctrl+B。
            if (event.defaultPrevented
                || isTextEntryTarget(event.target)
                || event.repeat
                || event.key.toLowerCase() !== 'b'
                || !isPrimaryModifierPressed(event)
                || isSecondaryModifierPressed(event)
                || event.altKey
                || event.shiftKey
            ) return;

            event.preventDefault();
            onBack();
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onBack]);

    // The card's own action. A song is played: within the queue there is on the queue wall,
    // with the songs of its section on the explore wall, as the explore page plays it. A
    // collection's page is opened; the wall is taken down meanwhile, and Back opens it on
    // this tile again. The tile, which is the grown one, is the card whose cover flies to
    // the page: captured, and the page's plan made, before the navigation (wallFlight.ts).
    // A wall that has been left stays on the screen, and can be pressed, while it leaves:
    // a press then (Open pressed twice, Enter held down) opens no page and plays no song.
    const playTile = (tile: LatticeTile) => {
        const appView = useAppViewStore.getState();
        if (appView.view !== 'lattice') return;
        if (tile.kind === 'song') {
            onPlaySong(tile.song, tile.queue ?? queue);
            return;
        }
        beginWallTrip('open');
        planPageFromWall(coverFlies);
        appView.setLatticeReturnTileId(tile.id);
        appView.setIsLatticeLeftForPage(true);
        onOpenCollection?.(tile.collection);
    };

    // 播放这批: the batch on screen replaces the play queue, the way a card on the wall does it for
    // one song. The page's own sections (discover.sections) are what the wall shows, not this queue.
    // 左上角那五颗板块入口：先请首页切到那一行，再回首页。首页若还没挂载，
    // requestHomeSection 会把这一行存成待办，挂载时消费（homeSectionRequest 的既有语义）。
    const goSection = (row: HomeSectionRow) => {
        requestHomeSection(row);
        onGoHome?.();
    };

    // App rebuilds these on every render of its own, and the wall hands them to every poster on
    // screen. Given a permanent identity here they stop being a reason for those posters to render.
    const wall = useStableCallbacks({
        onPlay: playTile,
        // #834 a double click on a poster: the tile's own action, as the play button on the poster
        // does it, except that the song playing is resumed when paused and never paused.
        onPlayFromWall: (tile: LatticeTile) => {
            if (tile.kind === 'song' && tile.section === 'now' && canTogglePlayback) {
                if (playerState !== PlayerState.PLAYING) onTogglePlayback();
                return;
            }
            playTile(tile);
        },
        onTogglePlayback,
        onSeek,
        onOpenPlayer,
    });

    // Recomputed only when transport state actually moves, so the expanded chrome is the only
    // subscriber that re-renders on a pause, a resume or a duration update.
    const transport = useMemo<LatticeTransport>(
        () => ({ currentSong, playerState, currentTime, playbackDuration, canTogglePlayback }),
        [canTogglePlayback, currentSong, currentTime, playbackDuration, playerState],
    );

    return (
        <LatticeTransportContext.Provider value={transport}>
        <LatticePlaybackProvider actions={controls} currentSong={currentSong} queue={queue} lyrics={lyrics}>
        <LatticeLyricsProvider source={lyricSource} songKey={currentSong ? getPlaybackSongKey(currentSong) : ''}
            keywordColoringEnabled={lyricKeywordColoringEnabled}>
        <section
            className={`lattice-root lattice-queue-root ${isDaylight ? 'is-daylight' : ''} ${vignette ? 'has-vignette' : ''} ${lightsOn ? '' : 'is-lights-out'} ${posterTintEnabled ? 'has-poster-tint' : ''} ${posterTintUseCustomColor ? 'uses-custom-poster-tint' : ''} ${surfaceOff ? 'is-handoff-surface-off' : ''} ${isDiscover ? 'is-smart' : ''} ${fadesIn && !reducedMotion ? 'is-returning' : ''}`}
            data-wall-handoff={handoffRole ?? undefined}
            data-wall-handoff-phase={handoffPhase}
            data-wall-handoff-mode={handoffSession?.mode}
            data-wall-handoff-see-through={handoffSession?.seeThrough || undefined}
            data-wall-handoff-vignette={overlaysOff ? 'off' : undefined}
            data-wall-handoff-grain={grainOff ? 'off' : undefined}
            style={{
                '--lattice-poster-tint-color': posterTintColor,
                '--lattice-poster-tint-intensity': posterTintIntensity,
            } as CSSProperties}
            aria-label={t(isDiscover ? 'home.discoverTitle' : 'home.latticeLabel')}
            {...{ [LATTICE_WALL_ATTR]: '' }}
        >
            <PosterWall
                tiles={tiles}
                sections={isDiscover ? entries.sections : undefined}
                startTileId={startTileId}
                currentSong={currentSong}
                onPlay={wall.onPlay}
                onPlayFromWall={wall.onPlayFromWall}
                onTogglePlayback={wall.onTogglePlayback}
                onSeek={wall.onSeek}
                onOpenPlayer={wall.onOpenPlayer}
                onBack={onBack}
                onSectionChange={isDiscover ? setSectionIndex : undefined}
                onSectionNav={isDiscover ? handleSectionNav : undefined}
                onSectionAction={isDiscover ? handleSectionAction : undefined}
            />
            <WallTripLog isReturn={isReturn} />
            {!isDiscover && (
                <LatticeFocusButton isDaylight={isDaylight} tiles={tiles} onGoHome={onGoHome} />
            )}
            {/* The wall's chrome, left to right: back, another batch, the five sections of the
                library — one bar, one plate of glass. The page's two menus (which playlist, which
                section) are the second bar. They used to be seven separate glass surfaces; the
                wall's budget is four, and the round buttons (priority 5) always lost, so most of
                this row sat on the fallback while the pills shimmered. One plate per bar fixes
                that at the source and reads as one machined strip rather than seven holes. */}
            <div className="lattice-chrome-row">
                <LatticeChromeBar className="lattice-chrome-bar--nav">
                    <WallBackButton label={t('home.latticeBack')} onBack={onBack} bare />
                    {isDiscover && <span className="lattice-chrome-bar__split" aria-hidden="true" />}
                    {isDiscover && <LatticeNavCluster onGo={goSection} bare />}
                    {isDiscover && <span className="lattice-chrome-bar__split" aria-hidden="true" />}
                    {isDiscover && (
                        <LatticeMoreMenu
                            label={t('libraryBravaisHome.more')}
                            items={[
                                {
                                    id: 'home',
                                    label: t('home.backToHome'),
                                    icon: House,
                                    onSelect: () => {
                                        requestHomeSection(0);
                                        onGoHome?.();
                                    },
                                },
                                {
                                    id: 'lyrics-workspace',
                                    label: t('options.openLyricsWorkspace'),
                                    icon: Type,
                                    onSelect: () => openLyricsWorkspace(),
                                },
                                {
                                    id: 'lyrics-translation',
                                    label: t('options.openLyricsWorkspaceTranslation'),
                                    icon: Languages,
                                    onSelect: () => openLyricsTranslationWorkspace(),
                                },
                                {
                                    id: 'metadata-workspace',
                                    label: t('metadataWorkspace.title'),
                                    icon: BookUser,
                                    onSelect: () => openMetadataWorkspace(),
                                },
                                {
                                    id: 'lyrics',
                                    label: t('libraryBravaisHome.backToPlayer'),
                                    icon: Disc3,
                                    onSelect: () => onOpenPlayer(),
                                    disabled: !currentSong,
                                },
                                {
                                    id: 'settings',
                                    label: t('libraryBravaisHome.settings'),
                                    icon: Settings,
                                    onSelect: () => openSettings(),
                                },
                            ]}
                        />
                    )}
                </LatticeChromeBar>
                {isDiscover && (
                    <LatticeChromeBar className="lattice-chrome-bar--menus">
                        <SmartPlaylistPicker
                            playlist={discover.playlist}
                            choices={SMART_PLAYLISTS.map(playlist => ({
                                id: playlist.id,
                                label: t(playlist.titleKey),
                                hint: t(playlist.hintKey),
                            }))}
                            onChange={discover.setPlaylist}
                            isDaylight={isDaylight}
                            bare
                        />
                        {entries.sections.length > 1 && (
                            <LatticeSectionFinder
                                sections={entries.sections}
                                current={Math.min(sectionIndex ?? 0, entries.sections.length - 1)}
                                onChoose={handleSectionChoice}
                                isDaylight={isDaylight}
                                bare
                            />
                        )}
                        <span className="lattice-chrome-bar__split" aria-hidden="true" />
                        <DiscoverControls
                            canReroll={discover.canReroll}
                            labels={{ reroll: t('home.exploreRefresh') }}
                            onReroll={discover.reroll}
                            bare
                        />
                    </LatticeChromeBar>
                )}
            </div>
            {tiles.length === 0 && (isDiscover ? (discover.loading ? (
                // 冷启动的几秒里历史库还在读：说「正在加载」，别说「曲库还没有歌」。
                <div className="lattice-empty lattice-empty--loading">
                    <span className="lattice-empty__spinner" aria-hidden="true" />
                    <strong>{t('home.discoverLoading')}</strong>
                </div>
            ) : emptyText && (
                <div className="lattice-empty">
                    <strong>{t(emptyText)}</strong>
                </div>
            )) : (
                <div className="lattice-empty">
                    <strong>{t('home.latticeEmptyTitle')}</strong>
                    <span>{t('home.latticeEmptyText')}</span>
                </div>
            ))}
        </section>
        </LatticeLyricsProvider>
        </LatticePlaybackProvider>
        </LatticeTransportContext.Provider>
    );
}
