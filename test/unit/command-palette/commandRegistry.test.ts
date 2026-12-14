import { describe, expect, it, vi } from 'vitest';
import { useEffectsPanelStore } from '../../../src/stores/useEffectsPanelStore';
import { PlayerState, type SongResult } from '../../../src/types';
import { COMMAND_PALETTE_COMMANDS, getAvailableCommandPaletteCommands, getCommandPaletteCommandDisabledReason, getCommandPaletteMatches, getQueueSongMatches } from '../../../src/components/command-palette/commandRegistry';
import type { CommandPaletteContext } from '../../../src/components/command-palette/types';
import { buildExecuteShortcutIndex, resolveExecuteShortcut } from '../../../src/components/command-palette/executeShortcuts';

type CommandPaletteContextOverrides = {
    [Namespace in keyof CommandPaletteContext]?: Partial<CommandPaletteContext[Namespace]>;
};

// Merges per-namespace overrides onto a fully stubbed context so a test only states the
// fields it actually cares about.
const createContext = (overrides: CommandPaletteContextOverrides = {}): CommandPaletteContext => {
    const base: CommandPaletteContext = {
        // The palette's original and still most common surface; the home cases say so explicitly.
        scope: { view: 'player', filter: null, grid: null, directory: null, artist: null, chrome: null },
        shared: {
            t: (_key: string, fallback?: string) => fallback ?? '',
            setStatusMsg: vi.fn(),
            currentSong: null,
            lyrics: null,
            playerState: PlayerState.PAUSED,
        },
        search: {
            navigateToSearch: vi.fn(),
        },
        playback: {
            volume: 0.5,
            isMuted: false,
            setVolume: vi.fn(),
            stepVolume: vi.fn(),
            toggleMute: vi.fn(),
            toggleSongLike: vi.fn(),
            songRating: null,
            isSongLiked: false,
            openAddToPlaylist: vi.fn(),
            canAddCurrentSongToPlaylist: true,
            previewVolume: vi.fn(),
            togglePlay: vi.fn(),
            toggleLoop: vi.fn(),
            next: vi.fn(),
            prev: vi.fn(),
            queue: [],
            queuePaletteKeepOpen: false,
            setQueuePaletteKeepOpen: vi.fn(),
            playSong: vi.fn(),
            clearQueue: vi.fn(),
            applyQueueBatchOperation: vi.fn(() => true),
            removeQueueSong: vi.fn(),
            moveQueueSongToNext: vi.fn(),
            moveQueueSongToEnd: vi.fn(),
            setReplayGainMode: vi.fn(),
            openAudioEqualizer: vi.fn(),
            applyAudioSoundPreset: vi.fn(),
            hasModEqualizerCurve: () => false,
            releaseModEqualizerCurve: vi.fn(),
            toggleCurrentSongPureMusicMark: vi.fn(async () => true),
            canToggleCurrentSongPureMusicMark: true,
            isHifiRoute: () => false,
            openHifiSignalPath: vi.fn(),
        },
        navigation: {
            navigateToHome: vi.fn(),
            navigateToPlayer: vi.fn(),
            navigateToLattice: vi.fn(),
            openDiscover: vi.fn(),
            locatePlayingSongOnWall: vi.fn(),
            locatePlayingSong: vi.fn(),
            selectHomeViewTab: vi.fn(),
            toggleBrowserFullscreen: vi.fn(async () => true),
            toggleRemoteControlWindow: vi.fn(async () => true),
            toggleMainWindowAlwaysOnTop: vi.fn(async () => true),
            isWallpaperMode: false,
            isWindowAlwaysOnTopSupported: true,
        },
        panel: {
            setPanelTab: vi.fn(),
            setIsPanelOpen: vi.fn(),
        },
        settings: {
            toggleRememberHomeCardPosition: vi.fn(),
            openSettings: vi.fn(),
            lyricStaffPolicy: 'smart' as const,
            cycleLyricStaffPolicy: vi.fn(),
            lyricStaffAbsorbMode: 'off' as const,
            cycleLyricStaffAbsorbMode: vi.fn(),
            setAppLanguagePreference: vi.fn(async () => undefined),
            toggleTransparentBackground: vi.fn(),
            cycleAnimationIntensity: vi.fn(),
            toggleDaylightMode: vi.fn(),
            toggleBottomSubtitleOverlay: vi.fn(),
            subtitleContentMode: 'translation',
            cycleSubtitleContentMode: vi.fn(),
            toggleSubtitleOverlayBackground: vi.fn(),
            playbackEntryView: 'player' as const,
            setPlaybackEntryView: vi.fn(),
            librarySuiteOptions: vi.fn(() => [{ id: 'grid', labelKey: 'libraryTui.rendererGrid' }, { id: 'tui', labelKey: 'libraryTui.rendererTui' }]),
            activeLibrarySuite: vi.fn(() => 'grid'),
            canChooseLibrarySuite: vi.fn(() => true),
            chooseLibrarySuite: vi.fn(),
            isLibraryWallLookAvailable: vi.fn(() => false),
            isGridLibraryActive: vi.fn(() => true),
            libraryWallLook: vi.fn(() => 'partial' as const),
            setLibraryWallLook: vi.fn(),
            libraryWallWindowsPerBlock: vi.fn(() => 3),
            setLibraryWallWindowsPerBlock: vi.fn(),
            toggleLibraryWallStackEdges: vi.fn(),
            toggleLibraryWallHomeFinite: vi.fn(),
            libraryWallSeamClear: vi.fn(() => false),
            toggleLibraryWallSeamClear: vi.fn(),
            libraryWallSeamStyle: vi.fn(() => 'paper' as const),
            setLibraryWallSeamStyle: vi.fn(),
            toggleLibraryWallBackdropLyrics: vi.fn(),
            toggleLibraryWallBackdropBlur: vi.fn(),
            libraryWallSeamDirection: () => 'vertical' as const,
            setLibraryWallSeamDirection: vi.fn(),
            startPlayerBottomBarPositioning: vi.fn(),
            canStartPlayerBottomBarPositioning: true,
            toggleAlwaysShowPlayerBackButton: vi.fn(),
            toggleGridViewFullBleedCover: vi.fn(),
            toggleGridViewSquareCards: vi.fn(),
            canUseGridViewSquareCards: vi.fn(() => true),
            toggleLatticeVignette: vi.fn(),
            toggleLatticeAutoFocusOnSongChange: vi.fn(),
            toggleReduceLatticeMotion: vi.fn(),
            toggleFollowSystemReducedMotion: vi.fn(),
            latticePosterTintEnabled: true,
            latticePosterTintUseCustomColor: false,
            latticePosterTintColor: '#161419',
            latticePosterTintIntensity: 0.5,
            setLatticePosterTintEnabled: vi.fn(),
            setLatticePosterTintUseCustomColor: vi.fn(),
            setLatticePosterTintColor: vi.fn(),
            setLatticePosterTintIntensity: vi.fn(),
            toggleAlwaysShowTrackSwitchButtons: vi.fn(),
            toggleAutoPlayOnLaunch: vi.fn(),
            togglePlaybackFade: vi.fn(),
            toggleAutoSkipUnplayable: vi.fn(),
            toggleAlwaysShowMainWindowTitlebar: vi.fn(),
            togglePlayerHeaderBlur: vi.fn(),
            toggleProgressBarChorusMarker: vi.fn(),
            toggleTitlebarSide: vi.fn(),
            toggleHideFullscreenButton: vi.fn(),
            toggleNativeMacFullscreenButton: vi.fn(),
            toggleNativeMacTrafficLights: vi.fn(),
            toggleAutoHideCursorWithPlayerChrome: vi.fn(),
            toggleHideCursorWhenIdle: vi.fn(),
            canAutoScanLocalLibrary: vi.fn(() => false),
            toggleLocalLibraryAutoScan: vi.fn(),
            canReportPlayback: vi.fn(() => false),
            togglePlaybackReport: vi.fn(),
            toggleAutoAiLyricSegmentation: vi.fn(),
                    modSystemEnabled: false,
                togglePreventDisplaySleepDuringPlayback: vi.fn(),
            toggleBackgroundThrottling: vi.fn(),
            toggleWallpaperMode: vi.fn(),
            toggleCloseToTray: vi.fn(),
            toggleHideRemoteControlTitlebar: vi.fn(),
            toggleRemoteControlExpandCover: vi.fn(),
            toggleRemoteControlTextShade: vi.fn(),
            unlockRemoteControl: vi.fn(),
            toggleWallpaperMacAutohideDock: vi.fn(),
            gpuPreference: () => 'auto',
            setGpuPreference: vi.fn(),
            sleepTimerEnabled: false,
            setSleepTimerEnabled: vi.fn(),
            sleepTimerHours: 0,
            setSleepTimerHours: vi.fn(),
            sleepTimerMinutes: 0,
            setSleepTimerMinutes: vi.fn(),
            sleepTimerDeadlineMs: null,
            canGenerateAITheme: true,
            isGeneratingTheme: false,
            generateAITheme: vi.fn(),
            openThemeQuickEditor: vi.fn(),
            canOpenThemeQuickEditor: true,
            themeGenerationSource: 'ai',
            setThemeGenerationSource: vi.fn(),
            automixEnabled: false,
            transitionMode: 'crossfade',
            transitionPerformance: false,
            toggleAutomix: vi.fn(),
            setTransitionMode: vi.fn(),
            toggleTransitionPerformance: vi.fn(),
            canUseTransitionPerformance: vi.fn(() => true),
            toggleStemMixer: vi.fn(),
            applyStemMixerPreset: vi.fn(),
            stemMixerDisabledReason: vi.fn(() => null),
            isHifiSupported: () => true,
            isHifiEnabled: () => false,
            isHifiVolumeConfirmed: () => false,
            setHifiEnabled: vi.fn(),
            toggleHifiExclusive: vi.fn(),
            toggleHifiNavidrome: vi.fn(),
            toggleHifiSoftwareVolume: vi.fn(),
            canRedetectHifiRuntime: () => true,
            redetectHifiRuntime: vi.fn(async () => null),
        },
        visualizer: {
            visualizerMode: 'classic',
            visualizerBackgroundMode: 'latent',
            setVisualizerMode: vi.fn(),
            visualizerPickerKeepOpen: false,
            setVisualizerPickerKeepOpen: vi.fn(),
            toggleRandomVisualizerModePerSong: vi.fn(),
            toggleGlowBlurQuantize: vi.fn(),
            setVisualizerBackgroundMode: vi.fn(),
            setMonetBackgroundTuning: vi.fn(),
            setLatentBackgroundTuning: vi.fn(),
            setNomandBackgroundTuning: vi.fn(),
            cycleNebbiaBehind: vi.fn(() => 'aquarium' as const),
            cycleNebbiaGlass: vi.fn(() => 'dew' as const),
            toggleVideoLayer: vi.fn(),
            setSmartBeatMode: vi.fn(),
            toggleSmartBeat: vi.fn(),
            pickVideoLayerFile: vi.fn(async () => null),
            usesWordSegmentation: true,
            lyricSegmentation: {
                record: null,
                isAiAvailable: true,
                save: vi.fn(async () => {}),
                reset: vi.fn(async () => {}),
            },
        },
    };

    return Object.fromEntries(
        Object.entries(base).map(([namespace, values]) => [
            namespace,
            { ...values, ...overrides[namespace as keyof CommandPaletteContext] },
        ]),
    ) as CommandPaletteContext;
};

describe('command palette registry', () => {
    it('cycles the subtitle content mode via the unified command', async () => {
        const context = createContext();
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'settings-cycle-subtitle-content-mode');

        expect(command).toBeDefined();
        await command!.execute('', context);
        expect(context.settings.cycleSubtitleContentMode).toHaveBeenCalled();
    });

    it('parses source-specific search input', async () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('local touhou');

        expect(match.command.id).toBe('search-local');
        expect(match.input).toBe('touhou');

        await match.command.execute(match.input, context);

        // 命令只请求一次搜索：查库与压历史都在首页的搜索态里，命令窗口不再自己执行查询。
        expect(context.search.navigateToSearch).toHaveBeenCalledWith({
            query: 'touhou',
            mode: 'track',
        });
    });

    it('opens settings subviews through the settings command', () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('integration');

        expect(match.command.id).toBe('settings-integration');
        match.command.execute(match.input, context);

        expect(context.settings.openSettings).toHaveBeenCalledWith('options', 'integration');
    });

    it('opens the local lyrics priority setting from the command palette', () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('在线优先');

        expect(match.command.id).toBe('settings-local-lyrics-priority');
        match.command.execute(match.input, context);

        // The top of the lyrics page is not the destination — the lyrics group on it is, which is
        // what an anchor-level command exists to reach.
        expect(context.settings.openSettings).toHaveBeenCalledWith('options', 'lyrics', null, 'lyrics');
    });

    it('switches ReplayGain modes from the command palette', () => {
        const context = createContext();

        const [trackMatch] = getCommandPaletteMatches('单曲增益');
        expect(trackMatch.command.id).toBe('playback-replaygain-track');
        trackMatch.command.execute(trackMatch.input, context);
        expect(context.playback.setReplayGainMode).toHaveBeenCalledWith('track');

        const [albumMatch] = getCommandPaletteMatches('album gain');
        expect(albumMatch.command.id).toBe('playback-replaygain-album');
        albumMatch.command.execute(albumMatch.input, context);
        expect(context.playback.setReplayGainMode).toHaveBeenCalledWith('album');

        const [offMatch] = getCommandPaletteMatches('关闭音频增益');
        expect(offMatch.command.id).toBe('playback-replaygain-off');
        offMatch.command.execute(offMatch.input, context);
        expect(context.playback.setReplayGainMode).toHaveBeenCalledWith('off');
    });

    it('opens the effects panel and ten-band equalizer', () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('十段均衡器', context);

        expect(match.command.id).toBe('playback-equalizer');
        match.command.execute(match.input, context);

        // 均衡器搬进了播放特效浮层：「控制」页签退休后，这里只验证浮层被打开。
        expect(useEffectsPanelStore.getState().open).toBe(true);
        expect(context.playback.openAudioEqualizer).toHaveBeenCalled();
    });

    it('opens the volume control command and accepts only values from 0 to 100', () => {
        const context = createContext({ playback: { volume: 0.42 } });
        const [match] = getCommandPaletteMatches('音量条');

        expect(match.command.id).toBe('playback-volume');
        expect(match.command.requiresInput).toBe(true);
        expect(match.command.getInitialInput?.(context)).toBe('42');
        expect(match.command.execute('75', context)).toBe(true);
        expect(context.playback.setVolume).toHaveBeenCalledWith(0.75);

        expect(match.command.execute('-1', context)).toBe(false);
        expect(match.command.execute('101', context)).toBe(false);
        expect(match.command.execute('loud', context)).toBe(false);
        expect(context.playback.setVolume).toHaveBeenCalledTimes(1);
    });

    it('sets, enables, and disables the sleep timer from minute input and flags', () => {
        const context = createContext();
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'sleep-timer');
        const [directMatch] = getCommandPaletteMatches('sleep timer --on 90', context);

        expect(command).toBeDefined();
        expect(command!.syntax).toBeDefined();
        expect(directMatch.command.id).toBe('sleep-timer');
        expect(directMatch.input).toBe('--on 90');
        expect(directMatch.command.execute(directMatch.input, context)).toBe(true);
        expect(context.settings.setSleepTimerHours).toHaveBeenCalledWith(1);
        expect(context.settings.setSleepTimerMinutes).toHaveBeenCalledWith(30);
        expect(context.settings.setSleepTimerEnabled).toHaveBeenCalledWith(true);

        expect(command!.execute('--off', context)).toBe(true);
        expect(context.settings.setSleepTimerEnabled).toHaveBeenLastCalledWith(false);
    });

    it('keeps the sleep timer unchanged when command input is invalid', () => {
        const context = createContext();
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'sleep-timer')!;

        expect(command.execute('--on nope', context)).toBe(false);
        expect(context.settings.setSleepTimerHours).not.toHaveBeenCalled();
        expect(context.settings.setSleepTimerMinutes).not.toHaveBeenCalled();
        expect(context.settings.setSleepTimerEnabled).not.toHaveBeenCalled();
        expect(context.shared.setStatusMsg).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    });

    it('previews command input on the input line, without a body of its own', () => {
        const context = createContext({
            settings: { sleepTimerHours: 0, sleepTimerMinutes: 15 },
        });
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'sleep-timer')!;

        // The timer is arming, which is a one-shot action: it keeps its typed syntax and its
        // preview, but it no longer opens a page of its own -- the duration lives on the
        // playback page.
        expect(command.surface).toBeUndefined();
        expect(command.requiresInput).toBe(true);
        expect(command.getPreview?.('--on 90', context)).toContain('90');
        expect(context.settings.setSleepTimerHours).not.toHaveBeenCalled();
        expect(context.settings.setSleepTimerMinutes).not.toHaveBeenCalled();
    });

    it('applies a full sound preset from the command palette', () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('低保真', context);

        expect(match.command.id).toBe('playback-sound-preset-lofi');
        match.command.execute(match.input, context);

        expect(context.playback.applyAudioSoundPreset).toHaveBeenCalledWith('lofi');
    });

    it('opens general settings and executes direct language switch commands', async () => {
        const context = createContext();

        const [generalMatch] = getCommandPaletteMatches('通用');
        expect(generalMatch.command.id).toBe('settings-general');
        generalMatch.command.execute(generalMatch.input, context);
        // The command lands on the language row, not just on the page.
        expect(context.settings.openSettings).toHaveBeenCalledWith('options', 'app', null, 'languageSettings');

        const playerControlSlotsCommand = COMMAND_PALETTE_COMMANDS.find(
            command => command.id === 'settings-player-control-slots',
        );
        expect(playerControlSlotsCommand).toBeDefined();
        playerControlSlotsCommand!.execute('', context);
        // 必须带上锚点：槽位选择器在「播放页」的控制栏那一组里，
        // 只传页面的话打开的是这一页的顶部，等于没跳过去。
        expect(context.settings.openSettings).toHaveBeenLastCalledWith('options', 'player', null, 'bottomUiSettings');

        const [systemLanguageMatch] = getCommandPaletteMatches('跟随系统');
        expect(systemLanguageMatch.command.id).toBe('settings-language-system');
        await systemLanguageMatch.command.execute(systemLanguageMatch.input, context);
        expect(context.settings.setAppLanguagePreference).toHaveBeenCalledWith('system');

        const [englishMatch] = getCommandPaletteMatches('english');
        expect(englishMatch.command.id).toBe('settings-language-en');
        await englishMatch.command.execute(englishMatch.input, context);
        expect(context.settings.setAppLanguagePreference).toHaveBeenCalledWith('en');
    });

    it('previews recognized search commands with parsed input', () => {
        const translations: Record<string, string> = {
            'commandPalette.previewSearch': '搜索{{source}}歌曲：{{query}}',
            'commandPalette.sourceLocal': '本地曲库',
        };
        const context = createContext({
            shared: { t: (key: string, fallback?: string) => translations[key] ?? fallback ?? '' },
        });
        const [match] = getCommandPaletteMatches('search 你好世界');

        expect(match.command.id).toBe('search-current');
        expect(match.input).toBe('你好世界');
        // 只有一个来源：预览写「本地曲库」，不再有「当前来源」这一说。
        expect(match.command.getPreview?.(match.input, context)).toBe('搜索本地曲库歌曲：你好世界');
    });

    it('does not preview search commands before input is provided', () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('search');

        expect(match.command.id).toBe('search-current');
        expect(match.input).toBe('');
        expect(match.command.getPreview?.(match.input, context)).toBeNull();
    });

    it('keeps the complete queue available for virtualization and preserves queue search', () => {
        const playQueue = Array.from({ length: 24 }, (_, index): SongResult => ({
            id: index + 1,
            name: index === 17 ? 'Needle Song' : `Queue Song ${index + 1}`,
            artists: [{ id: index + 1, name: `Artist ${index + 1}` }],
            album: { id: index + 1, name: `Album ${index + 1}` },
            durationMs: 180_000,
        }));
        const context = createContext({ playback: { queue: playQueue } });

        const fullQueue = getQueueSongMatches('', context);
        const filteredQueue = getQueueSongMatches('needle', context);

        expect(fullQueue).toHaveLength(playQueue.length);
        expect(fullQueue[17].command.queueIndex).toBe(17);
        expect(fullQueue[17].command.queueSong).toBe(playQueue[17]);
        expect(filteredQueue).toHaveLength(1);
        expect(filteredQueue[0].command.queueIndex).toBe(17);
    });

    it('clears the play queue and greys the command out when the queue is empty', () => {
        const playQueue: SongResult[] = [{
            id: 1,
            name: 'Queue Song 1',
            artists: [{ id: 1, name: 'Artist 1' }],
            album: { id: 1, name: 'Album 1' },
            durationMs: 180_000,
        }];
        const context = createContext({ playback: { queue: playQueue } });

        const [match] = getCommandPaletteMatches('清空队列', context);
        expect(match.command.id).toBe('playback-clear-queue');
        expect(match.command.execute(match.input, context)).toBe(true);
        expect(context.playback.clearQueue).toHaveBeenCalled();

        // Empty queue: the row stays (so it can explain itself) and says there is nothing to clear.
        const emptyContext = createContext({ playback: { queue: [] } });
        const [emptyMatch] = getCommandPaletteMatches('清空队列', emptyContext);
        expect(emptyMatch.command.id).toBe('playback-clear-queue');
        expect(getCommandPaletteCommandDisabledReason(emptyMatch.command, emptyContext)).toBe('palette.disabled.queueEmpty');
    });

    it('switches Nebbia\'s window scene and front glass, only while Nebbia is on screen', () => {
        const context = createContext({ visualizer: { visualizerMode: 'nebbia' } });

        const [scene] = getCommandPaletteMatches('切换窗外', context);
        expect(scene.command.id).toBe('visualizer-nebbia-behind-cycle');
        expect(scene.command.execute(scene.input, context)).toBe(true);
        expect(context.visualizer.cycleNebbiaBehind).toHaveBeenCalled();
        expect(context.shared.setStatusMsg).toHaveBeenCalledWith({ type: 'success', text: 'Outside the window: aquarium' });

        const [glass] = getCommandPaletteMatches('glass style', context);
        expect(glass.command.id).toBe('visualizer-nebbia-glass-cycle');
        expect(glass.command.execute(glass.input, context)).toBe(true);
        expect(context.visualizer.cycleNebbiaGlass).toHaveBeenCalled();

        expect(getCommandPaletteMatches('切换玻璃', createContext())
            .some(entry => entry.command.id === 'visualizer-nebbia-glass-cycle')).toBe(false);
    });

    it('matches commands by Chinese keyword and pinyin', () => {
        expect(getCommandPaletteMatches('本地 bad apple')[0].command.id).toBe('search-local');
        expect(getCommandPaletteMatches('bendi bad apple')[0].command.id).toBe('search-local');
        expect(getCommandPaletteMatches('设置')[0].command.id).toBe('settings-options');
        expect(getCommandPaletteMatches('shezhi')[0].command.id).toBe('settings-options');
        // The per-mode pick commands are gone (the picker lists them), so this asks for the picker.
        expect(getCommandPaletteMatches('选择背景')[0].command.id).toBe('background-picker');
    });

    it('toggles the panel itself and cycles the animation intensity', () => {
        const context = createContext();
        const panelOpen = COMMAND_PALETTE_COMMANDS.find(command => command.id === 'panel-open')!;
        // The gear is gone: this command is the panel's entry outside the P key.
        expect(panelOpen.group).toBe('panel');
        expect(panelOpen.scope).toBe('player-surface');
        expect(panelOpen.execute('', context)).toBe(true);
        const setIsPanelOpen = context.panel.setIsPanelOpen as unknown as ReturnType<typeof vi.fn>;
        expect(setIsPanelOpen).toHaveBeenCalledOnce();
        // A functional update: the palette's isPanelOpen snapshot can be a render behind.
        const updater = setIsPanelOpen.mock.calls[0][0] as (open: boolean) => boolean;
        expect(updater(false)).toBe(true);
        expect(updater(true)).toBe(false);

        const cycleIntensity = COMMAND_PALETTE_COMMANDS.find(command => command.id === 'animation-intensity-cycle')!;
        expect(cycleIntensity.execute('', context)).toBe(true);
        expect(context.settings.cycleAnimationIntensity).toHaveBeenCalledOnce();

        const transparentBackground = COMMAND_PALETTE_COMMANDS.find(command => command.id === 'player-transparent-background-toggle')!;
        expect(transparentBackground.execute('', context)).toBe(true);
        expect(context.settings.toggleTransparentBackground).toHaveBeenCalled();
    });

    it('executes transparent player background and daylight theme toggle commands', () => {
        const context = createContext();

        const [matchTransparent] = getCommandPaletteMatches('透明化');
        expect(matchTransparent.command.id).toBe('settings-toggle-transparent');
        matchTransparent.command.execute(matchTransparent.input, context);
        expect(context.settings.toggleTransparentBackground).toHaveBeenCalled();

        const [matchDaylight] = getCommandPaletteMatches('切换明暗');
        expect(matchDaylight.command.id).toBe('settings-toggle-daylight');
        matchDaylight.command.execute(matchDaylight.input, context);
        expect(context.settings.toggleDaylightMode).toHaveBeenCalled();

        const [matchBottomSubtitleOverlay] = getCommandPaletteMatches('隐藏底部字幕层');
        expect(matchBottomSubtitleOverlay.command.id).toBe('settings-toggle-bottom-subtitle-overlay');
        matchBottomSubtitleOverlay.command.execute(matchBottomSubtitleOverlay.input, context);
        expect(context.settings.toggleBottomSubtitleOverlay).toHaveBeenCalled();

        const [matchSubtitleCycle] = getCommandPaletteMatches('字幕翻译');
        expect(matchSubtitleCycle.command.id).toBe('settings-cycle-subtitle-content-mode');
        matchSubtitleCycle.command.execute(matchSubtitleCycle.input, context);
        expect(context.settings.cycleSubtitleContentMode).toHaveBeenCalled();
    });




    it('executes the current editable theme quick editor command', () => {
        const context = createContext();

        const [match] = getCommandPaletteMatches('快速主题编辑器', context);
        expect(match.command.id).toBe('theme-quick-editor');

        match.command.execute(match.input, context);
        expect(context.settings.openThemeQuickEditor).toHaveBeenCalled();
    });

    it('keeps the theme quick editor command listed, and says why it is off', () => {
        const context = createContext({ settings: { canOpenThemeQuickEditor: false } });
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'theme-quick-editor');

        // A command that vanishes looks like a bug in the palette; a disabled row explains itself.
        expect(getCommandPaletteMatches('快速主题编辑器', context).some(match => match.command.id === 'theme-quick-editor')).toBe(true);
        expect(getCommandPaletteCommandDisabledReason(command!, context)).toBe('palette.disabled.noThemeToEdit');
    });

    it('filters out non-current search commands when context is provided', () => {
        const context = createContext({ search: { navigateToSearch: vi.fn() } });

        const matches = getCommandPaletteMatches('search touhou', context);
        const searchMatches = matches.filter(m => m.command.group === 'search');

        expect(searchMatches).toHaveLength(1);
        expect(searchMatches[0].command.id).toBe('search-current');
    });

    it('returns all search commands when context is not provided', () => {
        const matches = getCommandPaletteMatches('search');
        const searchMatches = matches.filter(m => m.command.group === 'search');
        // search-current, search-local, search-netease
        expect(searchMatches.length).toBe(2);
    });

    it('matches and executes color/theme-park command', () => {
        const context = createContext();
        
        const matchesColor = getCommandPaletteMatches('color');
        expect(matchesColor[0].command.id).toBe('settings-theme-park');
        
        const matchesPeise = getCommandPaletteMatches('配色');
        expect(matchesPeise[0].command.id).toBe('settings-theme-park');

        const matchesZhuti = getCommandPaletteMatches('zhutigongyuan');
        expect(matchesZhuti[0].command.id).toBe('settings-theme-park');

        matchesColor[0].command.execute('', context);
        expect(context.settings.openSettings).toHaveBeenCalledWith('options', 'themePark');
    });

    it('executes navigation commands', async () => {
        const context = createContext();
        
        const [matchHome] = getCommandPaletteMatches('home');
        expect(matchHome.command.id).toBe('navigate-home');
        matchHome.command.execute('', context);
        expect(context.navigation.navigateToHome).toHaveBeenCalled();

        const [matchPlayer] = getCommandPaletteMatches('player');
        expect(matchPlayer.command.id).toBe('navigate-player');
        matchPlayer.command.execute('', context);
        expect(context.navigation.navigateToPlayer).toHaveBeenCalled();

        const [matchFullscreen] = getCommandPaletteMatches('浏览器全屏');
        expect(matchFullscreen.command.id).toBe('browser-fullscreen');
        await matchFullscreen.command.execute('', context);
        expect(context.navigation.toggleBrowserFullscreen).toHaveBeenCalled();
    });

    it('executes home tab navigation commands', () => {
        const context = createContext();
        
        const [matchLocalTab] = getCommandPaletteMatches('local music');
        expect(matchLocalTab.command.id).toBe('home-local');
        matchLocalTab.command.execute('', context);
        expect(context.navigation.selectHomeViewTab).toHaveBeenCalledWith('local');
        expect(context.navigation.navigateToHome).toHaveBeenCalled();
    });

    it('executes playback controls', () => {
        const context = createContext({ shared: { playerState: PlayerState.PAUSED } });
        
        const [matchPlay] = getCommandPaletteMatches('play');
        expect(matchPlay.command.id).toBe('playback-play');
        matchPlay.command.execute('', context);
        expect(context.playback.togglePlay).toHaveBeenCalled();

        const contextPlaying = createContext({ shared: { playerState: PlayerState.PLAYING } });
        const [matchPause] = getCommandPaletteMatches('pause');
        expect(matchPause.command.id).toBe('playback-pause');
        matchPause.command.execute('', contextPlaying);
        expect(contextPlaying.playback.togglePlay).toHaveBeenCalled();
        
        const [matchNext] = getCommandPaletteMatches('next');
        expect(matchNext.command.id).toBe('playback-next');
        matchNext.command.execute('', context);
        expect(context.playback.next).toHaveBeenCalled();

        const [matchPrev] = getCommandPaletteMatches('prev');
        expect(matchPrev.command.id).toBe('playback-prev');
        matchPrev.command.execute('', context);
        expect(context.playback.prev).toHaveBeenCalled();

        const [matchLoop] = getCommandPaletteMatches('loop');
        expect(matchLoop.command.id).toBe('playback-loop');
        matchLoop.command.execute('', context);
        expect(context.playback.toggleLoop).toHaveBeenCalled();

    });

    it('filters out settings-desktop command in a web browser environment without electron', () => {
        vi.stubGlobal('window', {});

        try {
            const matches = getCommandPaletteMatches('desktop');
            const hasDesktopCommand = matches.some(m => m.command.id === 'settings-desktop');
            expect(hasDesktopCommand).toBe(false);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('retains settings-desktop command in desktop app environment', () => {
        vi.stubGlobal('window', { electron: {} });

        try {
            const matches = getCommandPaletteMatches('desktop');
            const hasDesktopCommand = matches.some(m => m.command.id === 'settings-desktop');
            expect(hasDesktopCommand).toBe(true);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('limits suggestions to ten commands', () => {
        expect(getCommandPaletteMatches('')).toHaveLength(10);
    });

    it('allows recent input commands to fill the ten-command landing list', () => {
        const recentIds = [
            'queue',
            'search-current',
            'playback-prev',
            'playback-next',
            'playback-pause',
            'playback-play',
            'playback-loop',
            'panel-song-info',
            'settings-general',
        ];

        // Two queued songs: shuffle is only offered when there is something to shuffle.
        const context = createContext({
            playback: { queue: [{ id: 1, name: 'One' }, { id: 2, name: 'Two' }] as unknown as SongResult[] },
        });
        const ids = getCommandPaletteMatches('', context, recentIds).map(match => match.command.id);

        expect(ids.slice(0, recentIds.length)).toEqual(recentIds);
        expect(ids).toHaveLength(10);
    });

    it('prioritizes remembered commands within the same search match quality', () => {
        const matches = getCommandPaletteMatches(
            'panel',
            createContext(),
            ['panel-song-info', 'panel-cover'],
        );
        const panelCommandIds = matches
            .map(match => match.command.id)
            .filter(commandId => commandId.startsWith('panel-'));

        expect(panelCommandIds.slice(0, 2)).toEqual(['panel-song-info', 'panel-cover']);
    });

    it('uses MRU order when remembered commands are equally strong exact matches', () => {
        const matches = getCommandPaletteMatches(
            'local',
            undefined,
            ['home-local', 'search-local'],
        );

        expect(matches.slice(0, 2).map(match => match.command.id))
            .toEqual(['home-local', 'search-local']);
    });

    it('keeps an exact non-remembered match above a fuzzy remembered match', () => {
        // 精确命中 queue；历史里记着的是另一条（面板那条命令已经不在列表里了）。
        // 记住的权重不能压过精确命中。
        const matches = getCommandPaletteMatches(
            'queue',
            createContext(),
            ['panel-song-info'],
        );

        expect(matches[0].command.id).toBe('queue');
    });

    it('matches and executes background and visualizer monet switching commands', () => {
        const context = createContext();

        const [matchFullOverlay] = getCommandPaletteMatches('全屏叠色');
        expect(matchFullOverlay.command.id).toBe('background-monet-full-overlay');
        matchFullOverlay.command.execute('', context);
        expect(context.visualizer.setVisualizerBackgroundMode).toHaveBeenCalledWith('monet');
        expect(context.visualizer.setMonetBackgroundTuning).toHaveBeenCalledWith({ backgroundLayout: 'full-overlay' });

        const [matchHalfGradient] = getCommandPaletteMatches('半屏渐变');
        expect(matchHalfGradient.command.id).toBe('background-monet-half-gradient');
        matchHalfGradient.command.execute('', context);
        expect(context.visualizer.setVisualizerBackgroundMode).toHaveBeenCalledWith('monet');
        expect(context.visualizer.setMonetBackgroundTuning).toHaveBeenCalledWith({ backgroundLayout: 'half-pane-gradient' });

        // Picking a background is the picker's job now; only the sub-setting switches remain.

        const [matchLatentFluid] = getCommandPaletteMatches('隐现流体');
        expect(matchLatentFluid.command.id).toBe('background-latent-mesh');
        matchLatentFluid.command.execute('', context);
        expect(context.visualizer.setLatentBackgroundTuning).toHaveBeenCalledWith({ displayMode: 'mesh' });
    });

    it('matches and executes desktop window toggle commands', async () => {
        vi.stubGlobal('window', { electron: {} });

        try {
            const context = createContext();
            const [remoteMatch] = getCommandPaletteMatches('切换遥控窗口', context);
            expect(remoteMatch.command.id).toBe('desktop-toggle-remote-control');
            await remoteMatch.command.execute('', context);
            expect(context.navigation.toggleRemoteControlWindow).toHaveBeenCalled();

            const [topMatch] = getCommandPaletteMatches('主窗口置顶', context);
            expect(topMatch.command.id).toBe('desktop-toggle-main-window-always-on-top');
            await topMatch.command.execute('', context);
            expect(context.navigation.toggleMainWindowAlwaysOnTop).toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('hides the always-on-top command where the window cannot stay on top (native Wayland)', () => {
        vi.stubGlobal('window', { electron: {} });

        try {
            const context = createContext();
            context.navigation.isWindowAlwaysOnTopSupported = false;

            const matches = getCommandPaletteMatches('主窗口置顶', context);
            expect(matches.map(match => match.command.id)).not.toContain('desktop-toggle-main-window-always-on-top');
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('toggles the desktop-local lyrics API', async () => {
        const getLyricApiStatus = vi.fn().mockResolvedValue({ enabled: false, running: false });
        const setLyricApiEnabled = vi.fn().mockResolvedValue({ enabled: true, running: true });
        vi.stubGlobal('window', { electron: { getLyricApiStatus, setLyricApiEnabled } });

        try {
            const context = createContext();
            const [match] = getCommandPaletteMatches('歌词接口', context);
            expect(match.command.id).toBe('desktop-toggle-lyric-api');
            await match.command.execute('', context);
            expect(setLyricApiEnabled).toHaveBeenCalledWith(true);
            expect(context.shared.setStatusMsg).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('matches and executes the desktop display sleep toggle', async () => {
        vi.stubGlobal('window', { electron: {} });
        try {
            const context = createContext();
            const [match] = getCommandPaletteMatches('播放时阻止休眠', context);
            expect(match.command.id).toBe('desktop-toggle-prevent-display-sleep');
            await match.command.execute('', context);
            expect(context.settings.togglePreventDisplaySleepDuringPlayback).toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('toggles random visualizer mode for each song', () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('每首歌随机动画');

        expect(match.command.id).toBe('visualizer-toggle-random-per-song');
        match.command.execute('', context);
        expect(context.visualizer.toggleRandomVisualizerModePerSong).toHaveBeenCalled();
    });

    it('toggles the stepped glow radius', () => {
        const context = createContext();
        const [match] = getCommandPaletteMatches('发光半径分档');

        expect(match.command.id).toBe('visualizer-toggle-glow-blur-quantize');
        match.command.execute('', context);
        expect(context.visualizer.toggleGlowBlurQuantize).toHaveBeenCalled();
    });
});

describe('filter-view stands in for the grids own search box', () => {
    // 这条命令只有在有人「读键入」时才成立：它写的是注册方，不是自己的状态。
    const withFilter = (query = '') => {
        const setQuery = vi.fn();
        const context = createContext({
            scope: { view: 'home', filter: { getQuery: () => query, setQuery, getAnchor: () => null } },
        });
        return { context, setQuery };
    };

    const surface = () => COMMAND_PALETTE_COMMANDS.find(command => command.id === 'filter-view')!.surface!;

    const surfaceArgs = (context: CommandPaletteContext, query: string) => ({
        context,
        query,
        setQuery: vi.fn(),
        matches: [],
        activeIndex: 0,
        setActiveIndex: vi.fn(),
        isExecuting: false,
        executeMatch: vi.fn(async () => true),
        executeCommand: vi.fn(async () => true),
        close: vi.fn(),
    });

    it('is withheld where nothing reads typed characters', () => {
        const ids = getAvailableCommandPaletteCommands(createContext()).map(command => command.id);
        expect(ids).not.toContain('filter-view');
    });

    it('is offered as soon as a surface registers one', () => {
        const ids = getAvailableCommandPaletteCommands(withFilter().context).map(command => command.id);
        expect(ids).toContain('filter-view');
    });

    it('resumes the filter already in place instead of discarding it', () => {
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'filter-view')!;
        expect(command.getInitialInput!(withFilter('blue').context)).toBe('blue');
    });

    it('writes every keystroke straight through', () => {
        const { context, setQuery } = withFilter();
        surface().onQueryChange!(surfaceArgs(context, 'blu'));
        expect(setQuery).toHaveBeenCalledWith('blu');
    });

    it('clears the filter on escape, then lets the box close', () => {
        const { context, setQuery } = withFilter('blue');
        const keepOpen = surface().onEscape!(surfaceArgs(context, 'blue'));
        expect(setQuery).toHaveBeenCalledWith('');
        expect(keepOpen).toBe(false);
    });

    it('swallows Enter, because closing would hide the only sign the view is filtered', () => {
        const { context } = withFilter('blue');
        const args = surfaceArgs(context, 'blue');
        expect(surface().onSubmit!(args)).toBe(true);
        expect(args.close).not.toHaveBeenCalled();
    });

    it('draws itself inline, with no body of its own', () => {
        expect(surface().presentation).toBe('inline');
        expect(surface().load).toBeUndefined();
    });
});

describe('the player surface gates the panel commands', () => {
    // 面板长在播放页上；命令面板放开到全 app 之后，这些命令在首页没有可开的东西。
    // 置灰而不是隐藏——它们在播放页始终存在，凭视图消失会让列表看起来在闪。
    const PLAYER_SURFACE_COMMAND_IDS = [
        'panel-cover', 'panel-song-info', 'panel-params', 'playback-equalizer',
    ];

    const availableIds = (view: 'home' | 'player') => (
        getAvailableCommandPaletteCommands(createContext({ scope: { view, filter: null } })).map(command => command.id)
    );

    it('offers them on the player', () => {
        const ids = availableIds('player');
        PLAYER_SURFACE_COMMAND_IDS.forEach(id => expect(ids).toContain(id));
    });

    it('withdraws them on home', () => {
        const ids = availableIds('home');
        PLAYER_SURFACE_COMMAND_IDS.forEach(id => expect(ids).not.toContain(id));
    });

    it('leaves the rest of the registry alone on home', () => {
        const ids = availableIds('home');
        expect(ids).toContain('playback-next');
        expect(ids).toContain('navigate-player');
        expect(ids).toContain('visualizer-picker');
    });

    it('keeps them listed when nobody states a scope', () => {
        // 契约测试与固定命令选择器都在没有 app 的情况下问可用性，两者都要看到完整注册表。
        const ids = COMMAND_PALETTE_COMMANDS
            .filter(command => command.isAvailable?.(undefined) ?? true)
            .map(command => command.id);
        PLAYER_SURFACE_COMMAND_IDS.forEach(id => expect(ids).toContain(id));
    });
});

describe('queue commands', () => {
    const QUEUE_COMMAND_IDS = ['queue', 'playback-clear-queue'];

    const queueOf = (length: number) => Array.from({ length }, (_, index) => (
        { id: index + 1, name: `Song ${index + 1}` } as unknown as SongResult
    ));
    const availableIds = (queue = queueOf(2)) => getAvailableCommandPaletteCommands(createContext({
        playback: { queue },
    })).map(command => command.id);

    it('offers them whenever a queue is loaded', () => {
        const ids = availableIds();
        QUEUE_COMMAND_IDS.forEach(id => expect(ids).toContain(id));
    });

});

// A command whose condition is not met used to disappear from the list, which reads as "the
// palette does not have that" rather than "you are already there". These four keep the row and
// name the reason; the palette greys it out with that text.
describe('commands that are off say why', () => {
    const reasonFor = (id: string, context: CommandPaletteContext) => {
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === id);
        expect(command, id).toBeDefined();
        return getCommandPaletteCommandDisabledReason(command!, context);
    };

    it('names the view that is already on screen', () => {
        const context = createContext({ settings: { playbackEntryView: 'player' } });
        expect(reasonFor('playback-entry-view-player', context)).toBe('palette.disabled.alreadyInView');
        expect(reasonFor('playback-entry-view-stay', context)).toBeNull();
    });

    it('names the setting that is already in effect', () => {
        const context = createContext({ settings: { transitionMode: 'crossfade' } });
        expect(reasonFor('transition-mode-crossfade', context)).toBe('palette.disabled.alreadySet');
        expect(reasonFor('transition-mode-automix', context)).toBeNull();
    });

    it('says the queue is empty instead of offering to clear it', () => {
        expect(reasonFor('playback-clear-queue', createContext({ playback: { queue: [] } }))).toBe('palette.disabled.queueEmpty');
        expect(reasonFor('playback-clear-queue', createContext({
            playback: { queue: [{ id: 1, name: 'One' }] as unknown as SongResult[] },
        }))).toBeNull();
    });

    it('says the build has no lyric API rather than pretending the click worked', () => {
        // These unit tests run without a DOM. A desktop build is stubbed, because the command is
        // platform-gated: without the bridge it is not offered at all, which is a different answer.
        try {
            vi.stubGlobal('window', { electron: { platform: 'win32' } });
            expect(reasonFor('desktop-toggle-lyric-api', createContext())).toBe('palette.disabled.notAvailableHere');

            vi.stubGlobal('window', { electron: { platform: 'win32', getLyricApiStatus: async () => ({ enabled: false }) } });
            expect(reasonFor('desktop-toggle-lyric-api', createContext())).toBeNull();
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe('theme generation source commands', () => {
    it('keeps both sources listed and disables the one that is already active', () => {
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'theme-source-cover');
        const aiContext = createContext({ settings: { themeGenerationSource: 'ai' } });
        const coverContext = createContext({ settings: { themeGenerationSource: 'cover' } });

        // Listing both is the point: the row you cannot press is also the row that tells you
        // which source is in effect right now.
        expect(getCommandPaletteMatches('theme source', aiContext).map(match => match.command.id)).toContain('theme-source-cover');
        expect(getCommandPaletteMatches('theme source', coverContext).map(match => match.command.id)).toContain('theme-source-cover');
        expect(getCommandPaletteCommandDisabledReason(command!, aiContext)).toBeNull();
        expect(getCommandPaletteCommandDisabledReason(command!, coverContext)).toBe('palette.disabled.alreadySet');
    });

    it('switches the source when executed', () => {
        const context = createContext({ settings: { themeGenerationSource: 'ai' } });
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === 'theme-source-cover');

        expect(command?.execute('', context)).toBe(true);
        expect(context.settings.setThemeGenerationSource).toHaveBeenCalledWith('cover');
    });

    it('is findable by its Chinese name', () => {
        const ids = getCommandPaletteMatches('封面取色', createContext({ settings: { themeGenerationSource: 'ai' } }))
            .map(match => match.command.id);
        expect(ids).toContain('theme-source-cover');
    });
});

// The settings panel disables the performance switch when there is no stem model to run it. The
// command has to ask the same question: otherwise it can persist `transitionPerformance = true` in
// a state the panel refuses to produce, and the mode is silently on once a model does arrive.
describe('transition performance command', () => {
    const availableIds = (canUseTransitionPerformance: boolean) => (
        getAvailableCommandPaletteCommands(createContext({ settings: { canUseTransitionPerformance: () => canUseTransitionPerformance } }))
            .map(command => command.id)
    );

    it('is offered once a stem model can run', () => {
        expect(availableIds(true)).toContain('transition-performance-toggle');
    });

    it('is withdrawn while no stem model is installed', () => {
        expect(availableIds(false)).not.toContain('transition-performance-toggle');
    });

    it('stays out of the matches for a direct search', () => {
        const context = createContext({ settings: { canUseTransitionPerformance: () => false } });
        const ids = getCommandPaletteMatches('performance mode', context).map(match => match.command.id);
        expect(ids).not.toContain('transition-performance-toggle');
    });
});

// Both commands read one state and act on it, so what matters here is that each acts only on the
// state that calls for it. Which state they are handed is App's side of the contract: a blend must
// pass the DISPLAY transport, since the raw one goes IDLE for the length of an arm while the
// outgoing deck is still sounding - given the raw state, Play called toggle (which during a blend
// pauses) and Pause found no PLAYING to toggle, so both named the opposite of what they did.
describe('play and pause commands', () => {
    const execute = (id: string, playerState: PlayerState) => {
        const context = createContext({ shared: { playerState } });
        COMMAND_PALETTE_COMMANDS.find(entry => entry.id === id)!.execute('', context);
        return context.playback.togglePlay;
    };

    it('pauses audible playback and leaves Play alone', () => {
        expect(execute('playback-pause', PlayerState.PLAYING)).toHaveBeenCalled();
        expect(execute('playback-play', PlayerState.PLAYING)).not.toHaveBeenCalled();
    });

    it('starts paused playback and leaves Pause alone', () => {
        expect(execute('playback-play', PlayerState.PAUSED)).toHaveBeenCalled();
        expect(execute('playback-pause', PlayerState.PAUSED)).not.toHaveBeenCalled();
    });
});


describe('lattice focus command', () => {
    // The command is the wall's locate button from the keyboard, and is there when that button is: while a song plays.
    const playing = { currentSong: { id: 1, name: 'Song' } as unknown as SongResult };
    it.each(['home', 'player', 'lattice'] as const)('gates focus to lattice from %s', view => {
        const context = createContext({ scope: { view, filter: null }, shared: playing });
        const ids = getAvailableCommandPaletteCommands(context).map(command => command.id);
        expect(ids.includes('lattice-focus-current')).toBe(view === 'lattice');
    });
    it('uses c in execute mode only on lattice', () => {
        const resolveInView = (view: 'player' | 'lattice') => resolveExecuteShortcut(
            buildExecuteShortcutIndex(getAvailableCommandPaletteCommands(createContext({ scope: { view, filter: null }, shared: playing }))),
            'c',
        );
        const playerResolution = resolveInView('player');
        const latticeResolution = resolveInView('lattice');

        expect(playerResolution.status === 'exact' && playerResolution.command.id).toBe('panel-cover');
        expect(latticeResolution.status === 'exact' && latticeResolution.command.id).toBe('lattice-focus-current');
    });
    it('presses the locate of the wall and is unavailable while no song plays', async () => {
        const locatePlayingSongOnWall = vi.fn();
        const context = createContext({ scope: { view: 'lattice', filter: null }, shared: playing, navigation: { locatePlayingSongOnWall } });
        const command = getAvailableCommandPaletteCommands(context).find(command => command.id === 'lattice-focus-current')!;
        expect(await command.execute('', context)).toBe(true);
        expect(locatePlayingSongOnWall).toHaveBeenCalledOnce();
        expect(getAvailableCommandPaletteCommands(createContext({
            scope: { view: 'lattice', filter: null },
        })).some(command => command.id === 'lattice-focus-current')).toBe(false);
    });
});

describe('lattice poster tint command', () => {
    it('jumps to the tint rows in the player view group and is searchable in Chinese', () => {
        const [match] = getCommandPaletteMatches('海报叠色', createContext());

        expect(match.command.id).toBe('lattice-poster-tint');
        expect(match.command.requiresInput).toBeUndefined();
        expect(match.command.settingsTarget).toEqual({ subview: 'player', anchorId: 'playbackEntryView' });
    });
});

// 「列出来但不能用」与「压根不提供」是两件事：前者靠 disabledReason 置灰并说明原因，后者靠
// isAvailable 直接消失。分轨调音台的四条要都在面板里看得见（GPU 分不了的机器也是），
// 但只有三条强度命令会被置灰——「打开调音台」本身永远能点，它不该带原因。
describe('disabled reasons', () => {
    const disabledReasonOf = (id: string, context: CommandPaletteContext) => {
        const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === id)!;
        return getCommandPaletteCommandDisabledReason(command, context);
    };

    it('keeps the stem mixer commands listed and names what blocks them', () => {
        const context = createContext({ settings: { stemMixerDisabledReason: () => 'ui.stemMixer.block.noGpu' } });
        const listed = getAvailableCommandPaletteCommands(context).map(command => command.id);

        expect(listed).toContain('stem-mixer-toggle');
        expect(listed).toContain('stem-mixer-karaoke');
        expect(disabledReasonOf('stem-mixer-toggle', context)).toBeNull();
        expect(disabledReasonOf('stem-mixer-karaoke', context)).toBe('ui.stemMixer.block.noGpu');
        expect(disabledReasonOf('stem-mixer-reset', context)).toBe('ui.stemMixer.block.noGpu');
    });

    it('reports no reason when the mixer can run', () => {
        const context = createContext();
        expect(disabledReasonOf('stem-mixer-toggle', context)).toBeNull();
    });

    it('reports no reason for a command that is not offered at all', () => {
        const context = createContext({ settings: { canUseTransitionPerformance: () => false } });
        expect(getAvailableCommandPaletteCommands(context).some(command => command.id === 'transition-performance-toggle')).toBe(false);
        expect(disabledReasonOf('transition-performance-toggle', context)).toBeNull();
    });

    it('carries the reason onto the search matches', () => {
        const context = createContext({ settings: { stemMixerDisabledReason: () => 'ui.stemMixer.block.tooSlow' } });
        const match = getCommandPaletteMatches('karaoke', context).find(entry => entry.command.id === 'stem-mixer-karaoke')!;

        expect(getCommandPaletteCommandDisabledReason(match.command, context)).toBe('ui.stemMixer.block.tooSlow');
    });
});
