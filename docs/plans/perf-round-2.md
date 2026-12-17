# 性能二轮：四个方向的定向优化方案（2026-12-17）

> 输入：`app-baseline-6` 实测（`应用底数.md`）+ 上一轮已确认的结论。
> 状态：**计划**（未开工）。每一项独立成主题、独立可验收、独立可回退。
> 规则：每项落地只跑 `typecheck` + 相关测试 + `dedicatus`；性能读数一律新建结果目录，不改写旧 series。

## 0. 起点与目标

| 指标 | baseline-6（laptop） | 预算（perf-budget.md） | 结论 |
|---|---|---|---|
| 静息总内存 | 1097 MB（GPU 661 / 渲染 240 / 浏览器 91） | ≤ 600 且自增长 ≤ 5% | FAIL |
| 播放中总内存 | 2005 MB | ≤ 800 | FAIL |
| 换页 20 轮增长（总 private） | +148.3%（1097 → 2724 MB，≈ 14 MB/轮） | ≤ 5% | FAIL |
| 换歌到首声 | 156 ms（最坏 241） | ≤ 150 | FAIL |
| 换页首帧最坏（开搜索） | 225 ms（开设置 109） | ≤ 100 | FAIL |
| 冷启动到首页可用 | 1548 ms | ≤ 2500 | PASS |
| 换页帧 p95 | 12.6 ms | ≤ 20 | PASS |
| 空闲帧率 | 244 帧/秒 | — | 是显存占用的直接来源 |

**不做**：换 Electron 内核（WebView2/WRY 同是 Chromium，不解决这里的任何一项，写出体量远超收益）；不引新依赖；
不碰 `electron/hifi/**` 与已冻结的音质链路；不改预算口径本身。

---

## W1 画布像素上限：分段 auto + 补漏（最小改动清单）

**目标**：把可视化画布的像素面积降下来。DPR 1.5 → 1.25 时像素面积 −31%，估算 idle GPU 661 → 约 460–520 MB，
总 idle 约 −150~200 MB；换页增长斜率按面积同比例下降。

### 现状缺陷（三个）

1. **`scale <= 1` 早退，cap 在默认档根本不生效**：`src/utils/lyricRenderQuality.ts:57`
   `if (scale <= 1) return safeBase * scale;`。默认分辨率倍数就是 `1`（`DEFAULT_LYRIC_RENDER_QUALITY.scale`，:16），
   所以「像素密度上限」在默认设置下对任何样式都不起作用——也与设置页说明「选具体倍数则一律照此封顶」（zh-CN.ts:3742）矛盾。
2. **auto 只有一档**：`resolveCanvasPixelCap`（:89-95）只有 `dpr > 1.5 → 1.5`，常见的 150% 屏（dpr=1.5）不封顶。
3. **两个样式绕过 cap**：
   - `src/components/visualizer/bit/createBitRuntime.ts:170`：`resolveLyricPixelRatio(Math.min(dpr, 1.5), props.renderScale)` 没传第三个参数；
   - `src/components/visualizer/diorama/VisualizerDiorama.tsx:187-189`：`renderScale === 1` 直接给 `DIORAMA_DPR_RANGE`（`[1, 2]`），不经 `resolveLyricPixelRatio`，200% 屏就是 2.0。
     注意 `[1, 2]` 是上游原始 `dpr={[1, 2]}` 的语义（base 夹在 1..2，`DIORAMA_DPR_RANGE` 的注释 :155 写着），
     而加像素上限的提交 `695f84ee2` 只把 cap 接进了 `renderScale !== 1` 的分支、把 1× 分支漏了——不是上游刻意留的逃逸口。
     修法必须**保留 base 的 1..2 夹取**：统一成
     `resolveLyricPixelRatio(clamp(dpr, 1, 2), renderScale, canvasPixelCap)`，`scale = 1` 时得到 `min(clamp(dpr, 1, 2), cap)`，
     cap 为不封顶（显式选 2 / dpr ≤ 1.25 的 auto）时与旧行为完全一致。

### 改动清单（按文件，最小集）

1. `src/utils/lyricRenderQuality.ts`
   - `:57`：`if (scale <= 1)` → `if (scale < 1)`。**只**躲开「缩小」这一种：倍率 ≥ 1 一律封顶。
     后果：`scale = 1` 时 `min(base, cap)`；`scale > 1` 时按封顶后的密度再超采样，最多 `MAX_LYRIC_PIXEL_RATIO`（3）。
   - `:89-95`：auto 分段：
     ```ts
     // > 150% → 1.5；> 125%（含 150%）→ 1.25；≤ 125% 不封顶
     if (dpr > AUTO_CANVAS_DPR_CAP) return AUTO_CANVAS_DPR_CAP;          // 1.5
     if (dpr > AUTO_CANVAS_DPR_MID_CAP) return AUTO_CANVAS_DPR_MID_CAP;  // 新增常量 1.25
     return Number.POSITIVE_INFINITY;
     ```
     常量建议：保留 `AUTO_CANVAS_DPR_CAP = 1.5`，新增 `AUTO_CANVAS_DPR_MID_CAP = 1.25`（或一个有序表）。
   - 注释 `:50-52`、`:67-71`、`:85-88` 同步改：封顶语义 = 每 CSS 像素最多投几个设备像素；缩小（<1×）不封。
2. `src/components/visualizer/bit/createBitRuntime.ts:170`：第三参数补 `readCanvasPixelCap()`（从 `../renderQuality/useCanvasPixelCap` 引入）。
3. `src/components/visualizer/diorama/VisualizerDiorama.tsx:188-189`：两个分支合成一条
   `resolveLyricPixelRatio(clamp(dpr, DIORAMA_DPR_RANGE[0], DIORAMA_DPR_RANGE[1]), renderScale, canvasPixelCap)`；
   需确认 r3f `Canvas` 的 `dpr` 传数字时不再二次乘 `devicePixelRatio`（传数字是被直接使用的，但也请开窗核对一次尺寸）。
4. 文案（3 个 locale 同位置 `:3742`）：`src/i18n/locales/zh-CN.ts`、`en.ts`、`in.ts` 的 `canvasDprCapDesc`：
   分段说明 + 「150% 及以上封到 1.25–1.5」+「分辨率倍数 ≥ 1 时与上限相乘，< 1 不封顶」。
5. 测试：
   - `test/unit/visualizer/lyricRenderQuality.test.ts`：`scale=1` 时 cap 生效（1.5 / 1.25 / 显式档）；`scale=0.5` 不封；
     auto 分段（dpr 1.0 / 1.25 / 1.5 / 1.75 / 2.0）；`scale>1` 与 cap 的乘积和 `MAX_LYRIC_PIXEL_RATIO` 截断。
   - `test/unit/visualizer/canvasPixelCap.test.tsx`：组件侧读到的分段值。
   - 改前 grep `AUTO_CANVAS_DPR_CAP` / `resolveCanvasPixelCap` / `canvasDprCapDesc` 确认有无快照或契约测试钉死。
6. 验收：
   - `typecheck` + 上述单测 + `dedicatus`。
   - 开窗目视走 cap 的样式（nebbia / monet / cadenza / fume / hanabi / lumiere / metaphor / pendolo / sonnet / bit / diorama）
     在 150% 与 200% 下对比旧 auto 的清晰度（canvas 类 + WebGL 类各挑一个）。
   - 现有用例会翻转的断言（改代码时同步改）：`lyricRenderQuality.test.ts` 的
     `resolveCanvasPixelCap('auto', 1.5)` 期望 Infinity → 改为 1.25；`canvasPixelCap.test.tsx` 的
     `auto only above 1.5` 分组中 dpr 1.5 的用例同上。dpr 2 → 1.5、显式档、`scale=0.5` 不封 的断言保持。
   - 数字：`dev/perf/app/run.mjs --trial --only memory`（新 label）预期 idle GPU 661 → ~460–520、总 idle → ~850–950；以实测为准。
   - 回退：用户把「像素密度上限」设成 2（在 150% 屏等价于不封顶）；代码回退只动 3 个常量/一行条件。

**风险**：低。变化只在 canvas 分辨率（无布局变化）；≤125% 屏完全不变；显式选 `2` 的用户不受影响。
**不做**：不改逐帧逻辑；不新增「不封顶」选项（显式 2 在 ≤200% 屏已等价）；不动 `MAX_LYRIC_PIXEL_RATIO`。

---

## W2 内存归因：先量再修

**目标**：回答「换页 20 轮 +148.3%（1097 → 2724 MB）与 GPU +193%」到底来自页面进出、还是轮里的换歌与测量夹具。

### 已知线索

- `measure.mjs` 的 `pageRound`（:991-1015）里包含 `openAlbumPage` + 点 `seamPlay` + 返回 home，**音乐全程在播**：
  每轮「换页」实际混入了一次开专辑页 + 一次换歌。而单独测的「换歌 20 轮」只 +4.65 MB/轮，解释不了 ≈ 14 MB/轮。
- `dev/perf/app/probe-memory-attribution.mjs` 已经存在（README:520；选项 `--profile --dpr --rounds --idle --settle --label --out --no-build`，
  逐个开关做 before/after：进程 private + video memory + page heap/DOM/listeners + CDP LayerTree），**但仓库里没有它的结果** → 还没跑过。
- profile 模板已就绪：`dev/perf/.build/app/profiles/template-large/template.json` 存在（2026-12-16T15:54Z 生成，
  `{ tracks: 324, cards: 28, seconds: 33 }`），可直接开跑；若之后夹具变了，按 probe 的报错提示
  `node dev/perf/app/run.mjs --trial --only memory --memory-series 1 --memory-rounds 1` 重新生成。

### 工作项

1. **跑 probe**：`node dev/perf/app/probe-memory-attribution.mjs --label mem-attr --rounds 2`
   （`--profile` 默认 laptop，可选 host / old；`--out` 默认 `dev/perf/results/data/<label>/`）。产出每个 switch 的增量表
   （至少 laptop；host 可选）。看哪几个 switch 贡献了绝大多数增量（重点：`openSettings`、`openSearch`、`openAlbumPage`/`seamPlay`）。
2. **加「无 seamPlay」的 pageRound 对照**：在 `measure.mjs` 的 `measureMemory` 加一个选项（如 `--page-round-mode=no-seamplay`，
   默认走原逻辑不变），SWITCHES 去掉 `openAlbumPage` + `seamPlay`（只留 集合进/出、开/关设置、开/关搜索），照跑 20 轮；
   另加一组「在 home 静止、只换歌 20 首」的对照（`measureSongs` 已有，只是放在同一序列里比对）。
   - 结果写新的 label 目录，**不动** `app-baseline-6`。
   - 得数：每轮 ≈14 MB 里，「页面进出」「换歌」「设置/搜索」各占多少。
3. **按结论分流**（本项只出结论与测量补丁，修法另开）：
   - 增量集中在专辑页/播放页/视觉（GPU/video memory）→ 交 W3/W2b：播放页组件的 GPU 缓存与视频缓冲。
   - 增量集中在设置/搜索（DOM、listeners、heap）→ 对应 W4（搜索缝、设置面板）。
   - 增量集中在 `attach/rtc` 或 Playwright 夹具自身 → 先修测量夹具，再重评预算。
   - 若所有开关都在噪声内（<5 MB/轮）→ 结论是「GPU allocator 高水位而非泄漏」，记进 `perf-fixes.md` 并在后文解释，不修代码。

**验收**：结论写进 `docs/plans/perf-fixes.md` 后续小节或本文件附录；probe 报告落盘 `dev/perf/results/data/<label>/`。
**风险**：无产品改动；probe 一次启动、加 guard，失败码 0/1/2/130 按 README 处理。

---

## W3 换歌 156 ms：先打点，再预取 / 去轮询 / 合并读

**目标**：首声 ≤ 150 ms（目标 ~100 ms），最坏 241 ms 收窄。

### 现状链路（`src/player/useLocalAudio.ts:110-179`）

1. `getLocalSong(songId)`（IDB 读一条，:121）
2. `loadLocalSongAudio(localSong)`（`songAudioSource.ts:21-36`）：
   - `getAudioFromLocalSong`（`localMusicService.ts:2079-2107`）→ `getAccessibleFileHandle`（`fileHandleMap` 命中则免 IO；
     否则从目录句柄恢复 + `saveLocalSong` 回写，:2011-2045）→ `fileHandle.getFile()` → `getAudioFromFile(file)`
     （FLAC 只读 10 字节 preamble + 元数据块；其他格式直接返回原 file）→ `createSafeObjectUrl`（blob: URL；File/Blob 切片懒读，不占 JS 堆）
   - `ensureLocalSongCoverAsset`（:2262-2263）：封面已缓存时就是一次 `hasLocalCoverBinary` IDB get
3. `setAudioSrc` → React 提交 → `whenDeckCarriesSource` **16 ms 轮询**等 `src` 属性落地（:49-60）
4. 写 `currentTime` → `playDeckUntilRunning` **16 ms × 3 轮询**盯 `paused`（:69-91）→ `setPlayerState(PLAYING)`

实测（laptop）：源交给元素 120 ms、`play()` 124 ms、canplay 149 ms、首声 156 ms；期间 0 长任务 → 时间花在串行小异步上。
`measureSongs`（`measure.mjs:593-653`）共 26 次换歌全走这条链路。

### 工作项（按序，各自可单独提交）

1. **打点（不改行为）**：`playSong` 里加 `performance.mark`（start / idb-done / audio-url / cover-done / src-committed /
   play-resolved / running），开关走现有 perf 开关（`__FOLIA_PERF__` 或 dev 判定，不写普通日志）；
   `measureSongChange` 顺带读这些 mark 输出分段表。先拿到 120 ms 的 IDB / 句柄 / File+blob / 封面 / React 提交 五段占比。
2. **预取下一首（收益最大）**：新增 `src/player/songSourcePrefetch.ts`，容量 1（可扩 prev），存
   `{ songId, promise, blobUrl, localSong }`。
   - 触发：`usePlayerCore` / `useQueue` 在当前歌 `PLAYING` 或队列变化后，`requestIdleCallback`（timeout ~800 ms）
     预取 `peekNext()`：`getLocalSong` + `getAudioFromLocalSong` + `ensureLocalSongCoverAsset`；
     `classifyAudioFile === 'hifi-only'` 或当前是 hifi 路由时跳过（hifi 排队走 main 侧 `loadQueuedSongHifiSource`，不碰 `electron/hifi/**`）。
   - 消费：`playSong` 先 `takePrefetch(songId)`；命中直接用 `localSong` + `blobUrl`，跳过第 1、2 步，URL 所有权交给 `blobUrlRef`
     （由现有 `retireBlobUrl` 回收）；未完成则 await 同一个 in-flight promise（不重复读）。
   - 失效：队列目标变化、歌被移除/库更新（现有曲库更新事件或 songId 校验）、路由切换、组件卸载 → `URL.revokeObjectURL` 并清表；
     预取失败一律吞掉回落常规路径。
   - 估算：120 ms 的 IDB+文件+封面段前移后，换歌只剩 `setAudioSrc` → 提交 → `play()`，目标 ~60 ms。
3. **去 16 ms 轮询**：
   - `whenDeckCarriesSource`（:49-60）：16 ms 定时轮询换成 `MutationObserver`（`attributeFilter: ['src']`）+ 进入时立即检查；
     保留 600 ms deadline 与超时后手写 `element.src` 的兜底（超时仍用 `setTimeout`，注释已说明最小化窗口 rAF 不派发）。
   - `playDeckUntilRunning`（:69-91）：保留 play / 重试语义；3 × 16 ms 换成 `element` 的 `pause` 事件 + 一个短确认；
     注意它只管 `setPlayerState(PLAYING)` 的时机与守卫（首声在 `play()` 解析后），打点若显示它拖后 UI 状态再改。
4. **合并重复读**：`playSong` 的 `getLocalSong` 与队列项（`SongResult`）字段重叠，先确认 `LocalSong` 与队列项的差异，
   再决定缓存或直接携带；收益低于第 2 项，排在其后。

**不改**：hifi 路由与 `electron/hifi/**`（冻结）；不做解码器预热/整曲预读（内存代价大且不在关键路径）。

**验收**：`measureSongs` 首声中位数与最坏值；`PLAYING` 状态不晚于现状；`typecheck` + 相关单测（`test/unit/player/`、
`test/unit/playback/` 下与 useLocalAudio / restore / next 相关的文件）+ `dedicatus`；开窗手测连切 10 首、随机、队尾（无下一首）、
hifi-only 歌、删掉正在预取的歌、快速连按下一首。

**风险**：中（URL 泄漏/失效、队列竞态、hifi 误触）。失效清单要写成测试。

---

## W4 开搜索 225 ms 与开设置 109 ms

### W4-a 开搜索：是时序设计，不是渲染慢

- 现状：`useBravaisSeam.ts:455-505` 换形态是「转出 → settle → 换内容 → 转进」；转出时长 `MOTION_MS.seamFlipOut = 160`
  （`src/motion/tokens.ts:22`，`BRAVAIS_SEAM_FLIP_OUT_MS` 在 `bravaisConstants.ts:73`；guard 是 flipOut + 120，:494）。
  期间 0 长任务。`AT.searchSeam` 命中 `[data-bravais-search]` 发生在搜索变体挂载之后 → 225 ms ≈ 160 ms 转出 + ~65 ms 提交/布局/首帧。
- 方案（二选一，**待拍板**）：
   - **A（推荐）**：只对「进入搜索」这条换形态路径缩短转出到 ~60–80 ms（不要全局改 `seamFlipOut`，墙/书脊其它形态共用），
    预期首帧 ~130–150 ms；保留翻页感。reducedTransitions 行为不变。落点：`bravaisSeamMotion.ts:41` 的
     `playSeamFlipOut` 现在只用常量时长，需要加一个可选的 duration 参数，在 `useBravaisSeam.ts:455-505` 里按目标
     variant 为 `search` 传短时长，并且 :494 的 guard 超时用同一个值。
  - **B（可选后续）**：搜索缝在墙可交互后空闲时预挂载（隐藏、不 inert），切换时只翻不挂载，省 ~65 ms 提交，转出保持 160。
- 验收：`measurePages` 的 openSearch 首帧 ≤ 100 ms；开窗目视进/出搜索、翻页中途快速返回。

### W4-b 开设置：先 profile 那个 52 ms 长任务

- 现状：设置弹窗由 `AppDialogs` 静态引入 `SettingsModal`（`AppDialogs.tsx:4`；`App.tsx:13` 引入 `AppDialogs`，`:2409` 渲染），
  打开时首帧 109 ms、中间一个 52 ms 长任务、settle 344 ms。
- 方案：先按 `dev/perf/README.md` 的 profile 方法抓一次 openSettings 的 trace，定位 52 ms 是 React 首挂哪棵子树
  （SettingsModal 的页面、i18n、样式还是首帧 layout）。再按结果选：默认页懒挂载 / 非当前页 memo 化 / 同步计算移出 render。
  本项不预设改法。
- 验收：开设置首帧 ≤ 100 ms、无 >50 ms 长任务；开窗目视设置各页。

---

## 5. 顺序、规模与待拍板

顺序：**W1（立即，独立）→ W2（测量，决定 W2b）→ W3（依赖 W3.1 打点）→ W4-a / W4-b（独立，W4-b 先 profile）**。

- 文件规模：W1 ≈ 6 个（含 3 个 locale）；W3 ≈ 4–6 个；W4 各 1–2 个。
- 每项落地自跑：`typecheck` + 相关单测 + `dedicatus`；不随手跑全量；开窗动到渲染层就目视一次。
- 待拍板：① W4-a 选 A 还是 B（或都不做，接受 225 ms 作为设计代价）；② W2 的无 seamPlay 对照是否需要 host 机也跑一轮；
  ③ W3 预取是否同时预取上一首（成本 +1 个 URL，收益是「上一首」比「下一首」快）。
