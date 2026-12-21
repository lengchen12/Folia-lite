# 音频工作台「看这首」可视化升级计划

> 状态：计划（2026-12-21）
> 范围：`src/components/audio-workspace/sections/InspectSection.tsx`（「看这首」）新增/升级：整曲声谱图、实时频谱升级（**64 段 + 4096 点 FFT**）、六频带能量、综合响度 LUFS-I + 采样峰值、整曲波形/瞬态、立体声相位示波器（Vectorscope）。
> 关联：[audio-workspace.md](audio-workspace.md)（看这首 P4 只读观察区）、[hifi-shadow-spectrum.md](hifi-shadow-spectrum.md)（影子频谱）、[perf-budget.md](perf-budget.md)、[perf-round-2.md](perf-round-2.md)（画布像素上限 `readCanvasPixelCap`）。

## 一、拍板摘要（本轮已确认）

用户（2026-12-21）确认的落地方向：

1. **频谱链路升级走「64 段 + 4096 点 FFT」**：不碰 64 段段数契约，不改变每帧 141 字节 / 60fps / 帧格式，只加分析 CPU（约 1.7–2.2×）。`electron/spectrum/analysis.cjs` 的 `ALGORITHM_VERSION` 4→5，旧缓存自然失效。
2. **整曲声谱图**：复用影子频谱整首帧（时间 × 64 对数频段 × dB 字节热力图 + 播放头）。HiFi 路由已在内存；Web 路由统一在本卡触发 `ensureSpectrumFromFile`/`loadSpectrum`（主进程 mpv 二次解码，首次数秒、之后命中磁盘缓存）。
3. **相位示波器（Vectorscope）**：
   - Web 路由：实时，`ChannelSplitter` + 双 `AnalyserNode`（`getFloatTimeDomainData`），不改变输出图、不碰 `electron/hifi/**`。
   - HiFi 路由：离线整曲解码（`readTrackBytes` + `decodeTrackAtRate` 22.05k）画整曲 goniometer + 相关系数 `r` / Side-Mid dB；单声道显示「无相位信息」。
4. **其余按原计划**：实时频谱 Peak Hold + 慢速平均曲线；六频带能量；LUFS-I + Peak（读 `TrackProfile`，缺时给「开始分析」按钮）；波形/瞬态与 Vectorscope 共用一次离线解码 + worker + IDB 缓存。
5. **只读边界**：所有新卡片不改变播放状态（不 seek、不切歌、不改音量/路由/效果）。「开始分析」类按钮只触发后台分析。不新增依赖、不出网、不改 `electron/hifi/**`。
6. **不做**：1024 线性 bin 高分辨率声谱（要改帧格式与 2GB 缓存预算）、HiFi 路由下的实时 LUFS 仪表（无实时 PCM）、True Peak/LRA/LUFS-M/S（后续批次）。

## 二、现状与数据源（代码事实）

| 数据 | 位置 | 事实 |
| --- | --- | --- |
| 实时 64 段 `bands` | `src/stores/motionSignals.ts:27-39`；Web 源 `usePlaybackAudioBridge.ts:180`（`fftSize=2048`、`smoothing=0.6`、-100..0 dB）；`usePlaybackVisualizerBridge.ts:231-236` 合 64 段；HiFi 源 `:272-285` 读影子频谱 | `motionSignals.bands` 为 `Uint8Array(64)`，20Hz–16kHz 对数段；HiFi 路由还写 `spectrum`（1024 线性 bin） |
| 频段边界 | `src/utils/spectrumBands.ts:12-52`；主进程同式复刻 `electron/spectrum/analysis.cjs:19-50` | `SPECTRUM_FFT_SIZE=2048`、`BIN_COUNT=1024`、`BAND_COUNT=64`、`LOW_LINEAR_BANDS=12`、20–16000Hz；低 12 段各 1 个 bin（21.5Hz/bin） |
| 影子频谱帧格式 | `electron/spectrum/analysis.cjs`（`FFT_SIZE 2048`、`HOP 735`、`FRAME_RATE 60`、`FRAME_BYTES=64+5+72=141`、`HEADER_BYTES=26`、`ALGORITHM_VERSION=4`）；`electron/spectrum/cache.cjs` | 磁盘缓存 key 含 `version/rate/fft/hop/bands/bars`；2GB LRU；4 分钟≈2.2MB；分析在 utilityProcess，8ms 切片让路；现有实测 4.5min 曲 FFT 931ms（优化版）/1538ms（基线），解码 0.48s |
| 影子频谱渲染端状态 | `src/components/app/playback/bridges/shadowSpectrumSource.ts`（`SHADOW_BAND_COUNT=64`、`SHADOW_FRAME_BYTES=141`；`state={key,header,frames}`） | 整首全部帧已在内存（`loadSpectrum` 整包拉取），但只导出 `sampleShadowSpectrum`/`shadowSpectrumLinear`，**没有整帧访问导出** |
| 影子频谱同步 | `src/components/app/playback/bridges/useShadowSpectrumSync.ts:44` 起 | `!isHifiActive` 时清空并返回；流程 `getLocalSong` → `getFileFromLocalSong` → `ensureSpectrumFromFile` → `loadSpectrum` → `setShadowSpectrum`；进度/失败走 `useSpectrumStatusStore` |
| 整曲 PCM 分析通道 | `src/services/analysis/trackBytes.ts:114-180`（`loadTrackBytes`/`decodeTrackAtRate`）、`trackAudio.ts:137-173`（`decodeAtRate` 22.05k、`toMidSide`）；`services/automix/analysisOffThread.ts` + `src/workers/automixAnalysis.worker.ts` 是单例 Worker + 主线程回退的现成范式 | `readLocalTrackFile`、`readTrackBytes(song, key, representation)`；`decodeTrackAtRate(key, rate, bytes, decode, who, source)` 合并同曲并发解码；`toMidSide` 对 `numberOfChannels<2` 返回 `side:null` |
| 响度/响度缓存 | `src/services/automix/signalAnalysis.ts`（`measureProgramLoudness`）；`trackProfile.ts:27,36,219-227`（`TRACK_PROFILE_VERSION=10`、`PROFILE_SAMPLE_RATE=22050`、`programLoudness`/`peak`）；`profileService.ts:131-144`（`automix_profile_${key}`、`readStoredTrackProfile`、`onProgramMeasured`/`onTrackProfile`） | 现成 BS.1770 综合响度 + 采样峰值；`ensureTrackProfile` 只测 `wanted` 集合内的曲（`:335` 检查），**当前离线仓库没有任何 `setAnalysisScope` 调用者** → 按需分析需要新入口（见 4.5） |
| 拍点分析卡片范式 | `InspectSection.tsx:193-299`（`getTrackBeatGrid`，没有结果给「开始分析」按钮；`readStoredBeatGrid`） | 「开始分析」按钮 + 缓存读写 + rAF 画布，是响度/波形按钮要照抄的交互 |
| 存储缓存路由 | `src/services/repositories/cacheRepository.ts:21-51`、`cacheUsage.ts:27-78` | 新前缀必须登记到 `getCacheTableName` 和 `matchesCategory`，否则清除分析缓存和统计口径不会带上 |
| 画布像素上限 | `src/components/visualizer/renderQuality/useCanvasPixelCap.ts`（`readCanvasPixelCap`/`useCanvasPixelCap`）、`lyricRenderQuality.ts`（`resolveLyricPixelRatio(base, scale, cap)`） | 新画布一律按 `readCanvasPixelCap()` 封顶，不绕过用户设置 |
| 约束 | `AGENTS.md`、`docs/plans/audio-workspace.md:77-87` | 只读观察；逐帧值不进 React state；不新增依赖；不写用户文件；零出网；`electron/hifi/**` 冻结点不碰 |
| 多语言 | `src/i18n/locales/{zh-CN,en,in}.ts:818-828`（`audioWorkspace.inspect*`） | 新增文案三份都要加 |

## 三、架构总览

```
主进程（现有）                         渲染层新增
─────────────────────────────         ────────────────────────────────────────────
mpv sidecar → analysis.cjs(4096)      usePlaybackAudioBridge (AnalyserNode 4096)
      ↓ 缓存 v5                              ↓ 2048 bin → 64 bands（现有桥，改映射）
ensureSpectrumFromFile / loadSpectrum  ──→ useInspectSpectrum（新建，HiFi/Web 共用 ensure）
      ↓ frames (64 段 × 60fps)                ↓
shadowSpectrumSource (加整帧读取导出)   InspectSection
                                              ├─ LiveSpectrumCard   （Peak Hold + 平均线）
                                              ├─ SpectrogramCard    （整曲热力图 + 播放头）
                                              ├─ BandEnergyCard     （6 频带能量）
                                              ├─ LoudnessCard       （LUFS-I + Peak，读 profile）
                                              ├─ WaveformCard  ─┐
                                              └─ VectorscopeCard ┘ 共用 inspectVisuals 服务
                                                     ↓
readTrackBytes → decodeTrackAtRate(22050) → Worker(pure) → IDB 缓存 inspect_visuals_*
（Web 路由 VectorscopeCard 另走实时立体声 tap：playbackGraph 加 ChannelSplitter+双 Analyser）
```

设计原则：

- **逐帧值绝不进 React state**：所有 rAF 循环只写 ref/画布/直接改 DOM 属性；React state 只存「歌曲 key、状态枚举、进度、加载后的非帧数据」。
- 新画布全部受 `readCanvasPixelCap()` 封顶；`ResizeObserver` 防抖重绘；`active=false` 或不挂载即停 rAF（`AudioSectionBody.tsx:12-13` 已保证切分区卸载整块）。
- 纯计算抽成无副作用模块，方便 Node 下单测；Worker 只 import 纯函数，主线程回退结果一致（照抄 `analysisOffThread.ts:5-15` 的原则）。
- 所有读取歌曲文件只读；不改写 IDB 里的曲库表，不写用户目录。

## 四、分项详细设计

### 4.1 阶段 1（先做）：64 段 + 4096 点 FFT

**为什么先做**：后续声谱图频谱轴、`bands` 边界、`spectrum` 线性 bin 长度（1024→2048）都依赖新边界；单独一提交、可独立回退。

改动点：

1. `src/utils/spectrumBands.ts`
   - `SPECTRUM_FFT_SIZE = 4096`；`SPECTRUM_BIN_COUNT = 2048`；导出 `SPECTRUM_BIN_HZ = SPECTRUM_SAMPLE_RATE / SPECTRUM_FFT_SIZE`（≈10.77Hz）。
   - 保持 `BAND_COUNT=64`、`LOW_LINEAR_BANDS=12`、`BAND_MIN_HZ=20`、`BAND_MAX_HZ=16000`。`chartBandEdges()` 公式不变：12 个线性单 bin（10.77–129.2Hz）+ 52 个对数段到 16000Hz（顶层约 +9.5%/段）；`SPECTRUM_BAND_EDGES` 仍是 64 条。
   - 导出 `bandIndexRange(minHz, maxHz): [from,to]` 纯函数，统一把 Hz 换成 bin 区间（替代各处的硬编码 21.5），`chartBandPosition` 不变。
2. `electron/spectrum/analysis.cjs`
   - `FFT_SIZE=4096`、`BIN_COUNT=2048`、`ALGORITHM_VERSION=5`；导出 `BIN_HZ`（`SAMPLE_RATE/FFT_SIZE`）。
   - `binRange` 使用 `BIN_HZ`，删掉硬编码 `WEB_BIN_HZ=21.5`（`:19-50` 附近）；`BANDS` 用与渲染端相同公式生成（已有测试 `test/unit/electron/spectrumAnalysis.test.ts` 对拍两边）。
   - 帧布局不变：`FRAME_BYTES=141`、`HOP=735`、`FRAME_RATE=60`、聚合 5 段（bass/lowMid/mid/vocal/treble 的 Hz 区间不变）、Monet 72 条不变、`HEADER_BYTES=26`、`MAGIC` 不变。
   - `frameAt` / `peakBins` / `monetBars` / `encodeFrames` / `parseFramesFile` 都用导出常量重建，不新增字段。
3. 缓存：`electron/spectrum/cache.cjs` 的 `keyFor` 已把 `version/fft` 编进 key，无需改；旧 v4 `.frames` 成为不可达文件，由既有 2GB LRU `prune` 淘汰（可顺手在缓存清理里加一句「旧版 key 不再命中」的注释）。
4. Web 路由 `src/components/app/playback/bridges/usePlaybackAudioBridge.ts`
   - `:180` `analyser.fftSize = SPECTRUM_FFT_SIZE`（4096）。`minDecibels/maxDecibels = -100/0`、`smoothingTimeConstant=0.6` 不变。
5. `src/components/app/playback/bridges/usePlaybackVisualizerBridge.ts`
   - `linearBinsToLogBands`（`:39-52`）：按新的 `SPECTRUM_BAND_EDGES`（bin 0..2047）取峰值。
   - `getEnergy`（`:231-236` 一带）：用 `bandIndexRange(minHz,maxHz)` / `SPECTRUM_BIN_HZ`，删除硬编码 `21.5`；`bufferLength = analyser.frequencyBinCount`（2048）。
   - HiFi 分支 `:272-285` 读取 `sampleShadowSpectrum` 聚合与 `shadowSpectrumLinear`（见下）。
6. `src/components/app/playback/bridges/shadowSpectrumSource.ts`
   - `WEB_BIN_HZ = SPECTRUM_BIN_HZ`、`WEB_BIN_COUNT = SPECTRUM_BIN_COUNT`（2048）；`shadowSpectrumLinear` 输出 2048 bin 数组（64 段对数插值按新的段边界）。
   - `SHADOW_BAND_COUNT=64`、`SHADOW_FRAME_BYTES=141` 不变。
7. `src/services/visualizer/audioSpectrumProfile.ts` 及相关注释/测试
   - `sampleRawSpectrumProfile` 按 `rawSpectrum.length` 归一，理论形状不变，但常量假设（bin 6 等）与阈值测试需要复核；`audioSpectrumProfile.test.ts` 与 `AudioOverlay` 等消费者注释同步。
8. `test/unit/electron/spectrumAnalysis.test.ts`：`FFT_SIZE 4096`、`BIN_HZ≈10.77`、`BANDS` 条数 64、`LOW_LINEAR_BANDS 12`、`BANDS[63].toHz≈16000`、`frameCountFor` 的 88200 用例按新公式更新；`test/unit/spectrum/shadowSpectrumSource.test.ts` 线性数组长度 1024→2048；`test/unit/electron/spectrumCache.test.ts` 无需改语义；`test/unit/visualizer/audioSpectrumProfile.test.ts`。
9. 文档：`docs/plans/hifi-shadow-spectrum.md` 的「数据量/分辨率」数字补一段「2026-12-21 升级到 4096 点后 …」或在本文档记录；`analysis.cjs` 顶部版本注释更新。

性能估算与验收：

- 4.5 分钟曲：FFT 基线约 0.9s（优化版）→ 4096 后约 1.6–2.0s；更保守验收上限 2.5s（utilityProcess 内，8ms 切片仍让路，不影响主线程/播放）。
- 帧数与文件大小严格不变：`FRAME_BYTES=141`，2GB 缓存仍约 900 首。
- Web 路由 `AnalyserNode` 2048 输出 bin 的每帧 `getByteFrequencyData` 成本可忽略（2048 字节），30fps 读取不变。
- 回退：单提交 revert 即回 2048/版本 4（旧缓存仍会重新可读；版本 5 文件由 LRU 清理）。

### 4.2 阶段 2：整曲声谱图（Spectrogram）

数据来源与同步：

- `shadowSpectrumSource.ts` 新增只读导出 `shadowSpectrumSnapshot(): { key: string; header: ShadowSpectrumHeader; frames: Uint8Array } | null`（返回内部引用，不复制；调用方只读）。`header` 已含 `durationMs/frameRate/frameCount/bandCount` 等。
- 新建 `src/services/spectrum/inspectSpectrum.ts`（或 `src/hooks/useInspectSpectrum.ts`）：
  - 输入 `{ song, active }`；用 `getPlaybackAnalysisKey(song)` 判同曲。
  - active 且当前无该 key 的 ready 影子帧时，按 `useShadowSpectrumSync.ts` 同一流程把「请求曲、读本地文件、ensure、load、setShadowSpectrum、settleSpectrumStatus」抽成共享函数 `requestSongSpectrum(song, { onProgress })`；同一 key 的并发请求合并（模块级 in-flight Map），HiFi 的 `useShadowSpectrumSync` 改为调用该函数（行为不变，只是去掉重复代码）。
  - Web 路由：同样走 `getLocalSong` → `getFileFromLocalSong` → `ensureSpectrumFromFile`（主进程只读本地文件、用辅助 mpv 解码，零网络）→ `loadSpectrum`；状态复用 `useSpectrumStatusStore`（`preparing/failed/ready` 与 `percent` 已在 `InspectSection` 用于旧卡片进度提示，见 `inspectSpectrumPreparing/Failed`）。
  - 切歌/卸载：取消订阅、停止 rAF；已加载的帧留在模块级状态（与 HiFi 现状一致，一首曲 ~1–2MB）。
- 「开始分析」还是自动：声谱图数据就是播放链路本来就要的（HiFi 路由继续随播放自动生成；Web 路由首次进入本卡时自动触发一次 ensure，因为成本是后台 mpv 解码+切片，不阻塞播放）；失败时显示 `inspectSpectrumFailed { reason }`，允许重试按钮（清状态后重新 ensure）。

渲染（新 `src/components/audio-workspace/inspect/SpectrogramCard.tsx` + 纯函数 `spectrogramImage.ts`）：

- 画布 CSS 高 140px、宽 100%（`ResizeObserver` 防抖）；像素比 `resolveLyricPixelRatio(window.devicePixelRatio || 1, 1, readCanvasPixelCap())`。DOM 绘制坐标轴/色标文字（不逐帧改）。
- 离屏生成热力图：`ImageData(width, 64)`（或 width×height 映射到 64 段，纵向每段 ~2px 可先 `64` 行再 canvas `imageSmoothingEnabled` 放大，省时）；每列把时间区间 `[x/W*duration, (x+1)/W*duration]` 内的帧对每段取均值（帧数极少时取最近帧）；`value ∈ [0,255]` 经 6 档色带 LUT 映射到颜色。
  - 色带：暗色主题 `#070b14 → #10243a → #1f5f6b → #c9963a → #fff1c4`；亮色主题另给一套浅底深色 LUT（按 `useSettingsKitTheme` 的 `isDaylight` 或现有主题判断方式取，实施时对齐 `InspectSection` 现有取色方式）。
  - 背景透明/与卡片底色协调；画完后 `putImageData` 到离屏 canvas，主 canvas 每帧只 `drawImage` + 播放头线（避免每帧重建 ImageData）。
- 坐标：横轴时间刻度 0 / ¼ / ½ / ¾ / 总时长（mm:ss）；纵轴频段标签用新边界挑 20/100/1k/4k/16k Hz 对应段位置；色标 -100 / -60 / -20 / 0 dB（8 位字节映射 -100..0dB 的口径见 `analysis.cjs` 的 `byteFromMagnitude`，沿用）。
- 播放头：rAF 读 `currentTime` MotionValue（`motionSignals`/现有播放时间信号；若当前 `InspectSection` 未订阅时间，则从 `usePlaybackStore` 的 MotionValue 取只读引用，绝不 setState），`transform: translateX(...)` 定位 1px 竖线；`active=false` 停止。
- 性能：单次 ImageData 生成约 width×64 像素（≈4 万像素，几毫秒内），只在 data/width/theme 变化时重算；rAF 每帧只一次 `drawImage` + 一条线；无 React 渲染。帧数据只读引用，不复制、不缓存第二份。
- 状态与边界：
  - 无歌曲：提示 `inspectSpectrogramEmpty`；非本地曲（不应出现于本仓离线库）如实显示无数据。
  - 准备中：`inspectSpectrumPreparing { percent }`；失败：`inspectSpectrumFailed { reason }` + 重试按钮。
  - 极短曲（帧数 <2 或时长 0）：显示 `inspectSpectrogramTooShort`，不画空图。
  - 主题切换：LUT 变化触发重算（ImageData 重生成一次即可）。
- 文案/文案键（三语都加）：`inspectSpectrogramTitle`「整曲声谱图」、`inspectSpectrogramHint`「64 对数频段 · -100–0 dB · 整曲」、`inspectSpectrogramEmpty`、`inspectSpectrogramTooShort`、`inspectSpectrogramRetry`。位置：三份 locale 文件的 `audioWorkspace` 块（zh-CN/en/in 的 `inspect*` 一组之后）。

测试：

- `spectrogramImage` 纯函数：列平均、单帧/超短曲、宽度大于帧数的取最近帧、色 LUT 边界（0/255）、时间映射。
- 组件测试（jsdom `getContext` mock 返回 null 时不得抛错，照 `audioWorkspaceSections.test.ts:215-224` 的现有做法）：无数据/准备中/失败/就绪四态；active=false 不启动 rAF。
- hook 测试（mock `spectrumClient`）：active 触发 ensure；已有 ready key 不重复请求；相同 key 并发合并；失败 settle 状态。

### 4.3 阶段 2 同时：实时频谱分析仪增强

把 `InspectSection.tsx:38-120` 的 `drawSpectrum`/`SpectrumCanvas` 抽到 `inspect/LiveSpectrumCard.tsx` + 纯算术 `inspect/spectrumMeterMath.ts`（不改数据源，不新增设置项/存储 key）：

- **Peak Hold**：`peak: Float32Array(64)`；每帧 `v = bands[i]`，若 `v >= peak[i]` 则 `peak[i]=v; holdUntil[i]=t+0.5s`；否则过了 hold 后按 ≈30 dB/s 衰减（字节标度下 ≈76.5 units/s）。绘制为细横杠（2px）叠在柱顶或短竖线。
- **长期平均曲线**：`avg: Float32Array(64)`，指数滑动平均 `alpha = 1 - exp(-dt/3s)`；`avg[i] += (v - avg[i]) * alpha`；画成 1px 折线（颜色与柱区分）。
- dB 范围保持 -100..0（现有纵轴标签 0/-20/-40/-60/-80 不变）；频率刻度不变。歌曲切换（`analysisKey` 变化）清空 `peak/avg`。
- 画布继续 30fps 重绘（`REDRAW_MS = 1000/30`）；DPR 按 `readCanvasPixelCap()` 封顶；柱/线全部走 ref，不进 React state。
- 测试：`spectrumMeterMath.test.ts`（hold 期间不下落、hold 后线性衰减、attack 立即跟上、EMA 时间常数、切歌清零）；绘制路径在 `getContext=null` 时安全。

### 4.4 阶段 3：六频带能量 + 响度与动态卡

**六频带能量**（纯算术，同一份 `bands`）：

- 新 `inspect/bandEnergy.ts`：按频率边界把 64 段加权分配到 6 组：Sub 20–60Hz、Bass 60–250Hz、LowMid 250–500Hz、Mid 500–2000Hz、HighMid 2000–6000Hz、High 6000–16000Hz（与 64 段边界求重叠比例；边界不在 64 段上时按 Hz 重叠比例拆权重，权重之和为 1）。
- 每组：瞬时能量（段字节→dB，按权重取平均能量线性域再转 dB）、线性占比条（6 条占总量的百分比）、慢速平均（EMA 3s，与 4.3 同常数）。
- DOM 用 6 行固定结构，每帧 rAF 只更新 transform 宽度与 `textContent` 的 dB 数字（≤30fps），不 setState；画布换条状图也可，二者取一，推荐 DOM（可选中文本、易做主题）。
- 测试：权重和=1、边界覆盖无重叠无遗漏、静音（全 0）→ -100、全 255 → 0dB、中频段分段映射。

**响度与动态（LUFS-I + Peak）**（新 `inspect/LoudnessCard.tsx`）：

- 数据读取：`readStoredTrackProfile(analysisKey)`（`profileService.ts:142`）→ 有 `programLoudness` 与 `peak` 时显示「综合响度 −x.x LUFS（BS.1770）」与「采样峰值 −x.x dBFS」（`20*log10(peak)`）；`loudness`（RMS dBFS）可作副行。`programLoudness == null || peak == null` 视为未测。
- **按需分析 API**（关键，`profileService.ts:335` 会丢弃不在 `wanted` 的曲，且仓库已无 `setAnalysisScope` 调用者）：
  - 在 `profileService.ts` 增加导出 `ensureTrackProfileOnDemand(song: SongResult): Promise<void>`：内部维护一个 `onDemand` Set（按 `getPlaybackSongKey`，或在 `ensureTrackProfile` 的 `ProfileRequest` 增加 `onDemand?: boolean` 并让 `:335`/`:390` 的 `wanted.has(scopeKey)` 改为 `wanted.has(scopeKey) || onDemand.has(scopeKey)`）；调用 `ensureTrackProfile({ song, wantGrid: false, enableMediaCache: false })`，finally 清理该 key。串行队列、同曲 inFlight 去重、读字节/解码/`measureProgramLoudnessOffThread` 全部复用现有链路，不碰播放。
  - 注意 `needsGrid` 在 `wantGrid:false` 时为 false；已完整存有 profile 时直接 `remember` 返回（不改版本号、不重测）。
  - 进程/库副作用：只在 IDB `metadata_cache` 写 `automix_profile_*`（既有行为），不发网络。
- 交互：卡片首次显示读一次存储；「开始分析」按钮触发 `ensureTrackProfileOnDemand`，按钮期间显示「分析中…」；用 `onProgramMeasured` / `onTrackProfile` 事件或 await 完成后重读 `readStoredTrackProfile` 刷新数字（await 后读即可，事件用于其它入口同曲更新）；失败/无权重：显示原因提示（`describeProfileState(song)` 可读，见 `profileService.ts:209`）。不自动触发（与拍点卡片一致，遵循只读区规则，避免打开面板就解一遍整曲）。
- 文案键：`inspectLoudnessTitle`、`inspectLoudnessIntegrated`、`inspectLoudnessPeak`、`inspectLoudnessAnalyse`、`inspectLoudnessAnalysing`、`inspectLoudnessUnavailable`、`inspectLoudnessHint`（三语）。
- 测试：mock `readStoredTrackProfile`/`ensureTrackProfileOnDemand`：未测显示按钮、点击调用一次、完成后显示正确数字与单位、缺失字段/失败状态；`ensureTrackProfileOnDemand` 在 `wanted` 为空时仍完成并清理去重（Node 单测 mock 缓存与解码）。

### 4.5 阶段 4：波形 / 瞬态 + 立体声相位示波器（共用一次离线解码）

**服务与纯计算**（新文件）：

- `src/services/analysis/inspectVisuals.ts`：纯函数（无 DOM/Worker 依赖，Node 可测）：
  - 输入：`{ left: Float32Array, right: Float32Array | null, sampleRate, durationSec, buckets = 1024 }`。
  - 波形：每桶左右/单声道 min/max 峰值（线性 -1..1 量化为 Int16 或 Float32 缓存）；RMS 包络（同桶）；瞬态点：先对 20ms 短时 RMS 求 dB 包络，相邻 100ms 窗口上升 ≥6dB 且为局部最大时记一个事件（秒），上限 64 点，合并间隔 <120ms 的相邻点；峰值 dBFS 与削波样本数（|x| ≥ 0.999 计数，作为「削波」提示）。
  - Vectorscope（立体声时）：按步长 8 抽样（22.05k → 2756 对/秒，4 分钟约 66 万对，worker 内临时，算完丢弃），旋到 goniometer 坐标 `u=(L−R)/√2`、`v=(L+R)/√2`（clamp 到 [-1,1]），累加 96×96 网格计数，输出对数压缩后的 `Uint8Array(9216)`；相关系数 `r = ΣLR / sqrt(ΣL²·ΣR²)`（分母 0 → 0）；`sideToMidDb = 20·log10(sqrt(Σ((L−R)/2)²) / sqrt(Σ((L+R)/2)²))`（guard 0）；`stereo: false` 时 `r=1`、`sideToMidDb=null`。
  - 输出 struct：`InspectVisuals { version, analysisKey, durationSec, sampleRate, buckets, peakMin: Int16Array, peakMax: Int16Array, rms: Int16Array, transients: Float32Array, stereo, correlation, sideToMidDb, clipCount, gonioSize: 96, gonio: Uint8Array }`（≈14KB/曲，可直接进 IDB）。
- `src/services/analysis/inspectVisualsOffThread.ts`：沿用 `analysisOffThread.ts` 的单例 Worker/`Worker` 不存在或失败即主线程回退模式（`new Worker(new URL('../../workers/inspectVisuals.worker.ts', import.meta.url), { type: 'module' })`；`decline`、pending map、`postMessage` 结构化克隆；结果数组 transferable）。
- `src/workers/inspectVisuals.worker.ts`：只 import `computeInspectVisuals`；不碰 DOM/音频图/Electron（与 `automixAnalysis.worker.ts` 同样的边界注释）。
- `src/services/analysis/inspectVisualsService.ts`：业务编排：
  1. `readTrackBytes(song, analysisKey, representation)`（经 `getPlaybackAnalysisTarget`）→ 失败/`skipped` 返回原因不缓存（会话内 short 缓存可省，不写负缓存）。
  2. `decodeTrackAtRate(analysisKey, 22050, bytes, decodeAtRate, 'inspect visuals', 'own')` → AudioBuffer（合并并发；不保留；返回后不读 bytes 引用）。**立体声确认**：`decodeAtRate` 当前用 `OfflineAudioContext(1,1,rate)`（`trackAudio.ts:143`）；实现时先确认解码出的 `buffer.numberOfChannels` 对立体声文件是否为 2（`toMidSide:163` 的路径依赖这一点）。若实测被混成单声道：新增 `decodeStereoAtRate(bytes, sampleRate)` 用 `new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(bytes)` 仅本服务使用（不改现有 `decodeAtRate`），并加单测 mock 双声道。
  3. 取 `left=buffer.getChannelData(0)`、`right=numberOfChannels>1 ? getChannelData(1) : null`；调用 `computeInspectVisualsOffThread({ left, right, ... })`。参数中大数组用 transfer：先 `left.slice()`/`right.slice()` 再 transfer，避免 detach 原 AudioBuffer（或直接克隆给 worker，42MB 峰值短时；按每 4 个样本降采样后再传可降到 ~10MB，波形精度足够 → 规定先主线程按步长 2–4 预抽稀给 worker 做波形，Vectorscope 用步长 8 抽样；抽稀逻辑也放纯函数并测试）。
  4. 写缓存 `saveToCache('inspect_visuals_' + analysisKey + '_' + version, visuals)`，版本常量 `INSPECT_VISUALS_VERSION = 1`，命中优先；清除分析缓存会清掉（见下）。
  5. 提供 `readStoredInspectVisuals(key)`、`ensureInspectVisuals(song, { onProgress? })`。
- 缓存登记：`cacheRepository.getCacheTableName` 的 metadata_cache 条件（`:35-49`）加入 `key.startsWith('inspect_visuals_')`；`cacheUsage.matchesCategory` 的 `'analysis'` 分类（`:43-68`）同样加入该前缀；检查仓库中其它前缀清单测试（`test/unit/repositories/*`、`test/unit/services/*cache*`、`dev/dedicatus` 边界/存储检查）并补断言。

**卡片 UI**：

- `WaveformCard.tsx`：状态 `idle（没有缓存）→ analysing → ready / failed`；没有缓存时给「开始分析（波形与相位）」按钮，点击后 `ensureInspectVisuals(currentSong)`（同时算好波形+相位，两个卡片共享同一份服务结果/缓存）；进度提示文字（用 `inspectVisualsAnalysing`，可加阶段：解码→计算）。画布高约 120px，整曲 min/max 包络（柱/填充）+ RMS 包络细线 + 瞬态竖线（顶部小刻度）+ 播放头（同 4.2 的 rAF 方式）；纵轴 -1/0/+1 或 -60..0 dBFS 标签；横轴时间刻度同声谱图；DPR 封顶。
- `VectorscopeCard.tsx`：
  - **离线（HiFi 路由与 Web 无实时 tap 时）**：画 96×96 gonio 密度图（方形画布，`ImageData` 上采样、对数色 LUT，与主题适配），叠 45° 参考轴（L/R 方向标签或 M/S 轴）与同心参考圈；下方统计行：`相关系数 r = 0.xx`（颜色提示：r<0.2 警告、|r|<0.5 偏宽、≥0.5 正常，仅文案）、`Side/Mid = -x.x dB`；`stereo=false` 显示 `inspectVectorscopeMono`「单声道源：无立体声相位信息」，不画假数据。变化不重算（整曲静态），数据来自缓存对象（不复制）。
  - **Web 路由实时**：`usePlaybackRoute`/现有路由判断为 Web 且正在播放时，改用实时立体声 tap 画最近窗口的散点/密度（每帧累积带衰减的 96×96 计数或直接画 2048 个点，rAF ≤20fps）；同时在 4.6 的 playbackGraph 加立体声 tap（见下）。实时模式下统计行显示瞬时 r / Side-Mid（窗口 2048 样本）；暂停时保留最后一帧并标注；切歌清空。
  - **实时立体声 tap**（新 `src/services/analysis/stereoTap.ts` + 在 `src/services/playbackGraph.ts` 接线）：
    - `buildPlaybackGraph` 里在 `gainNode → analyser → destination`（`:100-101`）现有链路之外，从 `fadeNode`（效果与淡入淡出之后、音量推子之前，保证静音/低音量不影响相位图幅度，也反映均衡/效果后的实际立体声）接 `ChannelSplitter(2)`；`splitter.connect(analyserL, 0)`、`splitter.connect(analyserR, 1)`，两个 `AnalyserNode`（`fftSize=2048`、`smoothingConstant=0`、`minDecibels=-100/maxDecibels=0`）各自经一个 `GainNode(gain=0)` 连到 `destination` 以被图拉动；tap 节点对象挂在返回的 `PlaybackGraph` 上（新增 `stereoTap` 字段；`tests/unit/services/playbackGraph.test.ts` 更新接线断言与顺序注释）。仅在 Web 音频路由存在（buildPlaybackGraph 只在 Web 路由用）。
    - 模块导出 `readLiveStereo(outL: Float32Array, outR: Float32Array): boolean`（取两路 `getFloatTimeDomainData`，长度=2048/131072? 用 `fftSize=2048` 时 time domain 长度 2048；两路同任务内读取，缓冲对齐）。`InspectSection` 不直接依赖 graph 对象，通过该模块读；未接线/非 Web 返回 false → 卡片回退离线整曲图。
- 共用异步编排：`useInspectVisuals(song)` hook 管理 `idle/loading/ready/error`；按钮与两张卡片共享同一 in-flight Promise，切歌后丢弃过期结果（key 校验），卸载停止 rAF（模式同 `useShadowSpectrumSync`）。

文案键（三语）：`inspectWaveformTitle`、`inspectWaveformHint`、`inspectWaveformAnalyse`、`inspectVisualsAnalysing`、`inspectVisualsFailed`、`inspectWaveformClipping`（削波计数提示）、`inspectVectorscopeTitle`、`inspectVectorscopeCorrelation`、`inspectVectorscopeSideMid`、`inspectVectorscopeMono`、`inspectVectorscopeLive`、`inspectVectorscopeStatic`。

测试：

- 纯函数（Node，合成信号）：静音→全 0 与 r=0/sideToMid=null；纯左声道 sin → r=0、side=mid（-0dB? 左右能量相等）；同相双声道 → r=1、sideToMid 很小；反相 → r=-1、sideToMid 很大；单声道 → stereo:false；goniometer 网格计数和=抽样数、坐标 clamp；桶 min/max/RMS 正确；瞬态检测在阶跃脉冲/静音→正弦上的行为；抽稀函数。
- worker/回退：Node 无 `Worker` 时结果与主线程一致（对比一份小输入）；`decline` 后不再建 Worker。
- 服务：mock `trackBytes`/`trackAudio`/`inspectVisualsOffThread`/cache：缓存命中不读字节；`skipped` 不写缓存并返回原因；同曲并发合并；`decodeAtRate` 立体声 2 声道与单声道分支；缓存 key 版本化（版本不同不命中）。
- 组件：无缓存显示「开始分析」、分析中禁用、就绪画布（`getContext=null` 安全）、失败文案；Web 路由走实时 tap 的判定（mock `readLiveStereo`）与 HiFi 回退；单声道提示不画图；rAF 在 inactive 停止。
- 缓存登记：前缀进 metadata_cache / analysis 分类的用例。

### 4.6 界面布局与交互收口

- `InspectSection.tsx` 变成容器：保留顶部歌曲信息/旧「实时频谱」卡（改为 `LiveSpectrumCard`）、拍点卡、歌词对齐卡；新增卡片顺序（在实时频谱之后、拍点卡之前）：**声谱图 → 六频带能量 → 响度与动态 → 波形/瞬态 → 立体声相位**（声谱图与实时频谱视觉关联最近；响度、波形、相位是「整曲分析」一组）。
- 所有卡片沿用现有卡片样式：`rounded-xl bg-[var(--st-fill)] px-3 py-3`、标题 `text-[13px]`、提示 `text-[11px]`；新增块不引入新的设计系统 token；不新增持久化设置项（Peak Hold/平均线固定展示，不做开关）。
- 面板宽度随 `AudioWorkspacePanel`；画布 `ResizeObserver` 跟宽重算；窄宽度下横向轴标签抽稀（只保留两三个刻度）。
- 无障碍/降级：canvas 为空时提供文本摘要（如「声谱图已就绪：4:12，64 段」）；`getContext('2d')` 返回 null 时只显示文本，不崩（jsdom 测试路径）。

## 五、文件与改动点清单

| 文件 | 类型 | 改动 |
| --- | --- | --- |
| `src/utils/spectrumBands.ts` | 改 | FFT 4096/BIN 2048/`SPECTRUM_BIN_HZ`/`bandIndexRange`，边界公式不变 |
| `electron/spectrum/analysis.cjs` | 改 | FFT 4096/ALGORITHM_VERSION 5/去掉硬编码 21.5 |
| `electron/spectrum/cache.cjs` | 注释 | 说明版本 key 自然切换 |
| `src/components/app/playback/bridges/usePlaybackAudioBridge.ts` | 改 | `analyser.fftSize = SPECTRUM_FFT_SIZE` |
| `src/components/app/playback/bridges/usePlaybackVisualizerBridge.ts` | 改 | 64 段映射/能量区间按新 bin；`shadowSpectrumLinear` 2048 |
| `src/components/app/playback/bridges/shadowSpectrumSource.ts` | 改 | 2048 线性映射；导出 `shadowSpectrumSnapshot()` |
| `src/components/app/playback/bridges/useShadowSpectrumSync.ts` | 改 | 改用共享 `requestSongSpectrum` |
| `src/services/spectrum/inspectSpectrum.ts`（或 hook） | 新 | HiFi/Web 共用 ensure+load+去重 |
| `src/components/audio-workspace/sections/InspectSection.tsx` | 改 | 容器化、引新卡、旧频谱绘制移出 |
| `src/components/audio-workspace/inspect/LiveSpectrumCard.tsx`、`spectrumMeterMath.ts` | 新 | Peak Hold/EMA 曲线 |
| `src/components/audio-workspace/inspect/SpectrogramCard.tsx`、`spectrogramImage.ts` | 新 | 热力图 + 播放头 |
| `src/components/audio-workspace/inspect/BandEnergyCard.tsx`、`bandEnergy.ts` | 新 | 6 频带 |
| `src/components/audio-workspace/inspect/LoudnessCard.tsx` | 新 | LUFS-I/Peak + 按需分析按钮 |
| `src/services/automix/profileService.ts` | 改 | `ensureTrackProfileOnDemand`（`onDemand` 放行与清理） |
| `src/components/audio-workspace/inspect/WaveformCard.tsx`、`VectorscopeCard.tsx`、`useInspectVisuals.ts` | 新 | 波形/瞬态/相位 UI |
| `src/services/analysis/inspectVisuals.ts`、`inspectVisualsOffThread.ts`、`inspectVisualsService.ts` | 新 | 纯计算/Worker 封装/缓存编排 |
| `src/workers/inspectVisuals.worker.ts` | 新 | 纯计算 worker |
| `src/services/playbackGraph.ts`、`src/services/analysis/stereoTap.ts` | 改/新 | `fadeNode` 接 ChannelSplitter+双 Analyser，`readLiveStereo` |
| `src/services/repositories/cacheRepository.ts`、`cacheUsage.ts` | 改 | `inspect_visuals_` 前缀登记 metadata_cache + analysis 分类 |
| `src/components/audio-workspace/AudioQuickStrip.tsx` | 可能 | 「看这首」摘要条若需提一句新状态（仅检查，无强需求） |
| `src/i18n/locales/{zh-CN,en,in}.ts` | 改 | 新增 `audioWorkspace.inspect*` 键三份齐全 |
| `test/unit/electron/spectrumAnalysis.test.ts`、`test/unit/spectrum/shadowSpectrumSource.test.ts`、`test/unit/visualizer/audioSpectrumProfile.test.ts` | 改 | 4096/2048 断言 |
| `test/unit/audio-workspace/*`（含 `audioWorkspaceSections.test.ts` 新增 mock） | 改/新 | 新卡片与数学纯函数测试 |
| `test/unit/analysis/inspectVisuals*.test.ts`、`test/unit/workers/*` | 新 | 纯函数/服务/worker 回退 |
| `test/unit/services/playbackGraph.test.ts` | 改 | 立体声 tap 接线断言 |
| `test/unit/repositories/*cache*` | 改 | 前缀登记 |
| `docs/README.md` | 改 | 索引加本文件一行 |
| `docs/plans/hifi-shadow-spectrum.md` | 改（注） | 补 4096 升级说明/实测数字 |

## 六、实施顺序与提交拆分

1. **C1 频谱 4096 升级**（4.1）：`spectrumBands.ts`、`analysis.cjs`、两桥、`shadowSpectrumSource.ts`、测试、文档注记。单独可回退。
2. **C2 实时频谱增强**（4.3）+ 共享 `requestSongSpectrum`：纯前端 + hook 去重，不动主进程。
3. **C3 声谱图**（4.2）：`shadowSpectrumSnapshot`、`useInspectSpectrum`、`SpectrogramCard`、三语文案。
4. **C4 六频带 + 响度卡**（4.4）：`bandEnergy`、`LoudnessCard`、`profileService.ensureTrackProfileOnDemand` 与测试。
5. **C5 离线波形/相位**（4.5 服务 + worker + 缓存登记 + `WaveformCard`/`VectorscopeCard` 离线路径 + 三语文案）：
   - 先确认 `decodeTrackAtRate` 立体声通道行为，必要时补 `decodeStereoAtRate`。
6. **C6 Web 实时相位 tap**（4.5 立体声 tap）：`playbackGraph.ts` + `stereoTap.ts` + `VectorscopeCard` 实时分支 + `playbackGraph.test.ts`。
7. **C7 收口**：布局/响应式/无 canvas 降级、`docs/README.md`、i18n 校验、完整相关测试与门。

每步门（按 AGENTS.md 交付纪律）：`npm run typecheck`、相关 `vitest` 文件（不全量）、`npm run dedicatus`；碰渲染层后开窗肉眼确认（需人工/征得同意；本沙箱内无法起 Electron 时注明，由人来验）。

## 七、缓存 / 版本 / 迁移 / 回退

| 数据 | 位置/键 | 版本策略 | 迁移与清理 | 回退 |
| --- | --- | --- | --- | --- |
| 影子频谱帧 | 主进程磁盘 `electron/spectrum/cache.cjs`，key 含 `version/fft/...` | `ALGORITHM_VERSION 4→5`，FFT 4096 进 key | 旧文件不可达，2GB LRU `prune` 自然淘汰；不需要迁移 | revert C1；旧缓存重组 |
| 波形/相位摘要 | IDB `metadata_cache`，`inspect_visuals_${analysisKey}_v1` | `INSPECT_VISUALS_VERSION=1` 进 key；改算法/采样率则 +1 | 归 analysis 分类，清除分析缓存一并清；体积极小（~14KB/曲）；不写回歌曲表 | 删除该前缀逻辑即恢复无缓存，重新计算 |
| TrackProfile | IDB `metadata_cache`，`automix_profile_*` | 不改 `TRACK_PROFILE_VERSION=10`；只用已有 `programLoudness/peak` | 无迁移；`ensureTrackProfileOnDemand` 只写既有 key | revert C4 |
| 设置/API | 无新设置项、无新存储 key | — | — | — |

## 八、验收矩阵

功能：

- 4096 FFT：主进程与渲染端 `BANDS` 逐条一致（现有对拍测试）；Web 路由实时 `spectrum` 2048 bin、`bands` 64 段；HiFi 路由 `shadowSpectrumLinear` 2048；4 分钟曲声谱图整曲覆盖 0–duration；旧 v4 缓存不再命中且不会出错。
- 声谱图：HiFi 路由进入「看这首」立即可画（若已同步）；Web 路由首次进入显示进度→出图，第二次进入命中缓存即画；播放头随播放移动、暂停停住、切歌重建；主题切换重画一次；无歌曲/失败/超短曲有明确文案。
- 实时频谱：Peak Hold 保持后衰减；平均线平滑；切歌清零；rAF 读写不产生 React 重渲染（可用 Profiler/代码审查断言）。
- 六频带：6 条标签与 dB、慢平均、切歌清零；静音/满幅边界正确。
- 响度卡：有缓存 profile 时直接显示 LUFS-I 与 Peak；无则按钮→分析中→显示；分析过程不打断播放（Web 与 HiFi 路由都验证一次）。
- 波形/相位：按钮一次解码两卡就绪；波形播放头/瞬态标记/削波提示正确；相位图整曲密度 + r/Side-Mid；单声道提示；Web 路由播放时实时相位与暂停行为正确、非 Web 回退整曲图；同曲二次打开不再解码（命中 IDB）。
- 约束：`node tools/check-offline.mjs --summary` 为 0；无新依赖；`electron/hifi/**` 未改；`AudioSectionBody` 切走分区后新卡片定时器/rAF 停止（`active=false` 卸载）。

性能（目标，非现有基线门）：

- 4096 分析：4.5 分钟曲 FFT 耗时记录（前后对比日志/计时字段），目标 ≤ 2.5s 且不增加主线程长任务。
- 进入「看这首」：缓存命中时声谱图首帧 < 50ms、不产生 >50ms 主线程长任务；未命中时主线程不阻塞（ensure 在主进程/子进程，worker 在后台）。
- 波形/相位首次分析：解码约 0.5–1.5s + 计算在 worker（目标 < 300ms/4min）；应用 4 分钟曲后主进程/渲染进程无泄漏（切换 5 首后监听与 rAF 数不增长）。
- 新画布遵守 `readCanvasPixelCap()`（`canvas_dpr_cap` 设 1.0 时画布尺寸随之封顶）。

## 九、不做 / 待拍板

- **不做**：1024 线性 bin（需改 v2 帧格式与缓存预算）；实时 LUFS 仪表（HiFi 无实时 PCM）；True Peak / LRA / LUFS-M/S（后续单独做，先复用 `measureProgramLoudness` 的 100ms 步进数据与 4× 过采样）；点击波形/声谱跳转播放位置（只读区规则：若要做需先问用户）；修改分轨/音量/效果/播放链语义；新增依赖或联网；改 `electron/hifi/**`；扩大 64 段契约（128/192 段需换 FFT 与全部消费者，另行评估）。
- **待拍板（实施时如遇需要再问）**：
  1. 声谱图/相位离线分析按钮文案与是否允许进入分区后自动触发波形分析（当前计划：声谱图自动 ensure、响度/波形按钮显式触发；要改自动分析只需改一个开关，但会带来进入即解码的 CPU 峰值）。
  2. 波形/相位摘要缓存是否需要在「清除分析缓存」时给用户提示（默认并入 analysis 分类一起清）。
  3. Peak Hold 衰减速率（计划 30dB/s、保持 0.5s）与平均窗口（3s）为初值，首版出来后可视觉调一次。

## 十、参考

- 影子频谱与 64 段边界：`docs/plans/hifi-shadow-spectrum.md`、`electron/spectrum/analysis.cjs:15-50`、`src/utils/spectrumBands.ts`、`src/components/app/playback/bridges/shadowSpectrumSource.ts`。
- 现有「看这首」：`src/components/audio-workspace/sections/InspectSection.tsx`、`docs/plans/audio-workspace.md:77-87`。
- 解码/分析基础设施：`src/services/analysis/trackBytes.ts:114-180`、`src/services/analysis/trackAudio.ts:137-173`、`src/services/automix/analysisOffThread.ts`、`src/workers/automixAnalysis.worker.ts`、`src/services/automix/profileService.ts:131-230,315-420`、`src/services/automix/trackProfile.ts:27,36,219-227`。
- 音频图接线：`src/services/playbackGraph.ts:38-113`、`src/components/app/playback/bridges/usePlaybackAudioBridge.ts:165-210`、`src/services/volumeBalance/balanceMeter.ts`（ChannelSplitter 双 Analyser 的现成用法可参考）。
- 缓存路由与 DPR 上限：`src/services/repositories/cacheRepository.ts:21-51`、`cacheUsage.ts:43-68`、`src/components/visualizer/renderQuality/useCanvasPixelCap.ts`、`src/utils/lyricRenderQuality.ts`。

## 十一、实施记录

- **C1（2026-12-21，提交 `2957cc082`）**：`SPECTRUM_FFT_SIZE=4096`/`SPECTRUM_BIN_COUNT=2048`/`SPECTRUM_BIN_HZ≈10.77`，主进程 `ALGORITHM_VERSION=5`、帧格式（141B/60fps/26B 头）不变。文档与实测见 `docs/plans/hifi-shadow-spectrum.md`。
- **C2（2026-12-21，随下一次提交）**：`inspect/spectrumMeterMath.ts`（Peak Hold 0.5 s 保持 + 30 dB/s 回落、EMA 3 s，切歌清零）+ `inspect/LiveSpectrumCard.tsx`（从 `InspectSection` 抽出内联图，30 Hz 重绘，逐帧值只在 rAF）。测试：`test/unit/audio-workspace/spectrumMeterMath.test.ts`、`liveSpectrumCard.test.tsx`。
- **C3（2026-12-21，随下一次提交）**：`shadowSpectrumSource` 加只读 `shadowSpectrumSnapshot()`/`subscribeShadowSpectrum()`/`songId`；`services/spectrum/requestSongSpectrum.ts` 统一取条（in-flight 去重 + 最近 2 首内存缓存 + 状态 store），`useShadowSpectrumSync` 改用它；`inspect/useInspectSpectrum.ts`（HiFi 读影子 ref，Web 仅在可见时请求）；`inspect/spectrogramImage.ts`（纯 RGBA 列平均 + 6 色带 LUT 暗/亮）与 `SpectrogramCard.tsx`（离屏底图缓存 + rAF 播放头，64 频段 × 5 个频率刻度 16k/4k/1k/100/20、5 个时间刻度、色带图例、空/准备/失败重试/超短状态）。文案三语 `audioWorkspace.inspectSpectrogram*`。测试：`spectrogramImage.test.ts`、`spectrogramCard.test.tsx`、`useInspectSpectrum.test.tsx`、`requestSongSpectrum.test.ts`。
- **C4（2026-12-21，随下一次提交）**：`inspect/bandEnergy.ts`（六频带 20–60/60–250/250–500/500–2000/2000–6000/6000–16000，按 Hz 重叠拆 64 段权重并归一，字节→dB→线性，3 s 线性 EMA）+ `inspect/EnergyBandsCard.tsx`（6 行固定 DOM，30 Hz rAF 改 style/textContent）；`inspect/LoudnessCard.tsx` 读 `readStoredTrackProfile` 的 `programLoudness`/`peak`（dBFS），挂 `onProgramMeasured` 先显示已测结果，没测过时给「开始分析」按钮 → `profileService.ensureTrackProfileOnDemand(song)`（独立 `onDemand` 计数表与 `wanted` 取并集，入队放行、`finally` 释放；串行队列/去重/缓存复用 `ensureTrackProfile({wantGrid:false,enableMediaCache:false})`）。文案三语 `audioWorkspace.inspectEnergy*`/`inspectBand*`/`inspectLoudness*`。测试：`bandEnergy.test.ts`、`energyBandsCard.test.tsx`、`loudnessCard.test.tsx`、`profileState.test.ts`（按需放行）。

- **C5（2026-12-21，随下一次提交）**：`services/analysis/inspectVisuals.ts`（纯函数：1024 桶 min/max 包络、RMS、瞬态、立体声 96×96 密度图、相关度 r、Side/Mid dB、削波计数；输入约 22.05 kHz 抽稀 4 倍）+ `inspectVisualsKeys.ts`（`inspect_visuals_<key>_v1`，登记在 `cacheRepository` 的 metadata_cache 与 `cacheUsage` 的 analysis 分类）；`workers/inspectVisuals.worker.ts` + `inspectVisualsOffThread.ts`（单例 Worker + 主线程回退）；`inspectVisualsService.ts`（`readTrackBytes → decodeTrackAtRate(decodeStereoAtRate, stereo=true) → 抽稀(2–4 波形/8 相位) → compute → saveToCache`，按 key 去重 in-flight；`decodeAtRate` 的 1 声道上下文会把立体声混成单声道，故 `trackAudio.ts` 补 `decodeStereoAtRate`（`OfflineAudioContext(2,1,rate)`），`decodeTrackAtRate` 的共享 key 用 `stereo ` 前缀与默认单声道解码分开）；`inspect/useInspectVisuals.ts` 一次分析供两张卡；`inspect/WaveformCard.tsx`（包络 + RMS + 瞬态 + 播放头，空/分析中/失败/削波提示，显式「开始分析」按钮）。测试：`inspectVisuals.test.ts`、`inspectVisualsService.test.ts`、`inspectVisualsCache.test.ts`、`waveformCard.test.tsx`。
- **C6（2026-12-21，随下一次提交）**：`services/analysis/stereoTap.ts`（`registerStereoAnalyserTap`/`readLiveStereo`，2048 点双 Analyser）；`playbackGraph.ts` 在 fadeNode 后接 `ChannelSplitter(2)` + 双 `AnalyserNode(2048)`，各经零增益 GainNode 汇入 volume（不改输出链）；`inspect/VectorscopeCard.tsx`（Web 播放中 20 fps 实时，暂停保留最后一帧标注，HiFi/外部与读不到 tap 时回退整曲离线图；单声道只说明事实）。测试：`vectorscopeCard.test.tsx`、`playbackGraph.test.ts`（新增接线断言）。