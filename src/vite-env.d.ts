/// <reference types="vite/client" />

import type { ModClearCacheResult, ModExportProgress, ModFfmpegStatus, ModLogEntry, ModMainCallStats, ModRpcMessage, ModRuntimeInfo, ModRuntimeSnapshot, ModSecretChange, ModStorageUsageResult } from './mods/types';
import type { NativeSmtcArtwork, NativeSmtcCommand, NativeSmtcState, NativeSmtcStatus } from './components/systemMediaControls/nativeSmtcTypes';
import type {
  LanRemoteCoverReply,
  LanRemoteCoverRequest,
  LanRemoteQueryReply,
  LanRemoteQueryRequest,
  LanRemoteStatus,
} from './types/lanRemote';
import type {
  RemoteControlEqualizerState,
  RemoteControlStemMixerState,
  RemoteControlThemeState,
  RemoteControlVocalMode,
} from './types/remoteControl';
import type { TranslateLyricsContext } from './services/aiText';

declare global {
  const __COMMIT_HASH__: string;
  const __GIT_BRANCH__: string;
  /** 构建来源仓库（owner/repo），拿不到时为 'unknown'。 */
  const __BUILD_REPO__: string;
  /** 十六进制短 commit，拿不到时为 'dev'。 */
  const __BUILD_COMMIT__: string;
  /** 构建类别 official / self-hosted / unofficial（见 dev/build/buildIdentity.mjs）。 */
  const __BUILD_KIND__: string;
  /** 自部署平台 docker / vercel / cloudflare；其他类别为空串。 */
  const __BUILD_HOST__: string;
  const __APP_VERSION__: string;
  const __APP_VERSION_LABEL__: string;
  const __APP_RELEASE_CHANNEL__: string;
  const __DOCKER_STACK_VERSION__: string;

  type AmllPlatform = 'ncm' | 'qq';
  type AmllResult<T> =
    | { ok: true; data: T }
    | {
        ok: false;
        error: {
          kind: 'timeout' | 'rate-limited' | 'network' | 'invalid-response' | 'cancelled' | 'http';
          status?: number;
          message?: string;
        };
      };
  interface AmllSearchCandidate {
    key: string;
    itemId?: number;
    sourceLabel: string;
    platform: AmllPlatform;
    platformId: string;
    title: string;
    artists: string[];
    albums: string[];
    musicNames: string[];
    artistNames: string[];
    albumNames: string[];
    ncmMusicIds: string[];
    qqMusicIds: string[];
  }
  interface AmllRawLyric {
    platform: AmllPlatform;
    id: string;
    raw: string;
  }

  interface Window {
    __FOLIA_RUNTIME_CONFIG__?: {
      aiProvider?: 'gemini' | 'openai';
      /** Docker gateway 注入 'docker'；其他部署不带这个字段。 */
      deployment?: 'docker';
    };
  }

  /** Unsaved AI settings sent by the "test connection" button. */
  interface AiConnectionTestPayload {
    provider: 'gemini' | 'openai';
    /**
     * The form's preset (shared/ai/providerRegistry.mjs). 'custom' requires apiUrl: a custom
     * connection must never fall back to a built-in endpoint. Requests follow apiUrl's host.
     */
    presetId?: string;
    /** Typed key; empty means "use the saved key", which only the main process can read. */
    apiKey: string;
    apiUrl?: string;
    model?: string;
    stream?: boolean;
    useSystemProxy?: boolean;
  }

  interface AiModelListResult {
    ok: boolean;
    models?: { id: string; name: string }[];
    status?: number;
    errorKind?: 'invalid' | 'config' | 'auth' | 'http' | 'network' | 'timeout' | 'empty';
    /** On a failure: model ids the provider suggests instead (shared/ai adapters' suggestedModels). */
    suggestedModels?: string[];
  }

  interface AiConnectionTestResult {
    ok: boolean;
    status?: number;
    durationMs: number;
    model?: string;
    text?: string;
    /** Set when the connection worked but no text came back. */
    emptyReason?: 'reasoning' | 'empty';
    error?: string;
    errorKind?: 'invalid' | 'config' | 'timeout' | 'network' | 'http';
  }

  /** One AI task's line in the token report: what it cost, and how many asks that amount covers. */
  interface AiUsageTaskSummary {
    task: string;
    calls: number;
    prompt: number;
    completion: number;
    cached: number;
    total: number;
    /** Average tokens per recorded answer; 0 when nothing was recorded. */
    average: number;
  }

  /** The local ledger's answer, with the day/week/month/year windows main calculated for it. */
  interface AiUsageSummary {
    day: number;
    week: number;
    month: number;
    year: number;
    tasks: AiUsageTaskSummary[];
    updatedAt: string | null;
    limit: number;
  }

  interface ElectronCacheDirectoryResult {
    path: string;
    isDefault: boolean;
    canceled?: boolean;
  }

  interface ElectronAudioCacheEntry {
    found: boolean;
    data?: Uint8Array | ArrayBuffer | null;
    mimeType?: string | null;
  }

  type ElectronKugouOperation = import('./services/onlineMusic/kugou/kugouTransport').KugouOperation;

  interface ElectronAudioCacheStats {
    size: number;
    count: number;
  }

  interface ElectronLyricProxyResponse {
    ok: boolean;
    status: number;
    statusText: string;
    headers: Record<string, string>;
    bodyText: string;
  }

  interface ElectronNeteaseApiStatus {
    status: 'starting' | 'running' | 'error';
    port: number | null;
    error: string | null;
    // 没起来是因为断网：页面说连不上，下一次要用它时它再启动一次。
    offline?: boolean;
    updatedAt: number;
  }

  // 内嵌后端的诊断快照（electron/loginBackendIpc.cjs 的 get-login-diagnostics）。报告会原样贴进 issue；
  // 界面已告知用户其中包含哪些数据，登录凭据（cookie、token）的值不在其中。

  interface ElectronAppEnvironment {
    version: string;
    electron: string;
    node: string;
    chrome: string;
    platform: string;
    arch: string;
    osRelease: string;
    osVersion: string | null;
    locale: string | null;
    timeZone: string | null;
    uptimeSec: number;
    /** safeStorage 的状态；backend 为 basic_text 时 QQ 的凭据仓库会拒绝保存登录态。 */
    credentialStore: { encryptionAvailable?: boolean; backend?: string | null; error?: string } | null;
  }

  /** 一次后端拉起的其中一步（诊断报告里的启动记录）。 */
  interface ElectronBackendStartupStep {
    id: string;
    startedAt: number;
    durationMs: number | null;
    outcome: 'running' | 'ok' | 'failed';
    detail: Record<string, unknown>;
    error: string | null;
  }

  interface ElectronBackendStartupRun {
    startedAt: number;
    finishedAt: number | null;
    outcome: string;
    steps: ElectronBackendStartupStep[];
  }

  interface ElectronNetworkError {
    code: string | null;
    message: string;
  }

  /** 一次出站请求的连接过程（electron/networkRecorder.cjs）。 */
  interface ElectronNetworkConnection {
    at?: number;
    tag?: string | null;
    method?: string;
    host: string;
    path: string;
    dns: Array<{ address: string; family: 4 | 6 | null }>;
    dnsError?: ElectronNetworkError | null;
    attempts: Array<{ address: string; family: 4 | 6 | null; outcome: string; error: ElectronNetworkError | null }>;
    remote: { address: string | null; family: 4 | 6 | null } | null;
    reusedSocket: boolean;
    connectMs: number | null;
    tlsMs: number | null;
    responseMs: number | null;
    totalMs: number | null;
    status: number | null;
    error: (ElectronNetworkError & { phase: string }) | null;
    settled?: string;
  }

  interface ElectronNeteaseLoginRequestRecord {
    at: number;
    uri: string;
    crypto: string;
    ipHeader: 'none' | 'random-cn' | 'client' | 'real-ip';
    deviceIdTail: string;
    hasMusicU: boolean;
    hasMusicA: boolean;
    durationMs: number | null;
    outcome: {
      settled: 'pending' | 'resolved' | 'rejected';
      status: number | null;
      code: number | string | null;
      message: string;
    };
    connections: ElectronNetworkConnection[];
  }

  interface ElectronNeteaseLoginDiagnostics {
    providerId: 'netease';
    capturedAt: number;
    app: ElectronAppEnvironment;
    backend: ElectronNeteaseApiStatus;
    startup: ElectronBackendStartupRun[];
    /** 上游包没加载起来（startup 里 load 步骤失败）时为 null，identity 同理。 */
    login: {
      capturedAt: number;
      startup: { anonymousTokenAtLoad?: 'present' | 'empty' };
      network: {
        interfaces: Array<{ name: string; addresses: Array<{ address: string; family: 4 | 6; scopeId?: number }> }>;
        error?: string;
      };
      requests: ElectronNeteaseLoginRequestRecord[];
    } | null;
    /**
     * 扫码身份轮换（electron/netease/neteaseLoginIdentity.cjs）：进程启动时刻、当前 deviceId、扫码请求被重置的次数、
     * 实际轮换的次数（被重置后到下一次要码才换）、最近一次是否换到了新的匿名 token、是否还有待轮换。
     */
    identity: {
      processStartedAt: number;
      deviceId: string | null;
      connectionResets: number;
      rotations: number;
      lastRotatedAt: number | null;
      lastTokenRenewed: boolean | null;
      pendingRotation: boolean;
    } | null;
    /** 最近的上游连接（不属于任何一次登录请求的那些，例如启动时取 xeapi 公钥）。 */
    connections: ElectronNetworkConnection[];
  }

  interface ElectronQqLoginDiagnostics {
    providerId: 'qq';
    capturedAt: number;
    app: ElectronAppEnvironment;
    backend: ElectronQqApiStatus;
    version: string | null;
    startup: ElectronBackendStartupRun[];
    hooks: { installed: string[]; error: string | null };
    /** 包内扫码服务的失败（electron/qq/qqBackend.cjs 的钩子），带原始错误。 */
    failures: Array<{
      at: number;
      kind: 'session' | 'bootstrap';
      stage: string | null;
      channel: string | null;
      sessionState: string | null;
      error: Record<string, unknown>;
    }>;
    /** 包的 qq-auth.* 日志事件。 */
    authEvents: Array<{ at: number; level: string; event: string; details: unknown }>;
    connections: ElectronNetworkConnection[];
  }

  type ElectronLoginDiagnostics = ElectronNeteaseLoginDiagnostics | ElectronQqLoginDiagnostics;

  // `unavailable` means the packaged build shipped without the bundled qq-music-api.
  interface ElectronQqApiStatus {
    status: 'starting' | 'running' | 'error' | 'unavailable';
    port: number | null;
    error: string | null;
    /** 这次启动没能读出加密的登录仓库：后端里没有任何会话，后端不认一个 session 不说明登录没了。 */
    sessionStoreUnreadable?: boolean;
    updatedAt: number;
  }

  interface ElectronKugouApiStatus {
    available: boolean;
    authenticated: boolean;
    error: string | null;
  }

  interface ElectronTaskbarControlState {
    hasActiveTrack: boolean;
    canGoPrevious: boolean;
    canGoNext: boolean;
    isPlaying: boolean;
    title?: string | null;
    artist?: string | null;
    loopMode?: 'off' | 'all' | 'one';
    canCycleLoop?: boolean;
  }

  type ElectronTaskbarControlAction = 'previous' | 'play-pause' | 'next';

  type ElectronRemoteControlCommand =
    | { type: 'play-pause' }
    | { type: 'play' }
    | { type: 'pause' }
    | { type: 'previous' }
    | { type: 'next' }
    | { type: 'seek'; time: number }
    | { type: 'cycle-loop-mode' }
    | { type: 'song-play'; songId: string; mode?: 'queue' | 'next' | 'now' }
    | { type: 'playlist-play'; playlistId: string; mode: 'now' | 'queue' }
    | { type: 'playlist-add-songs'; playlistId: string; songIds: string[] }
    | { type: 'visualizer-set'; mode: string }
    | { type: 'visualizer-background-set'; mode: string }
    | { type: 'vocal-set'; on: boolean }
    | { type: 'vocal-mode-set'; mode: RemoteControlVocalMode }
    | { type: 'equalizer-set'; enabled?: boolean; preset?: string; gains?: number[] }
    | { type: 'stem-mixer-set'; enabled?: boolean; preset?: string; gains?: number[] }
    | { type: 'resize-main-window'; width: number; height: number }
    | { type: 'set-main-window-border-visible'; visible: boolean }
    | { type: 'set-main-window-click-through'; enabled: boolean }
    | { type: 'set-main-window-always-on-top'; enabled: boolean }
    | { type: 'set-transparent-mode-enabled'; enabled: boolean }
    | { type: 'disable-transparent-mode' }
    | { type: 'cycle-player-chrome-visibility-mode' }
    | { type: 'set-player-chrome-visibility-mode'; mode: import('./types/remoteControl').PlayerChromeVisibilityMode }
    | { type: 'start-export'; preset: ElectronVideoExportPreset; startMode: ElectronVideoExportStartMode }
    | { type: 'stop-export' }
    | { type: 'cancel-export' }
    | { type: 'toggle-like' }
    | { type: 'add-to-playlist' }
    | import('./types/remoteControl').RemoteQueueCommand;

  type ElectronVideoExportStatus =
    | 'idle'
    | 'preparing'
    | 'countdown'
    | 'recording'
    | 'finalizing'
    | 'done'
    | 'error';

  type ElectronVideoExportStartMode = 'from-start' | 'current';

  interface ElectronVideoExportPreset {
    id: string;
    label: string;
    width: number;
    height: number;
    orientation: 'landscape' | 'portrait';
  }

  interface ElectronVideoExportState {
    status: ElectronVideoExportStatus;
    presetId: string | null;
    progress: number;
    elapsed: number;
    duration: number;
    countdown: number | null;
    filePath: string | null;
    error: string | null;
  }

  interface ElectronSaveDialogResult {
    canceled: boolean;
    filePath: string | null;
  }

  interface ElectronRemoteControlSnapshot {
    hasTrack: boolean;
    trackKey: string | null;
    title: string | null;
    artist: string | null;
    coverUrl: string | null;
    currentTime: number;
    duration: number;
    playerState: string;
    canGoPrevious: boolean;
    canGoNext: boolean;
    prevTrackTitle: string | null;
    prevTrackCoverUrl: string | null;
    nextTrackKey: string | null;
    nextTrackTitle: string | null;
    nextTrackArtist: string | null;
    nextTrackCoverUrl: string | null;
    trackTransition: import('./types/remoteControl').RemoteTrackTransition | null;
    controlsDisabled: boolean;
    transparentModeEnabled: boolean;
    mainWindowClickThroughEnabled: boolean;
    mainWindowAlwaysOnTop: boolean;
    mainWindowBorderVisible: boolean;
    playerChromeVisibilityMode: import('./types/remoteControl').PlayerChromeVisibilityMode;
    exportState: ElectronVideoExportState;
    isDaylight?: boolean;
    lyrics?: import('./types').LyricData | null;
    subtitleContentMode: import('./types').SubtitleContentMode;
    isLiked?: boolean;
    /** Hearts this song stands on (1–5), or null when it has no rating yet. */
    songRating?: number | null;
    canLike?: boolean;
    canAddToPlaylist?: boolean;
    updatedAt: number;
    queue?: readonly import('./types/remoteControl').RemoteQueueItem[];
    queuePlayingKey?: string | null;
    theme?: RemoteControlThemeState;
    equalizer?: RemoteControlEqualizerState;
    stemMixer?: RemoteControlStemMixerState;
  }

  interface ElectronPlaybackSyncBridgeStatus {
    remoteControlOpen: boolean;
    lanRemoteEnabled: boolean;
  }

  interface ElectronVoiceInputPauseStatus {
    active: boolean;
    enabled: boolean;
    supported: boolean;
  }

  interface ElectronMainWindowClickThroughState {
    enabled: boolean;
    unlockHoverActive?: boolean;
  }

  /** One connected display, for the choice of the display wallpaper mode uses. Geometry is in DIP, as Electron reports it. */
  interface ElectronWallpaperDisplay {
    id: number;
    /** The monitor's own name, where the system gives one. */
    label: string;
    bounds: { x: number; y: number; width: number; height: number };
    scaleFactor: number;
    primary: boolean;
  }

  /** What the main process says about that choice; see electron/wallpaper/wallpaperDisplay.cjs. */
  interface ElectronWallpaperDisplaysState {
    displays: ElectronWallpaperDisplay[];
    /** The stored choice; null is automatic. Its display need not be connected. */
    choice: { id: number; label: string; bounds: { x: number; y: number; width: number; height: number } } | null;
    /** The connected display the choice is, or null: automatic, or its display is not connected. */
    chosenId: number | null;
    /** The display the wallpaper is on, or would be on if it were entered now. */
    activeId: number | null;
  }

  /**
   * 影子频谱帧文件的头（electron/spectrum/analysis.cjs）。帧率固定 60，一段 141 字节：
   * 64 段对数频带 + 5 个聚合量 + 72 条 Monet 轮廓。
   */
  interface SpectrumFramesHeader {
    version: number;
    sampleRate: number;
    fftSize: number;
    hop: number;
    bandCount: number;
    frameRate: number;
    aggregateCount: number;
    barCount: number;
    frameCount: number;
    durationMs: number;
  }

  /** One process's share of a memory sample. Sizes are whole megabytes; see electron/debug/memoryMonitor.cjs. */
  interface DebugMemoryProcess {    pid: number;
    /** `Browser`, `Tab`, `GPU`, `Utility/folia-analysis` and so on - the type plus its service name. */
    type: string;
    workingSetMB: number;
    /** This process's OWN high-water mark, reached whenever. Never summed across processes. */
    peakWorkingSetMB: number;
    /**
     * Windows via the metrics table, any platform for a process that answered for itself; null
     * where neither applies (GPU, utility), never 0 as a stand-in.
     */
    privateMB: number | null;
    /** Memory shared with other processes. Self-reported, so renderer and main only. */
    sharedMB: number | null;
    /** This process's V8 heap. Self-reported; null for the ones that cannot be asked. */
    heapMB: number | null;
    /** Blink's own allocations - DOM, CSS, decoded images. Renderer processes only. */
    blinkMB: number | null;
    cpuPercent: number;
  }

  /** One tick of the memory monitor: the whole app at one instant, plus the session's figures so far. */
  interface DebugMemorySample {
    at: string;
    uptimeSec: number;
    totalWorkingSetMB: number;
    totalPrivateMB: number | null;
    cpuPercent: number;
    processCount: number;
    /** Peak / floor / mean of the SIMULTANEOUS total, over this monitoring run. */
    peakMB: number;
    floorMB: number;
    avgMB: number;
    samples: number;
    mainHeapUsedMB: number | null;
    mainHeapTotalMB: number | null;
    /** The renderer's heap - the one that separates leaked JS objects from native growth. */
    rendererHeapUsedMB: number | null;
    /**
     * The renderer's own private memory. Needs no summing, so unlike `totalPrivateMB` it exists on
     * every platform - and the renderer is the largest process in this app anyway.
     */
    rendererPrivateMB: number | null;
    systemFreeMB: number | null;
    systemTotalMB: number | null;
    processes: DebugMemoryProcess[];
  }

  /** Whether each log is recording, how it opens its file, and where the files are. */
  interface DebugModuleState {
    runtimeLogEnabled: boolean;
    runtimeLogMode: 'append' | 'overwrite';
    /** The session-log switch as the main process last heard it. The renderer owns it. */
    consoleCaptureEnabled: boolean;
    memoryMonitorEnabled: boolean;
    memoryLogEnabled: boolean;
    memoryLogMode: 'append' | 'overwrite';
    memoryIntervalMs: number;
    logsRoot: string;
    runtimeFile: string | null;
    memoryFile: string | null;
  }

  interface Window {
    electron?: {
      webUtils?: {
        /** Resolves the OS path of a dropped File (File.path was removed in modern Electron). */
        getPathForFile: (file: File) => string;
      };
      /** Beat This! on the CPU in the analysis worker - automix's fallback only. Null when the weights are absent. */
      runBeatThis?: (
        chunks: Array<{ data: Float32Array; frames: number }>,
      ) => Promise<{ beat: Float32Array[]; downbeat: Float32Array[] } | null>;
      /**
       * The WebGPU export of Beat This! (fp16 tensors + manifest, one file), read by the main process.
       * final0, shipped with the app, which automix and 智能动感模式 both run. Null when absent.
       */
      getBeatThisGpuWeights?: (model?: 'beat_this') => Promise<{
        weights: Uint8Array<ArrayBuffer>;
        manifest: import('./services/analysis/beatThisWgsl/runtime').BeatThisWgslManifest;
      } | null>;
      /** htdemucs' WebGPU export, shipped with the app, for the drum stem of 智能动感模式; null when absent. */
      getHtdemucsGpuWeights?: () => Promise<{
        weights: Uint8Array<ArrayBuffer>;
        manifest: import('./services/analysis/htdemucsWgsl/runtime').HtdemucsWgslManifest;
      } | null>;
      /**
       * Automix switched on or off. While on, the analysis worker keeps htdemucs loaded across tracks;
       * off releases it in that process. One-way.
       * (From the PR #750 re-review, 2026-10-19: nothing is kept while on any more - the worker releases
       * htdemucs a minute after each run - and off still releases it at once.)
       */
      setAutomixEnabled?: (enabled: boolean) => void;
      /**
       * htdemucs separation in the analysis worker, for one window of one track at 44.1kHz.
       * `other` is not returned - it is derived by subtraction so the stems sum to the mix exactly.
       * `{ declined }` carries the worker's reason when it ran nothing.
       */
      separateStems?: (
        /**
         * `threads`: the CPU threads to run with (analysis/scheduler.ts cpuThreads); four when absent.
         * `resident: false`: a fallback for a GPU machine, released after a minute idle (phase 4).
         * (From the PR #750 re-review, 2026-10-19: `resident` is gone - every run's model is released
         * after a minute idle, on every machine, and the worker ignores the field.)
         */
        request: { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; threads?: number },
      ) => Promise<(Record<
        'drums' | 'bass' | 'vocals',
        // Never shared memory: this crosses the IPC boundary by structured clone, which always
        // reconstitutes a plain ArrayBuffer on this side.
        { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }
      > & {
        /** How long the worker spent building the model for this request (ms), 0 when it was built: automix's CPU estimate learns from the rest of the wait. */
        buildMs?: number;
      }) | { declined: string } | null>;
      /**
       * Which model files are on disk, answered without loading them.
       *
       * Absent in the browser build, which is why every reader treats a missing function as "no
       * weights" rather than as "unknown".
       */
      getAutomixModelsPresent?: () => Promise<{ beat_this: boolean; htdemucs: boolean; htdemucs_gpu?: boolean }>;
      /**
       * Forced alignment for word-by-word lyrics: the analysis worker runs the aligner over a vocal track
       * and the line-level times, answering word intervals for each line. `{ declined }` carries the
       * reason when it could not run - the aligner models are the user's, so a copy without them says so
       * here rather than failing silently. See electron/analysis/align.cjs.
       */
      alignLyrics?: (request: {
        language: 'en' | 'zh';
        /** Mono audio; the worker resamples it to 16kHz itself. */
        samples: Float32Array<ArrayBuffer>;
        sampleRate: number;
        lines: Array<{ text: string; start: number; end: number }>;
      }) => Promise<
        | {
            language: 'en' | 'zh';
            /** 16kHz - the rate the aligner wants, after the worker's resampling. */
            sampleRate: number;
            lines: Array<{
              words: Array<{ text: string; start: number; end: number }>;
              /** The share of the line's window the alignment reached, 0..1. */
              coverage: number;
              /** Why this line has no words, when it has none. */
              reason?: string;
            }>;
          }
        | { declined: string }
      >;
      /** Which aligner model directories exist on disk (en/zh), without loading them. */
      getLyricsAlignModels?: () => Promise<{ align_en: boolean; align_zh: boolean }>;
      /**
       * Speech-to-text for one song's vocal stem (M3-23): the analysis worker runs an ASR model over the
       * whole stem in 25s windows and answers the text of each. `{ declined }` carries the reason when
       * it could not run - these models are the user's, so a copy without them says so here instead of
       * failing silently. Times are rough on purpose: the caller cuts lines and aligns them.
       * See electron/analysis/transcribe.cjs.
       */
      transcribeLyrics?: (request: {
        /** 'auto' picks whichever model directory exists, preferring the small one. */
        kind?: 'auto' | 'sensevoice' | 'qwen3-asr';
        /** Mono audio at `sampleRate`; the worker resamples it to 16kHz itself. */
        samples: Float32Array<ArrayBuffer>;
        sampleRate: number;
      }) => Promise<
        | {
            kind: 'sensevoice' | 'qwen3-asr';
            /** 16kHz - the rate both models want, after the worker's resampling. */
            sampleRate: number;
            /** How long the recogniser took to load, once per worker. */
            loadMs: number;
            chunks: Array<{ startSec: number; endSec: number; text: string }>;
            /** Speech characters in the kept text; 0 means nothing worth a lyric draft. */
            chars: number;
          }
        | { declined: string }
      >;
      /** Which transcription model directories exist on disk, without loading them. */
      getLyricsTranscribeModels?: () => Promise<{ sensevoice: boolean; qwen3_asr: boolean }>;
      /** The external components page: model weights and runtimes that the user supplies. */
      listComponents?: (options?: { verify?: boolean }) => Promise<{
        root: string;
        modelsRoot: string;
        bundledModelsDir: string | null;
        manifestFile: string;
        bundledNames: string[];
        missingManifest?: string;
        entries: Array<{
          id: string;
          name: string;
          kind: 'file' | 'directory';
          place: 'models' | 'runtime';
          bytes: number;
          license: string;
          upstream: string;
          enables: string;
          archive: string | null;
          urls: string[];
          status: 'ready' | 'missing' | 'invalid';
          source: 'components' | 'bundled' | null;
          path: string | null;
          detail: string | null;
        }>;
      }>;
      verifyComponent?: (id: string) => Promise<{ ok: boolean; status: string; reason?: string; detail?: string | null }>;
      /** 导入一个组件：主进程弹对话框、复制、校验，渲染层只给 id。 */
      importComponent?: (id: string) => Promise<{ ok: boolean; status: 'ready' | 'invalid' | 'failed' | 'cancelled'; reason: string | null; detail: { message?: string; missing?: string[]; mismatched?: string[] } | null; path: string | null }>;
      /** 下载一个组件：地址只来自 manifest 的镜像清单，进度经 components-download-progress 推回。 */
      downloadComponent?: (id: string) => Promise<{ ok: boolean; status: 'ready' | 'invalid' | 'failed'; reason: string | null; detail: { message?: string; missing?: string[]; mismatched?: string[] } | null; path: string | null; url?: string }>;
      onComponentDownloadProgress?: (listener: (progress: { id: string; phase: 'connecting' | 'downloading' | 'installing'; received: number; total: number; url?: string }) => void) => () => void;
      openComponentFolder?: (target: { scope: 'root' | 'component'; id?: string }) => Promise<{ opened: string; path: string; missing?: boolean }>;
      /**
       * 影子频谱（M3-25）：把一首歌变成一份 bands 文件，命中缓存就直接回答。
       * 播放不等它；进度经 spectrum-progress 推回。见 electron/spectrum/host.cjs。
       */
      spectrumEnsure?: (request: {
        songId: string;
        filePath: string;
        fileSignature: string;
        durationMs: number;
      }) => Promise<
        | { status: 'ready'; cached: boolean; key: string; bytes: number; header: SpectrumFramesHeader; decodeMs?: number; analyzeMs?: number; totalMs?: number }
        | { status: 'failed'; reason: string }
      >;
      /**
       * 库里的歌只有文件句柄、没有绝对路径：渲染层把字节分块送进来，主进程写临时文件再交给 mpv。
       * 一次只有一首歌在 stage；`spectrumStageEnd` 会等它跑完并把结果回给调用方。
       */
      spectrumStageBegin?: (request: { songId: string; fileSignature: string; durationMs: number }) => Promise<
        | { status: 'staged'; stageId: string; chunkBytes: number }
        | { status: 'failed'; reason: string }
      >;
      spectrumStageChunk?: (stageId: string, chunk: Uint8Array<ArrayBuffer>) => Promise<
        | { status: 'staged'; received: number }
        | { status: 'failed'; reason: string }
      >;
      spectrumStageAbort?: (stageId: string) => Promise<{ abandoned: boolean }>;
      spectrumStageEnd?: (stageId: string) => Promise<
        | { status: 'ready'; cached: boolean; key: string; bytes: number; header: SpectrumFramesHeader; decodeMs?: number; analyzeMs?: number; totalMs?: number }
        | { status: 'failed'; reason: string }
      >;
      spectrumLoad?: (request: { key: string }) => Promise<
        | { status: 'ready'; key: string; header: SpectrumFramesHeader; frames: Uint8Array<ArrayBuffer> }
        | { status: 'failed'; reason: string }
      >;
      spectrumStatus?: () => Promise<{ running: boolean; songId?: string; phase?: string; cancelled?: boolean }>;
      spectrumCancel?: (songId?: string) => Promise<{ cancelled: boolean }>;
      spectrumCacheStats?: () => Promise<{ dir: string; files: number; bytes: number; maxBytes: number }>;
      spectrumCacheClear?: () => Promise<{ removed: number; bytes: number }>;
      onSpectrumProgress?: (listener: (progress: { songId: string; phase: 'decoding' | 'analyzing' | 'ready'; progress: number }) => void) => () => void;
      /** Developer debug module. Absent in the browser build, where every caller no-ops. */
      debugGetState?: () => Promise<DebugModuleState>;
      debugSetState?: (patch: Partial<Pick<DebugModuleState, 'runtimeLogEnabled' | 'runtimeLogMode' | 'consoleCaptureEnabled' | 'memoryMonitorEnabled' | 'memoryLogEnabled' | 'memoryLogMode' | 'memoryIntervalMs'>>) => Promise<DebugModuleState>;
      debugOpenLogs?: (which?: 'runtime' | 'memory') => Promise<boolean>;
      debugWriteRuntimeLines?: (lines: Array<{ at: number; level: string; tag: string | null; text: string }>) => void;
      /** The main process's console lines, for the log panel. */
      onDebugMainLines?: (callback: (lines: Array<{ at: number; level: 'log' | 'info' | 'warn' | 'error' | 'debug'; text: string }>) => void) => () => void;
      /** What this process can say about itself that the metrics table cannot see from outside. */
      debugRendererMemory?: () => Promise<{ pid: number; privateKB: number; sharedKB: number; blinkAllocatedKB: number } | null>;
      debugReportRendererMemory?: (report: { pid: number; privateKB?: number; sharedKB?: number; blinkAllocatedKB?: number; heapUsedKB?: number }) => void;
      onDebugMemorySample?: (callback: (sample: DebugMemorySample) => void) => () => void;
      /** One-way stage marks from the automix session into the runtime log. */
      diagMark?: (text: string) => void;
      /**
       * Old automix models in the folder an earlier version (up to 0.7.20) let the listener choose:
       * where, how many and how big, or null when there is nothing to ask about.
       */
      checkLegacyModels?: () => Promise<{ dir: string; count: number; bytes: number } | null>;
      /** Deletes them ('delete') or leaves them ('dismiss'); either way the prompt is not shown again. */
      resolveLegacyModels?: (action: 'delete' | 'dismiss') => Promise<{ ok: boolean }>;
      /** Opens that folder in the file manager. */
      openLegacyModelsFolder?: () => Promise<boolean>;
      platform: string;
      getSettings: () => Promise<any>;
      pickMusicFolder?: () => Promise<string | null>;
      /** 匹配旧歌曲的「选择文件…」：系统对话框挑一个音频文件，只回绝对路径（不导入）。 */
      pickSongDocketFile?: () => Promise<{ path: string } | null>;
      saveSettings: (key: string, value: any) => Promise<any>;
      onWallpaperModeChanged?: (callback: (settings: Record<string, unknown>) => void) => () => void;
      onWallpaperTransparentRefused?: (callback: (settings: Record<string, unknown>) => void) => () => void;
      /** The tray asked to enter wallpaper mode; the renderer shows the confirmation before entering. */
      onWallpaperEntryRequested?: (callback: () => void) => () => void;
      /**
       * Windows only: the GPU choice this run started with (a later change waits for a restart) and
       * whether it came from the setting or a command-line switch. null off Windows or when the asking
       * page is not the main window. Answers at once; the active adapter is read by getActiveGpu.
       */
      getGpuPreferenceState?: () => Promise<{
          applied: 'auto' | 'high-performance' | 'low-power';
          source: 'setting' | 'command-line';
      } | null>;
      /** Windows（#1506，可选）：主进程自己登记的 SMTC（electron/systemMediaControls/）。 */
      systemMediaControls?: {
          getStatus: () => Promise<NativeSmtcStatus | null>;
          setState: (state: NativeSmtcState) => Promise<unknown>;
          setArtwork: (trackKey: string, artwork: NativeSmtcArtwork | null) => Promise<unknown>;
          onCommand: (callback: (command: NativeSmtcCommand) => void) => () => void;
          onStatus: (callback: (status: { registered: boolean }) => void) => () => void;
      };
      /**
       * Windows only: reads the name of the adapter Chromium renders on, on demand (the settings page's
       * 检测 button). This asks for the complete GPU info, which on Windows stops the GPU process about
       * half a second and freezes every window's frames, so opening the page never calls it. null off
       * Windows, when the asking page is not the main window, or when no active adapter could be read.
       */
      getActiveGpu?: () => Promise<string | null>;
      /** The connected displays and the display chosen for wallpaper mode. null when the asking page is not the main window. */
      getWallpaperDisplays?: () => Promise<ElectronWallpaperDisplaysState | null>;
      /** Chooses a connected display by id, or automatic with null; a running wallpaper moves at once. Answers the new state. */
      setWallpaperDisplay?: (displayId: number | null) => Promise<ElectronWallpaperDisplaysState | null>;
      /** A display was connected, removed or changed, or the choice changed. */
      onWallpaperDisplaysChanged?: (callback: (state: ElectronWallpaperDisplaysState) => void) => () => void;
      setPlaybackDisplaySleepBlockingActive: (active: boolean) => Promise<boolean>;
      /**
       * The 后台节流 switch for the main window: `active` while it is on and not standing down
       * (wallpaper, video export); `hidden` while it is and the window is
       * minimised or hidden to the tray.
       */
      getBackgroundThrottlingState?: () => Promise<{ active: boolean; hidden: boolean }>;
      onBackgroundThrottlingChanged?: (callback: (state: { active: boolean; hidden: boolean }) => void) => () => void;
      setAppLocale: (localeKey: 'en' | 'zh-CN' | 'zh-TW' | 'in') => Promise<string>;
      getCacheDirectory: () => Promise<ElectronCacheDirectoryResult>;
      chooseCacheDirectory: () => Promise<ElectronCacheDirectoryResult>;
      resetCacheDirectory: () => Promise<ElectronCacheDirectoryResult>;
      openExternalUrl: (url: string) => Promise<boolean>;
      /** Opens a file dialog for a program the user installed; null when it is cancelled. */
      pickExternalTool: () => Promise<string | null>;
      /** Whether that path is still a file; the settings row's status dot reads this. */
      externalToolStatus: (target: string) => Promise<boolean>;
      /** Runs that program; false when the path is gone or the system refuses. */
      openExternalTool: (target: string) => Promise<boolean>;
      getAudioCache: (cacheKey: string) => Promise<ElectronAudioCacheEntry>;
      hasAudioCache: (cacheKey: string) => Promise<boolean>;
      /** `limitBytes` is the cache ceiling to prune down to afterwards; 0 means no ceiling. */
      saveAudioCache: (cacheKey: string, data: ArrayBuffer, mimeType?: string, limitBytes?: number) => Promise<boolean>;
      /** Deletes the file under `cacheKey` only while it is `size` bytes; resolves to whether it did. */
      removeAudioCache: (cacheKey: string, size: number) => Promise<boolean>;
      getAudioCacheUsage: () => Promise<number>;
      getAudioCacheStats: () => Promise<ElectronAudioCacheStats>;
      clearAudioCache: () => Promise<boolean>;
      getCoverCache: (cacheKey: string) => Promise<ElectronAudioCacheEntry>;
      saveCoverCache: (cacheKey: string, data: ArrayBuffer, mimeType?: string) => Promise<boolean>;
      removeCoverCache: (cacheKey: string) => Promise<boolean>;
      getCoverCacheUsage: () => Promise<number>;
      clearCoverCache: () => Promise<boolean>;
      hasLocalCoverAsset: (assetId: string) => Promise<boolean>;
      saveLocalCoverAsset: (assetId: string, data: ArrayBuffer, mimeType: string) => Promise<boolean>;
      removeLocalCoverAsset: (assetId: string) => Promise<boolean>;
      clearLocalCoverAssets: () => Promise<boolean>;
      clearCoverThumbnails: () => Promise<{ removed: number; bytes: number }>;
      /** 歌手照片：写一张（主进程量尺寸、必要时降采样、按内容哈希命名）。返回相对路径与最终尺寸。 */
      saveArtistPhoto: (entityId: string, bytes: ArrayBuffer) => Promise<{
        file: string;
        width: number;
        height: number;
        bytes: number;
        mimeType: string;
        originalWidth?: number;
        originalHeight?: number;
      } | null>;
      deleteArtistPhoto: (entityId: string, fileName: string) => Promise<boolean>;
      searchArtistPhotos?: (payload: { artistName: string; language?: string; limit?: number }) => Promise<ArtistPhotoCandidate[]>;
      downloadArtistPhoto?: (payload: { entityId: string; url: string; credit?: string; sourceUrl?: string }) => Promise<{
        file: string;
        width: number;
        height: number;
        bytes: number;
        mimeType: string;
        originalWidth?: number;
        originalHeight?: number;
        credit?: string;
        sourceUrl?: string;
      }>;
      /** AMLL 在线歌词源：只在用户打开歌词工作台并显式发起时请求 api.amll.dev（主进程代请求，见 docs/plans/lyrics-workspace-amll-source.md）。 */
      amllLyricsSearch?: (payload: { musicName: string; artistName?: string; pageSize?: number }) => Promise<AmllResult<AmllSearchCandidate[]>>;
      amllLyricsGet?: (payload: { platform: AmllPlatform; id: string }) => Promise<AmllResult<AmllRawLyric>>;
      amllLyricsCancel?: () => Promise<{ ok: true }>;
      generateArtistBio?: (payload: {
        artistName: string;
        albumNames?: string[];
        /** 用户最常听的几首（收藏优先，其次播完/播放次数）。 */
        songs?: Array<{ title: string; playCount: number; completedCount: number; liked: boolean }>;
        /** 曲库里这位歌手的全部歌名，模型用它判断「收藏很薄」。 */
        librarySongs?: string[];
        existingBio?: string;
        language?: string;
      }) => Promise<{ bio: string; provider?: string }>;
      /** 「今日推荐」的评语：这一批歌（歌名、歌手、为什么在这里）写成一篇抒情短文。 */
      generateTodayReview?: (payload: {
        songs: Array<{ title: string; artist: string; reason: string }>;
        language?: string;
      }) => Promise<{ review: string; provider?: string }>;
      /** 年度盘点的文案：两次调用（句子 / 信），一半成功也能用；数字全由本地算好。 */
      generateYearReview?: (payload: {
        scope?: 'year' | 'career';
        year?: number;
        /** 冻结记录覆盖到的听众日序号；生涯提示词用它标注 all time through 日期。 */
        throughDay?: number;
        language?: string;
        part?: 'lines' | 'letter' | 'anthem-essay' | 'unheard-essay';
        /** 「年度之歌」那一页的小作文：标题、歌手与正文歌词（已去时间戳）。 */
        song?: { title: string; artist: string };
        lyrics?: string;
        /** 「被留下的声音」那一页的事实：熟悉的歌手、听了几次、哪些歌没播过。 */
        facts?: string;
        /** 只有每轮第一批要开场一句；后续批次省 token、也避免模型重复写开场。 */
        wantOpening?: boolean;
        pages: Array<{ key: string; facts: string }>;
        songs: Array<{ title: string; artist: string; plays: number; snippet?: string }>;
      }) => Promise<{ opening?: string; pages?: Record<string, string>; essay?: string; provider?: string }>;
      listArtistPhotos: (entityId: string) => Promise<Array<{ entityId: string; fileName: string }>>;
      cleanArtistPhotos: (known: string[]) => Promise<{ removed: number }>;
      /** 「导出伴奏 / 批量生成伴奏」：把混好的 WAV 字节写进 userData/artifacts/stems/by-song/<songId>。 */
      saveStemArtifact: (data: ArrayBuffer, fileName: string, songId?: string) => Promise<{ path: string; bytes: number } | null>;
      /** 按歌列出已经生成的伴奏 WAV（只读，用于跳过已有 / 重新生成）。 */
      listStemArtifacts: (songIds: string[]) => Promise<Record<string, Array<{ path: string; name: string; bytes: number }>>>;
      /** 「重构歌词」的批次日志：追加到 userData/artifacts/lyrics-rebuild-log.jsonl。 */
      appendLyricsRebuildLog?: (entries: unknown[]) => Promise<string | null>;
      /** 在文件管理器中显示一个 artifacts 里的文件；不在 artifacts 里返回 false。 */
      revealArtifact: (filePath: string) => Promise<boolean>;
      clearBrowserCache: () => Promise<{ freedBytes: number; remainingBytes: number }>;
      /** Truncates the diagnostics log files; the one being written is emptied, not deleted. */
      clearAppLogs: () => Promise<{ files: number; bytes: number }>;
      /** Fire-and-forget carrier for uncaught renderer failures, so they outlive the window. */
      reportRendererError?: (entry: { at: number; url: string; text: string }) => void;
      /** D1 startup timeline mark; the main process appends it to data/logs/startup-trace.log. */
      startupTrace?: (entry: { name: string; at: number; detail?: string }) => void;
      generateTheme: (lyricsText: string, options?: { isPureMusic?: boolean; songTitle?: string }) => Promise<any>;
      /** Word-segments lyric lines with the user's configured model. Resolves to one boundary array per line. */
      segmentLyrics: (lines: string[]) => Promise<string[][]>;
      /** Proofreads draft lines with the user's configured model; the answer is validated by the caller. */
      polishLyrics?: (payload: { lines: string[]; title?: string | null; artist?: string | null }) => Promise<unknown>;
      lookupLyrics?: (payload: { title?: string | null; artist?: string | null; durationMs?: number | null }) => Promise<unknown>;
      translateLyrics?: (payload: { lines: string[]; language: string; context?: TranslateLyricsContext }) => Promise<unknown>;
      romanizeLyrics?: (payload: { lines: string[] }) => Promise<unknown>;
      splitBilingualLyrics?: (payload: { lines: string[]; language: string }) => Promise<unknown>;
    /** The built-in system prompt of each AI task, and the token an override may use for the target language. */
    getAiPromptDefaults?: () => Promise<{ languageToken: string; prompts: Record<string, string> }>;
    /** The local token ledger: today/week/month/year totals, per-task averages, and the daily limit. */
    getAiUsageSummary?: () => Promise<AiUsageSummary>;
    /** Sets the daily token limit (0 = no limit) and returns what main stored. */
    setAiDailyTokenLimit?: (limit: number) => Promise<{ limit: number }>;
      /** Sends "hello" with the unsaved AI settings from the form and reports the reply. Never rejects on connection failures. */
      testAiConnection: (settings: AiConnectionTestPayload) => Promise<AiConnectionTestResult>;
      listAiModels: (settings: AiConnectionTestPayload) => Promise<AiModelListResult>;
      minimizeWindow: () => Promise<boolean>;
      toggleMaximizeWindow: () => Promise<boolean>;
      toggleFullscreenWindow: () => Promise<boolean>;
      closeWindow: () => Promise<boolean>;
      quitApp: () => Promise<boolean>;
      isWindowMaximized: () => Promise<boolean>;
      isWindowFullscreen: () => Promise<boolean>;
      onWindowFullscreenChanged: (callback: (fullscreen: boolean) => void) => () => void;
      getWindowTransparentMode: () => Promise<boolean>;
      setWindowTransparentMode: (
        enabled: boolean,
        handoff?: import('./types/appPlayback').WindowPlaybackHandoff | null,
      ) => Promise<boolean>;
      consumeWindowPlaybackHandoff: () => Promise<import('./types/appPlayback').WindowPlaybackHandoff | null>;
      submitWindowPlaybackHandoff: (
        requestId: string,
        handoff: import('./types/appPlayback').WindowPlaybackHandoff | null,
      ) => Promise<boolean>;
      onWindowPlaybackHandoffRequested: (
        callback: (payload: { requestId: string }) => void,
      ) => () => void;
      setNativeTheme: (themeSource: 'system' | 'light' | 'dark') => Promise<void>;
      /** Whether a key-capture field in this window is recording: Windows' window menu (Alt+Space) is refused meanwhile. */
      setKeyCaptureActive?: (active: boolean) => void;
      getMainWindowClickThroughEnabled: () => Promise<boolean>;
      setMainWindowClickThroughEnabled: (enabled: boolean) => Promise<boolean>;
      setMainWindowClickThroughUnlockHover: (active: boolean, viewportWidth?: number, coordinates?: { screenX: number; clientX: number }, side?: 'left' | 'right') => Promise<boolean>;
      getMainWindowAlwaysOnTop: () => Promise<boolean>;
      setMainWindowAlwaysOnTop: (enabled: boolean) => Promise<boolean>;
      onMainWindowClickThroughChanged: (callback: (state: ElectronMainWindowClickThroughState) => void) => () => void;
      getLyricApiStatus: () => Promise<import('./types/lyricApi').LyricApiStatus>;
      setLyricApiEnabled: (enabled: boolean) => Promise<import('./types/lyricApi').LyricApiStatus>;
      publishLyricApiData: (lyrics: import('./types').LyricData | null, offset: number, clipStartMs?: number) => Promise<boolean>;
      onLyricApiStatusChanged: (callback: (status: import('./types/lyricApi').LyricApiStatus) => void) => () => void;
      getPlaybackSyncBridgeStatus: () => Promise<ElectronPlaybackSyncBridgeStatus>;
      getVoiceInputPauseStatus: () => Promise<ElectronVoiceInputPauseStatus>;
      onVoiceInputStateChanged: (callback: (state: ElectronVoiceInputPauseStatus) => void) => () => void;
      onPlaybackSyncBridgeStatusChanged: (callback: (status: ElectronPlaybackSyncBridgeStatus) => void) => () => void;
      getLanRemoteStatus: () => Promise<LanRemoteStatus>;
      setLanRemoteEnabled: (enabled: boolean) => Promise<LanRemoteStatus>;
      regenerateLanRemoteToken: () => Promise<LanRemoteStatus>;
      setLanRemotePin: (pin: string) => Promise<LanRemoteStatus>;
      disconnectLanRemoteDevices: () => Promise<LanRemoteStatus>;
      onLanRemoteCoverRequest: (
        callback: (request: LanRemoteCoverRequest) => void,
      ) => () => void;
      replyLanRemoteCover: (payload: LanRemoteCoverReply) => void;
      onLanRemoteQueryRequest: (
        callback: (request: LanRemoteQueryRequest) => void,
      ) => () => void;
      replyLanRemoteQuery: (payload: LanRemoteQueryReply) => void;
      /** Replaces the registered system-wide shortcuts. */
      setGlobalShortcuts: (accelerators: string[]) => Promise<{ results: Array<{ accelerator: string; registered: boolean }> }>;
      onGlobalShortcut: (callback: (accelerator: string) => void) => () => void;
      updateTaskbarControls: (state: ElectronTaskbarControlState) => Promise<boolean>;
      onTaskbarControl: (callback: (action: ElectronTaskbarControlAction) => void) => () => void;
      openRemoteControl: () => Promise<boolean>;
      toggleRemoteControl: () => Promise<boolean>;
      closeRemoteControl: () => Promise<boolean>;
      getRemoteControlAlwaysOnTop: () => Promise<boolean>;
      setRemoteControlAlwaysOnTop: (alwaysOnTop: boolean) => Promise<boolean>;
      /** 'acrylic' hands the window over to the Windows acrylic material; false when unavailable. */
    /** Where the mini player sits on its display, so the fourth background crops the right part. */
        getRemoteControlScreenFrame: () => Promise<{
      window: { x: number; y: number; width: number; height: number };
      display: { x: number; y: number; width: number; height: number };
      scaleFactor: number;
    } | null>;
    /** Keeps the mini player out of its own capture (the capture would otherwise film the card). */
        setRemoteControlExcludedFromCapture: (excluded: boolean) => Promise<boolean>;
      getRemoteControlWindowSettings: () => Promise<{ hideTitlebar: boolean; clickThrough: boolean; expandCover?: boolean; textShade?: boolean }>;
      onRemoteControlWindowSettingsChanged: (callback: (settings: { hideTitlebar: boolean; clickThrough: boolean; expandCover?: boolean; textShade?: boolean }) => void) => () => void;
      /** Null when the main process cannot tell (a Wayland session): the page then uses its own mouse events. */
      getRemoteControlPointerInside: () => Promise<boolean | null>;
      onRemoteControlPointerInside: (callback: (inside: boolean) => void) => () => void;
      setRemoteControlQueueExpansion: (wantedHeight: number | null, options?: { preview?: boolean; direction?: 'down' | 'up' }) => Promise<import('./types/remoteControl').RemoteQueueExpansion | null>;
      publishRemoteControlSnapshot: (snapshot: ElectronRemoteControlSnapshot) => Promise<boolean>;
      getRemoteControlSnapshot: () => Promise<ElectronRemoteControlSnapshot | null>;
      sendRemoteControlCommand: (command: ElectronRemoteControlCommand) => Promise<boolean>;
      onRemoteControlCommand: (callback: (command: ElectronRemoteControlCommand) => void) => () => void;
      onRemoteControlSnapshot: (callback: (snapshot: ElectronRemoteControlSnapshot) => void) => () => void;
      chooseVideoExportPath: (
        defaultName?: string,
        extension?: 'mp4' | 'webm',
        displayName?: string,
      ) => Promise<ElectronSaveDialogResult>;
      reportDevicePixelRatio: (ratio: number) => Promise<void>;
      // Returns `false` when the resize could not be prepared, otherwise the resolved DPR.
      prepareVideoExportWindow: (size: { width: number; height: number; dpr?: number }) => Promise<false | { success: boolean; dpr: number }>;
      restoreVideoExportWindow: () => Promise<boolean>;
      // Chunked export file writing: open returns a session id, chunks are appended in order,
      // finish renames the partial file onto the chosen path, abort deletes it.
      openVideoExportFile: (filePath: string) => Promise<string>;
      appendVideoExportChunk: (sessionId: string, data: ArrayBuffer) => Promise<number>;
      finishVideoExportFile: (sessionId: string) => Promise<{ filePath: string; bytesWritten: number; finalized: boolean }>;
      abortVideoExportFile: (sessionId: string) => Promise<boolean>;
      getStageStatus: () => Promise<StageStatus>;
      setStageEnabled: (enabled: boolean) => Promise<StageStatus>;
      regenerateStageToken: () => Promise<StageStatus>;
      clearStageState: () => Promise<StageStatus>;
      completeStageExternalPlayRequest: (result: StageExternalPlayResult) => Promise<boolean>;
      publishStagePlayerSnapshot: (snapshot: StagePlayerSnapshot, options?: { forcePlaybackEvent?: boolean }) => Promise<StagePlayerSnapshot>;
      completeStagePlayerControlRequest: (result: StagePlayerRequestResult) => Promise<boolean>;
      completeStagePlayerQueueRequest: (result: StagePlayerRequestResult) => Promise<boolean>;
      completeStagePlayerSearchRequest: (result: StagePlayerSearchResult) => Promise<boolean>;
      onStageSessionUpdated: (callback: (status: StageStatus) => void) => () => void;
      onStageSessionCleared: (callback: (status: StageStatus) => void) => () => void;
      onStageLyricsClockUpdated?: (callback: (update: StageLyricsClockUpdate) => void) => () => void;
      onStageExternalPlayRequest: (callback: (request: StageExternalPlayRequest) => void) => () => void;
      onStagePlayerControlRequest: (callback: (request: StagePlayerControlRequest) => void) => () => void;
      onStagePlayerQueueRequest: (callback: (request: StagePlayerQueueRequest) => void) => () => void;
      onStagePlayerSearchRequest: (callback: (request: StagePlayerSearchRequest) => void) => () => void;
      mods?: {
        listMods: () => Promise<{ mods: ModRuntimeInfo[]; ffmpeg: ModFfmpegStatus; directories: string[]; startSkipped?: boolean }>;
        setModEnabled: (modId: string, enabled: boolean) => Promise<{ ok: boolean; error?: string; mods: ModRuntimeInfo[] }>;
        reloadMods: () => Promise<{ mods: ModRuntimeInfo[] }>;
        cancelExport: () => Promise<{ ok: boolean }>;
        invokeModRpc: (modId: string, name: string, args: unknown[]) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        invokeModStorage: (modId: string, operation: string, key?: string, value?: unknown) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        invokeModSecrets: (modId: string, operation: string, key?: unknown, value?: unknown) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        invokeModNetFetch: (modId: string, url: string, init: unknown) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        invokeModPickFile: (modId: string, accept: string, persist?: boolean) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        invokeModRestoreFile: (modId: string, grantId: string) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        invokeModReleaseFile: (modId: string, grantId: string) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
        pushRuntimeSnapshot: (snapshot: ModRuntimeSnapshot) => Promise<{ ok: boolean }>;
        getFfmpegStatus: () => Promise<{ ffmpeg: ModFfmpegStatus }>;
        openModsDirectory: () => Promise<{ ok: boolean; directory?: string; error?: string }>;
        installModFromZip: (zipPath: string) => Promise<{ ok: boolean; id?: string; error?: string }>;
        getModStorageUsage: (modId: string) => Promise<ModStorageUsageResult>;
        clearModCache: (modId: string) => Promise<ModClearCacheResult>;
        getModCallStats: () => Promise<{ stats: Record<string, ModMainCallStats> }>;
        reportModsStartSettled: () => Promise<{ ok: boolean }>;
        reportModsStartAlive: () => Promise<{ ok: boolean }>;
        onModsStateChanged: (callback: (mods: ModRuntimeInfo[]) => void) => () => void;
        onExportProgress: (callback: (progress: ModExportProgress) => void) => () => void;
        onModLog: (callback: (entry: ModLogEntry) => void) => () => void;
        onModRpcMessage: (callback: (message: ModRpcMessage) => void) => () => void;
        onModSecretChanged: (callback: (change: ModSecretChange) => void) => () => void;
      };
      /** HiFi 原生直通后端（mpv 子进程）。只在桌面版存在。 */
      hifi?: {
        getRuntimeStatus: () => Promise<import('./types/hifi').HifiRuntimeStatus>;
        detectRuntime: () => Promise<import('./types/hifi').HifiRuntimeStatus>;
        /** 弹系统文件框选 mpv 可执行文件；取消时为 null。 */
        pickRuntimePath: () => Promise<string | null>;
        configure: (config: import('./types/hifi').HifiEngineConfig) => Promise<void>;
        listDevices: () => Promise<import('./types/hifi').HifiDevice[]>;
        load: (request: import('./types/hifi').HifiLoadRequest) => Promise<import('./types/hifi').HifiLoadResult>;
        play: () => Promise<void>;
        pause: () => Promise<void>;
        seek: (positionSec: number) => Promise<void>;
        /** 跳转前的准备：独占输出一跳就崩，主进程先把这次会话的输出换成共享。 */
        prepareSeek: () => Promise<void>;
        stop: () => Promise<void>;
        setLoopFile: (loop: boolean) => Promise<void>;
        preloadNext: (request: import('./types/hifi').HifiLoadRequest) => Promise<boolean>;
        clearNext: () => Promise<void>;
        getSnapshot: () => Promise<import('./types/hifi').HifiEngineState>;
        /** Linux：用 pw-dump 读 mpv 那路流在 PipeWire 里的去向；不是 PipeWire、没有 pw-dump、找不到流时为 null。 */
        probeOutput: () => Promise<import('./types/hifi').HifiOutputProbe | null>;
        respondRead: (readId: string, response: import('./types/hifi').HifiReadResponse) => Promise<void>;
        stageSource?: (sourceKey: string, size: number) => Promise<{ staged: boolean }>;
        stageChunk?: (sourceKey: string, offset: number, data: Uint8Array) => Promise<boolean>;
        restartAudioService: () => Promise<{
            ok: boolean;
            reason: 'ok' | 'unsupported' | 'cancelled' | 'failed' | 'timeout';
            detail: string;
        }>;
        /** 插拔耳机 / 换默认设备：让 mpv 用当前默认设备重开一次输出。 */
        reopenOutput?: () => Promise<{
            ok: boolean;
            reason: 'reopened' | 'no-track' | 'too-soon' | 'io-error' | 'unsupported';
            detail: string;
        }>;
        /** HiFi 在放时主进程登记的 MPRIS 的状态；active 为假时交还总线名（Linux 冻结分支）。 */
        setMprisState?: (state: import('./types/hifi').HifiMprisState) => Promise<void>;
        setMprisArtwork?: (trackKey: string, artwork: import('./types/hifi').HifiMprisArtwork | null) => Promise<void>;
        onMprisCommand?: (callback: (command: import('./types/hifi').HifiMprisCommand) => void) => () => void;
        /** HiFi 在放时主进程登记 MPRIS 成没成（每次推送后报）；没成时页面退回静音保活。 */
        onMprisStatus?: (callback: (status: import('./types/hifi').HifiMprisStatus) => void) => () => void;
        onState: (callback: (state: import('./types/hifi').HifiEngineState) => void) => () => void;
        onClock: (callback: (update: import('./types/hifi').HifiClockUpdate) => void) => () => void;
        onError: (callback: (event: import('./types/hifi').HifiErrorEvent) => void) => () => void;
        onReadRequest: (callback: (request: import('./types/hifi').HifiReadRequest) => void) => () => void;
      };
    };
  }
}

export {};
