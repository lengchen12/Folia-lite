'use strict';

const { spawn: childSpawn } = require('child_process');
const { randomBytes: cryptoRandomBytes } = require('crypto');
const { promises: fsPromises } = require('fs');
const { createHifiError, isHifiErrorCode, toHifiErrorCode, sanitizeDetail, classifyEndFile, isOutputStreamLost } = require('./hifiErrors.cjs');
const { buildMpvArgs, buildPipeName, buildLoadfileCommand, sanitizeAudioDevice, effectiveExclusive } = require('./mpvArgs.cjs');
const { createMpvIpcClient, connectNamedPipe } = require('./mpvIpcClient.cjs');
const { createHifiLogs } = require('./hifiLog.cjs');
const { validateEqualizerConfig } = require('./equalizerFilter.cjs');
const { validateEffectsConfig, buildNativeAf } = require('./effectFilter.cjs');
const { validateAudioGainConfig } = require('./audioGainFilter.cjs');

// mpv 会话的状态机：按需拉起 mpv，经 JSON IPC 下发载入和走带，把事件和属性变化归成 HifiEngineState 和节流后的时钟。

const hifiLogs = createHifiLogs();

const OBSERVED_PROPERTIES = Object.freeze([
    'time-pos',
    'pause',
    'paused-for-cache',
    'duration',
    'eof-reached',
    'audio-params',
    'audio-out-params',
    'audio-exclusive',
    'current-ao',
    'audio-device',
    'ao-volume',
    'playlist-pos',
    'playlist-count',
    'volume',
    'loop-file',
]);
const RECENT_LOG_LIMIT = 20;
const QUIT_GRACE_MS = 2000;
const STDERR_TAIL_CHARS = 2000;
const FAILURE_LOG_LEVELS = new Set(['fatal', 'error', 'warn']);

// 输出生命周期的显式阶段（M3-14 S1）：代次回答「这是哪一首」，阶段回答「此刻这段事件算不算故障」。
// under-run 雪崩判定只在 NORMAL_PLAYBACK 做；换歌、换输出、受控恢复、退共享期间的 under-run 都是过渡代价，
// 不记在设备头上（2026-11-25 实测：12 轮换歌里 6 轮被旧流收尾的 under-run 误判成雪崩）。
const OUTPUT_PHASE = Object.freeze({
    NORMAL_PLAYBACK: 'NORMAL_PLAYBACK',
    TRACK_SWITCHING: 'TRACK_SWITCHING',
    VERIFYING_NEW_OUTPUT: 'VERIFYING_NEW_OUTPUT',
    OUTPUT_RECOVERY: 'OUTPUT_RECOVERY',
    SHARED_FALLBACK: 'SHARED_FALLBACK',
    // M3-21：跳转后供给正在重排 / 用户暂停。这两段的 under-run 是预期瞬态，安全网挂起但不丢证据。
    SEEK_SETTLING: 'SEEK_SETTLING',
    PAUSED: 'PAUSED',
});

// 独占 WASAPI 在部分声卡（实测 Realtek）上 seek 之后会一直报 Under-run（设备延迟变成很大的负值），
// 此后每个 20 ms 缓冲都落空，听感是持续的呲呲声，mpv 自己不会恢复。跳转本身已经改成不让 mpv 走
// seek（见 seekTo）；万一换了别的路径还是出现，就把这次会话退到共享输出，别再让用户听雪崩。
// 2026-12-24：ShareX 等程序的系统提示音会让独占流短暂被抢占并连报 Under-run，提示音放完 mpv 自己能
// 接回来。因此只对「连续、密集、持续」的 under-run 认雪崩：
// 相邻行间隔超过 400ms 就重新计 episode（真实提示音/风暴都约 20ms 一条，500ms 足以切开不同提示音）；
// 最近 500ms 内至少 4 条（稀疏的孤立行不堆成风暴）；同一 episode 内首尾跨度至少 3s。
const UNDERRUN_EPISODE_GAP_MS = 400;
const UNDERRUN_RECENT_WINDOW_MS = 500;
/** 暂停/落定窗里 under-run 日志的时间限流：窗口内第一条 + 之后每 30 秒一条。 */
const HELD_DOWN_LOG_INTERVAL_MS = 30_000;
const HELD_DOWN_WINDOW_MS = 1000;
// 短提示音（实测 Windows 系统提示音约 1 s）不应把会话打退共享；持续到 3 s 仍不恢复才认设备撑不住。
const UNDERRUN_SUSTAINED_MS = 3000;
const UNDERRUN_QUIET_AFTER_SEEK_MS = 1500;
// 换歌/重新拿回独占之后，旧流收尾会连着报几条 Under-run；那段时间不算雪崩（2026-11-25 实测 12 轮换歌 6 轮被误判退共享）。
const UNDERRUN_QUIET_AFTER_LOAD_MS = 3000;
// 退共享时 mpv 往往晚一点才推新的 audio-out-params：等它一会儿再判失败，别把正常重建报成错误。
const SHARED_FORMAT_SETTLE_MS = 1200;
/** 风暴候选的近期密度门槛；被放弃的短 episode 也以这个行数为落盘/记数门槛。 */
const UNDERRUN_STORM_LINES = 4;
// 拔掉设备时 WASAPI 会把端点判为失效，mpv 可能连着报好几行；这段时间只重连一次。
const DEVICE_LOST_RECONNECT_COOLDOWN_MS = 2000;
const EXCLUSIVE_SWITCH_TIMEOUT_MS = 2000;
// 独占被跳转拿走之后，安静这么久就把输出要回来（mpv 收到 audio-exclusive true 会自己重开输出，不用 ao-reload）。
// 连着拖时按次翻倍等待，免得每拖一下就断一次声。
// Linux 上绕过混音器直连声卡的 ALSA 设备名；plughw 会在 mpv 背后转采样率和格式，不算直连。
const DIRECT_ALSA_DEVICE = /^alsa\/hw:/i;
// 设置里的设备不在表里、退回 auto 之后，至少隔这么久才在载入前重读设备表。
const DEVICE_RECHECK_MS = 5000;
// 内核列声卡和 PCM 的地方：mpv 的 audio-device-list 把 hw: 设备都滤掉了，直连设备从这里补。
const ALSA_CARDS_PATH = '/proc/asound/cards';
const ALSA_PCM_PATH = '/proc/asound/pcm';
// ` 0 [NVidia         ]: HDA-Intel - HDA NVidia`：编号、id、驱动 - 名字。
const ALSA_CARD_LINE = /^\s*(\d+)\s+\[([^\]]+)\]:\s*(.*)$/;
// `00-03: HDMI 0 : HDMI 0 : playback 1`：声卡-设备号，后面是 id : 名字 : 各方向的子设备数。
const ALSA_PCM_LINE = /^(\d+)-(\d+):\s?(.*)$/;
// ALSA 的声卡 id 只有这些字符；别的不拿来拼设备名。
const ALSA_CARD_ID = /^[A-Za-z0-9_-]{1,32}$/;
// 桥记着源的错时，停在离时长这么远之外的“放完”算源中途断了，不算正常放到底。
const END_TOLERANCE_SEC = 2;
// 按播放时位置离时长不到这么多就算停在了末尾（暂停着载入到末尾时 mpv 不推 eof-reached）。
const AT_END_TOLERANCE_SEC = 0.05;

// 渲染端还没推设置时的取值：不独占，免得没人要求就把设备锁住。
// 跳转落地后等多久再重建独占输出：实测 80–95 ms 时重建能把雪崩压到 0–4 条。
const SEEK_REBUILD_DELAY_MS = 90;
// 跳转发出去之后输出还在、供给正在重排（M3-21）：这段时间的 under-run 是预期瞬态，不是设备撑不住。
// 上限只限定「settle 阶段最长多久」；它不是「暂停/跳转后 N 毫秒内不判」的时间窗屏蔽（计划书 §三）。
const SEEK_SETTLE_CAP_MS = 1200;
// 跳转后位置比目标前进这么多，说明供给重新接上了（mpv 的精确 seek 落在目标附近）。
const SEEK_SETTLE_ADVANCE_SEC = 0.05;

const DEFAULT_CONFIG = Object.freeze({
    mpvPath: null,
    audioDevice: 'auto',
    exclusive: false,
    dsdMode: 'pcm',
    softwareVolume: false,
    volume: 100,
    muted: false,
    keepExclusiveOnSeek: false,
    // 2026-11-25：seek / 暂停期间保持输出运行（mpv --audio-stream-silence=yes）。默认开，见 docs/plans/hifi-stream-silence.md。
    streamSilence: true,
    // 十段均衡器：null 表示未启用。
    equalizer: null,
    // 原生效果链（Phase 1）：null 表示未启用。
    effects: null,
    // 音频增益（ReplayGain 固定增益）：null 表示未启用。
    audioGain: null,
});

const numberOrNull = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const stringOrNull = value => (typeof value === 'string' && value !== '' ? value : null);

/** mpv 的 audio-params / audio-out-params 换成驼峰键；属性不可用（undefined）或不像样时为 null。 */
const toAudioParams = value => {
    if (!value || typeof value !== 'object') return null;
    const samplerate = numberOrNull(value.samplerate);
    if (samplerate === null) return null;
    return {
        samplerate,
        channelCount: numberOrNull(value['channel-count']) ?? 0,
        channels: typeof value.channels === 'string' ? value.channels : '',
        format: typeof value.format === 'string' ? value.format : '',
    };
};

/** track-list 里选中的音轨；没有音轨时为 null。 */
const toTrackInfo = trackList => {
    if (!Array.isArray(trackList)) return null;
    const audioTracks = trackList.filter(item => item && item.type === 'audio');
    const track = audioTracks.find(item => item.selected) ?? audioTracks[0];
    if (!track) return null;
    return {
        codec: stringOrNull(track.codec),
        codecDesc: stringOrNull(track['codec-desc']),
        decoder: stringOrNull(track.decoder),
        demuxSamplerate: numberOrNull(track['demux-samplerate']),
        demuxChannelCount: numberOrNull(track['demux-channel-count']),
        demuxBitrate: numberOrNull(track['demux-bitrate']),
        formatName: stringOrNull(track['format-name']),
    };
};

/** audio-device-list 的一项换成 HifiDevice；没有名字的项丢掉。 */
const toDevice = (platform, item) => {
    if (!item || typeof item.name !== 'string' || item.name === '') return null;
    const slash = item.name.indexOf('/');
    return {
        name: item.name,
        description: typeof item.description === 'string' ? item.description : item.name,
        driver: slash === -1 ? item.name : item.name.slice(0, slash),
        direct: platform === 'linux' && DIRECT_ALSA_DEVICE.test(item.name),
    };
};

/** /proc/asound/cards 换成 编号 → { id, name }；认不出的行跳过（每块卡的第二行是长名字）。 */
const parseAlsaCards = text => {
    const cards = new Map();
    for (const line of String(text).split('\n')) {
        const match = ALSA_CARD_LINE.exec(line);
        if (!match) continue;
        const id = match[2].trim();
        if (!ALSA_CARD_ID.test(id)) continue;
        const rest = match[3].trim();
        const dash = rest.indexOf(' - ');
        const name = (dash === -1 ? rest : rest.slice(dash + 3)).trim();
        cards.set(Number(match[1]), { id, name: name || id });
    }
    return cards;
};

/** /proc/asound/pcm 里能放音的 PCM：[{ card, device, label }]；只能录音的跳过。 */
const parseAlsaPlaybackPcms = text => {
    const pcms = [];
    for (const line of String(text).split('\n')) {
        const match = ALSA_PCM_LINE.exec(line.trimEnd());
        if (!match) continue;
        const [id = '', name = '', ...streams] = match[3].split(' : ');
        if (!streams.some(stream => /^playback\s+\d+$/.test(stream.trim()))) continue;
        // SOF 的 PCM 名后面带个 (*)，不是名字的一部分。
        const label = (name.trim() || id.trim()).replace(/\s*\(\*\)$/, '').trim();
        pcms.push({ card: Number(match[1]), device: Number(match[2]), label });
    }
    return pcms;
};

/** 两份 /proc 文本拼出 alsa/hw:CARD=<id>,DEV=<n> 设备（直连，不过混音器也不转换）。 */
const listAlsaHwDevices = (cardsText, pcmText) => {
    const cards = parseAlsaCards(cardsText);
    const devices = [];
    for (const pcm of parseAlsaPlaybackPcms(pcmText)) {
        const card = cards.get(pcm.card);
        if (!card) continue;
        devices.push({
            name: `alsa/hw:CARD=${card.id},DEV=${pcm.device}`,
            description: pcm.label ? `${card.name}, ${pcm.label}` : card.name,
            driver: 'alsa',
            direct: true,
        });
    }
    return devices;
};

/**
 * mpv 的设备列表里补上 hw: 直连设备，排在 'auto' 后面，mpv 自己列了的不重复。mpv 一个 alsa/ 设备都没列时
 * 不补（它没编进 ALSA 输出，或连不上 ALSA，选了也开不了）。
 */
const mergeAlsaHwDevices = (devices, hwDevices) => {
    if (hwDevices.length === 0 || !devices.some(device => device.driver === 'alsa')) return devices;
    const known = new Set(devices.map(device => device.name.toLowerCase()));
    const added = hwDevices.filter(device => !known.has(device.name.toLowerCase()));
    if (added.length === 0) return devices;
    const autoIndex = devices.findIndex(device => device.name === 'auto');
    const at = autoIndex === -1 ? 0 : autoIndex + 1;
    return [...devices.slice(0, at), ...added, ...devices.slice(at)];
};

const normalizeConfig = (config, previous) => {
    const source = config && typeof config === 'object' ? config : {};
    const volume = typeof source.volume === 'number' && Number.isFinite(source.volume)
        ? Math.min(100, Math.max(0, source.volume))
        : previous.volume;
    return {
        mpvPath: typeof source.mpvPath === 'string' && source.mpvPath.trim() !== '' ? source.mpvPath : null,
        audioDevice: sanitizeAudioDevice(source.audioDevice),
        exclusive: typeof source.exclusive === 'boolean' ? source.exclusive : previous.exclusive,
        dsdMode: source.dsdMode === 'dop' ? 'dop' : 'pcm',
        softwareVolume: source.softwareVolume === true,
        // 2026-11-25：设置在运行期可改，这里必须原样带上；没有就沿用上一次的值。
        keepExclusiveOnSeek:
            source.keepExclusiveOnSeek === undefined
                ? previous.keepExclusiveOnSeek === true
                : source.keepExclusiveOnSeek === true,
        // 和上面同一条教训：这里是重建对象，漏一个字段就等于这个开关永远到不了 mpv。
        streamSilence:
            source.streamSilence === undefined
                ? previous.streamSilence === true
                : source.streamSilence === true,
        // 均衡器：undefined 沿用上一份，null 显式清空为未启用，对象只收合法副本，非法沿用上一份。
        equalizer:
            source.equalizer === undefined
                ? (previous.equalizer ?? null)
                : source.equalizer === null
                    ? null
                    : (validateEqualizerConfig(source.equalizer) ?? (previous.equalizer ?? null)),
        effects:
            source.effects === undefined
                ? (previous.effects ?? null)
                : source.effects === null
                    ? null
                    : (validateEffectsConfig(source.effects) ?? (previous.effects ?? null)),
        audioGain:
            source.audioGain === undefined
                ? (previous.audioGain ?? null)
                : source.audioGain === null
                    ? null
                    : (validateAudioGainConfig(source.audioGain) ?? (previous.audioGain ?? null)),
        volume,
        muted: source.muted === true,
    };
};

// 音频增益是线性 volume=<数字>；均衡器 preamp 是 volume=<dB>dB:precision=double。
// 两者都叫 volume，却属于不同阶段，摘要必须按后缀区分，不能把 preamp 误报成音频增益。
const AUDIO_GAIN_VOLUME_RE = /(?:^|[[,])volume=([0-9.eE+-]+)(?=,|\]|$)/;
const EQUALIZER_PREAMP_RE = /(?:^|[[,])volume=[+-]?[0-9.]+dB:precision=double(?=,|\]|$)/;

/** 从主进程真正下发成功的 af 串推出原生处理摘要：不猜设置意图，只报 mpv 滤镜链里实际有什么。 */
const processingFromAf = af => ({
    audioGain: typeof af === 'string' && AUDIO_GAIN_VOLUME_RE.test(af),
    equalizer: typeof af === 'string'
        && (af.includes('lowshelf=') || af.includes('equalizer=') || af.includes('highshelf=') || EQUALIZER_PREAMP_RE.test(af)),
    effects: typeof af === 'string'
        && (af.includes('highpass=') || af.includes('lowpass=') || af.includes('pan=') || af.includes('stereotools=') || af.includes('acompressor=')),
});

const audioGainDbFromAf = af => {
    if (typeof af !== 'string') return null;
    const match = AUDIO_GAIN_VOLUME_RE.exec(af);
    if (!match) return null;
    const linear = Number(match[1]);
    if (!Number.isFinite(linear) || linear <= 0) return null;
    return Math.round(20 * Math.log10(linear) * 100) / 100;
};

// 关掉软件音量时 mpv 固定 100：音量交给 DAC / 功放，数据不过乘法。
const volumeFor = config => (config.softwareVolume ? config.volume : 100);
// Windows 上独占输出绕开混音器：端点主音量（Windows 音量滑块）这一层乘数就不在流上了，共享输出却还乘着它——
// 这台机器端点是 6%（-24.4 dB），独占 ⇄ 共享切一次响度就差这么多。修法：独占时让 mpv 自己乘回这一层。
// mpv 的 volume 是三次方增益（50 => 0.125），要按幅度乘 f 时百分比取 f 的立方根；端点音量只在独占流上读得到。
const exclusiveVolumeFor = volume => {
    // 2026-11-19：不再把端点音量折进独占流。端点音量是硬件的（QueryHardwareSupport 0x7），
    // Windows 那层衰减照常生效；这里再乘一次就是双重衰减（端点 10% × 这里 10% ≈ −40 dB，用户听到的是「没声音」）。
    return volume;
};
// DoP only exists on an exclusive passthrough: a shared mixer receiving a DSD stream is a protocol mismatch, not a quality downgrade (2026-11-25 review, P0).
const spdifFor = (config, exclusive) => (config.dsdMode === 'dop' && exclusive ? 'dsd' : '');
const isLoopFileOn = value => value !== undefined && value !== false && value !== 'no' && value !== 0;
// 带码的错只留它的说明（码已经单独报了），别的错原样留着给说明。
const detailOf = error => (error && isHifiErrorCode(error.code) ? error.hifiDetail ?? null : error);

const createFileProps = () => ({
    timePos: null,
    // 读到 timePos 时的 now()，随时钟推送带给渲染进程。
    timePosAt: null,
    duration: null,
    eofReached: false,
    audioParams: null,
    audioOutParams: null,
});

const createMpvProps = () => ({
    ...createFileProps(),
    paused: false,
    /** mpv 的缓存见底、在等数据（paused-for-cache）。 */
    pausedForCache: false,
    currentAo: null,
    audioDevice: null,
    volume: null,
    loopFile: null,
    playlistPos: -1,
    playlistCount: 0,
});

const createMpvSession = ({
    spawnFn = childSpawn,
    platform = process.platform,
    resolveRuntime,
    bridge,
    createIpcClient = createMpvIpcClient,
    connectPipe = connectNamedPipe,
    randomBytes = cryptoRandomBytes,
    now = () => Date.now(),
    monotonicNow = () => performance.now(),
    setTimeoutFn = (callback, ms) => setTimeout(callback, ms),
    clearTimeoutFn = timer => clearTimeout(timer),
    onState = () => {},
    onClock = () => {},
    onError = () => {},
    onProcessSpawned = () => {},
    logInfo = hifiLogs.logInfo,
    logWarn = hifiLogs.logWarn,
    idleExitMs = 45000,
    keepExclusiveOnSeek: keepExclusiveOnSeekOption = false,
    crashWindowMs = 60000,
    crashLimit = 3,
    loadTimeoutMs = 20000,
    clockIntervalMs = 250,
    readFileFn = file => fsPromises.readFile(file, 'utf8'),
    ao,
} = {}) => {
    if (typeof resolveRuntime !== 'function') throw new TypeError('HiFi mpv session needs resolveRuntime');
    if (!bridge) throw new TypeError('HiFi mpv session needs a source bridge');

    const isWindows = platform === 'win32';
    let config = { ...DEFAULT_CONFIG };
    /** 已连上、在用的进程：{ child, client, exited, intentional, ... }。 */
    let proc = null;
    /** 正在拉起、还没连好 IPC 的进程；它的事件也要收（订阅后 mpv 马上推一遍初值）。 */
    let launching = null;
    let starting = null;
    /** 已发 quit、等它退出的进程。 */
    const dying = new Set();
    let disposed = false;

    /** 状态里报告的那一项；载入中就是正在载入的那一项。 */
    let current = null;
    /** loadfile append 预载的下一项。 */
    let next = null;
    /** 还没落定的载入：{ entry, settle, timer, done }。 */
    let pending = null;
    /** 被替换下来、等 mpv 放手后撤销令牌的项。 */
    const retired = new Set();
    let startedEntryId = null;
    let recentLogs = [];

    let mpv = createMpvProps();
    let track = null;
    /**
     * mpv 眼下的设置。audioDevice 是真交给 mpv 的设备（'auto'，或核对过设备表的名字），requestedDevice 是那时设置里要的那个：
     * 两者不同说明设置里的设备不在表里。
     */
    /** 独占输出连续掉帧、这次会话已经退到共享：之后照设置算出来的独占值都不再采用。 */
    let exclusiveFallback = false;
    // 新歌的输出开起来之后才把独占要回来：立刻改会撞上 mpv 收尾旧流（2026-11-19）。
    let pendingExclusiveArm = false;
    // 跳转不放弃独占（实验开关）：seek 落地后整块重建 AO，重建不成再退回共享。
    let keepExclusiveOnSeek = keepExclusiveOnSeekOption === true;
    let seekRebuildTimer = null;
    let seekRebuildGeneration = 0;
    let exclusiveRebuilds = 0;
    let exclusiveRebuildFailures = 0;
    // 2026-11-25 第二轮实验：把一次「seek 后重建」拆成可观测的阶段，失败要有明确分类，
    // 而不是像第一轮那样只看「重建之后立刻读不到 audio-out-params」。
    const SEEK_REBUILD_FORMAT_TIMEOUT_MS = 1500;
    const SEEK_REBUILD_CLOCK_SAMPLE_MS = 400;
    let seekRebuildTraceSeq = 0;
    let formatWaiter = null;
    const seekRebuildTrace = [];
    const pushSeekRebuildTrace = trace => {
        seekRebuildTrace.push(trace);
        if (seekRebuildTrace.length > 20) seekRebuildTrace.shift();
    };
    const waitForOutputFormat = timeoutMs =>
        new Promise(resolve => {
            const timer = setTimeoutFn(() => {
                formatWaiter = null;
                resolve(false);
            }, timeoutMs);
            formatWaiter = () => {
                // ao-reload 期间 mpv 会先把参数推成 null（旧流拆除）。那不是失败：
                // 只有拿到新的、非空的输出参数才算重建完成（2026-11-25 第二轮实验修正）。
                if (mpv.audioOutParams === null) return;
                clearTimeoutFn(timer);
                formatWaiter = null;
                resolve(true);
            };
        });
let sharedSwitchWaiter = null;
/** 等着的“回原生”定时器，以及这次会话已经因为拖动静默过几次（退避用）。 */
// Windows 端点主音量（百分比）：只有独占流开着的 mpv 上读得到（共享流上 ao-volume 报的是本应用的会话音量，
// 不是系统音量），所以只在独占时记。独占时按它把 mpv 的音量乘回去，两种输出模式的响度才一致；null 是还没读到。
let endpointVolumePercent = null;

    // 设置说独占、上次会话也确实是独占，但这次已经因为掉帧退过共享：别再往独占上撞。
    const outputExclusive = options => effectiveExclusive(platform, options.exclusive) && !exclusiveFallback;
    let applied = {
        requestedDevice: 'auto',
        audioDevice: 'auto',
        exclusive: outputExclusive(config),
        spdif: spdifFor(config, outputExclusive(config)),
        volume: 100,
        mute: false,
        // 记录实际下发的 af，避免重复设置；空串表示清空滤镜链。
        af: '',
    };
    // 独占该乘回 Windows 端点音量（系统音量滑块），共享交给混音器去乘；不是 Windows 就保持语义音量。
    const volumeForOutput = (exclusive, volume) => (isWindows && exclusive ? exclusiveVolumeFor(volume) : volume);
    // 把 mpv 的音量对齐到眼下这个输出该有的值：只在真的变了才发。
    const syncOutputVolume = async record => {
        const volume = volumeForOutput(applied.exclusive, volumeFor(config));
        if (volume === applied.volume) return;
        applied = { ...applied, volume };
        await runCommand(record, ['set_property', 'volume', volume]);
    };
    /**
     * 把输出要回独占。**不要**在切换前改音量：那一下共享流还在放，抬或降都听得到；等 mpv 把旧输出关掉
     * （ao-out-params 变不可用）的那一刻再换成独占该有的电平，新的独占流一开出来就是对的。
     */
    const armExclusiveOutput = async record => {
        // 要回独占：旧流报过的落地模式不作数了，等新流自己再报一次（证据不能跨流复用）。
        aoAcceptedExclusive = null;
        audioExclusiveProperty = null;
        await runCommand(record, ['set_property', 'audio-exclusive', true]);
        // 刚拿回独占的那几秒，旧流残留的 Under-run 不算雪崩。
        armUnderrunQuiet(UNDERRUN_QUIET_AFTER_LOAD_MS);
        // DoP goes back on only after the exclusive stream exists, so a DSD stream can never reach a shared mixer.
        const spdif = spdifFor(config, true);
        if (spdif !== applied.spdif) {
            if (await runCommand(record, ['set_property', 'audio-spdif', spdif])) {
                applied = { ...applied, spdif };
            }
        }
        await syncEqualizerAf(record);
    };
    /**
     * 主动读一次端点音量并对齐 mpv 音量。mpv 只在值“变化”时推 ao-volume：独占流从无到有（属性从不可用
     * 变成可用）不算一次变化，所以冷启动那次播放不会自己推上来，必须等输出真的打开后补读一次，
     * 否则第一首会按 100 一直响着播。syncOutputVolume 自己会去重，重复读不会重复下发。
     */
    const refreshEndpointVolume = async record => {
        if (!isWindows || !applied.exclusive) return;
        const percent = numberOrNull(await getProperty(record, 'ao-volume'));
        if (percent === null || percent < 0 || percent >= 100) return;
        endpointVolumePercent = percent;
        if (record !== proc) return;
        await syncOutputVolume(record);
    };
    let loopFile = false;
    let errorCode = null;
    let circuitOpen = false;
    const crashTimes = [];
    let idleTimer = null;

    let stateSeq = 0;
    let stateScheduled = false;
    let clockSeq = 0;
    let lastClockAt = Number.NEGATIVE_INFINITY;
    let clockTimer = null;
    let forcedClockReason = null;
    /** 发了 seek、还没等到它的 playback-restart：这段时间 mpv 在找位置，时钟不走。 */
    let seekPending = false;
    /** pause() 被调过几次；预载和 EOF 撞车时据此分辨暂停是用户按的还是 keep-open 加的。 */
    let pauseRequests = 0;
    /** 发过几次跳转；问 mpv 途中又跳转过的，问来的结果作废。 */
    let seekRequests = 0;

    const owns = record => record !== null && (record === proc || record === launching);
    const isPlayingEntry = () => Boolean(current && !current.failed);
    // 当前项放到了头：keep-open 停在末尾（eof-reached），或 mpv 放完它以后接上了一个正在撤下的预载项（见 handleEndFile）。
    const isAtEnd = () => mpv.eofReached || current?.movedPast === true;
    // mpv 眼下放的是不是当前项：clearNext 和换曲撞上时，它可能已经在放一个正被撤下的预载项，那一项的位置和时长不归当前项。
    const isOnCurrentEntry = () => Boolean(current?.started && current.mpvId === startedEntryId);
    // 时钟只在真出声时走：暂停、缓存见底、跳转途中都按停着报，渲染端不往前外推。
    const isClockPaused = () => !isPlayingEntry() || mpv.paused || mpv.pausedForCache || seekPending;

    const callListener = (listener, value, what) => {
        try {
            listener(value);
        } catch (error) {
            logWarn(`[HiFi] ${what} listener threw`, error);
        }
    };

    const position = () => {
        if (!current) return 0;
        if (current.started && mpv.timePos !== null) return Math.max(0, mpv.timePos);
        return current.startSec;
    };

    const deriveStatus = () => {
        if (errorCode) return 'error';
        if (!proc) return starting ? 'starting' : 'stopped';
        if (pending) return 'loading';
        if (!current || !current.loaded) return 'idle';
        if (isAtEnd() && !next) return 'ended';
        return mpv.paused ? 'paused' : 'playing';
    };

    const buildState = () => {
        const outputMode = deriveOutputMode();
        // 输出已经是独占时，降级原因就不该再挂在快照上（它描述的是「现在为什么不是独占」）。
        const fallback = outputMode === 'exclusive' ? { reason: 'none', scope: null } : outputFallback;
        return {
            status: deriveStatus(),
            processRunning: proc !== null,
            trackKey: current?.trackKey ?? null,
            songKey: current?.songKey ?? null,
            sourceKind: current?.sourceKind ?? null,
            localSourceKey: current?.localSourceKey ?? null,
            durationSec: mpv.duration,
            positionSec: position(),
            paused: isPlayingEntry() ? mpv.paused : true,
            loopFile: proc && mpv.loopFile !== null ? mpv.loopFile : loopFile,
            audioParams: mpv.audioParams,
            audioOutParams: mpv.audioOutParams,
            currentAo: mpv.currentAo,
            audioDevice: mpv.audioDevice ?? applied.audioDevice,
            exclusive: applied.exclusive,
            // 输出状态四维（M3-14 S2）：exclusive 只是配置意图；这一组才是「事实 + 证据」。
            exclusiveRequested: effectiveExclusive(platform, config.exclusive),
            outputAvailable: hasOutput(),
            outputMode,
            fallbackReason: fallback.reason,
            fallbackScope: fallback.scope,
            // 输出生命周期（M3-14 S1）：这是第几代曲目、此刻处在哪个阶段。判定逻辑读这两个字段，界面也可以拿它解释状态。
            trackGeneration,
            phase: outputPhase,
            // M3-21：output 参数曾经从有到无的次数（受控拆流不算）。这是「输出确实断过」的直接证据，不随阶段隐藏。
            ...(outputParamsLost > 0 ? { outputParamsLost } : {}),
            // 2026-12-24：被 gap / 阶段切换放弃的短 under-run episode（≥4 行才计）；只读诊断，用来确认系统提示音没被当成风暴。
            ...(ignoredUnderrunBursts > 0
                ? { ignoredUnderrunBursts, longestIgnoredUnderrunMs }
                : {}),
            // 兼容一版：老调用方读 exclusiveEstablished，语义收窄成「实际输出模式已确认为独占」。
            exclusiveEstablished: outputMode === 'exclusive',
            spdif: applied.spdif || null,
            nativeProcessing: processingFromAf(applied.af),
            audioGainDb: audioGainDbFromAf(applied.af),
            appliedAf: applied.af,
            volume: mpv.volume ?? applied.volume,
            track,
            next: next ? { trackKey: next.trackKey, songKey: next.songKey } : null,
            errorCode,
            circuitOpen,
            seq: stateSeq,
            ...(exclusiveRebuilds > 0 ? { exclusiveRebuilds } : {}),
            ...(exclusiveRebuildFailures > 0 ? { exclusiveRebuildFailures } : {}),
            ...(keepExclusiveOnSeek
                ? {
                      lastSeekRebuild: seekRebuildTrace[seekRebuildTrace.length - 1] ?? null,
                      seekRebuilds: seekRebuildTrace.slice(-10),
                  }
                : {}),
        };
    };

    const emitState = () => {
        stateScheduled = false;
        if (disposed) return;
        stateSeq += 1;
        callListener(onState, buildState(), 'state');
    };

    // 同一批 IPC 行里的多处变化合成一次推送。
    const scheduleState = () => {
        if (stateScheduled || disposed) return;
        stateScheduled = true;
        queueMicrotask(emitState);
    };

    const clearClockTimer = () => {
        if (clockTimer === null) return;
        clearTimeoutFn(clockTimer);
        clockTimer = null;
    };

    const pushClock = reason => {
        clearClockTimer();
        if (disposed) return;
        lastClockAt = now();
        clockSeq += 1;
        const fromTimePos = Boolean(current?.started) && mpv.timePos !== null && mpv.timePosAt !== null;
        callListener(onClock, {
            trackKey: current?.trackKey ?? null,
            positionSec: position(),
            paused: isClockPaused(),
            reason,
            seq: clockSeq,
            // 尾随定时器推的是窗口里最后一个 time-pos，读到它的时刻比推送早；渲染进程按这个补。
            sampledAtMs: fromTimePos ? mpv.timePosAt : lastClockAt,
        }, 'clock');
    };

    // time-pos 每帧都变：最多每 clockIntervalMs 推一次，窗口内最后一个值用尾随定时器补上；跳转后的第一个值立刻推。
    const noteTimePos = value => {
        // 当前项已经失败时 mpv 可能还在报别的项的位置（停下之前接上了预载项），不收；mpv 在放别的项时也不收。
        if (typeof value !== 'number' || !Number.isFinite(value) || !isOnCurrentEntry() || current.failed) return;
        mpv.timePos = value;
        mpv.timePosAt = now();
        // 跳转 settle 窗的出口①：位置第一次比跳转目标前进，说明供给重新接上了。
        // 这不是「跳转后 N 毫秒内不判」的时间窗，而是「落地证据到了」。
        if (outputPhase === OUTPUT_PHASE.SEEK_SETTLING && settleTargetSec !== null
            && value > settleTargetSec + SEEK_SETTLE_ADVANCE_SEC) {
            endSeekSettling('the seek position moved on');
        }
        if (forcedClockReason) {
            const reason = forcedClockReason;
            forcedClockReason = null;
            pushClock(reason);
            return;
        }
        const waitMs = lastClockAt + clockIntervalMs - now();
        if (waitMs <= 0) {
            pushClock('tick');
            return;
        }
        if (clockTimer === null) {
            clockTimer = setTimeoutFn(() => {
                clockTimer = null;
                pushClock('tick');
            }, waitMs);
        }
    };

    const clearIdleTimer = () => {
        if (idleTimer === null) return;
        clearTimeoutFn(idleTimer);
        idleTimer = null;
    };

    const hasActiveEntry = () => Boolean(pending || next || (current && current.loaded));

    // 进程开着却什么都没放：过 idleExitMs 让它退出，不在后台一直挂着。
    const armIdleTimer = () => {
        clearIdleTimer();
        if (!proc || disposed || hasActiveEntry()) return;
        idleTimer = setTimeoutFn(() => {
            idleTimer = null;
            if (!proc || hasActiveEntry()) return;
            logInfo(`[HiFi] mpv idle for ${Math.round(idleExitMs / 1000)} s, asking it to quit`);
            errorCode = null;
            void retireProcess(proc, { graceful: true });
            scheduleState();
        }, idleExitMs);
        idleTimer?.unref?.();
    };

    const revokeEntry = entry => {
        if (!entry?.token) return;
        try {
            bridge.revoke(entry.token);
        } catch (error) {
            logWarn('[HiFi] bridge revoke failed', error);
        }
        entry.token = null;
    };

    const retire = entry => {
        if (entry?.token) retired.add(entry);
    };

    const flushRetired = () => {
        for (const entry of retired) revokeEntry(entry);
        retired.clear();
    };

    const revokeAllEntries = () => {
        flushRetired();
        revokeEntry(pending?.entry);
        revokeEntry(current);
        revokeEntry(next);
    };

    const entryById = id => {
        if (typeof id !== 'number') return null;
        for (const entry of [pending?.entry, current, next]) {
            if (entry && entry.mpvId === id) return entry;
        }
        return null;
    };

    const retiredById = id => {
        for (const entry of retired) {
            if (entry.mpvId === id) return entry;
        }
        return null;
    };

    const send = (record, args) => {
        if (!record?.client) return Promise.reject(createHifiError('MPV_CRASHED', 'mpv is not running'));
        return record.client.command(args).catch(error => {
            // mpv 不回话就是卡死了：杀掉，按崩溃记一次。
            if (error?.code === 'IPC_TIMEOUT' && record === proc) {
                logWarn(`[HiFi] mpv did not answer ${args[0]}, killing it`, error);
                handleCrash(record, 'IPC_TIMEOUT', String(args[0]));
            }
            throw error;
        });
    };

    // 走带这类命令失败了只记一行：调用方是 void 接口，崩溃另有通道报。
    const runCommand = async (record, args) => {
        try {
            await send(record, args);
            return true;
        } catch (error) {
            // 退出（或崩溃后收尾）时进程先死、IPC 才关，在途命令必然以 MPV_CRASHED 失败。
            // 这不是故障：记了只会给用户一串看不懂的堆栈，跳过。
            if (record?.intentional) return false;
            logWarn(`[HiFi] mpv ${args[0]} ${args[1] ?? ''} failed`.trimEnd(), error);
            return false;
        }
    };

    /** 指定曲目/输出下的目标 af：DoP 直通的 DSD 源清空；PCM 源与解码 PCM 的 DSD 照常挂均衡器与效果链。 */
    const afFor = (configValue, spdif, entry = current, useEntryGain = false) => {
        const gain = useEntryGain && entry?.audioGain !== null && entry?.audioGain !== undefined
            ? entry.audioGain
            : configValue.audioGain;
        return spdif === 'dsd' && entry?.dsdSource === true
            ? ''
            : buildNativeAf(configValue.equalizer, configValue.effects, entry?.channels, gain);
    };

    /** 只同步 af；不碰输出属性，也不触发 ao-reload / arm。 */
    const syncEqualizerAf = async (record, useEntryGain = false) => {
        if (!record) return;
        const af = afFor(config, applied.spdif, current, useEntryGain);
        if (af === applied.af) return;
        // 只有 mpv 确认 set_property 成功后才记下，失败时保留旧值，下次还能重试。
        if (await runCommand(record, ['set_property', 'af', af])) {
            applied = { ...applied, af };
        }
    };

    const getProperty = (record, name) => send(record, ['get_property', name]).catch(() => null);

    const settleQuietly = attempt => {
        if (!attempt || attempt.done) return;
        attempt.done = true;
        clearTimeoutFn(attempt.timer);
        if (pending === attempt) pending = null;
        attempt.settle({ ok: false, errorCode: 'LOAD_FAILED', detail: 'stopped' });
    };

    const failAttempt = (attempt, code, detail, { stopPlayback = false } = {}) => {
        if (!attempt || attempt.done) return;
        attempt.done = true;
        clearTimeoutFn(attempt.timer);
        if (pending === attempt) pending = null;
        const { entry } = attempt;
        const cleanDetail = sanitizeDetail(detail);
        if (current === entry) {
            errorCode = code;
            entry.failed = true;
            if (stopPlayback && proc && entry.mpvId !== null) void runCommand(proc, ['stop']);
            // 这次载入没能把输出开起来（设备被占、格式不支持）：退回可判定状态，
            // 否则这次会话的 under-run 永远不会被看到。被顶替的那次不动阶段（新的一次载入已经在换歌窗口里）。
            setOutputPhase(OUTPUT_PHASE.NORMAL_PLAYBACK, 'the load did not bring up an output');
            // 要独占却没开起来：把归因写进快照（设备被占 / 设备没了 / 其他），作用域由错误码定。
            if (effectiveExclusive(platform, config.exclusive)) {
                noteOutputFallback(fallbackReasonForCode(code), fallbackScopeForCode(code));
            }
        }
        revokeEntry(entry);
        if (cleanDetail === 'superseded') logInfo(`[HiFi] load of ${entry.trackKey} superseded`);
        else logWarn(`[HiFi] load of ${entry.trackKey} failed (${code})${cleanDetail ? `: ${cleanDetail}` : ''}`);
        attempt.settle({ ok: false, errorCode: code, ...(cleanDetail ? { detail: cleanDetail } : {}) });
        armIdleTimer();
        scheduleState();
    };

    /**
     * 载入成功记一行，带上输出驱动。输出刚开时 current-ao 的变化常常晚于 audio-out-params 才推到，
     * 这时当场问 mpv 一次（输出已经开着，它答得上来），这一行就总是同一个样子。
     */
    const logLoaded = (record, entry, out) => {
        const write = currentAo => logInfo(`[HiFi] loaded ${entry.sourceKind} ${entry.trackKey}`
            + (out ? ` -> ${currentAo ? `${currentAo} ` : ''}${out.samplerate} Hz ${out.format} ${out.channels}` : ''));
        if (!out || mpv.currentAo || !record) {
            write(mpv.currentAo);
            return;
        }
        void getProperty(record, 'current-ao').then(value => write(stringOrNull(value) ?? (owns(record) ? mpv.currentAo : null)));
    };

    const resolveAttempt = attempt => {
        if (!attempt || attempt.done) return;
        attempt.done = true;
        clearTimeoutFn(attempt.timer);
        if (pending === attempt) pending = null;
        const { entry } = attempt;
        entry.loaded = true;
        flushRetired();
        logLoaded(proc, entry, mpv.audioOutParams);
        // 新歌起播：旧流收尾的 Under-run 不算这台机器撑不住独占。
        beginOutputVerification('the new song output is up');
        if (pendingExclusiveArm && proc) {
            pendingExclusiveArm = false;
            exclusiveFallback = false;
            applied = { ...applied, exclusive: true };
            logInfo('[HiFi] the new song takes the exclusive output back');
            setOutputPhase(OUTPUT_PHASE.OUTPUT_RECOVERY, 'taking the exclusive output back for the new song');
            void armExclusiveOutput(proc).then(() => runCommand(proc, ['ao-reload'])).then(() => {
                // 真拿回来了：之前那次降级的原因不再成立。
                clearOutputFallback();
                beginOutputVerification('the exclusive output came back for the new song');
            }).catch((error) => {
                logWarn('[HiFi] could not take the output back for the new song', error);
                // 要了独占却没拿回来：快照里记下归因，别只留在日志里。
                noteOutputFallback('unknown', 'track');
                // 没拿回来也要回到可判定状态，否则这次会话的 under-run 再也不会被看到。
                beginOutputVerification('the exclusive output was not taken back');
            });
        }
        if (entry.seekAfterLoad !== null && proc) {
            const target = entry.seekAfterLoad;
            entry.seekAfterLoad = null;
            void seekTo(proc, target);
        }
        attempt.settle({ ok: true, state: buildState() });
        scheduleState();
    };

    const noteCrash = () => {
        const at = now();
        crashTimes.push(at);
        while (crashTimes.length > 0 && at - crashTimes[0] > crashWindowMs) crashTimes.shift();
        if (!circuitOpen && crashTimes.length >= crashLimit) {
            circuitOpen = true;
            logWarn(`[HiFi] mpv failed ${crashTimes.length} times within ${Math.round(crashWindowMs / 1000)} s, HiFi stays off for this session`);
        }
    };

    const killChild = record => {
        if (record.exited || record.killSent) return;
        record.killSent = true;
        try {
            record.child.kill();
        } catch (error) {
            logWarn('[HiFi] mpv kill failed', error);
        }
    };

    const closeClient = record => {
        try {
            record.client?.close();
        } catch (error) {
            logWarn('[HiFi] mpv ipc close failed', error);
        }
    };

    // 不再用这个进程：先摘掉引用（它迟到的事件就进不来），再请它退出或直接杀掉。
    const retireProcess = (record, { graceful }) => {
        if (proc === record) {
            proc = null;
            mpv = createMpvProps();
            track = null;
            startedEntryId = null;
            forcedClockReason = null;
            seekPending = false;
            clearClockTimer();
        }
        if (launching === record) launching = null;
        record.intentional = true;
        clearIdleTimer();
        if (record.exited) {
            closeClient(record);
            return Promise.resolve();
        }
        dying.add(record);
        const exited = new Promise(resolve => record.exitWaiters.push(resolve));
        if (graceful && record.client && !record.client.isClosed()) {
            record.client.command(['quit']).catch(() => {});
            record.killTimer = setTimeoutFn(() => {
                record.killTimer = null;
                if (record.exited) return;
                logWarn('[HiFi] mpv did not quit in time, killing it');
                closeClient(record);
                killChild(record);
            }, QUIT_GRACE_MS);
        } else {
            closeClient(record);
            killChild(record);
        }
        return exited;
    };

    // mpv 不是我们让它走的却没了（进程退出、IPC 断开、命令超时）：这一曲停了，下次载入重新拉起。
    const handleCrash = (record, code, detail) => {
        if (record !== proc) return;
        const trackKey = pending?.entry.trackKey ?? current?.trackKey ?? null;
        const stderrTail = record.stderrTail.trim();
        void retireProcess(record, { graceful: false });
        const attempt = pending;
        revokeAllEntries();
        next = null;
        if (current) {
            current.loaded = false;
            current.failed = true;
        }
        errorCode = code;
        noteCrash();
        logWarn(`[HiFi] mpv went away (${code}): ${sanitizeDetail(detail)}${stderrTail ? ` | stderr: ${sanitizeDetail(stderrTail)}` : ''}`);
        if (attempt) failAttempt(attempt, code, detail);
        callListener(onError, { code, trackKey, detail: sanitizeDetail(detail), fatal: true }, 'error');
        scheduleState();
    };

    const underrunTimes = [];
    /** 被 gap / 阶段切换放弃的短 episode（≥4 行才记）诊断计数，只读，用于确认系统提示音没被误判成风暴。 */
    let ignoredUnderrunBursts = 0;
    let longestIgnoredUnderrunMs = 0;
    /** 当前未结算 episode 的真实起点/终点/行数（滑窗会裁掉老事件，诊断不能拿滑窗首尾算跨度）。 */
    let episodeStartAt = 0;
    let episodeLastAt = 0;
    let episodeLines = 0;
    const clearUnderrunEpisode = () => {
        underrunTimes.length = 0;
        episodeStartAt = 0;
        episodeLastAt = 0;
        episodeLines = 0;
    };
    const finishUnderrunEpisode = reason => {
        if (episodeLines === 0) {
            underrunTimes.length = 0;
            return;
        }
        const lines = episodeLines;
        const spanMs = Math.max(0, Math.round(episodeLastAt - episodeStartAt));
        clearUnderrunEpisode();
        if (lines < UNDERRUN_STORM_LINES) return;
        ignoredUnderrunBursts += 1;
        if (spanMs > longestIgnoredUnderrunMs) longestIgnoredUnderrunMs = spanMs;
        logInfo(`[HiFi] ignored short under-run episode (${reason}): ${lines} lines over ${spanMs} ms`);
        scheduleState();
    };
    // 跳进新位置要把输出重开一次，头几条 Under-run 是重开的代价，过一会儿自己就好。
    let underrunQuietUntil = 0;
    const armUnderrunQuiet = ms => {
        if (outputPhase === OUTPUT_PHASE.NORMAL_PLAYBACK) finishUnderrunEpisode('a quiet window was re-armed');
        else clearUnderrunEpisode();
        underrunQuietUntil = monotonicNow() + ms;
    };
    // 每首歌一个代次：显式换歌与 gapless 切换都会 +1，并顺带开一次安静窗——
    // 上一首收尾时冒出来的 Under-run 不是「这台机器撑不住独占」的证据。
    let trackGeneration = 0;
    let rearmedGeneration = -1;

    /**
     * 输出生命周期阶段（M3-14 S1）。和 trackGeneration 一起回答两个问题：事件属于哪首、此刻该不该算故障。
     * 只用阶段 + 代次表达，不动任何「什么时候 arm 独占 / 什么时候 ao-reload」的时机。
     */
    let outputPhase = OUTPUT_PHASE.NORMAL_PLAYBACK;
    /** 这个阶段属于哪个代次：换歌之后老定时器到点不许推进新曲的阶段。 */
    let phaseGeneration = 0;
    let phaseAdvanceTimer = null;
    /** 新流的 playback-restart 到达时属于哪个代次（-1 = 还没到）。 */
    let restartGeneration = -1;
    /** 这一代是不是由无缝切歌开始的（同格式换曲不推 audio-out-params，阶段要靠 playback-restart 推进）。 */
    let gaplessGeneration = -1;

    /**
     * 跳转的 settle 窗（M3-21）：seek 发出去之后输出还在，供给正在重排，这段时间的 under-run 是预期瞬态。
     * 离场三选一：位置第一次前进 / audio-out-params 刷新 / 上限到；离场回到进入前的阶段并清空计数窗。
     * 上限是「这个阶段能有多长」，不是「跳转后 N 毫秒内不判」的时间窗屏蔽。
     */
    let settleResumePhase = OUTPUT_PHASE.NORMAL_PLAYBACK;
    let settleTargetSec = null;
    let settleTimer = null;
    /** 暂停前处在哪个阶段：PAUSED 是用户静音、不是故障，恢复播放时把判定交还给它。 */
    let pausedResumePhase = OUTPUT_PHASE.NORMAL_PLAYBACK;
    /** SEEK_SETTLING / PAUSED 下的 under-run 计数：只用来限流日志，不参与雪崩判定。 */
    let heldDownUnderruns = 0;
    /** 上一次写「holding the under-run net down」的时间：同一条日志按时间限流，不按次数。 */
    let lastHeldDownLogAt = 0;
    /** audio-out-params 从有到无的次数：输出确实断过的证据（计划书 §二 outputParamsLost）。 */
    let outputParamsLost = 0;

    const clearSettleTimer = () => {
        if (settleTimer !== null) {
            clearTimeoutFn(settleTimer);
            settleTimer = null;
        }
    };

    /** 阶段切换/停机时清空 under-run 计数窗：旧计数不能带到下一个阶段或下一次播放。 */
    const resetUnderrunWindow = reason => {
        if (outputPhase === OUTPUT_PHASE.NORMAL_PLAYBACK) finishUnderrunEpisode(reason);
        else clearUnderrunEpisode();
        heldDownUnderruns = 0;
        lastHeldDownLogAt = 0;
    };

    /** 阶段恢复目标：过渡阶段自己不能再当恢复目标（失效则回正常播放），其余原样保留。 */
    const resumePhaseFor = phase => (phase === OUTPUT_PHASE.SEEK_SETTLING || phase === OUTPUT_PHASE.OUTPUT_RECOVERY
        ? OUTPUT_PHASE.NORMAL_PLAYBACK
        : phase);

    /** 切到另一个阶段；同一阶段不重复记日志。日志用英文短句，排查时看得出事件是在哪个阶段被丢掉的。 */
    const setOutputPhase = (next, reason) => {
        if (outputPhase === next) return;
        const from = outputPhase;
        // 离开「安全网挂起」的阶段：settle 定时器作废；任何阶段切换都清掉计数窗，别把旧计数带到下一个阶段。
        if (from === OUTPUT_PHASE.SEEK_SETTLING) clearSettleTimer();
        resetUnderrunWindow(`phase change ${from} -> ${next}`);
        outputPhase = next;
        phaseGeneration = trackGeneration;
        logInfo(`[HiFi] output phase ${from} -> ${next} (${reason})`);
        scheduleState();
    };

    /** 安静窗过去、且新流的 playback-restart 也到了，验证期才算结束：这两条都是「新输出真的在出声」的旁证。 */
    const maybeAdvanceVerification = () => {
        if (outputPhase !== OUTPUT_PHASE.VERIFYING_NEW_OUTPUT) return;
        if (phaseGeneration !== trackGeneration) return;
        if (monotonicNow() < underrunQuietUntil) return;
        if (restartGeneration !== trackGeneration) return;
        setOutputPhase(
            exclusiveFallback ? OUTPUT_PHASE.SHARED_FALLBACK : OUTPUT_PHASE.NORMAL_PLAYBACK,
            'the new output stayed quiet',
        );
    };

    /**
     * 新输出建立之后的验证期：从现在起重新统计 under-run，安静窗过去之前一律不算雪崩。
     * 定时器带回代次，换歌后到点的那次直接作废（旧代次的事件不参与新曲判定）。
     */
    const schedulePhaseAdvance = ms => {
        const generation = trackGeneration;
        if (phaseAdvanceTimer !== null) clearTimeoutFn(phaseAdvanceTimer);
        phaseAdvanceTimer = setTimeoutFn(() => {
            phaseAdvanceTimer = null;
            if (generation !== trackGeneration) return;
            maybeAdvanceVerification();
            // 定时器和性能时钟不是同一个源：偶尔早零点几毫秒触发，安静窗还没真正走完。
            // 此时不能干等下一次换歌，否则验证阶段会一直挂着，必须按剩余时间补一次定时。
            if (outputPhase === OUTPUT_PHASE.VERIFYING_NEW_OUTPUT && phaseGeneration === trackGeneration) {
                const remaining = underrunQuietUntil - monotonicNow();
                if (remaining > 0) schedulePhaseAdvance(remaining);
            }
        }, ms);
    };

    /** 新流（换歌、回独占、重建、换设备）起来了：进入验证期，风暴统计从这里重新开始。 */
    const beginOutputVerification = reason => {
        setOutputPhase(OUTPUT_PHASE.VERIFYING_NEW_OUTPUT, reason);
        armUnderrunQuiet(UNDERRUN_QUIET_AFTER_LOAD_MS);
        schedulePhaseAdvance(UNDERRUN_QUIET_AFTER_LOAD_MS);
    };

    const beginTrackGeneration = () => {
        trackGeneration += 1;
        // 新代次一开始，上一代的事件就不再计入；代次变了，等着的阶段推进也作废。
        phaseGeneration = trackGeneration;
        restartGeneration = -1;
        armUnderrunQuiet(UNDERRUN_QUIET_AFTER_LOAD_MS);
        return trackGeneration;
    };

    /** 回到验证期时把推进定时器补上：seek / 暂停把验证期的定时器挂住过，不能卡在 VERIFYING 里不出来。 */
    const rearmVerificationAdvance = () => {
        if (outputPhase !== OUTPUT_PHASE.VERIFYING_NEW_OUTPUT) return;
        maybeAdvanceVerification();
        if (outputPhase !== OUTPUT_PHASE.VERIFYING_NEW_OUTPUT) return;
        schedulePhaseAdvance(Math.max(0, underrunQuietUntil - monotonicNow()));
    };

    /** 离开 settle 窗：回到进入前的阶段（失效则回正常播放），计数窗由 setOutputPhase 负责清空。 */
    const endSeekSettling = reason => {
        if (outputPhase !== OUTPUT_PHASE.SEEK_SETTLING) {
            clearSettleTimer();
            return;
        }
        settleTargetSec = null;
        setOutputPhase(resumePhaseFor(settleResumePhase), reason);
        settleResumePhase = OUTPUT_PHASE.NORMAL_PLAYBACK;
        rearmVerificationAdvance();
    };

    /** seek 已经发出去、输出还活着：进入 settle 窗。窗口内 under-run 照常计数/写日志，但不触发风暴降级。 */
    const beginSeekSettling = target => {
        // 已经暂停：PAUSED 是更强、无上限的挂起（用户静音），不需要再叠一层有上限的 settle。
        if (outputPhase === OUTPUT_PHASE.PAUSED) return;
        // 连着拖时保持最初进入 settle 前的阶段：恢复目标不该是 SEEK_SETTLING 自己。
        if (outputPhase !== OUTPUT_PHASE.SEEK_SETTLING) settleResumePhase = outputPhase;
        settleTargetSec = target;
        clearSettleTimer();
        settleTimer = setTimeoutFn(() => {
            settleTimer = null;
            endSeekSettling('the seek settle window ran out');
        }, SEEK_SETTLE_CAP_MS);
        setOutputPhase(OUTPUT_PHASE.SEEK_SETTLING, `seeking to ${target}s`);
    };

    // ---- 输出状态四维（M3-14 S2）----
    /** AO 自己报的落地模式：'Accepted as … (exclusive)' 为 true，同一行没有 (exclusive) 为 false；null = 还没看到。 */
    let aoAcceptedExclusive = null;
    /** 观测到的 mpv audio-exclusive 属性；null = 还没推上来。 */
    let audioExclusiveProperty = null;
    /** 最近一次降级：原因 + 作用域（'none' + null 表示没有降级）。恢复策略和界面都读这一份。 */
    let outputFallback = { reason: 'none', scope: null };

    /** 记录一次降级（原因 + 作用域）并写一行日志：事后按 reason/scope 归因，不靠猜。 */
    const noteOutputFallback = (reason, scope) => {
        if (outputFallback.reason === reason && outputFallback.scope === scope) return;
        outputFallback = { reason, scope };
        logInfo(`[HiFi] output fallback: ${reason} (scope: ${scope})`);
        scheduleState();
    };

    const clearOutputFallback = () => {
        if (outputFallback.reason === 'none' && outputFallback.scope === null) return;
        outputFallback = { reason: 'none', scope: null };
        scheduleState();
    };

    /** 这一路真的能出声：有进程、有输出格式、没有错误码。 */
    const hasOutput = () => proc !== null && mpv.audioOutParams !== null && errorCode === null;

    /**
     * audio-out-params 从有到无（M3-21）：输出确实断过的直接证据，任何阶段都不许被遮住。
     * 受控拆流（换歌、重建、退共享）期间 null 是预期中间态，只在该有输出的阶段（正常播放/跳转 settle/暂停）记账。
     */
    const noteOutputParamsLost = () => {
        if (outputPhase !== OUTPUT_PHASE.NORMAL_PLAYBACK && outputPhase !== OUTPUT_PHASE.SEEK_SETTLING
            && outputPhase !== OUTPUT_PHASE.PAUSED) return;
        outputParamsLost += 1;
        scheduleState();
        const where = outputPhase === OUTPUT_PHASE.PAUSED ? 'while paused' : `while ${outputPhase}`;
        logWarn(`[HiFi] the output parameters disappeared ${where}; recording the loss`);
        // 归因照记：暂停遮住的是 under-run 判定，不是「输出没了」这件事本身。
        noteOutputFallback('output-params-lost', 'track');
    };

    /**
     * 实际输出模式（只按证据判，绝不用 applied 推）：
     * ① 输出开着、AO 日志报过 Accepted as … (exclusive|shared) —— 最强证据；
     * ② 输出开着、mpv 的 audio-exclusive 属性为 true —— 配置确实生效，但还不等于独占流建立成功；
     * ③ 输出开着 —— 只证明有输出格式：没要独占就是 shared，要了独占也只能是 unknown；
     * ④ 没有输出或都没看到 —— unknown。宁可 unknown，不为了界面好看硬判独占。
     */
    const deriveOutputMode = () => {
        if (!hasOutput()) return 'unknown';
        if (aoAcceptedExclusive !== null) return aoAcceptedExclusive ? 'exclusive' : 'shared';
        if (audioExclusiveProperty === true && !exclusiveFallback) return 'exclusive';
        // 属性明确为 false，或本会话已经主动退共享：都是 shared 的直接事实（不是从配置意图推的）。
        if (audioExclusiveProperty === false || exclusiveFallback) return 'shared';
        return effectiveExclusive(platform, config.exclusive) ? 'unknown' : 'shared';
    };

    /** 错误码 → fallbackReason（S2 的取值域）；只用来归因，不改变任何重试/降级时机。 */
    const fallbackReasonForCode = code => {
        switch (code) {
        case 'DEVICE_BUSY':
            return 'device-busy';
        case 'DEVICE_UNAVAILABLE':
        case 'DEVICE_LOST':
            return 'device-lost';
        default:
            return 'unknown';
        }
    };

    /** 错误码 → fallbackScope：设备类错误归设备（要冷却、不能每曲重试），其余归当前曲。 */
    const fallbackScopeForCode = code => {
        switch (code) {
        case 'DEVICE_BUSY':
        case 'DEVICE_UNAVAILABLE':
        case 'DEVICE_LOST':
            return 'device';
        default:
            return 'track';
        }
    };

    /** AO 日志里那行 Accepted as：独占/共享落地模式的直接证据（见 docs/plans/hifi-output-lifecycle.md 二）。 */
    const AO_ACCEPTED_LINE = /Accepted as\b/i;
    const AO_EXCLUSIVE_SUFFIX = /\(exclusive\)\s*$/i;

    const noteAoAcceptance = line => {
        if (!AO_ACCEPTED_LINE.test(line.text)) return;
        const exclusiveNow = AO_EXCLUSIVE_SUFFIX.test(line.text);
        if (aoAcceptedExclusive === exclusiveNow) return;
        aoAcceptedExclusive = exclusiveNow;
        logInfo(`[HiFi] the ao reports ${exclusiveNow ? 'exclusive' : 'shared'} output (${line.prefix})`);
        scheduleState();
    };

    /**
     * 独占输出掉进 under-run 雪崩：换重载式跳转之后理论上不该再出现，真出现说明这台机器的独占输出
     * 就是撑不住，这次会话退到共享输出（徽标随之改成非原生直连）。共享模式不报 Under-run。
     */
    const noteUnderrun = line => {
        if (!applied.exclusive || !line.text.includes('Under-run')) return;
        // 代次得对上，避免上一代留下来的一条事件被算到新曲头上。
        if (phaseGeneration !== trackGeneration) return;
        const now = monotonicNow();
        // M3-21：跳转 settle 窗与暂停期的 under-run 是预期瞬态（供给在重排 / 用户静音），
        // 仍然计数、写限流日志（这证明输出确实在掉帧，只是不归因给设备），但不触发降级风暴判定。
        // 离开这两个阶段时 setOutputPhase 会清空计数窗。
        if (outputPhase === OUTPUT_PHASE.SEEK_SETTLING || outputPhase === OUTPUT_PHASE.PAUSED) {
            underrunTimes.push(now);
            while (underrunTimes.length > 0 && now - underrunTimes[0] > HELD_DOWN_WINDOW_MS) underrunTimes.shift();
            heldDownUnderruns += 1;
            // 暂停/落定期的 under-run 按毫秒级持续到来，「每 5 条记一次」实测一天写 4.3 万行，
            // 把 folia.log 冲到 8 MB 一轮。改成时间限流：窗口内第一条 + 之后每 30 秒一条。
            if (heldDownUnderruns === 1 || now - lastHeldDownLogAt >= HELD_DOWN_LOG_INTERVAL_MS) {
                lastHeldDownLogAt = now;
                logWarn(`[HiFi] under-run while ${outputPhase} (${line.prefix}: ${sanitizeDetail(line.text)}); holding the under-run net down`);
            }
            return;
        }
        // 雪崩判定只认「正常播放」：换歌、换输出、受控重建、退共享这些过渡阶段的 under-run 一律不计入。
        if (outputPhase !== OUTPUT_PHASE.NORMAL_PLAYBACK) return;
        if (now < underrunQuietUntil) return;
        // 中间断开超过 episode 间隔（例如系统提示音放完、mpv 接回来一段时间后又出现另一波）
        // 就结束旧 episode（足够长时记一行诊断），从这一条重新计时，不把两段短暂抢占拼成一次雪崩。
        if (underrunTimes.length > 0 && now - underrunTimes[underrunTimes.length - 1] > UNDERRUN_EPISODE_GAP_MS) {
            finishUnderrunEpisode('a gap in the under-run events');
        }
        if (episodeLines === 0) episodeStartAt = now;
        episodeLines += 1;
        episodeLastAt = now;
        underrunTimes.push(now);
        while (underrunTimes.length > 0 && now - underrunTimes[0] > UNDERRUN_SUSTAINED_MS) underrunTimes.shift();
        // 重开输出或短暂被系统提示音抢占时会连着报几条然后自己好；只有（连续报满 3 秒 + 最近 500ms
        // 内仍保持至少 4 条的密度），才说明这台机器的独占撑不住、不会自己恢复。
        if (now - episodeStartAt < UNDERRUN_SUSTAINED_MS) return;
        let recentLines = 0;
        for (const at of underrunTimes) if (now - at <= UNDERRUN_RECENT_WINDOW_MS) recentLines += 1;
        if (recentLines < UNDERRUN_STORM_LINES) return;
        clearUnderrunEpisode();
        exclusiveFallback = true;
        applied = { ...applied, exclusive: false };
        logWarn(`[HiFi] the exclusive output keeps falling behind (${line.prefix}: ${sanitizeDetail(line.text)}); switching this session to shared output`);
        setOutputPhase(OUTPUT_PHASE.SHARED_FALLBACK, 'the exclusive output could not keep up');
        // 这次退共享是会话级的：AO 之前报的独占证据作废，原因与作用域记进快照，界面和恢复策略都读它。
        aoAcceptedExclusive = null;
        audioExclusiveProperty = null;
        noteOutputFallback('under-run-storm', 'session');
        void runCommand(proc, ['set_property', 'audio-exclusive', false]);
        void runCommand(proc, ['ao-reload']);
        // 掉到共享之后独占乘进去的端点音量要让位给混音器：把 mpv 还原成语义音量。
        applied = { ...applied, volume: volumeFor(config) };
        void runCommand(proc, ['set_property', 'volume', volumeFor(config)]);
        scheduleState();
        // 2026-11-19: 不再自动回独占；回独占要重开 WASAPI，会听到半秒暂停。
    };

    const noteLog = message => {
        const line = {
            prefix: typeof message.prefix === 'string' ? message.prefix : '',
            level: message.level,
            text: typeof message.text === 'string' ? message.text.trim() : '',
        };
        // AO 的 Accepted as 是 verbose 级：先取这条输出证据，再按失败级别过滤（下面 recentLogs 只收 warn/error/fatal）。
        noteAoAcceptance(line);
        if (!FAILURE_LOG_LEVELS.has(message.level)) return;
        recentLogs.push(line);
        if (recentLogs.length > RECENT_LOG_LIMIT) recentLogs.shift();
        if (line.level !== 'warn') logWarn(`[HiFi] mpv ${line.prefix}: ${sanitizeDetail(line.text)}`);
        noteUnderrun(line);
        noteDeviceLost(line);
        if (isOutputStreamLost(line)) noteOutputStreamLost(line);
    };

    /**
     * PipeWire / PulseAudio 的流连不上输出（别的流独占着节点、节点没了）：mpv 不报错，丢着帧快进到结尾再报放完。
     * 不等那个假的“放完”，这一首当场按 DEVICE_BUSY 失败：还在载入的让载入失败，已经在放的按中途出错报给渲染端回落。
     */
    const noteOutputStreamLost = line => {
        const detail = `${line.prefix}: ${line.text}`;
        if (pending && pending.entry === current && current.started) {
            failAttempt(pending, 'DEVICE_BUSY', detail, { stopPlayback: true });
            return;
        }
        if (current?.loaded && !current.failed && isOnCurrentEntry()) failPlayingEntry(current, 'DEVICE_BUSY', detail);
    };

    /** Windows 上拔掉设备、驱动重启：WASAPI 把端点判失效，mpv 报 DEVICE_INVALIDATED 之类的错。 */
    const DEVICE_LOST_LINE = /AUDCLNT_E_DEVICE_INVALIDATED|DEVICE_INVALIDATED|device has been removed|Failed to initialize the audio device/i;
    let deviceReconnectAt = 0;

    const noteDeviceLost = line => {
        if (!DEVICE_LOST_LINE.test(`${line.prefix} ${line.text}`)) return;
        const now = Date.now();
        if (now - deviceReconnectAt < DEVICE_LOST_RECONNECT_COOLDOWN_MS) return;
        deviceReconnectAt = now;
        logWarn(`[HiFi] the output device went away (${line.prefix}: ${sanitizeDetail(line.text)}); picking a device and reopening the output`);
        // 设备级降级：作用域是设备，恢复策略要按冷却时间而不是每曲重试（见 outputRecovery）。
        noteOutputFallback('device-lost', 'device');
        void reconnectOutput(proc);
    };

    /**
     * 设备没了：忘掉那个已经消失的具体设备、按设备表重新挑一个（多半是 auto），再把输出重开在
     * 当前位置上。重开走的是重载式跳转，独占模式下也不会再触发 under-run。
     */
    const reconnectOutput = async record => {
        if (!record || record !== proc) return;
        setOutputPhase(OUTPUT_PHASE.OUTPUT_RECOVERY, 'the output device went away; reopening the output');
        applied = { ...applied, requestedDevice: null, audioDevice: 'auto' };
        try {
            await applyConfig(record);
        } catch (error) {
            logWarn('[HiFi] could not pick a device after the old one went away', error);
        }
        if (proc !== record) return;
        await runCommand(record, ['ao-reload']);
        if (proc === record && current?.loaded) await seekTo(record, position());
        // 换到别的设备重新出声了：走验证期，新输出建立过程中的 under-run 不算这台设备不行。
        if (outputPhase === OUTPUT_PHASE.OUTPUT_RECOVERY) {
            beginOutputVerification('the output was reopened on another device');
        }
    };

    const startEntry = entry => {
        const generation = beginTrackGeneration();
        const gapless = entry === next;
        // 代次一换，上一代的事件（旧流收尾的 under-run）就不再参与故障判定；阶段先进换歌窗口。
        setOutputPhase(OUTPUT_PHASE.TRACK_SWITCHING, gapless ? 'gapless switch' : 'new song started');
        if (gapless) {
            // 无缝接上了预载的那一首：它成为当前项，上一首的令牌等会儿撤销。
            if (current && current !== entry) retire(current);
            current = entry;
            next = null;
            entry.loaded = true;
            errorCode = null;
            // 时长还是上一首的：这一首的随 file-loaded 推来，没推（两首一样长时 mpv 可能不推）就由 refreshFormat 读。
            mpv.duration = null;
            logInfo(`[HiFi] gapless switch to ${entry.trackKey}`);
            gaplessGeneration = generation;
            // 预载时按预载项的音频增益排好了 af；接上时也按它同步，别被当前这首的增益覆盖。
            if (proc) void syncEqualizerAf(proc, true);
        }
        entry.started = true;
        mpv.timePos = null;
        mpv.timePosAt = null;
        mpv.eofReached = false;
        seekPending = false;
        track = null;
        flushRetired();
        if (entry.loaded) pushClock('load');
        // gapless 切换不经过 load → arm：配置要独占、眼下却留在共享时，在这里补一次受控恢复。
        // 每代次只试一次；失败就留在共享并把原因记下来，避免新曲一开始就反复拆建输出。
        if (gapless && proc && rearmedGeneration !== generation
            && effectiveExclusive(platform, config.exclusive)
            && (!applied.exclusive || exclusiveFallback)) {
            rearmedGeneration = generation;
            const record = proc;
            exclusiveFallback = false;
            applied = { ...applied, exclusive: true };
            logInfo('[HiFi] the gapless switch takes the exclusive output back');
            setOutputPhase(OUTPUT_PHASE.OUTPUT_RECOVERY, 'taking the exclusive output back after the gapless switch');
            void armExclusiveOutput(record)
                .then(() => runCommand(record, ['ao-reload']))
                .then(() => {
                    clearOutputFallback();
                    beginOutputVerification('the exclusive output came back after the gapless switch');
                })
                .catch(error => {
                    exclusiveFallback = true;
                    applied = { ...applied, exclusive: false };
                    logWarn('[HiFi] could not take the exclusive output back after the gapless switch', error);
                    noteOutputFallback('unknown', 'track');
                    setOutputPhase(OUTPUT_PHASE.SHARED_FALLBACK, 'could not take the exclusive output back');
                    scheduleState();
                });
        }
        scheduleState();
    };

    const refreshTrack = (record, entry) => {
        void getProperty(record, 'track-list').then(list => {
            if (!owns(record) || current !== entry) return;
            track = toTrackInfo(list);
            scheduleState();
        });
    };

    // 同格式换曲时 mpv 不重开输出，audio-out-params 不会再推一次：开始播放时主动读一遍，读到非空就算载入成功。
    // 时长一起读：无缝换曲时两首一样长，duration 不会再推。
    const refreshFormat = (record, entry) => {
        void Promise.all([getProperty(record, 'audio-params'), getProperty(record, 'audio-out-params'), getProperty(record, 'duration')])
            .then(([params, outParams, duration]) => {
                if (!owns(record) || current !== entry) return;
                mpv.audioParams = toAudioParams(params);
                mpv.audioOutParams = toAudioParams(outParams);
                if (numberOrNull(duration) !== null) mpv.duration = numberOrNull(duration);
                scheduleState();
                if (mpv.audioOutParams && pending?.entry === entry && entry.started) resolveAttempt(pending);
            });
    };

    // 已经在放的那一首中途出错（源断了、输出设备没了）：报给渲染端回落。预载的下一首也不接着放，
    // 渲染端会把这一首换到 Web 重放；mpv 停下，keep-open 留着的输出（独占的设备）随之放开。
    const failPlayingEntry = (entry, code, detail) => {
        entry.loaded = false;
        entry.failed = true;
        errorCode = code;
        seekPending = false;
        revokeEntry(entry);
        if (next) {
            retire(next);
            next = null;
        }
        if (proc) void runCommand(proc, ['stop']);
        logWarn(`[HiFi] ${entry.trackKey} stopped with an error (${code}): ${sanitizeDetail(detail)}`);
        // 这一首已经停了：先收掉尚未结算的 under-run episode，阶段回到可判定状态（设备恢复走自己的恢复阶段），不再用「换歌窗口」挡故障。
        resetUnderrunWindow('playback stopped with an error');
        setOutputPhase(OUTPUT_PHASE.NORMAL_PLAYBACK, 'playback stopped with an error');
        if (effectiveExclusive(platform, config.exclusive)) {
            noteOutputFallback(fallbackReasonForCode(code), fallbackScopeForCode(code));
        }
        callListener(onError, { code, trackKey: entry.trackKey, detail: sanitizeDetail(detail), fatal: true }, 'error');
        armIdleTimer();
        scheduleState();
    };

    // mpv 读到截断的流（来源桥断了连接，ffmpeg 重连几次后放弃）只会报放完：桥记着这个源的错，
    // 位置又明显没到时长（或时长不知道），就是源中途断了。返回桥记的码，正常放完时为 null。
    const sourceBrokeEarly = entry => {
        const code = entry.token ? bridge.getSourceError(entry.token) : null;
        if (!code) return null;
        if (mpv.duration !== null && position() >= mpv.duration - END_TOLERANCE_SEC) return null;
        return code;
    };

    const handleEndFile = message => {
        const id = message.playlist_entry_id;
        const retiredEntry = retiredById(id);
        if (retiredEntry) {
            retired.delete(retiredEntry);
            revokeEntry(retiredEntry);
            return;
        }
        const entry = entryById(id);
        if (!entry) return;
        if (message.reason === 'redirect' && pending?.entry === entry) {
            failAttempt(pending, 'FORMAT_UNSUPPORTED', 'redirect', { stopPlayback: true });
            return;
        }
        if (message.reason === 'eof') {
            // 后面排着预载项时 keep-open 不起作用，放完的那一首报 end-file eof 而不是 eof-reached。
            if (entry !== current || !entry.loaded || entry.failed) return;
            const code = sourceBrokeEarly(entry);
            if (code) {
                failPlayingEntry(entry, code, 'source ended early');
                return;
            }
            // 没有预载项却报了 eof：clearNext 正在撤的那一项没来得及删掉，mpv 已经接上了它（随后被删掉，mpv 停下）。
            // 当前这首就是放完了，按 ended 报，渲染端照常换下一首；不然状态会一直停在“在放”。
            if (!next) {
                entry.movedPast = true;
                logInfo(`[HiFi] ${entry.trackKey} reached the end while its queued song was being removed`);
                scheduleState();
            }
            return;
        }
        if (message.reason !== 'error') return;
        const sourceError = entry.token ? bridge.getSourceError(entry.token) : null;
        const code = classifyEndFile({ reason: message.reason, fileError: message.file_error }, recentLogs, sourceError);
        const detail = typeof message.file_error === 'string' ? message.file_error : 'error';
        if (pending?.entry === entry) {
            failAttempt(pending, code, detail);
            return;
        }
        if (entry === next) {
            logWarn(`[HiFi] queued ${entry.trackKey} failed before it started (${code})`);
            revokeEntry(entry);
            next = null;
            scheduleState();
            return;
        }
        if (entry.failed) return;
        failPlayingEntry(entry, code, detail);
    };

    const handleEvent = (record, message) => {
        if (message.event === 'audio-reconfig' && sharedSwitchWaiter !== null) sharedSwitchWaiter();
        if (!owns(record)) return;
        switch (message.event) {
        case 'log-message':
            noteLog(message);
            break;
        case 'audio-reconfig':
            // 输出重开（换格式或设备）：独占时端点音量可能跟着设备变了，再读一次；共享时不读（读到的是会话音量）。
            if (isWindows && applied.exclusive) void refreshEndpointVolume(record);
            break;
        case 'start-file': {
            startedEntryId = typeof message.playlist_entry_id === 'number' ? message.playlist_entry_id : null;
            const entry = entryById(startedEntryId);
            if (entry) startEntry(entry);
            break;
        }
        case 'end-file':
            handleEndFile(message);
            break;
        case 'file-loaded':
            if (current?.started && current.mpvId === startedEntryId) refreshTrack(record, current);
            break;
        case 'playback-restart':
            if (current?.started && current.mpvId === startedEntryId) {
                // 新流的第二次旁证：playback-restart 到了，验证期才允许结束（还需安静窗过去）。
                restartGeneration = trackGeneration;
                // 无缝换曲的「同格式」情况：mpv 不重开输出，audio-out-params 不会再推第二次（属性值不变不推事件），
                // 于是上面那条 audio-out-params 的推进永远不会发生，阶段会卡在 TRACK_SWITCHING、under-run 安全网整首失效。
                // 只对「这一代是 gapless 起的」补推进：正常换歌仍等格式事件，别抢在载入落定之前改阶段。
                if (outputPhase === OUTPUT_PHASE.TRACK_SWITCHING && gaplessGeneration === trackGeneration
                    && phaseGeneration === trackGeneration) {
                    beginOutputVerification('the new output is playing');
                }
                maybeAdvanceVerification();
                forcedClockReason = current.restarted ? 'seek' : 'load';
                current.restarted = true;
                const landedTrace = seekRebuildTrace[seekRebuildTrace.length - 1];
                if (seekPending && landedTrace && landedTrace.landedAtMs === null) landedTrace.landedAtMs = Date.now();
                if (seekPending) {
                    // 我们发的跳转落定了：立刻推一次让时钟接着走（跳转时推的那次是停着的）。
                    seekPending = false;
                    forcedClockReason = null;
                    pushClock(isClockPaused() ? 'seek' : 'resume');
                }
                refreshFormat(record, current);
            }
            break;
        case 'idle':
            scheduleState();
            break;
        default:
            break;
        }
    };

    // keep-open 停在了当前项的末尾（mpv.eofReached 已经置上）。
    const noteEofReached = () => {
        seekPending = false;
        // 排着预载项时 keep-open 本不会停在末尾：说明 append 晚于 EOF 才到 mpv，它接上时会停在暂停里。
        if (next && !next.started) next.queuedAfterEof = true;
        if (!current?.loaded || current.failed) return;
        const code = sourceBrokeEarly(current);
        if (code) {
            failPlayingEntry(current, code, 'source ended early');
            return;
        }
        if (!next) logInfo(`[HiFi] ${current.trackKey} reached the end`);
    };

    /**
     * mpv 停回了暂停：可能是 keep-open 停在了末尾。暂停着载入到末尾再放开时 mpv 马上又停下，却不推 eof-reached，
     * 状态会一直是“暂停”。问它一次，真到了头就按放完报，渲染端照常换下一首或停下。
     */
    const checkPausedAtEnd = record => {
        const entry = current;
        if (!entry?.loaded || entry.failed || next || mpv.eofReached || !isOnCurrentEntry()) return;
        const seeksBefore = seekRequests;
        void getProperty(record, 'eof-reached').then(value => {
            if (value !== true || proc !== record || current !== entry || entry.failed || next) return;
            if (mpv.eofReached || !mpv.paused || seekRequests !== seeksBefore) return;
            mpv.eofReached = true;
            noteEofReached();
            scheduleState();
        });
    };

    const handlePropertyChange = (record, name, value) => {
        if (!owns(record)) return;
        switch (name) {
        case 'time-pos':
            noteTimePos(value);
            return;
        case 'pause': {
            const paused = value === true;
            if (paused === mpv.paused) return;
            mpv.paused = paused;
            if (current?.started) pushClock(paused ? 'pause' : 'resume');
            if (paused) checkPausedAtEnd(record);
            break;
        }
        case 'paused-for-cache': {
            // 缓存见底只停时钟，不算暂停（像 <audio> 的 waiting，paused 不变），状态里也不体现。
            const buffering = value === true;
            if (buffering === mpv.pausedForCache) return;
            mpv.pausedForCache = buffering;
            if (current?.started) pushClock('tick');
            return;
        }
        case 'duration':
            // 正被撤下的预载项（mpv 已经接上了它）的时长不归当前项。
            if (current?.movedPast && !isOnCurrentEntry()) return;
            mpv.duration = numberOrNull(value);
            break;
        case 'eof-reached':
            mpv.eofReached = value === true;
            if (mpv.eofReached) noteEofReached();
            break;
        case 'audio-params':
            mpv.audioParams = toAudioParams(value);
            break;
        case 'audio-out-params': {
            const previousOutParams = mpv.audioOutParams;
            mpv.audioOutParams = toAudioParams(value);
            // 输出参数从有到无：记 outputParamsLost，归因不受当前阶段（含 PAUSED）影响。
            if (previousOutParams !== null && mpv.audioOutParams === null) noteOutputParamsLost();
            // 跳转 settle 窗内格式重新报上来 = 输出重排完成，可以离开 settle 了。
            if (outputPhase === OUTPUT_PHASE.SEEK_SETTLING && mpv.audioOutParams !== null) {
                endSeekSettling('the seek settled');
            }
            // 换歌窗口里新流的格式到了（无缝接播不经过载入落定）：从这一刻起进入验证期。
            if (outputPhase === OUTPUT_PHASE.TRACK_SWITCHING && mpv.audioOutParams && current?.loaded
                && pending?.entry !== current) {
                beginOutputVerification('the new output format arrived');
            }
            if (formatWaiter !== null) formatWaiter();
            // 开了新的输出（换了格式或设备），说明这一项的声音出来了。
            if (mpv.audioOutParams && pending?.entry.started && pending.entry === current) resolveAttempt(pending);
            if (isWindows && applied.exclusive) {
                // 独占流正在关（属性变不可用）：此刻没人听，先把音量换成补偿后的值，新的独占流一开就是对的电平。
                // 独占流刚打开：mpv 不会为 ao-volume“从不可用变可用”推一次，补读一次端点音量（冷启动靠这一步）。
                if (mpv.audioOutParams === null) void syncOutputVolume(record);
                else void refreshEndpointVolume(record);
            }
            break;
        }
        case 'audio-exclusive':
            // 配置是否生效的弱证据：true 只说明 mpv 按独占在开输出，不等于独占流真的建立了（那要 AO 日志/格式）。
            audioExclusiveProperty = value === true;
            break;
        case 'current-ao':
            mpv.currentAo = stringOrNull(value);
            break;
        case 'audio-device':
            mpv.audioDevice = stringOrNull(value);
            break;
        case 'ao-volume': {
            // 独占流上 ao-volume 就是 Windows 端点主音量；共享流上它报的是本应用的会话音量（通常 100），
            // 拿它算补偿会把共享的音量重复算一遍，所以只在独占时记。它变了说明用户动了 Windows 音量：当场跟上。
            if (!isWindows || !applied.exclusive) break;
            const percent = numberOrNull(value);
            if (percent === null || percent === endpointVolumePercent) break;
            endpointVolumePercent = percent;
            void syncOutputVolume(record);
            break;
        }
        case 'volume':
            mpv.volume = numberOrNull(value);
            break;
        case 'loop-file':
            mpv.loopFile = isLoopFileOn(value);
            break;
        case 'playlist-pos':
            mpv.playlistPos = numberOrNull(value) ?? -1;
            return;
        case 'playlist-count':
            mpv.playlistCount = numberOrNull(value) ?? 0;
            return;
        default:
            return;
        }
        scheduleState();
    };

    const handleExit = (record, code, signal) => {
        record.exited = true;
        if (record.killTimer !== null) {
            clearTimeoutFn(record.killTimer);
            record.killTimer = null;
        }
        dying.delete(record);
        for (const resolve of record.exitWaiters.splice(0)) resolve();
        if (record === launching) {
            record.failStartup(createHifiError('MPV_SPAWN_FAILED', `exited during startup (code ${code}, signal ${signal})`));
            return;
        }
        if (record !== proc || record.intentional) {
            closeClient(record);
            return;
        }
        handleCrash(record, 'MPV_CRASHED', `exit code ${code}, signal ${signal}`);
    };

    // 拉起一个 mpv 并连好 IPC：Unix 走 spawn 出的 socketpair（fd 3，父进程没了 mpv 也跟着退），Windows 走随机命名管道。
    const spawnProcess = async () => {
        const runtime = await resolveRuntime();
        // 检测途中会话被收掉了（退出时的 killSync）：不再拉起。
        if (disposed) throw createHifiError('LOAD_FAILED', 'stopped');
        if (!runtime || typeof runtime.path !== 'string' || runtime.path === '') throw createHifiError('MPV_NOT_FOUND');
        const spawnConfig = { ...config };
        const pipePath = isWindows ? buildPipeName(randomBytes(16).toString('hex')) : null;
        const args = buildMpvArgs({
            platform,
            ipc: isWindows ? { kind: 'pipe', path: pipePath } : { kind: 'fd' },
            exclusive: spawnConfig.exclusive,
            dsdMode: spawnConfig.dsdMode,
            streamSilence: spawnConfig.streamSilence,
            ao,
        });
        let child;
        try {
            child = spawnFn(runtime.path, args, {
                stdio: isWindows ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
        } catch (error) {
            logWarn('[HiFi] mpv spawn threw', error);
            throw createHifiError('MPV_SPAWN_FAILED', error);
        }
        try {
            onProcessSpawned(child.pid);
        } catch (error) {
            logWarn('[HiFi] could not report the mpv process pid', error);
        }
        const record = {
            child,
            client: null,
            exited: false,
            killSent: false,
            intentional: false,
            stderrTail: '',
            killTimer: null,
            exitWaiters: [],
            nextEntryId: 1,
            /** 这个 mpv 列出的设备名（加上主进程补的 hw:）；还没读过时为 null。 */
            deviceNames: null,
            abort: new AbortController(),
            failStartup: () => {},
        };
        const startupFailed = new Promise((_resolve, reject) => {
            record.failStartup = error => {
                record.abort.abort();
                reject(error);
            };
        });
        startupFailed.catch(() => {});
        launching = record;
        child.on('error', error => {
            logWarn('[HiFi] mpv process error', error);
            if (record === launching) record.failStartup(createHifiError('MPV_SPAWN_FAILED', error));
        });
        child.on('exit', (code, signal) => handleExit(record, code, signal));
        child.stdout?.on('data', () => {});
        child.stderr?.on('data', chunk => {
            record.stderrTail = `${record.stderrTail}${chunk}`.slice(-STDERR_TAIL_CHARS);
        });

        try {
            const socket = isWindows
                ? await Promise.race([connectPipe(pipePath, { signal: record.abort.signal }), startupFailed])
                : child.stdio?.[3];
            if (!socket) throw createHifiError('MPV_SPAWN_FAILED', 'mpv has no ipc socket');
            const client = createIpcClient({ socket, setTimeoutFn, clearTimeoutFn, logWarn });
            record.client = client;
            client.onEvent(message => handleEvent(record, message));
            for (const name of OBSERVED_PROPERTIES) {
                client.onPropertyChange(name, value => handlePropertyChange(record, name, value));
            }
            client.onClose(info => {
                if (info?.intentional || record.intentional) return;
                if (record === launching) {
                    record.failStartup(createHifiError('MPV_SPAWN_FAILED', info?.error || 'ipc closed during startup'));
                    return;
                }
                handleCrash(record, 'MPV_CRASHED', info?.error || 'ipc closed');
            });
            await Promise.race([
                Promise.all([
                    // AO 自己那行“Accepted as … (exclusive)”是「独占真的开起来了」的最强证据（M3-14 S2）：
                    // 只对 ao 放开 verbose，别的模块仍是 warn（启动参数里是 all=warn，这里在运行期收紧到需要的范围）。
                    client.command(['set_property', 'msg-level', 'all=warn,ao=v']),
                    client.command(['request_log_messages', 'v']),
                    ...OBSERVED_PROPERTIES.map(name => client.observeProperty(name)),
                ]),
                startupFailed,
            ]);
        } catch (error) {
            if (launching === record) launching = null;
            void retireProcess(record, { graceful: false });
            // 是 dispose / killSync 在启动途中把它收掉的：不算 mpv 起不来，也不计进熔断。
            if (disposed) throw createHifiError('LOAD_FAILED', 'stopped');
            logWarn('[HiFi] mpv did not start', error);
            throw createHifiError('MPV_SPAWN_FAILED', detailOf(error) ?? error?.code);
        }
        // 启动期间被 dispose / killSync 收掉了：不算 mpv 的错。
        if (disposed || launching !== record) {
            if (launching === record) launching = null;
            void retireProcess(record, { graceful: false });
            throw createHifiError('LOAD_FAILED', 'stopped');
        }
        launching = null;
        proc = record;
        applied = {
            // 启动参数里的设备总是 auto，设置里的设备核对过设备表才换过去。
            requestedDevice: 'auto',
            audioDevice: 'auto',
            exclusive: outputExclusive(spawnConfig),
            spdif: spdifFor(spawnConfig, outputExclusive(spawnConfig)),
            volume: 100,
            // 启动参数里没有 --mute：mpv 起来时不静音。
            mute: false,
            af: '',
        };
        logInfo(`[HiFi] ${runtime.version ? `mpv ${runtime.version}` : 'mpv'} started (pid ${child.pid ?? '?'})`);
        // 设置里的设备、启动期间又变了的设置、软件音量和静音：补发和启动参数不同的那几项。等它们发完才交出进程，
        // 这些都在任何 loadfile 之前到 mpv（设备要先读一遍设备表）。
        await applyConfig(record);
        return record;
    };

    const ensureProcess = () => {
        // 拉起中先等它：proc 在补发设置（设备要读设备表）之前就有了，这时直接拿 proc 的 loadfile 会赶在设备之前到 mpv。
        if (starting) return starting;
        if (proc) return Promise.resolve(proc);
        starting = spawnProcess().then(
            record => {
                starting = null;
                // 拉起期间载入被 stop 收掉了：没人用它，照常计空闲。
                armIdleTimer();
                scheduleState();
                return record;
            },
            error => {
                starting = null;
                if (toHifiErrorCode(error) === 'MPV_SPAWN_FAILED') noteCrash();
                scheduleState();
                throw error;
            },
        );
        scheduleState();
        return starting;
    };

    const createEntry = (request, ownerId) => ({
        trackKey: request.trackKey,
        songKey: request.songKey,
        sourceKind: request.source.kind,
        localSourceKey: request.source.kind === 'local' ? request.source.sourceKey : null,
        // DoP 直通的 DSD 曲目不走「seek 后重建」：重建会把 spdif=dsd 的流再开一遍，风险没验证过。
        // 只看这首自己的来源，不看全局 dsdMode —— 否则「偏好 DoP」的人所有 PCM 歌都被连坐。
        dsdSource: /\.(dsf|dff)$/i.test(request.source.fileName ?? '')
            || /dsd/i.test(request.source.mimeType ?? ''),
        channels: typeof request.channels === 'number' ? request.channels : null,
        audioGain: request.audioGain === null || request.audioGain === undefined ? null : request.audioGain,
        startSec: typeof request.startSec === 'number' && request.startSec > 0 ? request.startSec : 0,
        ownerId,
        token: null,
        /** mpv 拉这首用的地址；独占下重载式跳转要原样再用一次。 */
        /** 这次载入是跳转引起的重开，不是新的一首。 */
        mpvId: null,
        started: false,
        restarted: false,
        loaded: false,
        failed: false,
        seekAfterLoad: null,
        /** 预载项的 append 晚于上一首的 EOF 才到 mpv。 */
        queuedAfterEof: false,
        /** 放完以后 mpv 接上了正被撤下的预载项：这一项算放完了（ended）。 */
        movedPast: false,
    });

    // 在来源桥上登记，拿到给 mpv 的 127.0.0.1 地址；Navidrome 带凭据的地址只留在桥里。
    const registerSource = (entry, source) => {
        // local-path：mpv 自己读文件，不需要来源桥，也没有 token。
        if (source.kind === 'local-path') {
            entry.token = null;
                return source.url;
        }
        const registered = source.kind === 'local'
            ? bridge.registerLocal({
                sourceKey: source.sourceKey,
                size: source.size,
                mimeType: source.mimeType,
                fileName: source.fileName,
                ownerId: entry.ownerId,
            })
            : bridge.registerRemote({ url: source.url, fileName: source.fileName });
        entry.token = registered.token;
        return registered.url;
    };

    // mpv 的 playlist_entry_id 从 1 起逐个分配；发 loadfile 时就记下预计的 id，start-file 可能比回复先到。
    const sendLoadfile = async (record, entry, url, mode, startSec) => {
        entry.mpvId = record.nextEntryId;
        record.nextEntryId += 1;
        const reply = await send(record, buildLoadfileCommand(url, mode, { startSec }));
        const actualId = reply && typeof reply.playlist_entry_id === 'number' ? reply.playlist_entry_id : null;
        if (actualId !== null && actualId !== entry.mpvId) {
            logWarn(`[HiFi] mpv gave entry id ${actualId}, expected ${entry.mpvId}`);
            entry.mpvId = actualId;
            record.nextEntryId = actualId + 1;
        }
    };

    const runLoad = async (attempt, request) => {
        const record = await ensureProcess();
        await recheckFallenBackDevice(record);
        if (pending !== attempt) return;
        await bridge.start();
        if (pending !== attempt || proc !== record) return;
        const url = registerSource(attempt.entry, request.source);
        await send(record, ['set_property', 'pause', request.paused === true]);
        // 用会话眼下的值，不用请求里的：load() 已经当场记下请求的值，拉起 mpv 期间 setLoopFile 改过的以后者为准。
        await send(record, ['set_property', 'loop-file', loopFile ? 'inf' : 'no']);
        // 这一路还没出声：先把音量摆到眼下输出该有的值（独占乘回端点音量），免得开声时响度就不对。
        await syncOutputVolume(record);
        // 首音前把均衡器对齐到当前曲目的正确值（DoP 的 DSD 源不挂 lavfi）。
        await syncEqualizerAf(record, true);
        if (pending !== attempt || proc !== record) return;
        await sendLoadfile(record, attempt.entry, url, 'replace', attempt.entry.startSec);
        // 上一首退到共享只是「那一刻没撑住」，新歌必须把它要回来。但 loadfile 之后 mpv 还在收尾旧流：
        // 此刻就改 audio-exclusive 会撞上收尾，偶发一声轻微撕裂（2026-11-19 实测）。先记下意图，
        // 等新流的 audio-out-params 真推上来（resolveAttempt）再动手。
        if (exclusiveFallback && effectiveExclusive(platform, config.exclusive) && proc === record) {
            pendingExclusiveArm = true;
            logInfo('[HiFi] the new song will take the exclusive output back once its stream is up');
        }
    };

    /** 用 loadfile replace 载入一首；声音输出真的开起来（audio-out-params 非空）才算成功。 */
    const load = (request, { ownerId = null } = {}) => {
        // 会话已收掉（dispose，或退出时的 killSync）：和被 stop 收掉的载入同样回 'stopped'，渲染端不当成失败。
        if (disposed) return Promise.resolve({ ok: false, errorCode: 'LOAD_FAILED', detail: 'stopped' });
        if (circuitOpen) return Promise.resolve({ ok: false, errorCode: 'CIRCUIT_OPEN' });
        if (!request || !request.source || (request.source.kind !== 'local' && request.source.kind !== 'navidrome' && request.source.kind !== 'local-path')) {
            return Promise.resolve({ ok: false, errorCode: 'INVALID_REQUEST' });
        }
        // 换歌时不再中途改 audio-exclusive：旧流还在响，改了会把当前这首从头放（2026-11-19）。
        // 要回独占留给 stop()，或等新歌的输出真的开起来之后再说。
        const entry = createEntry(request, ownerId);
        const previousAttempt = pending;
        const attempt = { entry, settle: null, timer: null, done: false };
        const result = new Promise(resolve => {
            attempt.settle = resolve;
        });
        clearIdleTimer();
        // 换歌从这里开始：旧流还在收尾、新流还没开。这段窗口里的 under-run 是过渡代价，不算故障。
        setOutputPhase(OUTPUT_PHASE.TRACK_SWITCHING, `loading ${entry.trackKey}`);
        // replace 会清掉整个播放列表：当前项和预载项都退下。
        if (current && current !== previousAttempt?.entry) retire(current);
        if (next) {
            retire(next);
            next = null;
        }
        pending = attempt;
        current = entry;
        // 当场记下：之后（mpv 还在拉起时）的 setLoopFile 能盖过它，runLoad 发的是那时的值。
        loopFile = request.loopFile === true;
        errorCode = null;
        recentLogs = [];
        track = null;
        mpv = { ...mpv, ...createFileProps(), paused: request.paused === true };
        forcedClockReason = null;
        seekPending = false;
        if (previousAttempt) failAttempt(previousAttempt, 'LOAD_FAILED', 'superseded');
        attempt.timer = setTimeoutFn(() => {
            failAttempt(attempt, 'LOAD_FAILED', 'timeout', { stopPlayback: true });
        }, loadTimeoutMs);
        pushClock('load');
        scheduleState();
        runLoad(attempt, request).catch(error => {
            failAttempt(attempt, toHifiErrorCode(error, 'LOAD_FAILED'), detailOf(error));
        });
        return result;
    };

    /**
     * 独占输出在这台机器上跳不了：WASAPI 独占流一旦 seek 就掉进持续 under-run 雪崩
     * （2026-11-18 实测：mpv 0.41 / 0.42、耳机与扬声器端点都一样；同一份 exe 在 standalone 下用完整参数也不复现，
     * 说明是这条流在本次会话里的状态问题）。共享模式的 seek 完全干净，所以跳转前把这次会话切到共享，
     * 代价是徽标不再显示原生直连、输出经 Windows 混音器（44.1 -> 48 kHz float）。
     * 只切一次：切完 applied.exclusive 为假，同一会话后续跳转都是普通 seek。
     */
    /**
     * Returning to shared output is a transaction, not a flag flip (2026-11-25 review, P0):
     * DoP must be off BEFORE the shared mixer gets the stream, and every step is recorded.
     */
    const switchOutputToShared = async record => {
        if (!applied.exclusive) return true;
        if (isWindows) {
            const endpoint = numberOrNull(await getProperty(record, 'ao-volume'));
            if (endpoint !== null && endpoint >= 0) endpointVolumePercent = endpoint;
        }
        let ok = true;
        if (applied.spdif === 'dsd') {
            applied = { ...applied, spdif: '' };
            try {
                await runCommand(record, ['set_property', 'audio-spdif', '']);
            } catch (error) {
                ok = false;
                logWarn('[HiFi] could not turn DoP off before leaving exclusive', error);
            }
        }
        exclusiveFallback = true;
        applied = { ...applied, exclusive: false };
        logWarn('[HiFi] this device cannot seek while holding it exclusively; switching this session to shared output');
        setOutputPhase(OUTPUT_PHASE.SHARED_FALLBACK, 'this device cannot seek while holding it exclusively');
        // 同一份证据作废：AO 接下来报的是共享流。原因归到「独占流上跳转被误判」、作用域是本会话。
        aoAcceptedExclusive = null;
        audioExclusiveProperty = null;
        noteOutputFallback('seek-misjudged', 'session');
        const settled = new Promise(resolve => {
            const timer = setTimeoutFn(() => { sharedSwitchWaiter = null; resolve(); }, EXCLUSIVE_SWITCH_TIMEOUT_MS);
            sharedSwitchWaiter = () => { clearTimeoutFn(timer); sharedSwitchWaiter = null; resolve(); };
        });
        try {
            await runCommand(record, ['set_property', 'audio-exclusive', false]);
        } catch (error) {
            ok = false;
            logWarn('[HiFi] could not leave the exclusive output', error);
        }
        void runCommand(record, ['ao-reload']);
        await settled;
        if (!mpv.audioOutParams) {
            // 旧流拆掉后 mpv 常晚一点才推新参数：给它一个 settle 窗口，别把正常重建报成失败。
            const reported = await waitForOutputFormat(SHARED_FORMAT_SETTLE_MS);
            if (!reported && !mpv.audioOutParams) {
                // 2026-11-25：只等一次 settle 不够——共享流偶发要更久才报到，而这里一旦报失败，
                // 上层会当作「已经降级」继续跑，用户听到的是整首没声音。再重建一次 AO 补一次。
                logWarn('[HiFi] the shared output is late to report its parameters; rebuilding it once more');
                void runCommand(record, ['ao-reload']);
                const again = await waitForOutputFormat(SHARED_FORMAT_SETTLE_MS);
                if (!again && !mpv.audioOutParams) {
                    ok = false;
                    logWarn('[HiFi] the shared output did not report its parameters');
                }
            }
        }
        await syncOutputVolume(record);
        scheduleState();
        return ok;
    };

    /**
     * 跳转落地后把整块 AO 重建一次，留在独占上（2026-11-25 实测：独占流上 seek 会持续饥饿，重建后归零）。
     * 只在实验开关打开时走这条路；重建失败立刻退回原来的「本会话退共享」，不再反复试。
     */
    const rebuildExclusiveAfterSeek = async (record, trace) => {
        const fail = async reason => {
            exclusiveRebuildFailures += 1;
            if (trace) {
                trace.failure = reason;
                trace.finishedAtMs = Date.now();
                void trace;
            }
            await switchOutputToShared(record);
        };
        if (disposed || proc !== record || !applied.exclusive || exclusiveFallback) {
            if (trace) {
                trace.failure = 'SUPERSEDED';
                trace.finishedAtMs = Date.now();
                void trace;
            }
            return;
        }
        // 2026-11-25：开着 --audio-stream-silence=yes 时，seek 期间输出一直在跑，独占流没被拆过。
        // 这时再 ao-reload 只会白拆一次 WASAPI 设备（那声 250–430 ms 的刺啦），所以跳过这次重建。
        // 只认「seek 落地时仍是独占」：已经退共享、有 fallback、开关关着，都照旧走下面的重建或回退。
        const seekStayedExclusive = () =>
            deriveOutputMode() === 'exclusive' || (applied.exclusive === true && exclusiveFallback !== true);
        if (config.streamSilence === true && seekStayedExclusive()) {
            logInfo('[HiFi] the seek kept the output alive (stream silence)');
            if (trace) {
                trace.failure = null;
                trace.keptAlive = true;
                trace.finishedAtMs = Date.now();
            }
            scheduleState();
            return;
        }
        const generation = seekRebuildGeneration;
        exclusiveRebuilds += 1;
        if (trace) trace.rebuildAtMs = Date.now();
        // 只有「这首本身就是 DSD」才保留旧的退共享行为。applied.spdif 是会话级设置：
        // 用户只要在设置里偏好 DoP，它对 PCM 歌也一直是 'dsd'，拿它当守卫会把所有 PCM 歌一起
        // 挡在实验路径外（2026-11-25 16:43 的事故：seek 已经跑在独占流上，退出时又立刻切共享，
        // 结果这一首彻底没声音）。
        if (current !== null && current.dsdSource === true) {
            logInfo('[HiFi] a DSD track keeps the old seek behaviour; no exclusive rebuild');
            // 不是故障、也不是降级：输出仍是独占，只是 DoP 这一首不走重建。记一笔归因，供事后排查。
            noteOutputFallback('dop-unsupported', 'track');
            if (trace) trace.failure = 'DOP_UNSUPPORTED';
            if (trace) trace.finishedAtMs = Date.now();
            return;
        }
        try {
            // 受控重建：这段是恢复期，重建过程中冒出来的 under-run 是拆流/重开的代价，不算雪崩。
            setOutputPhase(OUTPUT_PHASE.OUTPUT_RECOVERY, 'rebuilding the exclusive output after the seek');
            // 用 send 而不是 runCommand：重建失败要能被这里看见，才能退回共享。
            await send(record, ['ao-reload']);
        } catch (error) {
            logWarn('[HiFi] could not rebuild the exclusive output after the seek', error);
            if (trace && trace.failure === null) trace.failure = 'AO_RELOAD_FAILED';
            await fail('AO_RELOAD_FAILED');
            return;
        }
        if (trace) trace.reloadSentAtMs = Date.now();
        // 关键：命令被接受不等于 AO 已经重建完成。等 mpv 真的推来新的 audio-out-params。
        const freshFormat = await waitForOutputFormat(SEEK_REBUILD_FORMAT_TIMEOUT_MS);
        if (trace) trace.formatWaitMs = trace.reloadSentAtMs === null ? null : Date.now() - trace.reloadSentAtMs;
        if (generation !== seekRebuildGeneration || disposed || proc !== record) {
            if (trace && trace.failure === null) {
                trace.failure = 'SUPERSEDED';
                trace.finishedAtMs = Date.now();
                void trace;
            }
            return;
        }
        if (!freshFormat || !mpv.audioOutParams) {
            logWarn('[HiFi] the rebuilt exclusive output did not report its format in time');
            await fail('FORMAT_QUERY_TIMEOUT');
            return;
        }
        if (trace) trace.formatAtMs = Date.now();
        let exclusiveNow = null;
        try {
            exclusiveNow = await getProperty(record, 'audio-exclusive');
        } catch {
            exclusiveNow = null;
        }
        if (trace) trace.exclusiveAtMs = Date.now();
        if (exclusiveNow === false) {
            logWarn('[HiFi] the rebuilt output is not exclusive');
            await fail('EXCLUSIVE_NOT_ESTABLISHED');
            return;
        }
        // 时钟：先让新流稳住半秒，再采样位置推进，确认不是「参数对了但没在出声」。
        await new Promise(resolve => setTimeoutFn(resolve, 500));
        const beforePos = mpv.timePos;
        const beforeAt = Date.now();
        await new Promise(resolve => setTimeoutFn(resolve, SEEK_REBUILD_CLOCK_SAMPLE_MS));
        const afterPos = mpv.timePos;
        const elapsed = (Date.now() - beforeAt) / 1000;
        const rate = beforePos === null || afterPos === null || elapsed <= 0 ? null : (afterPos - beforePos) / elapsed;
        if (trace) {
            trace.playbackAtMs = Date.now();
            trace.rate = rate === null ? null : Number(rate.toFixed(3));
        }
        // 短窗采样会被 mpv 收尾/缓存填充干扰，实测出现「内部 0.7×、外部长窗 1.0×」的假异常。
        // 这里只记诊断值，不据此退共享；是否「没出声」由探针的长窗推进率判定（2026-11-25 第二轮）。
        if (rate !== null && rate < 0.8) {
            logWarn('[HiFi] the rebuilt exclusive output looks slow in the short window', rate);
            if (trace) trace.slowClock = true;
        }
        if (trace) {
            trace.failure = null;
            trace.finishedAtMs = Date.now();
            void trace;
        }
        // 重建成功：新的独占流要重新过一遍验证期，之后才允许再接雪崩判定。
        beginOutputVerification('the rebuilt exclusive output is playing');
        scheduleState();
    };

    const scheduleSeekRebuild = (record, trace) => {
        seekRebuildGeneration += 1;
        const generation = seekRebuildGeneration;
        if (seekRebuildTimer !== null) clearTimeoutFn(seekRebuildTimer);
        seekRebuildTimer = setTimeoutFn(() => {
            seekRebuildTimer = null;
            if (generation !== seekRebuildGeneration) return;
            void rebuildExclusiveAfterSeek(record, trace ?? null);
        }, SEEK_REBUILD_DELAY_MS);
    };

    // 先按目标位置推一次停着的时钟（mpv 还在找位置、没出声），跳完的 playback-restart 时再推一次让它接着走。
    // seek 命令失败就等不到 playback-restart：当场放开时钟。
    const seekTo = async (record, target) => {
        underrunQuietUntil = monotonicNow() + UNDERRUN_QUIET_AFTER_SEEK_MS;
        // 2026-11-19：跳转后不再自动回独占（回独占要重开 WASAPI，会有 ~0.5 s 的暂停感最佳听感反而更差）；
        // 只在暂停、换歌、或重启会话时回到独占。
        seekRequests += 1;
        mpv.timePos = target;
        mpv.timePosAt = now();
        mpv.eofReached = false;
        seekPending = true;
        // 上一次 playback-restart 留下的“下一个 time-pos 立刻推”作废：这次跳转自己会推。
        forcedClockReason = null;
        pushClock('seek');
        // 实验路径才记阶段；DoP 直通的 DSD 曲目与原来一样先退共享。
        // 守卫按「这首是不是 DSD」收窄，不再按全局 dsdMode：偏好 DoP 不等于所有歌都得退共享。
        const dsdTrack = current !== null && current.dsdSource === true;
        const experimentalSeek = applied.exclusive && proc === record && keepExclusiveOnSeek
            && !(dsdTrack && applied.spdif === 'dsd');
        const seekTrace = experimentalSeek
            ? {
                  seq: (seekRebuildTraceSeq += 1),
                  requestedAtMs: Date.now(),
                  targetSec: target,
                  seekSentAtMs: null,
                  landedAtMs: null,
                  rebuildAtMs: null,
                  reloadSentAtMs: null,
                  formatWaitMs: null,
                  formatAtMs: null,
                  exclusiveAtMs: null,
                  playbackAtMs: null,
                  finishedAtMs: null,
                  rate: null,
                  failure: null,
              }
            : null;
        if (seekTrace !== null) pushSeekRebuildTrace(seekTrace);
        try {
            // 默认（2026-11-19 起的现状）：跳转先退共享，避免独占流上 seek 的雪崩。
            if (applied.exclusive && proc === record && !experimentalSeek) {
                // 开关开着却仍走旧路径时，这行说明是哪一个条件把它挡下了。
                logInfo(`[HiFi] seek keeps the old path (exclusive=${applied.exclusive}, sameProcess=${proc === record}, seekRebuild=${keepExclusiveOnSeek}, spdif=${applied.spdif || 'pcm'}, dsdTrack=${dsdTrack})`);
                await switchOutputToShared(record);
            }
            await send(record, ['seek', target, 'absolute']);
            // M3-21：seek 刚发下去，供给正在重排。进入 settle 窗，把落地前的正常瞬态从雪崩判定里摘出来；
            // 离开靠「位置前进 / 格式刷新 / 上限到期」三者先到者，恢复 seek 之前的阶段。
            if (proc === record && !disposed) beginSeekSettling(target);
            // 实验开关：seek 照样发在独占流上，落地后整块重建 AO，把雪崩掐在重建前那几条。
            if (seekTrace !== null) {
                seekTrace.seekSentAtMs = Date.now();
                if (applied.exclusive && proc === record) {
                    scheduleSeekRebuild(record, seekTrace);
                } else {
                    seekTrace.failure = 'SUPERSEDED';
                    seekTrace.finishedAtMs = Date.now();
                    pushSeekRebuildTrace(seekTrace);
                }
            }
        } catch (error) {
            logWarn(`[HiFi] mpv seek ${target} failed`, error);
            if (seekPending && proc === record) {
                seekPending = false;
                pushClock('seek');
            }
        }
    };

    /**
     * 当前项是不是停在了末尾。缓存的 eof-reached 靠不住：暂停着载入到末尾（恢复出来的位置等于时长）时 mpv 不推它，
     * 所以先看位置有没有到时长，再当场问 mpv。
     */
    const isStoppedAtEnd = async record => {
        if (mpv.eofReached) return true;
        if (mpv.timePos !== null && mpv.duration !== null && mpv.timePos >= mpv.duration - AT_END_TOLERANCE_SEC) return true;
        return (await getProperty(record, 'eof-reached')) === true;
    };

    /**
     * 从 PAUSED 回到暂停前的阶段（M3-21）。暂停期间验证期/换歌的定时器可能已经错过：
     * 恢复时若目标还是过渡阶段，就按「输出已经起来了」重新走一遍验证，不把阶段永远挂在那里。
     */
    const resumeFromPaused = () => {
        let target = resumePhaseFor(pausedResumePhase);
        if (target === OUTPUT_PHASE.TRACK_SWITCHING || target === OUTPUT_PHASE.OUTPUT_RECOVERY) {
            if (hasOutput()) {
                beginOutputVerification('playback resumed with the output up');
                return;
            }
            target = OUTPUT_PHASE.NORMAL_PLAYBACK;
        }
        setOutputPhase(target, 'playback resumed');
        rearmVerificationAdvance();
    };

    const play = async () => {
        const record = proc;
        const entry = current;
        if (!record || !entry || entry.failed) return;
        // 先把判定阶段交还给暂停前的那个：下面的 seek(0)/unpause 都该在正确的阶段里发生。
        if (outputPhase === OUTPUT_PHASE.PAUSED) resumeFromPaused();
        const pausesBefore = pauseRequests;
        const seeksBefore = seekRequests;
        // 问 mpv 的途中按了暂停、换了曲或换了进程：这次播放作废，不把后来的暂停盖掉。
        const stale = () => proc !== record || current !== entry || pauseRequests !== pausesBefore;
        // keep-open 停在了末尾：像 <audio> 那样从头再放。问 mpv 的途中跳转过的，就按那次跳转的位置放。
        if (entry.loaded && !next && isOnCurrentEntry() && await isStoppedAtEnd(record)) {
            if (stale()) return;
            if (!next && seekRequests === seeksBefore) await seekTo(record, 0);
        }
        if (stale()) return;
        await runCommand(record, ['set_property', 'pause', false]);
    };

    const pause = async () => {
        const record = proc;
        if (!record || !current || current.failed) return;
        pauseRequests += 1;
        await runCommand(record, ['set_property', 'pause', true]);
        // 暂停时切输出听不见：被跳转拿走的独占趁现在要回来，恢复播放时就是原生的。
        // M3-21：输出还有效才算「用户静音」——暂停期的 under-run 不触发风暴降级，但输出真丢了照样记账。
        if (proc !== record || disposed || outputPhase === OUTPUT_PHASE.PAUSED) return;
        if (!hasOutput()) return;
        // 跳转 settle 还没结束就暂停：seek 的瞬态到此为止，恢复播放时回到 seek 之前的阶段。
        pausedResumePhase = outputPhase === OUTPUT_PHASE.SEEK_SETTLING
            ? resumePhaseFor(settleResumePhase)
            : outputPhase;
        setOutputPhase(OUTPUT_PHASE.PAUSED, 'the user paused playback');
    };

    const seek = async positionSec => {
        if (typeof positionSec !== 'number' || !Number.isFinite(positionSec)) return;
        const target = Math.max(0, positionSec);
        const record = proc;
        if (!record || !current || current.failed) return;
        if (!current.loaded) {
            current.seekAfterLoad = target;
            return;
        }
        await seekTo(record, target);
    };

    const setLoopFile = async loop => {
        loopFile = loop === true;
        if (proc) await runCommand(proc, ['set_property', 'loop-file', loopFile ? 'inf' : 'no']);
        scheduleState();
    };

    // 按 id 在 mpv 的播放列表里找到预载项再删；它要是已经开始播了就不动。
    const removeQueuedEntry = async (record, entry) => {
        if (entry.mpvId === null) return;
        const playlist = await getProperty(record, 'playlist');
        if (!Array.isArray(playlist) || proc !== record || current === entry || pending) return;
        const index = playlist.findIndex(item => item && item.id === entry.mpvId);
        if (index === -1 || playlist[index].current || playlist[index].playing) return;
        await runCommand(record, ['playlist-remove', index]);
    };

    /**
     * 用 loadfile append 预载下一首，接在当前这首后面无缝播放。当前没在放、或已经放到末尾时返回 false：
     * keep-open 停在末尾时已经把 pause 置上，这时再 append，mpv 会接上下一首却停在暂停里，渲染端该走普通载入。
     */
    const preloadNext = async (request, { ownerId = null } = {}) => {
        if (disposed || circuitOpen || !proc || pending || !current?.loaded || isAtEnd()) return false;
        if (!request || !request.source || (request.source.kind !== 'local' && request.source.kind !== 'navidrome' && request.source.kind !== 'local-path')) return false;
        const record = proc;
        const base = current;
        const pausesBefore = pauseRequests;
        const entry = createEntry({ ...request, startSec: 0 }, ownerId);
        // 预载项要换 af（PCM↔DSD 在 DoP 下）时接不上设置的时机：让渲染端走普通 load，在 loadfile 前换好。
        // 均衡器没开、af 都是空串时照常预载，不改变原有的 DSD 无缝行为。
        if (afFor(config, applied.spdif, entry, true) !== applied.af) return false;
        try {
            await bridge.start();
        } catch (error) {
            logWarn('[HiFi] bridge did not start for the queued song', error);
            return false;
        }
        if (proc !== record || current !== base || pending || !current.loaded || isAtEnd()) return false;
        let url;
        try {
            url = registerSource(entry, request.source);
        } catch (error) {
            logWarn('[HiFi] could not register the queued song', error);
            return false;
        }
        clearIdleTimer();
        const previousNext = next;
        next = entry;
        if (previousNext) {
            retire(previousNext);
            void removeQueuedEntry(record, previousNext);
        }
        scheduleState();
        try {
            await sendLoadfile(record, entry, url, 'append', 0);
        } catch (error) {
            logWarn(`[HiFi] could not queue ${entry.trackKey}`, error);
            if (next === entry) next = null;
            revokeEntry(entry);
            scheduleState();
            return false;
        }
        // append 在途时当前这首放到了头：keep-open 加的暂停会带到接上的这一首，没人按过暂停就放开。
        if (entry.queuedAfterEof && pauseRequests === pausesBefore && proc === record && (next === entry || current === entry)) {
            logInfo(`[HiFi] ${entry.trackKey} was queued after the end of the previous song, resuming`);
            await runCommand(record, ['set_property', 'pause', false]);
        }
        return next === entry || current === entry;
    };

    const clearNext = async () => {
        const entry = next;
        if (!entry) return;
        next = null;
        retire(entry);
        scheduleState();
        if (proc) await removeQueuedEntry(proc, entry);
        if (retired.has(entry)) {
            retired.delete(entry);
            revokeEntry(entry);
        }
    };

    /** 停下并让 mpv 关掉音频输出（独占的设备立刻还给系统），进程留着，空闲一段时间后再退出。 */
    /**
     * 渲染端按下进度条那一刻先打招呼：独占输出一跳就崩，趁用户还在拖的时候把输出换成共享，
     * 等真的跳起来时不用再断一次声。已经在共享、没有在放的曲目时什么都不做。
     */
    let prepareSeekInFlight = null;
    const prepareSeek = () => {
        const record = proc;
        if (!record || !current || !current.loaded || current.failed) return Promise.resolve();
        if (!applied.exclusive) return Promise.resolve();
        // 实验开关：跳转期间留在独占上，由 seek 落地后的重建负责。
        if (keepExclusiveOnSeek) return Promise.resolve();
        if (prepareSeekInFlight) return prepareSeekInFlight;
        prepareSeekInFlight = switchOutputToShared(record).finally(() => {
            prepareSeekInFlight = null;
        });
        return prepareSeekInFlight;
    };

    const reopenOutput = async () => {
        const record = proc;
        if (!record || !current) return { ok: false, reason: 'no-track' };
        if (Date.now() - lastReopenAt < OUTPUT_REOPEN_COOLDOWN_MS) return { ok: false, reason: 'too-soon' };
        lastReopenAt = Date.now();
        try {
            // 重开一路新流：AO 之前报的落地模式作废，等它重新报一次。
            aoAcceptedExclusive = null;
            await runCommand(record, ['ao-reload']);
            logInfo('[HiFi] the output was reopened to follow the default device');
            return { ok: true, reason: 'reopened' };
        } catch (error) {
            return { ok: false, reason: 'io-error', detail: String(error) };
        }
    };
    let lastReopenAt = 0;
    const OUTPUT_REOPEN_COOLDOWN_MS = 1500;

    const stop = async () => {
        settleQuietly(pending);
        const record = proc;
        const stopped = record ? runCommand(record, ['stop']) : Promise.resolve();
        // 停下之后输出反正要重开：这次的“被拿走”不用再记着；设置里要独占就趁现在改回来（没有输出，不产生断口）。
        exclusiveFallback = false;
        clearOutputFallback();
        // 输出要重开：上一路流的落地证据随流一起作废。
        aoAcceptedExclusive = null;
        audioExclusiveProperty = null;
        const wantsExclusive = effectiveExclusive(platform, config.exclusive);
        if (wantsExclusive && record) void armExclusiveOutput(record);
        applied = { ...applied, exclusive: wantsExclusive };
        // 停了：没有在放的曲目可判定，先收掉尚未结算的 under-run episode，阶段回正常；重新要回独占时的收尾 under-run 由安静窗挡着。
        resetUnderrunWindow('the output was stopped');
        setOutputPhase(OUTPUT_PHASE.NORMAL_PLAYBACK, 'the output was stopped');
        revokeAllEntries();
        current = null;
        next = null;
        errorCode = null;
        track = null;
        mpv = { ...mpv, ...createFileProps() };
        forcedClockReason = null;
        seekPending = false;
        clearClockTimer();
        scheduleState();
        await stopped;
        armIdleTimer();
    };

    // mpv 的设备表，Linux 上补上 hw: 直连设备；名字记在这个进程上，配置设备时只认表里有的。
    const fetchDevices = async record => {
        const list = await send(record, ['get_property', 'audio-device-list']);
        const devices = Array.isArray(list) ? list.map(item => toDevice(platform, item)).filter(Boolean) : [];
        // mpv 的 ALSA 设备表把 hw: 都滤掉了（只留 plughw、dmix 这些），可 --audio-device=alsa/hw:... 照样开得了。
        const merged = platform === 'linux' ? mergeAlsaHwDevices(devices, await readAlsaHwDevices()) : devices;
        record.deviceNames = new Set(merged.map(device => device.name));
        record.deviceListReadAt = now();
        return merged;
    };

    /**
     * 设置里的设备交不交给 mpv：只认 'auto' 和这个 mpv 自己列出的（加上主进程补的 hw:）设备，表里没有先重读一次，
     * 还没有就留在 auto。渲染端给的别的名字一律不发：ALSA 会把 file:|… 这样的设备名当成命令执行。
     */
    const resolveDevice = async (record, name) => {
        if (name === 'auto') return 'auto';
        if (record.deviceNames?.has(name)) return name;
        try {
            await fetchDevices(record);
        } catch (error) {
            logWarn('[HiFi] could not read the device list', error);
        }
        if (record.deviceNames?.has(name)) return name;
        logWarn(`[HiFi] ignoring an audio device that is not in the device list: ${JSON.stringify(name)}`);
        return 'auto';
    };

    // 运行中的 mpv 和设置对不上的项逐个 set_property；只发变了的，audio-device / audio-exclusive / audio-spdif 一改 mpv 就重开输出。
    // 设置里的设备换了才核对设备表（之后的音量、静音不再重读）；核对期间又换了设备或换了进程，交给后来的那次。
    // 静音不看软件音量开没开（应用里静音了就得没声）；没静音时 mute 关着，样本照旧原样出去。
    const applyConfig = async record => {
        const requestedDevice = config.audioDevice;
        let audioDevice = applied.audioDevice;
        if (requestedDevice !== applied.requestedDevice) {
            applied.requestedDevice = requestedDevice;
            audioDevice = await resolveDevice(record, requestedDevice);
            if (proc !== record || applied.requestedDevice !== requestedDevice) return;
        }
        const exclusive = effectiveExclusive(platform, config.exclusive);
        const target = {
            requestedDevice,
            audioDevice,
            exclusive,
            spdif: spdifFor(config, exclusive),
            af: afFor(config, spdifFor(config, exclusive)),
            // 独占要乘回 Windows 端点音量，共享交给混音器。
            volume: volumeForOutput(exclusive, volumeFor(config)),
            mute: config.muted,
        };
        const commands = [];
        if (target.audioDevice !== applied.audioDevice) commands.push(['set_property', 'audio-device', target.audioDevice]);
        if (target.exclusive !== applied.exclusive) commands.push(['set_property', 'audio-exclusive', target.exclusive]);
        if (target.spdif !== applied.spdif) commands.push(['set_property', 'audio-spdif', target.spdif]);
        if (target.af !== applied.af) commands.push(['set_property', 'af', target.af]);
        if (target.volume !== applied.volume) commands.push(['set_property', 'volume', target.volume]);
        if (target.mute !== applied.mute) commands.push(['set_property', 'mute', target.mute]);
        const exclusiveChanged = target.exclusive !== applied.exclusive;
        if (exclusiveChanged) {
            // 显式改了独占意图：旧的落地证据不再作数，等新流重新推属性/AO 日志。
            // 用户把独占要回来时，上一次降级的原因也一并撤掉（新的尝试要重新判）。
            aoAcceptedExclusive = null;
            audioExclusiveProperty = null;
            if (target.exclusive) clearOutputFallback();
        }
        // 逐项确认成功再写回 applied：af 等命令失败时保留旧值，界面不会把未生效的滤镜当成已处理。
        const next = { ...applied };
        for (const command of commands) {
            if (!(await runCommand(record, command))) continue;
            const field = command[1];
            if (field === 'audio-device') next.audioDevice = target.audioDevice;
            else if (field === 'audio-exclusive') next.exclusive = target.exclusive;
            else if (field === 'audio-spdif') next.spdif = target.spdif;
            else if (field === 'af') next.af = target.af;
            else if (field === 'volume') next.volume = target.volume;
            else if (field === 'mute') next.mute = target.mute;
        }
        // requestedDevice 只反映刚核对过的设备请求（与设备是否切换成功无关）。
        next.requestedDevice = target.requestedDevice;
        applied = next;
    };

    // 设置里的设备当时不在设备表里（比如 DAC 还没插上）、留在了 auto：载入前再核对一次，插上了就换过去。
    // 刚读过设备表（拉起时、设置刚改过）就不再读。
    const recheckFallenBackDevice = async record => {
        if (proc !== record || applied.requestedDevice === 'auto' || applied.audioDevice !== 'auto') return;
        if (record.deviceListReadAt !== undefined && now() - record.deviceListReadAt < DEVICE_RECHECK_MS) return;
        applied = { ...applied, requestedDevice: 'auto' };
        await applyConfig(record);
    };

    const configure = async nextConfig => {
        config = normalizeConfig(nextConfig, config);
        // 设置页的「定位时重建独占」是运行期开关：改了就立刻生效，不等重启；关掉时取消排队中的重建。
        // 只认调用方显式给的 boolean：单测/探针用启动参数开的，不会被一次 configure 关掉。
        const requestedKeepExclusiveOnSeek =
            typeof nextConfig?.keepExclusiveOnSeek === 'boolean' ? nextConfig.keepExclusiveOnSeek : null;
        if (requestedKeepExclusiveOnSeek !== null && requestedKeepExclusiveOnSeek !== keepExclusiveOnSeek) {
            keepExclusiveOnSeek = requestedKeepExclusiveOnSeek;
            // 一眼能确认这次运行到底走哪条 seek 路径（排查「开关没生效」时看这一行）。
            logInfo(`[HiFi] seek rebuild switch: ${keepExclusiveOnSeek ? 'on' : 'off'}`);
            seekRebuildGeneration += 1;
            if (seekRebuildTimer !== null) {
                clearTimeoutFn(seekRebuildTimer);
                seekRebuildTimer = null;
            }
        }
        scheduleState();
        if (proc) await applyConfig(proc);
    };

    // Linux：从 /proc/asound 读出能放音的 hw: 设备；读不到（没有声卡、容器里）就没有，只用 mpv 自己列的。
    const readAlsaHwDevices = async () => {
        try {
            const [cardsText, pcmText] = await Promise.all([readFileFn(ALSA_CARDS_PATH), readFileFn(ALSA_PCM_PATH)]);
            return listAlsaHwDevices(cardsText, pcmText);
        } catch (error) {
            logWarn('[HiFi] could not read the ALSA devices, listing only what mpv lists', error);
            return [];
        }
    };

    const listDevices = async () => {
        if (disposed || circuitOpen) return [];
        const record = await ensureProcess();
        try {
            return await fetchDevices(record);
        } finally {
            armIdleTimer();
        }
    };

    const getSnapshot = () => buildState();

    /** 慢慢退：请 mpv 自己 quit，2 秒不走再杀。 */
    const dispose = async () => {
        if (disposed) return;
        disposed = true;
        clearIdleTimer();
        clearClockTimer();
        if (seekRebuildTimer !== null) {
            clearTimeoutFn(seekRebuildTimer);
            seekRebuildTimer = null;
        }
        if (phaseAdvanceTimer !== null) {
            clearTimeoutFn(phaseAdvanceTimer);
            phaseAdvanceTimer = null;
        }
        clearSettleTimer();
        settleQuietly(pending);
        revokeAllEntries();
        current = null;
        next = null;
        const records = [proc, launching].filter(Boolean);
        await Promise.all(records.map(record => retireProcess(record, { graceful: true })));
    };

    /**
     * app.exit 之类马上就走的路径：同步杀掉所有 mpv，不等也不推状态。会话从此收掉：之后的 load / listDevices /
     * preloadNext 不再拉起 mpv，正在检测或连 IPC 的那次拉起一落地就被杀掉。
     */
    const killSync = () => {
        disposed = true;
        clearIdleTimer();
        clearClockTimer();
        if (seekRebuildTimer !== null) {
            clearTimeoutFn(seekRebuildTimer);
            seekRebuildTimer = null;
        }
        if (phaseAdvanceTimer !== null) {
            clearTimeoutFn(phaseAdvanceTimer);
            phaseAdvanceTimer = null;
        }
        clearSettleTimer();
        // 还在连 IPC 的那个：让它的启动立刻失败（Windows 上不再等管道），catch 里按 'stopped' 收尾。
        launching?.failStartup(createHifiError('LOAD_FAILED', 'stopped'));
        for (const record of [proc, launching, ...dying]) {
            if (!record) continue;
            record.intentional = true;
            if (record.killTimer !== null) {
                clearTimeoutFn(record.killTimer);
                record.killTimer = null;
            }
            killChild(record);
            closeClient(record);
        }
        proc = null;
        launching = null;
        dying.clear();
        settleQuietly(pending);
    };

    return {
        configure,
        listDevices,
        load,
        play,
        pause,
        seek,
        prepareSeek,
        stop,
        reopenOutput,
        setLoopFile,
        preloadNext,
        clearNext,
        getSnapshot,
        dispose,
        killSync,
    };
};

module.exports = {
    OBSERVED_PROPERTIES,
    OUTPUT_PHASE,
    toAudioParams,
    toTrackInfo,
    toDevice,
    parseAlsaCards,
    parseAlsaPlaybackPcms,
    listAlsaHwDevices,
    mergeAlsaHwDevices,
    createMpvSession,
};
