# 已完成的批次（历史）

> 2026-06 之前是上游 folia 的历史（未导入本仓）。这里只记本仓从 2026-11-11 fork 之后打完的仗。计划文件在完成时删掉，结论留在这里。

## 一、离线化（O1 → O2e）

| 批次 | 做了什么 | 结果 |
|---|---|---|
| O1a | 新建 `src/services/songFacts/`，把「歌叫什么、封面在哪、缓存键是什么」从在线层移出 | 162 → 114 个文件不再 import `onlineMusic` |
| O2a | 删掉 grid 与 tui 两套库界面，只留 bravais 卡片墙；suite 契约去掉 `account` surface | 153 文件 / −28,716 行 |
| O2a-2 | 首页收成「本地」一个页签，砍掉在线来源、特殊卡（私人 FM/每日推荐/电台/探索墙）、账号位 | 72 文件 / +349 −4,736 |
| O2b | 删 9 个平台服务、`omni`、主进程 9 个 provider、登录窗口与账号控制器 | −78,407 行；仓库一度不可编译（预期内） |
| O2b-2b | 删 Stage API 与两个旧播放控制器；单臂化 `PlaybackSourceRef = {kind:'local'}` | 见下一节 |
| O2c / S1–S6 | 新写 `src/player/` 本地单源播放核（`sequencing`/`useLocalAudio`/`useQueue`/`useSongLyrics`/`useLocalLibrary`/`usePlayerCore`），App 换核 | 9 文件 +36/−3,853（换核那一步）；`tsc` 从 402 → 0 |
| O2e | 删 AMLL 歌词代理、后端生命周期工具；`check-offline` 升级为「白名单 + 每处理由 + 允许条数」 | 出网 **0 处**；26 处本机能力已声明 |

**离线化留下的三条规则**（后来一直靠它们判断）：

1. 「删消费者，不许造假实现」——宁可从界面删掉入口，也不留返回空数组的假 provider。
2. 需要「本机之外」的能力（AI）保留，但要登记；判据只有一句：**会不会把包发到本机之外**。
3. 计划里的数字是门：每一批都要过 `tsc` + `dedicatus` + 开窗，红了就停。

## 二、S5 换核（旧控制器 → `src/player/`）

旧的两个控制器合计 3,461 行，复杂度九成来自「在线 / 本地 / Navidrome / Stage 四路路由 + 失败重试 + 降级」。这四路在 O2b 之后只剩一条，所以选择**新写**而不是继续做减法。

| 步 | 产出 |
|---|---|
| S1 | `sequencing.ts`：顺序 / 单曲 / 列表 / 随机；随机用预生成顺序 + 游标（答得出「上一首」） |
| S2 | `useLocalAudio.ts`：磁盘 → blob URL → `<audio>`；进度只写 `motionSignals.currentTime` |
| S3 | `useQueue.ts`：不另存队列，直接读写 `usePlaybackStore`，key = `local:<songId>` |
| S4 | `useSongLyrics.ts`：本地解析；`LocalLyricsPriority` 恒 `'local'` |
| S5 | App 换核，删两个旧控制器与 100 余处悬空引用 |
| S6 | `tsc` 归零 → 开窗 → 全量单测 → 合并 `main` |

**代价与收获**：一次性删掉 208 个文件的改动（`c420db33`），换来播放链只剩一条路径；代价是那两天里仓库一直编译不过，中途不能发布。

## 三、合并后修的三件事

| 症状 | 根因 | 修法 |
|---|---|---|
| 启动崩溃 | `main.cjs:5823` 的 `modSystem?.x`——`?.` 对**未声明**标识符同样抛错，拆模组时漏了 `did-fail-load` 路径 7 处调用 | 清掉全部引用，`a1624d49` |
| 卡片墙卡顿（98.9 fps / p99 79 ms） | 双显卡机器上 Electron 默认取 DXGI 第一块适配器 = 核显；`glRenderer` 是 `ANGLE (Intel…)` | `gpuPreference.cjs` 默认 `high-performance`；改后 p99 4.3 ms / 240 fps，CPU 96% idle |
| 缝里搜索回车没反应 | 提交搜索在跑，但渲染结果的 `src/components/app/search/` 整套在 O2b 被删 | 从 `1c16a3f0^` 取回并本地化（单源），删来源页签 |

## 四、打包与瘦身

| 动作 | 体积 |
|---|---|
| 首次 `electron-builder`（`win.target: dir`） | unpacked 528.2 MB / zip 203.6 MB |
| 删 13 个在线依赖（`dependencies` 18 → 5） | asar 103.2 → 30.8 MB；zip 178.8 MB |
| 删 `@lox-audioserver/node-librespot`（56.68 MB） | zip 157.4 MB |
| `electronLanguages` 只留 `en-US/zh-CN/vi/id` | locales 46.6 → 2.43 MB；zip 146.2 MB |
| 便携模式默认化（打包版写在 exe 旁 `data/`） | 无需 flag，`%APPDATA%` 不再被写 |

**打包坑（每次都会踩）**：`vite build` 必须 `ELECTRON=true`（否则 `base` 是 `/`）；打包会清空 `release/win-unpacked`，flag 与 README 要重放；启动前清 `ELECTRON_RUN_AS_NODE`；electron-builder 要 npm 在 PATH；配置里不能写 `"//"` 注释键。

## 五、封面资产

| 步 | 内容 |
|---|---|
| 删 Web/OPFS 后端 | 只走 `window.electron.*`；删 `/__folia_cover/` 与 Service Worker（`0045917b`） |
| 删伴生 json | 读时「文件名→id、`stat`→size、16 字节魔数→MIME」；启动清 `.json`；目录 1,991 → 1,256 文件 |
| schema 1.0 | `local_cover_assets` 泛化成 `local_artifacts`（多 `kind`），`local_music` 加歌词/伴奏两个引用列；`artifactRepository` 提供 `put/get/list/forget/findOrphans/forgetOrphans`（`b87a5c0d`） |
| 浏览器缓存清理 | 设置 → 存储与备份 一键清 Cache / Code Cache / Service Worker 等派生数据（不碰 IndexedDB） |

## 六、留给未来的教训

1. **不要给子代理「验收不过就 `git checkout` 恢复」的授权**——它两次回退了未提交的改动。
2. **`?.` 不是安全网**：对未声明的标识符，可选链同样抛 `ReferenceError`。
3. **删除类改动也要开窗**：`vite` 能在 `tsc` 全绿时因为少一个页面入口而白屏。
4. **`git archive` 导入上游会丢 `.gitattributes` 的效果**：中文文件名在 Windows 上会被解成乱码（`.github/ISSUE_TEMPLATE` 两个文件）。
5. **批量改源码只能用脚本 + fs**：PowerShell 的 `Get-Content/Set-Content` 会按 GBK 读坏中文注释。

## 七、2026-11-15 收口

| 批次 | 做了什么 | 结果 |
|---|---|---|
| M2-08 搜索 | 五字段（歌名 / 文件名 / 文件夹 / 艺术家 / 专辑）、四模式、排序、结果始终进 Bravais 有限墙，缝里可切侧栏列表；根状态与地址、分层 ESC、删旧 `SearchWorkspace` | `85dc8706` → `d3e09b003`；旧页与 `useSearchNavigationStore` 下线；`test/ui` 搜索断言待补 |
| M2-11 移除速记 | 左缘把手、三页抽屉、设置、外观码 `sphs`、命令、Ponder、Bravais/Lattice collect 全部删除；保留 `recentPlays` 与「打乱队列」 | 合并 `c36f9d3b1`；104 文件 / −10,868 行；tsc 0、单测 9,242、dedicatus 0/43 |
| M1-02 打包 | `beat_this` 随包；`htdemucs` 只留入口；Windows helper 保留；Linux `windowtolayer` 与 Linux 壁纸移除 | `e48423b4`、`c79e8c1a`；模型 41 MB 进包，壁纸开关首次真正可用 |
| 上游第一批 | 导入归属索引预取、GPU 分析切片、Sonnet 滤镜分辨率/抗锯齿、莫奈首曲 | `88a09755`/`f68eb5ab`、`7a0c49ee`/`37c9138a`/`e7cf926c`、`3af80c1c`/`5e019603`、`ca405b25` |
| M1-01 组件测试 | 组件套件重建为 23 spec / 218 用例，删 10 个测已删功能的文件 | 218/218（5.7m）；`test/ui` 29 spec / 98 条，93 过 / 5 隔离 / 0 失败（3 worker 6.0m） |
| 导入二次选目录 | 删掉导入后追加的 `pickMusicFolder` 询问，只保留设置页「指定磁盘位置」 | `7476a69b4`；重扫 / 清忽略也不再弹 |

**同日删掉的过期计划**：`plans/scratchpad-removal.md`（已合并）、`plans/dead-code.md`（2026-11-14 复扫完成，结论在 git 与本节）、`plans/perf-plan.md`（旧口径引用已删的 grid 测试与不存在的 `docs/baseline.md`；性能基线改看 `plans/motion-baseline.md` 与 `dev/perf/README.md`）。

## 八、2026-11-16 死代码与文档退役（M1-08）

| 刀 | 做了什么 | 结果 |
|---|---|---|
| 第一刀 | 42 个跟踪文件 + 4 个依赖：`build/beforePack.cjs`、`electron/stageLyricsInput.cjs`、`electron/osEncryption.cjs`、`shared/themeSanitizer.mjs`、`dev/coven/`、`skills/coven-supervisor/`、两个 folium fixture 目录、`src/player/useShufflePlay.ts`、`src/types/playerCap.ts` 等 | `a943c9dfe`；55 文件 +5/−3,130；asar 里 `blueimp-md5`/`postprocessing`/`baseline-browser-mapping` 命中 0 |
| 第二刀 | 死导出按主题七批：Stage 类型 14+7、在线歌词与元数据 12 个函数、`onlineMusic.ts` 84 个类型、`navidrome.ts` 30 个声明、40 个存储键常量去 `export`、7 个被取代入口、10 个可视化碎屑 | `50282c899`…`5f966407f`；合计 −1,865 行 |
| 第三刀 | `.github/` 47 个上游 CI/triage 文件、`design/` 截图 71 张 53.6 MB、`release/`+`dist/`+`dev-dist/`+`test-results/` 旧产物、6 篇过期文档 | 见下 |

### 退役的 6 篇文档（结论留在这里）

**`analysis-service-plan.md`（2026-10-17）** 方向是「功能只提交任务，调度层决定一切」：按预计完成时间挑下一块、按任务选执行器和 CPU 线程数、画面掉帧时推理让路、断点只留结果；两模型随包（`beat_this-wgsl.bin` final0、`htdemucs-wgsl.bin`），拍点统一 final0 由智能动感与 automix 共用。阶段 1–4 都落了地，代码在 `src/services/analysis/{scheduler,trackBytes}.ts`、`htdemucsWgsl/runtime.ts`、`native/folia-mnn/folia_htdemucs.cpp`。退役理由是计划动词已全部完成，读者的问题由代码与 `technical.md` 回答。

**`automix-memory-optimization.md`（2026-08-23）** 诊断出峰值内存来自 onnxruntime 的内存复用，定下的方案是 `enable_mem_reuse=0` 加把 htdemucs 搬到 Python sidecar，Phase 0 与 1①③④ 做完、1②（运行时按需下载）与 2（实测 <1GB）挂着。**这不是完成而是被取代**：htdemucs 现在走 MNN 原生推理（`electron/analysis/htdemucs.cjs`），sidecar 与「运行时下载」都不在仓库里，M1-02 又反过来定死「beat_this 随包、htdemucs 用户自备」。

**`linux-glyph-cache-fd-leak.md`（2026-09-26）** Linux 连续播放 30–40 分钟后字形动画定格：renderer 与 GPU 进程的 fd 以 0.4–0.9 /s 线性增长，增量全是 `/dev/shm/.org.chromium.Chromium.*`，1024 软上限耗尽后合成器停止出帧。修法留在 `src/utils/glowBlurQuantize.ts`（实验开关 `visualizer_glow_blur_quantize`，Linux 默认开），代码注释里的原路径已改指本节。

**`plans/player-core.md`（2026-11-12）** 播放核重建的乙方案：不复用四路来源的旧控制器（3,461 行里七成复杂度来自在线/Navidrome/Stage 路由），另写只服务本地队列的核，四条不变式是「只剩本地源、音频单来源 blob、每帧值只走 `motionSignals`、换核期间旧核可用」。S1–S6 已全部落地，过程见本文件第二节。

**`plans/queue-motion-handoff.md`（2026-11-14）** 随机队列 → 播放页动画交接的掉帧调查：三处叠加（每次点击把 1573 首全库重映射、播放页 React 挂载与封面重栅、nebbia 字形采样 `getPointAtLength`），可视化延迟门 320 ms。第一处已在 `4a178c84` 修掉（先对 `LocalSong` 抽取、只转换抽中的 ≤40 首，并先让两帧 rAF 把按下反馈画出来）；另两处归播放页与可视化本身，本计划没有解决。

**`local-library-management.md`** 本地曲库的用户向说明：支持格式、侧车歌词与文件夹封面的优先级、`.foliaignore` 语法、增量重扫、艺术家/专辑实体的合并与拆分、M3U 导入导出、纯音乐标记、封面资产去重。正文事实目前仍然成立，但主语是已删除的 Grid3D / 列表页，FAQ 里还留着「切换在线来源」这种不存在的操作；整篇退役，将来给用户写指南另起新文（`docs/help/` 是应用内教程的正文来源）。

### 这一刀的教训

1. **`eslint --fix` 会顺手改写整文件的缩进**：`localSongRepository.ts` 原本 2 空格，被统一成 4 空格。接受它（house style），但要知道它会让 diff 变大。
2. **`eslint/prune.mjs --base <ref>` 不能在有多人在途改动的工作树里跑**：它只对本轮改动的文件重算实际违规，其余文件「实际 0」会被当成过期条目删掉，一次就删了 43 个文件的抑制、告警从 604 涨到 7,537。恢复靠 `git show HEAD:eslint-suppressions.json` 原样写回。
3. **死导出扫描要跳过注释行**：判断 union 类型是否结束时，下一行若是注释就继续往下看，否则会把 `| {...}` 留在文件里（`StagePlayerQueueDiffOp`、`LoginState` 各踩一次）。

---

## 九、2026-11-18 事故：窄信息条底部渐变（书脊）

这不是一个计划，是一次事故的完整记录——因为它在三天里被「修」了两次，第二次让第一次的修复彻底失效。教训已经写进 `AGENTS.md` 的「禁改区」与 `AI-CODE-CONTRACT.md` 的 C-13。

**症状**：中间控制栏收到「书脊」形态（宽度 64px 一列）时，内容底边与窗口底之间出现一条横向硬边——上面是玻璃质感，下面是一块平色灰板，中间的渐隐没有了。

**两次改动**：

1. `34e1053d8`（2026-11-15）为书脊加底部渐隐：`mask-image: linear-gradient(180deg, #000 0 calc(100% - 96px), transparent 100%)` 挂在 `.mb-root.mb-spine` 上；同一次提交还给 `.bravais-seam:has(.mb-spine)` 加透明底、给 `.bravais-seam-home-nav:has(.mb-spine)` 放开纵向裁切、把 `.mb-root.mb-spine` 加高 120px、封面多铺 140px。
2. `69ee9d3cf`（2026-11-17）把同一个 mask 从 `.mb-root.mb-spine` 搬到 `.mb-spine__cover` / `.mb-spine__scrim` 上，并把 96px 改成 140px。起因是一个真 bug：等高 mask 会把竖排最后的「展开」按钮一起淡掉。

**真实机制**：`.mb-root` 自带 82% 底色，且 `overflow: hidden`。第二次改动把渐变画在 `cover` 上，而 `cover` 的 140px apron 与它自己的淡出区间都落在 `.mb-root` 的盒子底部之下（实测 640×1000 视口下 y≈880），被 `overflow: hidden` 直接裁掉——渐变等于没写。于是 880 以下只剩缝本身 50% 的底，与上面的玻璃形成硬边。

**正确改法**：mask 搬回 `.mb-root.mb-spine`，起淡点对齐它 `padding-bottom` 的 120px（这样「展开」按钮不会被吃掉）。

**验收三条**：量 `.mb-root` 与 `.mb-spine__cover` 的 `getBoundingClientRect()` 与 `overflow`；在内容底边下方 1px 用 `elementFromPoint` 应命中墙的封面而不是一条平色；目视连续渐隐且「展开」可点。

**完整记录**（症状、两次提交的原样 CSS、实测 rect、六条禁改清单、正确改法与验收）在 [`docs/seam-narrow-bar.md`](../seam-narrow-bar.md)。

**这一刀的教训**：

1. **症状相同不等于原因相同**：第一次是「没写」，第二次是「写在了会被裁掉的盒子里」。看到同样的现象，先怀疑自己量错了地方。
2. **判断顺序要固定**：先量 rect 与 overflow，再用 `elementFromPoint` 确认命中层，最后才动 CSS。跳过前两步的「修」有很高概率只是把故障挪了个位置。
3. **修掉一个真 bug 时，要检查自己的修法是否落到同一个可见区域**：这次就是「为了不淡掉按钮，把 mask 挪到更小的盒子上」，结果整个渐变都没了。
4. **同一处症状第三次出现时停手写文档**，再改。文档比记性便宜。

## 文档清理（2026-12-04）

按本文件开头的规矩（计划做完就删，结论留在这里），一次删掉 19 篇已完成或已被取代的计划；`docs/README.md` 的索引同步删除对应行，指向它们的链接就地降级成纯文字。

| 组 | 删掉的文件 | 为什么 |
|---|---|---|
| HiFi 实验报告（6） | `hifi-ao-round2-report`、`hifi-ao-round3-report`、`hifi-seek-pause-report`、`hifi-spectrum`、`hifi-seek-recovery`、`hifi-transport` | 结论已被 `hifi-ao-lifecycle-report`（合并版）、`hifi-stream-silence-report`、`hifi-output-regression`、`hifi-baseline` 收走；其中 `hifi-spectrum` 被 `shadow-spectrum-brief` 取代，`hifi-seek-recovery` 的 SeekController 路线被 stream silence 取代，`hifi-transport`（Rust sidecar）经外部评审后不启动。**通宵验证报告 `hifi-night-verify-report` 保留**（它是 M3-15–21 关闭的数据证据，ROADMAP 三处引用） |
| 命令面板 / 设置 / 玻璃（4） | `palette-tiles`、`palette-audit`、`command-palette-c-designer`、`glass-rectification` | 都已经落地：磁贴方案与逐条整改进了 `command-palette` 与代码，C 档视觉稿合入 `7c9faa791`，玻璃整顿完成（现行件见 `glass-surface`） |
| 里程碑任务书（5） | `d6-lyrics-pipeline-tasks`、`m3-09-taskbook`、`m2-34-35-taskbook`、`m3-06a`、`m3-06b` | 这些批次都已打完（M3-09 四刀、M2-34/35、M3-06a/b），结果在 ROADMAP 与 `playlists`、`local-discover`、`taste-affinity` 里 |
| 旧设计稿（4） | `settings-consolidation`、`history-dashboard`、`stem-mixer-panel`、`system-integration` | 已被实际实现取代：设置页重排成四组（M2-31 系列）、历史数据层以 `play-history` + `history-board` 为现行、分轨调音台现在长在 `audio-workspace` 的 Remix 区、媒体键与影子频谱并入 `hifi-*` 与 `capsule-states` |

同一轮还顺手修了两条早就断掉的链接（`player-capsule-gui`、`upstream-sync` 都已在更早的清理里删掉），以及一处 GBK 乱码的索引行。

## 文档清理（2026-12-12）

按本文件开头的规矩（计划做完就删，结论留在这里），一次删掉 7 篇已完成的计划；`docs/README.md` 的索引同步删除，指回它们的链接降级为纯路径。这次只删「临时任务书与设计稿」，**契约/基线/审计/发布说明一律保留**。

| 文件 | 为什么删 |
|---|---|
| `plans/lyrics-rebuild.md` | 已实现并按评审修订（§13），结果在 ROADMAP 2026-12-08 与 `lyricsRebuild.ts` |
| `plans/lyrics-workspace-split.md` | P0–P4 已落地（ROADMAP 第一百零九次），偏差记在 ROADMAP 与代码 |
| `plans/song-dockets.md` | 执行任务书已全部实现（档案、匹配面板），见 ROADMAP 2026-12-09 |
| `plans/library-row-identity.md` | 根因与修复已落地（墓碑携带 addedAt、认领三级），见 ROADMAP 2026-12-09 |
| `plans/library-song-removal.md` | 已按 §3 实现两层移除，见 `song-removal` 与 ROADMAP |
| `plans/song-removal.md` | 两层移除已落地（扫描标 missing、移除才真删、不动磁盘），见 ROADMAP 2026-12-10 |
| `plans/subtitle-spectrum.md` | 已实现（§1–§8 都在代码里），见 ROADMAP 2026-12-11 |
