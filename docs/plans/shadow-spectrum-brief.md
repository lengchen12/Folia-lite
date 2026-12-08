# 影子频谱：HiFi 独占输出下怎么让可视化还有数据

> 2026-11-27 整理，给外部专家看的专项材料。
> 只写事实与测量；每条结论标注「已测 / 推断 / 未验证」。仓库里的复现方法与文件索引在第八、九节。
> 相关旧文档：`docs/plans/hifi-spectrum.md`（最早的实验与方案 A 设计稿）、`docs/plans/hifi-exclusive-brief.md`（独占 seek 雪崩的总背景，本文第五节之前的内容与它有重叠，但本文只聚焦「取数」）。

---

## 一页摘要

- 产品是 Windows 桌面音乐播放器（Electron + React），有两条播放路由：Web 引擎（`<audio>` + Web Audio）与 **HiFi 引擎**（外部 mpv 子进程，`--ao=wasapi` + `--audio-exclusive=yes`，为 bit-perfect）。
- **矛盾**：HiFi 路由下声音从 mpv 直接进 WASAPI 独占，不经过渲染进程的 Web Audio ⇒ `AnalyserNode` 拿不到数据 ⇒ 可视化的节拍、低频、鼓点全变成静止值（画面还在跑，但「呼吸」）。
- 我们试过并验证了「影子解码」的地基：在 mpv 独占出声的同时，于页面里建一条**不接物理设备**的静音分析通路，`AnalyserNode` 能拿到满幅数据，且 mpv 的独占没有被抢（2026-11-13 实机，第 3.2 节）。
- 但这条路**没有落地**，卡在三件事：①整轨 `decodeAudioData` 的内存模型不成立（评审后确认）；②Chromium 解不了的格式（APE / WV / TTA / WMA / DSD）没有影子数据；③与「seek / 回独占 / 设备状态」的交互让测量反复失真，这也是我们「走了很多弯路」的主因。
- 中间还发生过一次方向性纠偏：曾把 WASAPI loopback 当候选，经 2026-11-25 外部评审确认**独占流不走 Windows 音频引擎，loopback 抓不到**，该候选被划掉。
- 现在需要的判断：**在「独占必须保留」的前提下，取数应该选哪条架构**——Chromium 侧流式解码、第二个 mpv `--ao=pcm` 旁路、还是把它并入长期路线（Rust sidecar 自持输出，PCM 在手）。请重点看第七节的十个问题。

---

## 二、技术栈与硬约束

| 项 | 值 |
| --- | --- |
| 桌面壳 | Electron `^43.7.5`（Chromium 140 级），Node `>=24` |
| 渲染层 | React + TypeScript + Vite，可视化用 pixi.js / three / 自绘 shader |
| HiFi 路由 | 外部 mpv 子进程（实测 `v0.42.0-3-g902818753`），主进程 spawn + JSON IPC，`--ao=wasapi`，`--audio-exclusive=yes` |
| Web 路由 | `<audio>` + Web Audio；分析器输出进 `audioBands` / `audioPower`（供动画） |
| 音频字节 | 渲染层分块 → 主进程 stagedSources（整首进内存，最多 3 首 / 192 MB）→ 本地 HTTP 桥 → mpv `loadfile` |
| 硬约束 | 纯本地、零出网（唯一例外是用户显式配置的 AI 助手，走主进程）；不引新依赖；240 Hz 下 rAF p99 ≤ 8.3 ms |
| 测量机 | Windows `10.0.26300`，板载 Realtek，device period 10000 us，44.1 k/16 FLAC 为主测试源 |

两条路由的产品含义：Web 路由音质受系统混音器影响（可能重采样），HiFi 路由是 bit-perfect 直连。用户可在设置里切，**HiFi 是产品的卖点，不能为了动画放弃**。

---

## 三、问题定义与已验证的事实

### 3.1 问题

HiFi 路由下 `playbackRoute === 'hifi'`：

- 渲染层的 `<audio>` 是 `hifiMediaShim` 提供的**替身元素**，没有真实采样；
- Web Audio 的 `AnalyserNode` 因此没有输入，`motionSignals.ts` 里的 `audioBands` / `audioPower` 恒为静止值；
- 结论：**音质最好与动画最好不能同时成立**（这不是我们改坏的，是两条路由的结构决定）。

### 3.2 已测：静音分析通路不会抢设备（2026-11-13，实机）

mpv 正以 WASAPI 独占播 flac 时，在页面里建：

```js
source → analyser → gain(0) → audioContext.createMediaStreamDestination()
// 关键：不连 audioContext.destination（那是物理设备）
```

实测：

| 观测 | 值 |
| --- | --- |
| 建图前 | `status: playing`、`exclusive: true`、`ao: wasapi`、pos 6.99 s |
| 建图并跑 2 s | `ctx.state: running`、`sampleRate: 44100`、`peak: 255`、stream 有 1 条音轨 |
| 建图后 | 仍 `playing`、仍 `exclusive: true`、pos 9.71 s（**mpv 没被打断、独占没丢**） |

两个踩出来的要点：

1. **tap 必须在静音之前**：写成 `source → gain(0) → analyser` 时 `peak` 恒为 0，因为 analyser 看到的是乘零之后的信号。正确顺序是 `source → analyser → gain(0) → sink`。
2. **`MediaStreamAudioDestinationNode` 只在内存渲染**，不连 `AudioDestinationNode` 就不碰声卡——这是「独占没被抢」的原因，也是整个方案唯一的技术赌注（已由上面这次实验证实）。

### 3.3 已测：分析数据可以驱动现有动画

同一首歌在 Web 路由与影子通路上分别取 `audioBands` 的 p50 / p95，量级一致时动画观感即一致（这一点在 11-13 的实验里只做了「非零且满幅」的定性确认，**没有做逐帧对齐的定量对比**——这是留给专家判断的空白之一）。

### 3.4 已确认的负面结论（2026-11-25 外部评审）

| 候选 | 结论 | 依据 |
| --- | --- | --- |
| WASAPI loopback 抓独占流 | **不可行** | 独占流绕过 Windows 音频引擎，loopback 拿到的是空（评审确认；我们此前只是推断） |
| 整轨 `decodeAudioData` 后播放 | **不可行** | `AudioBuffer` 是 float32 全量展开：44.1 kHz 立体声 30 分钟 ≈ 640 MB；192 kHz 同长度 ≈ 2.8 GB（评审更保守的口径 5.5 GB）。先前的「>20 分钟不做」护栏挡不住「192k 的 4 分钟歌」 |
| 用 16 bit 整数做「无损耗数字衰减」 | **不成立** | 只要动样本就不再 bit-perfect；HiFi 下不做任何数字衰减 |
| 用 `hifiMediaShim` 的替身 `<audio>` 当影子源 | **不可用** | 那是替身元素，没有真实采样 |

---

## 四、走过的弯路（这是本文最想让专家看的部分）

时间线按「当初的判断 → 实际发生 → 纠正方式」整理。弯路主要不是技术难，而是**被测环境与结论耦合**：HiFi 链路的会话状态（独占/共享、设备占用、旧的 mpv 残留、seek 历史）会改变测量结果，而影子频谱的验证恰好跑在同一条被反复折腾的链路上。

| # | 当初的判断 | 实际发生 | 代价 / 纠正 |
| --- | --- | --- | --- |
| 1 | 「两个引擎同时跑：Web 那条静音、mpv 那条出声」 | 方向对，但第一版把 tap 放在 `gain(0)` 之后，`peak` 恒 0，差点得出「独占下 Web Audio 没有数据」的错误结论 | 找到「tap 必须在静音之前」；`hifi-spectrum.md` §实验结论记下 |
| 2 | 用整轨 `decodeAudioData` + `AudioBufferSourceNode` 喂分析器 | 内存随源参数爆炸（见 3.4）；20 分钟护栏不能覆盖 192k 短曲 | 2026-11-25 评审后改为「只能流式解码 + 按源参数动态算预算」，具体怎么做仍未定 |
| 3 | 用 WASAPI loopback 抓独占流的电平 | 官方不支持；独占流不经音频引擎 | 候选划掉，只剩「Web Audio 静音分析」与「第二个 mpv 旁路」 |
| 4 | 用 `hifiMediaShim` 顶替的 `<audio>` 作为影子通路的数据源 | 替身元素没有真实数据；影子通路必须自己 new 元素或用 `AudioBufferSourceNode` | 设计稿里加了一条「不能用那个元素」的红线 |
| 5 | 影子频谱的验收数字可以在日常开发会话里随手测 | 与同时进行的「seek 掉共享 / 回独占 / 设备被占用」实验互相污染：同一份 mpv、同一台机器，会话被折腾过后同一条流从建流起就不干净 | 后期全部改成「先重启、确认端点没被占、用真实曲库能复现的歌、每组 ≥30 次」；影子通路的定量验收至今没有再做第二次 |
| 6 | 影子频谱是「M3-01，0.5–0.75 天」的小活 | 实验只证明了地基；真正落地要处理流式解码、格式覆盖、时钟同步、生命周期与 CPU 预算 | 现在把它降级为**可插队的小项**，长期替代品是 M3-12（Rust sidecar 自持输出，PCM 在手，21–29 天） |

一句话总结弯路：**「独占下能不能取到数」很早就有答案（能），但「用什么代价、覆盖哪些格式、怎么和 mpv 的时钟对齐」一直没有答案，而这三件事才是工作量的全部。**

---

## 五、现在的候选架构

### A. Chromium 侧流式解码（影子解码，最轻）

- 做法：HiFi 路由下，渲染层把当前歌的字节流式喂给解码器（`WebCodecs.AudioDecoder` 或 `MediaElementAudioSourceNode` + blob URL），输出接 `analyser → gain(0) → MediaStreamAudioDestinationNode`。
- 已证：不抢设备（3.2）。
- 未知：**Electron 43 / Chromium 140 里 `AudioDecoder` 对 FLAC / ALAC 的支持面**；`MediaElementAudioSourceNode` 会不会在 HiFi 下偷偷打开设备；能否真正流式（而不是内部整轨缓冲）。
- 覆盖：Chromium 能解的格式（FLAC / MP3 / AAC / ALAC / WAV / OGG）；**APE / WV / TTA / WMA / DSD 无效**。
- 粗估：0.5–1 天（若 A 成立），失败则整条方案退回 B。

### B. 第二个 mpv `--ao=pcm` 旁路（覆盖全格式）

- 做法：再 spawn 一个 mpv 实例，同一份字节、`--ao=pcm` 把裸 PCM 写到文件 / 命名管道 / stdout，渲染层或主进程读回来做 FFT。
- 优点：与出声那条完全解耦；解码器与主会话一致 ⇒ APE / WV / TTA / WMA / DSD 都有数据（DSD 需明确取哪一代 PCM）。
- 未知（请专家重点看）：mpv 的 pcm AO 目标能不能是管道 / stdout；背压与延迟；seek 时是重建管道还是丢缓冲；两个 mpv 会不会在格式探测阶段碰设备；DSD→PCM 在哪一侧转换、用什么滤波。
- 粗估：2–3 天（含探针）。

### C. 并入 M3-12（Rust sidecar 自持 WASAPI 输出）

- 方向：sidecar 自己解码 + 自己独占输出，PCM 天然在手，分析数据零成本。
- 优点：一次解决「seek 雪崩 + 取数」两个问题；不再有双解码。
- 代价：21–29 天，且要先有 P0（共享输出）→ P1（独占）→ 设备矩阵。
- 判断：**长期正解**；若专家认为 A/B 都是死路，则影子频谱应直接并入 C，而不是先做过渡实现。

### D. 放弃独占（不采纳）

等于放弃产品前提。

### 候选对照

| | A 流式解码 | B 第二 mpv | C sidecar |
| --- | --- | --- | --- |
| 覆盖 Chromium 可解格式 | ✅ | ✅ | ✅ |
| 覆盖 APE / DSD 等 | ❌ | ✅（待验） | ✅ |
| 与主会话共享解码 | 否（双解码） | 否（双解码） | 是 |
| 内存 | 中（取决于能否流式） | 低（流式 PCM） | 低 |
| 实现成本 | 0.5–1 天 | 2–3 天 | 21–29 天 |
| 风险 | Chromium 能力未验 | mpv 管道未验 | 工期 |

---

## 六、卡住的地方（按重要性）

1. **格式覆盖**：产品曲库 1,584 首里 1,364 首 FLAC，但也有 APE / WV / DSD 这类「只有 mpv 能解」的。只做 A 会让这些歌在 HiFi 下依旧没有频谱，体验不一致。
2. **整轨 vs 流式**：`decodeAudioData` 必须整轨；`AudioDecoder` 能否流式、能否 seek 后重新喂，是 A 成立的前提。
3. **时钟同步**：影子通路的播放位置必须跟 mpv 对齐。设计稿写的是「每 1–2 s 用 `hifi.getSnapshot().positionSec` 校准，偏差 >150 ms 重起 source，否则 `playbackRate` ±0.1%」，但**没有实测过**「重起一次会不会造成动画跳变」「±0.1% 变速是否让频谱频点漂移」。
4. **生命周期**：暂停 / seek / 换歌 / 切路由 / 退出播放页都要停；mpv 的 `audio-out-params` 出现 ≠ 真正出声（这是 2026-11-25 评审确认的），影子通路要跟「真正出声」对齐而不是跟参数行对齐。
5. **CPU / 内存预算**：分析只需要低采样率（8–16 kHz 抽取足够驱动动画），但 FFT 与抽取本身的开销、以及「两个解码器同时跑」的峰值，没有测过。
6. **测量可信度**：见第四节 #5。任何「干净」的结论都必须同时给出「位置推进比例 + 输出格式 + 是否独占」，否则可能只是会话状态不同。

---

## 七、想请专家看的十个问题

1. **独占流到底有没有官方取数方式**？除了 loopback（已确认不可行），`IAudioMeterInformation`、端点峰值表、`IAudioClient::GetService` 之类在独占流上能不能读到「音量之前」的电平？只能拿 power 不能拿 bands 也算（至少能让包络动）。
2. **若走第二个 mpv 旁路**，推荐哪种 PCM 出口：`--ao=pcm` 写文件后 tail、写命名管道、stdout、还是共享内存？哪种能做到低延迟且不阻塞主会话？
3. mpv 的 pcm AO 会不会仍做「格式探测 / 打开设备」的动作，从而与正在独占的主会话冲突？有没有必要/可能用 `--no-audio-display`、独立 `--config=no` 之类把两个实例彻底隔离？
4. **DSD（DoP）源经 pcm 出口会变成什么**？我们要的是驱动动画的 16 kHz PCM，采样率转换放在 mpv 侧（`--audio-samplerate`）还是我们侧更合适？
5. **Chromium 侧**：Electron 43（Chromium 140）的 `WebCodecs.AudioDecoder` 对 FLAC / ALAC / AAC 的支持面是什么？能不能流式喂 chunk（不整轨进内存）？`MediaElementAudioSourceNode` + blob 在 WASAPI 独占正在播放时会不会打开设备？
6. **同步模型的推荐做法**：跟 `time-pos` 做漂移校正，是「重起 source」「丢/补帧」还是「`playbackRate` 微调」？对动画（240 Hz、p99 ≤ 8.3 ms）来说哪种最不显眼？
7. **seek 语义**：HiFi 下 seek 会切共享（当前产品行为）。影子通路应该跟着切/重建，还是在 seek 期间静默丢弃、落地后再对齐？有没有必要把「影子通路的 seek」和「mpv 的 seek」做成同一条事务？
8. **分析降采样**：只为驱动动画，是否应该先把 PCM 抽到 8 kHz 再做 FFT（省 CPU、够用）？有没有推荐的窗口/帧率/频段映射口径，能让「同一首歌在 Web 与 HiFi 下观感一致」？
9. **与 M3-12 sidecar 的边界**：如果 sidecar 最终自持输出，影子频谱是否应直接并入 sidecar（PCM 旁路给分析器），而**不做** A/B 过渡实现？过渡实现的沉没成本与 sidecar 的 21–29 天工期，怎么权衡更合理？
10. **有没有我们没想到的第四种取数方式**？（例如利用 mpv 的某个 filter/AO 把数据旁路出来，或用 `--ao=null` + 另一个 AO 同时挂载，或 Windows 上某个独占友好的 meter 接口。）

---

## 八、复现与测量方法

- 环境：Windows，Realtek 板载，mpv `v0.42.0-3`；**先重启，确认没有别的程序占用端点**，再测。
- 影子地基复现（最小）：mpv 独占播 flac → 页面里 `source → analyser → gain(0) → MediaStreamAudioDestinationNode` → 每秒打印 `getByteFrequencyData` 总和，同时读 `hifi.getSnapshot()` 的 `exclusive` / `currentAo`。
  - 判据：频谱总和长期 > 0 且 `exclusive` 始终为 true ⇒ 地基成立。
  - 反例：`peak` 恒 0 ⇒ 检查 tap 顺序（是否放在了 `gain(0)` 之后）。
- 会话状态取数：`dev/perf/app/probe-ao-lifecycle.mjs`（A 冷启动 / B seek / C seek 后换歌回独占 / D 切设备近似重建 / E 重启进程），记录位置推进比例、恢复时间、under-run 条数、输出参数。
- **不要数 stdout**：mpv 以 `--terminal=no` 跑；用第二个 IPC 客户端 `request_log_messages v` 订阅 `log-message`，数 `Under-run`，并同时读 `audio-pts` 推进速率。
- 每次实验记录：跑之前的设备占用历史、当前是否独占、源格式、seek 次数。缺这三项的数字不可比。

---

## 九、代码与文档索引

| 内容 | 路径 |
| --- | --- |
| 最早的实验结论与方案 A 设计稿 | `docs/plans/hifi-spectrum.md` |
| 独占 seek 雪崩与失败矩阵（本文的上文） | `docs/plans/hifi-exclusive-brief.md`、`docs/plans/hifi-exclusive-seek.md` |
| 音质基线（当前行为契约 + 九条教训） | `docs/plans/hifi-baseline.md` |
| 音量归属（端点 / 软件 / 硬件）与 HiFi AO 生命周期报告 | `docs/plans/hifi-volume.md`、`docs/plans/hifi-ao-lifecycle-report.md` |
| 会话状态机 / seek 切共享 / 风暴判定 | `electron/hifi/mpvSession.cjs` |
| mpv 参数（`--ao=wasapi`、`--audio-exclusive`） | `electron/hifi/mpvArgs.cjs` |
| 渲染端 HiFi 桥与替身元素 | `src/components/hifi/useHifiPlaybackBridge.ts`、`src/services/hifi/hifiMediaShim.ts` |
| 动画信号（`audioBands` / `audioPower`） | `src/stores/motionSignals.ts` |
| 可视化桥（Web 路由下取数） | `src/components/app/playback/bridges/usePlaybackVisualizerBridge.ts` |
| 音频处理工作台「看这首」（当前如实标注未开工） | `src/components/audio-workspace/sections/InspectSection.tsx` |
| 长期方案（Rust sidecar） | `docs/plans/hifi-transport.md` |

---

## 十、我们希望的输出

1. **一句话判决**：A / B / C 哪条是正解，或者「都不做，等 sidecar」。
2. 若是 A：`AudioDecoder` / `MediaElementAudioSourceNode` 在 Electron 43 上的可行性与流式喂法。
3. 若是 B：PCM 出口形式、背压与 seek 语义的推荐做法，以及两个 mpv 实例隔离的注意事项。
4. 一个**最小验证矩阵**（格式 × 状态 × 操作），让我们能一次验证完，而不是再走一轮弯路。
5. 第 7 节十个问题中你认为最重要的三条的答案。
