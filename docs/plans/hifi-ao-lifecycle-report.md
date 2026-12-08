# HiFi 独占输出：AO 生命周期实验报告（2026-11-25，合并版）

> 一句话：独占模式下拖动进度条会崩，原因不是 mpv 参数，而是「在独占流上直接 seek」；把「seek 落地后重建一次 AO」做成生命周期，能在本机同时保住独占与 0 under-run，代价是 0.26–0.41 s 断口。
>
> 结论标注：**[已测]** 本次实测；**[推断]** 由数据推出但未直接验证；**[未验证]** 待更多实验。
> 这是本课题**唯一**的实验报告（原先的 `hifi-seek-recovery-report.md` 已并入本文）；设计文档是 `docs/plans/hifi-seek-recovery.md`，对外简版是 `docs/plans/hifi-exclusive-brief.md`。

---

## 一、摘要

| # | 结论 | 证据强度 |
| --- | --- | --- |
| 1 | `ao-reload` 是**真重建**：`Uninit wasapi` → `Accepted as … (exclusive)` → `IAudioClient::Initialize` → `Entering dispatch loop`，不是软重配 | **[已测]** |
| 2 | 雪崩来自「**在独占流上 seek**」：seek 后什么都不做，2.5 s 内 210 条 under-run、`Device delay` −337.9 ms；重建后 0 条 | **[已测]** |
| 3 | 「seek 落地后重建 AO」在 7 种参数上把 under-run 压到 0–4 条，代价 259–413 ms 断口；44.1 系最贵（多一次 Initialize） | **[已测]** |
| 4 | 现状（seek 即退共享）不会没声音，代价是**整首失去直连**（30 轮：0 under-run、rate 0.984–1.001×、`exclusive` 0/30） | **[已测]** |
| 5 | 100 轮验收**并非全绿**：44.1 为 94/100、192 为 88/100 保持独占；失败形态是「重建被拒 → 退共享」，不是「重建成功后又被顶掉」 | **[已测]** |
| 6 | 剩余失败集中在 AO 重建这一步（`ao-reload` 失败或未拿到 `audio-out-params`）；先抓 AO 日志与重试，再谈「手动重连」按钮 | **[推断]** |

三个关键数字：**94/100**、**88/100**（100 轮保持独占）；**259–413 ms**（重建断口）；**0 → 0**（重建前后 under-run）。

---

## 二、背景与问题

HiFi 模式的决定是「独占优先、失败静默回退」。在这个前提下，只要用户在播放页拖动进度条／点击进度条，行为就是：

1. 先把会话从独占切到共享（`set_property audio-exclusive false` + `ao-reload`）；
2. 再发 `seek`；
3. **同一首歌内不再回到独占**（回独占只发生在换歌与 `stop()`）。

产品层面这「能用」——不会没声音、不会 under-run——但代价是拖一下之后，这首歌剩下的时间都在 48 kHz/float 的系统混音器里，徽标掉到「系统混音」，HiFi 名存实亡。

要回答三个问题：

1. 为什么「独占流上 seek」会崩（呲呲声 / 位置不动 / 时钟失真）？
2. `ao-reload` 到底算不算「重建输出」？
3. 有没有办法在**保留独占**的前提下拖动进度条？

---

## 三、环境与前提

| 项 | 值 |
| --- | --- |
| OS | Windows 10.0.26300（WIB +07:00） |
| 端点 | Realtek 板载；`Device period: default 10000 us`；端点主音量约 6%（`QueryHardwareSupport = 0x7`） |
| mpv | 系统安装 `C:\Program Files\MPV Player\mpv.exe`，`mpv 0.42.0-3-g902818753` |
| mpv 关键参数 | `--ao=wasapi --audio-exclusive=yes --volume=100 --gapless-audio=weak --no-resample`（不设 `--audio-samplerate` / `--audio-format`） |
| 宿主 | Electron `^43.7.5`（Chromium 140 级），渲染层 Web Audio 只做可视化/分析 |
| 主进程桥 | 整首音频以 `Range` 分块暂存进主进程内存（`MAX_ENTRIES = 3`、`MAX_TOTAL_BYTES = 192 MB`），127.0.0.1 HTTP 桥喂给 mpv |
| 曲库样本 | 1,585 首：flac 44.1/16 ×1153、mp3 44.1 ×198、flac 48/24 ×148、flac 48/16 ×28、mp3 48 ×21、flac 192/24 ×20、flac 44.1/24 ×14、flac 96/24 ×1、ape 44.1/16 ×1、m4a ×1（解析失败） |

**干净状态前提**（每次实验前）：没有别的独占客户端、mpv 是新建进程、端点音量未变；测量期间不开 DevTools（trace 会把关键路径拖慢 1.5–1.9×，见 2026-11-20 的 M2-24 实验）。

---

## 四、方法与仪器

| 仪器 | 文件 | 测什么 | 口径与局限 |
| --- | --- | --- | --- |
| ① 生产会话探针 | `dev/perf/app/probe-ao-lifecycle.mjs` | 走真实应用代码路径（`createMpvSession`），A/B/C/D/E 五组；100 轮 / 40 轮矩阵都来自它 | 读 mpv 快照（`exclusive`/`spdif`/`audioOutParams`/`positionSec`/`exclusiveRebuilds`/`exclusiveRebuildFailures`），不解析音频本身；`rate` = 位置推进 / 墙钟；under-run 数来自应用 `logWarn` 收到的 mpv 行 |
| ② 裸 mpv + AO 日志 | `dev/perf/app/probe-ao-reload.cjs` | AO 的 `Uninit`/`Initialize`/`dispatch loop` 时间线、逐条 under-run | 独立进程，不经过应用桥；时间戳来自 mpv 日志增量 |
| ③ seek + 重建矩阵 | `dev/perf/app/run-seek-reload-matrix.cjs` | 每种参数 3 次：seek → 80–95 ms 后 `ao-reload` | 时间锚点：seek 发出、`ao-reload` 发出、AO 报 `Entering dispatch loop` |
| ④ 缓冲参数探针 | `.runtime/hifi-probe/probe-buffer.cjs` | 四档 `--wasapi-exclusive-buffer` 的稳态 under-run | **不做 seek**，因此测不出 seek 后的差异（见 E7） |

---

## 五、实验与原始数据

### E1 · 生产会话：现状「seek → 退共享」30 轮（44.1/16，蔡琴《渡口》）

| round | rate | underruns | exclusive |
| --- | --- | --- | --- |
| 1（冷启动第一轮） | **3.285×** | 0 | false |
| 2 | 0.997× | 0 | false |
| 3 | 0.999× | 0 | false |
| 4 | 0.993× | 0 | false |
| 5 | 0.991× | 0 | false |
| 6 | 0.999× | 0 | false |
| 7 | 0.988× | 0 | false |
| 8 | 0.992× | 0 | false |
| 9 | 0.991× | 0 | false |
| 10 | 1.001× | 0 | false |
| 11 | 0.992× | 0 | false |
| 12 | 0.990× | 0 | false |
| 13 | 0.993× | 0 | false |
| 14 | 0.992× | 0 | false |
| 15 | 0.984× | 0 | false |
| 16 | 1.000× | 0 | false |
| 17 | 0.988× | 0 | false |
| 18 | 0.994× | 0 | false |
| 19 | 0.989× | 0 | false |
| 20 | 0.985× | 0 | false |
| 21 | 0.985× | 0 | false |
| 22 | 0.985× | 0 | false |
| 23 | 0.994× | 0 | false |
| 24 | 0.999× | 0 | false |
| 25 | 0.994× | 0 | false |
| 26 | 0.992× | 0 | false |
| 27 | 0.989× | 0 | false |
| 28 | 0.995× | 0 | false |
| 29 | 1.000× | 0 | false |
| 30 | 0.985× | 0 | false |

汇总：`rate p50 = 0.992×`、`p95 = 1.001×`、其余 0.984–1.001×；`underruns = 0`（30/30）；`exclusive = 0/30`。
第 1 轮的 3.285× 是冷启动特例（seek 后立刻进采样窗口，位置基准未稳），后续不复现。

**[已测]** 现状「seek → 退共享」不掉音、不 under-run，代价是整首不再直连。

### E2 · 冷启动 vs seek：7 种参数（每种 1 轮筛查）

| 参数 | A 组（冷启动）rate | A exclusive | A 实际输出 | B 组（seek）rate | B exclusive | B 实际输出 |
| --- | --- | --- | --- | --- | --- | --- |
| ape 44.1/16 | 1.015× | true | 44100/s16 | 0.996× | false | 48000/float |
| flac 192/24 | 0.943× | true | 192000/s32 | 0.989× | false | 48000/float |
| flac 44.1/16 | 1.015× | true | 44100/s16 | 0.986× | false | 48000/float |
| flac 44.1/24 | 1.026× | true | 44100/s32 | 0.992× | false | 48000/float |
| flac 48/16 | 0.997× | true | 48000/s16 | 0.995× | false | 48000/float |
| flac 48/24 | 0.956× | true | 48000/s32 | **3.336×** | false | 48000/float |
| flac 96/24 | 0.991× | true | 96000/s32 | 0.995× | false | 48000/float |

- A 组 7 种全部独占成立、格式与源一致、0 under-run。
- B 组 7 种全部退到共享（`48000/float` 是 Windows 混音器统一档）、0 under-run；`flac 48/24` 的 3.336× 是同类测量离群（该轮 seek 目标接近曲末，位置基准被截断），3 次重复未复现。

### E3 · 裸 mpv 的 AO 生命周期时间线

**A. 192 kHz/24（BEYOND《海阔天空》）：seek 后什么都不做**

```
（seek 12s 发出后 2.5 s 内）
under-run 条数：210
worst Device delay：-337.9 ms
```

**B. 同一首、同一位置，seek 后 80 ms 执行 `ao-reload`**

```
+0 ms      Run command: ao-reload
+0 ms      Uninit wasapi
+18 ms     Uninit wasapi done
+136 ms    Accepted as stereo s32 @ 192000hz -> stereo s32 (32/24 bits) @ 192000hz (exclusive)
+136 ms    IAudioClient::Initialize
+215 ms    Entering dispatch loop
之后 3.2 s：under-run 0
```

**C. 44.1 kHz/16（Beyond《曾是拥有》）：seek + `ao-reload`**

```
seek → ao-reload 发出：94 ms 后
AO 重建期间：Trying buffer duration 10068 us
            IAudioClient::Initialize（第二次）
            （等价于 AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED 的重试路径）
AO down ≈ 306–323 ms；seek→ready ≈ 386–417 ms
重建前 under-run 2，重建后 0
```

**D. 同一首 192/24：立刻重建 vs 延迟重建**

| 场景 | 重建前 under-run | 重建后 under-run | AO down | seek→ready |
| --- | --- | --- | --- | --- |
| seek 后 80 ms 重建 | 3 | 0 | 181 ms | 274 ms |
| seek 后 2.5 s 才重建 | 210 | 0 | 215 ms | — |

### E4 · seek 后立刻 `ao-reload`：7 种参数 × 3 次

每次流程：`load` → 等 1.8 s → `seek 12` → 80–95 ms 后 `ao-reload` → 观察 3.2 s。
`AO down` = `ao-reload` 发出 → AO 重新 `dispatch loop`；`seek→ready` = seek 发出 → AO 就绪。

| 参数 | rep | seek→reload | AO down | seek→ready | underruns 前 | 后 |
| --- | --- | --- | --- | --- | --- | --- |
| flac 44.1/16 | 1 | 80 ms | 306 ms | 386 ms | 2 | 0 |
| flac 44.1/16 | 2 | 94 ms | 323 ms | 417 ms | 2 | 0 |
| flac 44.1/16 | 3 | 94 ms | 319 ms | 413 ms | 3 | 1 |
| flac 44.1/24 | 1 | 94 ms | 337 ms | 431 ms | 2 | 0 |
| flac 44.1/24 | 2 | 94 ms | 319 ms | 413 ms | 3 | 0 |
| flac 44.1/24 | 3 | 93 ms | 320 ms | 413 ms | 1 | 0 |
| flac 48/16 | 1 | 92 ms | 163 ms | 255 ms | 2 | 0 |
| flac 48/16 | 2 | 93 ms | 173 ms | 266 ms | 2 | 0 |
| flac 48/16 | 3 | 94 ms | 165 ms | 259 ms | 2 | 0 |
| flac 48/24 | 1 | 80 ms | 171 ms | 251 ms | 4 | 1 |
| flac 48/24 | 2 | 93 ms | 185 ms | 278 ms | 3 | 0 |
| flac 48/24 | 3 | 94 ms | 171 ms | 265 ms | 3 | 0 |
| flac 96/24 | 1 | 94 ms | 196 ms | 290 ms | 0 | 0 |
| flac 96/24 | 2 | 92 ms | 179 ms | 271 ms | 0 | 0 |
| flac 96/24 | 3 | 93 ms | 177 ms | 270 ms | 0 | 0 |
| flac 192/24 | 1 | 92 ms | 163 ms | 255 ms | 2 | 1 |
| flac 192/24 | 2 | 94 ms | 178 ms | 272 ms | 2 | 1 |
| flac 192/24 | 3 | 91 ms | 205 ms | 296 ms | 3 | 1 |
| ape 44.1/16 | 1 | 95 ms | 316 ms | 411 ms | 2 | 1 |
| ape 44.1/16 | 2 | 94 ms | 306 ms | 400 ms | 3 | 1 |
| ape 44.1/16 | 3 | 93 ms | 317 ms | 410 ms | 1 | 1 |

按参数取中位数：

| 参数 | AO down | seek→ready | underruns 前→后 |
| --- | --- | --- | --- |
| flac 44.1/16 | 319 ms | 413 ms | 2→0 |
| flac 44.1/24 | 320 ms | 413 ms | 2→0 |
| flac 48/16 | 165 ms | 259 ms | 2→0 |
| flac 48/24 | 171 ms | 265 ms | 3→0 |
| flac 96/24 | 179 ms | 270 ms | 0→0 |
| flac 192/24 | 178 ms | 272 ms | 2→1 |
| ape 44.1/16 | 316 ms | 410 ms | 2→1 |

观察：

1. 44.1 kHz / APE 的断口（约 410–413 ms）比 48/96/192 kHz（259–272 ms）多约 145 ms，差异全落在 AO 重建里（`AO down` 320 ms vs 170 ms）。
2. 三次之间抖动 ±35 ms，量级稳定。
3. 重建后 under-run 基本归零；192/24 与 APE 偶尔残留 1 条（重建前已排队的尾巴）。

### E5 · 100 轮产品验收矩阵（实验开关开启）

命令：`FOLIA_HIFI_SEEK_REBUILD=1 node dev/perf/app/probe-ao-lifecycle.mjs --rounds=100 --groups=B --file=<曲目>`。每轮「播放 → seek → 重建 → 观察」。

| 曲目 | 轮次 | 保持独占 | 有效 rate 轮次 | 成功轮次的 rate 中位数（区间） | under-run 合计 |
| --- | --- | --- | --- | --- | --- |
| 44.1 kHz / 16 bit（蔡琴 - 渡口） | 100 | **94/100** | 90（4 轮 rate 无法测量） | 0.993（0.363–1.016） | 0 |
| 192 kHz / 24 bit（BEYOND - 海阔天空） | 100 | **88/100** | 88 | 0.996（0.986–1.010） | 0 |

rate 的中位数与区间**只统计成功保持独占、且 rate 可测的轮次**；未保持独占的轮次不参与统计，单列在下面。

成功轮次里有一个要点名的异常：44.1 的 90 个有效轮次中，有 1 轮 rate 只有 **0.363**（位置推进严重滞后），但它仍保持了独占、under-run 为 0——说明「保持独占」与「时钟走得顺」是两件事，不能只看 `exclusive`。

#### E5.1 44.1 kHz：未保持独占的轮次（原始数据）

| 轮次 | rate | under-run | 保持独占 | 本轮落点 |
| --- | --- | --- | --- | --- |
| 57 | 0.908 | 0 | **否** | 未记录（当时探针还没有落点字段） |
| 59 | 1.059 | 0 | **否** | 未记录 |
| 66 | 1.056 | 0 | **否** | 未记录 |
| 69 | 1.071 | 0 | **否** | 未记录 |
| 70 | 1.063 | 0 | **否** | 未记录 |
| 71 | 1.067 | 0 | **否** | 未记录 |

失败集中在第 57–71 轮，前 56 轮全绿。

#### E5.2 192 kHz：未保持独占的轮次（原始数据）

| 轮次 | rate | under-run | 保持独占 | 本轮落点 |
| --- | --- | --- | --- | --- |
| 6 | 1.026 | 0 | **否** | 未记录 |
| 7 | 1.026 | 0 | **否** | 未记录 |
| 9 | 1.050 | 0 | **否** | 未记录 |
| 16 | 1.016 | 0 | **否** | 未记录 |
| 20 | 1.028 | 0 | **否** | 未记录 |
| 29 | 0.990 | 0 | **否** | 未记录 |
| 47 | 1.013 | 0 | **否** | 未记录 |
| 59 | 1.033 | 0 | **否** | 未记录 |
| 69 | 0.987 | 0 | **否** | 未记录 |
| 78 | 0.983 | 0 | **否** | 未记录 |
| 81 | 1.048 | 0 | **否** | 未记录 |
| 89 | 0.994 | 0 | **否** | 未记录 |

失败从第 6 轮就出现，且从头到尾分散——不像热身问题。

#### E5.3 44.1 kHz：rate 无法测量的轮次（原始数据）

| 轮次 | rate | under-run | 保持独占 |
| --- | --- | --- | --- |
| 91 | n/a | 0 | 是 |
| 92 | n/a | 0 | 是 |
| 93 | n/a | 0 | 是 |
| 94 | n/a | 0 | 是 |

这 4 轮的位置推进采样没有拿到（`recovery=n/ams`），但独占保住了。它们不进 rate 统计，也不计为失败。

### E6 · 40 轮失败归因（仪器升级后）

给探针加了三个字段：随机落点（时长的 5%–95%）、重建次数 `exclusiveRebuilds`、重建失败次数 `exclusiveRebuildFailures`，用来区分「没重建」「重建被拒」「重建成功后又掉」三种形态。

| 曲目 | 轮次 | 保持独占 | 成功轮次的 rate 中位数（区间） |
| --- | --- | --- | --- |
| 192 kHz / 24 bit | 40 | **39/40** | 0.997（0.982–1.007） |
| 44.1 kHz / 16 bit | 40 | **40/40** | 0.992（0.977–1.010） |

失败轮次的完整原始数据：

| 曲目 | 轮次 | seek 落点 | 方向 | 重建后位置 | 重建次数 | 重建失败次数 | rate | under-run | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 192k/24 | 2 | 103.8 s | forward | 108.8 s | 1 | 1 | 1.040 | 0 | **重建被拒 → 退共享** |

44.1 的 40 轮全部保持独占，没有失败行。

**结论：是「重建被拒」，不是「重建成功又被顶掉」。** 唯一失败的判定字段是 `rebuilds=1, failures=1`：重建被调用一次，但 `ao-reload` 失败、或之后没拿到 `audio-out-params`，于是走「退共享、本首不再试」。没有任何一轮是「重建成功（failures=0）之后又掉回共享」。这也解释了 E5 里失败轮次为什么 under-run 为 0：它们根本没进到「在独占流上播放新位置」的阶段。

**方向相关性这次没测出来**：落点随机化其实是「从约 1 s 处向 5%–95% 的随机位置」跳，40 轮全部是 `forward`，无法回答「向前/向后、靠近曲首/曲尾」的差异。下一版探针要先 seek 到中段，再做第二次随机 seek。

### E7 · 缓冲参数实验（不成立）

在 44.1/16 上对比 `--wasapi-exclusive-buffer` 的 `default` / `500ms` / `1s` / `2s` 四档：四档 under-run 前后都是 0，没有复现「独占流上 seek」的雪崩（该探针不做 seek，只测稳态）。⇒ 这个仪器测不出缓冲参数对「seek 后重建」的影响；**先不动 `--wasapi-exclusive-buffer`**。

### E8 · 数据文件

- 生产探针汇总：`data/artifacts/hifi-ao-lifecycle.json`；30 轮原始日志 `.runtime/ao-probe-B.log`；100 轮 `.runtime/matrix-441-100.log` / `matrix-192-100.log`；40 轮诊断 `data/artifacts/diag-192-40.json` / `diag-441-40.json`
- 格式矩阵：`.runtime/ao-matrix-<fmt>.json`（7 份）
- seek+reload 明细：`.runtime/hifi-probe/seek-reload-matrix.json`（21 条）
- AO 日志：`data/artifacts/ao-logs/ao-reload-*.log`
- 说明：`data/artifacts/` 与 `.runtime/` 都不入库；需要复核时按第九节命令重跑。

---

## 六、分析

### 6.1 `ao-reload` 是真重建 [已测]

日志是完整的 AO 销毁 + 新建：`Uninit wasapi` → `Uninit wasapi done` → `Accepted as stereo s32 @ 192000hz (exclusive)` → `IAudioClient::Initialize` → `Entering dispatch loop`。外部评审提出的「mpv 的 `ao-reload` 也许只是重配参数」在本机 mpv 0.42 上不成立。

### 6.2 雪崩的触发点是「在独占流上 seek」，不是重建 [已测]

同一首、同一 seek 位置：什么都不做 → 2.5 s 内 210 条 under-run、`Device delay −337.9 ms`；seek 后立刻重建 → 3 条（都在重建前）→ 重建后 0。⇒ 独占流上 seek 让设备时钟/缓冲进入持续饥饿，重建 AO 是把它拉回正常的手段，不是原因。

### 6.3 重建代价与采样率相关，44.1 系多一次 Initialize [已测＋推断]

44.1 kHz 与 APE 的 AO 重建约 306–337 ms，48/96/192 约 163–205 ms。44.1 系日志里能看到第二次 `Trying buffer duration 10068 us` + `IAudioClient::Initialize`，与 `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 的处理路径吻合 **[推断]**：44.1 kHz 下 mpv 第一次 Initialize 的周期不被接受，必须重算周期再建一次，因此多 100–150 ms。若成立，「44.1 的断口能否压到 250 ms 左右」取决于能否让 mpv 一次拿到可接受的 buffer duration（预置缓冲参数或对齐 10000 us 周期）。**[未验证]**

### 6.4 现状的代价是「失去直连」，不是「没声音」 [已测]

30 轮全部退共享、0 under-run、位置推进 0.984–1.001×。用户听到「拖完继续播」，看不到「这一首剩下的时间一直在 48 kHz/float 的混音器里」——也解释了徽标为什么在 seek 后掉到「系统混音」。

### 6.5 因此存在第三种设计 [已测]

「保留独占 + seek 落地后立即重建」在 7 种参数上把 under-run 压到 0–4 条，代价 259–413 ms 断口。它不是免费的，但把「拖一下就整首掉直连」换成了「拖一次断 0.3 秒」。拖动过程中不应逐次重建（会变成连续断口）：现有实现是 90 ms 去抖，在去抖结束、seek 真正落地之后重建一次。

### 6.6 剩下的失败是「重建被拒」 [已测]

E6 的 `rebuilds=1, failures=1` 说明失败发生在 `ao-reload` / 拿参数这一步。方向相关性、以及「为什么 44.1 在第 57 轮之后开始出现失败」目前都还没有答案。

### 6.7 尚不能解释的现象 [未验证]

1. `flac 48/24` 的 3.336× 离群，3 次重复未复现；怀疑 seek 目标接近曲末导致位置基准被截断，需要在探针里记录 `duration` 与目标比例确认。
2. 192/24 与 APE 重建后偶尔残留 1 条 under-run：是重建前已排队、重建后才被计数，还是重建本身还有一次小饥饿？需要把 under-run 时间戳与 `dispatch loop` 对齐判定。
3. 44.1 系第二次 Initialize 是否真是对齐重试，还是 mpv 在独占/DoP 路径上的另一条重开逻辑？需要 `--msg-level=ao=v,wasapi=v` 更细的日志。
4. E5 的 44.1 里，成功轮次出现 rate 0.363 但独占保留：是位置采样窗口问题，还是重建后时钟确实慢了一截？

---

## 七、三种策略对照与设计决定

| 策略 | 位置推进 | under-run | 独占 | 断口 | 结论 |
| --- | --- | --- | --- | --- | --- |
| seek 后退共享（旧默认） | 0.99× | 0 | 整首失去 | 无 | 保留为默认 |
| 独占流上直接 seek | 0.40–0.52× | 2.5 s 内 210 条，worst −337.9 ms | 名义保持 | 严重卡顿 | 不可用 |
| seek 后重建（本方案） | 0.99–1.01× | 0 | 保持 | 0.26–0.41 s | 实验开关，默认关 |

已落地的设计决定：

1. **不改内核**：继续用 mpv，把「随机定位」做成生命周期：单次 seek → 等新位置落地 → 90 ms 去抖后 `ao-reload` 一次 → 校验（独占、参数、位置推进）→ 失败才退共享。
2. **随机定位统一语义**：点击进度条、拖动后松开、跳回已播位置、跳到未播位置、快捷键、时间戳输入，全走同一路径；不按「目标是否播过」分叉。
3. **防并发**：`seekGeneration` 递增，旧代际的重建回调直接作废；去抖窗口内多次定位只执行最后一次。
4. **降到本首**：重建失败就退共享、本首不再尝试；下一首重新申请独占（粘性降级，不静默重试）。
5. **DoP 单独对待**：DoP 只允许存在于独占直通上；退共享是事务（先清 `audio-spdif`，再关独占，再重建共享流），任何一步失败都不当作成功。
6. **可开关**：设置 → 音乐 → 播放引擎 → 输出组「定位时重建独占输出（实验）」，默认关；`本次会话` 行显示「已重建 N 次」。主进程由 `hifi:configure` 下发，不新增存储键。
7. **bit-perfect 三层口径**：`audio-out-params` 只证明格式协商；徽标与文案按「格式层 / 软件处理层 / 设备层」三层说话，不把 `exclusive=true` 当直连证明。

---

## 八、未决问题

### 8.1 机制问题（给外部专家）

1. 独占流上 seek 后 210 条 under-run 且 `Device delay` 出现 −337.9 ms 这类负值，说明 `IAudioClock`/设备位置在 seek 后失真。是 mpv 的 AO seek 路径（flush / `IAudioClient::Reset` / 重新 `Start`）没走对，还是 WASAPI 独占流本身在 seek 后必须重建？
2. `ao-reload` 的 `Uninit` + `IAudioClient::Initialize` 是否等价于「销毁并新建 AO」的全部语义？还是仍有共享的 `IAudioClient`/事件句柄残留（例如 `IAudioClient3` 的 period 状态）？
3. 44.1 的额外 145 ms：能否通过 `--wasapi-exclusive-buffer` 或预置 period 让 44.1 kHz 一次 Initialize 成功，把断口降到与 48/192 同级？
4. 在「seek → 重建 AO」路径里，如何证明新流仍是 bit-perfect（除 `audio-out-params` 外需要什么独立证据）？
5. 业内播放器（foobar2000 / JRiver / Roon）在独占下拖进度条是「退共享」「重建 AO」还是「禁止拖动」？0.3 s 断口是否属于可接受范围？
6. 若某设备上重建也救不回来（本机曾见 re-arm 后 0.394×），最稳的降级顺序是什么？
7. 重建被拒（`ao-reload` 失败或拿不到参数）在 192 kHz 下偶发（100 轮 12 次、40 轮 1 次），有没有办法从 AO 状态侧提前判断「这次重建会失败」？

### 8.2 产品取舍（需要拍板）

1. **默认值**：先默认关（当前），观察一版后是否默认开？还是永远作为「HiFi 用户的高级选项」？
2. **断口可接受度**：0.26–0.41 s 静音是否需要更明确的产品提示（首次开启一句说明，还是要 toast）？
3. **44.1 的 ~145 ms**：值不值得开一个 `--wasapi-exclusive-buffer` 实验分支？
4. **重建失败的可见性**：现在只记进快照（本次会话行显示次数）；失败时是否给一条状态消息？
5. **DSD/DoP 定位**：是否要在 DoP 播放中**禁用**「定位后重建」开关，避免两次状态切换叠加风险？
6. **验收门槛**：正式开启前，是否必须跑完 100 次级矩阵（44.1/24、48/16、48/24、96/24、192/24）+ 2 小时长播 + DoP 30 次？
7. **架构**：现在就把五件套（AudioSession / ExclusiveOutputManager / SeekController / AudioRecovery / AudioDiagnostics）拆出来，还是等默认开启后再重构？倾向后者。
8. **BASS 分支**：若矩阵在某设备上失败率不为 0，是否启动 BASS 对照，还是继续在 mpv 上打补丁？
9. **手动重连**：是否加「手动重新建立独占连接」按钮？（建议：等 8.1.7 有答案再加。）

---

## 九、复现命令

```bat
:: E1 / E5 / E6：生产会话探针（A/B/C/D/E 五组；100 轮矩阵用 --rounds=100）
node dev/perf/app/probe-ao-lifecycle.mjs --rounds=30 --groups=B --file="D:\音乐\歌曲\蔡琴\蔡琴 - 渡口.flac"

:: 实验开关开启（当前版本默认关，也可以在设置里开）
set FOLIA_HIFI_SEEK_REBUILD=1

:: E3：裸 mpv + AO 日志（先 seek 再立刻重建）
node dev/perf/app/probe-ao-reload.cjs "D:\音乐\歌曲\BEYOND\BEYOND - 海阔天空.flac" reload-after-seek

:: E3 日志解析（生命周期 + under-run 分窗）
node dev/perf/app/analyze-ao-log.cjs

:: E4：跨参数矩阵（7 种 × 3 次）
node dev/perf/app/run-seek-reload-matrix.cjs
```

> 注意：这些实验会占用独占设备；先关掉其它播放器与通讯软件。测量前重启 mpv、确认端点音量未变。

---

## 十、对路线图的影响

- **M3-12（Rust sidecar）继续「实验结论驱动」**：若 8.1 的 1、3、7 指向「重建 AO 已足够」，sidecar 的紧迫性下降；反之若重建失败率无法压到可接受，则是 sidecar 的强证据。
- **新增候选方案**：`hifi_seek_keeps_exclusive` 隐藏开关（当前默认仍退共享），用于 A/B 真机听感对比；已做成设置里的实验开关。
- **影子频谱**按专家结论改为「流式解码 + 第二个 `mpv --ao=pcm`」，不再考虑 WASAPI loopback（官方不支持独占流）。
- **徽标**要加 verified 层：`exclusive=true` 只表示流是独占，不代表逐样本直通。

---

## 附录 A · 外部意见的采纳（2026-11-25）

| 专家意见 | 处置 |
| --- | --- |
| 问题定性为 Audio Output Lifecycle，不是 mpv 参数 | **采纳**（与实测一致） |
| 选「seek 后重建 AO」，接受约 0.3 s 断口 | **采纳**，已做成实验开关 |
| 先改 seek 流程，不改播放器架构 | **采纳**：mpv 不动 |
| 不要把 80 ms 写死成架构常量 | **采纳**：90 ms 只是去抖值，契约是「等新位置落地后重建」 |
| 切歌与 seek 分开、不做 gapless 交接 | **采纳**，写进状态机文档 |
| `audio-out-params` 不能当 bit-perfect 证明 | **采纳**：三层验证（格式 / 软件处理 / 设备） |
| 44.1 的 145 ms 先不优化 | **采纳**（原因仍是推断） |
| DSD/DoP 单独验收，退共享前必须清 `audio-spdif` | **已实现**（`ae01ea807`） |
| 统一随机定位语义 | **采纳**，写进 `plans/hifi-seek-recovery.md` |
| `seekGeneration` 防旧覆盖新 | **部分采纳**：主进程已有代际，等待器与渲染层还差一层 |
| BASS 只作第二条路线 | **采纳**：M3-12 改「有条件开工」 |
| 正式验收矩阵 + 2 小时长播 | **采纳**，见 `plans/hifi-seek-recovery.md` §五 |
| 显式音频状态机 + `generationId` | **记账**，未开工 |
| 音频分析不进 React state | **采纳**（现有实现已是逐 rAF 画 canvas） |

---

## 附录 B · 实验与提交时间线

| 日期 | 内容 | 提交 |
| --- | --- | --- |
| 2026-11-19 | 定位 `re-arm` 是弄坏流的真凶；`ao-reload` 能重建干净流；改为「换歌/停止时回独占」 | `7c5194e67`、`a03aae27c` |
| 2026-11-19 | DoP 清理与照实回退（后续回滚丢失，见 2026-11-25 重做） | `1d1e8eb0a` 等 |
| 2026-11-25 | 定性质为 AO 生命周期；三件仪器落地 | `d3fe295ab`、`21bc96c0d` |
| 2026-11-25 | DoP 只在独占直通上存在；退共享事务化；删掉整套死掉的自动 re-arm 代码 | `ae01ea807` |
| 2026-11-25 | 实现「seek 后重建」并做成实验开关 | `826e33e1d`、`c912d417e`、`2c247386d` |
| 2026-11-25 | 100 轮矩阵（94/100、88/100） | `5a41bcc33` |
| 2026-11-25 | 仪器记录落点与重建次数；失败归因（重建被拒）；本报告合并完成 | `24089f71c`、`5c96155e4` |
