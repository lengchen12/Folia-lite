import type { CommandPaletteCommand, CommandPaletteContext } from '../types';
import type { GpuPreference, NativeSmtcCoverSize } from '../../../stores/useDesktopSettingsStore';
import { nativeSmtcCoverSizeAvailable } from '../../../stores/useDesktopSettingsStore';
import { openStemMixerPanel } from '../../../stores/useStemMixerPanelStore';
import { createToggleCommand, createAppLanguageCommand, createSettingsCommand, createSettingsAnchorCommand, defineCommand } from '../commandFactories';
import { sleepTimerCommand } from './sleepTimerCommand';
import { subtitleSettingsCommand } from './subtitleSettingsCommand';
import { Gauge, Images, Languages, Layers3 } from 'lucide-react';
import { settingsAnchorSubview } from '../../modal/settings/navigation/settingsAnchorModel';
import { lyricExportCommands } from './lyricExportCommands';
import { libraryWallLookCommands } from './libraryWallLookCommands';

// src/components/command-palette/commands/settingsCommands.ts
// Commands in the `settings` group: settings subviews, app toggles, theme, sync, and desktop-only switches.

/**
 * Settings only the grid library UI reads (home cards, the card grid, the grid action button): same
 * gate the settings page hides their rows behind. No context (contract tests, the full list) counts as available.
 */
const isGridOnlyCommandAvailable = (context?: CommandPaletteContext): boolean => (
    context ? context.settings.isGridLibraryActive() : true
);
const GRID_ONLY = { isAvailable: isGridOnlyCommandAvailable };

/** One command per render GPU choice (Windows only), hidden while it is the saved one. */
function gpuPreferenceCommand(preference: GpuPreference, title: string, description: string, keywords: string[]): CommandPaletteCommand {
    return defineCommand({
        id: `gpu-preference-${preference}`,
        platform: ['win'],
        disabledReason: context => (context?.settings.gpuPreference() === preference ? 'palette.disabled.alreadySet' : null),
        group: 'settings',
        title,
        description,
        keywords,
        execute: (_input, context) => {
            if (context.settings.gpuPreference() === preference) return false;
            context.settings.setGpuPreference(preference);
            return true;
        },
    });
}

function nativeSmtcCoverSizeCommand(size: NativeSmtcCoverSize, title: string, description: string, keywords: string[]): CommandPaletteCommand {
    return defineCommand({
        id: `native-smtc-cover-size-${size}`,
        platform: ['win'],
        isAvailable: context => (context
            ? nativeSmtcCoverSizeAvailable(context.settings.nativeSmtcEnabled()) && context.settings.nativeSmtcCoverSize() !== size
            : true),
        group: 'settings',
        title,
        description,
        keywords,
        execute: (_input, context) => {
            if (context.settings.nativeSmtcCoverSize() === size) return false;
            context.settings.setNativeSmtcCoverSize(size);
            return true;
        },
    });
}

const SMTC_COVER_KEYWORDS = ['smtc cover', 'system media controls cover', 'wallpaper engine cover', 'media flyout artwork', '系统媒体控制封面', '媒体控制封面', '封面分辨率'];

export const settingsCommands: CommandPaletteCommand[] = [
    createSettingsCommand('settings-help', 'Open Help', 'Open help and shortcuts', ['help', '帮助'], 'help', null, { executeShortcut: 'h' }),
    sleepTimerCommand,
    createSettingsCommand('settings-options', 'Open Options', 'Open the options center', ['settings', 'options', '设置', '选项'], 'options', null, { executeShortcut: 'o' }),
    createSettingsAnchorCommand('settings-appearance', 'Appearance settings', 'Jump to the visual and appearance settings', ['interface', 'visual settings', '外观', '视觉'], 'themePresets'),
    createSettingsAnchorCommand('settings-theme-presets', 'Theme presets', 'Jump to the built-in and saved theme presets', ['preset theme', 'color preset', '预设主题'], 'themePresets'),
    createSettingsAnchorCommand('settings-lyrics-renderer', 'Lyrics renderer', 'Jump to how lyrics are drawn on the player', ['lyric renderer', 'lyric engine', '歌词渲染'], 'lyricsRenderer'),
    createSettingsAnchorCommand('settings-general', 'General settings', 'Jump to the language and general app preferences', ['app', 'language settings', 'locale', '通用', '语言'], 'languageSettings'),
    createToggleCommand(
        'home-card-position-toggle',
        'settings',
        'Remember home card position',
        'Toggle restoring each home section to its last card',
        ['restore card', 'tab position', '卡片定位', '返回首页'],
        context => context.settings.toggleRememberHomeCardPosition(),
        GRID_ONLY,
    ),
    createSettingsAnchorCommand('settings-playback-entry-view', 'Play opens', 'Jump to which view pressing play opens', ['entry view', 'open on play', 'default view', '播放进入视图', '默认视图'], 'playbackEntryView'),
    {
        id: 'playback-entry-view-player',
        disabledReason: context => (context?.settings.playbackEntryView === 'player' ? 'palette.disabled.alreadyInView' : null),
        group: 'settings',
        title: 'Play opens: Visualizer',
        description: 'Pressing play opens the player and its visualizer',
        keywords: ['entry view player', 'open player on play', 'visualizer', '播放进入播放器', '播放进入可视化'],
        execute: (_input, context) => {
            if (context.settings.playbackEntryView === 'player') return false;
            context.settings.setPlaybackEntryView('player');
            return true;
        },
    },
    {
        id: 'playback-entry-view-lattice',
        disabledReason: context => (context?.settings.playbackEntryView === 'lattice' ? 'palette.disabled.alreadyInView' : null),
        group: 'settings',
        title: 'Play opens: Lattice',
        description: 'Pressing play opens the queue collage',
        keywords: ['entry view lattice', 'open lattice on play', 'queue collage', '播放进入队列拼贴', '播放进入海报墙'],
        execute: (_input, context) => {
            if (context.settings.playbackEntryView === 'lattice') return false;
            context.settings.setPlaybackEntryView('lattice');
            return true;
        },
    },
    // fb3：第三个值「留在原处」——点播放只开始播放、不跳转（资料库卡片 / 墙上的按钮变成暂停 / 继续）。
    {
        id: 'playback-entry-view-stay',
        disabledReason: context => (context?.settings.playbackEntryView === 'stay' ? 'palette.disabled.alreadyInView' : null),
        group: 'settings',
        title: 'Play opens: Stay here',
        description: 'Pressing play only starts the song and leaves you where you are',
        keywords: ['entry view stay', 'stay on play', 'play in place', 'do not navigate', '播放后留在原处', '原地播放', '不跳转'],
        execute: (_input, context) => {
            if (context.settings.playbackEntryView === 'stay') return false;
            context.settings.setPlaybackEntryView('stay');
            return true;
        },
    },
    // 资料库界面（Library UI suite）：锚点跳到界面设置里的那一节。只在可用的 suite 不止一套时出现，
    // 与设置节用同一个判断（hasLibrarySuiteChoice，经 context 透出）。构建里只剩 bravais 一套之后，
    // 这里通常不出现；挑界面的那条 picker 命令已删（面板里没有第二个答案可选）。
    createSettingsAnchorCommand(
        'settings-library-suite',
        'Library interface',
        'Jump to which interface the library uses',
        ['library ui', 'library suite', 'library view', '资料库界面', '集合界面', '界面套件'],
        'librarySuiteChoice',
        { isAvailable: context => context?.settings.canChooseLibrarySuite() ?? true },
    ),
    // bravais 的透光档位与每块窗数：只在生效 suite 是 bravais 时可用（与设置分区同一个谓词）。
    ...libraryWallLookCommands,
    createSettingsAnchorCommand('settings-pinned-commands', 'Pinned command slots', 'Choose the three commands pinned in the palette', ['pinned commands', 'quick slots', '固定命令'], 'pinnedCommands'),
    createSettingsAnchorCommand('settings-interaction', 'Interaction settings', 'Jump to the keyboard, shortcut and grid interaction settings', ['app', 'keyboard', 'hotkey', '交互', '快捷键设置'], 'gridActionButton'),
    createSettingsAnchorCommand('settings-global-shortcuts', 'Global shortcuts', 'Jump to the system-wide shortcuts for playback and mod commands', ['global hotkey', 'system shortcut', 'media keys', '全局快捷键', '系统快捷键'], 'globalShortcuts', { platform: ['electron'] }),
    createSettingsAnchorCommand('settings-custom-shortcut', 'Custom shortcuts', 'Jump to the custom keyboard shortcut bindings', ['keybinding', 'rebind', 'hotkey', '自定义快捷键'], 'customShortcut'),
    createSettingsAnchorCommand('settings-grid-action-button', 'Grid action button', 'Jump to what the grid action button slides to', ['grid button', 'action button', '海报墙按钮'], 'gridActionButton', GRID_ONLY),
    createSettingsAnchorCommand('settings-playback', 'Playback settings', 'Jump to the queue and playback behavior settings', ['audio', '播放', '播放设置'], 'queueSettings'),
    createSettingsAnchorCommand('settings-queue-behavior', 'Queue behavior', 'Jump to how the play queue is built and kept', ['queue settings', 'queue behaviour', '队列行为'], 'queueSettings'),
    createSettingsAnchorCommand('settings-audio-output', 'Audio output', 'Jump to the audio output device and format settings', ['output device', 'audio device', 'sound card', '输出设备'], 'audioOutputSettings'),
    createSettingsAnchorCommand('settings-transition', 'Smart transition', 'Jump to the FOLIA transition settings', ['automix', 'crossfade', 'transition', '智能过渡', '转场'], 'transitionSettings'),
    createSettingsAnchorCommand('settings-local-lyrics-priority', 'Local song lyrics priority', 'Choose whether local songs prefer local or online lyrics', ['local lyrics priority', 'online lyrics first', 'local song lyrics', '本地歌曲歌词优先级', '在线优先', '本地歌词', 'bendigeciyouxianji', 'bdgcyxj'], 'lyrics'),
    createToggleCommand(
        'auto-ai-lyric-segmentation-toggle',
        'settings',
        'Automatic AI lyric segmentation',
        'Turn on or off segmenting each new song’s lyrics into words with AI by itself',
        ['auto segmentation', 'ai word split', 'auto ai segmentation', '自动分词', '自动AI分词', 'AI分词'],
        context => context.settings.toggleAutoAiLyricSegmentation(),
    ),
    createSettingsAnchorCommand('settings-local-lyric-format-order', 'Local lyric file format priority', 'Choose which format wins when a track has several lyric files', ['lyric format priority', 'lyric file order', 'lrc ttml priority', '本地歌词文件格式优先级', '歌词格式', '格式优先级', 'geciwenjiangeshi', 'gcgsyxj'], 'localLyricFormatOrder'),
    createSettingsCommand('settings-integration', 'Integration settings', 'Open the window and appearance integration settings', ['integration', 'window', 'appearance', '集成', '窗口'], 'options', 'integration'),
    {
        id: 'automix-toggle',
        group: 'settings',
        title: 'Smart transition',
        description: 'Turn FOLIA smart transitions on or off',
        keywords: ['automix', 'blend', 'auto mix', 'transition', '智能过渡', '自动混音', '过渡', '开启过渡', 'znguodu'],
        execute: (_input, context) => {
            context.settings.toggleAutomix();
            return true;
        },
    },
    // 分轨调音台（音效窗口里的一节）：开关和三组强度。GPU 分不了的机器上也列出来，置灰并说明原因——与窗口置灰是同一个判断。
    // 分轨调音台住在音效窗口里。命令只负责把那个窗口打开到这一节，不再就地开关——
    // 就地开关会让「打开调音台」和「开启分离」变成同一件事，用户就没有地方看推子了。
    {
        id: 'stem-mixer-toggle',
        group: 'settings',
        title: 'Stem mixer',
        description: 'Open the sound window at the four-stem mixer',
        keywords: ['stems', 'stem separation', 'demucs', 'remix', '分轨', '调音台', '音轨分离', '人声分离'],
        execute: () => {
            openStemMixerPanel();
            return true;
        },
    },
    createToggleCommand(
        'stem-mixer-karaoke',
        'settings',
        'Stem mixer: karaoke',
        'Take the vocals out of the playing song',
        ['karaoke', 'instrumental', 'no vocals', 'stem mixer', '伴奏', '去人声', '分轨调音台'],
        context => context.settings.applyStemMixerPreset('karaoke'),
        { disabledReason: context => (context ? context.settings.stemMixerDisabledReason() : null) },
    ),
    createToggleCommand(
        'stem-mixer-vocals',
        'settings',
        'Stem mixer: vocals only',
        'Keep only the vocals of the playing song',
        ['vocals only', 'acapella', 'voice', 'stem mixer', '只听人声', '清唱', '人声', '分轨调音台'],
        context => context.settings.applyStemMixerPreset('vocals'),
        { disabledReason: context => (context ? context.settings.stemMixerDisabledReason() : null) },
    ),
    createToggleCommand(
        'stem-mixer-reset',
        'settings',
        'Stem mixer: as recorded',
        'Put all four stems back to 1.0x',
        ['reset stems', 'as recorded', 'stem mixer', '原样', '复位', '分轨调音台'],
        context => context.settings.applyStemMixerPreset('reset'),
        { disabledReason: context => (context ? context.settings.stemMixerDisabledReason() : null) },
    ),
    {
        id: 'transition-mode-crossfade',
        disabledReason: context => (context?.settings.transitionMode === 'crossfade' ? 'palette.disabled.alreadySet' : null),
        group: 'settings',
        title: 'Transition mode: Folia Crossfade',
        description: 'Use the simple one-out one-in crossfade',
        keywords: ['crossfade', 'folia crossfade', 'transition mode crossfade', '交叉淡化', '过渡模式交叉淡化', 'gdmscf'],
        execute: (_input, context) => {
            if (context.settings.transitionMode === 'crossfade') return false;
            context.settings.setTransitionMode('crossfade');
            return true;
        },
    },
    {
        id: 'transition-mode-automix',
        disabledReason: context => (context?.settings.transitionMode === 'automix' ? 'palette.disabled.alreadySet' : null),
        group: 'settings',
        title: 'Transition mode: Folia Automix',
        description: 'Analyse both tracks and mix them automatically',
        keywords: ['automix', 'folia automix', 'transition mode automix', '自动混音', '过渡模式自动混音', 'gdmsauto'],
        execute: (_input, context) => {
            if (context.settings.transitionMode === 'automix') return false;
            context.settings.setTransitionMode('automix');
            return true;
        },
    },
    {
        id: 'transition-performance-toggle',
        platform: ['electron'],
        // Hidden without a stem model, matching the disabled switch in the transition settings.
        // Without this the command could persist `transitionPerformance = true` in a state the
        // settings panel refuses to produce, and the mode would then be silently on the moment a
        // model finished downloading.
        isAvailable: context => (context ? context.settings.canUseTransitionPerformance() : true),
        group: 'settings',
        title: 'Transition performance mode',
        description: 'Toggle the more aggressive transition (needs the stem model)',
        keywords: ['performance mode', 'transition performance', 'aggressive transition', '表现模式', '过渡表现', '性能模式'],
        execute: (_input, context) => {
            context.settings.toggleTransitionPerformance();
            return true;
        },
    },

    {
        id: 'desktop-toggle-lyric-api',
        platform: ['electron'],
        // 只有桌面版有这条本地接口；没有它就说明这个环境不支持，而不是「点了没反应」。
        disabledReason: () => (typeof window !== 'undefined' && window.electron?.getLyricApiStatus
            ? null
            : 'palette.disabled.notAvailableHere'),
        group: 'settings',
        title: 'Lyrics API',
        description: 'Toggle the local unauthenticated lyrics endpoint',
        keywords: ['lyric endpoint', 'local api', '歌词接口', '本地接口'],
        execute: async (_input, context) => {
            if (!window.electron) {
                return false;
            }
            const currentStatus = await window.electron.getLyricApiStatus();
            const nextStatus = await window.electron.setLyricApiEnabled(!currentStatus.enabled);
            context.shared.setStatusMsg({
                type: nextStatus.enabled && !nextStatus.running ? 'error' : 'success',
                text: nextStatus.enabled
                    ? nextStatus.running
                        ? context.shared.t('options.lyricApiEnabledStatus', 'Lyrics API enabled at http://127.0.0.1:32109/v1/lyric')
                        : context.shared.t('options.lyricApiEnableFailed', 'Failed to start the Lyrics API')
                    : context.shared.t('options.lyricApiDisabledStatus', 'Lyrics API disabled'),
            });
            return true;
        },
    },
    createSettingsAnchorCommand('settings-storage', 'Storage settings', 'Jump to the cache and storage settings', ['app', 'cache', '存储', '缓存'], 'cacheDetails'),
    ...lyricExportCommands,
    createSettingsAnchorCommand(
        'settings-local-library-watch',
        'Local folder watch settings',
        'Jump to the auto scan settings for imported local folders',
        ['local folder watch', 'auto scan', 'watch folder', '本地文件夹监视', '自动扫描'],
        'localLibraryWatch',
        { isAvailable: context => context?.settings.canAutoScanLocalLibrary() ?? true },
    ),
    createToggleCommand(
        'local-library-auto-scan-toggle',
        'settings',
        'Auto scan local folders',
        'Turn automatic rescanning of imported local folders on or off',
        ['auto scan local', 'watch local folders', 'rescan folders', '自动扫描本地', '监视文件夹'],
        context => context.settings.toggleLocalLibraryAutoScan(),
        { isAvailable: context => context?.settings.canAutoScanLocalLibrary() ?? true },
    ),
    createSettingsAnchorCommand('settings-desktop', 'Desktop settings', 'Jump to the desktop app settings', ['app', 'electron', '桌面', '桌面端'], 'desktopTrayBehavior', { platform: ['electron'] }),
    {
        id: 'desktop-toggle-prevent-display-sleep',
        platform: ['electron'],
        group: 'settings',
        title: 'Prevent display sleep during playback',
        description: 'Toggle keeping the display awake while music is playing',
        keywords: ['prevent display sleep', 'keep display awake', 'keep screen on', '播放时阻止休眠', '保持屏幕唤醒', '屏幕常亮', 'bfzzxm'],
        execute: (_input, context) => {
            context.settings.togglePreventDisplaySleepDuringPlayback();
            return true;
        },
    },
    createSettingsAnchorCommand('settings-wallpaper-mode', 'Wallpaper mode settings', 'Jump to the wallpaper mode settings', ['wallpaper mode', 'desktop wallpaper', 'lyrics wallpaper', '壁纸模式', '桌面壁纸', '歌词壁纸'], 'wallpaperMode', { platform: ['win'] }),
    {
        id: 'desktop-toggle-wallpaper-mode',
        platform: ['win'],
        group: 'settings',
        title: 'Toggle wallpaper mode',
        description: 'Turn the app into a desktop lyrics wallpaper',
        keywords: ['wallpaper mode', 'desktop wallpaper', 'lyrics wallpaper', '壁纸模式', '桌面壁纸', '歌词壁纸'],
        execute: (_input, context) => {
            context.settings.toggleWallpaperMode();
            return true;
        },
    },
    {
        // Pairs with the remote control click-through switch: while the window ignores the mouse this is the way back in.
        id: 'desktop-unlock-remote-control',
        platform: ['electron'],
        group: 'settings',
        title: 'Unlock desktop lyrics',
        description: 'Turn off desktop lyrics click-through so the window can be used and moved again',
        keywords: ['unlock remote control', 'remote click through', 'remote window click-through', 'desktop lyrics click-through', '解锁桌面歌词', '桌面歌词点击穿透', '解锁远程控制', '解锁遥控窗口', '遥控窗口点击穿透', '取消点击穿透'],
        execute: (_input, context) => {
            context.settings.unlockRemoteControl();
            return true;
        },
    },
    createSettingsAnchorCommand('settings-graphics', 'Graphics settings', 'Jump to static mode, frame rate cap and reduced motion', ['interface', 'performance', 'frame rate', 'fps', 'rendering', '图形', '图形设置', '性能', '帧率', '渲染'], 'graphicsPerformance'),
    createSettingsAnchorCommand('settings-lyric-render-quality', 'Lyric canvas resolution and anti-aliasing', 'Jump to the resolution and anti-aliasing every canvas / WebGL lyric style follows by default', ['render quality', 'resolution', 'supersampling', 'anti-aliasing', 'msaa', 'dpr', 'pixel ratio', '分辨率', '超采样', '抗锯齿', '渲染倍率', '画质'], 'lyricRenderScale'),
    createSettingsAnchorCommand('settings-gpu-preference', 'Render GPU settings', 'Jump to the choice of graphics card the app renders on', ['render gpu', 'graphics card', 'discrete gpu', 'integrated gpu', 'dual gpu', '渲染显卡', '显卡', '独显', '核显', '双显卡'], 'gpuPreference', { platform: ['win'] }),
    gpuPreferenceCommand('auto', 'Render GPU: Auto', 'Let Windows choose the graphics card; applies after a restart', ['render gpu auto', 'default gpu', '渲染显卡自动', '显卡自动']),
    gpuPreferenceCommand('high-performance', 'Render GPU: High performance', 'Render on the discrete GPU; applies after a restart', ['render gpu high performance', 'discrete gpu', 'dedicated gpu', 'dgpu', 'nvidia', '渲染显卡高性能', '独显', '独立显卡']),
    gpuPreferenceCommand('low-power', 'Render GPU: Power saving', 'Render on the integrated GPU; applies after a restart', ['render gpu power saving', 'integrated gpu', 'igpu', 'battery', '渲染显卡省电', '核显', '集成显卡']),
    createSettingsAnchorCommand('settings-native-smtc', 'System media controls settings', 'Jump to Folia\'s own Windows system media controls and their cover size', ['system media controls', 'smtc', 'media keys', 'media flyout', 'cover resolution', '系统媒体控制', '媒体键', '封面分辨率'], 'systemMediaControls', { platform: ['win'] }),
    createToggleCommand(
        'desktop-toggle-native-smtc',
        'settings',
        'Folia\'s own system media controls',
        'Toggle Folia registering the Windows system media controls itself instead of Chromium; applies after a restart',
        ['system media controls', 'smtc', 'native smtc', 'high resolution cover', 'wallpaper engine', '系统媒体控制', '自己登记', '高清封面'],
        context => context.settings.toggleNativeSmtc(),
        { platform: ['win'] },
    ),
    nativeSmtcCoverSizeCommand('original', 'System media controls cover: Original', 'Hand the original cover to the system media controls', [...SMTC_COVER_KEYWORDS, 'original size', '原图']),
    nativeSmtcCoverSizeCommand(1024, 'System media controls cover: 1024 px', 'Hand a cover of at most 1024 pixels to the system media controls', [...SMTC_COVER_KEYWORDS, '1024']),
    nativeSmtcCoverSizeCommand(512, 'System media controls cover: 512 px', 'Hand a cover of at most 512 pixels to the system media controls', [...SMTC_COVER_KEYWORDS, '512']),
    nativeSmtcCoverSizeCommand(300, 'System media controls cover: 300 px', 'Hand a cover of at most 300 pixels to the system media controls', [...SMTC_COVER_KEYWORDS, '300']),
    createSettingsCommand('settings-mods', 'Mod settings', 'Open the mod system switch and the installed mods', ['mod manager', 'mod system', 'plugins', '模组设置', '模组系统', '插件'], 'options', 'mods', { platform: ['electron'] }),
    // The lab category is gone; its largest group, the player page switches, keeps the command.
    // A development switchboard, not a command a listener needs in the list.
    createSettingsAnchorCommand('settings-lab', 'Player page interface', 'Jump to the switches that hide or pin parts of the player', ['player interface', 'hide player controls', 'hide the bottom bar', 'lab', 'experimental', '播放页界面', '隐藏底部控制条', '实验', '实验室'], 'bottomUiSettings', { hidden: true }),
    {
        id: 'settings-player-bottom-bar-position',
        group: 'settings',
        title: 'Reposition bottom bar',
        description: 'Drag the player bottom bar, song card and panel button to a new height',
        keywords: [
            'bottom bar height', 'move progress bar', 'player bar position',
            '底部控制条位置', '进度条高度', '调整底部高度', '移动进度条',
        ],
        isAvailable: context => (context ? context.settings.canStartPlayerBottomBarPositioning : true),
        execute: (_input, context) => {
            context.settings.startPlayerBottomBarPositioning();
            return true;
        },
    },
    // 用 anchor 版而不是 createSettingsCommand：后者只认页面，落在「通用」页顶部，
    // 而槽位选择器在这一页的底部界面那一节里，跳过去等于没跳。
    createSettingsAnchorCommand(
        'settings-player-control-slots',
        'Player button slots',
        'Choose which actions the two buttons beside the progress bar run',
        [
            'progress bar buttons', 'customize player buttons',
            '进度条按钮', '播放按钮自定义', '按钮槽位',
        ],
        'bottomUiSettings',
    ),
    {
        id: 'settings-visualizer-background',
        group: 'settings',
        title: 'Background settings',
        description: 'Open the background page of the lyric style window: the background type and its effect settings',
        keywords: ['background effect', 'wallpaper settings', '背景效果', '漫游背景设置', '字符画设置'],
        settingsTarget: { subview: 'visualizer' },
        execute: (_input, context) => {
            context.settings.openSettings('options', 'visualizer', 'background');
            return true;
        },
    },
    createSettingsCommand('settings-visualizer', 'Visualizer settings', 'Open lyrics animation workbench', ['visualizer workbench', '可视化', '歌词动画', 'donghua'], 'options', 'visualizer'),
    createSettingsCommand('settings-theme-park', 'Color', 'Open theme editor', ['theme park', 'theme', '配色', '主题', '主题公园', '主题乐园'], 'options', 'themePark', { executeShortcut: 't' }),
    createSettingsCommand('settings-global-lyric-offset', 'Global timing offset', 'Calibrate lyric timing against Bluetooth or device audio latency', ['lyric delay', 'audio latency', 'bluetooth delay', 'sync lyrics', '全局时间偏移', '歌词延迟', '音画同步', '蓝牙延迟'], 'options', 'globalLyricOffset'),
    createSettingsCommand('settings-lyric-filter', 'Lyric filter', 'Open lyric filter settings', ['lyrics filter', '歌词过滤', '过滤'], 'options', 'lyricFilter'),
    {
        id: 'lyric-staff-policy-cycle',
        group: 'settings',
        title: 'Opening credits handling',
        description: 'Cycle how the credit block at the start of the lyrics is handled',
        keywords: ['opening credits', 'staff credits', 'lyric credits', 'credits', '制作人员', '署名', '开头署名', '前奏署名'],
        execute: (_input, context) => {
            context.settings.cycleLyricStaffPolicy();
            return true;
        },
    },
    {
        id: 'lyric-staff-absorb-cycle',
        // 与设置面板同一个判断：吸收只在 smart 下有意义，hide 不吸收、keep 不处理。
        isAvailable: context => (context ? context.settings.lyricStaffPolicy === 'smart' : true),
        group: 'settings',
        title: 'Opening credits absorb mode',
        description: 'Cycle whether neighbouring lines are folded into the opening credit block',
        keywords: ['absorb', 'absorb neighbouring lines', 'lyric credits absorb', '吸收相邻行', '吸收', '署名吸收', '前奏吸收', 'xsh'],
        execute: (_input, context) => {
            context.settings.cycleLyricStaffAbsorbMode();
            return true;
        },
    },
    {
        id: 'theme-source-cover',
        disabledReason: context => (context?.settings.themeGenerationSource === 'cover' ? 'palette.disabled.alreadySet' : null),
        group: 'settings',
        title: 'Theme source: cover colors',
        description: 'Generate song themes from the cover artwork palette',
        keywords: ['theme source cover', 'cover theme source', 'cover colors', 'theme generation source', '主题来源封面', '封面取色', '主题生成来源', 'fengmianqvse', 'zhutilaiyuan'],
        execute: (_input, context) => {
            if (context.settings.themeGenerationSource === 'cover') {
                return false;
            }
            context.settings.setThemeGenerationSource('cover');
            return true;
        },
    },
    {
        id: 'theme-quick-editor',
        disabledReason: context => (context && !context.settings.canOpenThemeQuickEditor ? 'palette.disabled.noThemeToEdit' : null),
        group: 'settings',
        title: 'Quick theme editor',
        description: 'Quickly edit the current AI or custom theme',
        keywords: ['theme editor', 'ai theme editor', 'custom theme editor', '快速主题编辑器', '主题编辑器', '自定义主题编辑器'],
        execute: (_input, context) => {
            if (!context.settings.canOpenThemeQuickEditor) {
                return false;
            }
            context.settings.openThemeQuickEditor();
            return true;
        },
    },
    createToggleCommand('settings-toggle-transparent', 'settings', 'Toggle transparency', 'Toggle transparent player background', ['transparent', 'transparency', '透明', '透明化'], context => context.settings.toggleTransparentBackground()),
    createToggleCommand('settings-toggle-daylight', 'settings', 'Toggle light/dark', 'Toggle theme daylight/midnight mode', ['daylight', 'midnight', 'light', 'dark', '明暗', '切换明暗', '日夜', '日间', '夜间'], context => context.settings.toggleDaylightMode(), { executeShortcut: 'd' }),
    defineCommand({
        id: 'settings-gridview-cards',
        group: 'settings',
        title: 'Grid card look',
        description: 'Adjust full-bleed covers and how far grid cards shrink and fade with distance',
        keywords: ['grid cards', 'folia grid', 'card cover', 'card falloff', 'card size', 'card opacity', '网格卡片', '卡片封面', '卡片衰减'],
        icon: Images,
        settingsTarget: { subview: settingsAnchorSubview('libraryWall'), anchorId: 'libraryWall' },
        ...GRID_ONLY,
        execute: (_input, context) => {
            context.settings.openSettings('options', settingsAnchorSubview('libraryWall'), null, 'libraryWall');
            return true;
        },
    }),
    defineCommand({
        id: 'lattice-poster-tint',
        group: 'settings',
        title: 'Poster wall tint',
        description: 'Adjust the overlay that quiets posters outside the focus on the queue collage (Lattice) and the library wall',
        keywords: ['lattice', 'lattice tint', 'lattice poster tint', 'poster overlay', 'focus tint', 'queue collage', 'queue collage tint', 'library wall tint', 'tile wall appearance', 'bravais', '队列拼贴', '海报叠色', '聚焦叠层', '队列拼贴叠层', '资料库墙', '海报墙叠色', '拼贴墙外观'],
        icon: Layers3,
        settingsTarget: { subview: settingsAnchorSubview('playbackEntryView'), anchorId: 'playbackEntryView' },
        execute: (_input, context) => {
            context.settings.openSettings('options', settingsAnchorSubview('playbackEntryView'), null, 'playbackEntryView');
            return true;
        },
    }),
    defineCommand({
        id: 'settings-reduce-motion',
        group: 'settings',
        title: 'Reduce motion',
        description: 'Turn down the animation on each surface that has one, or follow the system setting',
        keywords: ['reduced motion', 'animation', 'disable animation', 'motion', 'accessibility motion',
            '降低动态效果', '减少动画', '关闭动画', '动效', '动画效果', '动态效果'],
        icon: Gauge,
        settingsTarget: { subview: settingsAnchorSubview('graphicsMotion'), anchorId: 'graphicsMotion' },
        execute: (_input, context) => {
            context.settings.openSettings('options', settingsAnchorSubview('graphicsMotion'), null, 'graphicsMotion');
            return true;
        },
    }),
    // The queue collage is the surface #370 was filed about, so it gets a direct toggle as well as
    // a row on the panel above: the listener who lost its animation should not have to find it.
    createToggleCommand('settings-toggle-reduce-lattice-motion', 'settings', 'Reduce queue collage motion', 'Turn the queue collage expansion, camera flight and entrance wave down to instant', ['reduce lattice motion', 'lattice animation', 'queue collage animation', 'collage motion', 'poster wall animation', '队列拼贴动画', '拼贴动效', '降低拼贴动态效果', '海报墙动画'], context => context.settings.toggleReduceLatticeMotion()),
    createToggleCommand('settings-toggle-track-switch-buttons', 'settings', 'Always show track switch arrows', 'Toggle whether the progress bar track switch arrows stay visible beside the title', ['track switch buttons', 'previous next arrows', 'progress bar arrows', 'song switch buttons', '切歌箭头', '切换箭头', '始终显示切歌按钮', '进度条切歌按钮', '上一首下一首按钮', 'jinduting qiege', 'sysqgan'], context => context.settings.toggleAlwaysShowTrackSwitchButtons()),
    createToggleCommand('settings-toggle-progress-chorus-marker', 'settings', 'Chorus marker on progress bar', 'Toggle the small tick on the progress bar where the chorus starts, shown when the lyric source marks the chorus', ['chorus marker', 'progress bar chorus', 'chorus start', 'highlight marker', 'seek bar tick', '副歌标记', '进度条副歌', '副歌起点', '高潮标记', '进度条标记'], context => context.settings.toggleProgressBarChorusMarker()),
    createToggleCommand('settings-toggle-auto-skip-unplayable', 'settings', 'Skip unplayable songs', 'Toggle counting down to a skip when a song is restricted or fails for an unknown reason', ['auto skip', 'skip unavailable', 'skip restricted songs', 'cannot play', 'unplayable', 'vip only', '自动跳过', '跳过无法播放', '无法播放', '跳过会员歌曲', '跳过灰色歌曲', '播放失败跳过'], context => context.settings.toggleAutoSkipUnplayable()),
    createToggleCommand('settings-toggle-track-click-filtered-queue', 'settings', 'Clicked song plays filtered results only', 'Toggle whether clicking a song in a filtered playlist queues only the filtered songs instead of the whole playlist', ['filtered queue', 'click song queue', 'play filtered only', 'whole playlist', '只播放筛选结果', '点歌队列', '筛选后播放', '整张歌单', '过滤播放'], context => context.settings.toggleTrackClickFilteredQueue()),
    createToggleCommand('settings-toggle-bottom-subtitle-overlay', 'settings', 'Toggle bottom subtitle overlay', 'Show or hide the whole bottom subtitle overlay', [
            'bottom subtitle overlay',
            'subtitle overlay',
            'hide subtitle overlay',
            'show subtitle overlay',
            'bottom subtitles',
            'hide bottom subtitles',
            '底部字幕层',
            '隐藏底部字幕层',
            '显示底部字幕层',
            '底部字幕',
            '隐藏底部字幕',
            '显示底部字幕',
            'zimu ceng',
        ], context => context.settings.toggleBottomSubtitleOverlay()),
    createToggleCommand('settings-cycle-subtitle-content-mode', 'settings', 'Cycle subtitle content mode', 'Cycle subtitle content between translation, romanization, and romanization plus translation', [
            'subtitle translation',
            'translation subtitle',
            'show subtitle translation',
            'lyrics translation',
            'caption translation',
            'subtitle romanization',
            'romanized lyrics',
            'romaji',
            'dual subtitle',
            'bilingual subtitle',
            '字幕翻译',
            '显示翻译',
            '翻译字幕',
            '歌词翻译',
            '切换翻译字幕',
            '罗马音',
            '罗马字',
            '双行字幕',
            '副字幕',
        ], context => context.settings.cycleSubtitleContentMode(), { icon: Languages }),
    // 字幕的完整调节（行数、每行内容、背景、副字幕）；浮在进度条上方的字幕按钮也是它。
    subtitleSettingsCommand,
    createAppLanguageCommand('settings-language-system', 'system', 'Follow system language', 'Use the browser or system language', ['system language', 'follow system', 'auto language', '跟随系统', '系统语言']),
    createAppLanguageCommand('settings-language-zh-CN', 'zh-CN', 'Switch language to Simplified Chinese', 'Use Simplified Chinese in the interface', ['chinese', 'simplified chinese', '中文', '简体中文']),
    createAppLanguageCommand('settings-language-zh-TW', 'zh-TW', 'Switch language to Traditional Chinese', 'Use Traditional Chinese in the interface', ['traditional chinese', 'taiwan region', 'chinese traditional', '繁體中文', '繁体中文', '正體中文']),
    createAppLanguageCommand('settings-language-en', 'en', 'Switch language to English', 'Use English in the interface', ['english', 'interface english', '英文']),
    createAppLanguageCommand('settings-language-in', 'in', 'Switch language to Indonesian', 'Use Bahasa Indonesia in the interface', ['indonesian', 'bahasa indonesia', 'indonesia', '印尼语', 'bhs']),
];
