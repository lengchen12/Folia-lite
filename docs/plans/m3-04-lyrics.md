# M3-04 逐字歌词生成 —— 调研与可执行规格

> 只读调研，2026-11-26。唯一写操作是新建本文件。结论先行：逐字歌词的**读、解析、渲染、导出**四段都已存在，缺的只是「用音频算出每个字的时间」这一段；而仓库现成的模型运行时只认自带的两个模型（`beat_this`、`htdemucs`），2–3 天内跑不起任何现成的对齐模型。因此本规格把 M3-04 收窄为：**整轨人声 + 无新依赖的「起音/能量 + 单调 DP」字级时间引擎 + 缓存 overlay + 播放层烘焙**；真正的强制对齐单列为 M3-04b，由人拍板。

## 一、现状

### 1.1 逐字歌词今天从哪来

- **发现与优先序**：`src/utils/lyrics/localLyricFormatOrder.ts:6` 定义了六种侧车 `['lrc','vtt','ttml','qrc','yrc','krc']`，`:35` 的 `getLocalLyricFilePriority` 决定同名多格式时用谁（`.fia` 恒为最高优先）。扫描时按用户设置排序取第一个：`src/services/localMusicService.ts:399` 兼容 `track.lrc` 与 `track.mp3.lrc` 两种命名，`:823` 排候选，`:947` 读文件内容进 `localLyricsContent`，`:1044-1054` 落库。
- **解析**：`src/utils/lyrics/LyricParserFactory.ts` 按 `formatHint` 分派到 `src/utils/lyrics/parserCore.ts`：`parseYRC:424`、`parseQRC:505`、`parseTTML:789`、`parseEnhancedLRC:809`、`parseKRC:924`、`parseAwlrc:1125`、`parseLyricsByFormat:1205`。逐字来源就是 qrc/yrc/krc 的单字时间、ttml 的 syllable、增强 lrc 的 `<mm:ss.xxx>` 标签。
- **类型**：`src/types.ts:14` `LyricSyllable`（text/startTime/endTime/endsWithSpace/ruby/obscene/emptyBeat）、`:31` `Word`、`:78` `Line`（`words` + `wordSegments`）、`:108` `LyricData`（`isWordByWord` + `ttml.timingMode`）。时间一律是**浮点秒**。
- **存储**：`local_music` 行里的 `localLyricsContent` / `localLyricsFormat` / `localLyricsOrigin`（`src/types.ts:1395` 起）。`localLyricsAssetId`（`src/types.ts:1428`）只有声明与孤儿扫描（`src/services/repositories/artifactRepository.ts:49-59`），**没有任何写入方**——歌词 artifact 通道是死管道。
- **播放消费**：`src/player/usePlayerCore.ts:200-218` 的 `loadLyricsFor(song)` → `src/utils/lyrics/localSongLyrics.ts:120` 的 `resolveLocalSongLyrics(song,'local')`（播放时只读 Dexie 行、不再碰磁盘）→ `src/components/app/playback/createLyricsSetter.ts:59`（`src/App.tsx:483` 接线）里烘焙逐词分词（`:114`）与自动分词（`:117`）→ `src/stores/usePlaybackStore.ts:156` 的 `setLyricsState`。
- **高亮粒度**：不经过 DOM `data-*` 属性（全仓 grep 无歌词 data 属性），可视化直接拿 `LyricData` 的时间轴自己画。最细一级是**字素**：`src/utils/lyrics/graphemeTiming.ts:51` `buildWordGraphemeTimings`、`:85` `buildLineGraphemeTimeline`，被 20+ 套样式消费（如 `src/components/visualizer/pendolo/PendoloActiveLyricSweep.tsx:155`、`machi/engine/boardLayout.ts:67`、`monet/monetLyricsModel.ts:454`、`remote/remoteLyricText.ts:157`）。**任何对 word/syllable 时间的改进会立刻被所有样式吃到。**
- **关键事实**：行级 lrc 也有 `Word`，但时间是 `src/utils/lyrics/estimatedLineTiming.ts:7` `buildTimedWords` 按字素权重（CJK 1、其他 `1+len*0.15`、标点 0）把行时长摊开的**假时间**。`src/utils/lyrics/enhancedLrcSerializer.ts:57-62` 写明「line-synced 的 words 是解析器编的」，`:64` 只有 `isWordByWord === true` 才允许写成逐字。

**一句话**：读链完整、写链为空——全仓没有一处代码把「音频」和「歌词」放在一起算时间。

### 1.2 输入可行性（vocals 整轨）

- **模型随包**：`shared/modelManifest.json` 记 `htdemucs` 91,838,176 B、`beat_this` 41,102,271 B；`electron/analysis/modelPaths.cjs:11-13` 注释「随安装包，只从安装包 models 目录读」，旧版的按需下载与 Python runtime 已在 `:45 LEGACY_FILES` 里删。
- **能不能拿到整轨人声**：现在**不能直接拿**，但基建就是为它设计的。`src/services/analysis/stemPass.ts:42` 的 `StemReader` 契约（`window` / `read(final,end)`）允许任意使用方声明读哪一轨；`src/services/analysis/trackStemRun.ts:194` `runTrackStems` 每首只解码、只分离一次，多任务共享同一批段。`vocalStemRun.ts` 是特例——`:25 MIN_VOCAL_SECONDS=20`、`:39 vocalStartFor` 只从播放头往后取，且只要包络不要 PCM。
- **整轨模板**：`src/services/analysis/drumStem.ts:67` `separateDrumStem(left,right,onSegment,keepGoing,progress,key)`，92 行，whole-track window + 段回调 + 取消 + 失败返回 `null`，照抄换成 vocals 即可（`drumStem` 本身也只在 GPU/权重要齐时跑）。
- **采样率/解码**：统一 44.1 kHz（`trackStemRun.ts` 的 `STEM_RATE = 44100`），解码走 `src/services/analysis/trackAudio.ts:137` 的 `decodeAtRate`，与播放同一条 WebAudio 解码链，**不新增解码器、不碰 ffmpeg**。
- **时长与耗时**：整轨分离现有上限 `src/services/stemMixer/stemMixerTask.ts:28` `STEM_MIXER_MAX_SECONDS = 20 * 60`（原因 `:27`：解码缓冲要常驻）。GPU 实测单段（3.9 s）f32 141.7 ms / f16 128 ms（`src/services/analysis/README.md:14`），4 分钟曲约 61 段 ≈ **9–11 s** + 解码约 1 s；CPU 走 MNN 时 30 s 窗在 M4 3.2–3.6 s、Ryzen 9700X 6.9–9.1 s（`src/services/automix/stems.ts:524-580`），整曲 100–200 s，**不可接受**，所以这条路径只在 GPU 可用时跑。
- **内存**：44.1 kHz mono Float32 4 分钟 ≈ 42 MB（立体声 84 MB），20 分钟单声道 212 MB，必须沿用同一上限、并做流式处理而不是整曲常驻。
- **精度先例**：`vocalEnvelope.ts` 用 40 ms 窗 / 20 ms 跳取 RMS 与频谱通量，起音 80–90% 落在 40 ms 内（`src/services/analysis/README.md:23`）——启发式细分的时间分辨率够用。

## 二、为什么缺

1. **没有对齐实现**：全仓 grep `forcedAlign|forceAlign|alignWords|wordAlign|alignment` 只命中相机/场景对齐与一条 UI 文案（`src/components/command-palette/commands/audioWorkspaceCommands.ts:43`），没有监听音频的歌词代码。
2. **唯一听音频的歌词链路不看音频**：`src/services/lyricSegmentationAi.ts:79` 的 `segmentLyricsWithAi` 只把文本发给 AI 文本客户端切词。
3. **现成对齐模型没有可执行栈**：模型运行时是自建 MNN `.bin` + 手写 C++/WGSL 图（`native/folia-mnn/folia_beat_this.cpp`），`electron/analysis/modelPaths.cjs:18` 只认 `beat_this|htdemucs|htdemucs_gpu` 三个名字，没有通用 ONNX 加载器；权重出口只有 `build/*_wgsl/export_weights.py`。
4. **依赖闸门**：运行时依赖只有 5 个（`package.json:231-237`），AGENTS 第 4 条禁新增；`docs/plans/karaoke.md:70-72`（2026-11-13 拍板）定的 `charsiu-js` / `mms-forced-align` 是新 npm 依赖 + 一个仓库内**未核对体积**的 fp16 权重，与上述两条正面冲突，所以一直没落地。
5. **产品面只有占位**：`docs/plans/audio-workspace.md:84` 要求「逐字歌词对齐：显示当前歌词源与对齐状态（计划中能力，没有时如实说）」；`docs/plans/perf-budget.md:5` 明确 M3-04 的开销还没预算。

## 三、方案对比

| # | 方案 | 模型 / 依赖 | 延迟（无仓库内实测的如实标注） | 体积 | 随包先例 | 2–3 天可行 | 结论 |
|---|---|---|---|---|---|---|---|
| A | 现成 JS/WASM 对齐器（`charsiu-js` + `mms-forced-align` + onnxruntime-web） | 新 npm 依赖 + 新模型 | 未实测；需先测 4 分钟曲的 WASM 前向 | 未核对（百 MB 量级，立项先量） | 有（41 MB / 92 MB 随包） | 否（依赖闸门 + 集成） | 留 M3-04b，需人批准 |
| B | 自建 MNN/WGSL 对齐网络（wav2vec2/MMS CTC 导出） | 0 新依赖，但要新 C++ 图 + WGSL kernel + 权重脚本 | 可做到实时级 | 数十–百 MB | 有，且是仓库唯一正规做法 | 否（周级） | 否决 |
| C | 无模型启发式：人声包络/起音 + 行内单调 DP | 0 | 4 分钟曲 < 100 ms（估计，仅 CPU 后处理） | 0 | 不适用 | **是** | **推荐** |
| D | 纯文本时长重分配（不读音频） | 0 | 0 | 0 | 不适用 | 是 | 不单独做（已是现状，零新信息） |
| E | mid/side 中央声道当人声 | 0，`trackAudio.ts:161 toMidSide` 已有 | 0 | 0 | 不适用 | 是 | 作为无 GPU 时的降级输入 |
| F | 外挂 Python / 在线对齐服务 | 新运行时或出网 | — | — | — | 否 | 否决（违反零出网与自包含） |

补注：C 的“<100 ms”是按词数×锚点数的 DP 量级估计，**不是实测**；S2 落地时要把它变成真实数字。A 的具体延迟必须在 M3-04b 立项时先做探针，不许先写进计划再找证据。

## 四、推荐方案

**分四层，中间两层是本刀要写的代码：**

1. **读取层**：新增一个整轨 vocals 的 stem 任务（照 `drumStem.ts`），流式回调段，不在内存里留整曲 PCM。
2. **转换层**：纯函数引擎——输入「一行歌词的 `fullText` + 该行 `[startTime,endTime]` + 该行时间窗内的人声帧（RMS dB + 起音标记）」，输出**每个字素**的 `[start,end]`。
   算法固定五步：① 行窗左右各留 150 ms 取帧（20 ms 跳）；② 起音峰值 + 能量上升沿做候选锚点；③ 单调 DP：状态=字素边界，代价=与锚点距离 + 字素权重比例，约束边界单调、最短 40 ms、允许长音留白；④ 行首尾钉在已有行时间上（行时间来自侧车/内嵌，可信）；⑤ 置信度 = 锚点覆盖率 + 归一化 DP 代价，低于阈值直接不出结果。
3. **存储层**：结果写 `metadata_cache` 的 `lyric_words_v1_*`，键含歌曲与歌词源摘要，见第五节。
4. **消费层**：`applyWordTimingOverlay(lyrics, overlay)` 在 `createLyricsSetter` 烘焙链的末尾（`:117` 之后）与 `reworkShownLyrics`（`:138`）两处套用，把字素时间按文本对齐回任意分词后的 `Word`。`isWordByWord` 保持 `false`，因此 `enhancedLrcSerializer.ts:64` 的闸门不会把估算写成“作者逐字”。

**为什么不选 A**：新依赖直接违反 AGENTS 第 4 条；而且 karaoke.md 自己已经否掉过 native runtime（`karaoke.md:64-72`），再引 onnxruntime-web 等于把否决过的东西换个壳。**为什么不选 B**：参考 `htdemucs` 的落地成本（build/ 下 6 个 Python 脚本 + native/ 4 个 cpp + WGSL kernels），不是 2–3 天。**为什么不选 D**：行内均分就是现状。**为什么不默认 E**：mid/side 在立体声和声、宽混响、双主唱时会把主唱削掉，只配当没有 GPU/权重时的降级。

## 五、数据模型与缓存

- **键**：`lyric_words_v1_<歌曲 key>`，按 `src/services/analysis/beatGridKeys.ts` 的既有模式：新建纯模块 `wordTimingKeys.ts`（不 import 任何东西，供 `cacheRepository` 与 `cacheUsage.worker` 共用），版本号写进前缀。
- **值**（JSON，毫秒取整，压缩存）：
  ```ts
  interface WordTimingOverlay {
      version: 1;
      producer: string;                 // 'onset-dp-v1:<两个参数>'，引擎改了旧结果自然失效
      source: 'vocals' | 'mid';
      generatedAt: number;
      lines: Record<string, { chars: Array<[startMs, endMs]>; confidence: number }>; // key = 行 key（index + fullText）
  }
  ```
- **行 key** 复用现有稳定行标识（`src/types/lyricSegmentation.ts:13-26` 那套「行 key → 词边界」的约定），保证同一首歌词重排后仍能对上；对不上就整首重算。
- **为什么不是 artifact**：`data/artifacts/lyrics` 的**写入路径不存在**（`artifactRepository` 只有行与孤儿清理，`binaryAssetStore.ts` 只服务封面），且 overlay 是可重建派生数据，不需要内容寻址去重。等 M3-07 真要导出侧车时再落 artifact。
- **为什么不是 `local_music` 加列**：rescan 会整行重写（`localMusicService.ts:1044-1054`），`EMBEDDED_METADATA_VERSION = 12`（`:49`）的语义是「解析规则变了才全库重读」；overlay 与解析规则无关，加列会让 rescan、备份、迁移三处一起改。
- **幂等与失效**：同键命中直接返回；歌词源换了（换侧车/上传/内嵌）→ 摘要变 → 新键，旧结果留给 analysis 类清理，不即时删。
- **清理归属**：注册进 `src/services/repositories/cacheRepository.ts:30-49` 的前缀路由与 `src/services/repositories/cacheUsage.ts:53` 的 `analysis` 类别（「花一次模型/一次音频分析才能重建」）。**不要**复用 `lyric_` 前缀——那是用户/AI 分词，清歌词缓存会误删（`src/services/lyricSegmentation.ts:7-14` 已经踩过）。键走既有 Dexie 缓存通道、不新增 localStorage/electron-store 键，但要不要在 `dev/dedicatus` 登记以 S3 跑一次 `npm run dedicatus` 的结果为准。
- **失败与取消**：整曲失败返回 `null` 且**不写缓存**；AbortSignal + `keepGoing` 在段边界生效；中途取消丢弃部分结果（overlay 只有全曲才有意义）。无 GPU / 无权重时不启动，不改 UI 为“进行中”。
- **体积**：每首约 60 行 × 8 字素，每字素两个 int ≈ 8 B，JSON 后 15–25 KB；1000 首 ≈ 20 MB。不新增模型、不新增权重。

## 六、切片（4 刀，合计 2.5–3 天）

### S1 整轨人声读取（0.5–0.75 天）

- 目标：任意一首 < 20 分钟的歌，流式拿到整轨 44.1 kHz mono 人声。
- 文件：新增 `src/services/analysis/vocalTimingRun.ts`（照 `drumStem.ts:67` 的 whole-track reader 写）；claimant 沿用 `'stemMixer'`（`stemMixerTask.ts:61` 已在用），**不改** `trackStemRun.ts` 的共享契约。
- 契约：
  ```ts
  export const VOCAL_TIMING_TASK = 'vocal timing';
  export function streamVocalMono(
      left: Float32Array, right: Float32Array,
      onSegment: (mono: Float32Array, startSample: number, total: number) => void,
      keepGoing?: () => boolean, key?: string,
  ): Promise<boolean>;   // false = 无 GPU/无权重/中途放弃，不抛
  ```
- 测试：`test/unit/analysis/vocalTimingRun.test.ts` —— 段回调顺序与 `startSample` 单调；`keepGoing` 返回 false 时提前结束；缺权重返回 false。
- 验收：4 分钟曲段回调覆盖到结尾、总样本数正确；与 `drumStem` 同样的重叠加法不留缝。
- 风险：20 分钟上限与内存；用流式回调而不是返回整曲数组来规避。

### S2 时间引擎（1 天）

- 目标：给定行文本、行时间和该窗人声帧，产出字素级 `[start,end]`，可解释、可回退。
- 文件：新增 `src/utils/lyrics/wordTimingAlignment.ts`（纯函数，无 DOM、无 Worker、无 IO）。
- 契约：
  ```ts
  export interface LineTimingRequest { key: string; fullText: string; startTime: number; endTime: number }
  export interface LineCharTiming { startTime: number; endTime: number }
  export function splitLineGraphemes(text: string): string[];
  export function alignLineChars(
      line: LineTimingRequest,
      frames: Float32Array, onsetAt: Uint8Array, hopSeconds: number,
  ): { chars: LineCharTiming[]; confidence: number } | null;   // null = 不可信，别用
  ```
- 测试：`test/unit/lyrics/wordTimingAlignment.test.ts` —— 单调且落在行区间内；无锚点时退化为 `estimatedLineTiming.ts:7` 的均分（不许比现状更差）；纯标点/单字/超长拖腔不越界；两个参数（最小字长、锚点阈值）边界回归。
- 验收：合成脉冲信号边界误差 < 40 ms；真实素材见 S4。
- 风险：参数过拟合单一素材 → 参数只有两个，且写进 `producer` 版本号，改参数即重算。

### S3 缓存 + 播放集成 + 触发（0.75–1 天）

- 目标：进歌后台算一次、落缓存、第二次秒出；算完能显示，换歌不串。
- 文件：新增 `src/services/analysis/wordTimingKeys.ts`、`src/services/analysis/wordTimingStore.ts`（照 `beatGrid.ts:50-109` 的 disk→running→run-once 模式）、`src/utils/lyrics/wordTimingOverlay.ts`、`src/hooks/useWordTimingAlignment.ts`（照 `src/hooks/useAutoLyricSegmentation.ts:22-166` 的一次一首/取消/错误节流）；改 `src/components/app/playback/createLyricsSetter.ts`（`:117` 之后套 overlay）、`src/player/usePlayerCore.ts:200-218`（加载后异步取 overlay）；`cacheRepository.ts:30-49`、`cacheUsage.ts:53` 注册。
- 契约：
  ```ts
  export const WORD_TIMING_PREFIX = 'lyric_words_v1_';
  export function applyWordTimingOverlay(lyrics: LyricData, overlay: WordTimingOverlay | null): LyricData;
  export function loadWordTiming(song: PlaybackSong, signal: AbortSignal, onProgress?: (r: number) => void): Promise<WordTimingOverlay | null>;
  ```
- 测试：`test/unit/lyrics/wordTimingOverlay.test.ts`（任意分词都能对上、缺行保持原时间、`isWordByWord` 不变）、`test/unit/analysis/wordTimingStore.test.ts`（首次算+写、二次命中、失败不写）。
- 验收：同一首第二次进歌零计算；切歌/换歌词源不串 overlay；关功能立刻回退现状。
- 风险：烘焙顺序——overlay 必须晚于 `applyAutoWordSegmentation`（`:117`）与 `useIcuFoliaSegmentation` 的后续 rework，所以 `reworkShownLyrics`（`:138`）也要套一次。

### S4 人工抽验 + 收尾（0.5 天）

- 目标：拿到真实偏差数字，决定默认开/关与参数。
- 文件：`docs/plans/perf-budget.md` 补一节（`:5` 已经留了位置）；本文件回填实测延迟与偏差；`test/manual/` 加验收记录模板。
- 测试：不新增自动测试，只记录人工结果。
- 验收：见第七节。
- 风险：结论可能是“精度不够、不上默认”——这同样是可交付结果，不许硬上。

## 七、人工验收

- **素材**：5 首（中文 2 / 英文 2 / 日文 1），与新 `docs/plans/karaoke.md:33-44` 的口径一致；每首至少 20 行。
- **必看**：① 整行偏移（整体偏早/偏晚 > 100 ms 即记回归样本，沿用 karaoke 的阈值）；② 长句拖腔的最后一个字结束时间；③ rap/密词的边界是否挤成一点；④ 背景和声是否被当主唱；⑤ 间奏/纯音乐行是否被硬塞时间；⑥ 切换歌词源后是否串。
- **怎么看**：开窗播放，用现有可视化逐句对；必要时用 `test/manual/lyrics_benchmark.ts` 的解析链路做时间戳快照对比。
- **记录**：`test/manual/` 一张表：曲名、歌词源、行号、偏差 ms、判定（可接受/回归）；样本留存，不进自动测试。

## 八、不做清单与未决问题

**不做**

1. 不新增任何 npm 依赖、不新增模型权重、不改 `productName`。
2. 不写用户目录、不改音乐文件、不覆盖已有侧车；结果只进 `metadata_cache`。
3. 不把估算结果序列化成逐字侧车/增强 lrc（`isWordByWord` 闸门保持 `false`）。
4. 不做逐音素、不做卡拉 OK 打分与伴奏（M3-05）、不做逐帧实时重算。
5. 不做真正的强制对齐（A/B 方案），单列 M3-04b。
6. 不碰 `electron/hifi/**` 与 AGENTS 的禁改区。

**未决（需人拍板）**

1. 依赖闸门是否放开、引入 100 MB 级对齐模型（决定 M3-04b 存不存在）。
2. 该功能默认开启还是手动触发（默认开会在每首新歌上多跑一次 GPU 分离）。
3. ~~是否要写回侧车文件（对外可见的“逐字歌词文件”），还是只做内部 overlay。~~ **已拍板（2026-11-26）：只做内部 overlay，存曲库记录，不写侧车。**

## 十一、对齐栈选型（2026-11-26 探针结论）

探针全文与全部读数在 m3-04-align-probe.md，这里只记结论：

- **采用** `sherpa-onnx-node` 2.0.3 的 `ForcedAligner` + MFA 声学模型（英文 `english-mfa-v3.1.0`、中文 `zh-large-pinyin`）。纯 CPU，装好即可用：npm 22.4 MiB（自带 `onnxruntime.dll`，不再需要 `onnxruntime-node`）+ 模型 107.6 MiB。
- **速度**：4 分钟曲同进程冷启动 3.7 s（load 0.7 + align 2.7），RTF ≈ 60–92×，峰值 RSS 192–308 MB ⇒ 整曲一次对齐可接受，不必自己做启发式时间引擎。**按行切窗**（前后各留 ~300 ms）既避开长静音的 beam 压缩，又让单行毫秒级返回。
- **精度**（TTS 朗读音，能量段真值）：英 34 词中位 49.5 ms（去常数偏置 17.8）、中 16 字中位 90.5 ms（去偏置 45.4），词/字边界单调。**两语言都系统性偏早（英 −55 / 中 −91 ms），集成时必须标定**，否则中文贴 100 ms 验收线必超。
- **两个必须写进实现的行为**：①默认 `beam=10` 在长静音上把时间轴压扁（覆盖 74%），固定 `{beam:40, retryBeam:100}`；②OOV 行必须退回启发式，不能让整首没词。
- **否决项**：Meta MMS-300m 精度最好（中位 31.5 ms）但权重 CC-BY-NC-4.0，与 `shared/modelManifest.json` 的既有规矩冲突；`charsiu-js` 比实时还慢；`@xenova/transformers` 不解决对齐。
- **集成形态**：放进现有 `electron/analysis/` 的 utilityProcess worker（`worker.cjs` + `host.cjs` 的队列与空闲回收），懒加载、跑完释放；**不进主进程**（`compute()` 同步，会冻窗口）、不进渲染 Web Worker（原生 .node 与安全模型冲突）、不塞 MNN 通道。
- **打包**：权重随包放 `resources/models/align-{en,zh}`，`modelManifest` 扩展 `kind:"directory"`（一个模型是目录不是单文件）；`sherpa-onnx-node` 的 `.node` 与两个 DLL 必须 `asarUnpack` 且留在同目录。许可：运行时 Apache-2.0、英文模型 CC BY 4.0（署名）、中文模型 MIT。
- **首版边界**：只承诺中/英；日文无现成权重，单独立项；真人歌声精度未验（探针只有 TTS），落地前必须用真实曲库人工抽验。
- **切片与预算（按探针修订）**：①依赖 + 权重 + CLI 对齐验证 0.5–1 天；②worker 任务 + 队列 + 打包 manifest 1 天；③按行切人声 → 对齐 → 写 `.fia` + 失败退回 1.5–2 天；④手动触发 + 进度态 + 两处入口 1 天；⑤中文权重 + 偏置标定 0.5–1 天；⑥打包 + 真机冒烟 0.5 天。合计 **5–6.5 天**。

## 十二、落地记录（2026-11-26）

四刀已落并合入 main（merge `48b7164fc`）：

| # | 提交 | 内容 |
| --- | --- | --- |
| ① | `0be5a6b23` | `shared/modelManifest.json` 新增 `kind:"directory"`（`align_en`/`align_zh`，六个文件逐文件 bytes+sha256）；新增 `build/modelFiles.mjs` 作为两种形状的唯一校验处；`build/fetchModels.mjs` 走 tar.bz2 + 系统 `tar -xjf`，已在的目录校验通过即复用；`npm run models:align` 给开发机自备；`electron/analysis/modelPaths.cjs` 加 `resolveModelDir`/`directoryModelsPresent`/`resolveAlignModel`，运行时绝不下载 |
| ② | `c47190d99` | `electron/analysis/align.cjs`：16 kHz 线性重采样、每行 ±0.3 s 窗、`beam 40 / retryBeam 100`、只取 words tier、时间映射回全曲、非单调/覆盖不足整行拒绝；`worker.cjs` 加 `align` handler，`host.cjs` 加 `lyrics-align`/`lyrics-align-models`（走既有 `ask()` 串行队列与空闲回收） |
| ③ | `c169ff006` | `vocalTrackStem.ts`（照 drumStem 的整轨 reader）+ `lyricsAlign.ts`（渲染层走 IPC）+ `wordTiming.ts`（纯映射：语言判定、词时间还原成 `Word[]` 且拼回 `fullText`、单行/整首 50% 覆盖门槛、`isWordByWord` 仅整首成功才 true）+ `wordTimingRun.ts`（编排：模型检查 → GPU 可用性 → 整轨 vocals → 16 kHz → 对齐 → `.fia`；九种失败码，可取消） |
| ④ | `cc47cb7ff` | 歌曲信息面板封面页签「逐字歌词」一行（mount 时探模型，缺则禁用并说明；分离/对齐/写入三阶段进度）；设置 → 歌词「批量生成逐字歌词」组（**默认关**，开后选歌单串行跑、可取消、完成后广播 `folia-local-music-updated`）；三份 locale 只新增键 |

门禁（合并后在 main 实测）：`tsc --noEmit` 0；`test/unit` **841 文件 / 10,051 用例通过 / 1 expected fail / 22 跳过**；dedicatus「新问题 0 条，基线内 38 条」。

### 与计划的两处偏差

1. **没有写侧车文件，写进了曲库记录**。仓库里没有「写歌词侧车」的通道（`electron/preload.cjs` 只有读取，导出走 Blob 下载），且 AGENTS 第 5 条禁止写用户文件。生成的 `.fia` 文本写进 `local_music.localLyricsContent`（`localLyricsOrigin='upload'`），播放链按内容嗅探 `folia-lyricdata` 能读回；导出成真文件仍走原歌词导出对话框。**这需要用户拍板**：接受「库里存 + 需要时导出」，还是加一条受控的「另存为 .fia 侧车」通道（开一个显式 IPC，只由用户点击触发）。
2. **对齐权重的入口按「用户自备」收口**：安装包不带，`npm run models` 行为不变；这不影响开发机（`models/align-*` 已在，校验通过即复用）。

**2026-11-26 用户拍板**：侧车这条按 **A** 收——接受「曲库里存 + 需要时走原导出对话框」，**不新增写盘面**（不开「另存为 .fia」IPC）。理由：零新增用户文件写入路径，导出通道已有；代价是生成结果对外不可见，只能通过应用内导出拿到文件。

### 未完成

- 中文系统性偏置（探针 ZH −91.4 ms）尚未标定；真人歌声精度未验证（探针只有 TTS 音）。
- utilityProcess 端到端没冒烟（该 worktree 没有 Electron 二进制、纪律禁止开窗）；`align.cjs` 本身已在 Node 下用真模型跑通中英。
- 两处 UI 未开窗目视；批量入口只报成功/失败计数，未逐首列失败原因。
- 打包冒烟（`asarUnpack` + 两 DLL 同目录）未做。
