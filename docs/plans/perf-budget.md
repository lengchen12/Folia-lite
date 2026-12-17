# 性能预算：内存 / CPU / GPU / 磁盘

这份文档是性能的**唯一口径**：本应用在什么机器上要保证什么、哪些数已经写死在代码里、现在还测不到什么、以及每次改动怎么确认没有退化。

不覆盖：未来 K 歌/伴奏（M3-05）与逐字歌词生成（M3-04）的额外开销，等实现时在这里补一节。

## 一、测量口径（先说清楚量的是什么）

**机器档位**沿用 `dev/perf` 的三档配置（`dev/perf/profiles`）：`host`（开发机）、`laptop`（主流轻薄本）、`old`（老机器）。预算按 `laptop` 写，`host` 只作参考，`old` 只做退化对照。

**状态**：

| 状态 | 定义 | 测什么 |
|---|---|---|
| 空闲 | 应用启动完、停在主页、不播放 | 内存、启动后 CPU 归零时间 |
| 播放 | 1080p 窗口、一套前景 + 背景开着、播一首常见时长的歌 | 内存、主线程 CPU、帧时 p95、GPU |
| 换歌 / 换页 | 从点击到新内容第一帧 | 主线程阻塞、长任务 |
| 导入 | 一次导入 200 首新歌 | 写入字节、峰值内存、CPU 占用 |
| 分析 | beat_this 推理 / htdemucs 分离各跑一首 | 峰值内存、GPU、耗时 |

**指标定义**：

- 内存 = 整棵进程树的 RSS 之和（main + renderer + GPU + utility + 若干 worker），不是单进程；
- 帧时 = 相邻两帧间隔，取 p95（不是平均，也不是最差）；
- 冷启动 = 从进程创建到首屏可交互（`dev/perf/app` 的口径）；
- 磁盘写 = 一次会话内所有写盘字节之和，**含 Chromium 自己的 Cache 与 IndexedDB**（见第七节，这项还没有计量工具）。

## 二、成本从哪来（按维度列驱动）

**内存**

- 曲库整表在内存里：`src/services/appDatabase.ts:134` 的 Dexie 1.1 中，`local_music` 一行带 `localLyricsContent` / `embeddedLyricsContent` / 翻译歌词正文，`useLocalLibrary` 把整组放进 React state。这一项随曲目数线性涨，是内存的主要变量。
- 封面三级缩略图：`electron/localCoverAssets.cjs` 的 `THUMBNAIL_SIZES = {256, 512, 1024}`，落地时预热 256 与 512。
- 可视化场景缓存：多数模式缓存 ±1 个场景（Pixi / three / WebGL2 各自的纹理、几何、图集），换歌时新旧各留一份。
- 模型：`beat_this` 随包 41,102,271 B；`htdemucs` 由用户自备 91,838,176 B。加载后权重常驻（GPU 缓冲或内存）。
- 分离是流式的，不整首驻留：`src/services/analysis/htdemucsWgsl/runtime.ts:31` 的 `HTDEMUCS_SEGMENT = 172032`（44.1 kHz 下约 3.9 秒），单段 4 轨 × 2 声道浮点缓冲约 5.5 MB。

**CPU**

- 导入批处理最重：逐文件解析元数据（3 个 worker 线程）、SHA-256 内容寻址、抽封面 + JPEG 缩略图。
- 分析：`beat_this` 推理；`htdemucs` 分离（README 口径「比播放快约 15 倍」，有 WebGPU 时鼓点一首十几秒，无 WebGPU 直接不分离）。
- 稳态：每帧渲染 + 歌词逐字推进；逐帧值走 `src/stores/motionSignals.ts`，不进 React state。

**GPU**

- 24 套可视化：18 套前景 + 6 套背景，后端混用 WebGPU（推理）、WebGL2（Pixi 8、three、时计齿轮）、Canvas2D 兜底。
- 每帧成本可单独量化（`dev/perf` 的 `style-*` 场景）；画质三档只降辉光/粒子分辨率，字与全屏辉光保持满分辨率。
- 墙：128 格 / 8 缝，同时最多 400 个实例；卡片只能是格子的整数倍。

**磁盘**

- 导入写：封面原图 + 256/512 缩略图（内容寻址，天然去重）；`.fia` 侧车歌词。
- 索引与缓存：IndexedDB（`local_music`、四张 cache 表、`local_artifacts`）；Chromium `Cache`；音频缓存。
- 分析缓存：`beat_this_grid_*`、`drum_hits_v1_*`、`vocal_envelope_v1_*`，按首落盘。
- 日志：主进程文件日志。

## 三、已经写死的硬上限

| 项 | 上限 | 位置 |
|---|---|---|
| Chromium `Cache` | 512 MB，启动时整目录清 | `electron/cacheHousekeeping.cjs` |
| 音频缓存 | 5 GB（`DEFAULT_AUDIO_CACHE_LIMIT_BYTES`），超出按 LRU 逐出 | `electron/audioCachePrune.cjs` |
| 主进程日志 | 单文件 8 MB 轮转，旧文件保留不删 | `electron/logFile.cjs` |
| 封面缩略图 | 256 / 512 / 1024 三档，落地预热 256+512 | `electron/localCoverAssets.cjs` |
| 墙实例 | 同时最多 400 | `src/components/app/lattice/PosterWall.tsx` |
| 随包模型 | 只有 `beat_this` 41,102,271 B | `packaging/portable/electron-builder.json` |

参考实测（2026-11-14，1,573 首曲库）：`local-cover-assets` 240.2 MB（≈153 KB/首，775 张封面去重后）、IndexedDB 16.3 MB（≈10 KB/首）、Chromium `Cache` 358 MB。绿色版 zip 182.4 MiB、win-unpacked 386.0 MiB。

## 四、预算

按 `laptop` 档。这些是**验收目标**，第七节的基线跑完之后按实测回调一次。

| 维度 | 目标 | 判定 |
|---|---|---|
| 空闲内存 | ≤ 600 MB，且不自行增长 | 启动后停在主页 30 秒，进程树 RSS；再跑 20 轮换页回主页，total 与 GPU private 增量 ≤ 5%（约 ≤40 MB），且后续轮次不再抬升（2026-11-20 修订：400 MB 在单窗口 Chromium 下不现实） |
| 播放内存 | ≤ 800 MB | 1080p、一套前景 + 背景、播 3 分钟后 |
| 分离内存 | ≤ 1.2 GB | htdemucs 分离一首 4 分钟歌时峰值 |
| 主线程 CPU（播放） | ≤ 20% 单核 | 播放稳态 60 秒平均 |
| 分析 CPU | 可占满，但必须可中断、可退让 | 播放中启动分离，音频不 crackle、UI 不冻结 > 100 ms |
| 帧时 | 1080p p95 ≤ 20 ms | `dev/perf` 逐样式场景 + 实际播放 |
| 冷启动 | ≤ 2.5 s | `dev/perf/app` startup 区 |
| 换歌 | ≤ 150 ms | 同上 songs 区 |
| 换页 | ≤ 100 ms | 同上 pages 区 |
| 导入写入 | ≤ 曲库字节数的 8% | 200 首新歌导入前后目录增量 |
| 数据目录稳态 | ≤ 7 GB | 含 Cache 512 MB + 音频缓存 5 GB 上限 + 封面/索引 |

已有生产口径参考（`docs/plans/motion-baseline.md`）：进播放页 50/42 ms、ESC 5 ms、队列面板 17 ms、8 秒窗口最差 17 ms 且零长任务、约 230 fps。

## 五、怎么测

工装是现成的，**2026-11-27 第一次跑了整机基线**（结果见本节末尾的「第一次基线」）。

```
node dev/perf/app/run.mjs --plan                     # 这次会跑什么、要多久
node dev/perf/app/run.mjs --baseline                 # 整机：启动 / 换歌 / 换页 / 内存（约 117 分钟）
node dev/perf/run.mjs --baseline                     # 每个歌词样式与背景的每帧成本 + GPU 计数器（约 83 分钟）
node dev/perf/app/run.mjs --trial --label after-fix  # 机器在用时的临时对照，结果会标注干扰
node dev/perf/app/run.mjs --only startup,songs,pages,memory --profile laptop --label <名字>
```

纪律：

- 只在机器空闲时跑 `--baseline`（它会拒绝在有负载时开始）；跑前关掉测试会话、dev server、游戏；
- 基线结果按目录留档，任何性能相关改动都用 `--label` 跑一次对照，别用「感觉快了」结案；
- `dev/perf` 是 Windows 专用（`dev/perf/app` 也是）；macOS 只有测量 runner 能跑。

开工前先跑预检（只读，几秒；不进 `dev/perf`，在 `dev/perf/baseline/`）：

```
node dev/perf/baseline/preflight.mjs        # 机器指纹 + 现在能不能量；退出码 0 可量，2 先别量
node dev/perf/app/run.mjs --baseline --label app-baseline-2   # 第二份基线，别覆盖第一份
node dev/perf/baseline/compare.mjs dev/perf/results/data/app-baseline dev/perf/results/data/app-baseline-2
node dev/perf/baseline/budget.mjs dev/perf/results/data/app-baseline
```

预检报的是 CPU/内存/显卡/屏幕/刷新率/电源/仓库状态，以及别的程序占了多少处理器与显卡
（口径与 `dev/perf/scenarios.mjs` 的 `OUTSIDE_LOAD` 一致，但更严：处理器 20%、显卡 10% 就拦）。
`compare.mjs` 用「同一项差 <5%、且两个区间互盖的不算差别」判断机器是否干净；`budget.mjs` 对着
第四节逐行标注，只标注、不改预算。判读与坑写在 `dev/perf/baseline/SKILL.md`。

### 第一次基线（2026-11-27 凌晨）

机器是 Core Ultra 9 275HX / 31 GB / RTX 5080 Laptop（核显接 2560×1600 @240 Hz）、接电源、高性能，
提交 `7c83b7ef5`，壁纸引擎与其它占用都停了，跑前 `preflight.mjs` 退出码 0。结果在
`dev/perf/results/data/app-baseline/`，人看的表是 `dev/perf/results/应用底数.md`，报告是
`dev/perf/results/M1-11-报告.md`（`dev/perf/results/` 不进 git）。

laptop 档对着第四节：**4 项超预算**——空闲内存 844 MB（对 ≤600 MB，超 41%）、播放内存 1018 MB
（对 ≤800 MB，超 27%）、帧时 22.8 ms（对 p95 ≤20 ms，超 14%，这一格是换歌窗口的帧，不是逐样式场景）、
换歌 174 ms（对 ≤150 ms，超 16%）；**2 项在预算内**——冷启动 1414 ms（对 ≤2500 ms）、换页 9.4 ms
（对 ≤100 ms）；另 5 项这次量不到（分离内存、主线程 CPU、分析 CPU、导入写入、数据目录稳态）。
按纪律：这里只标注，不改第四节的目标值。

两份基线互比（同一台机器、隔 30 分钟以上、两次都是干净跑）：内存五点、启动（host/laptop）、
开设置与开搜索的第一帧和落定时间都在 5% 内；换歌首声（118～131 ms、首次播放 749～836 ms）与四个
「一帧内就完成」的墙面翻转（1～3 ms）来回差 5～15%，绝对值是 1～2 ms 或 10～40 ms——这几项要看
趋势与区间，别拿单次数字下结论。

**口径注意：这一份是在 `deviceScale = 1` 下量的。** 工装窗口固定 1920×1080 CSS 像素，但光栅面积
按设备像素比平方增长，所以 150% 缩放的机器上同一个构建要付得更多：同一台机器、同一份 `dist`，
空闲私有内存 844 MB（DPR 1）对 1210 MB（DPR 1.5），GPU 进程 623 MB 对 990 MB，合成面积 60.9 Mpx
对 120.9 Mpx。给 150% 用户的结论要按 1.5 报，1.0 的数与 1.5 的数不可比。工装现在有 `--dpr <n>`，
下一份基线应当按目标机器的实际倍率跑，并把倍率写进报告。

每轮换页**不再**留下 DOM 节点：11-27 的两次基线里 `growthPerPageRound.domNodes` 是 −0.13/轮，
`Nodes` 与 listener 数全程平。现在真正不退还的是首次导航后的 GPU 侧高水位（约 +450 MB），
见 `docs/plans/perf-fixes.md` 第八节。

### 第二次基线（2026-12-05 凌晨，DPR 1.5）

同一台机器、同一份构建（`0a44d54f9`，工作树干净），这次**按真机倍率跑**——`--dpr 1.5`，因为这台机器的
显示缩放就是 150%。两次干净跑（`app-baseline-3` / `app-baseline-4`，各约 90 分钟，中间隔 30 分钟，
`failed` / `partial` / `disturbed` 都为空），结果在 `dev/perf/results/data/app-baseline-3` 与
`app-baseline-4`，人看的表是 `dev/perf/results/应用底数.md`。

laptop 档对着第四节：**4 项超预算**——空闲内存 1165 MB（对 ≤600 MB，超 94%）、播放内存 2081 MB
（对 ≤800 MB，超 160%）、帧时 31.3 ms（对 p95 ≤20 ms，超 56%，同样只是换歌窗口的帧，不是逐样式场景）、
换歌 200 ms（对 ≤150 ms，超 34%）；**2 项在预算内**——冷启动 1669 ms（对 ≤2500 ms）、换页 13.4 ms
（对 ≤100 ms）；另 5 项这一版工装量不到。

与 11-27 那份（DPR 1）的差就是光栅倍率的差：空闲 844 → 1165 MB（+38%）、播放 1018 → 2081 MB
（+104%，其中视频内存从 462 MB 涨到 1128 MB）。**两份不可直接比大小**，只有同一倍率下的两份能互比。

两份基线互比（同倍率、同提交）：五个内存点位的两条曲线差均在 1～4% 内（空闲 1146/1184 对 1152/1163 MB、
播放 2086/2076 对 2085/2071 MB、20 轮换页 2880/2742 对 2774/2730 MB）；换歌首声中位 143.6 对 142.8 ms、
冷启动 1669 对 1429 ms（区间互盖：A 1428～2141、B 1314～1515）、换页 2.5 对 4.5 ms（绝对值 2 ms 级）。
唯一对不齐的是**冷启动后第一次播放期间的帧 p95**：31.3 / 57.8 ms，补跑第三次（`app-songs-check`）是
77.1 ms——同一提交三次差一倍以上，而 `frames.worstMs` 稳定在 185～190 ms、`idleFrameRate` 都是 243.9。
说明这一格在冷启音频管线预热期间不稳，**不能用它判回归**；帧时要看逐样式场景（`dev/perf/run.mjs`，
约 83 分钟），这次的基线里没有。

按纪律：这里只标注，不改第四节的目标值。内存超预算的那两格现在有明确的下一步（见
`docs/plans/perf-fixes.md` 第八节：首次导航后的 GPU 侧高水位），但改不改、动哪一档要人定。

### 第三次基线（2026-12-16 深夜，DPR 1.5）

同一台机器、同一份构建（`b86fac9c9`，dev 分支工作树干净），`--dpr 1.5`。两次干净跑
（`app-baseline-5` / `app-baseline-6`，各约 90 分钟，中间隔 30 分钟，`failed` / `partial` /
`disturbed` 都为空），跑前 `preflight.mjs` 退出码 0（停掉壁纸引擎、其余 DSH 窗口最小化）。
结果在 `dev/perf/results/data/app-baseline-5` 与 `app-baseline-6`，人看的表是
`dev/perf/results/应用底数.md`。

laptop 档用 `node dev/perf/app/run.mjs --check app-baseline-6` 对第四节：**2 项在预算内**——
冷启动 1548 ms（对 ≤2500 ms）、换页帧时 p95 12.6 ms（对 ≤20 ms，有换页没测到）；**6 项超预算**——
空闲内存 1097 MB（对 ≤600 MB）、播放内存 2005 MB（对 ≤800 MB）、20 轮换页后总内存增长 148.3%
（对 ≤5%，point4 相对 point1）、20 轮换页后 GPU 进程私有内存增长 193.1%（同样 point4 相对 point1，
这一格是首次导航后的 GPU 高水位，不是 DOM 节点——`growthPerPageRound.domNodes` 是 −0.13/轮）、
播放页换歌到第一声 156 ms（对 ≤150 ms）、换页首帧最差 225 ms（对 ≤100 ms，打开搜索；打开设置 109 ms）；
另 4 项这次量不到（分离内存、主线程与分隔 CPU、导入写盘、数据目录）。**口径注意**：此前两次报告里
「换页 9.4 / 13.4 ms」只取墙面/播放页切换，`--check` 取 8 种页面切换（含开设置、开搜索）里最差的那一个，
所以「换页」这一格在脚本里是 FAIL；两种口径的原始值都在 `应用底数.md` 第 3 节。

两份基线互比（`compare.mjs app-baseline-5 app-baseline-6`，共 1303 项）：1195 项在 5% 内，另有 773 项
中位数差超 5% 但区间互盖不算差别；88 项超出 5%，几乎都在小样本的逐帧/长任务计数（`longFrameScripts[i]`、
`overTwiceFrameTime`）与 old 档的零碎项里。关键点位两次差都在 1～4% 内：空闲 1089 / 1097 MB、播放
2001 / 2005 MB、20 次换歌 1965 / 1972 MB、20 轮换页 2750 / 2724 MB、回收回首页 2108 / 2060 MB、
冷启动 1524 / 1548 ms、换歌首声中位 146 / 156 ms（区间互盖）。唯一实质性的互差是 laptop 每轮换页的
私有内存增量（`growthPerPageRound.totalPrivate` 10.8 → 14.0 MB/轮，区间 9.08～12.46 对 12.96～15 不互盖；
late 段 7.62 → 11.35 MB/轮），两次都远高于预算要求，值得单独跟踪。

**量具 bug 与修正（在两次基线之后）**：`app-baseline-5` 的 host 档 `pages.json` 记下过
`gpuPercent = 1180423188131.32`（`ofEachLaunch` 里第一次 1.18e12、第二次 61.83；laptop/old 正常）。
根因是 Windows 的 `GPU Engine` 计数器偶发坏值，`dev/perf/win.ps1` 直接累加、`measure.mjs` 直接取均值。
已在 `win.ps1` 丢弃 0～100 之外的引擎读数、在 `dev/perf/rig.mjs` 加 `isSaneGpuPercent` / `gpuShareOf`
（过滤坏值并保留「全坏→null」，不编造 0），`measure.mjs` 的 `gpuPercent` 改用它，并有
`test/unit/perf/perfTools.test.ts` 覆盖。`app-baseline-6` 的 host GPU 读数是 63.2 / 63.7%，正常。
GPU 百分比不在第四节预算任何一行，只用于打扰判断（`outsideLoad`）。

## 六、还没测到的三件事

1. **SSD 写入量**：没有计量工具。需要主进程给 `writeFile`/`appendFile` 加累计，并按小时记 `Cache`、`local-cover-assets`、`artifacts` 的目录增量。
2. **整机 CPU 总量**：`dev/perf/app` 有帧与主线程，没有「这个应用占了多少 CPU 秒」。可在采样器里加一次 `Get-Counter '\Process(*)\% Processor Time'` 汇总。
3. **显存**：无特权的 Windows 进程读不到，`dev/perf` 的 README 明确写了这一项输出 `GPU n/a`。只能靠 GPU Engine 使用率与帧时间接判断。

另外：**长时间内存增长**（挂机 8 小时播放）没有自动化用例，泄漏只能靠人观察 `dev/perf/app` 的内存曲线。

## 七、落地

| 步骤 | 内容 | 估时 |
|---|---|---|
| 1 | 本文档（已有） | — |
| 2 | 跑一次 `node dev/perf/app/run.mjs --baseline`，把实测填进第四节 | 2 小时（独占机器） |
| 3 | 主进程加「会话写盘字节」统计并写进日志 | 0.5 天（代码，交程序员会话） |
| 4 | 把要守的 4 条写进每次发版前清单（启动、换歌、帧时、内存） | 0.5 小时 |

## 八、风险

- `dev/perf` 的绝对值绑机器：同一台机器前后对比有效，跨机器只比趋势。
- 帧时预算受显示器刷新率影响：144 Hz 屏上 20 ms 就算掉帧，60 Hz 屏上不算；报数时必须写刷新率与分辨率。
- 分离与分析的耗时强依赖是否有 WebGPU 与什么显卡；没有 WebGPU 时这些功能直接不跑，预算按「不跑」记。
- 曲库规模决定内存下限：5,000 首与 20,000 首是两个世界，第四节的内存预算按 5,000 首以内写。
