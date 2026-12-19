const { app, BrowserWindow, globalShortcut, ipcMain, session, screen, dialog, shell, nativeImage, desktopCapturer, webContents: electronWebContents, Menu, Tray, nativeTheme, powerSaveBlocker, safeStorage, protocol, crashReporter, net: electronNet } = require('electron');
// 必须先于其它模块加载：TEMP / TMP 里没展开的 %USERPROFILE% 会让 os.tmpdir() 变成相对路径（#690）。
for (const repair of require('./tempDirEnvironment.cjs').repairTempDirEnvironment()) {
  console.warn(`[TempDir] expanded ${repair.key}: ${repair.from} -> ${repair.to}`);
}
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const Store = require('electron-store').default || require('electron-store');
const crypto = require('crypto');
const { isCursorInsideUnlockHotspot, createUnlockHoverRequests, resolveUnlockHotspot } = require('./mainWindowClickThrough.cjs');
const { shouldHideToTrayOnClose, shouldRebuildBeforeMacWallpaper, shouldRebuildAfterMacWallpaper } = require('./nativeTrafficLights.cjs');
const { createWindowPlaybackHandoffStore } = require('./windowPlaybackHandoff.cjs');
const { applyTileMemoryBudget } = require('./tileMemoryBudget.cjs');
const { BACKGROUND_THROTTLING_SETTING_KEY, createBackgroundThrottling } = require('./backgroundThrottling.cjs');
const {
  GPU_PREFERENCE_SETTING_KEY,
  readGpuPreference,
  applyGpuPreference,
  createActiveGpuReader,
  logGpuPreference,
  normalizeGpuPreference,
} = require('./gpuPreference.cjs');
const {
  REMOTE_CONTROL_HIDE_TITLEBAR_SETTING_KEY,
  REMOTE_CONTROL_CLICK_THROUGH_SETTING_KEY,
  REMOTE_CONTROL_EXPAND_COVER_SETTING_KEY,
  REMOTE_CONTROL_TEXT_SHADE_SETTING_KEY,
  REMOTE_CONTROL_WINDOW_POSITION_SETTING_KEY,
  readRemoteControlWindowSettings,
  shouldShowRemoteUnlockTrayItem,
  applyRemoteControlMouseIgnore,
} = require('./remoteControlWindowSettings.cjs');
const {
  REMOTE_CONTROL_WINDOW_WIDTH,
  REMOTE_CONTROL_WINDOW_HEIGHT,
  getInitialRemoteControlWindowPosition,
  isPointOverRemoteControlStrip,
  clampRemoteControlWindowX,
  resolveRemoteControlWindowPosition,
  getRemoteControlQueueExpansion,
  getRemoteControlWindowBounds,
  getRemoteControlCardPosition,
} = require('./remoteControlWindowGeometry.cjs');
const { requestWallpaperEntryConfirmation } = require('./wallpaper/wallpaperEntryRequest.cjs');
const windowsWallpaperModule = require('./wallpaper/windowsWallpaperController.cjs');
const { createWindowsWallpaperTargetResolver } = require('./wallpaper/windowsWallpaperTarget.cjs');
const { createWindowsWallpaperMouseInjector } = require('./wallpaper/windowsWallpaperMouse.cjs');
const macWallpaperModule = require('./wallpaper/macWallpaperController.cjs');
const {
  MAX_HIT_PANELS,
  coversWholeWallpaper,
  createMacWallpaperHitPanels,
  readStageManagerDesktop,
  toScreenHitRects,
} = require('./wallpaper/macWallpaperHitPanels.cjs');
const { createMacDesktopClickGuard, isAccessibilityTrusted } = require('./wallpaper/macDesktopClickGuard.cjs');
const {
  WALLPAPER_DISPLAY_SETTING_KEY,
  normalizeWallpaperDisplayChoice,
  resolveWallpaperDisplay,
  isSameDisplay,
  shouldMoveWallpaper,
  describeWallpaperDisplays,
} = require('./wallpaper/wallpaperDisplay.cjs');
const { createExternalUrlOpener } = require('./externalUrlPolicy.cjs');
const { createSenderGuardedHandler } = require('./ipcAccessGuard.cjs');
const { createVoiceInputPauseMonitor } = require('./voiceInputPause.cjs');
const { createWindowSystemMenuGuard } = require('./windowSystemMenu.cjs');
const { createMacDockMenu } = require('./macDockMenu.cjs');
const { createDisplaySleepBlocker } = require('./displaySleepBlocker.cjs');
const { createVideoExportFileWriter } = require('./videoExportFileWriter.cjs');
const { finalizeVideoExportFile } = require('./videoExportMp4.cjs');
const { createLyricApi } = require('./lyricApi.cjs');
const {
  createLocalCoverAssetStore,
  getLocalCoverAssetDirectory,
  removeLegacyCoverDescriptors,
} = require('./localCoverAssets.cjs');
const { createArtistImageStore } = require('./artistImages.cjs');
const { createArtistPhotoSearch } = require('./artistPhotoSearch.cjs');
const { resolveCacheLimit, selectEvictions } = require('./audioCachePrune.cjs');
const { removeAudioCacheFileOfSize } = require('./audioCacheRemove.cjs');
const { pruneChromiumCache } = require('./cacheHousekeeping.cjs');
const { startDiskUsageSampler } = require('./diskUsage.cjs');
const { createAnalysisHost } = require('./analysis/host.cjs');
const { createComponentsHost } = require('./components/host.cjs');
const { bindSafeNetFetch } = require('./safeNetFetch.cjs');

// Electron 的 net.fetch 在状态码不在 200–599 时会在 response 监听里抛 RangeError，成为
// uncaughtException。这里改走 safeNetFetch：同样的行为，越界状态码只是这一次 fetch 失败。
const safeNetFetch = bindSafeNetFetch(electronNet);
const { createSpectrumHost } = require('./spectrum/host.cjs');
const { createAcousticsHost } = require('./acoustics/host.cjs');
const { steamAudioLibraryPath } = require('./acoustics/phonon.cjs');
const { createSceneScreenHost } = require('./scenes/screenCapture.cjs');
const { createDebugHost, runtimeLine } = require('./debug/debugHost.cjs');
const { createCrashLog, installCrashHandlers, resolveCrashLogDir } = require('./debug/crashLog.cjs');
const { measureLeftovers, removeDownloadedLeftovers } = require('./analysis/modelPaths.cjs');
const { resolveLinuxPasswordStore } = require('./linuxPasswordStore.cjs');
const { resolveLinuxVulkanChoice, logLinuxVulkanChoice } = require('./linuxVulkan.cjs');
const { isWindowAlwaysOnTopSupported } = require('./windowAlwaysOnTopSupport.cjs');
const { createGlobalShortcutController, usesGlobalShortcutsPortal } = require('./globalShortcuts.cjs');
const { createMpvRuntime } = require('./hifi/mpvRuntime.cjs');
const { createSourceBridge } = require('./hifi/sourceBridge.cjs');
const { createStagedSources } = require('./hifi/stagedSources.cjs');
const { createMpvSession } = require('./hifi/mpvSession.cjs');
const { createMpvPidStore } = require('./hifi/mpvOrphan.cjs');
const { registerHifiIpc } = require('./hifi/hifiIpc.cjs');
const { createPipewireProbe, collectOwnPids } = require('./hifi/pipewireProbe.cjs');
const { createApprovedMpvPathStore, isReservedHifiSettingKey } = require('./hifi/approvedMpvPath.cjs');
const { registerMprisIpc } = require('./hifi/mpris/mprisIpc.cjs');
const { sanitizeDualTheme: sanitizeGeneratedDualTheme } = require('../shared/themeSanitizer.cjs');
const {
  aiProviderLabel,
  runAiConnectionTest,
  runAiJsonCompletion,
  runGeminiThemeCompletion,
} = require('./aiTextClient.cjs');
const { registerAiModelDiscovery } = require('./ai/modelDiscoveryIpc.cjs');
const { createAiCredentialStore, isAiCredentialKey, isReservedAiCredentialKey } = require('./aiCredentialStore.cjs');
const {
  SEGMENTATION_GEMINI_SCHEMA,
  SEGMENTATION_JSON_SCHEMA,
  SEGMENTATION_MAX_OUTPUT_TOKENS,
  SEGMENTATION_SCHEMA_NAME,
  buildSegmentationSourcePrompt,
  buildSegmentationSystemPrompt,
  parseSegmentationResponse,
} = require('../shared/lyricSegmentationPrompt.cjs');
const {
  POLISH_GEMINI_SCHEMA,
  POLISH_JSON_SCHEMA,
  POLISH_MAX_OUTPUT_TOKENS,
  POLISH_SCHEMA_NAME,
  buildPolishSourcePrompt,
  buildPolishSystemPrompt,
} = require('../shared/lyricsPolishPrompt.cjs');
const {
  LOOKUP_GEMINI_SCHEMA,
  LOOKUP_JSON_SCHEMA,
  LOOKUP_SCHEMA_NAME,
  TEXT_MAX_OUTPUT_TOKENS,
  TRANSLATE_GEMINI_SCHEMA,
  TRANSLATE_JSON_SCHEMA,
  TRANSLATE_SCHEMA_NAME,
  buildLookupSourcePrompt,
  buildLookupSystemPrompt,
  buildTranslateSourcePrompt,
  buildTranslateSystemPrompt,
  ROMANIZE_GEMINI_SCHEMA,
  ROMANIZE_JSON_SCHEMA,
  ROMANIZE_SCHEMA_NAME,
  buildRomanizeSourcePrompt,
  buildRomanizeSystemPrompt,
} = require('../shared/lyricsTextPrompt.cjs');
const { AI_PROMPT_LANGUAGE_TOKEN, overriddenPrompt, promptOverridesOf } = require('../shared/aiPromptOverrides.cjs');
const useLinuxGraphicsDebugMode = process.env.ELECTRON_LINUX_PACKAGED_GRAPHICS === 'true';
const isAppImageRuntime =
  process.platform === 'linux' &&
  (Boolean(process.env.APPIMAGE) || Boolean(process.env.APPDIR) || useLinuxGraphicsDebugMode);
const linuxGraphicsMode =
  process.platform !== 'linux'
    ? 'system'
    : (process.env.FOLIA_LINUX_GRAPHICS_MODE || (isAppImageRuntime ? 'swiftshader' : 'system'));

// Every custom scheme must be registered in this one call: each
// registerSchemesAsPrivileged call overwrites the fetch/secure/cors scheme
// command-line switches, so a second call silently strips those privileges
// from the schemes registered earlier.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'folia-cover',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

// Logged once the debug host captures the console, so the decision also reaches the in-app log.
const linuxVulkan = resolveLinuxVulkanChoice({
  ozonePlatform: app.commandLine.getSwitchValue('ozone-platform'),
  graphicsMode: linuxGraphicsMode,
});

// Fix for Arch Linux / Wayland & Vulkan compatibility issues
if (process.platform === 'linux') {
  // Must run before the ready event: Chromium reads the password backend once while initialising
  // OSCrypt, and the default detection leaves unrecognised desktops without any real encryption.
  const linuxPasswordStore = resolveLinuxPasswordStore();
  if (linuxPasswordStore) {
    app.commandLine.appendSwitch('password-store', linuxPasswordStore);
  }

  if (linuxVulkan.enabled) {
    appendChromiumFeature('Vulkan');
  } else {
    app.commandLine.appendSwitch('disable-vulkan');
    appendChromiumFeature('Vulkan', 'disable-features');
  }
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  app.commandLine.appendSwitch('log-level', '3');

  // 调试用：只在这个环境变量存在时才开远程调试端口，正常启动一点没变。
  if (process.env.FOLIA_DEBUG_PORT) {
    app.commandLine.appendSwitch('remote-debugging-port', process.env.FOLIA_DEBUG_PORT);
  }

  // Native Wayland cannot grab keys, so the global playback shortcuts go through the desktop's
  // GlobalShortcuts portal; the listener binds them in their desktop's settings (globalShortcuts.cjs).
  if (usesGlobalShortcutsPortal({ ozonePlatform: app.commandLine.getSwitchValue('ozone-platform') })) {
    appendChromiumFeature('GlobalShortcutsPortal');
  }

  if (linuxGraphicsMode === 'software') {
    // Hard fallback: safest, but usually slower.
    app.disableHardwareAcceleration();
  } else if (linuxGraphicsMode === 'swiftshader') {
    // AppImage is the only runtime showing broken blur/opacity plus GPU crashes.
    // Prefer software GL here so Chromium keeps its compositor pipeline
    // without relying on the host Vulkan / GPU stack.
    app.commandLine.appendSwitch('use-gl', 'angle');
    app.commandLine.appendSwitch('use-angle', 'swiftshader');
    app.commandLine.appendSwitch('enable-unsafe-swiftshader');
  } else {
    appendChromiumFeature('WaylandWindowDecorations');
  }
}

// Chromium starts the video capture service to enumerate video inputs whenever the renderer calls
// enumerateDevices() -- which the playback settings panel must do to list audio outputs -- and does
// not release it afterwards (crbug 377749384), leaving a utility process and an OS privacy
// indicator behind. This feature adds an idle timer that shuts the video source provider down about
// a minute after the last use.
//
// The flag alone is inert: Chromium only re-checks whether the provider is still needed when a
// device-change subscription is dropped, and enumerating never schedules that check. The renderer
// therefore subscribes to `devicechange` while the device picker is open and unsubscribes when it
// closes, purely to trigger the timer -- see src/hooks/useAudioOutputDevices.ts. Removing that
// subscription re-pins the capture service for the lifetime of the process.
// Pass 'disable-features' as switchName to turn a feature off the same way.
function appendChromiumFeature(featureName, switchName = 'enable-features') {
  // base::CommandLine keeps one value per switch, so a plain appendSwitch would drop features the
  // user passed on the command line, or any appended earlier here.
  const listedFeatures = app.commandLine.getSwitchValue(switchName);
  app.commandLine.appendSwitch(
    switchName,
    listedFeatures ? `${listedFeatures},${featureName}` : featureName,
  );
}

if (process.platform === 'win32' || process.platform === 'darwin') {
  appendChromiumFeature('ReleaseVideoSourceProviderIfNotInUse');
}

// macOS: GPU 加速优化，解决 Intel Mac + AMD 独显在 Retina 屏幕下的渲染卡顿
if (process.platform === 'darwin' && process.arch === 'x64') {
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('use-angle', 'gl');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
}

// 绿色版：把 userData / sessionData / logs / crashDumps 改到 exe 旁边的 data/。
// 必须早于下面那行 `new Store()`：electron-store 正是按 app.getPath('userData') 解析配置目录的。
const { applyPortablePaths, applyDevDataPaths } = require('./portable.cjs');
const { appEntryUrl } = require('./appOrigin.cjs');
const { createLocalAppServer } = require('./localAppServer.cjs');
const { APP_DATA_VERSION, checkDataVersion, dataVersionMessage } = require('./dataVersion.cjs');
const portableMode = applyPortablePaths({ app, env: process.env, fs });
if (portableMode && portableMode.ok === false) {
  // 绿色模式的唯一异常：exe 旁边的 data/ 写不进去。这里直接停下来告诉用户，不回退到 %APPDATA%。
  dialog.showErrorBox(
    '无法写入数据目录',
    `这个版本把数据放在程序旁边的 data 文件夹里，但那里写不进去：\n\n${portableMode.dataDir}\n\n` +
      '请把整个程序文件夹移动到一个可写的位置（例如桌面或 D 盘），或去掉该文件夹的只读属性后重新打开。',
  );
  app.exit(1);
  return;
}
if (portableMode) {
  console.log(`[Portable] ${portableMode.source}: ${portableMode.dataDir}`);
}

// 开发版数据隔离：dev 不再与已安装的上游 Folia 共用 %APPDATA%\Folia。
// 打包版走上面的绿色路径；这里只改 `npm run dev:electron`，曲库与设置从 Folia-dev 从零开始。
if (!portableMode) {
  const devData = applyDevDataPaths({ app, fs });
  if (devData) {
    console.log(`[Dev] userData: ${devData.userData}`);
    if (devData.migratedFrom) {
      console.log(`[Dev] moved the old dev data off the system drive: ${devData.migratedFrom}`);
    }
  }
}

// 主进程日志同时落盘：绿色版在 <exe>/data/logs/folia.log，安装版在 %APPDATA%\Folia\logs。
// 追加写、按 8MB 轮转、旧文件改名保留（不删），重启之后旧记录还在。
const { installFileLog, createRotatingAppender } = require('./logFile.cjs');
const { createStartupTrace } = require('./startupTrace.cjs');
const mainLog = installFileLog(path.join(app.getPath('logs'), 'folia.log'), {
  // `error` 单独留一份、留得久：正常日志按周算就够，报错的责任周期长得多。
  errorFilePath: path.join(app.getPath('logs'), 'app-errors.log'),
});
// 打包版的渲染层由本机 HTTP 服务喂；dist 在 resources/app.asar/dist（开发版是仓库 dist/）。
const localAppServer = createLocalAppServer({
  distDir: path.join(__dirname, '..', 'dist'),
  port: require('./appOrigin.cjs').APP_PORT,
  host: require('./appOrigin.cjs').APP_BIND_HOST,
});
console.log(`[Log] appending to ${mainLog.filePath}`);
// D1：启动时间线落到 <data>/logs/startup-trace.log。主进程和渲染层的关键点都在这一条时间线里，
// 相对进程启动的毫秒对前后对比才有用（首屏、卡顿、冷启动优化都看它）。
const startupTrace = createStartupTrace({
  filePath: path.join(app.getPath('logs'), 'startup-trace.log'),
  startAt: typeof performance !== 'undefined' && Number.isFinite(performance.timeOrigin)
    ? performance.timeOrigin
    : Date.now(),
});
startupTrace.mark('main', 'moduleLoaded');

const store = new Store({ projectName: 'Folia' });
// 数据版本闸门（契约 I4 / D4）：新程序迁旧数据，旧程序不许碰新数据。
// 放在所有“会写 config.json”的代码之前，迁移失败就停在这里，不带着半套数据启动。
const dataVersionCheck = checkDataVersion({ store, appVersion: APP_DATA_VERSION });
if (!dataVersionCheck.ok) {
  dialog.showErrorBox('Folia 打不开这份数据', dataVersionMessage(dataVersionCheck));
  app.exit(1);
  return;
}
// Before ready: the GPU process reads its switches when it starts.
const gpuPreferenceApplied = applyGpuPreference({ app, store });
const readActiveGpu = createActiveGpuReader(app);
// HiFi: an mpv child plays local and Navidrome songs bit-perfectly. Main only spawns it, relays the
// main window's commands and pushes state back, with error codes and no text of its own. The
// 127.0.0.1 source bridge starts on the first load, mpv on the first load or device listing.
let hifiIpc = null;
const getHifiUserDataPath = () => app.getPath('userData');
const hifiRuntime = createMpvRuntime({
  getUserDataPath: getHifiUserDataPath,
});
const hifiStagedSources = createStagedSources();
const hifiBridge = createSourceBridge({
  http,
  fetchFn: (url, options) => electronNet.fetch(url, options),
  requestRead: (ownerId, request) => hifiIpc.requestRead(ownerId, request),
  readStaged: (sourceKey, offset, length) => hifiStagedSources.read(sourceKey, offset, length),
  randomBytes: crypto.randomBytes,
});
// 上一次运行留下的 mpv 可能还独占着声卡；先把它的 pid 收掉，再建新会话。
const hifiMpvPids = createMpvPidStore({
  getDir: getHifiUserDataPath,
  logInfo: message => console.log(message),
  logWarn: (message, error) => console.warn(message, error),
});
hifiMpvPids.reap();
const hifiSession = createMpvSession({
  // 实验开关（2026-11-25）：这里是启动时的初始值，真正生效的是设置页下发的
  // HifiEngineConfig.keepExclusiveOnSeek（configure() 里运行期改）。环境变量只给探针/调试用。
  keepExclusiveOnSeek: process.env.FOLIA_HIFI_SEEK_REBUILD === '1',
  onProcessSpawned: pid => hifiMpvPids.record(pid),
  resolveRuntime: () => hifiIpc.resolveRuntime(),
  bridge: hifiBridge,
  randomBytes: crypto.randomBytes,
  onState: state => hifiIpc?.broadcastState(state),
  onClock: update => hifiIpc?.broadcastClock(update),
  onError: event => hifiIpc?.broadcastError(event),
});
// The manual mpv path main itself got from the system file dialog. The renderer can only use or
// clear it through hifi:configure, never name a program for main to run. It lives in a file of its
// own under userData/hifi-runtime/, out of the shared store that save-settings writes.
const hifiApprovedMpvPath = createApprovedMpvPathStore({ getUserDataPath: getHifiUserDataPath });
// Linux: what PipeWire reports (pw-dump) about mpv's stream on its way to the device. Only what
// PipeWire says; whether the DAC really gets that rate is for a person to confirm on the hardware.
// Folia's own processes (main plus every Electron child) mark its own streams, such as the web
// engine's.
const hifiOutputProbe = createPipewireProbe({
  getOwnPids: () => collectOwnPids(process.pid, app.getAppMetrics()),
});
hifiIpc = registerHifiIpc({
  ipcMain,
  isTrustedSender: event => isTrustedMainWindowContents(event.sender),
  session: hifiSession,
  runtime: hifiRuntime,
  outputProbe: hifiOutputProbe,
  dialog,
  getMainWindow: () => mainWindow,
  webContentsFromId: id => electronWebContents.fromId(id),
  stagedSources: hifiStagedSources,
  getApprovedMpvPath: () => hifiApprovedMpvPath.get(),
  setApprovedMpvPath: value => hifiApprovedMpvPath.set(value),
});
// Linux: while HiFi plays, main registers MPRIS on the session bus itself. A silent keep-alive in
// the page would be a Chromium stream on the same PipeWire device, and PipeWire switches the
// device's sample rate only while nothing else plays on it (#835). Windows and macOS keep the
// keep-alive: their shared outputs never switch rates.
const hifiMpris = process.platform === 'linux'
  ? registerMprisIpc({
    ipcMain,
    isTrustedSender: event => isTrustedMainWindowContents(event.sender),
    getMainWindow: () => mainWindow,
    getArtworkDirectory: () => path.join(app.getPath('userData'), 'mpris-artwork'),
  })
  : null;
// Last resort for every way out, app.exit() included: an mpv left behind would keep playing.
process.on('exit', () => hifiSession.killSync());
// AI API keys are sealed with safeStorage instead of sitting in config.json as plaintext, and never
// leave the main process: the renderer only sees AI_API_KEYS_CONFIGURED (#586).
// AI API keys are sealed with safeStorage instead of sitting in config.json as plaintext, and never
// leave the main process: the renderer only sees AI_API_KEYS_CONFIGURED (#586).
const aiCredentials = createAiCredentialStore({ store, safeStorage });

// What each answer cost, written down where every ask passes: DeepSeek reports token counts per
// response but has no usage API, so this ledger is the only accurate record of a day. A user who
// sets a daily limit is stopped here, before anything leaves the machine.
const { createAiUsageLedger, aiDailyLimitState } = require('./aiUsageLedger.cjs');
const AI_DAILY_TOKEN_LIMIT_KEY = 'AI_DAILY_TOKEN_LIMIT';
const aiUsageLedger = createAiUsageLedger({
  filePath: path.join(app.getPath('userData'), 'ai-usage.jsonl'),
});

function readAiDailyTokenLimit() {
  const value = Number(store.get(AI_DAILY_TOKEN_LIMIT_KEY));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

let aiUsageMissingWarned = false;
const aiUsageMeter = {
  onUsage: (record) => {
    const entry = aiUsageLedger.record(record);
    if (!entry && !aiUsageMissingWarned && record && record.ok !== false && record.task !== 'test') {
      // An answer with no counts cannot be recorded, so the day's total (and the limit built on it)
      // would silently drift. Say it once: after that the log stays quiet.
      aiUsageMissingWarned = true;
      console.warn('[ai-usage] the provider reported no token counts for an answer; the daily total is missing it');
    }
    return entry;
  },
  ensureWithinDailyLimit() {
    const limit = readAiDailyTokenLimit();
    const state = aiDailyLimitState({ limit, used: aiUsageLedger.todayTokens() });
    if (state.reached) {
      throw new Error('Daily AI token limit reached (' + state.used + ' of ' + limit + ' tokens today). Raise it in Settings -> AI -> Token usage.');
    }
  },
};

// --- Desktop wallpaper mode (Windows helper / macOS koffi sink) ---
// Settings keys follow the existing electron-store key/value chain.
const WALLPAPER_MODE_SETTING_KEY = 'wallpaper_mode';
// Renderer-recorded: the one-time "entering wallpaper mode" warning has been accepted. The tray
// reads it to skip asking the renderer for a confirmation dialog that would not be shown anyway.
const WALLPAPER_ENTRY_CONFIRMED_SETTING_KEY = 'wallpaper_entry_confirmed';
// Windows-only helper switches; both default to on (missing = enabled).
const WALLPAPER_FORWARD_MOUSE_SETTING_KEY = 'wallpaper_forward_mouse';
const WALLPAPER_ZGUARD_SETTING_KEY = 'wallpaper_zguard';
// macOS-only: auto-hide the Dock while a wallpaper session is active. Hiding only ever applies to a
// bottom-edge Dock (side Docks stay untouched); the on/off switch is the override — turning it off
// disables even a bottom Dock. Exiting wallpaper mode or quitting restores the user's original Dock
// state either way.
const WALLPAPER_MAC_AUTOHIDE_DOCK_SETTING_KEY = 'wallpaper_mac_autohide_dock';
// Set once Folia has asked macOS for the Accessibility grant (issue #698), so a user who declined
// is not asked again on every launch.
const WALLPAPER_MAC_ACCESSIBILITY_ASKED_KEY = 'wallpaper_mac_accessibility_asked';

// The one switch every wallpaper path reads; the store is its source of truth.
function isWallpaperModeEnabled() {
  return store.get(WALLPAPER_MODE_SETTING_KEY) === true;
}

// Wallpaper mode ships only where the window can be sunk into a desktop layer: the Windows helper
// or the macOS level sink. Linux never had a working sink, so every tray and settings surface gates
// on this.
function isWallpaperModeSupportedPlatform() {
  return process.platform === 'win32' || process.platform === 'darwin';
}

// --- Windows wallpaper mode (WorkerW parenting via folia-wallpaper-helper.exe) ---
// No relaunch: the helper parents the existing window into the WorkerW layer at runtime. Mode
// toggles recreate the window in place with a playback handoff.

// Windows wallpaper mode: the main window is parented below the desktop icons. Click-through
// is refused here as well — after SetParent the clicks never reach the window anyway, so an
// ignore-mouse state would only leave the UI answering clicks that cannot happen.
function isWindowsWallpaperMode() {
  return process.platform === 'win32' && isWallpaperModeEnabled();
}

// Desktop architecture the wallpaper helper last attached to, as reported by its `attached`
// event ('raised' = Win11 24H2+ layered shell view, 'classic' = Win10/early Win11). Persisted
// because it is a per-machine property: the window builder needs it before the first attach.
// A transparent Electron window only keeps presenting after SetParent on the raised desktop —
// on classic the WS_EX_LAYERED redirection surface dies with the re-parent and the wallpaper
// presents black (renderer keeps painting; only the window surface is lost, verified on
// Win10 17763), so classic-mode wallpaper windows are always built opaque.
const WALLPAPER_WINDOWS_ATTACH_MODE_KEY = 'wallpaper_windows_attach_mode';
let wallpaperWindowsAttachMode = store.get(WALLPAPER_WINDOWS_ATTACH_MODE_KEY) === 'raised' ? 'raised' : 'classic';

function isWindowsWallpaperTransparentSupported() {
  return wallpaperWindowsAttachMode === 'raised';
}

// The user preference (TRANSPARENT_PLAYER_BACKGROUND) is independent of what the current
// window can render: wallpaper mode on the classic desktop derives an opaque window. After an
// attach reports a different architecture than the window was built for, bring them back in
// sync with one rebuild. This often lands right after the rebuild that entered wallpaper mode,
// while the new page is still restoring: the playback handoff carries the session on regardless.
function reconcileWindowsWallpaperWindowTransparency() {
  const needsRebuild = () => {
    if (process.platform !== 'win32' || !isWindowsWallpaperMode() || !mainWindow || mainWindow.isDestroyed()) {
      return false;
    }
    const desiredTransparent = isTransparentPlayerBackgroundEnabled() && isWindowsWallpaperTransparentSupported();
    return mainWindow.__wallpaperWindowTransparent !== desiredTransparent;
  };
  if (!needsRebuild()) {
    return;
  }
  void rebuildMainWindowWithPlaybackHandoff('wallpaper window transparency', needsRebuild);
}

// The helper ships as resources/folia-wallpaper-helper.exe (built by
// packaging/windows/build-wallpaper-helper.mjs). FOLIA_WALLPAPER_HELPER_PATH overrides it for
// non-packaged (dev) runs. A missing binary just disables wallpaper mode (attach reports 'missing'
// and the renderer learns via wallpaper-mode-changed).
function resolveWallpaperHelperPath() {
  const override = process.env.FOLIA_WALLPAPER_HELPER_PATH;
  if (override) {
    return fs.existsSync(override) ? override : null;
  }
  const candidate = path.join(process.resourcesPath, 'folia-wallpaper-helper.exe');
  return fs.existsSync(candidate) ? candidate : null;
}
function refreshWindowsDesktopWallpaper() {
  if (process.platform !== 'win32') {
    return;
  }
  const helperPath = resolveWallpaperHelperPath();
  if (!helperPath) {
    return;
  }
  try {
    const child = spawn(helperPath, ['refresh'], { stdio: 'ignore', detached: true });
    child.on('error', (err) => {
      console.warn('[WallpaperWin] desktop wallpaper refresh failed:', err.message);
    });
    child.unref();
  } catch (err) {
    console.warn('[WallpaperWin] desktop wallpaper refresh could not be spawned:', err?.message);
  }
}

function getMainWindowNativeHwnd() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return null;
  }
  try {
    const handle = mainWindow.getNativeWindowHandle();
    return handle.length >= 8 ? Number(handle.readBigUInt64LE(0)) : handle.readUInt32LE(0);
  } catch {
    return null;
  }
}

// Target display of the wallpaper session: the monitor the wallpaper window fills. Resolution
// order (display chosen in Settings → live ordinary window → session target → WINDOW_BOUNDS →
// primary) lives in electron/wallpaper/windowsWallpaperTarget.cjs.
const windowsWallpaperTarget = createWindowsWallpaperTargetResolver({
  screen,
  getStoredBounds: () => getStoredWindowState().bounds,
  getMainWindow: () => mainWindow,
  getDisplayChoice: () => getWallpaperDisplayChoice(),
});

// Bounds of the display the wallpaper fills. The primary display is the last resort so a window is
// never created with an unusable geometry.
function getWallpaperTargetBounds() {
  return (windowsWallpaperTarget.resolve() ?? screen.getPrimaryDisplay()).bounds;
}

// --- Windows wallpaper mode mouse injection (sendInputEvent) ---
// The helper reports desktop mouse input (move + left button) as JSONL events in *physical* screen
// pixels (it is per-monitor DPI aware, see the helper's main.rs); the injector converts them into
// Chromium's DIP space with screen.screenToDipPoint, makes them window-relative and injects them at
// the Chromium input-pipeline level. Posting WM_MOUSEMOVE/WM_LBUTTONDOWN to the window directly is
// not an option: Chromium arms TrackMouseEvent on the first processed WM_MOUSEMOVE, but the real
// cursor physically sits on the desktop icon layer above the wallpaper window, so the system
// instantly answers WM_MOUSELEAVE and hover is torn down between every forwarded move (measured
// 300–500 enter/leave pairs per second). See electron/wallpaper/windowsWallpaperMouse.cjs.
const windowsWallpaperMouse = createWindowsWallpaperMouseInjector({
  screen,
  getMainWindow: () => mainWindow,
});

// Injects one helper mouse event into the main window's renderer.
function forwardWallpaperMouseInput(event) {
  windowsWallpaperMouse.forward(event);
}

// Helper process lifecycle + heartbeat watchdog + crash-loop breaker. The recovery callbacks
// rebuild the main window when the helper cannot keep it (window destroyed with its WorkerW,
// renderer crash, repeated failures) — degrade clears wallpaper_mode and comes back as a
// normal window without an app relaunch.
const windowsWallpaper = windowsWallpaperModule.createWindowsWallpaperController({
  store,
  helperPath: () => resolveWallpaperHelperPath(),
  getHwnd: getMainWindowNativeHwnd,
  onDegrade: () => {
    refreshWindowsDesktopWallpaper();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('wallpaper-mode-changed', getPublicSettings());
    }
    void rebuildMainWindowWithPlaybackHandoff('wallpaper mode given up');
  },
  onReattachNeeded: () => {
    rebuildWindowsWallpaperSession();
  },
  onAttachMode: (mode) => {
    if (mode !== 'raised' && mode !== 'classic') {
      return;
    }
    if (mode === wallpaperWindowsAttachMode) {
      return;
    }
    wallpaperWindowsAttachMode = mode;
    store.set(WALLPAPER_WINDOWS_ATTACH_MODE_KEY, mode);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('wallpaper-mode-changed', getPublicSettings());
    }
    reconcileWindowsWallpaperWindowTransparency();
  },
  onMouseInput: forwardWallpaperMouseInput,
});

// Renderer crash / WorkerW teardown broke the wallpaper session: attach the helper to a live
// window, or rebuild one first when the Folia window was destroyed together with the WorkerW.
function rebuildWindowsWallpaperSession() {
  if (process.platform !== 'win32' || !isWindowsWallpaperMode()) {
    return;
  }
  windowsWallpaper.killHelper();
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = null;
  }
  windowsWallpaper.attach();
}

// Runtime change (save-settings IPC): relaunch the whole process so the new mode takes effect.
// The store value is already written by the save-settings handler before this runs.
async function relaunchForWallpaperModeChange(nextEnabled, expectedGeneration = null) {
  // macOS: in-place toggle — the live window is sunk/raised with no relaunch and no window
  // rebuild, so the renderer (and its audio / visualizer state) survives untouched.
  if (process.platform === 'darwin') {
    if (expectedGeneration !== null && expectedGeneration !== wallpaperModeRelaunchGeneration) {
      return;
    }
    if (nextEnabled) {
      // A window whose level was ever touched through Electron's setAlwaysOnTop cannot
      // present simple full screen correctly anymore (measured: content 33pt low, empty
      // menu-bar strip above the wallpaper — sticky for the life of the window). Rebuild
      // it so the entry runs on a fresh window, like the always-correct startup path.
      // 带系统红绿灯的窗口同样重建：壁纸模式要完全无边框的窗口，这时设置已写入，重建出来的就没有红绿灯。
      // 进不去（桥不可用、没有输入监控权限）或还在原生全屏时不重建，见 nativeTrafficLights.cjs。
      const hasLiveWindow = mainWindow && !mainWindow.isDestroyed();
      const wallpaperController = getMacWallpaperController();
      const rebuildForTrafficLights = hasLiveWindow && shouldRebuildBeforeMacWallpaper({
        nativeTrafficLights: mainWindow.__nativeTrafficLights === true,
        canEnterWallpaper: Boolean(wallpaperController && wallpaperController.isAvailable() && wallpaperController.hasPermission()),
        fullscreen: mainWindow.isFullScreen(),
      });
      if (hasLiveWindow && (mainWindow.__macAlwaysOnTopElectronTouched === true || rebuildForTrafficLights)) {
        await rebuildMainWindowForMacWallpaper();
      }
      enterMacWallpaperMode();
    } else {
      exitMacWallpaperMode();
      // 壁纸会话用的是无边框窗口；开着「原生红绿灯」时退出后重建一次，红绿灯才回得来。
      if (mainWindow && !mainWindow.isDestroyed() && shouldRebuildAfterMacWallpaper({
        settingEnabled: readStoredBoolean(USE_NATIVE_MAC_TRAFFIC_LIGHTS_SETTING_KEY, false),
        nativeTrafficLights: mainWindow.__nativeTrafficLights === true,
      })) {
        await rebuildMainWindowForMacWallpaper();
      }
    }
    return;
  }
  // Windows: the window must be RECREATED with the wallpaper option set, not just re-parented.
  // A normal window is built with thickFrame:true; once the helper parents it into the WorkerW,
  // Chromium keeps the client-frame compensation it computed at creation, and the rendered
  // content sits inside a ~10px gap (measured at 150% scaling). Startup with the setting on
  // creates the window borderless (thickFrame:false) and has no gap — so the runtime toggle
  // recreates the window to match, and the playback handoff carries the session across the
  // renderer reload.
  if (process.platform === 'win32') {
    const handoff = await requestWindowPlaybackHandoff();
    if (expectedGeneration !== null && expectedGeneration !== wallpaperModeRelaunchGeneration) {
      return;
    }
    if (!nextEnabled) {
      // Release the helper before its hwnd is destroyed (the recreate path would only kill it).
      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        const safety = setTimeout(done, 500);
        if (typeof safety?.unref === 'function') {
          safety.unref();
        }
        const hadHelper = windowsWallpaper.detach({
          onDetached: () => {
            clearTimeout(safety);
            done();
          },
        });
        if (!hadHelper) {
          clearTimeout(safety);
          done();
        }
      });
    }
    if (!nextEnabled) {
      // The session is over: the next entry re-derives its monitor from wherever the app window
      // then is, rather than from where this wallpaper session ran.
      windowsWallpaperTarget.clear();
    }
    recreateMainWindowWithTransparencyMode(isTransparentPlayerBackgroundEnabled(), handoff);
    return;
  }
}

// Rebuilds the main window before a mac wallpaper entry (or after a session exits) so the
// wallpaper always runs on a window that has never had its level touched through Electron's
// setAlwaysOnTop — such a window cannot present simple full screen correctly anymore
// (measured: content presented 33pt below the window top). The playback handoff carries
// audio/visualizer state across the renderer reload; if wallpaper mode was turned back on
// before the new window is ready, the recreate path re-sinks it.
async function rebuildMainWindowForMacWallpaper() {
  try {
    const handoff = await requestWindowPlaybackHandoff();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    recreateMainWindowWithTransparencyMode(isTransparentPlayerBackgroundEnabled(), handoff);
  } catch (error) {
    console.warn('[WallpaperMac] window rebuild for wallpaper failed:', error && error.message);
  }
}

// Coalesce rapid UI toggles into one relaunch. The generation check also prevents a stale
// handoff request from launching an older mode after the user changes the switch again.
function scheduleWallpaperModeRelaunch(nextEnabled) {
  wallpaperModeRelaunchGeneration += 1;
  const generation = wallpaperModeRelaunchGeneration;
  if (wallpaperModeRelaunchTimer) {
    clearTimeout(wallpaperModeRelaunchTimer);
  }

  wallpaperModeRelaunchTimer = setTimeout(async () => {
    wallpaperModeRelaunchTimer = null;
    // Windows detaches/recreates the window in place (no process relaunch); the playback
    // handoff inside keeps the session alive across the renderer reload.
    if (process.platform === 'win32') {
      if (generation !== wallpaperModeRelaunchGeneration) {
        return;
      }
      await relaunchForWallpaperModeChange(nextEnabled, generation);
      return;
    }
    if (process.platform === 'darwin') {
      // macOS switches in place — no handoff, no relaunch; the window is never destroyed.
      if (generation !== wallpaperModeRelaunchGeneration) {
        return;
      }
      await relaunchForWallpaperModeChange(nextEnabled, generation);
      return;
    }
    await requestWindowPlaybackHandoff();
    if (generation !== wallpaperModeRelaunchGeneration) {
      return;
    }
    relaunchForWallpaperModeChange(nextEnabled);
  }, 300);
}

// --- Wallpaper display choice (Settings → Desktop; the rules are in electron/wallpaper/wallpaperDisplay.cjs) ---

// The display the user chose for wallpaper mode; null is the automatic rule.
function getWallpaperDisplayChoice() {
  return normalizeWallpaperDisplayChoice(store.get(WALLPAPER_DISPLAY_SETTING_KEY));
}

// macOS and X11: the chosen display while it is connected, else the primary display, which is
// where the wallpaper went before there was a choice. Windows has its own order
// (windowsWallpaperTarget.cjs).
function getChosenOrPrimaryWallpaperDisplay() {
  const choice = getWallpaperDisplayChoice();
  if (choice) {
    try {
      const chosen = resolveWallpaperDisplay(screen.getAllDisplays(), choice);
      if (chosen) {
        return chosen;
      }
    } catch {
      // The display list is changing; the primary display is the answer for now.
    }
  }
  return screen.getPrimaryDisplay();
}

// What the settings page draws: the connected displays, the stored choice, and the display the
// wallpaper is on, or would be on if it were entered now.
function getWallpaperDisplaysState() {
  const choice = getWallpaperDisplayChoice();
  try {
    const active = process.platform === 'win32'
      ? (windowsWallpaperTarget.peek() ?? screen.getPrimaryDisplay())
      : getChosenOrPrimaryWallpaperDisplay();
    return describeWallpaperDisplays({
      displays: screen.getAllDisplays(),
      primaryId: screen.getPrimaryDisplay().id,
      choice,
      active,
    });
  } catch {
    // Screen lookups can throw while the display topology is changing; the change event that
    // follows sends the list again.
    return describeWallpaperDisplays({ displays: [], primaryId: null, choice, active: null });
  }
}

function notifyWallpaperDisplaysChanged() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wallpaper-displays-changed', getWallpaperDisplaysState());
  }
  // The tray lists the same choice, so it follows every change the settings page is told of.
  refreshTrayMenu();
}

// The tray's copy of the settings row: the same choice, offered under the same rule (more than
// one display, on Windows, macOS or Linux X11; Wayland places the layer itself), and the displays
// named and numbered as the settings map does (left to right, then top to bottom). null when there
// is nothing to choose.
function buildWallpaperDisplayTrayItem(locale) {
  const offered = process.platform === 'win32' || process.platform === 'darwin'
    || (process.platform === 'linux' && !process.env.WAYLAND_DISPLAY);
  if (!offered) {
    return null;
  }
  const state = getWallpaperDisplaysState();
  if (state.displays.length < 2) {
    return null;
  }
  const ordered = [...state.displays].sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  return {
    label: locale.trayWallpaperDisplay,
    submenu: [
      {
        label: locale.trayWallpaperDisplayAuto,
        type: 'radio',
        checked: state.choice === null,
        click: () => setWallpaperDisplayChoice(null),
      },
      ...ordered.map((display, index) => ({
        label: [
          index + 1,
          `${Math.round(display.bounds.width * display.scaleFactor)} × ${Math.round(display.bounds.height * display.scaleFactor)}`,
          display.primary ? locale.trayWallpaperDisplayPrimary : '',
          display.label,
        ].filter(Boolean).join(', '),
        type: 'radio',
        // A chosen display that is not connected leaves every entry unchecked, as on the settings map.
        checked: state.choice !== null && state.chosenId === display.id,
        click: () => setWallpaperDisplayChoice(display.id),
      })),
    ],
  };
}

// Moves a running wallpaper after the choice or the display list changed, each platform through
// the path it already has for putting its wallpaper window on a display: macOS re-runs the frame
// step; Windows rebuilds the window on the new display and re-attaches the helper (the helper
// fills the display the window is on when it attaches, so the window has to be built there
// first); X11 relaunches. Resolves true when it did that, false when the wallpaper is not up or
// is where it belongs.
//
// Where it belongs depends on what changed. A newly chosen display (`choiceChanged`) gets the
// wallpaper at once. Back to "automatic", macOS and X11 return to the primary display; on Windows
// "automatic" follows the app window, so a wallpaper that is up stays where it is. A display change moves the
// wallpaper only for a chosen display that was unplugged or came back (shouldMoveWallpaper);
// without a choice it leaves the wallpaper where it is, as before.
let wallpaperDisplayApplyGeneration = 0;
async function applyWallpaperDisplayChoice({ choiceChanged = false } = {}) {
  if (process.platform === 'darwin') {
    // A deferred entry owns the frame until the full-screen exit lands, and reads the choice then.
    if (!isMacWallpaperActive || macWallpaperPendingEnter || !mainWindow || mainWindow.isDestroyed()) {
      return false;
    }
    applyMacWallpaperFrame(); // no-op when the window already fills the display it belongs on
    applyMacAmbientLevel();
    return true;
  }
  const onWindows = isWindowsWallpaperMode();
  if (!onWindows) {
    return false;
  }
  const hasToMove = () => {
    try {
      const current = windowsWallpaperTarget.current();
      if (choiceChanged) {
        // Back to automatic: that rule follows the app window, and with the wallpaper up there is
        // no app window to follow. The wallpaper stays where it is; the next entry follows the
        // window again.
        if (!getWallpaperDisplayChoice()) {
          return false;
        }
        const target = windowsWallpaperTarget.peek();
        return Boolean(current && target) && !isSameDisplay(target, current);
      }
      return shouldMoveWallpaper(screen.getAllDisplays(), getWallpaperDisplayChoice(), current);
    } catch {
      return false;
    }
  };
  if (!hasToMove()) {
    return false;
  }
  wallpaperDisplayApplyGeneration += 1;
  const generation = wallpaperDisplayApplyGeneration;
  const handoff = await requestWindowPlaybackHandoff();
  // The page took a moment to answer: a newer change, a mode toggle or another rebuild may have
  // settled this one meanwhile.
  if (generation !== wallpaperDisplayApplyGeneration || !hasToMove()) {
    return false;
  }
  if (!isWindowsWallpaperMode()) {
    return false;
  }
  console.log('[WallpaperWin] the wallpaper belongs on another display now, rebuilding its window there');
  recreateMainWindowWithTransparencyMode(isTransparentPlayerBackgroundEnabled(), handoff);
  return true;
}

// Stores the display the settings page picked (null: automatic) and applies it to a running
// wallpaper. The page names the display by id only: geometry and label are taken from the
// connected display itself, and an id that is not connected changes nothing.
function setWallpaperDisplayChoice(displayId) {
  let nextChoice = null;
  if (displayId !== null) {
    try {
      nextChoice = normalizeWallpaperDisplayChoice(screen.getAllDisplays().find((display) => display.id === displayId));
    } catch {
      nextChoice = null;
    }
    if (!nextChoice) {
      console.warn('[Wallpaper] display choice refused: no connected display has id', displayId);
      return getWallpaperDisplaysState();
    }
  }
  store.set(WALLPAPER_DISPLAY_SETTING_KEY, nextChoice);
  console.log('[Wallpaper] display choice:', nextChoice
    ? `display ${nextChoice.id}, ${nextChoice.bounds.width}x${nextChoice.bounds.height} at ${nextChoice.bounds.x},${nextChoice.bounds.y}`
    : 'automatic');
  applyWallpaperDisplayChoice({ choiceChanged: true }).catch((error) => {
    console.warn('[Wallpaper] applying the display choice failed:', error && error.message);
  });
  notifyWallpaperDisplaysChanged();
  return getWallpaperDisplaysState();
}

// --- macOS wallpaper mode (in-place desktop-level sink; no helper / no relaunch) ---
// Unlike Windows (helper re-parent), macOS sinks the LIVE main window below the Finder icons with a koffi NSWindow setLevel: call, then uses a
// listen-only CGEventTap to forward clicks that macOS routes to the bare desktop into the
// renderer. All of the FFI + Dock logic lives in macWallpaperController.cjs; this file only wires
// it to the Electron window and to the same wallpaper_mode setting the other platforms use.
let macWallpaperControllerInstance = null;
let isMacWallpaperActive = false;
let isMacWallpaperInteractionEnabled = false;
let macWallpaperTapFailures = 0;
let macWallpaperTapRetryTimer = null;
let macWallpaperSavedState = null; // { bounds, resizable, movable, maximizable, nativeBlurEnabled }
let macWallpaperMouseDownAt = { at: 0, x: 0, y: 0 };
let macWallpaperPendingDrag = null;
let macWallpaperDragTimer = null;
// Deferred-entry state: entering wallpaper mode while the window is in native (Space-based)
// full screen must wait for the exit animation to land before sinking the window (see
// deferMacWallpaperEnterUntilFullScreenExit). These timers/flags are single-flight and bounded
// so they can never reschedule themselves off resize events (that looped once before).
let macWallpaperPendingEnter = false; // posture deferred until a full-screen exit has landed
let macWallpaperEnterPollElapsed = 0;
let macWallpaperEnterPollTimer = null;
let macWallpaperSettleTimer = null;
let macWallpaperSettleAttempts = 0;
// Click catchers over the wallpaper's controls, so a click on them never reaches Finder's desktop
// and Stage Manager does not react to it (issue #698; macWallpaperHitPanels.cjs). The renderer
// reports the controls' rects (viewport CSS px).
let macWallpaperHitPanelsInstance = null;
let macWallpaperHitRects = [];
// Stage Manager (issue #698). With the desktop items hidden while it is on: one catcher over the
// whole wallpaper (macWallpaperHitPanels.cjs), no grant needed. With the icons shown: the click
// guard library (macDesktopClickGuard.cjs) once Folia holds the Accessibility grant, else the
// catchers over the controls only and a one-time hint. Stage Manager's settings and the grant are
// re-read on a slow timer while the wallpaper takes input, so changes apply without a restart.
let macWallpaperStageState = { enabled: false, hidesDesktopItems: false, trusted: false };
let macWallpaperStageManagerTimer = null;
let macWallpaperClickGuardInstance = null;
let macWallpaperAccessibilityHinted = false;
const MAC_WALLPAPER_STAGE_MANAGER_POLL_MS = 3000;
const MAC_WALLPAPER_TAP_RETRY_DELAY_MS = 2000;
const MAC_WALLPAPER_TAP_FAILURE_THRESHOLD = 3;
const MAC_WALLPAPER_DRAG_FLUSH_MS = 16;
const MAC_WALLPAPER_FULLSCREEN_EXIT_POLL_MS = 250;
const MAC_WALLPAPER_FULLSCREEN_EXIT_MAX_WAIT_MS = 6000;
const MAC_WALLPAPER_FRAME_SETTLE_DELAY_MS = 1000;
const MAC_WALLPAPER_FRAME_SETTLE_MAX_ATTEMPTS = 4;

function isMacWallpaperMode() {
  return process.platform === 'darwin' && isWallpaperModeEnabled();
}

// The controller needs app.getPath('userData') (Dock crash marker), which is only available
// after app ready; it is created lazily on first use.
function getMacWallpaperController() {
  if (process.platform !== 'darwin') {
    return null;
  }
  if (!macWallpaperControllerInstance) {
    try {
      macWallpaperControllerInstance = macWallpaperModule.createMacWallpaperController({
        store,
        userDataPath: () => app.getPath('userData'),
      });
    } catch (error) {
      console.warn('[WallpaperMac] controller init failed:', error && error.message);
      macWallpaperControllerInstance = null;
    }
  }
  return macWallpaperControllerInstance;
}

function isMacSimpleFullScreen(win) {
  if (!win || win.isDestroyed() || typeof win.isSimpleFullScreen !== 'function') {
    return false;
  }
  try {
    return win.isSimpleFullScreen();
  } catch {
    return false;
  }
}

// Ambient wallpaper posture: present on every Space, sunk below the Finder icons, click-through.
// The all-spaces + FullScreenAuxiliary collection bits come from Electron's own API here; a raw
// koffi setCollectionBehavior(81) would clobber the FullScreenAuxiliary bit (controller note).
function applyMacAmbientLevel() {
  const controller = getMacWallpaperController();
  if (!controller || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  try {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // ignore
  }
  controller.setLevel(mainWindow, controller.desktopLevel());
  try {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } catch {
    // ignore
  }
  return true;
}

// True full-bleed: a plain setBounds(display.bounds) is clamped to the workArea on macOS, so a
// menu-bar strip and dock gap would leak the real wallpaper. Simple full screen covers the whole
// display. The caller re-asserts the ambient level afterwards (the presentation change rewrites
// it). NOTE: simple full screen must be entered FIRST — setBounds(display.bounds) beforehand is
// clamped by macOS to (0, menuBarHeight, displayW, displayH) (full height, bottom off-screen),
// and the origin-shift animation into simple full screen can leave the web-contents view offset
// by the menu-bar height inside the window (measured: the page paints full height, the screen
// shows an empty menu-bar strip of the desktop behind it).
function applyMacWallpaperFrame() {
  const controller = getMacWallpaperController();
  if (!controller || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  try {
    // The display chosen in Settings while it is connected, else the primary display.
    const target = getChosenOrPrimaryWallpaperDisplay().bounds;
    const current = mainWindow.getBounds();
    const frameChanged = current.x !== target.x
      || current.y !== target.y
      || current.width !== target.width
      || current.height !== target.height;
    if (!isMacSimpleFullScreen(mainWindow)) {
      // Enters simple full screen in ONE animation straight from the current frame: Electron
      // frames the window to the full display itself, so no workArea-clamped intermediate
      // frame exists for the content view to get stuck on.
      mainWindow.setSimpleFullScreen(true);
    }
    if (frameChanged && isMacSimpleFullScreen(mainWindow)) {
      // The window is in simple full screen at another frame than the target display's (a
      // display chosen in Settings, or a changed display): re-framing it is safe (setBounds is
      // not blocked in simple full screen).
      mainWindow.setBounds(target, false);
    }
    return true;
  } catch (error) {
    console.warn('[WallpaperMac] apply wallpaper frame failed:', error && error.message);
    return false;
  }
}

// Drops every deferred-entry / settle timer the entry may have left behind. Called from the
// exit path (toggle off, rollback, window closed) so a cancelled entry can never sink the
// window after the fact.
function clearMacWallpaperDeferredState() {
  macWallpaperPendingEnter = false;
  macWallpaperEnterPollElapsed = 0;
  if (macWallpaperEnterPollTimer) {
    clearTimeout(macWallpaperEnterPollTimer);
    macWallpaperEnterPollTimer = null;
  }
  if (macWallpaperSettleTimer) {
    clearTimeout(macWallpaperSettleTimer);
    macWallpaperSettleTimer = null;
  }
  macWallpaperSettleAttempts = 0;
}

// One bounded, timer-driven re-assert of the full-bleed frame after the wallpaper posture
// lands: the simple-full-screen entry animates, and any residual clamping shows up a beat
// later. Single-flight and capped so it can never loop (a resize-event-driven re-assert was
// an infinite loop once — never schedule this off events).
function scheduleMacWallpaperFrameSettleVerify() {
  if (macWallpaperSettleTimer) {
    clearTimeout(macWallpaperSettleTimer);
    macWallpaperSettleTimer = null;
  }
  if (macWallpaperSettleAttempts >= MAC_WALLPAPER_FRAME_SETTLE_MAX_ATTEMPTS) {
    return;
  }
  macWallpaperSettleTimer = setTimeout(() => {
    macWallpaperSettleTimer = null;
    if (!isMacWallpaperActive || macWallpaperPendingEnter || !mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    if (mainWindow.isFullScreen()) {
      return; // a full-screen transition owns the frame; nothing to settle
    }
    macWallpaperSettleAttempts += 1;
    try {
      const target = getChosenOrPrimaryWallpaperDisplay().bounds;
      const current = mainWindow.getBounds();
      const frameMatches = current.x === target.x
        && current.y === target.y
        && current.width === target.width
        && current.height === target.height;
      if (!frameMatches) {
        applyMacWallpaperFrame(); // no-op when the frame already matches
        applyMacAmbientLevel(); // the presentation change rewrites the level
        scheduleMacWallpaperFrameSettleVerify();
      }
    } catch {
      // ignore
    }
    // The window may have moved to another display at the same size: the renderer reports no new
    // rects then, so the catchers follow the frame here.
    syncMacWallpaperHitPanels();
  }, MAC_WALLPAPER_FRAME_SETTLE_DELAY_MS);
}

// The wallpaper posture part of the entry: window locks, vibrancy drop, ambient level +
// full-bleed frame, Dock auto-hide, interaction tap, stored flag + renderer notify. Runs
// inline for an already-normal window, or exactly once after a full-screen exit has landed
// (see enterMacWallpaperMode / deferMacWallpaperEnterUntilFullScreenExit) — never while the
// exit animation is still in flight.
function applyMacWallpaperPosture(controller) {
  if (!controller || !isMacWallpaperActive || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  try {
    if (mainWindow.isFullScreen() || isMacSimpleFullScreen(mainWindow)) {
      return false; // the full-screen exit has not landed yet; the caller retries later
    }
    if (!macWallpaperSavedState) {
      // Deferred entry: capture the true normal state only now, once the full-screen exit
      // restored the window's own frame (capturing earlier, while native-fullscreen, records
      // the full-screen Space frame that exitMacWallpaperMode would then restore).
      macWallpaperSavedState = {
        bounds: mainWindow.getBounds(),
        resizable: mainWindow.isResizable(),
        movable: mainWindow.isMovable(),
        maximizable: mainWindow.isMaximizable(),
        nativeBlurEnabled: store.get('enable_player_page_native_blur') === true,
      };
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    mainWindow.setResizable(false);
    mainWindow.setMovable(false);
    // Wallpaper geometry is dictated by the display; stop persisting window bounds while it
    // spans the screen (same guard the Windows/X11 geometry windows use).
    mainWindow.__wallpaperGeometry = true;
    // vibrancy at the desktop layer renders behind the icons (the "wallpaper stuck" AppKit trap);
    // drop it for the session and restore it on exit if the user had native blur on.
    if (macWallpaperSavedState.nativeBlurEnabled) {
      try {
        mainWindow.setVibrancy(null);
      } catch {
        // ignore
      }
    }
    // Enter the full-bleed simple-full-screen frame BEFORE sinking the window: the
    // all-spaces + FullScreenAuxiliary collection behavior applied by applyMacAmbientLevel
    // makes macOS treat the window as a full-screen auxiliary surface whose content the
    // system insets below the menu bar (measured: an empty menu-bar strip on top of the
    // wallpaper) when it is set while the window is already in simple full screen.
    applyMacWallpaperFrame();
    applyMacAmbientLevel();
    // Hide the Dock while the wallpaper is up when the decision says so (default: only a bottom
    // Dock, overridable by an explicit user on/off). The window already spans the full display and
    // a visible Dock draws above it either way.
    if (shouldMacWallpaperAutohideDock(controller)) {
      void controller.setDockAutohide(true);
    }
    isMacWallpaperInteractionEnabled = store.get(WALLPAPER_FORWARD_MOUSE_SETTING_KEY) !== false;
    startMacWallpaperInteraction();
    store.set(WALLPAPER_MODE_SETTING_KEY, true);
    notifyMacWallpaperModeChanged();
    scheduleMacWallpaperFrameSettleVerify();
    return true;
  } catch (error) {
    console.warn('[WallpaperMac] enter wallpaper mode failed:', error && error.message);
    try {
      exitMacWallpaperMode();
    } catch {
      // ignore
    }
    return false;
  }
}

// Entering wallpaper mode while the window is in native (Space-based) full screen used to
// sink the window while the exit animation was still in flight; Electron's simple-full-screen
// frame then gets overridden by the tail of the native exit, leaving the window stuck at the
// visible frame (a menu-bar strip of the real desktop shows through the translucent menu bar)
// with the simple-full-screen flag already set and no later event to re-assert it — measured
// on-device. The posture is therefore deferred until the exit has fully landed.
// 'leave-full-screen' is the primary signal; a bounded poller is the fallback when the event
// never arrives (e.g. an exit the system cancelled mid-flight).
function deferMacWallpaperEnterUntilFullScreenExit() {
  if (!isMacWallpaperActive || !mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  macWallpaperPendingEnter = true;
  macWallpaperEnterPollElapsed = 0;
  let leftFullScreenSeen = false;
  let masksClearSince = 0; // timestamp once both full-screen kinds report off
  const applyPosture = () => {
    if (!macWallpaperPendingEnter || !isMacWallpaperActive || !mainWindow || mainWindow.isDestroyed()) {
      return false;
    }
    if (mainWindow.isFullScreen() || isMacSimpleFullScreen(mainWindow)) {
      return false;
    }
    macWallpaperPendingEnter = false;
    if (macWallpaperEnterPollTimer) {
      clearTimeout(macWallpaperEnterPollTimer);
      macWallpaperEnterPollTimer = null;
    }
    macWallpaperEnterPollElapsed = 0;
    const controller = getMacWallpaperController();
    return applyMacWallpaperPosture(controller);
  };
  const onLeftFullScreen = () => {
    if (!macWallpaperPendingEnter || !mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    leftFullScreenSeen = true;
    applyPosture();
  };
  mainWindow.once('leave-full-screen', onLeftFullScreen);
  if (mainWindow.isFullScreen()) {
    mainWindow.setFullScreen(false);
  }
  if (isMacSimpleFullScreen(mainWindow)) {
    mainWindow.setSimpleFullScreen(false);
  }
  const poll = () => {
    macWallpaperEnterPollTimer = null;
    if (!macWallpaperPendingEnter || !isMacWallpaperActive || !mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    const nativeOn = mainWindow.isFullScreen();
    const simpleOn = isMacSimpleFullScreen(mainWindow);
    if (nativeOn || simpleOn) {
      masksClearSince = 0;
    } else if (masksClearSince === 0) {
      masksClearSince = Date.now();
    }
    // Apply once the exit has fully landed: the leave event, or masks clear AND stable for a
    // beat (the native exit animation can outlive the mask flip by a few hundred ms — applying
    // during it is exactly the stuck-frame state this deferral exists to avoid).
    if (!nativeOn && !simpleOn) {
      if (leftFullScreenSeen || Date.now() - masksClearSince >= 1000) {
        applyPosture();
      }
    }
    if (!macWallpaperPendingEnter) {
      return; // the posture ran (or rolled back); stop polling
    }
    macWallpaperEnterPollElapsed += MAC_WALLPAPER_FULLSCREEN_EXIT_POLL_MS;
    if (macWallpaperEnterPollElapsed >= MAC_WALLPAPER_FULLSCREEN_EXIT_MAX_WAIT_MS) {
      // The exit never settled: do not sink the window mid-transition (the exact failure this
      // deferral exists to avoid) — roll the mode back instead of leaving it half-entered.
      console.warn('[WallpaperMac] full-screen exit did not settle, wallpaper mode rolled back');
      macWallpaperPendingEnter = false;
      try {
        exitMacWallpaperMode();
      } catch {
        // ignore
      }
      return;
    }
    macWallpaperEnterPollTimer = setTimeout(poll, MAC_WALLPAPER_FULLSCREEN_EXIT_POLL_MS);
  };
  macWallpaperEnterPollTimer = setTimeout(poll, MAC_WALLPAPER_FULLSCREEN_EXIT_POLL_MS);
}

function notifyMacWallpaperModeChanged() {
  refreshTrayMenu();
  // macOS switches wallpaper mode in place, not always through save-settings: every change ends here.
  backgroundThrottling.refresh();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wallpaper-mode-changed', getPublicSettings());
  }
}

// Input Monitoring is required to forward desktop clicks/hover into the wallpaper window. When it
// is missing the renderer shows a toast pointing at System Settings (mirrors the Windows
// wallpaper-transparent-refused prompt pattern).
function notifyMacWallpaperInputMonitoringNeeded() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wallpaper-input-monitor-requested', null);
  }
}

// Dock auto-hide during a wallpaper session is position-aware: the Dock is hidden only while it
// sits at the bottom edge (where it overlaps the wallpaper's lower content); side Docks are never
// touched. The stored on/off switch is the override — off disables even a bottom Dock. Whatever
// the decision, exit/quit restore the user's original Dock state.
function shouldMacWallpaperAutohideDock(controller) {
  if (!controller) {
    return false;
  }
  if (store.get(WALLPAPER_MAC_AUTOHIDE_DOCK_SETTING_KEY) === false) {
    return false;
  }
  try {
    return controller.isDockAtBottom();
  } catch {
    return false;
  }
}

function enterMacWallpaperMode() {
  if (process.platform !== 'darwin' || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  if (isMacWallpaperActive) {
    return true;
  }
  // Every failure path below rolls the setting back: the renderer keys its chrome off of the
  // stored wallpaper_mode, so leaving a stale true would strip the titlebar controls from a
  // window that is not actually acting as a wallpaper.
  const revertStoredWallpaperMode = () => {
    store.set(WALLPAPER_MODE_SETTING_KEY, false);
    notifyMacWallpaperModeChanged();
  };
  const controller = getMacWallpaperController();
  if (!controller || !controller.isAvailable()) {
    console.warn('[WallpaperMac] FFI bridge unavailable, wallpaper mode stays off');
    revertStoredWallpaperMode();
    return false;
  }
  // Interactivity is the point of the mac wallpaper (the sunk window can only be reached through
  // the tap); refuse entry instead of leaving a dead, unclickable wallpaper behind the icons.
  if (!controller.hasPermission()) {
    try {
      controller.requestPermission(); // surfaces the macOS Input Monitoring prompt
    } catch {
      // ignore
    }
    notifyMacWallpaperInputMonitoringNeeded();
    revertStoredWallpaperMode();
    return false;
  }
  try {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    if (!mainWindow.isVisible()) {
      // The toggle can come from the tray while the window is hidden-to-tray; the wallpaper must
      // still appear. showInactive keeps focus on whatever the user is doing (the sunk window
      // never takes key focus anyway).
      try {
        mainWindow.showInactive();
      } catch {
        mainWindow.show();
      }
    }
    // Mark active BEFORE the mutating calls so a mid-setup throw is rolled back by
    // exitMacWallpaperMode (which clears the flag and restores whatever it can).
    isMacWallpaperActive = true;
    setMainWindowClickThroughEnabled(false);
    // Wallpaper mode owns the z-order (FFI level sink below the icons), so an always-on-top
    // preference cannot survive the session. Flip the STORED flag only — calling Electron's
    // setAlwaysOnTop here (or from the tray before the entry) poisons the simple-full-screen
    // presentation of this window (measured: content presented 33pt low, empty menu-bar
    // strip above the wallpaper).
    if (mainWindowAlwaysOnTop) {
      mainWindowAlwaysOnTop = false;
      store.set(MAIN_WINDOW_ALWAYS_ON_TOP_SETTING_KEY, false);
    }
    if (mainWindow.isFullScreen() || isMacSimpleFullScreen(mainWindow)) {
      // Leaving native (Space-based) full screen is async, and any geometry we set while the
      // exit animation is in flight gets overwritten by it — leaving the window stuck at the
      // visible frame (measured: menu-bar strip of real desktop above the wallpaper, no later
      // event to re-assert). Defer the whole posture until the exit has fully landed.
      deferMacWallpaperEnterUntilFullScreenExit();
      return true;
    }
    macWallpaperSavedState = {
      bounds: mainWindow.getBounds(),
      resizable: mainWindow.isResizable(),
      movable: mainWindow.isMovable(),
      maximizable: mainWindow.isMaximizable(),
      nativeBlurEnabled: store.get('enable_player_page_native_blur') === true,
    };
    return applyMacWallpaperPosture(controller);
  } catch (error) {
    console.warn('[WallpaperMac] enter wallpaper mode failed:', error && error.message);
    try {
      exitMacWallpaperMode();
    } catch {
      // ignore
    }
    return false;
  }
}

// Electron's simple-full-screen entry sets APP-LEVEL AutoHideDock|AutoHideMenuBar options
// (they apply whenever this app is frontmost) and its exit restores the value captured at
// entry. When a window is destroyed while still in simple full screen (window close /
// transparent-toggle rebuild), no exit runs and the bits survive; the next session then
// captures them as "the value to restore", stranding macOS in auto-hide every time this app
// is focused. After every wallpaper teardown, clear exactly those two bits. Only ever called
// once the window is restored/gone — never during a full-screen transition, and never with
// the FullScreen bit (clearing that mid-transition made an earlier fix loop).
function clearMacWallpaperAutoHideLeftovers() {
  const controller = getMacWallpaperController();
  if (!controller || typeof controller.clearAutoHidePresentationOptions !== 'function') {
    return false;
  }
  try {
    return controller.clearAutoHidePresentationOptions();
  } catch {
    return false;
  }
}

function exitMacWallpaperMode() {
  if (process.platform !== 'darwin') {
    return false;
  }
  const controller = getMacWallpaperController();
  // These are system/process state: they must be restored even when the window is already gone.
  if (macWallpaperTapRetryTimer) {
    clearTimeout(macWallpaperTapRetryTimer);
    macWallpaperTapRetryTimer = null;
  }
  if (macWallpaperDragTimer) {
    clearTimeout(macWallpaperDragTimer);
    macWallpaperDragTimer = null;
  }
  macWallpaperPendingDrag = null;
  isMacWallpaperInteractionEnabled = false;
  macWallpaperTapFailures = 0;
  // A deferred entry (full-screen exit still in flight) must not sink the window after a
  // toggle-off / rollback / window close; stop its timers and pending latch.
  clearMacWallpaperDeferredState();
  if (controller) {
    try {
      controller.stop();
    } catch {
      // ignore
    }
    try {
      void controller.restoreDock();
    } catch {
      // ignore
    }
  }
  const wasActive = isMacWallpaperActive;
  isMacWallpaperActive = false;
  macWallpaperHitRects = [];
  syncMacWallpaperHitPanels(); // takes the click catchers down
  if (!mainWindow || mainWindow.isDestroyed()) {
    macWallpaperSavedState = null;
    if (wasActive) {
      store.set(WALLPAPER_MODE_SETTING_KEY, false);
      notifyMacWallpaperModeChanged();
    }
    // A destroyed window never ran Electron's simple-full-screen exit, so the app-level
    // AutoHide bits it set on entry survive unless cleared here.
    clearMacWallpaperAutoHideLeftovers();
    return wasActive;
  }
  if (!wasActive) {
    clearMacWallpaperAutoHideLeftovers();
    return false;
  }
  try {
    if (controller) {
      controller.setLevel(mainWindow, controller.normalLevel());
    }
    try {
      mainWindow.setVisibleOnAllWorkspaces(false);
    } catch {
      // ignore
    }
    try {
      mainWindow.setIgnoreMouseEvents(false);
    } catch {
      // ignore
    }
    // Resolve the frame to restore BEFORE leaving simple full screen: Electron's simple-full-
    // screen exit animates the window back to the frame that was current when it ENTERED —
    // which is the clamped pre-wallpaper display frame (setBounds is clamped to the workArea
    // on macOS), not the user's window. Restoring the bounds after the exit call races and
    // loses to that animation, leaving the window at the clamped full-display frame (measured
    // on-device: (0, menuBarHeight, displayW, displayH) — bottom off-screen). Pointing the
    // exit at the real restore frame first (setBounds updates Electron's recorded original
    // frame) makes the exit animation land exactly there.
    let macWallpaperRestoreBounds = null;
    if (macWallpaperSavedState && macWallpaperSavedState.bounds) {
      // Entering wallpaper from native full screen records the full-display frame; macOS
      // restores the real pre-fullscreen frame only for the window itself, so fall back to the
      // persisted normal bounds when the saved frame looks like a full-display rect.
      macWallpaperRestoreBounds = macWallpaperSavedState.bounds;
      try {
        const displayBounds = screen.getPrimaryDisplay().bounds;
        const looksLikeFullDisplay = macWallpaperRestoreBounds.x === displayBounds.x
          && macWallpaperRestoreBounds.y === displayBounds.y
          && macWallpaperRestoreBounds.width === displayBounds.width
          && macWallpaperRestoreBounds.height === displayBounds.height;
        if (looksLikeFullDisplay) {
          const storedNormal = getStoredWindowState();
          if (storedNormal.bounds && !storedNormal.isMaximized) {
            macWallpaperRestoreBounds = storedNormal.bounds;
          }
        }
      } catch {
        // ignore
      }
    }
    if (isMacSimpleFullScreen(mainWindow)) {
      if (macWallpaperRestoreBounds) {
        try {
          // Updates Electron's recorded original frame so its exit animation lands here.
          mainWindow.setBounds(macWallpaperRestoreBounds, false);
        } catch {
          // ignore
        }
      }
      try {
        mainWindow.setSimpleFullScreen(false);
      } catch {
        // ignore
      }
    }
    if (macWallpaperSavedState) {
      mainWindow.setResizable(macWallpaperSavedState.resizable);
      mainWindow.setMovable(macWallpaperSavedState.movable);
      // setResizable(false) + simple full screen flip maximizable as an AppKit side effect and
      // neither setter restores it; put it back explicitly (after setResizable, which rewrites
      // the zoom-button style mask).
      try {
        mainWindow.setMaximizable(macWallpaperSavedState.maximizable !== false);
      } catch {
        // ignore
      }
      if (!isTransparentPlayerBackgroundEnabled() && store.get('enable_player_page_native_blur') === true) {
        try {
          mainWindow.setVibrancy('fullscreen-ui');
        } catch {
          // ignore
        }
      }
    } else {
      mainWindow.setResizable(true);
      mainWindow.setMovable(true);
      try {
        mainWindow.setMaximizable(true);
      } catch {
        // ignore
      }
    }
    if (macWallpaperRestoreBounds) {
      mainWindow.setBounds(macWallpaperRestoreBounds, false);
    }
    // Restore the geometry guard only after the saved bounds are back, so the restore-induced
    // move/resize events cannot persist an intermediate geometry.
    mainWindow.__wallpaperGeometry = false;
    mainWindow.show();
    mainWindow.focus();
  } catch (error) {
    console.warn('[WallpaperMac] exit wallpaper mode restore issue:', error && error.message);
  } finally {
    macWallpaperSavedState = null;
    store.set(WALLPAPER_MODE_SETTING_KEY, false);
    notifyMacWallpaperModeChanged();
    // Runs after Electron's simple-full-screen exit restored its (possibly stale) capture;
    // this is the last word on the app-level AutoHide bits.
    clearMacWallpaperAutoHideLeftovers();
  }
  return true;
}

// The transparent-background toggle rebuilds the main window (the `transparent` flag is fixed at
// window creation), destroying the window the wallpaper session was sunk into. The session's
// per-window state — level, geometry, click-through, saved state — dies with it, so re-assert the
// full wallpaper posture on the replacement. Without this the window comes back as an ordinary
// window while the stored wallpaper_mode stays on: the renderer keeps its wallpaper chrome but the
// mode is visually gone (the in-place macOS path otherwise never rebuilds the window).
function rebindMacWallpaperSessionToCurrentWindow() {
  const controller = getMacWallpaperController();
  if (process.platform !== 'darwin' || !isMacWallpaperActive || !controller || !controller.isAvailable()) {
    return false;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  if (macWallpaperTapRetryTimer) {
    clearTimeout(macWallpaperTapRetryTimer);
    macWallpaperTapRetryTimer = null;
  }
  if (macWallpaperDragTimer) {
    clearTimeout(macWallpaperDragTimer);
    macWallpaperDragTimer = null;
  }
  macWallpaperPendingDrag = null;
  // The replacement window starts clean; drop any deferred-entry/settle timers the destroyed
  // window's session may still carry.
  clearMacWallpaperDeferredState();
  try {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    if (!mainWindow.isVisible()) {
      try {
        mainWindow.showInactive();
      } catch {
        mainWindow.show();
      }
    }
    // Capture the replacement's normal state before mutating it — the recorded state from the
    // destroyed wallpaper window describes a frame that no longer exists.
    macWallpaperSavedState = {
      bounds: mainWindow.getBounds(),
      resizable: mainWindow.isResizable(),
      movable: mainWindow.isMovable(),
      maximizable: mainWindow.isMaximizable(),
      nativeBlurEnabled: store.get('enable_player_page_native_blur') === true,
    };
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    if (isMacSimpleFullScreen(mainWindow)) {
      mainWindow.setSimpleFullScreen(false);
    }
    mainWindow.setResizable(false);
    mainWindow.setMovable(false);
    // The wallpaper frame is dictated by the display; never persist the replacement's geometry
    // while it spans the screen (same guard enterMacWallpaperMode sets).
    mainWindow.__wallpaperGeometry = true;
    // vibrancy at the desktop layer renders behind the icons (the "wallpaper stuck" AppKit trap);
    // drop it for the session and restore it on exit if the user had native blur on.
    if (macWallpaperSavedState.nativeBlurEnabled) {
      try {
        mainWindow.setVibrancy(null);
      } catch {
        // ignore
      }
    }
    // Frame first, then ambient — same order the posture uses (see applyMacWallpaperPosture).
    applyMacWallpaperFrame();
    applyMacAmbientLevel();
    if (shouldMacWallpaperAutohideDock(controller)) {
      void controller.setDockAutohide(true);
    }
    // Re-arm the tap against the replacement window. When interactivity was already disabled
    // this degrades gracefully instead of failing the rebind.
    startMacWallpaperInteraction();
    scheduleMacWallpaperFrameSettleVerify();
    return true;
  } catch (error) {
    console.warn('[WallpaperMac] re-sink wallpaper after window swap failed:', error && error.message);
    return false;
  }
}

// Bare-desktop events only matter where the wallpaper window actually is. The tap is session-wide,
// so on a multi-display setup the other screens' bare desktop would otherwise start gestures that
// this window (spanning one display only) must never receive.
function macWallpaperWindowHitTest(x, y) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  try {
    const b = mainWindow.getBounds();
    return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
  } catch {
    return false;
  }
}

// Toggle the "click the wallpaper directly" behaviour (default ON in wallpaper mode). Starts or
// stops the listen-only mouse tap. Needs the Input Monitoring grant; until it is granted the
// wallpaper stays on but non-interactive.
function startMacWallpaperInteraction() {
  const controller = getMacWallpaperController();
  if (!isMacWallpaperActive || !controller || !controller.isAvailable()) {
    return false;
  }
  if (!isMacWallpaperInteractionEnabled) {
    controller.stop();
    return false;
  }
  if (!controller.hasPermission()) {
    try {
      controller.requestPermission();
    } catch {
      // ignore
    }
    isMacWallpaperInteractionEnabled = false;
    // The grant may have been revoked mid-session: catchers without a tap would leave the
    // controls dead to every click.
    syncMacWallpaperHitPanels();
    notifyMacWallpaperInputMonitoringNeeded();
    return false;
  }
  const started = controller.start(forwardMacWallpaperMouse, macWallpaperWindowHitTest);
  if (!started) {
    macWallpaperTapFailures += 1;
    if (macWallpaperTapFailures >= MAC_WALLPAPER_TAP_FAILURE_THRESHOLD) {
      // Repeated failure -> degrade to a non-interactive wallpaper instead of a retry loop.
      console.warn('[WallpaperMac] event tap keeps failing, wallpaper is now non-interactive');
      isMacWallpaperInteractionEnabled = false;
      controller.stop();
      syncMacWallpaperHitPanels();
      notifyMacWallpaperInputMonitoringNeeded();
      return false;
    }
    if (!macWallpaperTapRetryTimer) {
      macWallpaperTapRetryTimer = setTimeout(() => {
        macWallpaperTapRetryTimer = null;
        if (isMacWallpaperActive && isMacWallpaperInteractionEnabled) {
          startMacWallpaperInteraction();
        }
      }, MAC_WALLPAPER_TAP_RETRY_DELAY_MS);
      if (typeof macWallpaperTapRetryTimer?.unref === 'function') {
        macWallpaperTapRetryTimer.unref();
      }
    }
    return false;
  }
  macWallpaperTapFailures = 0;
  syncMacWallpaperHitPanels();
  return true;
}

function stopMacWallpaperInteraction() {
  isMacWallpaperInteractionEnabled = false;
  const controller = getMacWallpaperController();
  if (controller) {
    try {
      controller.stop();
    } catch {
      // ignore
    }
  }
  syncMacWallpaperHitPanels();
}

function getMacWallpaperHitPanels(controller) {
  if (!macWallpaperHitPanelsInstance) {
    macWallpaperHitPanelsInstance = createMacWallpaperHitPanels({
      // One above the Finder icons (the wallpaper sits one below them): above the desktop,
      // below every normal window, the Dock and the menu bar.
      level: controller.desktopLevel() + 2,
      primaryHeight: () => screen.getPrimaryDisplay().bounds.height,
    });
  }
  return macWallpaperHitPanelsInstance;
}

// Puts the click catchers over the controls the renderer last reported (or one over the whole
// wallpaper while Stage Manager hides the desktop items), or takes them all down.
// They are only up while the tap runs: a catcher takes the click away from Finder, and only the
// tap hands it on to the wallpaper, so without it the controls would go dead.
function syncMacWallpaperHitPanels() {
  if (process.platform !== 'darwin') {
    return;
  }
  const controller = getMacWallpaperController();
  const live = isMacWallpaperActive
    && isMacWallpaperInteractionEnabled
    && !macWallpaperPendingEnter
    && controller
    && controller.isRunning()
    && mainWindow
    && !mainWindow.isDestroyed();
  if (!live) {
    if (macWallpaperStageManagerTimer) {
      clearInterval(macWallpaperStageManagerTimer);
      macWallpaperStageManagerTimer = null;
    }
    if (macWallpaperClickGuardInstance) {
      macWallpaperClickGuardInstance.stop();
    }
    if (macWallpaperHitPanelsInstance) {
      macWallpaperHitPanelsInstance.clear();
    }
    return;
  }
  if (!macWallpaperStageManagerTimer) {
    macWallpaperStageState = readMacWallpaperStageState();
    macWallpaperStageManagerTimer = setInterval(() => {
      const next = readMacWallpaperStageState();
      const prev = macWallpaperStageState;
      if (next.enabled !== prev.enabled || next.hidesDesktopItems !== prev.hidesDesktopItems || next.trusted !== prev.trusted) {
        macWallpaperStageState = next;
        syncMacWallpaperHitPanels();
      }
    }, MAC_WALLPAPER_STAGE_MANAGER_POLL_MS);
    if (typeof macWallpaperStageManagerTimer.unref === 'function') {
      macWallpaperStageManagerTimer.unref();
    }
  }
  try {
    const bounds = mainWindow.getBounds();
    const frame = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    const stage = macWallpaperStageState;
    const coversWhole = coversWholeWallpaper(stage);
    const wantsGuard = stage.enabled && !stage.hidesDesktopItems;
    let guardRunning = false;
    if (wantsGuard && stage.trusted) {
      guardRunning = getMacWallpaperClickGuard().start(frame);
    } else if (macWallpaperClickGuardInstance) {
      macWallpaperClickGuardInstance.stop();
    }
    // Granted while Folia was running: macOS can report the grant but refuse the tap until Folia
    // restarts. Same one-time hint, which says to restart Folia.
    const staleGrant = wantsGuard && stage.trusted && !guardRunning
      && macWallpaperClickGuardInstance?.lastFailure() === 'tap-failed';
    if (staleGrant && !macWallpaperAccessibilityHinted) {
      macWallpaperAccessibilityHinted = true;
      notifyMacWallpaperAccessibilitySuggested();
    }
    if (wantsGuard && !stage.trusted && !macWallpaperAccessibilityHinted
      && store.get(WALLPAPER_MAC_ACCESSIBILITY_ASKED_KEY) !== true) {
      macWallpaperAccessibilityHinted = true;
      store.set(WALLPAPER_MAC_ACCESSIBILITY_ASKED_KEY, true);
      getMacWallpaperClickGuard().requestAccess();
      notifyMacWallpaperAccessibilitySuggested();
    }
    const rects = coversWhole
      ? [frame]
      : toScreenHitRects(macWallpaperHitRects, bounds, mainWindow.webContents.getZoomFactor());
    getMacWallpaperHitPanels(controller).apply(rects);
  } catch (error) {
    console.warn('[WallpaperMac] hit panel sync failed:', error && error.message);
  }
}

// Stage Manager's switch and "hide desktop items", plus whether Folia holds the Accessibility
// grant the click guard needs. Both cheap: CFPreferences and AXIsProcessTrusted, no child process.
function readMacWallpaperStageState() {
  const stage = readStageManagerDesktop() || { enabled: false, hidesDesktopItems: false };
  return {
    enabled: stage.enabled === true,
    hidesDesktopItems: stage.hidesDesktopItems === true,
    trusted: stage.enabled === true && stage.hidesDesktopItems !== true && isAccessibilityTrusted(),
  };
}

// Packaged: Resources/libfolia_click_guard.dylib (built by packaging/macos/build-desktop-click-guard.mjs).
// FOLIA_DESKTOP_CLICK_GUARD_PATH overrides it for local runs.
function resolveMacDesktopClickGuardPath() {
  if (process.env.FOLIA_DESKTOP_CLICK_GUARD_PATH) {
    return process.env.FOLIA_DESKTOP_CLICK_GUARD_PATH;
  }
  return path.join(process.resourcesPath, 'libfolia_click_guard.dylib');
}

function getMacWallpaperClickGuard() {
  if (!macWallpaperClickGuardInstance) {
    macWallpaperClickGuardInstance = createMacDesktopClickGuard({ libraryPath: resolveMacDesktopClickGuardPath });
  }
  return macWallpaperClickGuardInstance;
}

// Stage Manager is on with the desktop icons shown and Folia lacks the Accessibility grant: clicks
// on the bare wallpaper still send the stage aside. Asked once per session; never turns the
// wallpaper off.
function notifyMacWallpaperAccessibilitySuggested() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wallpaper-accessibility-suggested', null);
  }
}

function flushMacWallpaperPendingDrag() {
  if (macWallpaperDragTimer) {
    clearTimeout(macWallpaperDragTimer);
    macWallpaperDragTimer = null;
  }
  if (!macWallpaperPendingDrag) {
    return;
  }
  const dragEvent = macWallpaperPendingDrag;
  macWallpaperPendingDrag = null;
  sendMacWallpaperMouseEvent(dragEvent);
}

// The tap only reports events it verified as bare-desktop, so nothing an app/Dock/window owns is
// ever hijacked. Down/up/scroll pass through immediately; drag events are coalesced to the latest
// position and flushed at ~display rate so the main -> renderer IPC does not flood.
function forwardMacWallpaperMouse(event) {
  if (!isMacWallpaperActive || !isMacWallpaperInteractionEnabled) {
    return;
  }
  if (event.kind === 'drag' || event.kind === 'rdrag') {
    macWallpaperPendingDrag = event; // only the most recent position survives
    if (!macWallpaperDragTimer) {
      macWallpaperDragTimer = setTimeout(flushMacWallpaperPendingDrag, MAC_WALLPAPER_DRAG_FLUSH_MS);
    }
    return;
  }
  flushMacWallpaperPendingDrag(); // emit any pending move first (event order + final position)
  sendMacWallpaperMouseEvent(event);
}

// Inject one screen-space desktop mouse event into the wallpaper renderer via sendInputEvent
// (the behind-icons window never receives these natively). Screen point -> window content point.
function sendMacWallpaperMouseEvent(event) {
  if (!isMacWallpaperActive || !isMacWallpaperInteractionEnabled || !mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  try {
    const bounds = mainWindow.getBounds();
    const x = Math.round(event.x - bounds.x);
    const y = Math.round(event.y - bounds.y);
    const webContents = mainWindow.webContents;
    switch (event.kind) {
      case 'down': {
        // clickCount must be synthesised: injected events bypass the OS multi-click detector.
        const now = Date.now();
        const isDoubleClick = now - macWallpaperMouseDownAt.at < 500
          && Math.abs(event.x - macWallpaperMouseDownAt.x) <= 8
          && Math.abs(event.y - macWallpaperMouseDownAt.y) <= 8;
        macWallpaperMouseDownAt = { at: now, x: event.x, y: event.y };
        webContents.sendInputEvent({
          type: 'mouseDown',
          x,
          y,
          button: 'left',
          clickCount: isDoubleClick ? 2 : 1,
          modifiers: ['leftbuttondown'],
        });
        return;
      }
      case 'up':
        webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
        return;
      case 'drag': {
        // Injected mouseMove events carry no button state of their own; the modifier is what
        // keeps MouseEvent.buttons=1 so Chromium does not tear the drag down mid-gesture.
        webContents.sendInputEvent({ type: 'mouseMove', x, y, modifiers: ['leftbuttondown'] });
        return;
      }
      case 'rdrag': {
        // Right-drag mirrors the left-drag case with the right-button modifier (buttons=2).
        webContents.sendInputEvent({ type: 'mouseMove', x, y, modifiers: ['rightbuttondown'] });
        return;
      }
      case 'rdown':
        webContents.sendInputEvent({
          type: 'mouseDown',
          x,
          y,
          button: 'right',
          clickCount: 1,
          modifiers: ['rightbuttondown'],
        });
        return;
      case 'rup':
        webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'right', clickCount: 1 });
        return;
      case 'move': {
        if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) {
          return; // nothing to hover outside the window
        }
        webContents.sendInputEvent({ type: 'mouseMove', x, y });
        return;
      }
      case 'scroll': {
        if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) {
          return;
        }
        // Quartz line deltas scale to CSS px for Chromium's mouseWheel (calibrated with the same
        // multiplier the reference implementation uses on-device).
        webContents.sendInputEvent({
          type: 'mouseWheel',
          x,
          y,
          deltaX: (event.dx || 0) * 16,
          deltaY: (event.dy || 0) * 16,
          canScroll: true,
        });
        return;
      }
      default:
        break;
    }
  } catch {
    // ignore
  }
}

// Only the main process reaches main.cjs (GPU/renderer children start with --type=... and exit
// before this).
const onWayland = Boolean(process.env.WAYLAND_DISPLAY);
// False on the native Wayland backend: setAlwaysOnTop there is silently ignored (issue #657), so every
// always-on-top switch is greyed out instead of showing a state the compositor never received.
const windowAlwaysOnTopSupported = isWindowAlwaysOnTopSupported({
  ozonePlatform: app.commandLine.getSwitchValue('ozone-platform'),
});
if (!windowAlwaysOnTopSupported) {
  console.info('[Window] always-on-top unavailable: running on the native Wayland backend');
}

// Serializes ownership: the first process runs, every later one only focuses it.
async function prepareMainProcessStartup() {
  const gotSingleInstanceLock = await acquireSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    return 'duplicate';
  }

  app.on('second-instance', () => {
    focusMainWindow();
  });

  return 'ready';
}

const mainProcessStartupPromise = prepareMainProcessStartup();

// --- Electron main process locale map ---
const APP_LOCALE_KEY = 'APP_LOCALE';
const mainLocale = {
  'zh-CN': {
    dockNotPlaying: '未播放',
    dockRepeat: '循环模式：{mode}',
    dockRepeatOff: '关闭循环',
    dockRepeatAll: '列表循环',
    dockRepeatOne: '单曲循环',
    dockPrevious: '上一首',
    dockPlay: '播放',
    dockPause: '暂停',
    dockNext: '下一首',
    trayShowWindow: '显示窗口',
    trayHideWindow: '隐藏窗口',
    trayOpenRemote: '小窗播放器',
    trayUnlockRemote: '解锁小窗播放器',
    trayTransparentBackground: '透明背景',
    trayToggleClickThrough: '点击穿透',
    trayAlwaysOnTop: '窗口置顶',
    trayAlwaysOnTopUnavailable: '窗口置顶（Wayland 下不可用）',
    trayHideTaskbar: '隐藏任务栏图标',
    trayDesktopLyricMode: '桌面歌词',
    trayToggleWallpaperMode: '壁纸模式',
    trayWallpaperDisplay: '壁纸显示器',
    trayWallpaperDisplayAuto: '自动',
    trayWallpaperDisplayPrimary: '主显示器',
    trayResetWindow: '重置窗口',
    trayQuit: '退出',
    dialogImportTitle: '无法导入此文件夹',
    dialogImportMessage: '不能直接导入系统目录或常用用户目录。\n请选择一个专门存放音乐的文件夹。',
    dialogChooseOther: '选择其他文件夹',
    dialogCancel: '取消',
    crashTitle: 'Folia 遇到了问题',
    crashMessage: '程序发生了一次崩溃，日志已保存。把它发给开发者能帮助定位问题。',
    crashBlockedStartMessage: '页面进程刚启动就被结束了，通常是安全软件拦下了 Folia。',
    crashBlockedStartDetail: '卡巴斯基不认识 Folia.exe 时，会把它放进受限制的组，由「系统监控」拦下页面进程。\n\n办法：在卡巴斯基的「受信任的应用程序」里添加 Folia.exe，并勾选「不监控应用程序活动」。只把信任组改成「受信任」不管用。其他安全软件请把 Folia.exe 加进信任名单或排除项。\n\n改完后退出 Folia 再重新打开。日志已保存在下面的位置，还是不行请把它发给开发者。',
    crashQuit: '退出 Folia',
    crashOpenFolder: '打开日志所在文件夹',
    crashClose: '关闭',
  },
  'zh-TW': {
    dockNotPlaying: '未播放',
    dockRepeat: '迴圈模式：{mode}',
    dockRepeatOff: '關閉迴圈',
    dockRepeatAll: '清單迴圈',
    dockRepeatOne: '單曲迴圈',
    dockPrevious: '上一首',
    dockPlay: '播放',
    dockPause: '暫停',
    dockNext: '下一首',
    trayShowWindow: '顯示視窗',
    trayHideWindow: '隱藏視窗',
    trayOpenRemote: '小窗播放器',
    trayUnlockRemote: '解鎖小窗播放器',
    trayTransparentBackground: '透明背景',
    trayToggleClickThrough: '點選穿透',
    trayAlwaysOnTop: '視窗置頂',
    trayAlwaysOnTopUnavailable: '視窗置頂（Wayland 下不可用）',
    trayHideTaskbar: '隱藏工作列圖示',
    trayDesktopLyricMode: '桌面歌詞',
    trayToggleWallpaperMode: '桌布模式',
    trayWallpaperDisplay: '桌布顯示器',
    trayWallpaperDisplayAuto: '自動',
    trayWallpaperDisplayPrimary: '主顯示器',
    trayResetWindow: '重置視窗',
    trayQuit: '退出',
    dialogImportTitle: '無法匯入此資料夾',
    dialogImportMessage: '不能直接匯入系統目錄或常用使用者目錄。\n請選擇一個專門存放音樂的資料夾。',
    dialogChooseOther: '選擇其他資料夾',
    dialogCancel: '取消',
    crashTitle: 'Folia 遇到了問題',
    crashMessage: '程式發生了一次崩潰，日誌已儲存。把它發給開發者能幫助定位問題。',
    crashBlockedStartMessage: '頁面程序剛啟動就被結束了，通常是安全軟體攔下了 Folia。',
    crashBlockedStartDetail: '卡巴斯基不認識 Folia.exe 時，會把它放進受限制的組，由「系統監控」攔下頁面程序。\n\n辦法：在卡巴斯基的「受信任的應用程式」裡新增 Folia.exe，並勾選「不監控應用程式活動」。只把信任組改成「受信任」不管用。其他安全軟體請把 Folia.exe 加進信任名單或排除項。\n\n改完後退出 Folia 再重新開啟。日誌已儲存在下面的位置，還是不行請把它發給開發者。',
    crashQuit: '退出 Folia',
    crashOpenFolder: '開啟日誌所在資料夾',
    crashClose: '關閉',
  },
  en: {
    dockNotPlaying: 'Not Playing',
    dockRepeat: 'Repeat: {mode}',
    dockRepeatOff: 'Off',
    dockRepeatAll: 'All',
    dockRepeatOne: 'One',
    dockPrevious: 'Previous Track',
    dockPlay: 'Play',
    dockPause: 'Pause',
    dockNext: 'Next Track',
    trayShowWindow: 'Show Window',
    trayHideWindow: 'Hide Window',
    trayOpenRemote: 'Mini Player',
    trayUnlockRemote: 'Unlock Mini Player',
    trayTransparentBackground: 'Transparent Background',
    trayToggleClickThrough: 'Click-Through',
    trayAlwaysOnTop: 'Always on Top',
    trayAlwaysOnTopUnavailable: 'Always on Top (unavailable on Wayland)',
    trayHideTaskbar: 'Hide Taskbar Icon',
    trayDesktopLyricMode: 'Desktop Lyrics',
    trayToggleWallpaperMode: 'Wallpaper Mode',
    trayWallpaperDisplay: 'Wallpaper Display',
    trayWallpaperDisplayAuto: 'Automatic',
    trayWallpaperDisplayPrimary: 'Primary',
    trayResetWindow: 'Reset Window',
    trayQuit: 'Quit',
    dialogImportTitle: 'Cannot import this folder',
    dialogImportMessage: 'Cannot directly import system or common user directories.\nPlease choose a dedicated music folder.',
    dialogChooseOther: 'Choose Another Folder',
    dialogCancel: 'Cancel',
    crashTitle: 'Folia ran into a problem',
    crashMessage: 'The app crashed and a log has been saved. Sending it to the developer helps track the problem down.',
    crashBlockedStartMessage: 'The page process was ended as soon as it started. Security software is usually what blocks it.',
    crashBlockedStartDetail: 'When Kaspersky does not recognize Folia.exe, it puts it in a restricted group and its System Watcher stops the page process.\n\nWhat helps: in Kaspersky, add Folia.exe to "Trusted applications" and tick "Do not monitor application activity". Moving it to the Trusted group alone does not help. In other security software, add Folia.exe to the trusted list or the exclusions.\n\nThen quit Folia and open it again. A log has been saved at the path below; if this keeps happening, send it to the developer.',
    crashQuit: 'Quit Folia',
    crashOpenFolder: 'Open Log Folder',
    crashClose: 'Close',
  },
  in: {
    dockNotPlaying: 'Tidak diputar',
    dockRepeat: 'Ulangi: {mode}',
    dockRepeatOff: 'Nonaktif',
    dockRepeatAll: 'Semua',
    dockRepeatOne: 'Satu',
    dockPrevious: 'Lagu Sebelumnya',
    dockPlay: 'Putar',
    dockPause: 'Jeda',
    dockNext: 'Lagu Berikutnya',
    trayShowWindow: 'Tampilkan Jendela',
    trayHideWindow: 'Sembunyikan Jendela',
    trayOpenRemote: 'Pemutar Mini',
    trayUnlockRemote: 'Buka Kunci Pemutar Mini',
    trayTransparentBackground: 'Latar Belakang Transparan',
    trayToggleClickThrough: 'Click-Through',
    trayAlwaysOnTop: 'Selalu di Atas',
    trayAlwaysOnTopUnavailable: 'Selalu di Atas (tidak tersedia di Wayland)',
    trayHideTaskbar: 'Sembunyikan Ikon Taskbar',
    trayDesktopLyricMode: 'Lirik Desktop',
    trayToggleWallpaperMode: 'Mode Wallpaper',
    trayWallpaperDisplay: 'Layar Wallpaper',
    trayWallpaperDisplayAuto: 'Otomatis',
    trayWallpaperDisplayPrimary: 'Utama',
    trayResetWindow: 'Atur Ulang Jendela',
    trayQuit: 'Keluar',
    dialogImportTitle: 'Tidak dapat mengimpor folder ini',
    dialogImportMessage: 'Folder sistem atau folder pengguna umum tidak dapat diimpor langsung.\nPilih folder khusus untuk menyimpan musik.',
    dialogChooseOther: 'Pilih Folder Lain',
    dialogCancel: 'Batal',
    crashTitle: 'Folia mengalami masalah',
    crashMessage: 'Aplikasi mengalami crash dan log telah disimpan. Mengirimkannya ke pengembang membantu menemukan masalahnya.',
    crashBlockedStartMessage: 'Proses halaman dihentikan begitu dimulai, biasanya karena perangkat lunak keamanan memblokir Folia.',
    crashBlockedStartDetail: 'Jika Kaspersky tidak mengenali Folia.exe, aplikasi ini dimasukkan ke grup terbatas dan System Watcher menghentikan proses halaman.\n\nSolusinya: di Kaspersky, tambahkan Folia.exe ke "Aplikasi tepercaya" dan centang "Jangan pantau aktivitas aplikasi". Hanya memindahkannya ke grup Tepercaya tidak membantu. Di perangkat lunak keamanan lain, tambahkan Folia.exe ke daftar tepercaya atau pengecualian.\n\nSetelah itu keluar dari Folia dan buka lagi. Log telah disimpan di lokasi di bawah ini; jika masih terjadi, kirimkan ke pengembang.',
    crashQuit: 'Keluar dari Folia',
    crashOpenFolder: 'Buka Folder Log',
    crashClose: 'Tutup',
  },
};

// Maps an arbitrary BCP 47 tag onto one of the four locales the main process ships.
// Returns null for unsupported tags so callers can keep walking the preference list.
function normalizeMainLocaleKey(value) {
  if (typeof value !== 'string' || !value) {
    return null;
  }

  const lowered = value.toLowerCase();
  if (lowered === 'in' || lowered.startsWith('id')) {
    return 'in';
  }
  // Same script/region split the renderer applies in src/i18n/config.ts: an explicit
  // Hant / TW / HK / MO subtag means traditional, a bare `zh` stays simplified.
  if (lowered.startsWith('zh')) {
    const subtags = lowered.split('-').slice(1);
    return subtags.some(tag => tag === 'hant' || tag === 'tw' || tag === 'hk' || tag === 'mo')
      ? 'zh-TW'
      : 'zh-CN';
  }
  if (lowered.startsWith('en')) {
    return 'en';
  }
  return null;
}

// Used before the renderer has ever pushed APP_LOCALE, so a fresh install shows
// tray and dialog text in the system language instead of hard-defaulting to English.
// Both Electron locale APIs require `ready`, which every caller here is past.
function detectSystemLocaleKey() {
  const candidates = [];

  if (typeof app.getPreferredSystemLanguages === 'function') {
    try {
      candidates.push(...app.getPreferredSystemLanguages());
    } catch (error) {
      console.warn('[Electron] Failed to read preferred system languages', error);
    }
  }

  try {
    candidates.push(app.getLocale());
  } catch (error) {
    console.warn('[Electron] Failed to read app locale', error);
  }

  for (const candidate of candidates) {
    const normalized = normalizeMainLocaleKey(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return 'en';
}

// The locale key the main process should speak in, honouring the app setting
// and falling back to the system locale. Split out from getMainLocale so
// modules with their own dialog copy (the mod loader) can ask for the key.
function getMainLocaleKey() {
  const stored = store.get(APP_LOCALE_KEY);
  if (stored === 'zh-CN' || stored === 'zh-TW' || stored === 'en' || stored === 'in') {
    return stored;
  }
  return detectSystemLocaleKey();
}

function getMainLocale() {
  return mainLocale[getMainLocaleKey()];
}

// Crash reporting. Installed here rather than at the end of the file because everything below it
// runs before `ready`, and a startup failure is exactly the crash a user cannot diagnose alone.
// Writes to `logs` beside the executable where that is writable — see resolveCrashLogDir for the
// platforms where it is not, and where the reports land instead.
const crashLog = createCrashLog({
  app,
  dialog,
  shell,
  getLocale: getMainLocale,
  onLine: runtimeLine,
});
// Keep native crash dumps beside the text reports so one folder contains the evidence needed
// to identify the faulting module. Dumps stay on this machine until the user shares them.
if (crashLog.dir) {
  const crashDumpDir = path.join(crashLog.dir, 'crash-dumps');
  try {
    fs.mkdirSync(crashDumpDir, { recursive: true });
    app.setPath('crashDumps', crashDumpDir);
  } catch (error) {
    console.warn('[Crash] Could not place crash dumps beside logs', error);
  }
}
try {
  crashReporter.start({ uploadToServer: false });
} catch (error) {
  console.warn('[Crash] Native crash dumps are unavailable', error);
}

const RENDERER_CRASH_RELOAD_WINDOW_MS = 60_000;
const MAX_RENDERER_CRASH_RELOADS = 2;

// Limit automatic reloads to avoid trapping the user in a crash loop.
function shouldReloadMainRenderer(win, details) {
  if (details?.reason !== 'crashed' || !win || win.isDestroyed() || isWallpaperModeEnabled()) {
    return false;
  }
  const now = Date.now();
  win.__rendererCrashReloads = (win.__rendererCrashReloads || [])
    .filter(at => now - at < RENDERER_CRASH_RELOAD_WINDOW_MS);
  return win.__rendererCrashReloads.length < MAX_RENDERER_CRASH_RELOADS;
}

/*
 * The page of this window is no longer stuck: it answers again, or its process has ended (a crash,
 * a kill from outside, the reopen above) and there is nothing left to wait for. An open question
 * about it is taken down, and it is not asked again. Without the second case a page that crashed
 * while stuck, and was loaded again, would be asked about every 30 seconds for good: Electron
 * need not send `responsive` for a page whose process is gone.
 */
function noteWindowNotStuck(win) {
  win.__stoppedAnswering = false;
  clearTimeout(win.__unresponsiveAskAgain);
  win.__unresponsiveAskAgain = null;
  win.__unresponsivePrompt?.abort();
}

installCrashHandlers({
  app,
  crashLog,
  // 壁纸模式沿用自己的恢复路径；普通主窗口短时间内最多自动重载两次。
  // 恢复期间仍写日志，但不弹出会打断恢复的提示框。
  isRendererCrashRecovered: (details, contents) => (
    details?.reason === 'crashed' && (
      isWallpaperModeEnabled()
      || (contents === mainWindow?.webContents && shouldReloadMainRenderer(mainWindow, details))
    )
  ),
  beforeExit: () => hifiSession.killSync(),
});


let mainWindow = null;
// macOS only; off macOS every call on it does nothing.
const macDockMenu = createMacDockMenu({
  app,
  Menu,
  isSupported: process.platform === 'darwin',
  getMainWindow: () => mainWindow,
  getLocale: () => getMainLocale(),
  sendTransport: (action) => sendThumbarAction(action),
});
let remoteControlWindow = null;
let appTray = null;
let latestRemoteControlSnapshot = null;
let remoteControlAlwaysOnTop = false;
let remoteControlSkipTaskbarEnabled = false;
let remoteControlHideTitlebarEnabled = false;
let remoteControlClickThroughEnabled = false;
let remoteControlExpandCoverEnabled = true;
let remoteControlTextShadeEnabled = false;
let mainWindowAlwaysOnTop = false;
let mainWindowClickThroughEnabled = false;
let mainWindowClickThroughUnlockHover = false;
let mainWindowClickThroughUnlockHoverTimer = null;
let mainWindowSkipTaskbarEnabled = false;
let videoExportWindowRestoreState = null;
// The 后台节流 switch; refresh() wherever one of its stand-down reasons can change.
const backgroundThrottling = createBackgroundThrottling({
  isEnabled: () => readStoredBoolean(BACKGROUND_THROTTLING_SETTING_KEY, false),
  getStandDownReason: () => {
    if (isWallpaperModeEnabled()) return 'wallpaper mode';
    if (videoExportWindowRestoreState) return 'video export';
    return null;
  },
});
// Chromium's fragmented MP4 leaves the movie duration at the first fragment (#549); patch it
// from the fragment timeline once recording ends.
const videoExportFileWriter = createVideoExportFileWriter({ finalizeFile: finalizeVideoExportFile });
// Backed by the settings store so a handoff survives a full process relaunch (wallpaper mode)
const windowPlaybackHandoffStore = createWindowPlaybackHandoffStore({
  storage: store,
  ttlMs: 60_000,
});
const pendingWindowPlaybackHandoffRequests = new Map();
// When the main window was last asked for its playback: a window that read a handoff after that and
// never answered was asked before its page listened (see recreateMainWindowWithTransparencyMode).
let lastWindowPlaybackHandoffRequestAt = Number.POSITIVE_INFINITY;
let pendingWindowStateSave = null;
let windowStateSaveTimer = null;
let wallpaperModeRelaunchTimer = null;
let wallpaperModeRelaunchGeneration = 0;
// Must match CLICK_THROUGH_UNLOCK_HOTSPOT in src/utils/clickThroughUnlockHotspot.ts (the renderer
// runs the same hit test on mousemove). The width covers the unlock button both at right-[180px]
// and at right-[224px] (titlebar showing the fullscreen button), plus the media buttons that come
// up to its left while click-through is on.
const MAIN_WINDOW_CLICK_THROUGH_UNLOCK_HOTSPOT = {
  width: 172,
  height: 40,
  rightInset: 176,
  topInset: 4,
};
const MAIN_WINDOW_CLICK_THROUGH_UNLOCK_HOVER_INTERVAL_MS = 150;
const DEFAULT_WINDOW_BOUNDS = {
  width: 1440,
  height: 900,
};
const WINDOW_STATE_SAVE_DEBOUNCE_MS = 300;
const CACHE_DIRECTORY_SETTING_KEY = 'CACHE_DIRECTORY';
// The 模型目录 earlier versions (up to 0.7.20) let the listener choose for automix's downloads. Never
// written now; read once to offer deleting what is left there, then cleared (legacy-models-*).
const LEGACY_MODELS_DIRECTORY_SETTING_KEY = 'MODELS_DIRECTORY';
const LYRIC_API_ENABLED_SETTING_KEY = 'LYRIC_API_ENABLED';
const MINIMIZE_TO_TRAY_SETTING_KEY = 'MINIMIZE_TO_TRAY';
const CLOSE_TO_TRAY_SETTING_KEY = 'CLOSE_TO_TRAY';
const HIDE_TASKBAR_ICON_SETTING_KEY = 'HIDE_TASKBAR_ICON';
const REMOTE_CONTROL_ALWAYS_ON_TOP_SETTING_KEY = 'REMOTE_CONTROL_ALWAYS_ON_TOP';
const REMOTE_CONTROL_SKIP_TASKBAR_SETTING_KEY = 'REMOTE_CONTROL_SKIP_TASKBAR';
const MAIN_WINDOW_ALWAYS_ON_TOP_SETTING_KEY = 'MAIN_WINDOW_ALWAYS_ON_TOP';
const TRANSPARENT_PLAYER_BACKGROUND_SETTING_KEY = 'TRANSPARENT_PLAYER_BACKGROUND';
// macOS 原生红绿灯（设置 → 桌面）：默认关，开了才把自绘的最小化/最大化/关闭换成系统红绿灯。
const USE_NATIVE_MAC_TRAFFIC_LIGHTS_SETTING_KEY = 'USE_NATIVE_MAC_TRAFFIC_LIGHTS';
const VOICE_INPUT_PAUSE_ENABLED_SETTING_KEY = 'VOICE_INPUT_PAUSE_ENABLED';
const PREVENT_DISPLAY_SLEEP_DURING_PLAYBACK_SETTING_KEY = 'PREVENT_DISPLAY_SLEEP_DURING_PLAYBACK';
// Master switch for the experimental mod system. Off by default: with it off no
// mod is discovered, activated or reachable over IPC, so the mod system costs
// nothing to anyone who has not opted in.
const MOD_SYSTEM_ENABLED_SETTING_KEY = 'MOD_SYSTEM_ENABLED';

const DEFAULT_LYRIC_API_PORT = 32109;
const WINDOWS_APP_USER_MODEL_ID = 'top.izuna.foliamajor';
const REMOTE_CONTROL_WINDOW_TITLE = 'Folia Mini Player';
const WINDOW_PLAYBACK_HANDOFF_REQUEST_TIMEOUT_MS = 800;
const bundledAppIconPath = path.join(__dirname, '../build/icon.png');
const extraResourceIconPath = path.join(process.resourcesPath, 'icon.png');
// 托盘图标全套改用彩色小图（16 + 32@2x），不再走 macOS 的单色模板图。
const bundledTrayIconPath = path.join(__dirname, '../build/trayIcon.png');
const bundledTrayIcon2xPath = path.join(__dirname, '../build/trayIcon@2x.png');
const extraResourceTrayIconPath = path.join(process.resourcesPath, 'trayIcon.png');
const extraResourceTrayIcon2xPath = path.join(process.resourcesPath, 'trayIcon@2x.png');
const APP_ICON_PATH = fs.existsSync(bundledAppIconPath) ? bundledAppIconPath : extraResourceIconPath;

// 主窗口的可缩放范围：缝固定 380（竖）/ 300（横），两侧墙各要 ≥330，所以 1040 是下限；
// 高度下限 680 来自竖版 hero 348 + 圆盘 236 + 工具组 190 + 播放条避让 170 的叠放。
// 比例只在拖动时软约束（1.15–3.2），不锁死，竖长窗口仍然合法。
// 2026-11-21 定（docs/plans/window-geometry.md）：默认 1440×900（16:10），全局最小 1280×800（16:10），
// 缩放手势锁 16:10，允许最大化，禁止边缘吸附（用纠正法）；<1120 的紧凑布局归档。
// 设置里的「允许自由布局」是应急逃生门：任意比例、允许吸附、下限降到 960×640。
const MAIN_WINDOW_MIN_WIDTH = 1280;
const MAIN_WINDOW_MIN_HEIGHT = 800;
const MAIN_WINDOW_ASPECT = 1.6;
const MAIN_WINDOW_ASPECT_TOLERANCE = 0.02;
const MAIN_WINDOW_FREE_MIN_WIDTH = 960;
const MAIN_WINDOW_FREE_MIN_HEIGHT = 640;
const FREE_WINDOW_LAYOUT_SETTING_KEY = 'FREE_WINDOW_LAYOUT';
const REMEMBER_WINDOW_SIZE_SETTING_KEY = 'REMEMBER_WINDOW_SIZE';
// 位置单独一个开关，默认关：原来的 WINDOW_BOUNDS 一直连着位置一起记，用户只想记尺寸时没法拆开。
const REMEMBER_WINDOW_POSITION_SETTING_KEY = 'REMEMBER_WINDOW_POSITION';
const THUMBAR_ICON_DIR = path.join(__dirname, '../build/thumbar');
const THUMBAR_ICON_RESOURCE_DIR = path.join(process.resourcesPath, 'thumbar');

function loadThumbarIcon(name) {
  if (!nativeImage || typeof nativeImage.createFromPath !== 'function') {
    return null;
  }
  const bundledPath = path.join(THUMBAR_ICON_DIR, name);
  const iconPath = fs.existsSync(bundledPath) ? bundledPath : path.join(THUMBAR_ICON_RESOURCE_DIR, name);

  return nativeImage.createFromPath(iconPath).resize({
    width: 16,
    height: 16,
    quality: 'best',
  });
}

const THUMBAR_BUTTON_ICONS = process.platform === 'win32'
  ? {
    previous: loadThumbarIcon('previous.png'),
    play: loadThumbarIcon('play.png'),
    pause: loadThumbarIcon('pause.png'),
    next: loadThumbarIcon('next.png'),
  }
  : null;

// 托盘图标：三个平台统一用主图标缩出来的 16px / 32px@2x。
// 以前 macOS 走单色模板图、Windows/Linux 直接拿 512px 的 APP_ICON_PATH 让系统缩，
// 两边的观感对不上；现在都读 build/trayIcon*.png——就是主图标本身，不再另做一套配色。
function createTrayIconImage() {
  if (!nativeImage || typeof nativeImage.createFromPath !== 'function') {
    return APP_ICON_PATH;
  }

  const trayImagePath = fs.existsSync(bundledTrayIconPath)
    ? bundledTrayIconPath
    : extraResourceTrayIconPath;
  const trayImage2xPath = fs.existsSync(bundledTrayIcon2xPath)
    ? bundledTrayIcon2xPath
    : extraResourceTrayIcon2xPath;
  const trayImage = nativeImage.createFromPath(trayImagePath);

  if (trayImage.isEmpty()) {
    return APP_ICON_PATH;
  }

  const retinaImage = nativeImage.createFromPath(trayImage2xPath);
  if (!retinaImage.isEmpty()) {
    trayImage.addRepresentation({
      scaleFactor: 2.0,
      width: 32,
      height: 32,
      buffer: retinaImage.toPNG(),
    });
  }

  return trayImage;
}

function readStoredBoolean(settingKey, fallback = false) {
  const value = store.get(settingKey);

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') {
      return true;
    }
    if (normalized === 'false') {
      return false;
    }
  }

  if (typeof value === 'number') {
    return value !== 0;
  }

  return fallback;
}

function getPublicSettings() {
  return {
    ...aiCredentials.toPublicSettings(store.store),
    [MINIMIZE_TO_TRAY_SETTING_KEY]: readStoredBoolean(MINIMIZE_TO_TRAY_SETTING_KEY, false),
    [CLOSE_TO_TRAY_SETTING_KEY]: readStoredBoolean(CLOSE_TO_TRAY_SETTING_KEY, false),
    [HIDE_TASKBAR_ICON_SETTING_KEY]: readStoredBoolean(HIDE_TASKBAR_ICON_SETTING_KEY, false),
    [REMOTE_CONTROL_ALWAYS_ON_TOP_SETTING_KEY]: readStoredBoolean(REMOTE_CONTROL_ALWAYS_ON_TOP_SETTING_KEY, true),
    [REMOTE_CONTROL_SKIP_TASKBAR_SETTING_KEY]: readStoredBoolean(REMOTE_CONTROL_SKIP_TASKBAR_SETTING_KEY, false),
    [REMOTE_CONTROL_HIDE_TITLEBAR_SETTING_KEY]: readStoredBoolean(REMOTE_CONTROL_HIDE_TITLEBAR_SETTING_KEY, false),
    [REMOTE_CONTROL_CLICK_THROUGH_SETTING_KEY]: readStoredBoolean(REMOTE_CONTROL_CLICK_THROUGH_SETTING_KEY, false),
    [REMOTE_CONTROL_EXPAND_COVER_SETTING_KEY]: readStoredBoolean(REMOTE_CONTROL_EXPAND_COVER_SETTING_KEY, true),
    [REMOTE_CONTROL_TEXT_SHADE_SETTING_KEY]: readStoredBoolean(REMOTE_CONTROL_TEXT_SHADE_SETTING_KEY, false),
    [MAIN_WINDOW_ALWAYS_ON_TOP_SETTING_KEY]: readStoredBoolean(MAIN_WINDOW_ALWAYS_ON_TOP_SETTING_KEY, false),
    [TRANSPARENT_PLAYER_BACKGROUND_SETTING_KEY]: readStoredBoolean(TRANSPARENT_PLAYER_BACKGROUND_SETTING_KEY, false),
    [LYRIC_API_ENABLED_SETTING_KEY]: readStoredBoolean(LYRIC_API_ENABLED_SETTING_KEY, false),
    [VOICE_INPUT_PAUSE_ENABLED_SETTING_KEY]: readStoredBoolean(VOICE_INPUT_PAUSE_ENABLED_SETTING_KEY, false),
    [PREVENT_DISPLAY_SLEEP_DURING_PLAYBACK_SETTING_KEY]: readStoredBoolean(PREVENT_DISPLAY_SLEEP_DURING_PLAYBACK_SETTING_KEY, false),
    [MOD_SYSTEM_ENABLED_SETTING_KEY]: readStoredBoolean(MOD_SYSTEM_ENABLED_SETTING_KEY, false),
    [BACKGROUND_THROTTLING_SETTING_KEY]: readStoredBoolean(BACKGROUND_THROTTLING_SETTING_KEY, false),
    'enable_player_page_native_blur': store.get('enable_player_page_native_blur') === true,
    'wallpaper_attach_mode': process.platform === 'win32' ? wallpaperWindowsAttachMode : null,
    [GPU_PREFERENCE_SETTING_KEY]: readGpuPreference(store),
    [WALLPAPER_MODE_SETTING_KEY]: isWallpaperModeEnabled(),
    [WALLPAPER_ENTRY_CONFIRMED_SETTING_KEY]: readStoredBoolean(WALLPAPER_ENTRY_CONFIRMED_SETTING_KEY, false),
    [WALLPAPER_MAC_AUTOHIDE_DOCK_SETTING_KEY]: readStoredBoolean(WALLPAPER_MAC_AUTOHIDE_DOCK_SETTING_KEY, true),
    // Not a stored setting: whether always-on-top can take effect in this process at all.
    'window_always_on_top_supported': windowAlwaysOnTopSupported,
  };
}

mainWindowSkipTaskbarEnabled = readStoredBoolean(HIDE_TASKBAR_ICON_SETTING_KEY, false);
remoteControlAlwaysOnTop = readStoredBoolean(REMOTE_CONTROL_ALWAYS_ON_TOP_SETTING_KEY, true);
remoteControlSkipTaskbarEnabled = readStoredBoolean(REMOTE_CONTROL_SKIP_TASKBAR_SETTING_KEY, false);
{
  const remoteWindowSettings = readRemoteControlWindowSettings(readStoredBoolean);
  remoteControlHideTitlebarEnabled = remoteWindowSettings.hideTitlebar;
  remoteControlClickThroughEnabled = remoteWindowSettings.clickThrough;
  remoteControlExpandCoverEnabled = remoteWindowSettings.expandCover;
  remoteControlTextShadeEnabled = remoteWindowSettings.textShade;
}
mainWindowAlwaysOnTop = readStoredBoolean(MAIN_WINDOW_ALWAYS_ON_TOP_SETTING_KEY, false);

const lyricApi = createLyricApi({
  store,
  getMainWindow: () => mainWindow,
  enabledSettingKey: LYRIC_API_ENABLED_SETTING_KEY,
  port: DEFAULT_LYRIC_API_PORT,
});

const voiceInputPauseMonitor = createVoiceInputPauseMonitor({
  getMainWindow: () => mainWindow,
  isEnabled: () => readStoredBoolean(VOICE_INPUT_PAUSE_ENABLED_SETTING_KEY, false),
  getOwnExePath: () => process.execPath,
});
const displaySleepBlocker = createDisplaySleepBlocker(powerSaveBlocker);
// Both models, in a child process. Registers their IPC handlers; the renderer falls back to its
// own estimators whenever they answer null, which is what the web build always gets.
// The developer debug module: the runtime log and the memory monitor, both switched from
// Settings > Developer. Created BEFORE the analysis host, which logs through it.
createDebugHost({ app, ipcMain, store, BrowserWindow, isTrustedSender: isFirstPartyWindowContents });
logLinuxVulkanChoice(linuxVulkan, linuxGraphicsMode);

// 外部组件（用户自备的模型权重）：路径、状态与组件页的通道。分析进程要先拿到它的目录列表，
// 所以它必须先建。见 electron/components/ 与 docs/plans/optional-assets.md。
const componentsHost = createComponentsHost({
  app, ipcMain, isTrustedSender: isFirstPartyWindowContents,
  getBundledModelsDir: getBundledModelsDirectory,
  appRoot: path.join(__dirname, '..'),
  resourcesPath: app.isPackaged ? process.resourcesPath : path.join(__dirname, '..'),
  // 组件页的「下载」按钮：地址只来自 shared/modelManifest.json 的镜像清单，走 Electron 的 net.fetch
  // （与 AI 助手同一个出网实现）。白名单理由见 tools/check-offline.mjs 与 AGENTS.md 约束一。
  fetchImpl: safeNetFetch,
});

createAnalysisHost({
  app, ipcMain, getModelsDirs: () => componentsHost.modelsDirs(), isTrustedSender: isFirstPartyWindowContents,
  getSherpaRuntimeDir: () => componentsHost.sherpaRuntimeDir(),
  getSherpaShellDir: () => componentsHost.sherpaShellDir(),
});

// The shadow spectrum (window.electron.spectrumEnsure and friends): a second mpv decodes the file to
// PCM without opening an audio device, the main process turns it into a bands file cached under
// userData. Playback never waits for it. See electron/spectrum/ and docs/plans/hifi-shadow-spectrum.md.
createSpectrumHost({
  app, ipcMain, isTrustedSender: isFirstPartyWindowContents,
  // hifiIpc is created later in this file; the closure is only called once a song asks for a spectrum.
  resolveMpvPath: async () => {
    const runtime = await hifiIpc?.resolveRuntime?.();
    return runtime?.path ?? null;
  },
  cacheDirectory: () => path.join(app.getPath('userData'), 'cache', 'spectrum'),
  tempRoot: () => app.getPath('temp'),
});

// The scene engine's room sound (window.electron.sceneAcoustics): Steam Audio in a child process of its own,
// rooms cached under userData. Only the main window plays scenes. See electron/acoustics/host.cjs.
createAcousticsHost({
  app, ipcMain,
  isTrusted: (event) => isTrustedMainWindowContents(event.sender),
  libraryFile: steamAudioLibraryPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: path.join(__dirname, '..') }),
  getCacheDir: () => path.join(app.getPath('userData'), 'scene-acoustics'),
});
// A small picture of a scene's screen, which lights the scene (window.electron.sceneScreen). See electron/scenes/screenCapture.cjs.
createSceneScreenHost({ ipcMain, isTrusted: (event) => isTrustedMainWindowContents(event.sender) });

function buildPlaybackSyncBridgeStatus() {
  return {
    remoteControlOpen: Boolean(remoteControlWindow && !remoteControlWindow.isDestroyed()),
  };
}

function broadcastPlaybackSyncBridgeStatus() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('playback-sync-bridge-status-changed', buildPlaybackSyncBridgeStatus());
  }
}

function getStoredWindowState() {
  const storedBounds = store.get('WINDOW_BOUNDS');
  const stored = storedBounds
    && typeof storedBounds.width === 'number'
    && typeof storedBounds.height === 'number'
    ? storedBounds
    : null;

  // 尺寸和位置是两个独立的开关（docs/plans/window-geometry.md）：尺寸沿用上一个开关，位置沿用
  // 它下面那个。关掉位置时不带 x / y，BrowserWindow 自己把窗口摆在屏幕中央。
  const size = isRememberWindowSizeEnabled() && stored
    ? { width: stored.width, height: stored.height }
    : DEFAULT_WINDOW_BOUNDS;
  const position = isRememberWindowPositionEnabled() && stored
    && typeof stored.x === 'number' && typeof stored.y === 'number'
    ? { x: stored.x, y: stored.y }
    : {};

  return {
    bounds: { ...size, ...position },
    isMaximized: isRememberWindowSizeEnabled() && Boolean(store.get('WINDOW_IS_MAXIMIZED')),
  };
}

// 记住的尺寸可能来自另一档缩放（例如 100% 时存的 1920×1200，到 150% 屏上工作区只有 1707×1033），
// 直接沿用它会让窗口比屏幕还大。这里按工作区夹一次，并按 16:10 内接（自由布局时只夹尺寸）。
function clampWindowBoundsToWorkArea(bounds) {
  if (!bounds || typeof bounds.width !== 'number' || typeof bounds.height !== 'number') {
    return bounds;
  }
  const display = typeof bounds.x === 'number' && typeof bounds.y === 'number'
    ? screen.getDisplayNearestPoint({
      x: bounds.x + Math.round(bounds.width / 2),
      y: bounds.y + Math.round(bounds.height / 2),
    })
    : screen.getPrimaryDisplay();
  const workArea = display && display.workArea ? display.workArea : null;
  if (!workArea) {
    return bounds;
  }
  const free = isFreeWindowLayoutEnabled();
  const minWidth = Math.min(MAIN_WINDOW_MIN_WIDTH, workArea.width);
  const minHeight = Math.min(MAIN_WINDOW_MIN_HEIGHT, workArea.height);
  let width = Math.min(Math.max(bounds.width, minWidth), workArea.width);
  let height = Math.min(Math.max(bounds.height, minHeight), workArea.height);
  if (!free) {
    height = Math.round(width / MAIN_WINDOW_ASPECT);
    if (height > workArea.height) {
      height = workArea.height;
      width = Math.round(height * MAIN_WINDOW_ASPECT);
    }
    if (width > workArea.width) {
      width = workArea.width;
      height = Math.round(width / MAIN_WINDOW_ASPECT);
    }
  }
  return { ...bounds, width, height };
}

function ensureWindowBoundsVisible(bounds) {
  if (typeof bounds.x !== 'number' || typeof bounds.y !== 'number') {
    return bounds;
  }

  const displays = screen.getAllDisplays();

  if (!displays.length) {
    return bounds;
  }

  const visibleDisplay = displays.find(({ workArea }) => {
    const horizontalOverlap =
      Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x);
    const verticalOverlap =
      Math.min(bounds.y + bounds.height, workArea.y + workArea.height) - Math.max(bounds.y, workArea.y);

    return horizontalOverlap > 0 && verticalOverlap > 0;
  });

  if (visibleDisplay) {
    return bounds;
  }

  const primaryWorkArea = screen.getPrimaryDisplay().workArea;

  return {
    width: Math.min(bounds.width, primaryWorkArea.width),
    height: Math.min(bounds.height, primaryWorkArea.height),
    x: primaryWorkArea.x + Math.max(0, Math.floor((primaryWorkArea.width - Math.min(bounds.width, primaryWorkArea.width)) / 2)),
    y: primaryWorkArea.y + Math.max(0, Math.floor((primaryWorkArea.height - Math.min(bounds.height, primaryWorkArea.height)) / 2)),
  };
}

function persistWindowStateSnapshot(snapshot) {
  if (!snapshot) {
    return;
  }

  const nextState = {
    WINDOW_IS_MAXIMIZED: snapshot.isMaximized,
  };

  if (!snapshot.isMaximized && snapshot.bounds) {
    nextState.WINDOW_BOUNDS = snapshot.bounds;
  }

  store.set(nextState);
}

function clearWindowStateSaveTimer() {
  if (windowStateSaveTimer) {
    clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = null;
  }
}

function saveWindowState(win, options = {}) {
  // A wallpaper window's geometry is dictated by the display; persisting it would clobber the
  // bounds a normal window restores to after leaving wallpaper mode.
  if (!win || win.isDestroyed() || win.__wallpaperGeometry === true || win.__transparentFullscreen === true) {
    return;
  }

  // 两个开关任一打开就要记：只开了「记住位置」时，也得知道上次窗口落在哪儿。
  if (!isRememberWindowSizeEnabled() && !isRememberWindowPositionEnabled()) {
    return;
  }

  const isMaximized = win.isMaximized();
  const snapshot = {
    isMaximized,
    bounds: isMaximized ? null : win.getBounds(),
  };

  if (options.deferred) {
    pendingWindowStateSave = snapshot;
    clearWindowStateSaveTimer();
    windowStateSaveTimer = setTimeout(() => {
      persistWindowStateSnapshot(pendingWindowStateSave);
      pendingWindowStateSave = null;
      windowStateSaveTimer = null;
    }, WINDOW_STATE_SAVE_DEBOUNCE_MS);
    return;
  }

  pendingWindowStateSave = null;
  clearWindowStateSaveTimer();
  persistWindowStateSnapshot(snapshot);
}

// Electron sizes Windows transparent windows to the display without updating isFullScreen().
// Track that path per window so F11 can restore its original bounds on the next press.
function isMainWindowFullscreen(win) {
  return win.__transparentFullscreen === true || win.isFullScreen();
}

function setMainWindowFullscreen(win, fullscreen) {
  if (process.platform === 'win32' && win.__wallpaperWindowTransparent === true) {
    if (isMainWindowFullscreen(win) === fullscreen) {
      return;
    }
    if (fullscreen) {
      saveWindowState(win);
      win.__transparentFullscreenRestoreBounds = win.getBounds();
    }
    win.__transparentFullscreen = fullscreen;
  }
  win.setFullScreen(fullscreen);
}

function isWindowsThumbarSupported() {
  return process.platform === 'win32';
}

function sendThumbarAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send('thumbar-action', action);
}

function updateWindowThumbarButtons(state = {}) {
  if (!isWindowsThumbarSupported() || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  const {
    hasActiveTrack = false,
    canGoPrevious = false,
    canGoNext = false,
    isPlaying = false,
  } = state;

  if (!hasActiveTrack) {
    try {
      return mainWindow.setThumbarButtons([]);
    } catch (error) {
      console.warn('[Electron] Failed to clear Windows thumbar buttons', error);
      return false;
    }
  }

  try {
    return mainWindow.setThumbarButtons([
      {
        tooltip: 'Previous Track',
        icon: THUMBAR_BUTTON_ICONS.previous,
        flags: canGoPrevious ? [] : ['disabled'],
        click: () => sendThumbarAction('previous'),
      },
      {
        tooltip: isPlaying ? 'Pause' : 'Play',
        icon: isPlaying ? THUMBAR_BUTTON_ICONS.pause : THUMBAR_BUTTON_ICONS.play,
        click: () => sendThumbarAction('play-pause'),
      },
      {
        tooltip: 'Next Track',
        icon: THUMBAR_BUTTON_ICONS.next,
        flags: canGoNext ? [] : ['disabled'],
        click: () => sendThumbarAction('next'),
      },
    ]);
  } catch (error) {
    console.warn('[Electron] Failed to set Windows thumbar buttons', error);
    return false;
  }
}

function getDefaultCacheDirectory() {
  return path.join(app.getPath('userData'), 'media-cache');
}

function getConfiguredCacheDirectory() {
  const configured = store.get(CACHE_DIRECTORY_SETTING_KEY);
  return typeof configured === 'string' && configured.trim().length > 0
    ? configured
    : getDefaultCacheDirectory();
}

// The models ship inside the installer - Beat This! final0 and htdemucs, the WebGPU exports both
// runtimes read (electron/analysis/modelPaths.cjs) - and are read from there alone. Earlier versions
// downloaded them, or older forms of them, into userData/models; those copies are deleted once at
// startup (removeDownloadedLeftovers), as nothing reads them any more.
function getDownloadedModelsDirectory() {
  return path.join(app.getPath('userData'), 'models');
}

function getBundledModelsDirectory() {
  // 权重只有一个落点：<数据根>/components/models。开发版由 `npm run models` 下载到仓库
  // data/components/models；打包版从 exe 旁的 data 读。没有 resources/models 这一层兼容目录
  // （2026-12-09：本 fork 还没有用户，不需要迁就老安装包）。
  return app.isPackaged ? null : path.join(__dirname, '..', 'data', 'components', 'models');
}

function getAudioCacheDirectory() {
  return path.join(getConfiguredCacheDirectory(), 'audio');
}

function getCoverCacheDirectory() {
  return path.join(getConfiguredCacheDirectory(), 'cover');
}

// 歌手照片：每个歌手一个子目录，原图就是用户能直接打开的 jpg/png。解码与降采样都在这里做，
// 因为 nativeImage 只有主进程有。降采样口径由策划书定：长边 > 2048 才缩，短边 < 400 拒绝。
const artistImageStore = createArtistImageStore({
  getDirectory: () => path.join(app.getPath('userData'), 'artist-images'),
  createThumbnail: async (source, requestedSize) => {
    const image = nativeImage.createFromBuffer(source);
    if (image.isEmpty()) return null;
    const dimensions = image.getSize();
    const longestEdge = Math.max(dimensions.width, dimensions.height);
    if (longestEdge <= requestedSize) return null;
    const scale = requestedSize / longestEdge;
    const resized = image.resize({
      width: Math.max(1, Math.round(dimensions.width * scale)),
      height: Math.max(1, Math.round(dimensions.height * scale)),
      quality: 'good',
    });
    return { data: resized.toJPEG(84), mimeType: 'image/jpeg' };
  },
  decode: (bytes) => {
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return null;
    const dimensions = image.getSize();
    const longestEdge = Math.max(dimensions.width, dimensions.height);
    if (longestEdge <= 2048) {
      return { width: dimensions.width, height: dimensions.height, resized: bytes };
    }
    const scale = 2048 / longestEdge;
    const resized = image.resize({
      width: Math.max(1, Math.round(dimensions.width * scale)),
      height: Math.max(1, Math.round(dimensions.height * scale)),
      quality: 'good',
    });
    return { width: dimensions.width, height: dimensions.height, resized: resized.toJPEG(90) };
  },
});

// 联网检索只走这一个实例：fetch 用与 AI 相同的系统代理开关，方便用户在自己网络里用。
const artistPhotoSearch = createArtistPhotoSearch({
  fetchImpl: (url, options) => fetchWithOptionalSystemProxy(url, options, store.get('USE_SYSTEM_PROXY_FOR_AI') || false),
});

const localCoverAssetStore = createLocalCoverAssetStore({
  getDirectory: () => getLocalCoverAssetDirectory(app.getPath('userData')),
  resolveArtistPhoto: url => artistImageStore.resolveRequest(url),
  createThumbnail: async (source, requestedSize) => {
    const image = nativeImage.createFromBuffer(source);
    if (image.isEmpty()) return null;
    const dimensions = image.getSize();
    const longestEdge = Math.max(dimensions.width, dimensions.height);
    if (longestEdge <= requestedSize) return null;
    const scale = requestedSize / longestEdge;
    const resized = image.resize({
      width: Math.max(1, Math.round(dimensions.width * scale)),
      height: Math.max(1, Math.round(dimensions.height * scale)),
      quality: 'good',
    });
    return { data: resized.toJPEG(84), mimeType: 'image/jpeg' };
  },
});

// Upgrades kept their old per-cover JSON descriptors; drop them once and keep startup free of them.
void removeLegacyCoverDescriptors(getLocalCoverAssetDirectory(app.getPath('userData')))
  .then((removed) => {
    if (removed > 0) console.log(`[LocalCover] Removed ${removed} legacy cover descriptor file(s)`);
  })
  .catch(error => {
    console.warn('[LocalCover] Failed to remove legacy cover descriptors', error);
  });

function getAudioCacheBaseName(cacheKey) {
  return crypto.createHash('sha256').update(cacheKey).digest('hex');
}

function getAudioCachePaths(cacheKey) {
  const baseName = getAudioCacheBaseName(cacheKey);
  const directory = getAudioCacheDirectory();

  return {
    directory,
    dataPath: path.join(directory, `${baseName}.bin`),
    metaPath: path.join(directory, `${baseName}.json`),
  };
}

function getCoverCachePaths(cacheKey) {
  const baseName = getAudioCacheBaseName(cacheKey);
  const directory = getCoverCacheDirectory();

  return {
    directory,
    dataPath: path.join(directory, `${baseName}.bin`),
    metaPath: path.join(directory, `${baseName}.json`),
  };
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
  refreshTrayMenu();
}

function isMainWindowVisible() {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized());
}

function hideMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.hide();
  refreshTrayMenu();
  return true;
}

function toggleMainWindowVisibility() {
  if (isMainWindowVisible()) {
    return hideMainWindow();
  }

  focusMainWindow();
  return true;
}

function isMinimizeToTrayEnabled() {
  return readStoredBoolean(MINIMIZE_TO_TRAY_SETTING_KEY, false);
}

function setMainWindowSkipTaskbarEnabled(enabled) {
  mainWindowSkipTaskbarEnabled = Boolean(enabled);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setSkipTaskbar(mainWindowSkipTaskbarEnabled);
  }
  refreshTrayMenu();
  return mainWindowSkipTaskbarEnabled;
}

function persistMainWindowSkipTaskbarEnabled(enabled) {
  store.set(HIDE_TASKBAR_ICON_SETTING_KEY, Boolean(enabled));
  return setMainWindowSkipTaskbarEnabled(enabled);
}

function applyRemoteControlAlwaysOnTop(win) {
  if (!win || win.isDestroyed()) {
    return false;
  }

  win.setAlwaysOnTop(remoteControlAlwaysOnTop, 'screen-saver');
  if (remoteControlAlwaysOnTop && typeof win.moveTop === 'function') {
    win.moveTop();
  }
  return remoteControlAlwaysOnTop;
}

function applyRemoteControlSkipTaskbar(win) {
  if (!win || win.isDestroyed()) {
    return false;
  }

  win.setSkipTaskbar(remoteControlSkipTaskbarEnabled);
  return remoteControlSkipTaskbarEnabled;
}

function buildRemoteControlWindowSettings() {
  return {
    hideTitlebar: remoteControlHideTitlebarEnabled,
    clickThrough: remoteControlClickThroughEnabled,
    expandCover: remoteControlExpandCoverEnabled,
    textShade: remoteControlTextShadeEnabled,
    alwaysOnTopSupported: windowAlwaysOnTopSupported,
  };
}

// Applies click-through to the remote window and tells its renderer about its switches.
function applyRemoteControlWindowPresentation(win) {
  if (!win || win.isDestroyed()) {
    return false;
  }

  syncRemoteControlMouseIgnore();
  if (!win.webContents.isDestroyed()) {
    win.webContents.send('remote-control-window-settings-changed', buildRemoteControlWindowSettings());
  }
  return true;
}

// Tray / command palette unlock path: persist, apply, and let the main renderer's store follow.
function setRemoteControlClickThroughEnabled(enabled) {
  remoteControlClickThroughEnabled = Boolean(enabled);
  store.set(REMOTE_CONTROL_CLICK_THROUGH_SETTING_KEY, remoteControlClickThroughEnabled);
  applyRemoteControlWindowPresentation(remoteControlWindow);
  refreshTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wallpaper-mode-changed', getPublicSettings());
  }
  return remoteControlClickThroughEnabled;
}

function applyMainWindowAlwaysOnTop() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  mainWindow.setAlwaysOnTop(mainWindowAlwaysOnTop, 'screen-saver');
  // Electron's setAlwaysOnTop poisons this window's later simple-full-screen presentation
  // (measured on-device: content presented 33pt below the window top, empty menu-bar strip
  // above the wallpaper — sticky for the life of the window). Mark it so the mac wallpaper
  // entry rebuilds the window instead of sinking a poisoned one.
  mainWindow.__macAlwaysOnTopElectronTouched = true;
  if (mainWindowAlwaysOnTop && typeof mainWindow.moveTop === 'function') {
    mainWindow.moveTop();
  }
  return mainWindowAlwaysOnTop;
}

function setMainWindowAlwaysOnTop(enabled) {
  // Always-on-top would fight the wallpaper's desktop-layer z-order, so wallpaper mode refuses it.
  if (Boolean(enabled) && isWallpaperModeEnabled()) {
    return mainWindowAlwaysOnTop;
  }

  mainWindowAlwaysOnTop = Boolean(enabled);
  store.set(MAIN_WINDOW_ALWAYS_ON_TOP_SETTING_KEY, mainWindowAlwaysOnTop);
  applyMainWindowAlwaysOnTop();
  patchRemoteControlSnapshot({
    mainWindowAlwaysOnTop,
  });
  refreshTrayMenu();
  return mainWindowAlwaysOnTop;
}

function isDesktopLyricModeActive() {
  return mainWindowClickThroughEnabled
    && mainWindowAlwaysOnTop
    && isTransparentPlayerBackgroundEnabled()
    && mainWindowSkipTaskbarEnabled;
}

async function setDesktopLyricMode(enabled) {
  const nextEnabled = Boolean(enabled);
  if (nextEnabled && isWallpaperModeEnabled()) {
    return false;
  }

  // The preset has no state of its own: it only applies one exact combination of independent
  // window switches. Drop click-through before a possible window rebuild, then reapply it last.
  setMainWindowClickThroughEnabled(false);
  setMainWindowAlwaysOnTop(nextEnabled);
  persistMainWindowSkipTaskbarEnabled(nextEnabled);
  if (isTransparentPlayerBackgroundEnabled() !== nextEnabled) {
    await setMainWindowTransparentModeFromRemote(nextEnabled);
  }
  if (nextEnabled) {
    setMainWindowClickThroughEnabled(true);
  }
  return nextEnabled;
}

async function resetMainWindowPresentation() {
  return setDesktopLyricMode(false);
}

/**
 * 桌面歌词此刻是什么样。
 *
 * 这个模式没有自己的开关：它就是四个窗口开关同时为真的那一种组合
 * （点击穿透 + 置顶 + 播放背景透明 + 跳过任务栏），所以状态只能读组合，不能读某个变量。
 * supported 讲的是「现在能不能应用」——没有主窗口就没有可整形的对象。
 */
function readDesktopLyricModeState() {
  return {
    active: isDesktopLyricModeActive(),
    wallpaperActive: isWallpaperModeEnabled(),
    supported: Boolean(mainWindow && !mainWindow.isDestroyed()),
  };
}

function notifyDesktopLyricModeChanged() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop-lyric-changed', readDesktopLyricModeState());
  }
}

/**
 * 应用桌面歌词模式，并把结果讲清楚。
 *
 * 壁纸模式优先：壁纸开着时进入桌面歌词会静默失败（见 setDesktopLyricMode），
 * 这里把它变成一条可分辨的结果，让设置页能说明原因而不只是「没反应」。
 * 自动退壁纸要 relaunch，只留在托盘那条路径上（enableDesktopLyricsLeavingWallpaperMode）。
 */
/**
 * 开发态闸门。
 *
 * 这个模式会把整窗变成点击穿透 + 置顶 + 隐藏任务栏，而 dev 实例没有打包版的常驻托盘，
 * 一旦开着就只剩重启能回来（2026-11-18 就这么把人锁在外面一次）。
 * 所以默认在未打包时拒绝进入；要调试就显式给 FOLIA_ALLOW_DESKTOP_LYRIC_DEV=1，
 * 放行后 5 分钟自动回落——够看清楚效果，又不会把调试者关在里面。
 */
const DESKTOP_LYRIC_DEV_OVERRIDE = process.env.FOLIA_ALLOW_DESKTOP_LYRIC_DEV === '1';
const DESKTOP_LYRIC_DEV_REVERT_MS = 5 * 60 * 1000;
let desktopLyricDevRevertTimer = null;

function clearDesktopLyricDevRevert() {
  if (desktopLyricDevRevertTimer) {
    clearTimeout(desktopLyricDevRevertTimer);
    desktopLyricDevRevertTimer = null;
  }
}

function scheduleDesktopLyricDevRevert() {
  clearDesktopLyricDevRevert();
  if (app.isPackaged) {
    return;
  }
  desktopLyricDevRevertTimer = setTimeout(() => {
    desktopLyricDevRevertTimer = null;
    if (!isDesktopLyricModeActive()) {
      return;
    }
    console.warn('[DesktopLyric] dev build: five minutes are up, turning the mode back off');
    void setDesktopLyricMode(false).then(() => {
      refreshTrayMenu();
      notifyDesktopLyricModeChanged();
    });
  }, DESKTOP_LYRIC_DEV_REVERT_MS);
  if (typeof desktopLyricDevRevertTimer.unref === 'function') {
    desktopLyricDevRevertTimer.unref();
  }
}

async function applyDesktopLyricMode(enabled) {
  const nextEnabled = Boolean(enabled);
  if (nextEnabled && isWallpaperModeEnabled()) {
    return { applied: false, reason: 'wallpaper', state: readDesktopLyricModeState() };
  }
  if (nextEnabled && !app.isPackaged && !DESKTOP_LYRIC_DEV_OVERRIDE) {
    console.warn(
      '[DesktopLyric] refused: this build is not packaged, and the mode leaves no way back without a restart. '
        + 'Start with FOLIA_ALLOW_DESKTOP_LYRIC_DEV=1 to try it (it turns itself off after five minutes).'
    );
    return { applied: false, reason: 'dev', state: readDesktopLyricModeState() };
  }

  await setDesktopLyricMode(nextEnabled);
  if (nextEnabled) {
    scheduleDesktopLyricDevRevert();
  } else {
    clearDesktopLyricDevRevert();
  }
  refreshTrayMenu();
  notifyDesktopLyricModeChanged();
  return { applied: true, state: readDesktopLyricModeState() };
}

async function enableDesktopLyricsLeavingWallpaperMode() {
  store.set(WALLPAPER_MODE_SETTING_KEY, false);
  refreshTrayMenu();

  if (process.platform === 'linux') {
    mainWindowAlwaysOnTop = true;
    mainWindowSkipTaskbarEnabled = true;
    store.set(MAIN_WINDOW_ALWAYS_ON_TOP_SETTING_KEY, true);
    store.set(HIDE_TASKBAR_ICON_SETTING_KEY, true);
    store.set(TRANSPARENT_PLAYER_BACKGROUND_SETTING_KEY, true);
    process.env.FOLIA_PENDING_DESKTOP_LYRIC = '1';
    scheduleWallpaperModeRelaunch(false);
    return;
  }

  wallpaperModeRelaunchGeneration += 1;
  const generation = wallpaperModeRelaunchGeneration;
  if (wallpaperModeRelaunchTimer) {
    clearTimeout(wallpaperModeRelaunchTimer);
    wallpaperModeRelaunchTimer = null;
  }
  await relaunchForWallpaperModeChange(false, generation);
  await setDesktopLyricMode(true);
  refreshTrayMenu();
}

function refreshTrayMenu() {
  // The Dock menu shares the tray's triggers (locale, window coming and going); it skips unchanged menus.
  macDockMenu.refresh();
  if (!appTray) {
    return;
  }

  const locale = getMainLocale();
  const hasMainWindow = Boolean(mainWindow && !mainWindow.isDestroyed());
  const remoteOpen = Boolean(remoteControlWindow && !remoteControlWindow.isDestroyed());
  const wallpaperOn = isWallpaperModeEnabled();
  // Reset only has something to undo while the window sits in a non-default presentation.
  const canResetPresentation = hasMainWindow && (
    mainWindowClickThroughEnabled
    || mainWindowAlwaysOnTop
    || isTransparentPlayerBackgroundEnabled()
    || mainWindowSkipTaskbarEnabled
  );
  // One flat level, grouped by separators: window presence, whole-window modes, the individual
  // switches those modes are made of, then reset and quit. Every switch is one click away, and a
  // mode and its parts stay visible together so the checkboxes explain each other. The one
  // submenu is the wallpaper display: a list to pick from, not a switch.
  const wallpaperDisplayItem = isWallpaperModeSupportedPlatform() ? buildWallpaperDisplayTrayItem(locale) : null;
  const menu = Menu.buildFromTemplate([
    {
      label: isMainWindowVisible() ? locale.trayHideWindow : locale.trayShowWindow,
      enabled: hasMainWindow,
      click: () => {
        toggleMainWindowVisibility();
      },
    },
    {
      label: locale.trayOpenRemote,
      type: 'checkbox',
      checked: remoteOpen,
      click: () => {
        // Both createRemoteControlWindow and the window's 'closed' handler refresh the tray.
        if (remoteControlWindow && !remoteControlWindow.isDestroyed()) {
          remoteControlWindow.close();
        } else {
          createRemoteControlWindow();
        }
      },
    },
    ...(shouldShowRemoteUnlockTrayItem({ remoteOpen, clickThrough: remoteControlClickThroughEnabled }) ? [{
      label: locale.trayUnlockRemote,
      click: () => {
        setRemoteControlClickThroughEnabled(false);
      },
    }] : []),
    { type: 'separator' },
    {
      label: locale.trayDesktopLyricMode,
      type: 'checkbox',
      checked: isDesktopLyricModeActive(),
      enabled: hasMainWindow,
      click: () => {
        const nextEnabled = !isDesktopLyricModeActive();
        if (nextEnabled && isWallpaperModeEnabled()) {
          // 从壁纸模式进桌面歌词要先退出壁纸，那一步会 relaunch，只能走这条托盘路径。
          void enableDesktopLyricsLeavingWallpaperMode();
          return;
        }
        // 与设置页同一个入口：应用、刷新托盘、把新状态广播给渲染进程。
        void applyDesktopLyricMode(nextEnabled);
      },
    },
    ...(isWallpaperModeSupportedPlatform() ? [{
      label: locale.trayToggleWallpaperMode,
      type: 'checkbox',
      checked: isWallpaperModeEnabled(),
      click: () => {
        const nextEnabled = !isWallpaperModeEnabled();
        // Entering is a user-initiated switch, so the first entry asks for confirmation through the
        // renderer and then enters through save-settings. Once the renderer has recorded that first
        // entry, there is no dialog left to show: enter directly instead of bringing the window
        // forward for nothing. Leaving never needs a confirmation.
        if (
          nextEnabled &&
          !readStoredBoolean(WALLPAPER_ENTRY_CONFIRMED_SETTING_KEY, false) &&
          requestWallpaperEntryConfirmation({ mainWindow, focusMainWindow, isClickThroughActive: () => mainWindowClickThroughEnabled })
        ) {
          // The click already flipped the checkbox; nothing is entered until the user confirms.
          refreshTrayMenu();
          return;
        }
        // NOTE: no Electron window calls here. Calling setAlwaysOnTop/setIgnoreMouseEvents
        // on the window right before the entry poisons the upcoming simple-full-screen
        // presentation (measured on-device: the content is presented 33pt low, leaving an
        // empty menu-bar strip above the wallpaper). The wallpaper entry asserts click-
        // through and the always-on-top state itself (state-only flip + level sink).
        store.set(WALLPAPER_MODE_SETTING_KEY, nextEnabled);
        if (nextEnabled) {
          // Either the renderer already accepted the warning, or it could not answer (destroyed,
          // loading, crashed, click-through) and the click wins over the dialog. Entering counts
          // as the first use either way, so the next tray click must not ask again.
          store.set(WALLPAPER_ENTRY_CONFIRMED_SETTING_KEY, true);
        }
        refreshTrayMenu();
        scheduleWallpaperModeRelaunch(nextEnabled);
      },
    }] : []),
    ...(wallpaperDisplayItem ? [wallpaperDisplayItem] : []),
    { type: 'separator' },
    {
      label: locale.trayTransparentBackground,
      type: 'checkbox',
      checked: isTransparentPlayerBackgroundEnabled(),
      enabled: hasMainWindow && !(process.platform === 'win32'
        && isWindowsWallpaperMode()
        && !isWindowsWallpaperTransparentSupported()),
      click: () => {
        void setMainWindowTransparentModeFromRemote(!isTransparentPlayerBackgroundEnabled()).then(() => {
          refreshTrayMenu();
        });
      },
    },
    {
      label: locale.trayToggleClickThrough,
      type: 'checkbox',
      checked: mainWindowClickThroughEnabled,
      enabled: hasMainWindow && !wallpaperOn,
      click: () => {
        setMainWindowClickThroughEnabled(!mainWindowClickThroughEnabled);
      },
    },
    {
      // Native Wayland ignores the request; the label says so, since a tray menu has no tooltip on Linux.
      label: windowAlwaysOnTopSupported ? locale.trayAlwaysOnTop : locale.trayAlwaysOnTopUnavailable,
      type: 'checkbox',
      checked: windowAlwaysOnTopSupported && mainWindowAlwaysOnTop,
      enabled: hasMainWindow && !wallpaperOn && windowAlwaysOnTopSupported,
      click: () => {
        setMainWindowAlwaysOnTop(!mainWindowAlwaysOnTop);
      },
    },
    {
      label: locale.trayHideTaskbar,
      type: 'checkbox',
      checked: mainWindowSkipTaskbarEnabled,
      enabled: hasMainWindow && !wallpaperOn,
      click: () => {
        persistMainWindowSkipTaskbarEnabled(!mainWindowSkipTaskbarEnabled);
      },
    },
    { type: 'separator' },
    {
      label: locale.trayResetWindow,
      enabled: canResetPresentation,
      click: () => {
        void resetMainWindowPresentation().then(() => {
          refreshTrayMenu();
        });
      },
    },
    { type: 'separator' },
    {
      label: locale.trayQuit,
      click: () => {
        app.quit();
      },
    },
  ]);

  appTray.setContextMenu(menu);
  appTray.setToolTip('Folia');
}

function ensureTray() {
  if (appTray) {
    refreshTrayMenu();
    return appTray;
  }

  try {
    appTray = new Tray(createTrayIconImage());
  } catch (error) {
    console.error('[Electron] Failed to create tray icon', error);
    return null;
  }

  appTray.on('click', () => {
    if (!isMainWindowVisible()) {
      focusMainWindow();
    }
  });
  refreshTrayMenu();
  return appTray;
}

// One main process at a time; the second launch focuses the first one and quits.
function acquireSingleInstanceLock() {
  return app.requestSingleInstanceLock();
}

async function ensureSystemProxySession() {
  const ses = session.defaultSession;
  await ses.setProxy({ mode: 'system' });
  await ses.forceReloadProxyConfig();
  await ses.closeAllConnections();
  return ses;
}

function isFileSystemPermission(permission) {
  return permission === 'fileSystem' || permission === 'filesystem';
}

function isFontAccessPermission(permission) {
  return permission === 'local-fonts';
}

function isClipboardWritePermission(permission) {
  return permission === 'clipboard-sanitized-write';
}

function isSpeakerSelectionPermission(permission) {
  return permission === 'speaker-selection';
}

function isAudioMediaPermission(permission, details) {
  if (permission !== 'media') {
    return false;
  }

  const mediaType = details?.mediaType;
  return mediaType === 'audio' || mediaType === 'unknown' || typeof mediaType === 'undefined';
}

function isAllowedMainWindowPermission(permission, details) {
  return (
    isFileSystemPermission(permission) ||
    isFontAccessPermission(permission) ||
    isClipboardWritePermission(permission) ||
    isSpeakerSelectionPermission(permission) ||
    isAudioMediaPermission(permission, details) ||
    permission === 'unknown'
  );
}

function isTrustedMainWindowContents(webContents) {
  return Boolean(
    mainWindow &&
    !mainWindow.isDestroyed() &&
    webContents &&
    webContents.id === mainWindow.webContents.id
  );
}

function isTrustedRemoteControlContents(webContents) {
  return Boolean(
    remoteControlWindow &&
    !remoteControlWindow.isDestroyed() &&
    webContents &&
    webContents.id === remoteControlWindow.webContents.id
  );
}

// The first-party predicate: the two windows that run the app with the preload - the main window and
// the remote-control window, which runs the same app and therefore the same online providers.
// Comparing webContents identity rejects every other window; it cannot stop script already running
// inside a trusted window - that is the CSP and preload layer's job, not this check's. A function
// declaration so that handlers registered anywhere in this file can name it.
function isFirstPartyWindowContents(event) {
  return isTrustedMainWindowContents(event.sender) || isTrustedRemoteControlContents(event.sender);
}

// IPC 处理函数只给第一方窗口：别的来源直接拒（D605，登记在 dev/dedicatus/ipcChannels.mjs）。
function firstParty(channel, handler) {
  return createSenderGuardedHandler({ channel, isTrusted: isFirstPartyWindowContents, handler });
}

// 带 preload 的第一方窗口不开别的窗口，也不导航到应用以外的页面（D605 复核，2026-11-08）：window.open、
// target="_blank"、中键点链接开出来的窗口会继承同一个 preload；窗口自己导航到外面的页面，那个页面同样带着
// preload，还会被上面的判断当成第一方。外面的地址一律交给系统浏览器（openExternalUrl 只放行 http(s)）。
function isolateFirstPartyWindow(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openExternalUrl(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isSameAppPage(win.webContents.getURL(), url)) return;
    event.preventDefault();
    void openExternalUrl(url);
  });
}

// 应用自己的页面：开发版（vite）与打包版（本地静态服务）都是同一个源
// http://localhost:3000，见 electron/appOrigin.cjs。查询参数可以不同。
function isSameAppPage(currentUrl, nextUrl) {
  try {
    const current = new URL(currentUrl);
    const next = new URL(nextUrl);
    if (current.protocol === 'file:') return next.protocol === 'file:' && next.pathname === current.pathname;
    return next.origin === current.origin;
  } catch {
    return false;
  }
}

function getMainWindowUrl() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return '';
  }

  return mainWindow.webContents.getURL() || '';
}

function normalizeOrigin(value) {
  if (!value) {
    return '';
  }

  try {
    return new URL(value).origin;
  } catch {
    return '';
  }
}

function isTrustedMainWindowRequest(webContents, requestingOrigin, details) {
  if (isTrustedMainWindowContents(webContents)) {
    return true;
  }

  const mainWindowUrl = getMainWindowUrl();
  const mainWindowOrigin = normalizeOrigin(mainWindowUrl);
  const requestOrigin = normalizeOrigin(requestingOrigin);
  const requestUrlOrigin = normalizeOrigin(details?.requestingUrl);

  if (!mainWindowOrigin) {
    return false;
  }

  return requestOrigin === mainWindowOrigin || requestUrlOrigin === mainWindowOrigin;
}

function setupFileSystemAccessPermissionHandlers() {
  const ses = session.defaultSession;

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const trustedMainWindow = isTrustedMainWindowRequest(webContents, requestingOrigin, details);
    const allowedPermission = isAllowedMainWindowPermission(permission, details);

    if (!trustedMainWindow || !allowedPermission) {
      return false;
    }

    return true;
  });

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const trustedMainWindow = isTrustedMainWindowRequest(webContents, details?.requestingUrl, details);
    const allowedPermission = isAllowedMainWindowPermission(permission, details);

    if (!trustedMainWindow || !allowedPermission) {
      return callback(false);
    }

    callback(true);
  });
}

function normalizeDebugSelector(selector) {
  if (typeof selector !== 'string') {
    return '';
  }

  return selector.trim().slice(0, 512);
}

async function withMainWindowDebugger(task) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('Main window is not available.');
  }

  const { debugger: webDebugger } = mainWindow.webContents;
  const attachedHere = !webDebugger.isAttached();

  if (attachedHere) {
    webDebugger.attach('1.3');
  }

  try {
    await webDebugger.sendCommand('DOM.enable');
    await webDebugger.sendCommand('CSS.enable');
    return await task(webDebugger);
  } finally {
    if (attachedHere && webDebugger.isAttached()) {
      webDebugger.detach();
    }
  }
}

async function getRenderedFontReport(selector) {
  const normalizedSelector = normalizeDebugSelector(selector);

  if (!normalizedSelector) {
    throw new Error('A non-empty CSS selector is required.');
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('Main window is not available.');
  }

  const elementSummary = await mainWindow.webContents.executeJavaScript(`
    (() => {
      const element = document.querySelector(${JSON.stringify(normalizedSelector)});
      if (!element) {
        return null;
      }

      const style = window.getComputedStyle(element);
      return {
        selector: ${JSON.stringify(normalizedSelector)},
        tagName: element.tagName,
        className: element.className || '',
        textSample: (element.textContent || '').trim().slice(0, 160),
        declaredFontFamily: style.fontFamily,
        declaredFontSize: style.fontSize,
        declaredFontWeight: style.fontWeight,
      };
    })()
  `, true);

  if (!elementSummary) {
    throw new Error(`No element matched selector: ${normalizedSelector}`);
  }

  const platformFonts = await withMainWindowDebugger(async (webDebugger) => {
    const { root } = await webDebugger.sendCommand('DOM.getDocument', { depth: -1 });
    const { nodeId } = await webDebugger.sendCommand('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: normalizedSelector,
    });

    if (!nodeId) {
      throw new Error(`No element matched selector: ${normalizedSelector}`);
    }

    const result = await webDebugger.sendCommand('CSS.getPlatformFontsForNode', { nodeId });
    return Array.isArray(result.fonts) ? result.fonts : [];
  });

  return {
    ...elementSummary,
    platformFonts,
  };
}

async function fetchWithOptionalSystemProxy(url, options, useSystemProxy) {
  if (!useSystemProxy) {
    return fetch(url, options);
  }

  const ses = await ensureSystemProxySession();
  const proxy = await ses.resolveProxy(typeof url === 'string' ? url : url.url);
  console.log('[AI Proxy] resolved proxy for request:', proxy);
  return bindSafeNetFetch(electronNet, ses)(url, options);
}

// External links are restricted to http(s) before reaching shell.openExternal: any other scheme
// would be handed to the OS as a protocol launch (file:// opens local paths, ms-settings: reaches
// system panes, anything else depends on what the machine has registered). Scope, stated plainly:
// this limits what an untrusted URL can trigger once a renderer is compromised or a compromised
// surface feeds strings here - it is not privilege escalation by itself, and the registered protocol
// handlers decide the impact. Every in-app caller passes a plain https URL, so the allowlist costs
// nothing. The validation and the opener live in externalUrlPolicy.cjs so both can be loaded and
// tested without starting the app; this file wires the production shell into that factory.
const openExternalUrl = createExternalUrlOpener({
  openExternal: (resolved) => shell.openExternal(resolved),
  // 不把被拒的字符串写进日志：它本身就是不可信内容。
  onBlocked: () => console.warn('[main] blocked openExternal for a non-http(s) URL'),
});

function getGeminiResponseSchema() {
  return {
    type: 'OBJECT',
    properties: {
      light: {
        type: 'OBJECT',
        description: 'Theme optimized for light/daylight mode',
        properties: {
          name: { type: 'STRING', description: 'A creative name for this light theme in Chinese, strictly limited to 10 characters or less' },
          description: { type: 'STRING', description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
          backgroundColor: { type: 'STRING', description: 'Hex code for light background (whites, creams, pastels)' },
          primaryColor: { type: 'STRING', description: 'Hex code for main text (dark color for contrast)' },
          accentColor: { type: 'STRING', description: 'Hex code for highlighted text/effects' },
          secondaryColor: { type: 'STRING', description: 'Hex code for secondary elements (must contrast with light bg)' },
          wordColors: {
            type: 'ARRAY',
            description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
            items: {
              type: 'OBJECT',
              properties: {
                word: { type: 'STRING' },
                color: { type: 'STRING' },
              },
              required: ['word', 'color'],
            },
          },
          lyricsIcons: {
            type: 'ARRAY',
            description: 'List of Lucide icon names related to the source text',
            items: { type: 'STRING' }
          },
        },
        required: ['name', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor'],
      },
      dark: {
        type: 'OBJECT',
        description: 'Theme optimized for dark/midnight mode',
        properties: {
          name: { type: 'STRING', description: 'A creative name for this dark theme in Chinese, strictly limited to 10 characters or less' },
          description: { type: 'STRING', description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
          backgroundColor: { type: 'STRING', description: 'Hex code for dark background (deep colors)' },
          primaryColor: { type: 'STRING', description: 'Hex code for main text (light color for contrast)' },
          accentColor: { type: 'STRING', description: 'Hex code for highlighted text/effects' },
          secondaryColor: { type: 'STRING', description: 'Hex code for secondary elements (must contrast with dark bg)' },
          wordColors: {
            type: 'ARRAY',
            description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
            items: {
              type: 'OBJECT',
              properties: {
                word: { type: 'STRING' },
                color: { type: 'STRING' },
              },
              required: ['word', 'color'],
            },
          },
          lyricsIcons: {
            type: 'ARRAY',
            description: 'List of Lucide icon names related to the source text',
            items: { type: 'STRING' }
          },
        },
        required: ['name', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor'],
      },
    },
    required: ['light', 'dark'],
  };
}

const THEME_JSON_SCHEMA_NAME = 'dual_theme';
// What the theme's answer needs. Attempts that cannot switch reasoning off get room for it on top
// (shared/ai/aiTasks.mjs), so this no longer depends on the provider.
const THEME_MAX_OUTPUT_TOKENS = 8192;
const THEME_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    light: {
      type: 'object',
      additionalProperties: false,
      description: 'Theme optimized for light/daylight mode',
      properties: {
        name: { type: 'string', description: 'A creative name for this light theme in Chinese, strictly limited to 10 characters or less' },
        description: { type: 'string', description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
        backgroundColor: { type: 'string', description: 'Hex code for light background' },
        primaryColor: { type: 'string', description: 'Hex code for main text (dark)' },
        accentColor: { type: 'string', description: 'Hex code for highlighted text/effects' },
        secondaryColor: { type: 'string', description: 'Hex code for secondary elements' },
        wordColors: {
          type: 'array',
          description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              word: { type: 'string' },
              color: { type: 'string' },
            },
            required: ['word', 'color'],
          },
        },
        lyricsIcons: {
          type: 'array',
          description: 'List of Lucide icon names related to the source text',
          items: { type: 'string' }
        },
      },
      required: ['name', 'description', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor', 'wordColors', 'lyricsIcons'],
    },
    dark: {
      type: 'object',
      additionalProperties: false,
      description: 'Theme optimized for dark/midnight mode',
      properties: {
        name: { type: 'string', description: 'A creative name for this dark theme in Chinese, strictly limited to 10 characters or less' },
        description: { type: 'string', description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
        backgroundColor: { type: 'string', description: 'Hex code for dark background' },
        primaryColor: { type: 'string', description: 'Hex code for main text (light)' },
        accentColor: { type: 'string', description: 'Hex code for highlighted text/effects' },
        secondaryColor: { type: 'string', description: 'Hex code for secondary elements' },
        wordColors: {
          type: 'array',
          description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              word: { type: 'string' },
              color: { type: 'string' },
            },
            required: ['word', 'color'],
          },
        },
        lyricsIcons: {
          type: 'array',
          description: 'List of Lucide icon names related to the source text',
          items: { type: 'string' }
        },
      },
      required: ['name', 'description', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor', 'wordColors', 'lyricsIcons'],
    },
  },
  required: ['light', 'dark'],
};

/** The saved prompt overrides, read at request time so a save applies to the next request. */
function aiPromptOverrides() {
  return promptOverridesOf(store.get('AI_PROMPT_OVERRIDES'));
}

/** The instructions for one task: the text the user saved, else the built-in prompt. */
function aiSystemPrompt(task, fallback, language) {
  return overriddenPrompt(fallback, aiPromptOverrides(), task, language);
}

function buildThemeSystemPrompt(includeSchemaText = false, override = '') {
  const instructionPrompt = typeof override === 'string' && override.trim() ? override : `Analyze the mood of the provided song source text and generate TWO visual theme configurations for a music player - one for LIGHT mode and one for DARK mode.

DUAL THEME REQUIREMENTS:
1. Generate TWO complete themes: one optimized for LIGHT/DAYLIGHT mode, one for DARK/MIDNIGHT mode.
2. Both themes should capture the SAME emotional essence of the source text, but with appropriate color palettes for their respective modes.
3. The theme names must be in Chinese and strictly limited to 10 characters or less. They should reflect both the mood AND the mode (e.g., "忧郁破晓" for light, "忧郁子夜" for dark).
4. The theme description must be a brief, emotional sentence in Chinese (strictly limited to 15 to 30 Chinese characters) reflecting a stream-of-consciousness style with youth and literary characteristics, capturing a listener's immediate emotional reaction to this song. Do not write formal analytical text. Must be written from a first-person listener perspective.
   GUIDELINES FOR THE EXPRESSIVE STYLE:
   - Stream of Consciousness & Literary Vibe: Emphasize poetic, reflective, or introspective thoughts (e.g., emotional connection, existential thoughts, quiet solitude).
   - Youth & Nostalgia: Associate the mood with nostalgic memories of youth, dreams, seasons, or romantic longing.
   - Spatial & Situational Synesthesia: Translate the music's vibe into a vivid situation, atmosphere, weather, or imagery (e.g., summer breeze, starry sky, quiet room).
   Examples for reference: "戴上耳机的那一刻，喧嚣的世界瞬间消失了。", "然后，这份爱编织了太阳和所有星星", "你的世界，也包括我在内吗？", "微醺的夏夜吹拂过一阵海风。", "青春是一种眺望的姿态！", "仿佛回到了那个满是汽水味和单车后座的夏天。"。

SOURCE MODE:
1. If 'Pure instrumental' is yes, the source text below is the song title of a pure instrumental track, not lyrics.
2. If 'Pure instrumental' is no, the source text below is a lyrics snippet.
3. Base your mood inference only on the provided source text.

COLOR & THEME GENERATION WORKFLOW:
1. First, identify 10-20 key emotional standalone words from the source text that represent the core mood and atmosphere of the song.
2. Assign a specific, representative color to each of these key emotional standalone words under 'wordColors'.
3. Based on the emotional direction and colors of these identified words, construct the overall color palettes (backgroundColor, primaryColor, secondaryColor, accentColor) for the light and dark themes.
4. Coordinated Colors: The colors assigned in 'wordColors' must be designed in coordination and harmony with the overall color schemes of the themes.

LIGHT THEME RULES:
- Use LIGHT backgrounds. Avoid defaulting to pure white background for every light theme. Generate diverse and rich light-colored backgrounds (e.g., warm creams, soft pastel blues, pale sage greens, gentle peach, warm sands, pale lavenders) that directly match the song's mood.
- Ensure text/icons are dark enough for contrast, but avoid defaulting to pure black (#000000). Generate a very dark tone that coordinates with the background color's hue (e.g., deep navy, dark charcoal, dark plum).
- 'accentColor' must be visible against the light background.

DARK THEME RULES:
- Use DARK backgrounds. Avoid generic pure black backgrounds; use rich, diverse dark colors (e.g., deep midnight blue, dark forest green, charcoal gray, dark plum, deep chocolate, burgundy) matching the song's mood.
- Ensure text/icons are light enough for contrast, but avoid defaulting to pure white (#ffffff). Generate a very bright, soft tone that coordinates with the background color's hue (e.g., soft sky blue, pale mint green, light warm cream).
- 'accentColor' must contrast with the dark background and should be creatively derived from the song's specific mood (e.g., soft blues, mint greens, warm corals, lavender, pale gold) rather than defaulting to generic bright yellow.

SHARED RULES FOR BOTH THEMES:
1. 'secondaryColor': MUST have sufficient contrast against 'backgroundColor'.
2. 'wordColors' and 'lyricsIcons' should be the SAME for both themes (they represent the source text's meaning).

IMPORTANT for 'wordColors':
1. Extract 10-20 emotional standalone words. For Latin-script text, each 'word' MUST be one complete word only, not a phrase.
2. CRITICAL: Do NOT include punctuation, apostrophes, curly quotes, hyphens, or spaces in Latin-script 'word' values. Use clean whole words like "train", "gone", "hidden", "cities"; do NOT return "train’s gone", "well-hidden", "set me free", or "shun the light".
3. Avoid function words such as articles, prepositions, pronouns, particles, and auxiliaries (for example: the, a, an, to, me, and, of, in, on).
4. For CJK lyrics, short meaningful semantic terms may contain multiple CJK characters, but do not select single particles unless they are emotionally meaningful.
5. The 'word' field MUST match text from the source snippet after removing surrounding punctuation. If the pure-instrumental title is very short, using the exact full title as a phrase is allowed.

IMPORTANT for 'lyricsIcons':
1. Identify 3-5 visual concepts/objects mentioned in or strongly implied by the source text.
2. Return them as valid Lucide React icon names (PascalCase).`;

  const schemaPrompt = includeSchemaText ? `
Response MUST be a valid JSON object. Do not include markdown formatting like \`\`\`json. Just the raw JSON.

JSON Schema:
${JSON.stringify(THEME_JSON_SCHEMA, null, 2)}` : '';

  return `${instructionPrompt}${schemaPrompt}`;
}

function buildThemeSourcePrompt(snippet, isPureMusic, songTitle) {
  return `Pure instrumental: ${isPureMusic ? 'yes' : 'no'}
${isPureMusic && songTitle ? `Song title: ${songTitle}\n` : ''}Source snippet:
${snippet}`;
}

const fsp = fs.promises;

async function ensureAudioCacheDirectory() {
  await fsp.mkdir(getAudioCacheDirectory(), { recursive: true });
}

async function hasAudioCacheEntry(cacheKey) {
  const { dataPath } = getAudioCachePaths(cacheKey);

  try {
    await fsp.access(dataPath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function readAudioCacheEntry(cacheKey) {
  const { dataPath, metaPath } = getAudioCachePaths(cacheKey);

  try {
    const [dataBuffer, rawMeta] = await Promise.all([
      fsp.readFile(dataPath),
      fsp.readFile(metaPath, 'utf-8').catch(() => null),
    ]);

    // Mark it as recently used, so pruning evicts by last play rather than by first download.
    // Access time would say this without a write, but Windows ships with atime updates off, so
    // the only field that survives a round trip is the one we set ourselves.
    const now = new Date();
    fsp.utimes(dataPath, now, now).catch(() => {});

    let mimeType = 'audio/mpeg';
    if (rawMeta) {
      try {
        const parsedMeta = JSON.parse(rawMeta);
        if (typeof parsedMeta.mimeType === 'string' && parsedMeta.mimeType.trim()) {
          mimeType = parsedMeta.mimeType;
        }
      } catch {
        // Ignore malformed metadata and keep the default content type.
      }
    }

    return {
      found: true,
      data: dataBuffer,
      mimeType,
    };
  } catch {
    return {
      found: false,
      data: null,
      mimeType: null,
    };
  }
}

/**
 * Lists original cached files for shared pruning and storage statistics.
 */
async function listAudioCacheEntries() {
  const audioDirectory = getAudioCacheDirectory();
  try {
    const names = (await fsp.readdir(audioDirectory)).filter((name) => name.endsWith('.bin'));
    return Promise.all(names.map(async (name) => {
      const stat = await fsp.stat(path.join(audioDirectory, name));
      return { name, size: stat.size, usedAt: stat.mtimeMs };
    }));
  } catch {
    return [];
  }
}

async function removeAudioCacheEntry(name) {
  if (!/^[a-zA-Z0-9_-]+\.bin$/.test(String(name || ''))) return;
  const base = path.join(getAudioCacheDirectory(), name.replace(/\.bin$/, ''));
  await Promise.allSettled([
    fsp.rm(`${base}.bin`, { force: true }),
    fsp.rm(`${base}.json`, { force: true }),
  ]);
}

/** Every file the media-cache budget counts: the audio cache. */
async function listMediaCacheEntries() {
  const audioEntries = await listAudioCacheEntries();
  return audioEntries.map(entry => ({ ...entry, name: `audio:${entry.name}` }));
}

/** Prunes the audio cache to its budget. */
async function pruneMediaCache(limitBytes) {
  const resolvedLimit = resolveCacheLimit(limitBytes);
  if (resolvedLimit === Infinity) return;

  try {
    const entries = await listMediaCacheEntries();
    for (const name of selectEvictions(entries, resolvedLimit)) {
      if (name.startsWith('audio:')) await removeAudioCacheEntry(name.slice('audio:'.length));
    }
  } catch (error) {
    console.warn('[AudioCache] Failed to prune media cache directories', error);
  }
}

async function writeAudioCacheEntry(cacheKey, data, mimeType, limitBytes) {
  const { dataPath, metaPath } = getAudioCachePaths(cacheKey);
  await ensureAudioCacheDirectory();

  const buffer = Buffer.isBuffer(data)
    ? data
    : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data);

  await Promise.all([
    fsp.writeFile(dataPath, buffer),
    fsp.writeFile(metaPath, JSON.stringify({
      cacheKey,
      mimeType: mimeType || 'audio/mpeg',
      size: buffer.byteLength,
      updatedAt: Date.now(),
    }), 'utf-8'),
  ]);

  await pruneMediaCache(limitBytes);
}

async function getAudioCacheUsageBytes() {
  try {
    return (await listMediaCacheEntries()).reduce((total, entry) => total + entry.size, 0);
  } catch {
    return 0;
  }
}

async function getAudioCacheStats() {
  try {
    const entries = await listMediaCacheEntries();

    return {
      size: entries.reduce((total, entry) => total + entry.size, 0),
      count: entries.length,
    };
  } catch {
    return {
      size: 0,
      count: 0,
    };
  }
}

async function clearAudioCacheDirectory() {
  try {
    await Promise.all([
      fsp.rm(getAudioCacheDirectory(), { recursive: true, force: true }),
    ]);
  } catch (error) {
    console.warn('[AudioCache] Failed to clear cache directory', error);
  }
}

async function ensureCoverCacheDirectory() {
  await fsp.mkdir(getCoverCacheDirectory(), { recursive: true });
}

async function readCoverCacheEntry(cacheKey) {
  const { dataPath, metaPath } = getCoverCachePaths(cacheKey);
  try {
    const [dataBuffer, rawMeta] = await Promise.all([
      fsp.readFile(dataPath),
      fsp.readFile(metaPath, 'utf-8').catch(() => null),
    ]);
    if (dataBuffer.byteLength === 0) {
      await Promise.allSettled([fsp.rm(dataPath, { force: true }), fsp.rm(metaPath, { force: true })]);
      return { found: false, data: null, mimeType: null };
    }
    try {
      const parsedMeta = rawMeta ? JSON.parse(rawMeta) : null;
      const validMeta = parsedMeta
        && parsedMeta.cacheKey === cacheKey
        && typeof parsedMeta.mimeType === 'string'
        && parsedMeta.mimeType.startsWith('image/')
        && parsedMeta.size === dataBuffer.byteLength;
      if (!validMeta) throw new Error('Invalid cover cache metadata');
      return { found: true, data: dataBuffer, mimeType: parsedMeta.mimeType };
    } catch {
      await Promise.allSettled([fsp.rm(dataPath, { force: true }), fsp.rm(metaPath, { force: true })]);
      return { found: false, data: null, mimeType: null };
    }
  } catch {
    return { found: false, data: null, mimeType: null };
  }
}

async function writeCoverCacheEntry(cacheKey, data, mimeType) {
  const { dataPath, metaPath } = getCoverCachePaths(cacheKey);
  await ensureCoverCacheDirectory();
  const buffer = Buffer.isBuffer(data)
    ? data
    : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
  if (buffer.byteLength === 0) throw new Error('Cannot persist an empty cover payload');
  if (typeof mimeType !== 'string' || !mimeType.startsWith('image/')) {
    throw new Error('Cover cache only accepts image payloads');
  }
  await Promise.all([
    fsp.writeFile(dataPath, buffer),
    fsp.writeFile(metaPath, JSON.stringify({
      cacheKey,
      mimeType: mimeType || 'application/octet-stream',
      size: buffer.byteLength,
      updatedAt: Date.now(),
    }), 'utf-8'),
  ]);
}

async function removeCoverCacheEntry(cacheKey) {
  const { dataPath, metaPath } = getCoverCachePaths(cacheKey);
  await Promise.allSettled([fsp.rm(dataPath, { force: true }), fsp.rm(metaPath, { force: true })]);
}

async function getCoverCacheUsageBytes() {
  try {
    const entries = await fsp.readdir(getCoverCacheDirectory(), { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.bin')) continue;
      total += (await fsp.stat(path.join(getCoverCacheDirectory(), entry.name))).size;
    }
    return total;
  } catch {
    return 0;
  }
}

async function clearCoverCacheDirectory() {
  try {
    await fsp.rm(getCoverCacheDirectory(), { recursive: true, force: true });
  } catch (error) {
    console.warn('[CoverCache] Failed to clear cache directory', error);
  }
}

function isElectronDevRuntime() {
  return process.env.ELECTRON_DEV === 'true' || process.env.NODE_ENV === 'development';
}

// 开发版与打包版都从这里进：同一个 origin（electron/appOrigin.cjs）。
// 否则 localStorage / IndexedDB 会按 origin 分家，用户「换一个版本，曲库就没了」。
function loadAppEntry(win, query = {}) {
  win.loadURL(appEntryUrl(query));
}


function isTransparentPlayerBackgroundEnabled() {
  return Boolean(store.get(TRANSPARENT_PLAYER_BACKGROUND_SETTING_KEY));
}

function isFreeWindowLayoutEnabled() {
  return store.get(FREE_WINDOW_LAYOUT_SETTING_KEY) === true;
}

// 「记住自定义窗口尺寸」默认开：原来就一直记在 WINDOW_BOUNDS / WINDOW_IS_MAXIMIZED。
// 关掉以后每次按 1280×800 起窗，也不写回尺寸（但最大化仍然允许）。
function isRememberWindowSizeEnabled() {
  return store.get(REMEMBER_WINDOW_SIZE_SETTING_KEY) !== false;
}

// 「记住窗口位置」默认关：起窗落在屏幕中央，只有人明确打开才回到上次的位置。
function isRememberWindowPositionEnabled() {
  return store.get(REMEMBER_WINDOW_POSITION_SETTING_KEY) === true;
}

// 主窗口几何的唯一实现（docs/plans/window-geometry.md）：
// - 默认：最小 1280×800、锁 16:10、允许最大化；吸附靠 resize/move 纠正法（Electron 没有禁用吸附的开关）。
// - 自由布局：任意比例、允许吸附、下限 960×640。
// - 工作区装不下 1280×800（例如 150% 缩放的 1080p）：降级到 1024×640，该会话放行非 16:10。
function applyWindowGeometryRules(win) {
  if (!win || win.isDestroyed() || win.__wallpaperGeometry) {
    return;
  }
  const workArea = screen.getPrimaryDisplay().workArea;
  const free = isFreeWindowLayoutEnabled();
  const fits = workArea.width >= MAIN_WINDOW_MIN_WIDTH && workArea.height >= MAIN_WINDOW_MIN_HEIGHT;
  const minWidth = free ? MAIN_WINDOW_FREE_MIN_WIDTH : (fits ? MAIN_WINDOW_MIN_WIDTH : Math.min(1024, workArea.width));
  const minHeight = free ? MAIN_WINDOW_FREE_MIN_HEIGHT : (fits ? MAIN_WINDOW_MIN_HEIGHT : Math.min(640, workArea.height));
  win.setMinimumSize(minWidth, minHeight);
  win.__lockAspect = !free && fits;

  if (!win.__aspectCorrectionInstalled) {
    win.__aspectCorrectionInstalled = true;
    const correct = () => {
      if (!win.__lockAspect || win.isDestroyed() || win.isMaximized() || win.isFullScreen()) {
        return;
      }
      const bounds = win.getBounds();
      if (bounds.height <= 0) {
        return;
      }
      if (Math.abs(bounds.width / bounds.height - MAIN_WINDOW_ASPECT) <= MAIN_WINDOW_ASPECT_TOLERANCE) {
        return;
      }
      // 最大化退出时 Windows 可能先把「最大化时的尺寸」报上来，按宽度算高度会得到比屏幕还高的数值，
      // 看上去就是"没变回来"。所以既记住最近一次合法的小窗边界，也把纠正结果夹在工作区里。
      const display = screen.getDisplayMatching(bounds);
      const workArea = display && display.workArea ? display.workArea : screen.getPrimaryDisplay().workArea;
      if (Math.abs(bounds.width / bounds.height - MAIN_WINDOW_ASPECT) <= MAIN_WINDOW_ASPECT_TOLERANCE) {
        win.__normalBounds = { ...bounds };
        return;
      }
      let nextHeight = Math.round(bounds.width / MAIN_WINDOW_ASPECT);
      let nextWidth = bounds.width;
      if (nextHeight > workArea.height) {
        nextHeight = workArea.height;
        nextWidth = Math.max(minWidth, Math.round(workArea.height * MAIN_WINDOW_ASPECT));
      }
      if (nextWidth === bounds.width && nextHeight === bounds.height) {
        return;
      }
      win.setBounds({ ...bounds, width: nextWidth, height: nextHeight });
    };
    const restoreAfterMaximize = () => {
      if (win.isDestroyed() || !win.__lockAspect) {
        return;
      }
      const remembered = win.__normalBounds;
      if (!remembered) {
        return;
      }
      win.setBounds(remembered);
    };
    win.on('resize', correct);
    win.on('move', correct);
    // 再点一次「最大化」必须回到小窗：Windows 的还原时序不稳定，等它落定后按记住的边界放回去。
    win.on('unmaximize', () => {
      setTimeout(restoreAfterMaximize, 80);
    });
  }

  if (win.__lockAspect) {
    const bounds = win.getBounds();
    const targetWidth = Math.max(minWidth, bounds.width);
    const targetHeight = Math.max(minHeight, Math.round(targetWidth / MAIN_WINDOW_ASPECT));
    if (bounds.width !== targetWidth || bounds.height !== targetHeight) {
      win.setBounds({ ...bounds, width: targetWidth, height: targetHeight });
    }
  }
}

function rememberWindowPlaybackHandoff(handoff) {
  if (!handoff) {
    return false;
  }

  return windowPlaybackHandoffStore.save(handoff);
}

function resolvePendingWindowPlaybackHandoffRequest(requestId, handoff) {
  const pendingRequest = pendingWindowPlaybackHandoffRequests.get(requestId);
  rememberWindowPlaybackHandoff(handoff);

  if (!pendingRequest) {
    return false;
  }

  clearTimeout(pendingRequest.timeoutId);
  pendingWindowPlaybackHandoffRequests.delete(requestId);
  pendingRequest.resolve(handoff || null);
  return true;
}

function requestWindowPlaybackHandoff(timeoutMs = WINDOW_PLAYBACK_HANDOFF_REQUEST_TIMEOUT_MS) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.resolve(null);
  }

  const requestId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.randomBytes(16).toString('hex');

  return new Promise((resolve) => {
    const timeoutId = setTimeout(() => {
      pendingWindowPlaybackHandoffRequests.delete(requestId);
      resolve(null);
    }, timeoutMs);

    pendingWindowPlaybackHandoffRequests.set(requestId, {
      resolve,
      timeoutId,
    });

    try {
      lastWindowPlaybackHandoffRequestAt = Date.now();
      mainWindow.webContents.send('window-playback-handoff-requested', { requestId });
    } catch (error) {
      clearTimeout(timeoutId);
      pendingWindowPlaybackHandoffRequests.delete(requestId);
      console.warn('[Electron] Failed to request window playback handoff', error);
      resolve(null);
    }
  });
}

// Generation of the rebuilds the main process starts for reasons of its own: a newer one supersedes
// one still waiting for the page's answer.
let mainProcessWindowRebuildGeneration = 0;

/**
 * Rebuilds the main window for a reason of the main process's own (the desktop's transparency, the
 * wallpaper helper given up). The page is asked for its playback first, like every other rebuild:
 * the players outside the window (mpv, a provider's own player) outlive it and go on to the next
 * window, never left sounding with nobody following them. `stillWanted` is asked again once the page
 * has answered: the rebuild may not be needed anymore by then.
 */
async function rebuildMainWindowWithPlaybackHandoff(reason, stillWanted = () => true) {
  mainProcessWindowRebuildGeneration += 1;
  const generation = mainProcessWindowRebuildGeneration;
  const handoff = await requestWindowPlaybackHandoff();
  if (generation !== mainProcessWindowRebuildGeneration || !stillWanted()) {
    console.log('[Electron] main window rebuild no longer needed', { reason });
    return false;
  }
  console.log('[Electron] rebuilding the main window', { reason, withHandoff: Boolean(handoff) });
  recreateMainWindowWithTransparencyMode(isTransparentPlayerBackgroundEnabled(), handoff);
  return true;
}

// The players outside the window, which outlive it (a provider's companion or program of its own).
// A rebuild that hands nothing on to the next window stops them: no window follows them any more, and
// the window that did can no longer reach them once it is replaced (its requests are refused).
function clearPendingWindowPlaybackHandoffRequests() {
  for (const [requestId, pendingRequest] of pendingWindowPlaybackHandoffRequests.entries()) {
    clearTimeout(pendingRequest.timeoutId);
    pendingRequest.resolve(null);
    pendingWindowPlaybackHandoffRequests.delete(requestId);
  }
}

/** The snapshot without its queue, for sends that do not change it (the remote keeps the last one). */
function withoutRemoteControlQueue(snapshot) {
  const { queue: _queue, ...rest } = snapshot;
  return rest;
}

function patchRemoteControlSnapshot(patch) {
  if (!latestRemoteControlSnapshot) {
    return;
  }

  // updatedAt stays: it is when the main window read the playback time, and the time is not re-read here.
  latestRemoteControlSnapshot = {
    ...latestRemoteControlSnapshot,
    ...patch,
  };
  sendRemoteControlSnapshot(withoutRemoteControlQueue(latestRemoteControlSnapshot));
}

function publishMainWindowClickThroughState() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  mainWindow.webContents.send('main-window-click-through-changed', {
    enabled: mainWindowClickThroughEnabled,
    unlockHoverActive: mainWindowClickThroughUnlockHover,
  });
  refreshTrayMenu();
  return true;
}

function isCursorInsideMainWindowClickThroughUnlockHotspot() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  const bounds = mainWindow.getBounds();
  const cursor = screen.getCursorScreenPoint();
  const scale = process.platform === 'darwin' ? mainWindow.webContents.getZoomFactor() : 1;
  // Docked DevTools can make the page narrower than the native window.
  return isCursorInsideUnlockHotspot({
    bounds, cursor,
    hotspot: resolveUnlockHotspot(MAIN_WINDOW_CLICK_THROUGH_UNLOCK_HOTSPOT, {
      nativeTrafficLights: mainWindow.__nativeTrafficLights === true,
      side: mainWindowUnlockHoverRequests.getSide(),
    }),
    side: mainWindowUnlockHoverRequests.getSide(),
    viewportWidth: process.platform === 'darwin' ? mainWindowUnlockHoverRequests.getViewportWidth() : null,
    viewportOrigin: process.platform === 'darwin' ? mainWindowUnlockHoverRequests.getViewportOrigin(bounds) : null,
    scale,
  });
}

const mainWindowUnlockHoverRequests = createUnlockHoverRequests({
  platform: process.platform,
  pollCursor: () => syncMainWindowClickThroughUnlockHoverFromCursor(),
  setHover: (active) => setMainWindowClickThroughUnlockHover(active),
});

function syncMainWindowClickThroughUnlockHoverFromCursor() {
  if (!mainWindowClickThroughEnabled) {
    return false;
  }

  return setMainWindowClickThroughUnlockHover(isCursorInsideMainWindowClickThroughUnlockHotspot());
}

function startMainWindowClickThroughUnlockHoverMonitor() {
  if (mainWindowClickThroughUnlockHoverTimer) {
    return;
  }
  // Wayland exposes neither window position nor a global cursor: getBounds() sits at (0,0) and
  // getCursorScreenPoint() stays (0,0), so this poll would read "outside" every tick and fight the
  // renderer's mousemove hit test (the unlock button blinks every interval and can't be clicked).
  // The renderer keeps receiving mouse-move while ignoring there, so it drives the hotspot alone.
  if (process.platform === 'linux' && onWayland) {
    return;
  }

  syncMainWindowClickThroughUnlockHoverFromCursor();
  mainWindowClickThroughUnlockHoverTimer = setInterval(
    syncMainWindowClickThroughUnlockHoverFromCursor,
    MAIN_WINDOW_CLICK_THROUGH_UNLOCK_HOVER_INTERVAL_MS
  );
}

function stopMainWindowClickThroughUnlockHoverMonitor() {
  if (!mainWindowClickThroughUnlockHoverTimer) {
    return;
  }

  clearInterval(mainWindowClickThroughUnlockHoverTimer);
  mainWindowClickThroughUnlockHoverTimer = null;
}

function applyMainWindowMouseIgnoreState() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  mainWindow.setIgnoreMouseEvents(
    mainWindowClickThroughEnabled && !mainWindowClickThroughUnlockHover,
    { forward: true }
  );
  publishMainWindowClickThroughState();
  return true;
}

function setMainWindowClickThroughEnabled(enabled) {
  // Refuse to enable on wallpaper modes: Windows sinks the window below the desktop-icon layer,
  // where real clicks never reach it; the live macOS session forces the window mouse-transparent
  // at the full-screen presentation layer, where an unlock hotspot would eat the desktop clicks
  // the session forwards through its tap. The state stays off.
  if (Boolean(enabled) && (isWindowsWallpaperMode() || isMacWallpaperActive)) {
    return mainWindowClickThroughEnabled;
  }

  mainWindowClickThroughEnabled = Boolean(enabled);
  if (!mainWindowClickThroughEnabled) {
    mainWindowClickThroughUnlockHover = false;
    stopMainWindowClickThroughUnlockHoverMonitor();
  }

  applyMainWindowMouseIgnoreState();
  if (mainWindowClickThroughEnabled) {
    startMainWindowClickThroughUnlockHoverMonitor();
  }
  refreshTrayMenu();
  patchRemoteControlSnapshot({
    mainWindowClickThroughEnabled,
  });
  return mainWindowClickThroughEnabled;
}

function setMainWindowClickThroughUnlockHover(active) {
  const nextActive = Boolean(active) && mainWindowClickThroughEnabled;
  if (mainWindowClickThroughUnlockHover === nextActive) {
    return mainWindowClickThroughUnlockHover;
  }

  mainWindowClickThroughUnlockHover = nextActive;
  applyMainWindowMouseIgnoreState();
  return mainWindowClickThroughUnlockHover;
}

function sendRemoteControlSnapshot(snapshot) {
  if (!remoteControlWindow || remoteControlWindow.isDestroyed()) {
    return false;
  }

  remoteControlWindow.webContents.send('remote-control-snapshot', snapshot);
  return true;
}

// The remote window is draggable by everything that is not a button, and on Windows a drag
// region is non-client area: the page gets no mouse events over it. So "is the pointer in the
// window" is answered here, from the cursor's screen position, and pushed to the page when it
// changes. Click-through never reports the pointer: the page must not light up under a cursor
// it cannot serve.
// "In the window" is the whole window, also the empty part left of the card in use: the idle
// look's large cover fills that part, so a pointer resting there must not swap the looks back
// and forth. That part lets clicks through while the cursor is over it; the cursor is then in the
// window, so the card is in use and the part is empty.
// On a Wayland session this cannot be answered: a client is told neither where the cursor is
// on the screen nor where its own window is. There nothing is polled, the question is answered
// with null, and the page uses its own mouse events instead.
const REMOTE_CONTROL_POINTER_POLL_INTERVAL_MS = 80;
let remoteControlPointerInside = false;
let remoteControlPointerTimer = null;
let remoteControlMouseIgnored = false;

function isCursorInsideRemoteControlWindow() {
  const win = remoteControlWindow;
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized() || remoteControlClickThroughEnabled) {
    return false;
  }

  const bounds = win.getBounds();
  const cursor = screen.getCursorScreenPoint();
  return cursor.x >= bounds.x
    && cursor.x < bounds.x + bounds.width
    && cursor.y >= bounds.y
    && cursor.y < bounds.y + bounds.height;
}

function syncRemoteControlPointerInside() {
  const inside = isCursorInsideRemoteControlWindow();
  if (inside === remoteControlPointerInside) {
    return;
  }

  remoteControlPointerInside = inside;
  if (remoteControlWindow && !remoteControlWindow.isDestroyed() && !remoteControlWindow.webContents.isDestroyed()) {
    remoteControlWindow.webContents.send('remote-control-pointer-inside', inside);
  }
}

// The whole window ignores the mouse in click-through; otherwise only the part left of the card.
function syncRemoteControlMouseIgnore() {
  const win = remoteControlWindow;
  if (!win || win.isDestroyed()) {
    return;
  }

  const ignore = remoteControlClickThroughEnabled
    || (!onWayland && isPointOverRemoteControlStrip(win.getBounds(), screen.getCursorScreenPoint()));
  if (ignore !== remoteControlMouseIgnored) {
    remoteControlMouseIgnored = applyRemoteControlMouseIgnore(win, ignore);
  }
}

function pollRemoteControlPointer() {
  syncRemoteControlPointerInside();
  syncRemoteControlMouseIgnore();
}

// Dragged past the outer left edge of the screens, the idle look's cover would be cut off. On
// Windows the move can be held there as it happens; elsewhere a move cannot be refused. With the
// cover collapsed only the card in use is held, so it can reach the edge.
function keepRemoteControlCoverOnScreen(win, event, newBounds) {
  const x = clampRemoteControlWindowX(
    newBounds,
    screen.getAllDisplays().map(display => display.bounds),
    remoteControlExpandCoverEnabled,
  );
  if (x !== newBounds.x) {
    // Windows then keeps the window where this puts it, and the drag slides along the edge.
    event.preventDefault();
    // setBounds rather than setPosition: this window's size is fixed (resizable: false, min ===
    // max; only showing the queue changes it). Stating it on every move keeps the window the size
    // the page is laid out to, instead of leaving the platform to re-derive it.
    const { width, height } = getRemoteControlWindowBounds(newBounds, remoteControlQueueExpansion);
    win.setBounds({ x, y: newBounds.y, width, height });
  }
}

// Switching the cover back on where the card was dragged to the edge: the strip left of the card
// is off screen, so the window steps right until the cover fits, as a drag would have held it.
function bringRemoteControlCoverOnScreen(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) {
    return;
  }

  const bounds = win.getBounds();
  const x = clampRemoteControlWindowX(bounds, screen.getAllDisplays().map(display => display.bounds), true);
  if (x !== bounds.x) {
    const { width, height } = getRemoteControlWindowBounds(bounds, remoteControlQueueExpansion);
    win.setBounds({ x, y: bounds.y, width, height });
  }
}

// The play queue opens below or above the card, wherever the screen has room
// (getRemoteControlQueueExpansion), so the window grows that way and the card stays where it is.
// While shown it keeps that side; a queue that gets longer or shorter only changes the height.
// What is remembered as the window's spot is always the card's (getRemoteControlCardPosition).
let remoteControlQueueExpansion = null;

function resizeRemoteControlWindow(win, bounds) {
  const current = win.getBounds();
  // min === max: open the limit on the side the window moves to first, or the platform clamps it.
  if (bounds.height >= current.height) {
    win.setMaximumSize(bounds.width, bounds.height);
    win.setMinimumSize(bounds.width, bounds.height);
  } else {
    win.setMinimumSize(bounds.width, bounds.height);
    win.setMaximumSize(bounds.width, bounds.height);
  }
  win.setBounds(bounds);
}

/**
 * Shows the queue `wantedHeight` px tall (null hides it); returns where it went, or null. With
 * `preview` it only says where it would go: the page anchors the card on that side first, so the
 * window can then grow without the card moving. `direction` is the side the page anchored for; it
 * is kept while it has room, as is the side of a queue already shown.
 */
function setRemoteControlQueueExpansion(win, wantedHeight, { preview = false, direction = null } = {}) {
  if (!win || win.isDestroyed()) {
    return null;
  }

  const card = getRemoteControlCardPosition(win.getBounds(), remoteControlQueueExpansion);
  const cardBounds = getRemoteControlWindowBounds(card, null);
  const next = Number.isFinite(wantedHeight) && wantedHeight > 0
    ? getRemoteControlQueueExpansion(
      cardBounds,
      onWayland ? null : screen.getDisplayMatching(cardBounds).workArea,
      wantedHeight,
      remoteControlQueueExpansion?.direction ?? direction,
    )
    : null;
  if (preview) {
    return next;
  }
  if (next?.direction !== remoteControlQueueExpansion?.direction || next?.height !== remoteControlQueueExpansion?.height) {
    console.info('[RemoteControl] Queue', next ? `shown ${next.direction}, ${next.height} px` : 'hidden');
  }
  remoteControlQueueExpansion = next;
  resizeRemoteControlWindow(win, getRemoteControlWindowBounds(card, next));
  return next;
}

// Where the remote control window last sat, read back safely. A position saved on a display that is
// no longer there (monitor unplugged, resolution changed) falls back to the centred default: what is
// drawn (the whole window, or only the card in use with the cover collapsed) has to fit inside one
// display's work area, so it never opens off-screen or under the taskbar.
function getRestoredRemoteControlWindowPosition() {
  const saved = store.get(REMOTE_CONTROL_WINDOW_POSITION_SETTING_KEY);
  return resolveRemoteControlWindowPosition(
    saved,
    screen.getAllDisplays().map(display => display.workArea),
    remoteControlExpandCoverEnabled,
  );
}

function createRemoteControlWindow() {
  if (remoteControlWindow && !remoteControlWindow.isDestroyed()) {
    remoteControlWindow.setTitle(REMOTE_CONTROL_WINDOW_TITLE);
    applyRemoteControlAlwaysOnTop(remoteControlWindow);
    applyRemoteControlSkipTaskbar(remoteControlWindow);
    applyRemoteControlWindowPresentation(remoteControlWindow);
    remoteControlWindow.show();
    remoteControlWindow.focus();
    broadcastPlaybackSyncBridgeStatus();
    refreshTrayMenu();
    return remoteControlWindow;
  }

  // Only resized to show the play queue: the idle look and the card in use are both drawn in this size.
  const workArea = screen.getPrimaryDisplay().workArea;
  const position = getRestoredRemoteControlWindowPosition()
    ?? getInitialRemoteControlWindowPosition(workArea);
  const win = new BrowserWindow({
    modal: false,
    x: position.x,
    y: position.y,
    width: REMOTE_CONTROL_WINDOW_WIDTH,
    height: REMOTE_CONTROL_WINDOW_HEIGHT,
    minWidth: REMOTE_CONTROL_WINDOW_WIDTH,
    minHeight: REMOTE_CONTROL_WINDOW_HEIGHT,
    maxWidth: REMOTE_CONTROL_WINDOW_WIDTH,
    maxHeight: REMOTE_CONTROL_WINDOW_HEIGHT,
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    title: REMOTE_CONTROL_WINDOW_TITLE,
    name: 'folia-remote',
    autoHideMenuBar: true,
    resizable: false,
    minimizable: true,
    maximizable: false,
    alwaysOnTop: remoteControlAlwaysOnTop,
    skipTaskbar: remoteControlSkipTaskbarEnabled,
    icon: APP_ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });

  remoteControlWindow = win;
  isolateFirstPartyWindow(win);
  remoteControlQueueExpansion = null;
  remoteControlPointerInside = false;
  remoteControlMouseIgnored = false;
  clearInterval(remoteControlPointerTimer);
  remoteControlPointerTimer = onWayland
    ? null
    : setInterval(pollRemoteControlPointer, REMOTE_CONTROL_POINTER_POLL_INTERVAL_MS);
  broadcastPlaybackSyncBridgeStatus();
  // Capture exclusion belongs to the fourth background only: a reload must not leave the window out
  // of every screenshot from then on. The page turns it back on when it needs it.
  win.webContents.on('did-start-loading', () => {
    if (!win.isDestroyed()) {
      win.setContentProtection(false);
    }
  });
  win.on('page-title-updated', (event) => {
    event.preventDefault();
    win.setTitle(REMOTE_CONTROL_WINDOW_TITLE);
  });
  if (process.platform === 'win32') {
    win.on('will-move', (event, newBounds) => keepRemoteControlCoverOnScreen(win, event, newBounds));
  }
  // Remember where the window last sat: after a drag, and again when it closes so an undragged
  // window keeps the spot it opened on.
  // macOS fires 'moved' on every frame of a drag and electron-store rewrites config.json
  // synchronously on each set, so the save after a move waits until the window has settled, the
  // same way the main window's state is saved; 'close' saves at once and drops the pending one.
  let remoteControlPositionSaveTimer = null;
  const clearRemoteControlPositionSaveTimer = () => {
    clearTimeout(remoteControlPositionSaveTimer);
    remoteControlPositionSaveTimer = null;
  };
  const persistRemoteControlPosition = () => {
    clearRemoteControlPositionSaveTimer();
    if (!win.isDestroyed()) {
      const { x, y } = getRemoteControlCardPosition(win.getBounds(), remoteControlQueueExpansion);
      store.set(REMOTE_CONTROL_WINDOW_POSITION_SETTING_KEY, { x, y });
    }
  };
  win.on('moved', () => {
    clearRemoteControlPositionSaveTimer();
    remoteControlPositionSaveTimer = setTimeout(persistRemoteControlPosition, WINDOW_STATE_SAVE_DEBOUNCE_MS);
  });
  win.on('close', persistRemoteControlPosition);
  applyRemoteControlAlwaysOnTop(win);
  syncRemoteControlMouseIgnore();
  loadAppEntry(win, { remote: '1' });

  win.once('ready-to-show', () => {
    win.setTitle(REMOTE_CONTROL_WINDOW_TITLE);
    applyRemoteControlAlwaysOnTop(win);
    applyRemoteControlWindowPresentation(win);
    if (latestRemoteControlSnapshot) {
      sendRemoteControlSnapshot(latestRemoteControlSnapshot);
    }
  });

  win.on('closed', () => {
    clearRemoteControlPositionSaveTimer();
    if (remoteControlWindow === win) {
      remoteControlWindow = null;
      remoteControlQueueExpansion = null;
      clearInterval(remoteControlPointerTimer);
      remoteControlPointerTimer = null;
    }
    broadcastPlaybackSyncBridgeStatus();
    refreshTrayMenu();
  });

  refreshTrayMenu();
  return win;
}

function sanitizeVideoExportSize(size) {
  const width = Math.round(Number(size?.width));
  const height = Math.round(Number(size?.height));

  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 320 || height < 320) {
    return null;
  }

  return {
    width: Math.min(width, 3840),
    height: Math.min(height, 3840),
  };
}

// Resize the main window so its content area renders exactly the requested export size in
// physical pixels. Recording captures the main webContents itself (see
// setupVideoExportDisplayMediaHandler), so only the content area matters: OS window
// decoration, DWM borders and the window manager never reach the captured frames, and content
// that extends past the screen edge is still rendered and captured. Content usually lands a
// pixel or two above the preset (DPR rounding); the renderer's frame pipeline crops that off.
function fitMainWindowBoundsToExportSize(exportSize) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return null;
  }

  const exportDpr = mainWindow.__dpr && mainWindow.__dpr > 0 ? mainWindow.__dpr : 1;
  const cssWidth = Math.max(1, Math.round(exportSize.width / exportDpr));
  const cssHeight = Math.max(1, Math.round(exportSize.height / exportDpr));
  mainWindow.setContentSize(cssWidth, cssHeight, false);

  // Keep the window on whichever display it already lives on and center it there. Windows
  // larger than the work area are allowed to overflow it; the capture does not depend on it.
  const workArea = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
  const bounds = mainWindow.getBounds();
  // `| 0` folds Math.round's -0 (an overflowing window centered on an origin-0 display) into
  // 0; Electron's integer conversion rejects -0.
  mainWindow.setPosition(
    Math.round(workArea.x + (workArea.width - bounds.width) / 2) | 0,
    Math.round(workArea.y + (workArea.height - bounds.height) / 2) | 0,
    false,
  );

  return { exportDpr, cssWidth, cssHeight };
}

// Video export records the main window's own webContents (Chromium tab capture) instead of
// picking an OS window out of desktopCapturer. Matching that window by id or title is
// unreliable — under Wayland the portal returns nameless sources whose ids never match
// getMediaSourceId() (#632) — and a window capture also drags in DWM decoration. Tab capture
// needs no OS capture permission, keeps rendering when the window is covered, and its frames
// are exactly the content area. Requests are granted only to the main window while an export
// has prepared the window, so nothing else can silently capture the player.
function setupVideoExportDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const requester = request.frame ? electronWebContents.fromFrame(request.frame) : null;
    if (remoteControlWindow && !remoteControlWindow.isDestroyed() && requester === remoteControlWindow.webContents) {
      const bounds = remoteControlWindow.getBounds();
      const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y });
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => {
          const source = sources.find((item) => String(item.display_id) === String(display.id)) ?? sources[0];
          callback(source ? { video: source } : {});
        })
        .catch(() => callback({}));
      return;
    }
    if (!videoExportWindowRestoreState || !isTrustedMainWindowContents(requester)) {
      callback({});
      return;
    }

    callback({ video: mainWindow.webContents.mainFrame });
  });
}

function createWindow(options = {}) {
  const { showImmediately = true } = options;
  // Windows wallpaper mode: an ordinary frameless window that the helper parents into the
  // WorkerW layer right after creation. It covers the whole display, but the window type stays
  // default.
  const useWindowsWallpaper = isWindowsWallpaperMode();
  const useWallpaperGeometry = useWindowsWallpaper;
  const { bounds: storedBounds, isMaximized: storedMaximized } = getStoredWindowState();
  // Wallpaper geometry covers the *whole* display, not just its work area: the wallpaper belongs
  // behind the taskbar as well. It goes to the display chosen in Settings while it is connected;
  // without a choice the target follows the app window (see windowsWallpaperTarget.cjs).
  const wallpaperBounds = useWindowsWallpaper ? getWallpaperTargetBounds() : null;
  const windowBounds = wallpaperBounds
    || clampWindowBoundsToWorkArea(ensureWindowBoundsVisible(storedBounds));
  const isMaximized = useWallpaperGeometry ? false : storedMaximized;
  // Classic-desktop wallpaper windows must be opaque (see the attach-mode note above); the
  // window remembers what it was built as so the reconcile path can detect mismatches.
  const useTransparentWindow = isTransparentPlayerBackgroundEnabled()
    && !(useWindowsWallpaper && !isWindowsWallpaperTransparentSupported());
  // macOS 正常模式：开了「原生红绿灯」设置才用 hidden 标题栏替代自绘窗口按钮；
  // 壁纸模式仍是完全无边框，沉进桌面层的窗口不能带着红绿灯。默认关，关时与主线行为一致。
  const useMacNativeTrafficLights = process.platform === 'darwin'
    && !isWallpaperModeEnabled()
    && !useWallpaperGeometry
    && readStoredBoolean(USE_NATIVE_MAC_TRAFFIC_LIGHTS_SETTING_KEY, false);
  const enableNativeBlur = store.get('enable_player_page_native_blur') === true;
  let win;
  try {
    win = new BrowserWindow({
      ...windowBounds,
      // 中间那条缝固定 380 / 300，两侧还得留出卡片墙：再窄下去缝里的导航会折成两排。
      // 壁纸模式下几何由 helper 决定，这里的最小值不参与，所以只在普通窗口里收紧。
      minWidth: useWallpaperGeometry ? 350 : Math.min(MAIN_WINDOW_MIN_WIDTH, screen.getPrimaryDisplay().workArea.width),
      minHeight: useWallpaperGeometry ? 100 : Math.min(MAIN_WINDOW_MIN_HEIGHT, screen.getPrimaryDisplay().workArea.height),
      // macOS 正常模式：hidden 标题栏保留系统红绿灯，内容仍铺满整窗；
      // 其余平台（以及 mac 壁纸模式）保持完全无边框。
      ...(useMacNativeTrafficLights
        ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 11 } }
        : { frame: false }),
      transparent: useTransparentWindow,
      hasShadow: !useTransparentWindow,
      // Windows wallpaper mode must drop WS_THICKFRAME entirely: with it, Windows treats the
      // window as frame-bearing and the geometry work leaves frame-width gaps at the screen
      // edges (and the pre-attach bounds get adjusted off the requested display rect).
      thickFrame: process.platform === 'win32' ? !useTransparentWindow && !useWindowsWallpaper : undefined,
      backgroundColor: (useTransparentWindow || enableNativeBlur) ? '#00000000' : '#09090b',
      vibrancy: (!useTransparentWindow && enableNativeBlur) && process.platform === 'darwin' ? 'fullscreen-ui' : undefined,
      backgroundMaterial: (!useTransparentWindow && enableNativeBlur) && process.platform === 'win32' ? 'acrylic' : undefined,
      autoHideMenuBar: true,
      icon: APP_ICON_PATH,
      skipTaskbar: mainWindowSkipTaskbarEnabled,
      // Desktop windows already live below every normal window; alwaysOnTop is meaningless here.
      alwaysOnTop: useWallpaperGeometry ? false : mainWindowAlwaysOnTop,
      // A wallpaper window must not be user-resizable; the helper owns the geometry.
      // NOTE: the key must be omitted entirely in normal mode — passing `resizable: undefined`
      // makes Electron treat the option as false and create a non-resizable window.
      ...(useWindowsWallpaper ? { resizable: false } : {}),
      // Same for dragging: moving a wallpaper window out of the desktop geometry (e.g. out of the
      // WorkerW hierarchy on Windows) breaks the wallpaper. Key omitted in normal mode, same
      // undefined-option caveat as `resizable` above.
      ...(useWallpaperGeometry ? { movable: false } : {}),
      show: showImmediately,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true, // Disable for local app
        backgroundThrottling: false
      }
    });
  } catch (error) {
    console.error('[Wallpaper] Failed to create main window', error);
    throw error;
  }
  win.__wallpaperWindowTransparent = useTransparentWindow;
  // 软比例：拖动时挡住"竖成牙签"或"横成一条"的形态，不打断正常缩放，也不锁死比例。
  // 壁纸窗口的几何归 helper 管，这里跳过。
  if (!useWallpaperGeometry) {
    // 下限 / 比例 / 纠正都在一处（含渲染进程 resizeTo 能绕过的情形）。
    applyWindowGeometryRules(win);
  }
  // 这个窗口是不是带着系统红绿灯建的：设置改了要到下次建窗才生效，渲染层和解锁热区都按窗口实际的样子来。
  win.__nativeTrafficLights = useMacNativeTrafficLights;
  win.__wallpaperGeometry = useWallpaperGeometry;
  win.__transparentFullscreen = false;

  if (process.platform === 'win32' && useTransparentWindow) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.key !== 'F11' || input.isAutoRepeat) {
        return;
      }
      event.preventDefault();
      if (!isWallpaperModeEnabled()) {
        setMainWindowFullscreen(win, !isMainWindowFullscreen(win));
      }
    });
  }

  macDockMenu.attach(win);

  // A window that stops answering: only noted, for the watchdog and the crash dialog below. There
  // is no mod system to reopen the window without.
  win.on('unresponsive', () => {
    win.__stoppedAnswering = true;
  });
  win.on('responsive', () => {
    // It answers again: the question is no longer true, so it is taken down.
    noteWindowNotStuck(win);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    // Whatever ended it, the page that may have been stuck is gone.
    noteWindowNotStuck(win);
    if (win === mainWindow && shouldReloadMainRenderer(win, details)) {
      win.__rendererCrashReloads.push(Date.now());
      win.webContents.reload();
      return;
    }
    // Windows: a renderer crash kills only the page — the BrowserWindow (and its place in the
    // WorkerW) survives, so the helper keeps the still-valid hwnd and must NOT be touched.
    // Reloading the webContents restores the UI in place; the full window rebuild
    // (rebuildWindowsWallpaperSession) is reserved for the window-destroyed case where the
    // WorkerW teardown took the window with it.
    // macOS: same in-place reload — the desktop level / all-spaces / click-through live on the
    // BrowserWindow, which a page crash does not destroy, and the new page re-reads the stored
    // wallpaper_mode through the usual settings sync.
    const crashed = details?.reason === 'crashed' && !win.isDestroyed();
    const macWallpaperCrash = process.platform === 'darwin' && isMacWallpaperMode();
    if ((useWindowsWallpaper || macWallpaperCrash) && crashed) {
      win.webContents.reload();
      return;
    }
    // The main page is gone and nothing loads it again (killed, out of memory, crashed past the
    // reload limit): mpv must not play on behind a dead window. A reloaded page (above) adopts it.
    if (win === mainWindow) {
      void hifiSession.stop();
    }
  });

  // Wallpaper windows: re-assert the full display bounds before the caller shows the window, so it
  // is full-size the moment it appears.
  if (useWallpaperGeometry) {
    win.setBounds(wallpaperBounds);
  }

  // 首屏加载遮罩默认是不透明的（index.html 里的 #app-splash）。壁纸窗口沉在桌面层，盖它就等于在桌面上
  // 铺一块底，所以整个不画（splash=0）；透明播放背景的主窗口同样不能有不透明底，但那只是「底」不能有，
  // 启动屏上的 F 还是该画——传 splash=bare：遮罩留透明底，只画色块。
  loadAppEntry(win, useWallpaperGeometry ? { splash: '0' } : (useTransparentWindow ? { splash: 'bare' } : {}));
  // DevTools 默认不开（2026-11-21）：它会占掉窗口右侧、让阅读窗口尺寸的人以为是应用尺寸。
  // 需要时设 FOLIA_OPEN_DEVTOOLS=1，detach 成独立窗口，不挤主窗口。
  if (isElectronDevRuntime() && process.env.FOLIA_OPEN_DEVTOOLS === '1') {
    win.webContents.openDevTools({ mode: 'detach' });
  }

  if (isMaximized) {
    win.maximize();
  }

  mainWindow = win;
  if (win && typeof win.once === 'function') {
    startupTrace.mark('main', 'windowCreated');
    win.once('ready-to-show', () => startupTrace.mark('main', 'windowReadyToShow'));
    win.once('show', () => startupTrace.mark('main', 'windowShow'));
    win.webContents.once('did-finish-load', () => startupTrace.mark('main', 'didFinishLoad'));
  }
  isolateFirstPartyWindow(win);
  if (useMacNativeTrafficLights) {
    // 先藏起来，等渲染层按标题栏 reveal 再放出，避免启动时红绿灯常驻在沉浸页面上。
    // 常驻标题栏设置的用户由渲染层随即打开（那个设置只存在渲染层，这里读不到）。
    try {
      win.setWindowButtonVisibility(false);
    } catch {
      // setWindowButtonVisibility 只在 macOS 且窗口带红绿灯时有意义。
    }
  }
  backgroundThrottling.attach(win);
  ensureTray();
  setMainWindowSkipTaskbarEnabled(mainWindowSkipTaskbarEnabled);
  // Full initializer, not just applyMainWindowMouseIgnoreState(): when click-through is on at
  // startup (Wayland wallpaper mode) this also starts the unlock-hotspot monitor, so hover near
  // the titlebar corner can temporarily restore mouse interaction even though the lock toggle
  // itself is no longer rendered in wallpaper mode.
  setMainWindowClickThroughEnabled(mainWindowClickThroughEnabled);
  updateWindowThumbarButtons();
  win.on('resize', () => {
    saveWindowState(win, { deferred: true });
  });
  win.on('move', () => {
    saveWindowState(win, { deferred: true });
  });
  // macOS completes fullscreen asynchronously; notify after the native transition, including
  // transitions initiated by the system menu or keyboard instead of the titlebar button.
  win.on('enter-full-screen', () => {
    if (process.platform === 'win32' && useTransparentWindow) {
      if (!win.__transparentFullscreen) {
        saveWindowState(win);
        win.__transparentFullscreenRestoreBounds = win.getBounds();
      }
      win.__transparentFullscreen = true;
    }
    win.webContents.send('window-fullscreen-changed', true);
  });
  win.on('leave-full-screen', () => {
    if (process.platform === 'win32' && useTransparentWindow) {
      win.__transparentFullscreen = false;
    }
    win.webContents.send('window-fullscreen-changed', false);
  });
  win.on('maximize', () => {
    saveWindowState(win);
  });
  win.on('unmaximize', () => {
    saveWindowState(win);
  });
  win.on('close', (event) => {
    // 系统红灯（以及 Cmd+W）直接关窗，不经过 window-close 通道。开了「关闭到托盘」时照自绘的关闭键办：
    // 藏进托盘，不销毁窗口，歌接着放。退出应用（Cmd+Q、托盘的退出）先走 before-quit，照常关。
    if (shouldHideToTrayOnClose({
      nativeTrafficLights: win.__nativeTrafficLights === true,
      isAppQuitting,
      wallpaperMode: isWallpaperModeEnabled(),
      closeToTray: readStoredBoolean(CLOSE_TO_TRAY_SETTING_KEY, false),
      hasTray: Boolean(appTray),
    })) {
      event.preventDefault();
      hideMainWindow();
      return;
    }
    saveWindowState(win);
  });
  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      macDockMenu.reset();
      // macOS wallpaper mode is window-bound: when the window goes away (external destroy, a
      // path that bypasses the normal toggles) the session must stop its tap and restore the
      // Dock, otherwise the app keeps running with a hidden Dock and a stale wallpaper flag.
      if (process.platform === 'darwin' && isMacWallpaperActive) {
        try {
          exitMacWallpaperMode();
        } catch (error) {
          console.warn('[WallpaperMac] exit on window close failed:', error && error.message);
        }
      }
      displaySleepBlocker.stop();
      // HiFi: mpv plays on in its own process, with no page left to pause it, move to the next
      // song or let the device go (macOS keeps the app running here). A window rebuild hands mpv
      // over to the new page and has replaced mainWindow before the old one closes, so this only
      // runs when the page that drove it is gone for good: stop it, as the Web engine stops with
      // its page.
      void hifiSession.stop();
      mainWindowClickThroughUnlockHover = false;
      stopMainWindowClickThroughUnlockHoverMonitor();
      if (remoteControlWindow && !remoteControlWindow.isDestroyed()) {
        remoteControlWindow.close();
      }
      refreshTrayMenu();
    }
  });
  win.on('show', refreshTrayMenu);
  win.on('hide', refreshTrayMenu);
  win.on('minimize', refreshTrayMenu);
  win.on('restore', refreshTrayMenu);

  return win;
}

function recreateMainWindowWithTransparencyMode(enabled, handoff = null) {
  store.set(TRANSPARENT_PLAYER_BACKGROUND_SETTING_KEY, Boolean(enabled));
  if (handoff) {
    rememberWindowPlaybackHandoff(handoff);
  } else if (windowPlaybackHandoffStore.carryForward(mainWindow, lastWindowPlaybackHandoffRequestAt)) {
    // No answer from the window being replaced: it was asked before its page listened, then read the
    // handoff of the rebuild before and is restoring it (a provider's player it takes over keeps
    // sounding). The next window restores that one instead of starting with nothing.
    console.log('[Electron] the replaced window never answered for its playback; passing on the handoff it read');
  }

  // Windows wallpaper mode: whatever window ends up as the main window must be re-attached —
  // the helper holds the old window's hwnd, which is about to be destroyed. Detach (graceful)
  // so the old window is un-parented from the WorkerW before its destroy — killing the helper
  // instead would leave the destroyed window's last frame stuck on the desktop layer.
  const reattachWindowsWallpaper = process.platform === 'win32' && isWindowsWallpaperMode();
  if (reattachWindowsWallpaper) {
    windowsWallpaper.detach();
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    const createdWindow = createWindow();
    if (process.platform === 'darwin' && rebindMacWallpaperSessionToCurrentWindow()) {
      return createdWindow;
    }
    focusMainWindow();
    if (reattachWindowsWallpaper) {
      windowsWallpaper.attach();
    }
    return createdWindow;
  }

  const previousWindow = mainWindow;
  saveWindowState(previousWindow);
  // Capture the monitor the app window is on *before* it is destroyed: the wallpaper window that
  // replaces it must land on that display, and a maximized window never updates WINDOW_BOUNDS, so
  // the stored geometry alone would resolve the wrong monitor. No-op when the outgoing window is
  // itself a wallpaper window (a rebuild inside an active session keeps the session target).
  if (reattachWindowsWallpaper) {
    windowsWallpaperTarget.rememberFromWindow(previousWindow);
  }
  mainWindow = null;

  const nextWindow = createWindow({ showImmediately: false });
  nextWindow.once('ready-to-show', () => {
    nextWindow.show();
    if (!previousWindow.isDestroyed()) {
      previousWindow.destroy();
    }
    // macOS wallpaper mode never rebuilds the window anywhere else, so a transparent toggle
    // reaching this path would otherwise sink the wallpaper together with the destroyed window.
    // Re-sink the replacement; a wallpaper window never takes key focus, so skip it on success.
    // If the re-sink fails, exit the session so the rebuilt window is not left flagged as a
    // wallpaper it is not actually running (the renderer keys its chrome off that flag).
    const macWallpaperLiveBeforeSwap = process.platform === 'darwin' && isMacWallpaperActive;
    if (macWallpaperLiveBeforeSwap) {
      const rebound = rebindMacWallpaperSessionToCurrentWindow();
      if (!rebound) {
        try {
          exitMacWallpaperMode();
        } catch {
          // ignore
        }
      }
    }
    if (!macWallpaperLiveBeforeSwap || !isMacWallpaperActive) {
      focusMainWindow();
    }
    if (reattachWindowsWallpaper) {
      windowsWallpaper.attach();
    }
  });

  return nextWindow;
}

async function setMainWindowTransparentMode(enabled, handoff = null) {
  const nextEnabled = Boolean(enabled);
  // Classic-desktop wallpaper windows cannot present a transparent surface after SetParent
  // (the wallpaper goes black); refuse the toggle instead of recreating into a broken state.
  // The renderer keeps its previous state and shows the unsupported hint.
  if (nextEnabled && process.platform === 'win32' && isWindowsWallpaperMode() && !isWindowsWallpaperTransparentSupported()) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('wallpaper-transparent-refused', getPublicSettings());
    }
    return false;
  }
  patchRemoteControlSnapshot({
    transparentModeEnabled: nextEnabled,
    mainWindowClickThroughEnabled: false,
  });
  mainWindowClickThroughEnabled = false;
  mainWindowClickThroughUnlockHover = false;
  stopMainWindowClickThroughUnlockHoverMonitor();
  recreateMainWindowWithTransparencyMode(nextEnabled, handoff);
  return true;
}

async function setMainWindowTransparentModeFromRemote(enabled) {
  const handoff = await requestWindowPlaybackHandoff();
  return setMainWindowTransparentMode(enabled, handoff);
}

app.whenReady().then(async () => {
  startupTrace.mark('main', 'whenReady');
  applyTileMemoryBudget(app, screen);
  const startupResult = await mainProcessStartupPromise;
  if (startupResult === 'duplicate') {
    app.quit();
    return;
  }
  if (startupResult === 'spawned') {
    return;
  }

  // 这个应用不联网，Chromium 的 HTTP 缓存只会一直长。量一次，超过 512 MB 就清空。
  // C2：启动后 45 s 再量，让首屏、静态服务、封面协议先走完；清缓存不和冷启动抢 IO。
  setTimeout(() => {
    void pruneChromiumCache(path.join(app.getPath('sessionData'), 'Cache')).then(result => {
      if (result.cleared) {
        console.log(`[Cache] cleared ${Math.round(result.bytes / (1024 * 1024))} MB of Chromium cache (${result.removed} entries)`);
      }
    }).catch(error => console.warn('[Cache] prune failed', error));
  }, 45_000);

  if (process.platform === 'win32') {
    app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
  }
  logGpuPreference(gpuPreferenceApplied);
  // The active adapter is read only when the settings page asks: the 'complete' info behind it holds the
  // GPU process's main thread about half a second (CollectDawnInfo), and every window's frames stop with it.
  // Measured 2026-11-10: read 10 s after launch, it froze the picture 0.5 s on every start.

  if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
    const backend = safeStorage.getSelectedStorageBackend();
    // Credentials sealed with safeStorage do not survive a restart without it, so this line is the
    // fastest way to tell a lost-sign-in report apart from a bug in the store.
    if (backend === 'basic_text' || !safeStorage.isEncryptionAvailable()) {
      console.warn('[Electron] No OS credential encryption available; online accounts will not persist', {
        backend,
        desktop: process.env.XDG_CURRENT_DESKTOP || null,
      });
    }
  }

  // Seal AI API keys that older versions left in config.json as plaintext.
  try {
    aiCredentials.migrate();
  } catch (error) {
    console.warn('[AiCredentials] Migrating plaintext API keys failed', error);
  }

  setupFileSystemAccessPermissionHandlers();
  setupVideoExportDisplayMediaHandler();
  localCoverAssetStore.registerProtocolHandler(protocol, electronNet);
  // A startup warm-up pass used to run here. It walked every stored cover a few seconds after
  // launch, and because thumbnail generation is capped at two concurrent jobs it starved the
  // wall's own requests: the first screen painted, then the covers dropped out and came back
  // one by one as the serial pass moved on. Variants are generated on demand again; anything
  // that needs to be ready before a tile asks for it belongs to the tile, not to a global sweep.
  // Transcode fallback is an optional degradation path; a failure preparing it must never keep
  // the rest of this handler, createWindow() included, from running.
  try {
    // 转码回退的准备工作已随那条链路移除，这里暂时没有要做的事；保留这层兜底，
    // 将来接回来时准备失败也不会挡住 createWindow() 剩下的部分。
  } catch (error) {
    console.warn('[TranscodeFallback] Initialization failed; playback fallback is unavailable', error);
  }

  session.defaultSession.on('file-system-access-restricted', (event, details, callback) => {
    if (details.isDirectory) {
      const locale = getMainLocale();
      dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: locale.dialogImportTitle,
        message: locale.dialogImportMessage,
        buttons: [locale.dialogChooseOther, locale.dialogCancel],
        defaultId: 0,
        cancelId: 1,
      }).then(({ response }) => {
        if (response === 0) {
          callback('tryAgain');
        } else {
          callback('deny');
        }
      });
      return;
    }
    callback('deny');
  });

  await lyricApi.start();
  ensureTray();
  // macOS wallpaper: create the controller once userData is available and recover a Dock left
  // auto-hidden by a crashed wallpaper session. Recovery is enqueued FIRST on the Dock op queue
  // (this runs before any enter can hide the Dock again), so the re-enter's hide reads the
  // restored state — never the still-hidden crash state — as the user's own preference.
  if (process.platform === 'darwin') {
    const macController = getMacWallpaperController();
    if (macController) {
      macController.configureDockRecovery();
      void macController.recoverStrandedDock();
    }
  }
    if (app.isPackaged) {
    try {
      await localAppServer.start();
    } catch (error) {
      const busy = error && error.code === 'EADDRINUSE';
      dialog.showErrorBox(
        busy ? '端口 3000 被占用' : '本地页面服务起不来',
        busy
          ? 'Folia 用自己的本地页面服务（http://localhost:3000），这个端口已被别的程序占用。\n\n把占用它的程序关掉，再打开 Folia。\n\nFolia serves its own window from http://localhost:3000, and that port is already taken. Close whatever holds it and start Folia again.'
          : `本地页面服务启动失败：${error && error.message ? error.message : String(error)}\n\nThe local page server could not start.`,
      );
      app.exit(1);
      return;
    }
    // 覆盖升级后，上一版注册的 Service Worker 还会拦截请求；每次启动清一次（契约 I4 配套）。
    await session.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] });
  }



  // 普通桌面启动先以隐藏窗口加载，等 Chromium 画出启动屏首帧（ready-to-show）再显示：
  // 否则窗口在 HTML/样式与首帧绘制之前就露出几百毫秒的白/黑空窗。壁纸窗口与冒烟模式
  // 需要窗口保持原来的立即可见行为（壁纸要交给 helper 挂到桌面层）。
  const deferStartupShow = !isWallpaperModeEnabled() && process.env.FOLIA_SMOKE !== '1';
  const startupWindow = createWindow({ showImmediately: !deferStartupShow });
  if (deferStartupShow && startupWindow && !startupWindow.isDestroyed()) {
    let startupShowRevealed = false;
    let startupShowFallbackTimer = null;
    const revealStartupWindow = () => {
      if (startupShowRevealed || !startupWindow || startupWindow.isDestroyed()) {
        return;
      }
      startupShowRevealed = true;
      if (startupShowFallbackTimer !== null) {
        clearTimeout(startupShowFallbackTimer);
        startupShowFallbackTimer = null;
      }
      startupWindow.show();
      startupWindow.focus();
      refreshTrayMenu();
    };
    startupWindow.once('ready-to-show', revealStartupWindow);
    // 首帧万一迟迟画不出来（GPU 卡住等），四秒后无论如何先把窗口显出来。
    startupShowFallbackTimer = setTimeout(() => {
      if (!startupShowRevealed && startupWindow && !startupWindow.isDestroyed()) {
        startupTrace.mark('main', 'windowShowFallback');
      }
      revealStartupWindow();
    }, 4000);
  }
  // 冒烟（契约 T6 / P1）：FOLIA_SMOKE=1 时打印 origin、数据根与实际曲库条数后退出，
  // 给 dev/packaging/verifyRelease.mjs 判断「解压就能用」而不需要人点。
  if (process.env.FOLIA_SMOKE === '1' && startupWindow) {
    const smokeWindow = startupWindow;
    const probe = `(async () => {
      // The library table is local_music in the Dexie schema (it was songs in the upstream 0.8 build);
      // report both the count and the schema version so the data-compatibility gate can assert on them.
      const countSongs = (name) => new Promise((resolve) => {
        try {
          const request = indexedDB.open(name);
          request.onerror = () => resolve({ count: -1, store: '', version: 0 });
          request.onsuccess = () => {
            const db = request.result;
            const store = ['local_music', 'songs'].find(candidate => db.objectStoreNames.contains(candidate));
            if (!store) { db.close(); resolve({ count: -1, store: '', version: db.version }); return; }
            const count = db.transaction(store, 'readonly').objectStore(store).count();
            count.onsuccess = () => { const value = { count: count.result, store, version: db.version }; db.close(); resolve(value); };
            count.onerror = () => { const value = { count: -1, store, version: db.version }; db.close(); resolve(value); };
          };
        } catch { resolve({ count: -1, store: '', version: 0 }); }
      });
      // 曲库可能还没建（空数据根就是这样），所以除了数条数，另外单独证一次
      // 「这个 origin 的浏览器存储可写」：localStorage 写读、indexedDB 建临时库再删。
      const storage = await new Promise((resolve) => {
        try {
          const key = '__folia_smoke__';
          window.localStorage.setItem(key, 'ok');
          const read = window.localStorage.getItem(key) === 'ok';
          window.localStorage.removeItem(key);
          if (!read) { resolve('localStorage-read-back-failed'); return; }
          const request = indexedDB.open('__folia_smoke__', 1);
          request.onerror = () => resolve('indexedDB-open-failed');
          request.onupgradeneeded = () => request.result.createObjectStore('probe');
          request.onsuccess = () => {
            const db = request.result;
            db.close();
            const removal = indexedDB.deleteDatabase('__folia_smoke__');
            removal.onsuccess = () => resolve('ok');
            // 删不掉也算可写：库都建成功了。
            removal.onerror = () => resolve('ok');
          };
        } catch (error) {
          resolve('threw:' + (error && error.message));
        }
      });
      let databases = [];
      let songs = -1;
      let songsStore = '';
      let dbVersion = 0;
      for (let attempt = 0; attempt < 24 && songs < 0; attempt += 1) {
        databases = (await indexedDB.databases().catch(() => [])).map(entry => entry.name).filter(Boolean);
        for (const name of databases) {
          const value = await countSongs(name);
          if (value.count >= 0) {
            songs = value.count;
            songsStore = name + ':' + value.store;
            dbVersion = value.version;
            break;
          }
        }
        if (songs < 0) await new Promise(resolve => setTimeout(resolve, 500));
      }
      // 打包版不该注册 service worker（PWA 在 ELECTRON 构建里关掉了）；启动清过 storage，
      // 这里再确认一次，免得覆盖升级后旧页面被 SW 拦下来。
      const sw = await navigator.serviceWorker
        ? (await navigator.serviceWorker.getRegistrations()).length
        : 0;
      return { origin: location.origin, databases, songs, songsStore, dbVersion, storage, sw };
    })()`;
    const timeout = setTimeout(() => {
      console.error('[smoke] timed out waiting for the window');
      app.exit(1);
    }, 30000);
    smokeWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const info = await smokeWindow.webContents.executeJavaScript(probe, true);
          console.log(`[smoke] origin=${info.origin} dataRoot=${app.getPath('userData')} storage=${info.storage} sw=${info.sw} songs=${info.songs} store=${info.songsStore} dbv=${info.dbVersion} dbs=${info.databases.join(',')}`);
          clearTimeout(timeout);
          app.exit(0);
        } catch (error) {
          console.error('[smoke] probe failed', error);
          clearTimeout(timeout);
          app.exit(1);
        }
      }, 3000);
    });
  }
  if (!deferStartupShow) {
    focusMainWindow();
  }
  if (process.env.FOLIA_PENDING_DESKTOP_LYRIC === '1') {
    delete process.env.FOLIA_PENDING_DESKTOP_LYRIC;
    if (!isWallpaperModeEnabled()) {
      void setDesktopLyricMode(true).then(() => {
        refreshTrayMenu();
      });
    }
  }
  // Windows wallpaper mode: attach the helper once the window exists (startup with the setting
  // on; runtime toggles go through scheduleWallpaperModeRelaunch → relaunchForWallpaperModeChange).
  if (isWindowsWallpaperMode()) {
    const attachResult = windowsWallpaper.attach();
    if (attachResult === 'missing') {
      // Clearing the setting is not enough: the window above was already created with the
      // wallpaper options (thickFrame:false, resizable:false, movable:false). It must be
      // recreated as an ordinary window or the user is left with a borderless, immovable
      // shell — same recovery the degrade path performs.
      store.set(WALLPAPER_MODE_SETTING_KEY, false);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('wallpaper-mode-changed', getPublicSettings());
      }
      // Not asked for a handoff: this window was created just above and its page plays nothing yet.
      // eslint-disable-next-line dedicatus/window-rebuild-handoff -- the window was created just above and plays nothing yet
      recreateMainWindowWithTransparencyMode(isTransparentPlayerBackgroundEnabled(), null);
    }
  }
  // macOS wallpaper mode is an in-place sink that dies with the window, so a `wallpaper_mode`
  // left on by a previous session must be re-applied to the fresh window here. If the FFI bridge
  // or the Input Monitoring permission is unavailable, degrade to a normal window and DROP the
  // stale flag — otherwise the renderer would keep its custom chrome off and its window-control
  // IPC refused for a mode the window is not actually in.
  if (process.platform === 'darwin') {
    if (isMacWallpaperMode() && !enterMacWallpaperMode()) {
      store.set(WALLPAPER_MODE_SETTING_KEY, false);
      notifyMacWallpaperModeChanged();
    }
  }
  // Display hotplug / resolution change: re-assert the fullscreen geometry (DIP) and ask the
  // helper to re-fill the monitor in physical pixels.
  // Registered outside the startup-mode branch: the Windows toggle recreates the window
  // without a process relaunch, so wallpaper mode can be entered long after startup and the
  // geometry must keep following display changes.
  if (process.platform === 'win32') {
    // Display changes arrive as event bursts with different shapes: a resolution edit emits
    // display-metrics-changed, but a topology switch (monitor plug/unplug, Win+P, lid) emits
    // only display-removed + display-added — a metrics-changed listener alone misses it and the
    // wallpaper keeps the dead monitor's size. Coalesce the burst and re-assert the geometry once
    // it settles. The helper owns the geometry of an attached window: setBounds would be applied
    // to a *child* of the WorkerW, where Windows interprets the coordinates in the parent's client
    // space (which is what puts the wallpaper on its host's display), so only the helper re-fills
    // the monitor the window is on.
    let wallpaperGeometryTimer = null;
    const reassertWallpaperGeometry = async () => {
      if (!isWindowsWallpaperMode()) {
        return;
      }
      // Asked whether or not the helper is attached: a display that comes back while the window
      // is being rebuilt must not be missed. The display chosen in Settings was unplugged or came
      // back: the window is rebuilt on the display the wallpaper now belongs on and the helper
      // fills that display when it attaches
      // (`move` only re-fills the display the window already is on). Every other change, and
      // every change without a choice, leaves the window where it is.
      if (await applyWallpaperDisplayChoice()) {
        return;
      }
      // That may have waited for the page; the mode can have been left meanwhile.
      if (!isWindowsWallpaperMode() || !windowsWallpaper.isAttached()) {
        return;
      }
      const helperPath = resolveWallpaperHelperPath();
      const hwnd = getMainWindowNativeHwnd();
      if (helperPath && hwnd !== null) {
        const child = spawn(helperPath, ['move', '--hwnd', String(hwnd)], { stdio: 'ignore' });
        child.on('error', (err) => {
          console.warn('[WallpaperWin] helper move failed', err);
        });
      }
    };
    const scheduleWallpaperGeometryReassert = () => {
      if (wallpaperGeometryTimer) {
        clearTimeout(wallpaperGeometryTimer);
      }
      wallpaperGeometryTimer = setTimeout(() => {
        wallpaperGeometryTimer = null;
        reassertWallpaperGeometry().catch((error) => {
          console.warn('[WallpaperWin] handling the display change failed:', error && error.message);
        });
      }, 200);
    };
    screen.on('display-added', scheduleWallpaperGeometryReassert);
    screen.on('display-removed', scheduleWallpaperGeometryReassert);
    screen.on('display-metrics-changed', scheduleWallpaperGeometryReassert);
  }
  // macOS: resolution / display-topology changes must re-assert the wallpaper frame (simple-full
  // screen geometry) while the session is live. Registered once like the Windows block above,
  // because the toggle does not restart the process.
  if (process.platform === 'darwin') {
    let macWallpaperGeometryTimer = null;
    const scheduleMacWallpaperFrameReassert = () => {
      if (macWallpaperGeometryTimer) {
        clearTimeout(macWallpaperGeometryTimer);
      }
      macWallpaperGeometryTimer = setTimeout(() => {
        macWallpaperGeometryTimer = null;
        // A deferred entry owns the frame until the full-screen exit lands; do not race it.
        if (isMacWallpaperActive && !macWallpaperPendingEnter && mainWindow && !mainWindow.isDestroyed()) {
          applyMacWallpaperFrame();
          applyMacAmbientLevel();
        }
      }, 200);
    };
    screen.on('display-added', scheduleMacWallpaperFrameReassert);
    screen.on('display-removed', scheduleMacWallpaperFrameReassert);
    screen.on('display-metrics-changed', scheduleMacWallpaperFrameReassert);
  }
  // Every platform: the settings page draws the connected displays, so it is told when they
  // change. X11 has no display handling of its own above: a chosen display that was unplugged or
  // came back is applied from here (a relaunch; without a choice nothing happens, as before).
  // Wayland places its layer itself and is left alone.
  let wallpaperDisplaysChangedTimer = null;
  const scheduleWallpaperDisplaysChanged = () => {
    if (wallpaperDisplaysChangedTimer) {
      clearTimeout(wallpaperDisplaysChangedTimer);
    }
    wallpaperDisplaysChangedTimer = setTimeout(() => {
      wallpaperDisplaysChangedTimer = null;
      notifyWallpaperDisplaysChanged();
      if (process.platform === 'linux') {
        applyWallpaperDisplayChoice().catch((error) => {
          console.warn('[Wallpaper] handling the display change failed:', error && error.message);
        });
      }
    }, 200);
  };
  screen.on('display-added', scheduleWallpaperDisplaysChanged);
  screen.on('display-removed', scheduleWallpaperDisplaysChanged);
  screen.on('display-metrics-changed', scheduleWallpaperDisplaysChanged);
  voiceInputPauseMonitor.syncState();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      // The mac wallpaper sink is window-bound: a window rebuilt under an active (stored)
      // wallpaper mode must be sunk again once it exists.
      if (process.platform === 'darwin' && isMacWallpaperMode()) {
        enterMacWallpaperMode();
      }
    } else {
      focusMainWindow();
    }
  });
});

// Set in before-quit so window-all-closed can tell an intentional shutdown apart from the main
// window being destroyed externally (see the Windows wallpaper branch below).
let isAppQuitting = false;

let isSwappingMainWindow = false;

// Alt+Space opens Windows' window menu before the page sees the Space; while a key-capture field
// records, the menu is refused for its window so the combination can be recorded (windowSystemMenu.cjs).
const windowSystemMenuGuard = createWindowSystemMenuGuard();
app.on('browser-window-created', (_event, window) => windowSystemMenuGuard.attach(window));
ipcMain.on('key-capture-active', (event, active) => {
  windowSystemMenuGuard.setCapturing(event.sender.id, active === true);
});

app.on('window-all-closed', () => {
  if (isSwappingMainWindow) {
    return;
  }
  clearPendingWindowPlaybackHandoffRequests();
  // Windows wallpaper mode: the main window is a child of a WorkerW, so an explorer restart
  // destroys it together with the desktop hierarchy. Quitting here would turn a recoverable
  // session into a dead wallpaper — rebuild the window instead (the helper's own
  // window-destroyed recovery may also arrive later over the pipe; whichever wins, the
  // attach latch and the stdout ownership guard dedupe the two paths). Intentional quits run
  // before-quit first and take the regular path below.
  if (process.platform === 'win32' && isWindowsWallpaperMode() && !isAppQuitting) {
    rebuildWindowsWallpaperSession();
    return;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  diskUsageSampler?.stop();
  hifiSession.killSync();
  videoExportFileWriter.disposeSync();
  isAppQuitting = true;
  clearPendingWindowPlaybackHandoffRequests();
  // A question about a window that stopped answering is taken down: the app is leaving.
  mainWindow?.__unresponsivePrompt?.abort();
  voiceInputPauseMonitor.stop();
  displaySleepBlocker.stop();
  // Detach (graceful) instead of killing: the helper un-parents the window from the WorkerW
  // and repaints the layer before the window is destroyed — a window torn down while still
  // parented leaves its last frame stuck on the desktop. killHelper() is the fallback for
  // anything that races the graceful path (the helper also self-detaches on stdin EOF).
  windowsWallpaper.detach();
  // macOS wallpaper: stop the event tap and restore the Dock. Tap/level state dies with the
  // process, but the Dock is SYSTEM state — the async restore chain could be cut short by the
  // process exiting mid-way, so restore synchronously (execFileSync + killall Dock).
  if (process.platform === 'darwin') {
    if (macWallpaperTapRetryTimer) {
      clearTimeout(macWallpaperTapRetryTimer);
      macWallpaperTapRetryTimer = null;
    }
    if (macWallpaperDragTimer) {
      clearTimeout(macWallpaperDragTimer);
      macWallpaperDragTimer = null;
    }
    macWallpaperPendingDrag = null;
    isMacWallpaperActive = false;
    isMacWallpaperInteractionEnabled = false;
    macWallpaperSavedState = null;
    const macController = getMacWallpaperController();
    if (macWallpaperStageManagerTimer) {
      clearInterval(macWallpaperStageManagerTimer);
      macWallpaperStageManagerTimer = null;
    }
    if (macWallpaperClickGuardInstance) {
      macWallpaperClickGuardInstance.stop();
    }
    if (macWallpaperHitPanelsInstance) {
      macWallpaperHitPanelsInstance.destroy();
    }
    if (macController) {
      try {
        macController.stop();
      } catch {
        // ignore
      }
      try {
        macController.restoreDockSync();
      } catch {
        // ignore
      }
    }
  }
  void lyricApi.stop();
});

// Settings Management IPC
ipcMain.handle('window-set-native-theme', firstParty('window-set-native-theme', (event, themeSource) => {
  nativeTheme.themeSource = themeSource;
}));

// Cache the main window's device pixel ratio so export window sizing can be
// expressed in physical pixels (see resize-main-window / video-export-prepare-window).
ipcMain.handle('report-device-pixel-ratio', (event, ratio) => {
  if (!isTrustedMainWindowContents(event.sender)) return;
  // Tab capture may raise the captured page's device scale factor while recording; that is a
  // capture artifact, not the monitor's DPR, so it must not leak into window sizing.
  if (videoExportWindowRestoreState) return;
  const dpr = Number(ratio);
  if (Number.isFinite(dpr) && dpr > 0) {
    mainWindow.__dpr = dpr;
  }
});

// 只是选一个文件夹并回它的磁盘位置：File System Access 的句柄问不出路径，
    // 而 mpv 要自己读盘就得有路径（见 src/services/localFolderRoots.ts）。
    ipcMain.handle('pick-music-folder', async (event) => {
        if (!isTrustedMainWindowContents(event.sender)) return null;
        if (!mainWindow || mainWindow.isDestroyed()) return null;
        const result = await dialog.showOpenDialog(mainWindow, {
            title: '选择音乐文件夹的位置',
            properties: ['openDirectory'],
        });
        if (result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) return null;
        const picked = result.filePaths[0];
        return typeof picked === 'string' && picked.length > 0 ? picked : null;
    });

// 匹配旧歌曲面板的「选择文件…」：只回绝对路径，导入与否交给渲染层判断——这里不写库、不导入。
ipcMain.handle('song-docket-pick-file', firstParty('song-docket-pick-file', async () => {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const options = {
    title: '选择要认领的音频文件',
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'wma'] }],
  };
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  if (!result || result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) return null;
  const picked = result.filePaths[0];
  return typeof picked === 'string' && picked.trim() !== '' ? { path: picked } : null;
}));

ipcMain.handle('get-settings', firstParty('get-settings', () => {
  return getPublicSettings();
}));

// Chromium keeps its own on-disk caches beside the profile and nothing else in the app can reclaim
// them, so the storage page asks here. Only derived data is touched: local storage, IndexedDB and the
// library must survive, which is why clearStorageData is limited to the storages listed below.
const BROWSER_CACHE_DIRECTORIES = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Session Storage',
  'Service Worker',
  'Shared Dictionary',
];

async function measureDirectoryBytesRecursive(directory) {
  let total = 0;
  const entries = await fsp.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      total += await measureDirectoryBytesRecursive(target);
    } else if (entry.isFile()) {
      total += (await fsp.stat(target).catch(() => ({ size: 0 }))).size;
    }
  }
  return total;
}

async function measureBrowserCacheBytes() {
  const root = app.getPath('sessionData');
  let total = 0;
  for (const name of BROWSER_CACHE_DIRECTORIES) {
    total += await measureDirectoryBytesRecursive(path.join(root, name));
  }
  return total;
}

ipcMain.handle('clear-browser-cache', firstParty('clear-browser-cache', async () => {
  const before = await measureBrowserCacheBytes();
  try {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearCodeCaches({});
    await session.defaultSession.clearStorageData({
      storages: ['serviceworkers', 'sessionstorage', 'cookies', 'cachestorage', 'shadercache'],
    });
  } catch (error) {
    console.warn('[Cache] Failed to clear the browser caches', error);
  }
  const after = await measureBrowserCacheBytes();
  return { freedBytes: Math.max(0, before - after), remainingBytes: after };
}));

// The GPU choice this run started with; null off Windows, where the setting is not offered, or when
// the asking page is not the main window. Answers at once: reading the active adapter is the slow
// complete GPU info request and is only done by 'gpu-preference-active' when the user asks for it.
ipcMain.handle('gpu-preference-state', async (event) => {
  if (process.platform !== 'win32' || !isTrustedMainWindowContents(event.sender)) {
    return null;
  }
  return { applied: gpuPreferenceApplied.preference, source: gpuPreferenceApplied.source };
});

// The adapter Chromium renders on, read only on demand (the settings page's 检测 button): on
// Windows the complete GPU info request holds the GPU process about half a second, freezing the
// frames of every window, so opening a settings page must never trigger it.
ipcMain.handle('gpu-preference-active', async (event) => {
  if (process.platform !== 'win32' || !isTrustedMainWindowContents(event.sender)) {
    return null;
  }
  try {
    return await readActiveGpu();
  } catch (error) {
    console.warn('[Gpu] Could not read the active adapter for the settings page', error);
    return null;
  }
});

// The settings page's choice of the display wallpaper mode uses (see "Wallpaper display choice").
ipcMain.handle('wallpaper-displays-get', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return null;
  }
  return getWallpaperDisplaysState();
});

ipcMain.handle('wallpaper-display-set', (event, displayId) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return null;
  }
  return setWallpaperDisplayChoice(displayId);
});

// macOS wallpaper mode: the rects (viewport CSS px) of the controls on screen, for the click
// catchers that keep those clicks away from Finder and so from Stage Manager (issue #698).
ipcMain.on('wallpaper-hit-regions', (event, rects) => {
  if (process.platform !== 'darwin' || !isTrustedMainWindowContents(event.sender)) {
    return;
  }
  macWallpaperHitRects = Array.isArray(rects) ? rects.slice(0, MAX_HIT_PANELS) : [];
  syncMacWallpaperHitPanels();
});

// The 后台节流 switch as the main window sees it: in force (on, not standing down), and the window
// minimised or hidden while it is.
ipcMain.handle('background-throttling-get', (event) => (
  isTrustedMainWindowContents(event.sender)
    ? backgroundThrottling.getState()
    : { active: false, hidden: false }
));

ipcMain.handle('playback-display-sleep-set-active', (event, active) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }
  return displaySleepBlocker.setActive(Boolean(active));
});

ipcMain.handle('set-app-locale', firstParty('set-app-locale', (event, localeKey) => {
  if (localeKey === 'zh-CN' || localeKey === 'zh-TW' || localeKey === 'en' || localeKey === 'in') {
    store.set(APP_LOCALE_KEY, localeKey);
    refreshTrayMenu();
  }
  return localeKey;
}));

ipcMain.handle('save-settings', firstParty('save-settings', (event, key, value) => {
  // electron-store's set() also accepts an object of key/value pairs, which would bypass the
  // per-key guards below.
  if (typeof key !== 'string') {
    return getPublicSettings();
  }
  // The HiFi key is the old home of the approved mpv path (now in a file of main's own): nothing
  // reads it any more, and the renderer has no business writing it.
  if (isReservedAiCredentialKey(key) || isReservedHifiSettingKey(key)) {
    return getPublicSettings();
  }
  if (isAiCredentialKey(key)) {
    // Only a string is a key; '' is the explicit clear. Anything else must not wipe a saved key.
    if (typeof value === 'string') {
      aiCredentials.set(key, value);
    }
    return getPublicSettings();
  }

  let nextValue = value;
  if (key === GPU_PREFERENCE_SETTING_KEY) {
    if (normalizeGpuPreference(value) !== value) {
      return getPublicSettings();
    }
    console.info(`[Gpu] Preference set to ${value}; takes effect on the next launch`);
  }
  if (
    key === MINIMIZE_TO_TRAY_SETTING_KEY ||
    key === CLOSE_TO_TRAY_SETTING_KEY ||
    key === HIDE_TASKBAR_ICON_SETTING_KEY ||
    key === REMOTE_CONTROL_ALWAYS_ON_TOP_SETTING_KEY ||
    key === REMOTE_CONTROL_SKIP_TASKBAR_SETTING_KEY ||
    key === REMOTE_CONTROL_HIDE_TITLEBAR_SETTING_KEY ||
    key === REMOTE_CONTROL_CLICK_THROUGH_SETTING_KEY ||
    key === REMOTE_CONTROL_EXPAND_COVER_SETTING_KEY ||
    key === REMOTE_CONTROL_TEXT_SHADE_SETTING_KEY ||
    key === TRANSPARENT_PLAYER_BACKGROUND_SETTING_KEY ||
    key === VOICE_INPUT_PAUSE_ENABLED_SETTING_KEY ||
    key === PREVENT_DISPLAY_SLEEP_DURING_PLAYBACK_SETTING_KEY ||
    key === BACKGROUND_THROTTLING_SETTING_KEY ||
    key === WALLPAPER_MODE_SETTING_KEY ||
    key === WALLPAPER_ENTRY_CONFIRMED_SETTING_KEY ||
    key === WALLPAPER_FORWARD_MOUSE_SETTING_KEY ||
    key === WALLPAPER_ZGUARD_SETTING_KEY ||
    key === WALLPAPER_MAC_AUTOHIDE_DOCK_SETTING_KEY ||
    key === USE_NATIVE_MAC_TRAFFIC_LIGHTS_SETTING_KEY
  ) {
    nextValue = Boolean(value);
  }
  store.set(key, nextValue);

  if (key === BACKGROUND_THROTTLING_SETTING_KEY || key === WALLPAPER_MODE_SETTING_KEY) {
    backgroundThrottling.refresh();
  }


  if (key === WALLPAPER_MODE_SETTING_KEY) {
    // Let the renderer receive its save-settings response before the process relaunches, while
    // coalescing rapid toggles into one handoff/relaunch operation.
    scheduleWallpaperModeRelaunch(Boolean(nextValue));
  }

  // Windows helper flags are process launch arguments: restart the helper in place so the new
  // switch takes effect. Kill + re-attach keeps the window welded to the WorkerW throughout
  // (a graceful detach would race the fresh attach over the same window).
  if (
    process.platform === 'win32' &&
    (key === WALLPAPER_FORWARD_MOUSE_SETTING_KEY || key === WALLPAPER_ZGUARD_SETTING_KEY) &&
    isWindowsWallpaperMode()
  ) {
    windowsWallpaper.killHelper();
    windowsWallpaper.attach();
  }

  // macOS: the forward-mouse switch is the in-place interactivity toggle — start/stop the tap on
  // the live wallpaper session (no helper to restart).
  if (
    process.platform === 'darwin' &&
    key === WALLPAPER_FORWARD_MOUSE_SETTING_KEY &&
    isMacWallpaperMode()
  ) {
    if (isMacWallpaperActive) {
      isMacWallpaperInteractionEnabled = Boolean(nextValue);
      if (isMacWallpaperInteractionEnabled) {
        startMacWallpaperInteraction();
      } else {
        stopMacWallpaperInteraction();
      }
    }
  }

  // macOS: the Dock auto-hide switch applies live to the wallpaper session. Turning it off always
  // restores the Dock; turning it on hides only while the Dock is at the bottom edge (same rule the
  // wallpaper entry uses — a side Dock is never touched).
  if (
    process.platform === 'darwin' &&
    key === WALLPAPER_MAC_AUTOHIDE_DOCK_SETTING_KEY &&
    isMacWallpaperMode()
  ) {
    if (isMacWallpaperActive) {
      const macController = getMacWallpaperController();
      if (macController) {
        if (Boolean(nextValue)) {
          try {
            if (macController.isDockAtBottom()) {
              void macController.setDockAutohide(true);
            }
          } catch {
            // ignore
          }
        } else {
          void macController.restoreDock();
        }
      }
    }
  }

  if (key === 'enable_player_page_native_blur') {
    if (!isTransparentPlayerBackgroundEnabled()) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const enableNativeBlur = Boolean(nextValue);
        mainWindow.setBackgroundColor(enableNativeBlur ? '#00000000' : '#09090b');
        if (process.platform === 'darwin') {
          // A wallpaper session holds the window at the desktop layer, where vibrancy renders
          // behind the icons (the "wallpaper stuck" AppKit trap the entry path clears). The
          // stored choice is re-applied on session exit, so a mid-session toggle must not apply
          // vibrancy live — the session keeps it suppressed throughout.
          if (!isMacWallpaperActive) {
            mainWindow.setVibrancy(enableNativeBlur ? 'fullscreen-ui' : null);
          }
        } else if (process.platform === 'win32') {
          mainWindow.setBackgroundMaterial(enableNativeBlur ? 'acrylic' : 'none');
        }
      }
    }
  }

  if (key === HIDE_TASKBAR_ICON_SETTING_KEY) {
    setMainWindowSkipTaskbarEnabled(nextValue);
  }

  if (key === REMOTE_CONTROL_ALWAYS_ON_TOP_SETTING_KEY) {
    remoteControlAlwaysOnTop = Boolean(nextValue);
    applyRemoteControlAlwaysOnTop(remoteControlWindow);
  }

  if (key === REMOTE_CONTROL_SKIP_TASKBAR_SETTING_KEY) {
    remoteControlSkipTaskbarEnabled = Boolean(nextValue);
    applyRemoteControlSkipTaskbar(remoteControlWindow);
  }

  if (key === REMOTE_CONTROL_HIDE_TITLEBAR_SETTING_KEY) {
    remoteControlHideTitlebarEnabled = Boolean(nextValue);
    applyRemoteControlWindowPresentation(remoteControlWindow);
  }

  if (key === REMOTE_CONTROL_CLICK_THROUGH_SETTING_KEY) {
    remoteControlClickThroughEnabled = Boolean(nextValue);
    applyRemoteControlWindowPresentation(remoteControlWindow);
    refreshTrayMenu();
  }

  if (key === REMOTE_CONTROL_EXPAND_COVER_SETTING_KEY) {
    remoteControlExpandCoverEnabled = Boolean(nextValue);
    if (remoteControlExpandCoverEnabled) {
      bringRemoteControlCoverOnScreen(remoteControlWindow);
    }
    applyRemoteControlWindowPresentation(remoteControlWindow);
  }

  if (key === REMOTE_CONTROL_TEXT_SHADE_SETTING_KEY) {
    remoteControlTextShadeEnabled = Boolean(nextValue);
    applyRemoteControlWindowPresentation(remoteControlWindow);
  }

  if (key === VOICE_INPUT_PAUSE_ENABLED_SETTING_KEY) {
    voiceInputPauseMonitor.syncState();
  }

  return getPublicSettings();
}));

ipcMain.handle('get-cache-directory', firstParty('get-cache-directory', () => {
  return {
    path: getConfiguredCacheDirectory(),
    isDefault: !store.has(CACHE_DIRECTORY_SETTING_KEY),
  };
}));

ipcMain.handle('choose-cache-directory', firstParty('choose-cache-directory', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return {
      canceled: true,
      path: getConfiguredCacheDirectory(),
      isDefault: !store.has(CACHE_DIRECTORY_SETTING_KEY),
    };
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose cache directory',
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: getConfiguredCacheDirectory(),
  });

  if (result.canceled || result.filePaths.length === 0) {
    return {
      canceled: true,
      path: getConfiguredCacheDirectory(),
      isDefault: !store.has(CACHE_DIRECTORY_SETTING_KEY),
    };
  }

  const selectedPath = result.filePaths[0];
  store.set(CACHE_DIRECTORY_SETTING_KEY, selectedPath);

  return {
    canceled: false,
    path: selectedPath,
    isDefault: false,
  };
}));

ipcMain.handle('reset-cache-directory', firstParty('reset-cache-directory', () => {
  store.delete(CACHE_DIRECTORY_SETTING_KEY);
  return {
    path: getConfiguredCacheDirectory(),
    isDefault: true,
  };
}));

// What earlier versions downloaded, gone from this machine: up to 330MB nothing reads now. Once per
// launch, off the startup path; a file that will not go (in use, read-only) is tried again next time.
app.whenReady().then(() => setTimeout(() => {
  removeDownloadedLeftovers(getDownloadedModelsDirectory())
    .then(({ removed, bytes }) => {
      if (removed.length) console.log(`[Models] removed ${removed.length} downloaded model files (${Math.round(bytes / 1048576)}MB) the app no longer reads`);
    })
    .catch((error) => console.warn('[Models] could not remove the old downloads', error?.message || error));
}, 10_000));

// 写盘计量：每 60 秒量一次数据目录里会长大的几个文件夹，按小时把增量写进日志
// （docs/plans/perf-budget.md 第六节第 1 项）。只读目录、只写日志，没有 IPC，也不在启动路径上：
// C1：第一次扫描推迟到首屏稳定之后（ready 后 30 秒）才开始，之后由 unref 的定时器自己走。
let diskUsageSampler = null;
app.whenReady().then(() => setTimeout(() => {
  if (isAppQuitting) return;
  try {
    diskUsageSampler = startDiskUsageSampler({
      rootDir: app.getPath('userData'),
      cacheDir: path.join(app.getPath('sessionData'), 'Cache'),
    });
  } catch (error) {
    console.warn('[Disk] could not start the disk usage sampler', error?.message || error);
  }
}, 30_000));

// The same leftovers in the folder the listener chose for them (LEGACY_MODELS_DIRECTORY_SETTING_KEY)
// are theirs, not the app's: deleted only when they say so, from the one-time prompt in the renderer
// (components/modal/LegacyModelsPrompt.tsx). Only the old files go, never the folder or anything else
// in it (removeDownloadedLeftovers). Answered or dismissed, the setting is cleared and never asked again.
const getLegacyModelsDirectory = () => {
  const configured = store.get(LEGACY_MODELS_DIRECTORY_SETTING_KEY);
  if (typeof configured !== 'string' || !configured.trim()) return null;
  const dir = path.resolve(configured.trim());
  // userData/models is cleaned above without asking; the installer's own is never a leftover.
  const ours = [getDownloadedModelsDirectory(), getBundledModelsDirectory()].map(own => path.resolve(own));
  return ours.includes(dir) ? null : dir;
};

ipcMain.handle('legacy-models-check', firstParty('legacy-models-check', async () => {
  const dir = getLegacyModelsDirectory();
  if (!dir) {
    store.delete(LEGACY_MODELS_DIRECTORY_SETTING_KEY);
    return null;
  }
  const { paths, bytes } = await measureLeftovers(dir);
  if (!paths.length) {
    // Moved, emptied by hand, or on a drive that is not connected: nothing to ask about. A drive that
    // comes back later is not asked about either - the folder is the listener's to tidy from here.
    store.delete(LEGACY_MODELS_DIRECTORY_SETTING_KEY);
    return null;
  }
  return { dir, count: paths.length, bytes };
}));

ipcMain.handle('legacy-models-resolve', firstParty('legacy-models-resolve', async (_event, action) => {
  const dir = getLegacyModelsDirectory();
  if (action === 'delete' && dir) {
    try {
      const { removed, bytes } = await removeDownloadedLeftovers(dir);
      console.log(`[Models] removed ${removed.length} old model files (${Math.round(bytes / 1048576)}MB) from ${dir}, as asked`);
    } catch (error) {
      // Kept, so the prompt comes back next launch rather than leaving files it said it would delete.
      console.warn('[Models] could not remove the old models in the chosen folder', error?.message || error);
      return { ok: false };
    }
  }
  store.delete(LEGACY_MODELS_DIRECTORY_SETTING_KEY);
  return { ok: true };
}));

ipcMain.handle('legacy-models-open', firstParty('legacy-models-open', async () => {
  const dir = getLegacyModelsDirectory();
  return dir ? (await shell.openPath(dir)) === '' : false;
}));

ipcMain.handle('open-external-url', firstParty('open-external-url', (event, url) => {
  return openExternalUrl(url);
}));

// A program the user installed themselves (MusicTag today). Nothing is looked for in the
// environment: the settings dialog hands over one absolute path, and only an existing file is
// opened. A program that is not there anymore is reported as false, so the renderer can say so
// instead of leaving a link that does nothing.
ipcMain.handle('external-tool-pick', firstParty('external-tool-pick', async () => {
  const win = mainWindow;
  const options = {
    properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'Programs', extensions: ['exe'] }] : [],
  };
  const result = win && !win.isDestroyed()
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options);
  if (!result || result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) return null;
  const picked = result.filePaths[0];
  return typeof picked === 'string' && picked.trim() !== '' ? picked : null;
}));

ipcMain.handle('external-tool-status', firstParty('external-tool-status', (event, target) => {
  // 只回答「这个绝对路径上是不是一个文件」，不启动任何东西；空路径、相对路径一律当作未就绪。
  if (typeof target !== 'string' || target.trim() === '' || !path.isAbsolute(target)) return false;
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}));

ipcMain.handle('external-tool-open', firstParty('external-tool-open', async (event, target) => {
  if (typeof target !== 'string' || target.trim() === '') return false;
  if (!path.isAbsolute(target)) {
    console.warn('[external-tool-open] refused a path that is not absolute:', target);
    return false;
  }
  try {
    if (!fs.statSync(target).isFile()) return false;
  } catch {
    return false;
  }
  const failure = await shell.openPath(target);
  if (failure !== '') {
    console.warn('[external-tool-open] the system could not open it:', failure);
    return false;
  }
  return true;
}));

ipcMain.handle('get-audio-cache', firstParty('get-audio-cache', async (event, cacheKey) => {
  return readAudioCacheEntry(cacheKey);
}));

ipcMain.handle('has-audio-cache', firstParty('has-audio-cache', async (event, cacheKey) => {
  return hasAudioCacheEntry(cacheKey);
}));

ipcMain.handle('save-audio-cache', firstParty('save-audio-cache', async (event, cacheKey, data, mimeType, limitBytes) => {
  await writeAudioCacheEntry(cacheKey, data, mimeType, limitBytes);
  return true;
}));

// A copy playback found to be less than the song: deleted only while it is the file that was read.
ipcMain.handle('remove-audio-cache', firstParty('remove-audio-cache', async (event, cacheKey, size) => {
  const { dataPath, metaPath } = getAudioCachePaths(cacheKey);
  return removeAudioCacheFileOfSize(dataPath, metaPath, size);
}));

ipcMain.handle('get-audio-cache-usage', async () => {
  return getAudioCacheUsageBytes();
});

ipcMain.handle('get-audio-cache-stats', async () => {
  return getAudioCacheStats();
});

ipcMain.handle('clear-audio-cache', firstParty('clear-audio-cache', async () => {
  await clearAudioCacheDirectory();
  return true;
}));

ipcMain.handle('get-cover-cache', firstParty('get-cover-cache', async (event, cacheKey) => {
  return readCoverCacheEntry(cacheKey);
}));

ipcMain.handle('save-cover-cache', firstParty('save-cover-cache', async (event, cacheKey, data, mimeType) => {
  await writeCoverCacheEntry(cacheKey, data, mimeType);
  return true;
}));

ipcMain.handle('remove-cover-cache', firstParty('remove-cover-cache', async (event, cacheKey) => {
  await removeCoverCacheEntry(cacheKey);
  return true;
}));

ipcMain.handle('get-cover-cache-usage', async () => {
  return getCoverCacheUsageBytes();
});

ipcMain.handle('clear-cover-cache', firstParty('clear-cover-cache', async () => {
  await clearCoverCacheDirectory();
  return true;
}));

ipcMain.handle('has-local-cover-asset', firstParty('has-local-cover-asset', async (_event, assetId) => {
  return localCoverAssetStore.has(assetId);
}));

ipcMain.handle('save-local-cover-asset', firstParty('save-local-cover-asset', async (_event, assetId, data, mimeType) => {
  await localCoverAssetStore.write(assetId, data, mimeType);
  // A stored cover is the last point we know the wall (256) and the list (512) will ask for it; prepare both
  // in the background instead of blocking the scan or making the first render pay for the resize.
  void localCoverAssetStore.warmThumbnails(assetId).catch(error => {
    console.warn('[LocalCover] Failed to warm cover thumbnails', error);
  });
  return true;
}));

ipcMain.handle('remove-local-cover-asset', firstParty('remove-local-cover-asset', async (_event, assetId) => {
  return localCoverAssetStore.remove(assetId);
}));

ipcMain.handle('clear-local-cover-assets', firstParty('clear-local-cover-assets', async () => {
  return localCoverAssetStore.clear();
}));

// A cover's .bin is the only copy (extracted from the audio file at import); the JPEG sizes are the
// derived cache. This channel exists so the settings row can free space without destroying covers.
ipcMain.handle('clear-cover-thumbnails', firstParty('clear-cover-thumbnails', async () => {
  return localCoverAssetStore.clearThumbnails();
}));

// 歌手照片：渲染层交字节（Uint8Array），尺寸校验/降采样/落盘都在主进程做，
// 返回相对路径（`<entityId>/<file>`），渲染层只把它拼进 folia-cover://artist/… 的地址。
ipcMain.handle('artist-photo-save', firstParty('artist-photo-save', async (_event, payload) => {
  const entityId = typeof payload?.entityId === 'string' ? payload.entityId : '';
  const bytes = payload?.bytes ? Buffer.from(payload.bytes) : Buffer.alloc(0);
  const written = await artistImageStore.write({ entityId, bytes });
  return written;
}));

ipcMain.handle('artist-photo-delete', firstParty('artist-photo-delete', async (_event, entityId, fileName) => {
  return artistImageStore.remove({ entityId, fileName });
}));

ipcMain.handle('artist-photo-list', firstParty('artist-photo-list', async (_event, entityId) => {
  return artistImageStore.list(entityId);
}));

// 孤儿清理：渲染层把「库里还有记录的 entityId/fileName」整份交上来，主进程只删不在清单里的。
ipcMain.handle('artist-photo-clean', firstParty('artist-photo-clean', async (_event, known) => {
  return artistImageStore.clean(Array.isArray(known) ? known.filter(item => typeof item === 'string') : []);
}));

// 歌手照片的联网检索：只问 Wikimedia（Wikipedia 页面主图 + Commons 搜索结果），返回候选，
// 落盘与否由用户在界面上逐张勾选——这个 handler 不会自己保存任何东西。
ipcMain.handle('artist-photo-search', firstParty('artist-photo-search', async (event, payload) => {
  const artistName = payload && typeof payload.artistName === 'string' ? payload.artistName.trim() : '';
  if (!artistName) throw new Error('No artist name to search for');
  const language = payload && typeof payload.language === 'string' ? payload.language : 'zh-CN';
  const limit = payload && Number.isFinite(payload.limit) ? Math.max(1, Math.min(12, Math.trunc(payload.limit))) : 8;
  const candidates = await artistPhotoSearch.search({ artistName, language, limit });
  console.log(`[artist-photo-search] ${artistName}: ${candidates.length} candidate(s)`);
  return candidates;
}));

// 用户勾选之后才走这里：下载 -> nativeImage 量尺寸/降采样 -> 落盘到该歌手的子目录 -> 返回登记用的元数据。
ipcMain.handle('artist-photo-download', firstParty('artist-photo-download', async (event, payload) => {
  const entityId = payload && typeof payload.entityId === 'string' ? payload.entityId.trim() : '';
  const url = payload && typeof payload.url === 'string' ? payload.url.trim() : '';
  if (!entityId) throw new Error('No artist to attach the photo to');
  if (!url) throw new Error('No image to download');
  const sourceUrl = payload && typeof payload.sourceUrl === 'string' ? payload.sourceUrl : url;
  const credit = payload && typeof payload.credit === 'string' ? payload.credit : '';
  const downloaded = await artistPhotoSearch.download(url);
  const written = await artistImageStore.write({ entityId, bytes: downloaded.bytes });
  console.log(`[artist-photo-download] ${entityId}: ${written.file} (${written.width}x${written.height})`);
  return { ...written, sourceUrl, credit };
}));

// 「导出伴奏」：渲染层把已经混好的 WAV 字节交上来，这里只管落盘——内容寻址（同名内容不写两遍）、
// 路径固定在 userData/artifacts/stems 下，不接受调用方给任意路径。
ipcMain.handle('save-stem-artifact', firstParty('save-stem-artifact', async (_event, data, fileName) => {
  const bytes = Buffer.from(data);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const directory = path.join(app.getPath('userData'), 'artifacts', 'stems', hash.slice(0, 2));
  await fs.promises.mkdir(directory, { recursive: true });
  const extension = path.extname(String(fileName || '')) || '.wav';
  const filePath = path.join(directory, `${hash}${extension}`);
  await fs.promises.writeFile(filePath, bytes);
  return { path: filePath, bytes: bytes.length };
}));

// 「重构歌词」的批次日志：追加到 userData/artifacts/lyrics-rebuild-log.jsonl，路径由主进程定。
// 它不属于 `logs` 目录（是产物），但同样只增不减，所以按 2 MB 轮转、只留 3 份。
const rebuildLogAppenders = new Map();
const appendRebuildLog = (filePath, text) => {
  let append = rebuildLogAppenders.get(filePath);
  if (!append) {
    append = createRotatingAppender(filePath, { maxBytes: 2 * 1024 * 1024, keepRotated: 3 });
    rebuildLogAppenders.set(filePath, append);
  }
  append(text);
};
ipcMain.handle('append-lyrics-rebuild-log', firstParty('append-lyrics-rebuild-log', async (_event, entries) => {
  const list = Array.isArray(entries) ? entries : [entries];
  const body = list.map((entry) => JSON.stringify(entry)).join('\n');
  if (!body) return null;
  const directory = path.join(app.getPath('userData'), 'artifacts');
  await fs.promises.mkdir(directory, { recursive: true });
  const filePath = path.join(directory, 'lyrics-rebuild-log.jsonl');
  appendRebuildLog(filePath, `${body}\n`);
  return filePath;
}));

// 日志清理：诊断目录里的文件全部截断。正在写的 folia.log 在 Windows 上不能删，只能截成 0。
ipcMain.handle('clear-app-logs', firstParty('clear-app-logs', async () => {
  const directory = app.getPath('logs');
  let files = 0;
  let bytes = 0;
  try {
    const entries = await fs.promises.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(directory, entry.name);
      try {
        const stat = await fs.promises.stat(filePath);
        bytes += stat.size;
        await fs.promises.truncate(filePath, 0);
        files += 1;
      } catch {
        // A file another process holds open: skip it rather than fail the whole sweep.
      }
    }
  } catch {
    return { files: 0, bytes: 0 };
  }
  // 崩溃日志不在这个目录里（见 getStorageUsage 的注释），不清就等于「日志已清空、崩溃记录还在」。
  try {
    const crashDirectory = resolveCrashLogDir(app);
    if (path.resolve(crashDirectory) !== path.resolve(directory)) {
      for (const name of await fs.promises.readdir(crashDirectory)) {
        if (!name.startsWith('crash-') || !name.endsWith('.log')) continue;
        const filePath = path.join(crashDirectory, name);
        try {
          const stat = await fs.promises.stat(filePath);
          await fs.promises.unlink(filePath);
          bytes += stat.size;
          files += 1;
        } catch {
          // 同一个文件被别的进程占着时跳过，不让一次清扫整体失败。
        }
      }
    }
  } catch {
    // 没有崩溃目录是常态，不是错误。
  }
  return { files, bytes };
}));

// 渲染层的未捕获异常：生产版没有 DevTools、console 也不落盘，不转发过来就永远没人看得到。
// 只收 `error`/`unhandledrejection`，并在这里按「同一条文案每分钟一次、全局每分钟 50 条」限流：
// 一个每帧都抛的渲染 bug 不应该把磁盘写满。
const rendererErrorWindow = { startedAt: 0, count: 0, seen: new Map() };
ipcMain.on('report-renderer-error', (event, entry) => {
  if (!isFirstPartyWindowContents(event.sender)) return;
  if (!entry || typeof entry !== 'object') return;
  const text = typeof entry.text === 'string' ? entry.text.slice(0, 4000) : '';
  if (text === '') return;
  const now = Date.now();
  if (now - rendererErrorWindow.startedAt > 60_000) {
    rendererErrorWindow.startedAt = now;
    rendererErrorWindow.count = 0;
    rendererErrorWindow.seen.clear();
  }
  if (rendererErrorWindow.seen.has(text) || rendererErrorWindow.count >= 50) return;
  rendererErrorWindow.seen.set(text, now);
  rendererErrorWindow.count += 1;
  const url = typeof entry.url === 'string' ? entry.url.slice(0, 300) : '';
  console.error('[Renderer]', url, text);
});

// D1：渲染层的启动打点（bootstrapStart、splashHidden、homeMounted、landingRequested、
// startupReady.*、splashGateReleased/splashGateTimeout、latticeChunkLoaded、
// libraryReadStart/libraryReadEnd、discoverDataReady、wallPainted、firstCover、
// firstHifiReady、firstPaint、firstContentfulPaint、longtask）。只收第一方窗口，
// 一行一条写进 data/logs/startup-trace.log，不写控制台。
ipcMain.on('startup-trace', createSenderGuardedHandler({
  channel: 'startup-trace',
  isTrusted: isFirstPartyWindowContents,
  handler: (_event, entry) => {
    if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string') return;
    const name = entry.name.slice(0, 64);
    const detail = typeof entry.detail === 'string' ? entry.detail.slice(0, 200) : '';
    startupTrace.mark('renderer', name, detail);
  },
  onUntrusted: () => undefined,
}));

// 「在文件夹中显示」：只认 artifacts 里的文件，不让这条通道变成任意路径的揭示器。
ipcMain.handle('reveal-artifact', firstParty('reveal-artifact', async (_event, filePath) => {
  const root = path.resolve(app.getPath('userData'), 'artifacts');
  const resolved = path.resolve(String(filePath || ''));
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return false;
  shell.showItemInFolder(resolved);
  return true;
}));

/**
 * 目录占用：递归累加文件大小。
 *
 * 三条约束（M2-07）：① 只读——不碰任何文件内容；② 跳过符号链接，别把用户的整盘算进来；
 * ③ 有时间预算，超了就带着 partial 标记返回已量到的部分，调用方缓存 60 秒再用。
 */
/**
 * Cover bytes in userData: the `.bin` originals (library data, the only copy) and every derived
 * `.N.jpg` thumbnail, broken out per width so the settings row can say what makes up the total.
 */
async function measureLocalCoverAssets(directory) {
  let original = 0;
  const thumbnails = { 256: 0, 512: 0, 1024: 0 };
  const entries = await fsp.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const isOriginal = entry.name.endsWith('.bin');
    const thumbnailMatch = isOriginal ? null : /\.(\d+)\.jpg$/.exec(entry.name);
    if (!isOriginal && !thumbnailMatch) continue;
    const { size } = await fsp.stat(path.join(directory, entry.name)).catch(() => ({ size: 0 }));
    if (isOriginal) {
      original += size;
      continue;
    }
    const width = Number(thumbnailMatch[1]);
    thumbnails[width] = (thumbnails[width] ?? 0) + size;
  }
  const thumbnailBytes = Object.values(thumbnails).reduce((sum, bytes) => sum + bytes, 0);
  return { original, thumbnails, total: original + thumbnailBytes };
}

async function measureDirectoryBytes(directory, budgetMs = 300) {
  const startedAt = Date.now();
  let total = 0;
  let partial = false;
  const stack = [directory];
  while (stack.length > 0) {
    if (Date.now() - startedAt > budgetMs) {
      partial = true;
      break;
    }
    const current = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      try {
        const stats = await fsp.stat(full);
        if (stats.isFile()) total += stats.size;
      } catch {
        // 量不到就当 0：占用总览是给人看的，不该因为一个文件坏掉整块失败。
      }
    }
  }
  return { bytes: total, partial };
}

const measureCrashLogBytes = () => {
  try {
    return measureDirectoryBytes(resolveCrashLogDir(app));
  } catch {
    return Promise.resolve({ bytes: 0, partial: false });
  }
};

/** 占用总览：五块目录 + 量测耗时。主进程只报数字，怎么显示是设置页的事。 */
async function getStorageUsage() {
  const startedAt = Date.now();
  const [legacyCovers, localCovers, audioCache, artifacts, logs, chromiumCache, crashLogs] = await Promise.all([
    measureDirectoryBytes(getCoverCacheDirectory()),
    measureLocalCoverAssets(getLocalCoverAssetDirectory(app.getPath('userData'))),
    measureDirectoryBytes(getAudioCacheDirectory()),
    measureDirectoryBytes(path.join(app.getPath('userData'), 'artifacts')),
    measureDirectoryBytes(app.getPath('logs')),
    // Chromium keeps its profile in sessionData, which portable mode puts beside userData rather
    // than inside it: measuring userData/Cache found nothing and the page said 0 B.
    measureDirectoryBytes(path.join(app.getPath('sessionData'), 'Cache')),
    // 崩溃日志写在 exe 旁边（或 userData/logs 回退），和 app.getPath('logs') 通常是两个目录；
    // 只量后者会让「日志」一栏漏掉崩溃记录，清除按钮也只清一半。
    measureCrashLogBytes(),
  ]);
  const covers = {
    total: legacyCovers.bytes + localCovers.total,
    original: localCovers.original,
    thumbnails: localCovers.thumbnails,
    legacy: legacyCovers.bytes,
  };
  const usage = {
    covers,
    audioCache: audioCache.bytes,
    artifacts: artifacts.bytes,
    logs: logs.bytes + crashLogs.bytes,
    chromiumCache: chromiumCache.bytes,
    partial: legacyCovers.partial || audioCache.partial || artifacts.partial || logs.partial || chromiumCache.partial || crashLogs.partial,
    elapsedMs: Date.now() - startedAt,
  };
  if (usage.partial || usage.elapsedMs > 300) {
    console.warn('[Storage] usage took', usage.elapsedMs, 'ms', usage.partial ? '(partial)' : '');
  }
  return usage;
}

ipcMain.handle('get-storage-usage', firstParty('get-storage-usage', () => getStorageUsage()));

ipcMain.handle('window-minimize', firstParty('window-minimize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  // Wallpaper windows have no minimize semantics; leaving wallpaper mode goes through the setting.
  if (isWallpaperModeEnabled()) {
    return false;
  }

  if (isMinimizeToTrayEnabled()) {
    return hideMainWindow();
  }

  mainWindow.minimize();
  refreshTrayMenu();
  return true;
}));

ipcMain.handle('window-toggle-maximize', firstParty('window-toggle-maximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  if (isWallpaperModeEnabled()) {
    return mainWindow.isMaximized();
  }

  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }

  mainWindow.maximize();
  return true;
}));

ipcMain.handle('window-toggle-fullscreen', (event) => {
  if (!isTrustedMainWindowContents(event.sender) || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  // Fullscreen would tear the wallpaper window out of its desktop-layer geometry.
  if (isWallpaperModeEnabled()) {
    return isMainWindowFullscreen(mainWindow);
  }

  const nextFullscreen = !isMainWindowFullscreen(mainWindow);
  setMainWindowFullscreen(mainWindow, nextFullscreen);
  return nextFullscreen;
});

ipcMain.handle('window-close', firstParty('window-close', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  // Closing a wallpaper window is meaningless; exit goes through the wallpaper mode setting.
  if (isWallpaperModeEnabled()) {
    return false;
  }

  // Only the titlebar X hides to the tray. Alt+F4, the taskbar's Close window, logoff and
  // app.quit() still emit a real 'close', so there is always a way to actually exit.
  if (readStoredBoolean(CLOSE_TO_TRAY_SETTING_KEY, false) && appTray) {
    return hideMainWindow();
  }

  mainWindow.close();
  return true;
}));

// Sleep timer and other explicit "exit the whole app" paths. Unlike window-close this
// quits even when closing-to-tray is enabled, and runs the before-quit cleanup.
ipcMain.handle('app-quit', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }
  app.quit();
  return true;
});

ipcMain.handle('window-is-maximized', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  return mainWindow.isMaximized();
});

ipcMain.handle('window-is-fullscreen', (event) => {
  if (!isTrustedMainWindowContents(event.sender) || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  return isMainWindowFullscreen(mainWindow);
});

// macOS 原生红绿灯显隐：渲染层把标题栏 reveal / 点击穿透状态同步过来。
// 全屏时系统自己会藏，这里照常设置也不会冲突。
ipcMain.handle('window-set-traffic-lights-visible', (event, visible) => {
  if (!isTrustedMainWindowContents(event.sender) || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  if (mainWindow.__nativeTrafficLights !== true || typeof mainWindow.setWindowButtonVisibility !== 'function') {
    return false;
  }
  try {
    mainWindow.setWindowButtonVisibility(visible === true);
    return true;
  } catch {
    return false;
  }
});

// 当前主窗口是不是带系统红绿灯建的。设置重启后才生效，渲染层靠它决定还画不画自绘的窗口按钮。
ipcMain.handle('window-has-native-traffic-lights', (event) => {
  if (!isTrustedMainWindowContents(event.sender) || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  return mainWindow.__nativeTrafficLights === true;
});

ipcMain.handle('window-get-transparent-mode', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }

  return isTransparentPlayerBackgroundEnabled();
});

ipcMain.handle('window-set-transparent-mode', async (event, enabled, handoff) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }

  return setMainWindowTransparentMode(Boolean(enabled), handoff);
});

ipcMain.handle('window-playback-handoff-consume', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return null;
  }

  return windowPlaybackHandoffStore.consume(mainWindow);
});

ipcMain.handle('window-playback-handoff-submit', (event, requestId, handoff) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }

  if (typeof requestId !== 'string' || !requestId.trim()) {
    return rememberWindowPlaybackHandoff(handoff);
  }

  return resolvePendingWindowPlaybackHandoffRequest(requestId, handoff);
});

ipcMain.handle('window-get-click-through', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }

  return mainWindowClickThroughEnabled;
});

ipcMain.handle('window-set-click-through', (event, enabled) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }

  return setMainWindowClickThroughEnabled(enabled);
});

ipcMain.handle('desktop-lyric-get-state', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return null;
  }

  return readDesktopLyricModeState();
});

ipcMain.handle('desktop-lyric-set', (event, enabled) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return { applied: false, state: readDesktopLyricModeState() };
  }

  return applyDesktopLyricMode(enabled);
});

ipcMain.handle('window-remember-size-get', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return null;
  }

  return { rememberSize: isRememberWindowSizeEnabled() };
});

ipcMain.handle('window-remember-size-set', (event, rememberSize) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return { applied: false, rememberSize: isRememberWindowSizeEnabled() };
  }

  store.set(REMEMBER_WINDOW_SIZE_SETTING_KEY, rememberSize === true);
  if (!isRememberWindowSizeEnabled()) {
    store.delete('WINDOW_BOUNDS');
    store.delete('WINDOW_IS_MAXIMIZED');
  }

  return { applied: true, rememberSize: isRememberWindowSizeEnabled() };
});

ipcMain.handle('window-remember-position-get', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return null;
  }

  return { rememberPosition: isRememberWindowPositionEnabled() };
});

ipcMain.handle('window-remember-position-set', (event, rememberPosition) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return { applied: false, rememberPosition: isRememberWindowPositionEnabled() };
  }

  store.set(REMEMBER_WINDOW_POSITION_SETTING_KEY, rememberPosition === true);
  // 关掉时立刻把窗口挪回屏幕中央：不然这一会话里它还在角落里，直到下次启动才「生效」。
  if (!isRememberWindowPositionEnabled() && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMaximized()) {
    const { width, height } = mainWindow.getBounds();
    const workArea = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    mainWindow.setPosition(
      workArea.x + Math.round((workArea.width - width) / 2),
      workArea.y + Math.round((workArea.height - height) / 2),
    );
  }

  return { applied: true, rememberPosition: isRememberWindowPositionEnabled() };
});

ipcMain.handle('window-layout-get', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return null;
  }

  return { freeLayout: isFreeWindowLayoutEnabled() };
});

ipcMain.handle('window-layout-set', (event, freeLayout) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return { applied: false, freeLayout: isFreeWindowLayoutEnabled() };
  }

  store.set(FREE_WINDOW_LAYOUT_SETTING_KEY, freeLayout === true);
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyWindowGeometryRules(mainWindow);
  }

  return { applied: true, freeLayout: isFreeWindowLayoutEnabled() };
});

ipcMain.handle('window-set-click-through-unlock-hover', (event, active, viewportWidth, coordinates, side) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }

  return mainWindowUnlockHoverRequests.handle(active, viewportWidth, coordinates, mainWindow.getBounds(), mainWindow.webContents.getZoomFactor(), side);
});

ipcMain.handle('window-get-always-on-top', (event) => {
  if (!isTrustedMainWindowContents(event.sender) && !isTrustedRemoteControlContents(event.sender)) {
    return false;
  }

  // On native Wayland isAlwaysOnTop() only echoes the last request, never the compositor's state.
  if (!windowAlwaysOnTopSupported) {
    return false;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindowAlwaysOnTop = mainWindow.isAlwaysOnTop();
  }

  return mainWindowAlwaysOnTop;
});

ipcMain.handle('window-set-always-on-top', (event, enabled) => {
  if (!isTrustedMainWindowContents(event.sender) && !isTrustedRemoteControlContents(event.sender)) {
    return false;
  }

  return setMainWindowAlwaysOnTop(enabled);
});

ipcMain.handle('lyric-api-get-status', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read Lyrics API status.');
  }
  return lyricApi.buildStatus();
});

ipcMain.handle('lyric-api-set-enabled', (event, enabled) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to change Lyrics API state.');
  }
  return lyricApi.setEnabled(Boolean(enabled));
});

ipcMain.handle('lyric-api-publish', (event, lyrics, offset, clipStartMs) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return false;
  }
  return lyricApi.publishLyricData(lyrics, offset, clipStartMs);
});

ipcMain.handle('playback-sync-bridge-get-status', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read playback sync bridge status.');
  }

  return buildPlaybackSyncBridgeStatus();
});

ipcMain.handle('voice-input-pause-get-status', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read voice input pause status.');
  }

  return voiceInputPauseMonitor.getStatus();
});

// Created on first use: globalShortcut only works once the app is ready, and the renderer asks
// only after its window has loaded.
let globalShortcutController = null;
const getGlobalShortcutController = () => {
  if (!globalShortcutController) {
    globalShortcutController = createGlobalShortcutController({
      globalShortcut,
      backend: usesGlobalShortcutsPortal({ ozonePlatform: app.commandLine.getSwitchValue('ozone-platform') }) ? 'portal' : 'native',
      // TODO: macOS keeps the app running after its window closes, so the keys stay held and a
      // press with no window does nothing. Reopening the window, or letting the keys go on `closed`,
      // is undecided until it can be tried on a Mac.
      onTrigger: (accelerator) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('global-shortcut-triggered', accelerator);
        }
      },
    });
  }
  return globalShortcutController;
};

ipcMain.handle('global-shortcuts-backend', () => (
  usesGlobalShortcutsPortal({ ozonePlatform: app.commandLine.getSwitchValue('ozone-platform') }) ? 'portal' : 'native'
));

ipcMain.handle('global-shortcuts-set', (event, accelerators) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to set global shortcuts.');
  }

  return getGlobalShortcutController().apply(accelerators);
});

app.on('will-quit', () => {
  globalShortcutController?.dispose();
  hifiSession.killSync();
  hifiMpvPids.clear();
  hifiMpris?.dispose();
});

ipcMain.handle('thumbar-update-buttons', (event, state) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to update taskbar controls.');
  }

  // One report feeds both: the Windows taskbar buttons and the macOS Dock menu.
  macDockMenu.setState(state);
  return updateWindowThumbarButtons({
    hasActiveTrack: Boolean(state?.hasActiveTrack),
    canGoPrevious: Boolean(state?.canGoPrevious),
    canGoNext: Boolean(state?.canGoNext),
    isPlaying: Boolean(state?.isPlaying),
  });
});

ipcMain.handle('remote-control-open', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to open the remote control window.');
  }

  createRemoteControlWindow();
  return true;
});

ipcMain.handle('remote-control-toggle', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to toggle the remote control window.');
  }

  if (remoteControlWindow && !remoteControlWindow.isDestroyed()) {
    remoteControlWindow.close();
    return false;
  }

  createRemoteControlWindow();
  return true;
});

ipcMain.handle('remote-control-close', (event) => {
  if (!isTrustedRemoteControlContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to close the remote control window.');
  }

  if (!remoteControlWindow || remoteControlWindow.isDestroyed()) {
    return false;
  }

  remoteControlWindow.close();
  return true;
});

ipcMain.handle('remote-control-get-always-on-top', (event) => {
  if (!isTrustedRemoteControlContents(event.sender) && !isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read remote control always-on-top state.');
  }

  // On native Wayland isAlwaysOnTop() only echoes the last request, never the compositor's state.
  if (!windowAlwaysOnTopSupported) {
    return false;
  }

  if (remoteControlWindow && !remoteControlWindow.isDestroyed()) {
    remoteControlAlwaysOnTop = remoteControlWindow.isAlwaysOnTop();
  }

  return remoteControlAlwaysOnTop;
});

ipcMain.handle('remote-control-set-always-on-top', (event, nextAlwaysOnTop) => {
  if (!isTrustedRemoteControlContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to update remote control always-on-top state.');
  }

  if (!windowAlwaysOnTopSupported) {
    return false;
  }

  remoteControlAlwaysOnTop = Boolean(nextAlwaysOnTop);
  store.set(REMOTE_CONTROL_ALWAYS_ON_TOP_SETTING_KEY, remoteControlAlwaysOnTop);

  applyRemoteControlAlwaysOnTop(remoteControlWindow);

  return remoteControlAlwaysOnTop;
});

// The fourth background shows what is really behind the mini player: the page captures the
// display, crops the part of it the window covers, and paints it inside the card, where the glass
// bends it for real. These two calls give it the crop and keep the capture from filming itself.
ipcMain.handle('remote-control-get-screen-frame', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win !== remoteControlWindow || win.isDestroyed()) {
    return null;
  }
  const bounds = win.getBounds();
  const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y });
  return {
    window: bounds,
    display: display.bounds,
    scaleFactor: display.scaleFactor,
  };
});

ipcMain.handle('remote-control-set-excluded-from-capture', (event, excluded) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win !== remoteControlWindow || win.isDestroyed()) {
    return false;
  }
  try {
    win.setContentProtection(Boolean(excluded));
  } catch {
    return false;
  }
  return true;
});

ipcMain.handle('remote-control-get-window-settings', (event) => {
  if (!isTrustedRemoteControlContents(event.sender) && !isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read remote control window settings.');
  }

  return buildRemoteControlWindowSettings();
});

ipcMain.handle('remote-control-get-pointer-inside', (event) => {
  if (!isTrustedRemoteControlContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read the remote control pointer state.');
  }

  if (onWayland) {
    return null;
  }

  remoteControlPointerInside = isCursorInsideRemoteControlWindow();
  return remoteControlPointerInside;
});

ipcMain.handle('remote-control-set-queue-expansion', (event, wantedHeight, options) => {
  if (!isTrustedRemoteControlContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to resize the remote control window.');
  }

  return setRemoteControlQueueExpansion(
    remoteControlWindow,
    typeof wantedHeight === 'number' ? wantedHeight : null,
    {
      preview: options?.preview === true,
      direction: options?.direction === 'up' || options?.direction === 'down' ? options.direction : null,
    },
  );
});

ipcMain.handle('remote-control-publish-snapshot', (event, snapshot) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to publish remote control state.');
  }

  latestRemoteControlSnapshot = snapshot
    ? {
      ...(latestRemoteControlSnapshot && !Object.prototype.hasOwnProperty.call(snapshot, 'lyrics')
        ? { lyrics: latestRemoteControlSnapshot.lyrics }
        : {}),
      // The queue, like the lyrics, is only sent when it changed.
      ...(latestRemoteControlSnapshot && !Object.prototype.hasOwnProperty.call(snapshot, 'queue')
        ? { queue: latestRemoteControlSnapshot.queue }
        : {}),
      ...snapshot,
      mainWindowClickThroughEnabled,
      mainWindowAlwaysOnTop,
    }
    : null;
  if (latestRemoteControlSnapshot) {
    // The remote keeps the queue it was last sent: forward it only when this publish carried it.
    sendRemoteControlSnapshot(Object.prototype.hasOwnProperty.call(snapshot, 'queue')
      ? latestRemoteControlSnapshot
      : withoutRemoteControlQueue(latestRemoteControlSnapshot));
  }
  return true;
});

ipcMain.handle('remote-control-get-snapshot', (event) => {
  if (!isTrustedRemoteControlContents(event.sender) && !isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read remote control state.');
  }

  return latestRemoteControlSnapshot;
});

ipcMain.handle('remote-control-send-command', (event, command) => {
  if (!isTrustedRemoteControlContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to send a remote control command.');
  }

  if (command?.type === 'set-main-window-click-through') {
    return setMainWindowClickThroughEnabled(Boolean(command.enabled));
  }

  if (command?.type === 'set-main-window-always-on-top') {
    return setMainWindowAlwaysOnTop(Boolean(command.enabled));
  }

  if (command?.type === 'set-transparent-mode-enabled') {
    const nextEnabled = Boolean(command.enabled);
    return setMainWindowTransparentModeFromRemote(nextEnabled);
  }

  if (command?.type === 'disable-transparent-mode') {
    return setMainWindowTransparentModeFromRemote(false);
  }

  if (command?.type === 'resize-main-window') {
    const exportSize = sanitizeVideoExportSize(command);
    if (!mainWindow || mainWindow.isDestroyed() || !exportSize) {
      return false;
    }

    if (isMainWindowFullscreen(mainWindow)) {
      setMainWindowFullscreen(mainWindow, false);
    }

    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }

    const fit = fitMainWindowBoundsToExportSize(exportSize);
    if (!fit) {
      return false;
    }
    mainWindow.focus();
    return true;
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  mainWindow.webContents.send('remote-control-command', command);
  return true;
});

ipcMain.handle('video-export-choose-path', async (event, defaultName, extension, displayName) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to choose a video export path.');
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return { canceled: true, filePath: null };
  }

  const safeExtension = extension === 'mp4' ? 'mp4' : 'webm';
  const safeDisplayName = typeof displayName === 'string' && displayName.trim()
    ? displayName.trim()
    : (safeExtension === 'mp4' ? 'MP4 Video' : 'WebM Video');
  const safeDefaultName = typeof defaultName === 'string' && defaultName.trim()
    ? defaultName.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    : `folia-export.${safeExtension}`;
  const defaultFileName = safeDefaultName.endsWith(`.${safeExtension}`)
    ? safeDefaultName
    : `${safeDefaultName.replace(/\.[^.]+$/, '')}.${safeExtension}`;
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save video export',
    defaultPath: path.join(app.getPath('videos'), defaultFileName),
    filters: [{ name: safeDisplayName, extensions: [safeExtension] }],
  });

  return {
    canceled: result.canceled || !result.filePath,
    filePath: result.filePath || null,
  };
});

ipcMain.handle('video-export-prepare-window', (event, size) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to resize the main window for export.');
  }

  const exportSize = sanitizeVideoExportSize(size);
  if (!mainWindow || mainWindow.isDestroyed() || !exportSize) {
    return false;
  }

  // The renderer sends its DPR at the moment of export; the mount-time report can be missing
  // or stale, and sizing with the wrong DPR renders the content at the wrong physical size.
  const reportedDpr = Number(size?.dpr);
  if (Number.isFinite(reportedDpr) && reportedDpr > 0) {
    mainWindow.__dpr = reportedDpr;
  }

  if (!videoExportWindowRestoreState) {
    videoExportWindowRestoreState = {
      bounds: mainWindow.__transparentFullscreen === true
        ? (mainWindow.__transparentFullscreenRestoreBounds || mainWindow.getBounds())
        : mainWindow.getBounds(),
      isMaximized: mainWindow.isMaximized(),
      isFullScreen: isMainWindowFullscreen(mainWindow),
    };
    backgroundThrottling.refresh();
  }

  if (isMainWindowFullscreen(mainWindow)) {
    setMainWindowFullscreen(mainWindow, false);
  }

  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  }

  const fit = fitMainWindowBoundsToExportSize(exportSize);
  if (!fit) {
    return false;
  }
  const { exportDpr } = fit;
  mainWindow.focus();
  return {
    success: true,
    dpr: exportDpr,
  };
});

ipcMain.handle('video-export-restore-window', (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to restore the main window after export.');
  }

  if (!mainWindow || mainWindow.isDestroyed() || !videoExportWindowRestoreState) {
    videoExportWindowRestoreState = null;
    backgroundThrottling.refresh();
    return false;
  }

  const restoreState = videoExportWindowRestoreState;
  videoExportWindowRestoreState = null;
  backgroundThrottling.refresh();
  mainWindow.setBounds(restoreState.bounds, true);

  if (restoreState.isFullScreen) {
    setMainWindowFullscreen(mainWindow, true);
  } else if (restoreState.isMaximized) {
    mainWindow.maximize();
  }

  return true;
});

// The export file is written chunk by chunk while recording (see videoExportFileWriter.cjs);
// a whole-file write would need the entire video in memory and in a single IPC message.
const assertTrustedVideoExportWriter = (event) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to write a video export file.');
  }
};

ipcMain.handle('video-export-open-file', (event, filePath) => {
  assertTrustedVideoExportWriter(event);
  return videoExportFileWriter.open(filePath);
});

ipcMain.handle('video-export-append-chunk', (event, sessionId, data) => {
  assertTrustedVideoExportWriter(event);
  return videoExportFileWriter.append(sessionId, data);
});

ipcMain.handle('video-export-finish-file', (event, sessionId) => {
  assertTrustedVideoExportWriter(event);
  return videoExportFileWriter.finish(sessionId);
});

ipcMain.handle('video-export-abort-file', (event, sessionId) => {
  assertTrustedVideoExportWriter(event);
  return videoExportFileWriter.abort(sessionId);
});

ipcMain.handle('debug-get-rendered-fonts', async (event, selector) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    throw new Error('Untrusted renderer attempted to read rendered font data.');
  }

  return getRenderedFontReport(selector);
});

// Integrate AI logic locally into Electron
ipcMain.handle('generate-theme', firstParty('generate-theme', async (event, lyricsText, options = {}) => {
  try {
    const { isPureMusic = false, songTitle } = options;
    const provider = store.get('AI_PROVIDER') || 'gemini';
    const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
    const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
    const snippet = lyricsText.slice(0, 2000);

    let dualTheme = null;

    if (provider === 'openai') {
      const systemPrompt = buildThemeSystemPrompt(true, aiSystemPrompt('theme', ''));
      const sourcePrompt = buildThemeSourcePrompt(snippet, isPureMusic, songTitle);
      const content = await runAiJsonCompletion({
        store: aiCredentials.settingsView,
        usageMeter: aiUsageMeter,
        task: 'theme',
        systemPrompt,
        sourcePrompt,
        schema: THEME_JSON_SCHEMA,
        schemaName: THEME_JSON_SCHEMA_NAME,
        customFetch,
        answerTokens: THEME_MAX_OUTPUT_TOKENS,
      });

      let jsonStr = content.trim();
      if (jsonStr.startsWith('```')) {
        jsonStr = jsonStr.replace(/^```(json)?\n/, '').replace(/\n```$/, '');
      }
      dualTheme = sanitizeGeneratedDualTheme(JSON.parse(jsonStr));

      const providerLabel = await aiProviderLabel(aiCredentials.settingsView);
      dualTheme.light.provider = providerLabel;
      dualTheme.dark.provider = providerLabel;

    } else {
      const systemPrompt = buildThemeSystemPrompt(true, aiSystemPrompt('theme', ''));
      const sourcePrompt = buildThemeSourcePrompt(snippet, isPureMusic, songTitle);
      // The key is read through the credential store's view (decrypted in the main process only);
      // runGeminiThemeCompletion throws when it is not configured.
      dualTheme = sanitizeGeneratedDualTheme(await runGeminiThemeCompletion({
        store: aiCredentials.settingsView,
        usageMeter: aiUsageMeter,
        systemPrompt,
        sourcePrompt,
        responseSchema: getGeminiResponseSchema(),
        answerTokens: THEME_MAX_OUTPUT_TOKENS,
        customFetch
      }));

      dualTheme.light.provider = 'Google Gemini (Local)';
      dualTheme.dark.provider = 'Google Gemini (Local)';
    }

    dualTheme.light.fontStyle = 'sans';
    dualTheme.light.animationIntensity = 'normal';
    dualTheme.dark.fontStyle = 'sans';
    dualTheme.dark.animationIntensity = 'normal';
    return dualTheme;
  } catch (e) {
    console.error(e);
    throw new Error(e instanceof Error ? e.message : String(e), { cause: e });
  }
}));

registerAiModelDiscovery({ ipcMain, aiCredentials, store, isTrustedMainWindowContents, fetchWithOptionalSystemProxy });

// "Test connection" button in AI settings: sends "hello" using the values currently in the form
// (not the saved ones, nothing is persisted) over the same fetch/proxy path as real AI requests.
// Never throws: a failed connection is returned as a displayable result, and the key is not echoed.
ipcMain.handle('ai-test-connection', async (event, payload) => {
  if (!isTrustedMainWindowContents(event.sender)) {
    return { ok: false, durationMs: 0, errorKind: 'invalid', error: 'Untrusted caller.' };
  }
  try {
    const useSystemProxy = payload && typeof payload === 'object' && typeof payload.useSystemProxy === 'boolean'
      ? payload.useSystemProxy
      : (store.get('USE_SYSTEM_PROXY_FOR_AI') || false);
    const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
    // An empty key field means "use the saved key": the renderer never receives it to send back.
    let testPayload = payload;
    if (payload && typeof payload === 'object'
      && (payload.apiKey === undefined || payload.apiKey === null || typeof payload.apiKey === 'string')) {
      const resolved = aiCredentials.resolveTestApiKey(payload.provider, payload.apiKey, payload.apiUrl);
      if (resolved.error) {
        return { ok: false, durationMs: 0, errorKind: 'config', error: resolved.error };
      }
      testPayload = { ...payload, apiKey: resolved.apiKey };
    }
    return await runAiConnectionTest(testPayload, { customFetch });
  } catch (e) {
    console.error('[ai-test] failed:', e instanceof Error ? e.message : String(e));
    return { ok: false, durationMs: 0, errorKind: 'network', error: 'Connection test failed unexpectedly.' };
  }
});

// Proofreads an existing lyric draft: punctuation, spacing between scripts and obvious
// homophone mistakes, with the line count held fixed because the timings came from those lines. The
// answer is validated by the caller (shared/lyricsPolishPrompt.parsePolishResponse); this handler
// only talks to whichever model the user configured, the same way segmentation does.
ipcMain.handle('polish-lyrics', firstParty('polish-lyrics', async (event, payload) => {
  const sourceLines = payload && Array.isArray(payload.lines)
    ? payload.lines.map((line) => String(line == null ? '' : line))
    : [];
  if (sourceLines.length === 0) {
    throw new Error('No lyric lines to polish');
  }

  const title = payload && typeof payload.title === 'string' ? payload.title : null;
  const artist = payload && typeof payload.artist === 'string' ? payload.artist : null;
  const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
  const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
  const provider = store.get('AI_PROVIDER') || 'gemini';
  console.log(`[polish-lyrics] polishing ${sourceLines.length} lines via ${provider}${useSystemProxy ? ' (system proxy)' : ''}`);

  try {
    return await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      // Mechanical editing: an attempt that can switch reasoning off does so (the adapter decides),
      // because thinking here buys nothing and costs seconds per chunk.
      task: 'polish',
      systemPrompt: aiSystemPrompt('polish', buildPolishSystemPrompt()),
      sourcePrompt: buildPolishSourcePrompt(sourceLines, { title, artist }),
      schema: POLISH_JSON_SCHEMA,
      schemaName: POLISH_SCHEMA_NAME,
      geminiSchema: POLISH_GEMINI_SCHEMA,
      customFetch,
      answerTokens: POLISH_MAX_OUTPUT_TOKENS,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[polish-lyrics] failed:', message);
    throw new Error(message, { cause: e });
  }
}));

// 歌手简介：只让模型写「一段话」，不给它联网，也不让它编时间线。
// 返回解析后的 { bio }；解析失败就抛，由渲染层显示「生成失败」而不是塞半句话进简介。
const ARTIST_BIO_JSON_SCHEMA = {
  type: 'object',
  properties: { bio: { type: 'string' } },
  required: ['bio'],
  additionalProperties: false,
};
const ARTIST_BIO_GEMINI_SCHEMA = {
  type: 'object',
  properties: { bio: { type: 'string' } },
  required: ['bio'],
};
// 简介是要给人读的三四段话：600–800 字，token 上限按最坏情况（中文接近一字一 token）留足。
const ARTIST_BIO_MAX_OUTPUT_TOKENS = 2400;
const ARTIST_BIO_MIN_CHARS = 600;
const ARTIST_BIO_TARGET_CHARS = 700;
const ARTIST_BIO_MAX_CHARS = 800;
const ARTIST_BIO_SONG_LIMIT = 5;

// 模型对 `zh-CN` 这种标签时常回英文；把标签翻成人话再写进提示词，命中率高得多。
function describePromptLanguage(language) {
  const raw = String(language || '').toLowerCase();
  if (raw.startsWith('zh-hant') || /-(tw|hk|mo)$/.test(raw)) return 'Chinese (Traditional, 繁體中文)';
  if (raw.startsWith('zh')) return 'Chinese (Simplified, 简体中文)';
  if (raw.startsWith('ja')) return 'Japanese (日本語)';
  if (raw.startsWith('ko')) return 'Korean (한국어)';
  if (raw.startsWith('in') || raw.startsWith('id')) return 'Indonesian (Bahasa Indonesia)';
  if (raw.startsWith('de')) return 'German (Deutsch)';
  if (raw.startsWith('fr')) return 'French (Français)';
  if (raw.startsWith('es')) return 'Spanish (Español)';
  if (raw.startsWith('ru')) return 'Russian (Русский)';
  return 'English';
}

function buildArtistBioSystemPrompt() {
  return [
    'You write the biography of a music artist for one listener of a local, offline music player.',
    'Rules:',
    `- Three or four paragraphs of plain prose, separated by blank lines. Between ${ARTIST_BIO_MIN_CHARS} and ${ARTIST_BIO_MAX_CHARS} characters in total, aimed at ${ARTIST_BIO_TARGET_CHARS}.`,
    '- No markdown, no bullet lists, no headings, no quotes around the whole text.',
    '- First paragraph: who the artist is, where they come from, genre, era and signature sound.',
    '- Second paragraph: what they are known for — one or two representative works or career moments.',
    "- Third paragraph: introduce two or three of the songs listed below as works worth knowing — their mood,",
    '  tempo, arrangement, what makes them recognisable. Write as a critic would, for any listener.',
    '  Never mention the person reading, their collection, how often anything was played, favourites,',
    '  or listening habits; the text must read as an independent overview of the artist.',
    '- Fourth paragraph (optional): what a listener should expect from the rest of their catalogue.',
    '- Only state things that are widely documented about the artist. If you are not sure, write less:',
    '  a shorter accurate note beats a longer invented one. Never invent awards, dates, album titles or chart positions.',
    '- The text MUST be written in {{language}}, even if the artist name or the albums in the library',
    '  are written in another script. Do not answer in English unless the requested language is English.',
    'Reply with JSON only: {"bio": "..."}.',
  ].join('\n');
}

function buildArtistBioSourcePrompt({ artistName, albumNames, existingBio, songs, librarySongCount }) {
  const lines = [`Artist name: ${artistName}`];
  if (albumNames.length > 0) lines.push(`Albums in this library: ${albumNames.join(' / ')}`);
  if (songs.length > 0) {
    // 只给歌名与顺序：次数、收藏这类信息一旦写进提示词，模型会顺手写进正文。
    lines.push(`Songs to name in the third paragraph, in this order: ${songs.map(song => `"${song.title}"`).join('; ')}`);
  } else {
    lines.push('No song of this artist is available to name; describe the catalogue in general terms only.');
  }
  if (librarySongCount > 0 && songs.length < 3) {
    lines.push(`(Only ${librarySongCount} song${librarySongCount === 1 ? '' : 's'} of theirs are known here, so do not claim a broad overview of their catalogue.)`);
  }
  if (existingBio) lines.push(`Current draft (improve it, keep its facts): ${existingBio.slice(0, 900)}`);
  return lines.join('\n');
}

// 歌手简介走文本模型；与其它 AI 链路一样用用户自己的 key，系统代理按设置。
ipcMain.handle('ai-artist-bio', firstParty('ai-artist-bio', async (event, payload) => {
  const artistName = payload && typeof payload.artistName === 'string' ? payload.artistName.trim() : '';
  if (!artistName) throw new Error('No artist name to describe');
  const albumNames = payload && Array.isArray(payload.albumNames)
    ? payload.albumNames.map(name => String(name || '').trim()).filter(Boolean).slice(0, 6)
    : [];
  const existingBio = payload && typeof payload.existingBio === 'string' ? payload.existingBio.trim() : '';
  const songs = payload && Array.isArray(payload.songs)
    ? payload.songs
      .map(song => ({
        title: song && typeof song.title === 'string' ? song.title.trim() : '',
        playCount: song && Number.isFinite(song.playCount) ? Math.max(0, Math.floor(song.playCount)) : 0,
        completedCount: song && Number.isFinite(song.completedCount) ? Math.max(0, Math.floor(song.completedCount)) : 0,
        liked: Boolean(song && song.liked),
      }))
      .filter(song => Boolean(song.title))
      .slice(0, ARTIST_BIO_SONG_LIMIT)
    : [];
  const librarySongCount = payload && Array.isArray(payload.librarySongs)
    ? payload.librarySongs.filter(title => String(title || '').trim()).length
    : songs.length;
  const language = payload && typeof payload.language === 'string' && payload.language.trim()
    ? payload.language.trim()
    : 'zh-CN';
  const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
  const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
  const provider = store.get('AI_PROVIDER') || 'gemini';
  console.log(`[ai-artist-bio] writing a bio for ${artistName} via ${provider}${useSystemProxy ? ' (system proxy)' : ''}`);
  try {
    const raw = await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      task: 'artist-bio',
      systemPrompt: aiSystemPrompt('artist-bio', buildArtistBioSystemPrompt(), describePromptLanguage(language)),
      sourcePrompt: buildArtistBioSourcePrompt({ artistName, albumNames, existingBio, songs, librarySongCount }),
      schema: ARTIST_BIO_JSON_SCHEMA,
      schemaName: 'artist_bio',
      geminiSchema: ARTIST_BIO_GEMINI_SCHEMA,
      customFetch,
      answerTokens: ARTIST_BIO_MAX_OUTPUT_TOKENS,
    });
    const parsed = parseJsonReply(raw);
    const bio = parsed && typeof parsed.bio === 'string' ? parsed.bio.trim() : '';
    if (!bio) throw new Error('The model returned an empty biography');
    return { bio, provider };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[ai-artist-bio] failed:', message);
    throw new Error(message, { cause: error });
  }
}));

// 今日推荐的评语：把这一批歌（歌名、歌手、为什么在这里）交给模型，请它写一篇抒情短文。
// 只写文章、不编事实：不给它联网，也不提「算法」「推荐系统」「播放次数」。
const TODAY_REVIEW_JSON_SCHEMA = {
  type: 'object',
  properties: { review: { type: 'string' } },
  required: ['review'],
  additionalProperties: false,
};
const TODAY_REVIEW_GEMINI_SCHEMA = {
  type: 'object',
  properties: { review: { type: 'string' } },
  required: ['review'],
};
// 600 字的短文：上限按最坏情况（中文接近一字一 token）留足。
const TODAY_REVIEW_MAX_OUTPUT_TOKENS = 2000;
const TODAY_REVIEW_MIN_CHARS = 400;
const TODAY_REVIEW_TARGET_CHARS = 600;
const TODAY_REVIEW_MAX_CHARS = 900;
const TODAY_REVIEW_SONG_LIMIT = 20;
const TODAY_REVIEW_LINE_LIMIT = 160;

function buildTodayReviewSystemPrompt() {
  return [
    'You are a music writer. You are handed the songs a listener was served today, each with one short reason why it is there.',
    `Write one short essay of three or four paragraphs, between ${TODAY_REVIEW_MIN_CHARS} and ${TODAY_REVIEW_MAX_CHARS} characters in total, aimed at ${TODAY_REVIEW_TARGET_CHARS}.`,
    'The essay is about the songs and the mood they share: why these belong together on one day, what thread runs through them.',
    'Name several of the songs and their artists naturally, the way a column would, but do not list them.',
    'Never mention recommendations, algorithms, playlists, statistics, play counts, or the software that produced this.',
    'Do not address the reader in the second person; write about the music, not about them.',
    'Do not invent facts about the artists (no birthdays, no chart positions, no discographies).',
    'Plain prose only: no headings, no bullet points, no markdown, no quotation marks around the whole text.',
    'Write in {{language}}.',
    // 必须明说 json：OpenAI 兼容端点（含 DeepSeek）在 response_format 为 json_object 时，
    // 会拒绝提示词里没有 "json" 字样的请求（400 Prompt must contain the word 'json'）。
    'Reply with JSON only: {"review": "..."}.',
  ].join('\n');
}

// JSON mode does not mean the model sends JSON only: DeepSeek happily answers with the object and
// then a sentence of its own ("Unexpected non-whitespace character after JSON at position 141").
// Take the first complete object it wrote and ignore whatever follows.
function parseJsonReply(raw) {
  if (typeof raw !== 'string') return raw;
  const text = raw.trim();
  try {
    return JSON.parse(text);
  } catch {
    // Fall through to the object hunt.
  }
  const start = text.indexOf('{');
  if (start < 0) throw new Error('The model did not answer with JSON');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
    } else if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) return JSON.parse(text.slice(start, index + 1));
    }
  }
  throw new Error('The model left its JSON object open');
}

function buildTodayReviewSourcePrompt({ songs }) {
  const lines = ['Songs of the day, in the order they matter:'];
  songs.forEach((song, index) => {
    lines.push(`${index + 1}. "${song.title}" — ${song.artist} — ${song.reason}`);
  });
  return lines.join('\n');
}

// 与其它 AI 链路一样用用户自己的 key，系统代理按设置。
ipcMain.handle('ai-today-review', firstParty('ai-today-review', async (event, payload) => {
  const songs = payload && Array.isArray(payload.songs)
    ? payload.songs
      .map(song => ({
        title: song && typeof song.title === 'string' ? song.title.trim() : '',
        artist: song && typeof song.artist === 'string' ? song.artist.trim() : '',
        reason: song && typeof song.reason === 'string' ? song.reason.trim().slice(0, TODAY_REVIEW_LINE_LIMIT) : '',
      }))
      .filter(song => Boolean(song.title))
      .slice(0, TODAY_REVIEW_SONG_LIMIT)
    : [];
  if (songs.length === 0) throw new Error('No songs to write about');
  const language = payload && typeof payload.language === 'string' && payload.language.trim()
    ? payload.language.trim()
    : 'zh-CN';
  const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
  const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
  const provider = store.get('AI_PROVIDER') || 'gemini';
  console.log(`[ai-today-review] writing about ${songs.length} songs via ${provider}${useSystemProxy ? ' (system proxy)' : ''}`);
  try {
    const raw = await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      task: 'today-review',
      systemPrompt: aiSystemPrompt('today-review', buildTodayReviewSystemPrompt(), describePromptLanguage(language)),
      sourcePrompt: buildTodayReviewSourcePrompt({ songs }),
      schema: TODAY_REVIEW_JSON_SCHEMA,
      schemaName: 'today_review',
      geminiSchema: TODAY_REVIEW_GEMINI_SCHEMA,
      customFetch,
      answerTokens: TODAY_REVIEW_MAX_OUTPUT_TOKENS,
    });
    const parsed = parseJsonReply(raw);
    const review = parsed && typeof parsed.review === 'string' ? parsed.review.trim() : '';
    if (!review) throw new Error('The model returned an empty review');
    return { review, provider };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[ai-today-review] failed:', message);
    throw new Error(message, { cause: error });
  }
}));

// 年度盘点的文案：一页一句装饰性评语，外加结尾的一封信。数字与页面全部由本地算好，
// 这里只要它把这些数字说出人味来——所以提示词里明确「不要编事实」。
// 两次请求，两份 JSON：每页一句 + 开场一句，以及结尾那封信。
// 分开的理由不是省钱，是「一半成功」也要能用：句子到了就用句子，信没来就退回模板。
const YEAR_REVIEW_LINES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    opening: { type: 'string' },
    pages: { type: 'object' },
  },
  required: ['opening', 'pages'],
  additionalProperties: false,
};
const YEAR_REVIEW_LINES_GEMINI_SCHEMA = {
  type: 'object',
  properties: {
    opening: { type: 'string' },
    pages: { type: 'object' },
  },
  required: ['opening', 'pages'],
};
const YEAR_REVIEW_LETTER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    essay: { type: 'string' },
  },
  required: ['essay'],
  additionalProperties: false,
};
const YEAR_REVIEW_LETTER_GEMINI_SCHEMA = {
  type: 'object',
  properties: {
    essay: { type: 'string' },
  },
  required: ['essay'],
};
const YEAR_REVIEW_ANTHEM_JSON_SCHEMA = {
  type: 'object',
  properties: {
    essay: { type: 'string' },
  },
  required: ['essay'],
  additionalProperties: false,
};
const YEAR_REVIEW_ANTHEM_GEMINI_SCHEMA = {
  type: 'object',
  properties: {
    essay: { type: 'string' },
  },
  required: ['essay'],
};
const YEAR_REVIEW_UNHEARD_JSON_SCHEMA = {
  type: 'object',
  properties: {
    essay: { type: 'string' },
  },
  required: ['essay'],
  additionalProperties: false,
};
const YEAR_REVIEW_UNHEARD_GEMINI_SCHEMA = {
  type: 'object',
  properties: {
    essay: { type: 'string' },
  },
  required: ['essay'],
};
const YEAR_REVIEW_LINES_OUTPUT_TOKENS = 1400;
const YEAR_REVIEW_UNHEARD_OUTPUT_TOKENS = 1400;
const YEAR_REVIEW_ANTHEM_OUTPUT_TOKENS = 1800;
const YEAR_REVIEW_LETTER_OUTPUT_TOKENS = 1600;
const YEAR_REVIEW_PAGE_LIMIT = 12;
const YEAR_REVIEW_SONG_LIMIT = 10;

function buildYearReviewLinesSystemPrompt() {
  return [
    'You write two kinds of short text for a yearly listening review: one opening line, and one sentence for each page.',
    'The numbers are already computed and handed to you. Give them feeling; never change them and never invent facts.',
    'opening: one line of at most 24 characters that a reader sees before turning the first page. It is the mood of the whole year, not a summary of a number.',
    'pages: for every page key you are given, one or two sentences, about 60-110 characters in total, in the requested language. Say something specific about the number or the name on that page instead of a general compliment.',
    'Tone: warm, a little wry, confident about the listener tastes, generous about what they missed. Never flattering in a generic way; name the concrete thing that makes the year stand out.',
    'Do not invent titles, artists, chart positions, birthdays or discographies.',
    'Plain prose only, no headings, no bullet points, no markdown.',
    'Write in {{language}}.',
    'Reply with JSON only: {"opening": "...", "pages": {"<page key>": "<one sentence>"}}.',
  ].join('\n');
}

function buildYearReviewLetterSystemPrompt() {
  return [
    'You write the closing letter of a yearly listening review.',
    'The numbers are already computed and handed to you. Give them feeling; never change them and never invent facts.',
    'Three or four short paragraphs addressed to the listener as someone you have been listening alongside all year.',
    'Spend most of the letter on the three songs at the top of the list: what each one sounds like in the lines you are given, and what it says about the listener that these three kept coming back. Then mention the shape of their day (late nights, the hours they keep) and the size of the year in hours. Encourage them to keep listening.',
    'Do not mention the software, the algorithm, play counts as numbers, or that a model wrote this.',
    'Do not invent titles, artists, chart positions, birthdays or discographies.',
    'Plain prose only, no headings, no bullet points, no markdown.',
    'Write in {{language}}.',
    'Reply with JSON only: {"essay": "..."}.',
  ].join('\n');
}

function buildYearReviewAnthemSystemPrompt() {
  return [
    'You write the essay for the song of the year in a yearly listening review: the one song this listener played most.',
    'Write about 450-550 characters in the requested language, as three or four short paragraphs of plain prose.',
    'Cover, in this order: what the lyrics are actually about (quote one or two short lines from the lyrics you are given, exactly as written), what listeners and critics have said about this song (if you can look it up, use what you find; if you cannot, say nothing about it rather than inventing a review), and why this listener in particular would have returned to it all year.',
    'End with one encouraging sentence about carrying the song into next year.',
    'Never invent chart positions, awards, release dates or biographies. Never mention the software, the algorithm, or that a model wrote this.',
    'Plain prose only, no headings, no bullet points, no markdown.',
    'Write in {{language}}.',
    'Reply with JSON only: {"essay": "..."}.',
  ].join('\n');
}

function buildYearReviewUnheardSystemPrompt() {
  return [
    'You write the essay for the "songs left behind" page of a yearly listening review.',
    'Write 400-460 characters in the requested language, as four short paragraphs of plain prose.',
    'Four paragraphs, and do not stop early: a two-sentence answer is not an essay.',
    'The listener has been playing a handful of artists all year and never touched some of their other songs. You are given those artists, how much the listener played them, and the titles of the songs they never played.',
    'Cover, in this order: how much this listener loves these artists (use the plays you are given), why a good song can sit unplayed (albums are deep, shuffle is lazy, one song loops for weeks - never blame the listener), and what one or two of the listed songs might feel like given the title and the artist.',
    'Do not invent lyrics, chart positions, awards or release dates. Never mention the software, the algorithm, or that a model wrote this.',
    'Plain prose only, no headings, no bullet points, no markdown.',
    'Write in {{language}}.',
    'Reply with JSON only: {"essay": "..."}.',
  ].join('\n');
}

function buildYearReviewSourcePrompt({ year, pages, songs, part, wantOpening, song, lyrics, facts }) {
  const lines = ['Part: ' + (part === 'letter'
    ? 'the closing letter'
    : (part === 'anthem' ? 'the song of the year' : (part === 'unheard' ? 'the songs left behind' : 'the page sentences'))), 'Year: ' + year];
  if (part === 'unheard') {
    lines.push('The familiar artists and what they left unplayed:');
    lines.push(facts);
    return lines.join('\n');
  }
  if (part === 'anthem') {
    lines.push('Song of the year: "' + song.title + '" - ' + song.artist);
    lines.push('Lyrics (timings and translation markers removed):');
    lines.push(lyrics);
    return lines.join('\n');
  }
  if (part !== 'letter') {
    lines.push('Opening: ' + (wantOpening ? 'one line for the year' : 'not needed this time - return an empty string'));
  }
  pages.forEach(page => {
    lines.push('Page "' + page.key + '": ' + page.facts);
  });
  if (songs.length > 0) {
    lines.push('Most played songs:');
    songs.forEach((song, index) => {
      const snippet = song.snippet ? ' | lines: ' + song.snippet : '';
      lines.push((index + 1) + '. "' + song.title + '" - ' + song.artist + ' (' + song.plays + ' plays)' + snippet);
    });
  }
  return lines.join('\n');
}

ipcMain.handle('ai-year-review', firstParty('ai-year-review', async (event, payload) => {
  const year = payload && Number.isFinite(payload.year) ? Math.trunc(payload.year) : new Date().getUTCFullYear();
  const pages = payload && Array.isArray(payload.pages)
    ? payload.pages
      .map(page => ({
        key: page && typeof page.key === 'string' ? page.key.trim().slice(0, 40) : '',
        facts: page && typeof page.facts === 'string' ? page.facts.trim().slice(0, 400) : '',
      }))
      .filter(page => Boolean(page.key) && Boolean(page.facts))
      .slice(0, YEAR_REVIEW_PAGE_LIMIT)
    : [];
  const songs = payload && Array.isArray(payload.songs)
    ? payload.songs
      .map(song => ({
        title: song && typeof song.title === 'string' ? song.title.trim() : '',
        artist: song && typeof song.artist === 'string' ? song.artist.trim() : '',
        plays: song && Number.isFinite(song.plays) ? Math.trunc(song.plays) : 0,
        snippet: song && typeof song.snippet === 'string' ? song.snippet.trim().slice(0, 80) : '',
      }))
      .filter(song => Boolean(song.title))
      .slice(0, YEAR_REVIEW_SONG_LIMIT)
    : [];
  const anthemSong = payload && payload.song && typeof payload.song === 'object'
    ? {
      title: typeof payload.song.title === 'string' ? payload.song.title.trim().slice(0, 120) : '',
      artist: typeof payload.song.artist === 'string' ? payload.song.artist.trim().slice(0, 120) : '',
    }
    : null;
  const anthemLyrics = payload && typeof payload.lyrics === 'string' ? payload.lyrics.trim().slice(0, 1600) : '';
  const unheardFacts = payload && typeof payload.facts === 'string' ? payload.facts.trim().slice(0, 1600) : '';
  const partRaw = payload && payload.part;
  const part = partRaw === 'letter' ? 'letter' : (partRaw === 'anthem-essay' ? 'anthem' : (partRaw === 'unheard-essay' ? 'unheard' : 'lines'));
  if (part === 'lines' && pages.length === 0) {
    // 渲染层只会把有事实的页发过来，所以走到这里通常是「新渲染层 + 旧主进程」（热更新）
    // 或者一次空记录的重算。抛错只会在控制台留一条吓人的堆栈，页面上什么都不会变，
    // 所以这里直接回一份空句子。
    console.warn('[ai-year-review] asked for page sentences without any page - skipped');
    return { opening: '', pages: {} };
  }
  if (part === 'anthem' && (!anthemSong || !anthemSong.title || !anthemLyrics)) {
    throw new Error('The song of the year needs a title and lyrics');
  }
  if (part === 'unheard' && !unheardFacts) throw new Error('Nothing to recommend');
  const language = payload && typeof payload.language === 'string' && payload.language.trim()
    ? payload.language.trim()
    : 'zh-CN';
  const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
  const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
  const provider = store.get('AI_PROVIDER') || 'gemini';
  console.log('[ai-year-review] writing the ' + part + ' for ' + year + ' via ' + provider);
  try {
    const raw = await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      task: 'year-review',
      systemPrompt: aiSystemPrompt(
        'year-review',
        part === 'letter'
          ? buildYearReviewLetterSystemPrompt()
          : (part === 'anthem'
            ? buildYearReviewAnthemSystemPrompt()
            : (part === 'unheard' ? buildYearReviewUnheardSystemPrompt() : buildYearReviewLinesSystemPrompt())),
        describePromptLanguage(language),
      ),
      sourcePrompt: buildYearReviewSourcePrompt({
        year,
        pages,
        songs,
        part,
        wantOpening: !(payload && payload.wantOpening === false),
        song: anthemSong || { title: '', artist: '' },
        lyrics: anthemLyrics,
        facts: unheardFacts,
      }),
      schema: part === 'letter'
        ? YEAR_REVIEW_LETTER_JSON_SCHEMA
        : (part === 'anthem'
          ? YEAR_REVIEW_ANTHEM_JSON_SCHEMA
          : (part === 'unheard' ? YEAR_REVIEW_UNHEARD_JSON_SCHEMA : YEAR_REVIEW_LINES_JSON_SCHEMA)),
      schemaName: part === 'letter'
        ? 'year_review_letter'
        : (part === 'anthem' ? 'year_review_anthem' : (part === 'unheard' ? 'year_review_unheard' : 'year_review_lines')),
      geminiSchema: part === 'letter'
        ? YEAR_REVIEW_LETTER_GEMINI_SCHEMA
        : (part === 'anthem'
          ? YEAR_REVIEW_ANTHEM_GEMINI_SCHEMA
          : (part === 'unheard' ? YEAR_REVIEW_UNHEARD_GEMINI_SCHEMA : YEAR_REVIEW_LINES_GEMINI_SCHEMA)),
      customFetch,
      answerTokens: part === 'letter'
        ? YEAR_REVIEW_LETTER_OUTPUT_TOKENS
        : (part === 'anthem'
          ? YEAR_REVIEW_ANTHEM_OUTPUT_TOKENS
          : (part === 'unheard' ? YEAR_REVIEW_UNHEARD_OUTPUT_TOKENS : YEAR_REVIEW_LINES_OUTPUT_TOKENS)),
    });
    const parsed = parseJsonReply(raw);
    if (part === 'anthem' || part === 'unheard') {
      const essay = parsed && typeof parsed.essay === 'string' ? parsed.essay.trim() : '';
      if (!essay) throw new Error(part === 'anthem' ? 'The model returned an empty song essay' : 'The model returned nothing about the songs left behind');
      return { essay, provider };
    }
    if (part === 'letter') {
      const essay = parsed && typeof parsed.essay === 'string' ? parsed.essay.trim() : '';
      if (!essay) throw new Error('The model returned an empty letter');
      return { essay, provider };
    }
    const prosePages = parsed && parsed.pages && typeof parsed.pages === 'object' ? parsed.pages : {};
    const opening = parsed && typeof parsed.opening === 'string' ? parsed.opening.trim().slice(0, 48) : '';
    const cleanPages = {};
    pages.forEach(page => {
      const sentence = prosePages[page.key];
      if (typeof sentence === 'string' && sentence.trim()) cleanPages[page.key] = sentence.trim().slice(0, 240);
    });
    if (!opening && Object.keys(cleanPages).length === 0) throw new Error('The model returned no sentences');
    return { opening, pages: cleanPages, provider };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[ai-year-review] failed:', message);
    throw new Error(message, { cause: error });
  }
}));

// Recalls a song's real lyric text from the model, for the case where the embedded lyrics are wrong
// or missing. The answer never carries timings (the local aligner derives those), and
// shared/lyricsTextPrompt.parseLookupResponse decides in the renderer whether the text is
// trustworthy enough to show at all — this handler only talks to the configured model.
ipcMain.handle('lookup-lyrics', firstParty('lookup-lyrics', async (event, payload) => {
  const title = payload && typeof payload.title === 'string' ? payload.title : null;
  const artist = payload && typeof payload.artist === 'string' ? payload.artist : null;
  const durationMs = payload && Number.isFinite(payload.durationMs) ? payload.durationMs : null;
  if (!title && !artist) {
    throw new Error('No song title or artist to look lyrics up for');
  }

  const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
  const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
  const provider = store.get('AI_PROVIDER') || 'gemini';
  console.log(`[lookup-lyrics] "${title || '(unknown)'}" — ${artist || '(unknown)'} via ${provider}${useSystemProxy ? ' (system proxy)' : ''}`);

  try {
    return await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      // Copying known lyrics out of memory is not reasoning; the adapter may switch thinking off.
      task: 'lookup',
      systemPrompt: aiSystemPrompt('lookup', buildLookupSystemPrompt()),
      sourcePrompt: buildLookupSourcePrompt({ title, artist, durationMs }),
      schema: LOOKUP_JSON_SCHEMA,
      schemaName: LOOKUP_SCHEMA_NAME,
      geminiSchema: LOOKUP_GEMINI_SCHEMA,
      customFetch,
      answerTokens: TEXT_MAX_OUTPUT_TOKENS,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[lookup-lyrics] failed:', message);
    throw new Error(message, { cause: e });
  }
}));

// Translates a run of lyric lines, keeping the count fixed so the caller can pair each translation
// with the line (and timing) it belongs to.
ipcMain.handle('translate-lyrics', firstParty('translate-lyrics', async (event, payload) => {
  const sourceLines = payload && Array.isArray(payload.lines)
    ? payload.lines.map((line) => String(line == null ? '' : line))
    : [];
  if (sourceLines.length === 0) {
    throw new Error('No lyric lines to translate');
  }
  const targetLanguage = payload && typeof payload.language === 'string' && payload.language.trim()
    ? payload.language.trim()
    : 'English';

  // 歌名/歌手/专辑只用来消歧义（人名、地名、作品名），不写进译文。
  const context = payload && payload.context && typeof payload.context === 'object'
    ? {
        title: typeof payload.context.title === 'string' ? payload.context.title : '',
        artist: typeof payload.context.artist === 'string' ? payload.context.artist : '',
        album: typeof payload.context.album === 'string' ? payload.context.album : '',
      }
    : null;

  const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
  const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
  const provider = store.get('AI_PROVIDER') || 'gemini';
  console.log(`[translate-lyrics] ${sourceLines.length} lines into ${targetLanguage} via ${provider}${context && context.title ? ` (${context.title})` : ''}${useSystemProxy ? ' (system proxy)' : ''}`);

  try {
    return await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      task: 'translate',
      systemPrompt: aiSystemPrompt('translate', buildTranslateSystemPrompt(targetLanguage, context), targetLanguage),
      sourcePrompt: buildTranslateSourcePrompt(sourceLines, targetLanguage, context),
      schema: TRANSLATE_JSON_SCHEMA,
      schemaName: TRANSLATE_SCHEMA_NAME,
      geminiSchema: TRANSLATE_GEMINI_SCHEMA,
      customFetch,
      answerTokens: TEXT_MAX_OUTPUT_TOKENS,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[translate-lyrics] failed:', message);
    throw new Error(message, { cause: e });
  }
}));

// Writes the reading (romanization) of a run of lyric lines, keeping the count fixed so each
// reading pairs with the line it belongs to. An empty entry means "nothing to pronounce".
ipcMain.handle('romanize-lyrics', firstParty('romanize-lyrics', async (event, payload) => {
  const sourceLines = payload && Array.isArray(payload.lines)
    ? payload.lines.map((line) => String(line == null ? '' : line))
    : [];
  if (sourceLines.length === 0) {
    throw new Error('No lyric lines to romanize');
  }

  const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
  const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
  const provider = store.get('AI_PROVIDER') || 'gemini';
  console.log(`[romanize-lyrics] ${sourceLines.length} lines via ${provider}${useSystemProxy ? ' (system proxy)' : ''}`);

  try {
    return await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      task: 'romanize',
      systemPrompt: aiSystemPrompt('romanize', buildRomanizeSystemPrompt(), 'romanize'),
      sourcePrompt: buildRomanizeSourcePrompt(sourceLines),
      schema: ROMANIZE_JSON_SCHEMA,
      schemaName: ROMANIZE_SCHEMA_NAME,
      geminiSchema: ROMANIZE_GEMINI_SCHEMA,
      customFetch,
      answerTokens: TEXT_MAX_OUTPUT_TOKENS,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[romanize-lyrics] failed:', message);
    throw new Error(message, { cause: e });
  }
}));

// Word-segments the current song's lyric lines with whichever model the user configured. Shares
// its prompt with the web handlers and with the client's copy-to-a-model-site path through
// shared/lyricSegmentationPrompt.cjs, so all four routes ask for exactly the same thing.
ipcMain.handle('segment-lyrics', firstParty('segment-lyrics', async (event, lines) => {
  // Held outside the try so the failure path can print what the model actually said. Without it a
  // rejected response gives the user a stack trace and nothing to act on.
  let rawResponse = null;
  try {
    const sourceLines = Array.isArray(lines) ? lines.map((line) => String(line == null ? '' : line)) : [];
    if (sourceLines.length === 0) {
      throw new Error('No lyric lines to segment');
    }

    const useSystemProxy = store.get('USE_SYSTEM_PROXY_FOR_AI') || false;
    const customFetch = (url, options) => fetchWithOptionalSystemProxy(url, options, useSystemProxy);
    console.log(`[segment-lyrics] segmenting ${sourceLines.length} lines`
      + ` via ${store.get('AI_PROVIDER') || 'gemini'}${useSystemProxy ? ' (system proxy)' : ''}`);

    rawResponse = await runAiJsonCompletion({
      store: aiCredentials.settingsView,
      usageMeter: aiUsageMeter,
      // Splitting text at word boundaries has nothing to reason about, and a reasoning model left
      // to its own devices spends the whole budget thinking and returns nothing. The segmentation
      // task is what tells each provider's adapter to switch reasoning off (on Gemini, the zero
      // thinking budget of SEGMENTATION_GEMINI_GENERATION_CONFIG).
      task: 'segmentation',
      systemPrompt: aiSystemPrompt('segmentation', buildSegmentationSystemPrompt()),
      sourcePrompt: buildSegmentationSourcePrompt(sourceLines),
      schema: SEGMENTATION_JSON_SCHEMA,
      schemaName: SEGMENTATION_SCHEMA_NAME,
      // Gemini takes its own dialect; see the generation config's comment for the measurements.
      // Sending neither the schema nor the zero thinking budget is what made this take 40s.
      geminiSchema: SEGMENTATION_GEMINI_SCHEMA,
      customFetch,
      answerTokens: SEGMENTATION_MAX_OUTPUT_TOKENS,
    });

    const { boundaries, rejections } = parseSegmentationResponse(rawResponse, sourceLines);
    if (rejections.length > 0) {
      // Not fatal: those lines keep the default split. Logged because a model that mangles many
      // lines is worth noticing, and the renderer only sees a count.
      console.warn(`[segment-lyrics] ${rejections.length}/${sourceLines.length} lines rejected;`
        + ` first: ${rejections[0]}`);
    }
    return boundaries;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[segment-lyrics] failed:', message);
    if (rawResponse) {
      console.error('[segment-lyrics] raw model response:', String(rawResponse).slice(0, 4000));
    }
    throw new Error(message, { cause: e });
  }
}));

// The built-in instructions for each AI task, so the settings page can show what a request says
// without keeping a second copy of the text in the renderer. The theme prompt is its instruction
// part only: the JSON schema is appended when a request is made, and is never edited.
ipcMain.handle('ai-prompt-defaults', firstParty('ai-prompt-defaults', () => ({
  languageToken: AI_PROMPT_LANGUAGE_TOKEN,
  prompts: {
    theme: buildThemeSystemPrompt(false),
    segmentation: buildSegmentationSystemPrompt(),
    polish: buildPolishSystemPrompt(),
    lookup: buildLookupSystemPrompt(),
    translate: buildTranslateSystemPrompt(AI_PROMPT_LANGUAGE_TOKEN),
    'artist-bio': buildArtistBioSystemPrompt(),
    'today-review': buildTodayReviewSystemPrompt(),
    romanize: buildRomanizeSystemPrompt(),
  },
})));

// The ledger itself: when the day, week, month or year started from main's clock, so a report is
// the same numbers whether the renderer asks at 00:00:01 or at noon. The limit travels with it so
// the page can draw its empty state without a second round-trip.
ipcMain.handle('ai-usage-summary', firstParty('ai-usage-summary', () => {
  const summary = aiUsageLedger.summary({ at: new Date() });
  return { ...summary, limit: readAiDailyTokenLimit() };
}));

// The limit is a store key, not a file: it is small, and the renderer already writes settings the
// same way. 0 means no limit; anything not a whole number above zero is refused.
ipcMain.handle('ai-usage-set-limit', firstParty('ai-usage-set-limit', (_event, limit) => {
  const value = Number(limit);
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000_000) {
    throw new Error('The daily AI token limit must be a whole number from 0 to 1000000000');
  }
  store.set(AI_DAILY_TOKEN_LIMIT_KEY, value);
  return { limit: value };
}));
