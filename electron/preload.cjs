const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electron', {
    webUtils: {
      // File.path was removed in modern Electron; this is the supported way to
      // resolve the OS path of a dropped file from the renderer.
      getPathForFile: (file) => webUtils.getPathForFile(file),
    },
    // Beat This! on the CPU, automix's fallback when the renderer's GPU path cannot run. Returns null
    // whenever the weights are not there, which is the browser build's permanent answer.
    runBeatThis: (chunks) => ipcRenderer.invoke('automix-beat-this', chunks),
    // The same model's WebGPU export ({ weights, manifest }) for the renderer's own GPU runtime, or null.
    getBeatThisGpuWeights: (model) => ipcRenderer.invoke('automix-beat-this-gpu-weights', model),
    getHtdemucsGpuWeights: () => ipcRenderer.invoke('automix-beat-this-gpu-weights', 'htdemucs'),
    separateStems: (request) => ipcRenderer.invoke('automix-htdemucs', request),
    // Whether automix is switched on. While it is, the analysis worker keeps htdemucs loaded; switching
    // it off releases it. See electron/analysis/host.cjs.
    // (From the PR #750 re-review, 2026-10-19: not kept while it is on any more - the worker releases
    // htdemucs a minute after each run - and switching it off still releases it at once.)
    setAutomixEnabled: (enabled) => ipcRenderer.send('automix-enabled', enabled === true),
    // Which weights exist, answered without loading them. See the handler for why the settings page
    // is not allowed to infer this from "am I running in Electron".
    getAutomixModelsPresent: () => ipcRenderer.invoke('automix-models-present'),
    // Forced alignment for word-by-word lyrics: the analysis worker runs the aligner over a vocal track
    // and the line-level times. The aligner models are the user's, so `{ declined }` carries the reason
    // the feature cannot run - a missing model directory, a model that will not load. See
    // electron/analysis/align.cjs.
    alignLyrics: (request) => ipcRenderer.invoke('lyrics-align', request),
    // Which aligner model directories exist, without loading them. Missing means unavailable, not slow.
    getLyricsAlignModels: () => ipcRenderer.invoke('lyrics-align-models'),
    // Speech-to-text for a song without lyrics (M3-23). Same answer shape as alignLyrics.
    transcribeLyrics: (request) => ipcRenderer.invoke('lyrics-transcribe', request),
    // Which transcription model directories exist (sensevoice / qwen3_asr), without loading them.
    getLyricsTranscribeModels: () => ipcRenderer.invoke('lyrics-transcribe-models'),
    // The external components page (M3-22): what model weight/component is on disk, and where the
    // folder a person puts it in lives. Paths carry the user name, so all three are first-party.
    // See electron/components/host.cjs.
    listComponents: (options) => ipcRenderer.invoke('components-list', options),
    verifyComponent: (id) => ipcRenderer.invoke('components-verify', id),
    // 导入：对话框在主进程里弹，页面只说装哪一个（不传路径）。
    importComponent: (id) => ipcRenderer.invoke('components-import', id),
    // 下载：地址只来自 shared/modelManifest.json 的镜像清单。进度通过 components-download-progress
    // 推回来，返回一个取消订阅的函数。
    downloadComponent: (id) => ipcRenderer.invoke('components-download', id),
    onComponentDownloadProgress: (listener) => {
        const handler = (_event, progress) => listener(progress);
        ipcRenderer.on('components-download-progress', handler);
        return () => ipcRenderer.removeListener('components-download-progress', handler);
    },
    openComponentFolder: (target) => ipcRenderer.invoke('components-open-folder', target),
    // 影子频谱（M3-25）：让主进程把一首歌变成一份 bands 文件，命中缓存就直接回答。播放不等它。
    // 进度通过 spectrum-progress 推回来，返回一个取消订阅的函数。
    spectrumEnsure: (request) => ipcRenderer.invoke('spectrum-ensure', request),
    // 库里的歌只有文件句柄、没有绝对路径，所以渲染层把字节分块送进来，主进程落临时文件再交给 mpv。
    spectrumStageBegin: (request) => ipcRenderer.invoke('spectrum-stage-begin', request),
    spectrumStageChunk: (stageId, chunk) => ipcRenderer.invoke('spectrum-stage-chunk', { stageId, chunk }),
    spectrumStageAbort: (stageId) => ipcRenderer.invoke('spectrum-stage-abort', { stageId }),
    spectrumStageEnd: (stageId) => ipcRenderer.invoke('spectrum-stage-end', { stageId }),
    spectrumLoad: (request) => ipcRenderer.invoke('spectrum-load', request),
    spectrumStatus: () => ipcRenderer.invoke('spectrum-status'),
    spectrumCancel: (songId) => ipcRenderer.invoke('spectrum-cancel', songId),
    spectrumCacheStats: () => ipcRenderer.invoke('spectrum-cache-stats'),
    spectrumCacheClear: () => ipcRenderer.invoke('spectrum-cache-clear'),
    onSpectrumProgress: (listener) => {
        const handler = (_event, progress) => listener(progress);
        ipcRenderer.on('spectrum-progress', handler);
        return () => ipcRenderer.removeListener('spectrum-progress', handler);
    },
    // One-way stage marks from the automix session into the runtime log. See services/automix/diag.ts.
    diagMark: (text) => ipcRenderer.send('automix-diag', text),
    // The scene engine's room sound (Steam Audio): SceneAcousticsApi of src/services/sceneSound/acousticsTypes.ts.
    // See electron/acoustics/host.cjs.
    sceneAcoustics: {
        available: () => ipcRenderer.invoke('scene-acoustics-available'),
        computeRoom: (request) => ipcRenderer.invoke('scene-acoustics-compute', request),
    },
    // A small picture of a scene's surface, to light the scene by it. See electron/scenes/screenCapture.cjs.
    sceneScreen: {
        capture: (request) => ipcRenderer.invoke('scene-screen-capture', request),
    },
    // Old automix models left in the folder an earlier version let the listener choose. See main.cjs.
    checkLegacyModels: () => ipcRenderer.invoke('legacy-models-check'),
    resolveLegacyModels: (action) => ipcRenderer.invoke('legacy-models-resolve', action),
    openLegacyModelsFolder: () => ipcRenderer.invoke('legacy-models-open'),
    // Developer debug module: the runtime log and the memory monitor. See electron/debug/debugHost.cjs.
    debugGetState: () => ipcRenderer.invoke('debug-get-state'),
    debugSetState: (patch) => ipcRenderer.invoke('debug-set-state', patch),
    debugOpenLogs: (which) => ipcRenderer.invoke('debug-open-logs', which),
    // Batched by the caller - one message per line would cost more than the logging it records.
    debugWriteRuntimeLines: (lines) => ipcRenderer.send('debug-runtime-lines', lines),
    // Uncaught renderer failures, so they outlive the window that raised them. Fire-and-forget.
    reportRendererError: (entry) => ipcRenderer.send('report-renderer-error', entry),
    // D1 startup timeline: one line per mark, written by the main process to startup-trace.log.
    startupTrace: (entry) => ipcRenderer.send('startup-trace', entry),
    // The main process's console lines, for the log panel: what was said so far, then each burst.
    onDebugMainLines: (callback) => {
        // After a reload the window is still listed from its last page, and a burst sent to it can
        // arrive ahead of the backlog this page asks for, which holds the same lines.
        let caughtUp = false;
        const listener = (_event, lines, isBacklog) => {
            caughtUp ||= isBacklog === true;
            if (caughtUp) callback(lines);
        };
        ipcRenderer.on('debug-main-lines', listener);
        ipcRenderer.send('debug-main-lines-ready');
        return () => ipcRenderer.removeListener('debug-main-lines', listener);
    },
    /**
     * What only this process can answer about itself.
     *
     * `app.getAppMetrics()` reports `privateBytes` on Windows. `ProcessMemoryInfo.private` is
     * the same figure for the calling process, which is why this is asked of the renderer rather
     * than read off the metrics table.
     */
    debugRendererMemory: async () => {
        try {
            const memory = await process.getProcessMemoryInfo();
            const blink = process.getBlinkMemoryInfo();
            return {
                pid: process.pid,
                privateKB: memory.private,
                sharedKB: memory.shared,
                blinkAllocatedKB: blink.allocated,
            };
        } catch {
            return null;
        }
    },
    debugReportRendererMemory: (report) => ipcRenderer.send('debug-renderer-memory', report),
    onDebugMemorySample: (callback) => {
        const listener = (_event, sample) => callback(sample);
        ipcRenderer.on('debug-memory-sample', listener);
        return () => ipcRenderer.removeListener('debug-memory-sample', listener);
    },
    platform: process.platform,
    pickMusicFolder: () => ipcRenderer.invoke('pick-music-folder'),
    pickSongDocketFile: () => ipcRenderer.invoke('song-docket-pick-file'),
    getSettings: () => ipcRenderer.invoke('get-settings'),
    saveSettings: (key, value) => ipcRenderer.invoke('save-settings', key, value),
    getRememberWindowSize: () => ipcRenderer.invoke('window-remember-size-get'),
    setRememberWindowSize: (rememberSize) => ipcRenderer.invoke('window-remember-size-set', rememberSize),
    getRememberWindowPosition: () => ipcRenderer.invoke('window-remember-position-get'),
    setRememberWindowPosition: (rememberPosition) => ipcRenderer.invoke('window-remember-position-set', rememberPosition),
    getWindowLayout: () => ipcRenderer.invoke('window-layout-get'),
    setWindowLayout: (freeLayout) => ipcRenderer.invoke('window-layout-set', freeLayout),
    onWallpaperModeChanged: (callback) => {
        const listener = (_event, settings) => callback(settings);
        ipcRenderer.on('wallpaper-mode-changed', listener);
        return () => ipcRenderer.removeListener('wallpaper-mode-changed', listener);
    },
    onWallpaperTransparentRefused: (callback) => {
        const listener = (_event, settings) => callback(settings);
        ipcRenderer.on('wallpaper-transparent-refused', listener);
        return () => ipcRenderer.removeListener('wallpaper-transparent-refused', listener);
    },
    onWallpaperEntryRequested: (callback) => {
        const listener = () => callback();
        ipcRenderer.on('wallpaper-entry-requested', listener);
        return () => ipcRenderer.removeListener('wallpaper-entry-requested', listener);
    },
    getGpuPreferenceState: () => ipcRenderer.invoke('gpu-preference-state'),
    // Windows（#1506，可选）：主进程自己登记的 SMTC（electron/systemMediaControls/）。
    systemMediaControls: {
        getStatus: () => ipcRenderer.invoke('smtc:get-status'),
        setState: (state) => ipcRenderer.invoke('smtc:state', state),
        setArtwork: (trackKey, artwork) => ipcRenderer.invoke('smtc:artwork', trackKey, artwork),
        onCommand: (callback) => {
            const listener = (_event, command) => callback(command);
            ipcRenderer.on('smtc:command', listener);
            return () => ipcRenderer.removeListener('smtc:command', listener);
        },
        onStatus: (callback) => {
            const listener = (_event, status) => callback(status);
            ipcRenderer.on('smtc:status', listener);
            return () => ipcRenderer.removeListener('smtc:status', listener);
        },
    },
    getActiveGpu: () => ipcRenderer.invoke('gpu-preference-active'),
    getWallpaperDisplays: () => ipcRenderer.invoke('wallpaper-displays-get'),
    setWallpaperDisplay: (displayId) => ipcRenderer.invoke('wallpaper-display-set', displayId),
    onWallpaperDisplaysChanged: (callback) => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on('wallpaper-displays-changed', listener);
        return () => ipcRenderer.removeListener('wallpaper-displays-changed', listener);
    },
    setPlaybackDisplaySleepBlockingActive: (active) => ipcRenderer.invoke('playback-display-sleep-set-active', active),
    getBackgroundThrottlingState: () => ipcRenderer.invoke('background-throttling-get'),
    onBackgroundThrottlingChanged: (callback) => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on('background-throttling-changed', listener);
        return () => ipcRenderer.removeListener('background-throttling-changed', listener);
    },
    setAppLocale: (localeKey) => ipcRenderer.invoke('set-app-locale', localeKey),
    getCacheDirectory: () => ipcRenderer.invoke('get-cache-directory'),
    chooseCacheDirectory: () => ipcRenderer.invoke('choose-cache-directory'),
    resetCacheDirectory: () => ipcRenderer.invoke('reset-cache-directory'),
    openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', url),
    // A program the user picked themselves (MusicTag today): pick one path, then open it.
    pickExternalTool: () => ipcRenderer.invoke('external-tool-pick'),
    externalToolStatus: (target) => ipcRenderer.invoke('external-tool-status', target),
    openExternalTool: (target) => ipcRenderer.invoke('external-tool-open', target),
    getAudioCache: (cacheKey) => ipcRenderer.invoke('get-audio-cache', cacheKey),
    hasAudioCache: (cacheKey) => ipcRenderer.invoke('has-audio-cache', cacheKey),
    saveAudioCache: (cacheKey, data, mimeType, limitBytes) => ipcRenderer.invoke('save-audio-cache', cacheKey, data, mimeType, limitBytes),
    removeAudioCache: (cacheKey, size) => ipcRenderer.invoke('remove-audio-cache', cacheKey, size),
    getAudioCacheUsage: () => ipcRenderer.invoke('get-audio-cache-usage'),
    getStorageUsage: () => ipcRenderer.invoke('get-storage-usage'),
    getAudioCacheStats: () => ipcRenderer.invoke('get-audio-cache-stats'),
    clearAudioCache: () => ipcRenderer.invoke('clear-audio-cache'),
    getCoverCache: (cacheKey) => ipcRenderer.invoke('get-cover-cache', cacheKey),
    saveCoverCache: (cacheKey, data, mimeType) => ipcRenderer.invoke('save-cover-cache', cacheKey, data, mimeType),
    removeCoverCache: (cacheKey) => ipcRenderer.invoke('remove-cover-cache', cacheKey),
    getCoverCacheUsage: () => ipcRenderer.invoke('get-cover-cache-usage'),
    clearCoverCache: () => ipcRenderer.invoke('clear-cover-cache'),
    hasLocalCoverAsset: (assetId) => ipcRenderer.invoke('has-local-cover-asset', assetId),
    saveLocalCoverAsset: (assetId, data, mimeType) => ipcRenderer.invoke('save-local-cover-asset', assetId, data, mimeType),
    removeLocalCoverAsset: (assetId) => ipcRenderer.invoke('remove-local-cover-asset', assetId),
    clearLocalCoverAssets: () => ipcRenderer.invoke('clear-local-cover-assets'),
    clearCoverThumbnails: () => ipcRenderer.invoke('clear-cover-thumbnails'),
    saveArtistPhoto: (entityId, bytes) => ipcRenderer.invoke('artist-photo-save', { entityId, bytes }),
    deleteArtistPhoto: (entityId, fileName) => ipcRenderer.invoke('artist-photo-delete', entityId, fileName),
    listArtistPhotos: (entityId) => ipcRenderer.invoke('artist-photo-list', entityId),
    searchArtistPhotos: (payload) => ipcRenderer.invoke('artist-photo-search', payload),
    downloadArtistPhoto: (payload) => ipcRenderer.invoke('artist-photo-download', payload),
    amllLyricsSearch: (payload) => ipcRenderer.invoke('amll-lyrics-search', payload),
    amllLyricsGet: (payload) => ipcRenderer.invoke('amll-lyrics-get', payload),
    amllLyricsCancel: () => ipcRenderer.invoke('amll-lyrics-cancel'),
    generateArtistBio: (payload) => ipcRenderer.invoke('ai-artist-bio', payload),
    generateTodayReview: (payload) => ipcRenderer.invoke('ai-today-review', payload),
    generateYearReview: (payload) => ipcRenderer.invoke('ai-year-review', payload),
    cleanArtistPhotos: (known) => ipcRenderer.invoke('artist-photo-clean', known),
    saveStemArtifact: (data, fileName, songId) => ipcRenderer.invoke('save-stem-artifact', data, fileName, songId),
    listStemArtifacts: (songIds) => ipcRenderer.invoke('list-stem-artifacts', songIds),
    appendLyricsRebuildLog: (entries) => ipcRenderer.invoke('append-lyrics-rebuild-log', entries),
    revealArtifact: (filePath) => ipcRenderer.invoke('reveal-artifact', filePath),
    clearBrowserCache: () => ipcRenderer.invoke('clear-browser-cache'),
    clearAppLogs: () => ipcRenderer.invoke('clear-app-logs'),
    generateTheme: (lyricsText, options) => ipcRenderer.invoke('generate-theme', lyricsText, options),
    segmentLyrics: (lines) => ipcRenderer.invoke('segment-lyrics', lines),
    polishLyrics: (payload) => ipcRenderer.invoke('polish-lyrics', payload),
    lookupLyrics: (payload) => ipcRenderer.invoke('lookup-lyrics', payload),
    translateLyrics: (payload) => ipcRenderer.invoke('translate-lyrics', payload),
    romanizeLyrics: (payload) => ipcRenderer.invoke('romanize-lyrics', payload),
    splitBilingualLyrics: (payload) => ipcRenderer.invoke('split-bilingual-lyrics', payload),
  // The built-in instructions of every AI task, for the settings page's prompt editor.
  getAiPromptDefaults: () => ipcRenderer.invoke('ai-prompt-defaults'),
  getAiUsageSummary: () => ipcRenderer.invoke('ai-usage-summary'),
  setAiDailyTokenLimit: (limit) => ipcRenderer.invoke('ai-usage-set-limit', limit),
    testAiConnection: (settings) => ipcRenderer.invoke('ai-test-connection', settings),
    listAiModels: (settings) => ipcRenderer.invoke('ai-list-models', settings),
    minimizeWindow: () => ipcRenderer.invoke('window-minimize'),
    toggleMaximizeWindow: () => ipcRenderer.invoke('window-toggle-maximize'),
    toggleFullscreenWindow: () => ipcRenderer.invoke('window-toggle-fullscreen'),
    closeWindow: () => ipcRenderer.invoke('window-close'),
    quitApp: () => ipcRenderer.invoke('app-quit'),
    isWindowMaximized: () => ipcRenderer.invoke('window-is-maximized'),
    isWindowFullscreen: () => ipcRenderer.invoke('window-is-fullscreen'),
    onWindowFullscreenChanged: (callback) => {
        const listener = (_event, fullscreen) => callback(fullscreen);
        ipcRenderer.on('window-fullscreen-changed', listener);
        return () => ipcRenderer.removeListener('window-fullscreen-changed', listener);
    },
    getWindowTransparentMode: () => ipcRenderer.invoke('window-get-transparent-mode'),
    setWindowTransparentMode: (enabled, handoff) => ipcRenderer.invoke('window-set-transparent-mode', enabled, handoff),
    consumeWindowPlaybackHandoff: () => ipcRenderer.invoke('window-playback-handoff-consume'),
    submitWindowPlaybackHandoff: (requestId, handoff) => ipcRenderer.invoke('window-playback-handoff-submit', requestId, handoff),
    onWindowPlaybackHandoffRequested: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('window-playback-handoff-requested', listener);
        return () => ipcRenderer.removeListener('window-playback-handoff-requested', listener);
    },
    setNativeTheme: (themeSource) => ipcRenderer.invoke('window-set-native-theme', themeSource),
    setKeyCaptureActive: (active) => ipcRenderer.send('key-capture-active', active === true),
    getMainWindowClickThroughEnabled: () => ipcRenderer.invoke('window-get-click-through'),
    setMainWindowClickThroughEnabled: (enabled) => ipcRenderer.invoke('window-set-click-through', enabled),
    setMainWindowClickThroughUnlockHover: (active, viewportWidth, coordinates, side) => ipcRenderer.invoke('window-set-click-through-unlock-hover', active, viewportWidth, coordinates, side),
    getMainWindowAlwaysOnTop: () => ipcRenderer.invoke('window-get-always-on-top'),
    setMainWindowAlwaysOnTop: (enabled) => ipcRenderer.invoke('window-set-always-on-top', enabled),
    onMainWindowClickThroughChanged: (callback) => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on('main-window-click-through-changed', listener);
        return () => ipcRenderer.removeListener('main-window-click-through-changed', listener);
    },
    getLyricApiStatus: () => ipcRenderer.invoke('lyric-api-get-status'),
    setLyricApiEnabled: (enabled) => ipcRenderer.invoke('lyric-api-set-enabled', enabled),
    publishLyricApiData: (lyrics, offset, clipStartMs) => ipcRenderer.invoke('lyric-api-publish', lyrics, offset, clipStartMs),
    onLyricApiStatusChanged: (callback) => {
        const listener = (_event, status) => callback(status);
        ipcRenderer.on('lyric-api-status-changed', listener);
        return () => ipcRenderer.removeListener('lyric-api-status-changed', listener);
    },
    getPlaybackSyncBridgeStatus: () => ipcRenderer.invoke('playback-sync-bridge-get-status'),
    getVoiceInputPauseStatus: () => ipcRenderer.invoke('voice-input-pause-get-status'),
    onVoiceInputStateChanged: (callback) => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on('voice-input-state-changed', listener);
        return () => ipcRenderer.removeListener('voice-input-state-changed', listener);
    },
    onPlaybackSyncBridgeStatusChanged: (callback) => {
        const listener = (_event, status) => callback(status);
        ipcRenderer.on('playback-sync-bridge-status-changed', listener);
        return () => ipcRenderer.removeListener('playback-sync-bridge-status-changed', listener);
    },
    getLanRemoteStatus: () => ipcRenderer.invoke('lan-remote-get-status'),
    setLanRemoteEnabled: (enabled) => ipcRenderer.invoke('lan-remote-set-enabled', enabled),
    regenerateLanRemoteToken: () => ipcRenderer.invoke('lan-remote-regenerate-token'),
    setLanRemotePin: (pin) => ipcRenderer.invoke('lan-remote-set-pin', pin),
    disconnectLanRemoteDevices: () => ipcRenderer.invoke('lan-remote-disconnect-all'),
    onLanRemoteCoverRequest: (callback) => {
        const listener = (_event, request) => callback(request);
        ipcRenderer.on('lan-remote-cover-request', listener);
        return () => ipcRenderer.removeListener('lan-remote-cover-request', listener);
    },
    replyLanRemoteCover: (payload) => ipcRenderer.send('lan-remote-cover-reply', payload),
    onLanRemoteQueryRequest: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('lan-remote-query-request', listener);
      return () => ipcRenderer.removeListener('lan-remote-query-request', listener);
    },
    replyLanRemoteQuery: (payload) => ipcRenderer.send('lan-remote-query-reply', payload),
    setGlobalShortcuts: (accelerators) => ipcRenderer.invoke('global-shortcuts-set', accelerators),
    onGlobalShortcut: (callback) => {
        const listener = (_event, accelerator) => callback(accelerator);
        ipcRenderer.on('global-shortcut-triggered', listener);
        return () => ipcRenderer.removeListener('global-shortcut-triggered', listener);
    },
    updateTaskbarControls: (state) => ipcRenderer.invoke('thumbar-update-buttons', state),
    onTaskbarControl: (callback) => {
        const listener = (_event, action) => callback(action);
        ipcRenderer.on('thumbar-action', listener);
        return () => ipcRenderer.removeListener('thumbar-action', listener);
    },
    openRemoteControl: () => ipcRenderer.invoke('remote-control-open'),
    toggleRemoteControl: () => ipcRenderer.invoke('remote-control-toggle'),
    closeRemoteControl: () => ipcRenderer.invoke('remote-control-close'),
    getRemoteControlAlwaysOnTop: () => ipcRenderer.invoke('remote-control-get-always-on-top'),
    setRemoteControlAlwaysOnTop: (alwaysOnTop) => ipcRenderer.invoke('remote-control-set-always-on-top', alwaysOnTop),
  getRemoteControlScreenFrame: () => ipcRenderer.invoke('remote-control-get-screen-frame'),
  setRemoteControlExcludedFromCapture: (excluded) => ipcRenderer.invoke('remote-control-set-excluded-from-capture', excluded),
    getRemoteControlWindowSettings: () => ipcRenderer.invoke('remote-control-get-window-settings'),
    onRemoteControlWindowSettingsChanged: (callback) => {
        const listener = (_event, settings) => callback(settings);
        ipcRenderer.on('remote-control-window-settings-changed', listener);
        return () => ipcRenderer.removeListener('remote-control-window-settings-changed', listener);
    },
    getRemoteControlPointerInside: () => ipcRenderer.invoke('remote-control-get-pointer-inside'),
    setRemoteControlQueueExpansion: (wantedHeight, options) => ipcRenderer.invoke('remote-control-set-queue-expansion', wantedHeight, options),
    onRemoteControlPointerInside: (callback) => {
        const listener = (_event, inside) => callback(Boolean(inside));
        ipcRenderer.on('remote-control-pointer-inside', listener);
        return () => ipcRenderer.removeListener('remote-control-pointer-inside', listener);
    },
    publishRemoteControlSnapshot: (snapshot) => ipcRenderer.invoke('remote-control-publish-snapshot', snapshot),
    getRemoteControlSnapshot: () => ipcRenderer.invoke('remote-control-get-snapshot'),
    sendRemoteControlCommand: (command) => ipcRenderer.invoke('remote-control-send-command', command),
    onRemoteControlCommand: (callback) => {
        const listener = (_event, command) => callback(command);
        ipcRenderer.on('remote-control-command', listener);
        return () => ipcRenderer.removeListener('remote-control-command', listener);
    },
    onRemoteControlSnapshot: (callback) => {
        const listener = (_event, snapshot) => callback(snapshot);
        ipcRenderer.on('remote-control-snapshot', listener);
        return () => ipcRenderer.removeListener('remote-control-snapshot', listener);
    },
    chooseVideoExportPath: (defaultName, extension, displayName) => ipcRenderer.invoke('video-export-choose-path', defaultName, extension, displayName),
    reportDevicePixelRatio: (ratio) => ipcRenderer.invoke('report-device-pixel-ratio', ratio),
    prepareVideoExportWindow: (size) => ipcRenderer.invoke('video-export-prepare-window', size),
    restoreVideoExportWindow: () => ipcRenderer.invoke('video-export-restore-window'),
    openVideoExportFile: (filePath) => ipcRenderer.invoke('video-export-open-file', filePath),
    appendVideoExportChunk: (sessionId, data) => ipcRenderer.invoke('video-export-append-chunk', sessionId, data),
    finishVideoExportFile: (sessionId) => ipcRenderer.invoke('video-export-finish-file', sessionId),
    abortVideoExportFile: (sessionId) => ipcRenderer.invoke('video-export-abort-file', sessionId),
    onStageExternalPlayRequest: (callback) => {
        const listener = (_event, request) => callback(request);
        ipcRenderer.on('stage-external-play-request', listener);
        return () => ipcRenderer.removeListener('stage-external-play-request', listener);
    },
    onStagePlayerControlRequest: (callback) => {
        const listener = (_event, request) => callback(request);
        ipcRenderer.on('stage-player-control-request', listener);
        return () => ipcRenderer.removeListener('stage-player-control-request', listener);
    },
    onStagePlayerQueueRequest: (callback) => {
        const listener = (_event, request) => callback(request);
        ipcRenderer.on('stage-player-queue-request', listener);
        return () => ipcRenderer.removeListener('stage-player-queue-request', listener);
    },
    onStagePlayerSearchRequest: (callback) => {
        const listener = (_event, request) => callback(request);
        ipcRenderer.on('stage-player-search-request', listener);
        return () => ipcRenderer.removeListener('stage-player-search-request', listener);
    },
    debugGetRenderedFonts: (selector) => ipcRenderer.invoke('debug-get-rendered-fonts', selector),
    mods: {
        listMods: () => ipcRenderer.invoke('folia-mods:list'),
        setModEnabled: (modId, enabled) => ipcRenderer.invoke('folia-mods:set-enabled', modId, enabled),
        reloadMods: () => ipcRenderer.invoke('folia-mods:reload'),
        invokeModRpc: (modId, name, args) => ipcRenderer.invoke('folia-mods:rpc', modId, name, args),
        invokeModStorage: (modId, operation, key, value) => ipcRenderer.invoke('folia-mods:storage', modId, operation, key, value),
        invokeModSecrets: (modId, operation, key, value) => ipcRenderer.invoke('folia-mods:secrets', modId, operation, key, value),
        invokeModNetFetch: (modId, url, init) => ipcRenderer.invoke('folia-mods:net-fetch', modId, url, init),
        invokeModPickFile: (modId, accept, persist) => ipcRenderer.invoke('folia-mods:pick-file', modId, accept, persist),
        invokeModRestoreFile: (modId, grantId) => ipcRenderer.invoke('folia-mods:restore-file', modId, grantId),
        invokeModReleaseFile: (modId, grantId) => ipcRenderer.invoke('folia-mods:release-file', modId, grantId),
        cancelExport: () => ipcRenderer.invoke('folia-mods:export-cancel'),
        pushRuntimeSnapshot: (snapshot) => ipcRenderer.invoke('folia-mods:push-runtime-snapshot', snapshot),
        getFfmpegStatus: () => ipcRenderer.invoke('folia-mods:ffmpeg-status'),
        openModsDirectory: () => ipcRenderer.invoke('folia-mods:open-directory'),
        installModFromZip: (zipPath) => ipcRenderer.invoke('folia-mods:install-zip', zipPath),
        getModStorageUsage: (modId) => ipcRenderer.invoke('folia-mods:storage-usage', modId),
        clearModCache: (modId) => ipcRenderer.invoke('folia-mods:clear-cache', modId),
        getModCallStats: () => ipcRenderer.invoke('folia-mods:call-stats'),
        reportModsStartSettled: () => ipcRenderer.invoke('folia-mods:start-settled'),
        reportModsStartAlive: () => ipcRenderer.invoke('folia-mods:start-alive'),
        onModsStateChanged: (callback) => {
            const listener = (_event, mods) => callback(mods);
            ipcRenderer.on('folia-mods:state-changed', listener);
            return () => ipcRenderer.removeListener('folia-mods:state-changed', listener);
        },
        onExportProgress: (callback) => {
            const listener = (_event, progress) => callback(progress);
            ipcRenderer.on('folia-mods:export-progress', listener);
            return () => ipcRenderer.removeListener('folia-mods:export-progress', listener);
        },
        onModLog: (callback) => {
            const listener = (_event, entry) => callback(entry);
            ipcRenderer.on('folia-mods:log', listener);
            return () => ipcRenderer.removeListener('folia-mods:log', listener);
        },
        onModRpcMessage: (callback) => {
            const listener = (_event, message) => callback(message);
            ipcRenderer.on('folia-mods:rpc-message', listener);
            return () => ipcRenderer.removeListener('folia-mods:rpc-message', listener);
        },
        onModSecretChanged: (callback) => {
            const listener = (_event, change) => callback(change);
            ipcRenderer.on('folia-mods:secret-changed', listener);
            return () => ipcRenderer.removeListener('folia-mods:secret-changed', listener);
        },
    },
    hifi: {
        getRuntimeStatus: () => ipcRenderer.invoke('hifi:get-runtime-status'),
        detectRuntime: () => ipcRenderer.invoke('hifi:detect-runtime'),
        pickRuntimePath: () => ipcRenderer.invoke('hifi:pick-runtime-path'),
        configure: (config) => ipcRenderer.invoke('hifi:configure', config),
        listDevices: () => ipcRenderer.invoke('hifi:list-devices'),
        load: (request) => ipcRenderer.invoke('hifi:load', request),
        play: () => ipcRenderer.invoke('hifi:play'),
        pause: () => ipcRenderer.invoke('hifi:pause'),
        seek: (positionSec) => ipcRenderer.invoke('hifi:seek', positionSec),
        // 跳转前的准备：独占输出一跳就崩，主进程收到后先把这次会话的输出换成共享。
        prepareSeek: () => ipcRenderer.invoke('hifi:prepare-seek'),
        restartAudioService: () => ipcRenderer.invoke('hifi:restart-audio-service'),
        reopenOutput: () => ipcRenderer.invoke('hifi:reopen-output'),
        stop: () => ipcRenderer.invoke('hifi:stop'),
        setLoopFile: (loop) => ipcRenderer.invoke('hifi:set-loop-file', loop),
        preloadNext: (request) => ipcRenderer.invoke('hifi:preload-next', request),
        clearNext: () => ipcRenderer.invoke('hifi:clear-next'),
        getSnapshot: () => ipcRenderer.invoke('hifi:get-snapshot'),
        probeOutput: () => ipcRenderer.invoke('hifi:probe-output'),
        respondRead: (readId, response) => ipcRenderer.invoke('hifi:read-result', readId, response),
        // 整首字节搬进主进程内存：先登记，再分块送。之后 mpv 的 Range 请求由主进程内存回答。
        stageSource: (sourceKey, size) => ipcRenderer.invoke('hifi:stage-source', sourceKey, size),
        stageChunk: (sourceKey, offset, data) => ipcRenderer.invoke('hifi:stage-chunk', sourceKey, offset, data),
        // 主进程登记的系统媒体控制（MPRIS）（electron/hifi/mpris/；Linux 冻结分支）。
        setMprisState: (state) => ipcRenderer.invoke('hifi:mpris-state', state),
        setMprisArtwork: (trackKey, artwork) => ipcRenderer.invoke('hifi:mpris-artwork', trackKey, artwork),
        onMprisCommand: (callback) => {
            const listener = (_event, command) => callback(command);
            ipcRenderer.on('hifi:mpris-command', listener);
            return () => ipcRenderer.removeListener('hifi:mpris-command', listener);
        },
        onMprisStatus: (callback) => {
            const listener = (_event, status) => callback(status);
            ipcRenderer.on('hifi:mpris-status', listener);
            return () => ipcRenderer.removeListener('hifi:mpris-status', listener);
        },
        onState: (callback) => {
            const listener = (_event, state) => callback(state);
            ipcRenderer.on('hifi:state', listener);
            return () => ipcRenderer.removeListener('hifi:state', listener);
        },
        onClock: (callback) => {
            const listener = (_event, update) => callback(update);
            ipcRenderer.on('hifi:clock', listener);
            return () => ipcRenderer.removeListener('hifi:clock', listener);
        },
        onError: (callback) => {
            const listener = (_event, hifiError) => callback(hifiError);
            ipcRenderer.on('hifi:error', listener);
            return () => ipcRenderer.removeListener('hifi:error', listener);
        },
        onReadRequest: (callback) => {
            const listener = (_event, request) => callback(request);
            ipcRenderer.on('hifi:read', listener);
            return () => ipcRenderer.removeListener('hifi:read', listener);
        },
    },
});
