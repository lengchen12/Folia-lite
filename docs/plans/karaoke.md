# 绿色版、逐字歌词、K 歌伴奏

这三件事来自 2026-11-13 与一份外部讨论的对照（原链接 `https://chat.deepseek.com/share/93nxuqipuwd8u2t7nb`，直连返回 403，`r.jina.ai` 代理可读）。顺序按依赖排：绿色版不动音频、不依赖别的批次；逐字歌词只产出文本；K 歌伴奏最贵，放最后。

## 先纠正那份讨论里的三处事实

1. **人声分离不是 ONNX，也不是按需下载。** 仓库里是 `htdemucs-wgsl.bin`（WGSL 导出的权重），随安装包放在 `models/`；渲染进程用自写 WebGPU 运行时（`src/services/automix/stems.ts` 的 GPU 路径），主进程在 `utilityProcess` 里用 MNN 原生实现（`electron/analysis/{host,worker,modelPaths}.cjs`）。`modelPaths.cjs` 顶部写得很明确：「Both models ship inside the installer now… Nothing is downloaded any more」，旧版的 ONNX 模型、Python 运行时、MNN v3 权重会在启动时被 `removeDownloadedLeftovers` 删掉。所以**不要**为了分离再引入 `onnxruntime-node` 或 Python sidecar——那是重复一套 300MB 的推理栈。

2. **歌词的逐字能力已经齐了。** `src/types.ts:13` 是 `LyricSyllable`，`:30` 是 `Word { text, startTime, endTime, syllables? }`；解析侧有 `adapters/QrcLyricAdapter.ts`、`ttmlConversion.ts`；**写出侧**有 `src/utils/lyrics/enhancedLrcSerializer.ts`（能写带 `<mm:ss.xxx>` 词级标签的增强 LRC）；侧车歌词格式 `lrc / vtt / ttml / qrc / yrc / krc / fia` 会被自动发现并按用户设定的优先级取用（`localLyricFormatOrder.ts`）。缺的只有「从音频生成这份时间轴」的引擎。

3. **哪个环节最贵，那份讨论估错了。** 它把伴奏当成「调一下现有 htdemucs」，实际上现有 stems 只按 30 秒窗口算（`STEM_WINDOW_SEC = 30`、`MAX_WINDOWS = 4`），且是围绕切歌点用的，不是整轨；另外仓里**没有任何音频编码器**（转码链 `electron/transcode/` 已在 O2e 前删掉），写盘要新写；播放时换轨也要改两条路（Web `<audio>` 与 mpv）。

---

## O2i 绿色版（解压即用）

目标形态：一个目录，`Folia.exe` 加 `resources/`，双击就能用，所有数据写在 `<根>/data/`；拷到别的路径，配置、曲库、模型、缓存一起走；卸载就是删目录。

判定与改道已实现：

- `electron/portable.cjs`：`resolvePortableRoot` 按优先级判定——`FOLIA_PORTABLE_DIR`（显式覆盖，开发时也能试）→ `PORTABLE_EXECUTABLE_DIR`（electron-builder 的 portable 目标注入）→ 打包后 exe 同级的 `folia-portable.flag` 标记文件。
- `applyPortablePaths` 把 `userData` / `sessionData` / `logs` / `crashDumps` 四个路径改到 `<根>/data/` 下。
- 调用点在 `electron/main.cjs` 里 **`new Store()` 之前**：electron-store 就是按 `app.getPath('userData')` 解析配置目录的，晚一行就会把配置写回 `%APPDATA%`。
- `package.json` 的 `build.win.target` 加了 `dir`，可以产出 `win-unpacked/` 而不是只有安装包。

还未做、且依赖打包环境的部分：

- 真正产出一个绿色目录需要 `models/`（`htdemucs-wgsl.bin`、`beat_this-wgsl.bin`）、`build/mnn/<os>-<arch>`、`build/ffmpeg-audio` 就位；这三样在本机都还没下载。
- 目录里要放标记文件才算绿色模式——**不要**把它打进安装版（安装到 `Program Files` 后写 `data/` 会失败）。做法是打完 `dir` 之后，在 `win-unpacked/` 里放一份 `folia-portable.flag` 再压 zip。
- 只读目录不做静默回退：写不进去就报错，而不是偷偷写回 `%APPDATA%`（那样等于便携版偷偷拉屎）。
- 现有 `%APPDATA%\Folia`（377MB，IndexedDB 曲库 + 封面）要不要迁进绿色目录，是一次性迁移脚本的事，等打包跑通再决定。

## O2j 逐字歌词

输入：一首歌（任意本地格式）+ 它已有的歌词文本（内嵌或侧车）。输出：逐字时间轴，写成 `.qrc` 或增强 `.lrc` 侧车文件，现有的歌词解析与渲染直接吃。

要新写的只有「对齐引擎」这一层：

- 引擎候选：`charsiu-js@0.2.0`、`mms-forced-align@0.2.1`（两个都在 npm 上，纯 JS/ONNX Web）。先各跑一首中文歌实测，看音节边界是否落在听感上；都不行再考虑引入 Python 侧车（那就违背了绿色版自包含的目标，作为最后手段）。
- 输入质量决定效果：先用 Demucs 分出人声轨再对齐，比直接对齐混音干净得多。我们已有分离能力，这条前置是免费的。
- 落地位置：`src/services/lyrics/alignment/`（新目录）+ 一个任务队列；结果写盘为侧车文件，播放器加载时按现有优先级自动发现，**不需要动渲染管线**。
- 验收：挑 5 首（中文、英文、日文各若干），人工听每句的高亮与换字时刻；偏差 > 100ms 的句子记下来当回归样本。

规模：2–3 天（含选引擎的试错），主要成本在调试对齐质量，不在接管线。

## O2k K 歌伴奏

需求：用户手动触发，某一首歌唱到伴奏（去掉 vocals）。产物是伴生文件，播放时一键切轨。

三块缺口，按难度排：

1. **整轨分离**。现有 `stems.ts` 是 30 秒窗口、最多 4 窗、围绕切歌点算的，缓存的是包络不是音频。整轨要新写：按窗口滑过整首、累加 `drums + bass + other`（vocals 丢弃），注意窗口边界交叉淡化（现有实现里已经有窗口拼接的先例可参考）。
2. **音频编码**。仓里没有编码器。首版建议直接写 WAV（PCM 16 或 24 bit）：零依赖、零风险，代价是 4 分钟约 40MB。一千首全做就是 40GB 起——所以首版只做「单曲试跑」，批量之前必须先决定压缩：FLAC（无损，需要 wasm 编码器）或 Opus（有损 256k，体积降到约 1/6）。
3. **播放换轨**。Web 路径：`<audio>` 的 `src` 换成伴生文件，或者用两条 `<audio>` 做无缝切换；mpv 路径：重新 `loadfile` 伴生文件并保持位置。两条都要做，否则 HiFi 用户按了没反应。

规模：5–8 天。建议的切法是先做「单曲 → WAV → 亲耳听」，这一步过了再谈编码格式与批量队列。

## 与其它批次的关系

- O2i 独立，可以最先做，也是 O2e 里「`productName` 还是 `Folia`、数据还在 C 盘」那条的收口。
- O2j / O2k 都排在 O2f（数据层）之后更顺：任务队列与「生成记录」需要表，而不是 localStorage。
- O2k 与 O2h 的 A（影子频谱）有交集：两者都要在 HiFi 路径下让 Web 侧拿到音频数据。先做 O2h-A，O2k 的「切轨后可视化继续动」就不用再解一次。

## 已拍板（2026-11-13）

- **伴奏输出格式：直接 FLAC/Opus**，不先落 WAV。理由：WAV 只是省一次编码麻烦，却要多占 5–10 倍空间，
  而且 K 歌的最终态一定要能编码；flac 无损（伴奏本来就是从无损源分出来的），opus 给「省空间」选项。
  代价是必须先有编码器：走 `MediaRecorder`（Chromium 自带 opus/webm）或 WASM FLAC 编码器，
  **不引 ffmpeg**（转码链已删，且不再引原生二进制）。
- **强制对齐：`charsiu-js` + `mms-forced-align`（fp16）**，纯 TS/WASM，**不引 `onnxruntime-node`**。
  理由：两者都在 npm 上实测存在（0.2.0 / 0.2.1），跑在渲染进程或 utility process 里，
  不需要原生模块、不需要按平台分发二进制，也不会把「装个 npm 包就能跑」变成「装环境」。

## 实现路径（K0–K5，基于 2026-11-13 的仓库现状）

### 已经有的、不需要重写的

| 能力 | 位置 | 对 K 歌意味着什么 |
|---|---|---|
| htdemucs 推理 | `src/services/automix/stems.ts`（GPU 走 WGSL，CPU 走 `electron/analysis/worker.cjs` + MNN） | 分离模型本身不用换，也不用引 onnxruntime-node |
| 分窗与取字节 | `stems.ts:501 cutWindow`、`ensureStems`（`STEM_SAMPLE_RATE = 44100`、`STEM_WINDOW_SEC = 30`） | 模型是 30 秒窗口的；整轨就是「循环 8 次」 |
| 四轨语义 | `stems.ts:798-799`（drums/bass/vocals 来自 `stems[0]/[1]/[3]`）、`:882-883`（other 用减法） | 伴奏 = 原混音 − vocals，**不需要单独再做一次完整分离** |
| PCM 出口 | `stems.ts:151 toPcm(left, right, gain)` | 编码器的输入现成（Int16 交错） |
| 逐字类型与写出 | `src/types.ts:13 LyricSyllable`、`:30 Word`、`utils/lyrics/enhancedLrcSerializer.ts` | 只要造出时间，写盘与渲染都不用改 |
| 双 deck 与增益图 | `src/services/automix/crossfadeGraph.ts`、`useAutomixDecks` | 换轨时的淡入淡出可以借 |

### 缺的三样东西

1. **模型文件**：`models/htdemucs-wgsl.bin` 与 `beat_this-wgsl.bin` 现在不在仓库里，所以 `canSeparateStems()` 恒 false。这是 K 歌的**前置条件**（也是打包的前置条件）。
2. **音频编码器**：仓里一个都没有（`electron/transcode/` 已删）。
3. **整轨流水线**：现有 `ensureStems` 只为「切歌点」算 30 秒窗口、最多留 4 个（`MAX_WINDOWS`），不产出可播放文件。

### 批次

| 批次 | 内容 | 估时 | 验收 |
|---|---|---|---|
| **K0** | 放回 `models/`，确认 `canSeparateStems()` 为真、automix 照旧 | 0.5 天 | 现有 automix 用例全绿 + 实机切歌仍有交叉淡入 |
| **K1** | 新建 `src/services/karaoke/separateTrack.ts`：整轨按 30 秒窗循环调 htdemucs，逐窗累加 vocals，其余 = 原混音 − vocals；OPFS 落 `vocals.pcm`/`accomp.pcm` 临时块；带进度与取消 | 1 天 | 4 分钟歌实测耗时（按 0.11 CPU-秒/音频-秒估 ≈ 30 秒）、峰值内存 < 1 GB |
| **K2** | 编码：Opus 走 `MediaRecorder`（零新依赖，实测过的图就是 `source → analyser → gain`）；FLAC 走 WASM 编码器（评估 `libflacjs`，约 1–2 MB） | 1 天 | 产出文件在外部播放器能播、时长与源一致 |
| **K3** | 换轨播放：`src/components/karaoke/useKaraokeSwitch.ts`，把当前 `<audio>` 换成伴奏 blob 并 seek 到同一位置；播放页加「原声/伴奏」Toggle；缓存键 = 内容哈希 + 模型版本 | 1 天 | 切换间隙 < 200 ms，位置不跑 |
| **K4** | 逐字对齐：`charsiu-js`（fp16）+ `mms-forced-align`，输入 **vocals 轨**（信噪比比原混音高）+ 现有行文本，输出词级时间，写侧车为 Enhanced LRC A2 | 2 天 | 5 首中英日人工听，偏差 > 100 ms 记回归样本 |
| **K5** | K 歌界面：**做成普通弹窗**（用户 2026-11-13 明确：不要全屏遮罩，仿照原生弹窗），内容 = 逐字歌词 + 原声/伴奏滑杆 + 整轨进度；批量队列（可选） | 1 天 | 手动点一遍全流程 |

合计 **6.5–8 天**（K0 阻塞，K1–K3 是伴奏，K4–K5 是歌词与界面）。

### 第一件该做的事（30 分钟，能证伪一半）

放回 `htdemucs-wgsl.bin`，然后拿一首 4 分钟的歌跑 `ensureStems` 的同一套调用，把头 30 秒的 vocals 用 `toPcm` 写成 WAV 放进 `.tmp/` —— 亲耳听两件事：分离质量够不够当伴奏、CPU 路径在这台机器上多快。质量不行，后面 6 天全白排。

## 2026-11-18 对齐：分轨调音台落地之后

2026-11-16～18 上游批 5 把**分轨调音台**（live stem mixer）整条链路落进了仓库，权重也改为随包（`81d9dec75`）。它把 K 歌计划里最贵的三刀直接掀掉了，所以这份计划要重排。

### 一、新链路到底是什么

| 项 | 事实（代码） |
|---|---|
| 文件 | `src/services/stemMixer/` 四件 + `src/stores/useStemMixerStore.ts` + `src/components/panelTab/equalizer/StemMixerSection.tsx` |
| 出声 | `stemMixer.worklet.ts` 在元素音源上做 4 轨求和：`drums/bass/other/vocals` × 各自增益；`other` = 原混音 − drums − bass − vocals，所以 **人声增益 0 = 纯伴奏**，不必另做一次完整分离 |
| 调度 | `useStemMixer.ts` 只维护播放头附近窗口：`BEHIND = 15 s`、`AHEAD = 30 s`、`KEEP_AHEAD = 40 s`、`URGENT_AHEAD = 6 s`；块 = htdemucs 的分段网格（≈3.9 s/段），与 automix、鼓点检测**共用同一份分段缓存**（`stemRange.ts`） |
| 增益 | 每轨 `0–2×`，预设 `reset / karaoke(1,1,1,0) / vocals(0,0,0,1)`；开关与增益跨歌保留，够「一整段时间只听伴奏」 |
| 状态 | `off / blocked / waiting / separating / ready / notFollowing / tooLong / failed`（`StemMixerStatus`），失败与超长都有明确相位 |
| 边界 | **只走 Web 引擎 + GPU**：`stemMixerAvailability.ts` 要求 WebGPU + `htdemucs_gpu` 模型 + 本次会话屏上分离不太慢；`automix` 开着、`hifi` 路线、外部播放器、无 GPU 或太慢 —— 一律 `blocked`（无 CPU 回退，源码注释写明第一版不做） |
| 上限 | 单曲 ≤ `STEM_MIXER_MAX_SECONDS = 20 min` |
| 精度 | worklet 侧 15 ms 增益斜坡、5 ms 段间混合、软限幅 knee 0.95；播放器用 `LEAD_SEC = 0.04` 对齐元素时钟、每 500 ms 查漂移 |

### 二、K0–K5 逐项对账

| 原批次 | 结论 | 说明 |
|---|---|---|
| **K0** 放回模型、确认可分离 | ✅ 已完成 | `81d9dec75` 权重随包；`gpuStemsUsable()` 取代了 `canSeparateStems()` |
| **K1** 整轨循环分离 → OPFS `vocals.pcm`/`accomp.pcm` | ❌ 取消（播放用途） | 调音台按需流式分离，不落盘、不需要「整轨」；只在将来要做「导出伴奏文件」时才以另一种形态回来 |
| **K2** 编码 FLAC/Opus | ❌ 取消（v1） | 没有文件就没有编码器；原「直接 FLAC/Opus、不引 ffmpeg」的拍板仍然有效，留给导出场景 |
| **K3** 换轨播放 + 原声/伴奏 Toggle（<200 ms） | 🔁 被取代 | 换轨变成「把人声增益从 1 拖到 0」，切换是 15 ms 斜坡，比切文件快且不丢位置；Toggle 直接读写 `useStemMixerStore` |
| **K4** 逐字对齐（输入 vocals） | ⏳ 仍需做 | 但输入不必自建整轨分离：`src/services/analysis/trackStemRun.ts` 的「每个使用方声明自己要看哪一轨」已能按需产出 vocals 读取者（`vocalStemRun.ts` 就是范例，只是它算的是包络不是 PCM）。工作量可压到 1.5–2 天 |
| **K5** K 歌弹窗（逐字歌词 + 原声/伴奏滑杆 + 整轨进度） | ⏳ 仍需做 | 弹窗形态、歌词、进度都要新写；「滑杆」现在直接映射人声增益（还可顺手给出 4 轨推子作为进阶） |

### 三、新链路带出来的三个新缺口

1. **HiFi（mpv）路线用不了**。`stemMixerBlock` 把 `hifi` 直接判 `blocked`：无损用户走 mpv，音频不经 WebAudio，混音器无从注入。K 歌因此在「最享受音质的那条路」上不可用。三条路可选：(a) v1 只支持 Web 引擎，入口处说明并给一键「本次以 Web 引擎播放」；(b) K 歌时自动切 Web 引擎（要动播放路线切换，风险中等）；(c) 为无损用户保留「预渲染伴奏文件 + mpv 外挂音轨」形态（等于把 K1/K2 找回来，成本 +2 天）。
2. **起播与跳转会「漏人声」**。窗口没分好时 worklet 是**透传原曲**（相位 `separating`），所以 K 歌必须先备好播放头附近的一小段再让人听见，否则一开口就是原唱。需要一条「预热」：开启 K 歌 / 跳转后先等 `ready`（实测约 1–2 秒，视 GPU），期间给「准备伴奏中」的提示；拖动进度条同理。
3. **没有升降调 / 变速**。worklet 明确「`playbackRate ≠ 1` 就不接管，放原曲」；而 K 歌用户通常要 ±2 半音。这需要在 worklet 里另写 pitch-shift（phase vocoder 或 WSOLA），1–2 天，且要与变速分开决策。

### 四、修订后的批次（合计 4–5.5 天）

| 批次 | 内容 | 估时 | 验收 |
|---|---|---|---|
| **K1′** | K 歌预热与门禁：开启/跳转后等第一窗 `ready` 再放声（或先把人声增益压住直到 ready）；`blocked` 时入口给原因与出路（无 GPU / HiFi / automix） | 0.5–1 天 | 起播与人声不泄漏；无 GPU 机器上入口可见但说明清楚 |
| **K4** | 逐字对齐：`charsiu-js` + `mms-forced-align`，输入 vocals（复用 `trackStemRun` 读取者），写侧车 Enhanced LRC | 1.5–2 天 | 5 首中英日人工听，>100 ms 记回归 |
| **K5** | K 歌弹窗：逐字歌词 + 原声/伴奏滑杆（= 人声增益）+ 整轨进度 + 准备中文案；入口放播放页与命令面板 | 1–1.5 天 | 手动全流程；弹窗不遮全屏 |
| **N4**（可选） | 升降调：worklet 内 pitch-shift ±6 半音 | 1–2 天 | 与原曲同速、音高准确到 ±20 音分 |

### 五、要拍板的三件事

1. K 歌 v1 **只支持 Web 引擎**（HiFi 用户看到说明），还是 K 歌时**自动切 Web 引擎**？
2. 是否要为无损用户保留**导出伴奏文件**（把 K1/K2 以「导出」形态找回，+2 天，也是将来「批量做伴奏」的入口）？
3. **升降调**进不进这一轮（N4）？

### 六、原来的「第一件该做的事」已由兄弟代做

原文那节要求「放回 htdemucs 权重，亲耳听分离质量够不够当伴奏」。现在权重随包、调音台在真实播放链路上跑起来了——质量由用户直接开调音台拖人声推子检验即可，不再单列验证步骤。

### 七、拍板结果（2026-11-18）

| 问题 | 决定 | 记在哪儿 |
|---|---|---|
| K 歌是否只走 Web 引擎 | **是，先只走 Web 引擎**。HiFi 要么等 M3-01（mpv 数据通路）之后再说，要么将来用「导出伴奏 + mpv 外挂音轨」绕开——都不在这一轮 | 本节 + ROADMAP M3-05 |
| 是否导出伴奏文件 | **要**。见下面 K6 | ROADMAP M3-05 |
| 这一轮做升降调吗 | **不做**。N4 留到 K 歌真正跑起来之后按需再开 | ROADMAP M3-05 |

### 八、K6 导出伴奏（新增，1.5–2 天）

导出形态在 [plans/asset-storage.md](asset-storage.md) 里已经占好位：`artifacts/stems/<aa>/<sha256>.flac` + `local_artifacts` 一行（`kind = 'stems'`）+ `local_music.localStemsAssetId` 指向它。`LocalSong.localStemsAssetId` 的类型与注释（"Separated stems the listener asked for; absent until they do"）也早就在，等于这套索引是为一件事预留的。

| 项 | 口径 |
|---|---|
| 分离来源 | 复用 `trackStemRun` 的读取者（与 K4 同一条路），按分段网格跑完整轨，不必新写整轨分离循环 |
| 累加什么 | 伴奏 = 原混音 − vocals（等价于 drums + bass + other），按段累加；**不要**为了伴奏再做一次完整四轨落盘 |
| 编码 | **FLAC（WASM 编码器，约 1–2 MB）**，4 分钟约 23–27 MB；先落 `.flac`，不先写 WAV。理由：无损用户将来要把它当 mpv 外挂音轨，FLAC 比 webm/opus 更省事也更符合「不引 ffmpeg + 直接产最终格式」的旧拍板 |
| 落盘 | 内容哈希（源文件哈希 + 模型版本）决定文件名 → 写 `artifacts/stems/<aa>/<hex>.flac` → 插 `local_artifacts` → 写 `local_music.localStemsAssetId` |
| 进度与取消 | 转盘/进度条 + 可取消；4 分钟歌在 RTX 级别 GPU 上约 12–20 秒，慢 GPU 上可能 1 分钟——要给"后台继续"的余地，但 v1 允许阻塞在弹窗里 |
| 复用 | 同哈希已存在就直接返回（幂等）；`artifactHousekeeping` 的孤儿 GC 已经会扫这一 kind |
| 验收 | 导出的 `.flac` 在 foobar2000 / mpv 里能播、时长与源一致、与原曲对齐（同起点）；`localStemsAssetId` 写入后重启仍在 |

**与 HiFi 的关系（只是记录，不在这一轮做）**：有了 `.flac` 之后，mpv 可以用外挂音轨的方式拿到「纯伴奏」，绕开 WebAudio——这条路等 M3-01 把 mpv 的数据通路捋顺后再评估，不要现在动。

### 九、2026-12-01 边界拍板：播放器不接麦克风，K 歌只到「伴奏输出」

用户拍板（原话要点）：「这种应该一般是播放设备处理吧，我们的项目负责输出伴奏即可。我们只是个播放器而已，怎么可能去负责接收麦克风信号再处理混音？」

结论：**接受，并且这条边界写进规格。** 麦克风的采集、低延迟监听、回声/啸叫抑制、人声与伴奏的实时混音、延迟校准，一律属于**播放设备侧**（声卡的控制面板、调音台、KTV 一体机、外部 DSP、系统 loopback 混音）。Folia 的职责到「把伴奏准确地放出来、导出来」为止。

据此调整范围：

| 原先设想 | 现在 |
|---|---|
| 麦克风采集（`getUserMedia`）、监听回放、回声抑制、延迟校准 | **不做**，不是播放器的活 |
| 人声与伴奏独立音量（麦克风那一路） | **不做**；调音台里的四个推子只管「怎么听这首歌」 |
| K5「K 歌弹窗」 | 改名为**伴奏模式**：原声 ↔ 伴奏滑杆（已有 live 分轨，15 ms 斜坡）+ 逐字歌词 + 大字/台面排版；只是「放伴奏」的画面延伸 |
| K6 导出伴奏 | **已完成（2026-12-01，`14feb7ab1`）**：边播边录 → WAV；原因是 WebCodecs 的 `AudioEncoder` 在 Electron 43 只支持 opus（实测 flac/aac/mp3/pcm-s16 全 false），零依赖拿不到 FLAC，故本版落 16-bit / 44.1 kHz / 立体声 WAV 到 `userData/artifacts/stems`。V1 候选：离线整曲渲染（脱离播放、更快）与 Opus/自写 FLAC 编码器 |
| K1′ 起播预热与门禁、K4 逐字对齐 | 仍做，仍是「放好伴奏」的一部分；K4 已由 M3-04 覆盖，不再单列 |

用户侧的接法（写进帮助文案时用）：麦克风插声卡/调音台，系统或声卡把麦克风直接混进输出；Folia 只提供伴奏与歌词。这样 KTV 效果由设备决定，播放器不承担任何音频采集权限。
