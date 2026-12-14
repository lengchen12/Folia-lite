# 静息内存：三项开关的可行性、落点与实施计划

> 2026-12-12。起因：用户报告「开着应用、不播放，静息 700+ MB」，问能不能「搞一搞 Chromium 内核」。
> 本文不重复 `plans/perf-fixes.md` 的诊断，只回答三件事：**三项候选各自证据有多硬、开关放哪、怎么验**。
> 口径沿用 `plans/perf-budget.md`：workingSet 与 private 分开报，同机同提交才能比。

## 0. 一页结论

| # | 候选 | 证据强度 | 本期建议 | 需人拍板 |
| --- | --- | --- | --- | --- |
| ① | 启动可视化预热占 GPU 内存 | **弱，且与代码不符**（见 §2.1：预热只编程序、随即丢弃上下文，不建 render target） | 先做 A/B 归因（半天），证明显著才动；开关先按「有就加、默认开」做 | 否 |
| ② | 设备像素比封顶 | 强：`perf-budget.md` 已量到 DPR 1.5 时 GPU 990 MB、合成面积 120.9 Mpx（DPR 1 是 623 MB / 60.9 Mpx） | 做。但**已有半个杠杆**（分辨率倍数），新增的是「绝对上限」 | 默认值需拍板 |
| ③ | 后台节流默认开 | 中：只在窗口隐藏/最小化时生效，**对「可视静息」没有收益**；且默认关是为了 OBS 窗口采集保活 | 本期不改默认，只补文案；改默认需单独拍板 | **是** |

先回答那个反复出现的问题：**换内核（WebView2 / Edge Chromium）不解决内存**。WebView2 就是 Chromium，单窗口基线只会持平或更差，而 Electron 的主进程能力（`protocol`、IPC、mpv、原生模块、壁纸 helper）在 WebView2 下全部要重写。ROADMAP 里也写死了：「单窗口 Chromium 下 400 MB 不现实」，11-20 已经由人拍板把预算改为「空闲 ≤ 600 MB 且不自行增长」。

## 1. 基线（已量，别重测之前先用）

`perf-fixes.md` §二-B（2026-11-20，laptop 档，DPR 1）：

| 时点 | renderer | GPU private | browser | utility | 合计 workingSet |
| --- | --- | --- | --- | --- | --- |
| 空闲（首页） | 300.8 MB | **442.8 MB** | 125 MB | 294 MB | 989 MB |
| 播放页 | 346.7 MB | 411.4 MB | — | — | 1104 MB |
| 停止后回首页 | 267.2 MB | 512.7 MB | — | — | 1049 MB |

`perf-budget.md` §五 第二次基线（2026-12-05，DPR 1.5，同一提交）：空闲 **1165 MB**，GPU **990 MB**，合成面积 120.9 Mpx。
**同一份构建，DPR 1.5 比 DPR 1 空闲多 38%**——这就是 ② 的量化依据。

用户报告的 700+ MB 低于上表，不影响结论：三项手段的作用点不同（① 启动、② 可见面积、③ 隐藏态），不是同一笔钱。

## 2. 三项逐条

### 2.1 启动可视化预热：证据要打折

**代码事实**（上一轮口述有误，这里更正）：

- 只有雾笺声明了 `prewarm` 与 `prewarmWhenIdle`（`src/components/visualizer/nebbia/entry.tsx:96-100`），其余 22 套没有预热。
- `src/components/visualizer/prewarmVisualizers.ts`：保存的样式在 `bootstrap.tsx:97` 启动即调；其余声明 `prewarmWhenIdle` 的样式在首屏 15 s 后 `requestIdleCallback` 调（`:35-55`）。
- `nebbia/nebbiaShaderWarmup.ts:20-45` 真正做的事：建一个 **1×1 canvas** → 取 WebGL2 → 编 6 个程序 → 轮询编译完成 → **`WEBGL_lose_context.loseContext()` 丢弃上下文**。不建 render target、不建大纹理、不画帧。
- 因此：预热留在 GPU 进程里的只有**程序二进制与磁盘缓存**（量级 MB），**不是** 442 MB 的主因。`perf-fixes.md` §二-B 的「假设 1」至今没有被验证过，本文不继承它当结论。

**归因实验（0.5 天，不改产品代码）**：用现成内存监视（§附录 A）各跑一次静息 30 s 读数，三档：

| 档 | 做法 | 看什么 |
| --- | --- | --- |
| A 现状 | 不动 | 基线 |
| B 关预热 | 临时注释 `bootstrap.tsx:45,97` 两行（只在本机，不提交） | GPU private 与 renderer 差 |
| C 关封面预热 | 临时关 `localCoverAssets` 预热（如果需要继续拆） | renderer 差 |

判定线：B 相对 A 的 GPU private 差 **< 30 MB** 就说明预热的账很小，① 的产品开关按「有就加、默认开」收尾，不再做「延后/只编 shader」的改造（后者本来就是现状）。

**开关规格（若做）**：

- 键：`visualizer_startup_prewarm`（布尔，默认 `true`）。
- 语义：关掉时 `prewarmSavedVisualizer()` 与 `prewarmVisualizersWhenIdle()` 都不执行——第一次切到雾笺会现编（entry 注释记「冷编约 1 秒」），过渡由 `styleTransition/firstFrame.ts` 的 `useFirstFrameDrawn()` 兜住。
- 落点：设置 → 动画与性能 → 性能组，紧跟「低配模式」行（`GraphicsPage.tsx` 的 `PERFORMANCE` 组、`O.` 里加一项，行插在 `O.lowEndPreset` 之后）。
- 低配预设：`graphics/LowEndPreset.tsx` 的 `applyLowEnd()` 里一并关掉（它已经是「一次按 16 个开关」的救急档）。
- 不进配置码（设备相关，跟着人走没意义）。

**归因结果（2026-12-14，单次 A/B，可复跑）**：冷启动后 180–285 s 窗口、2 s 采样、取中位；同机、同一页、无播放、无操作。

| 臂 | 预热 | GPU private | Tab private | Tab WS | 合计 WS |
| --- | --- | --- | --- | --- | --- |
| A | 开 | 459 MB | 386 MB | 478 MB | 1283 MB |
| B | 关 | 507 MB | 401 MB | 486 MB | 1284 MB |

B − A = **+48 MB**（关预热反而略高），落在单次噪声内：同一档启动后 30–90 s 还会自然回收 100–600 MB（A 臂 GPU private 从 1051 掉到 460），两臂各只有 1 次读数，±50 MB 的摆动是正常量级。判定线「< 30 MB」虽然没被字面满足，但**方向**说明预热的账在 MB 级、且不是 442 MB 的主因——与本节代码推断一致。**① 保留开关、默认开，不做「延后预热」改造。**
残余：要更强的结论需要每臂 3 次冷启动取中位；459–507 MB 的 GPU private 波动本身更像「② 可见面积/DPR」的账，下一步应该测 ② 而不是继续拆 ①。

> 读数坑：内存监视的「覆盖」模式会在重启时清空当天文件——A 臂数据在 B 启动后就没了。跨重启对比要先复制 `data/logs/memory/<date>.jsonl`，或把写入切到「追加」。


### 2.2 设备像素比上限：做，但要和「分辨率倍数」讲清区别

**代码事实**：

- `src/utils/lyricRenderQuality.ts:81-85`：`resolveLyricPixelRatio(base, scale, max = MAX_LYRIC_PIXEL_RATIO /* 3 */)`，且 **`scale > 1` 时才封顶**——默认 `scale=1` 时，2.0 DPR 屏的 base 就是 2.0，没有人管。
- 全局挡位 `lyric_render_quality`（0.5 / 0.75 / 1 / 1.5 / 2，默认 1）已经是设置页一行（`GraphicsPage.tsx:169-178`，RENDER 组）。它是**相对倍数**：`最终倍率 = base × scale`。
- 12 个画布路径走 `resolveLyricPixelRatio`：cadenza、diorama、fume、hanabi、lumiere、metaphor、monet、nebbia、pendolo、sonnet、tempera（另有 lattice / 远程窗口 / 场景各自算 base）。
- diorama 与 hanabi 在传进来之前已经各自 clamp 过 base（`DIORAMA_DPR_RANGE`、`MAX_BASE_RESOLUTION`），上限要作用在它们**之后**。

**方案**：

1. `lyricRenderQuality.ts` 增加 `resolveCanvasPixelCap()` 与 `canvasDprCap` 归一化：取值 `'auto' | 1 | 1.25 | 1.5 | 2`，`auto` = 「设备像素比 ≤ 1.5 不封；> 1.5 封到 1.5」——即 100%/125% 屏的用户完全无感，200% 屏的人才受益。
2. `resolveLyricPixelRatio(base, scale, cap = MAX_LYRIC_PIXEL_RATIO)` 语义收紧为：**先封 base**（`base = min(base, cap)`），再乘 scale，最后仍受 3 封顶。这样 `cap` 与 `scale` 是两个正交的旋钮，不会互相钓鱼。
3. 12 个调用点把 `cap` 传进去（`resolveCanvasPixelCap()` 读 store；纯函数保持可测）。这是机械替换，不碰各样式自己的 base 算法。
4. 设置页：RENDER 组、分辨率倍数**下一行**，Segmented（自动 / 1× / 1.25× / 1.5× / 2×），副行显示当前生效值（如「本机 150% → 实际 1.5×」），让用户看得见 cap 与 scale 的乘积。

**预期收益**（按 `perf-budget.md` 的平方关系外推，不是实测）：DPR 1.5 机器合成面积 120.9 → 80.6 Mpx，GPU private 990 → ~700 MB；DPR 1 机器无变化。**上限不在 500 MB 以下**——Chromium 基线约 600 MB 这件事不会因为这两刀改变。

**风险**：1.5 → 1.25 的文字锐度下降（只发生在用户主动选 1.25 时）。默认 `auto` 对现网几乎无感，可接受。

### 2.3 后台节流默认值：本期不动

**代码事实**：

- 开关已存在于设置页（`GraphicsPage.tsx:156-160`，`electronOnly`），键 `BACKGROUND_THROTTLING`，默认**关**；低配预设会打开它（`LowEndPreset.tsx:71`）。
- 默认关的原因写在 `electron/backgroundThrottling.cjs:2-8`：开着时 OBS 窗口采集在被遮住/最小化的 Folia 上仍要活着。这是对一部分用户的产品承诺，不是疏忽。
- 生效条件：`setBackgroundThrottling(true)` 只在窗口 **minimized / !isVisible** 时让 Chromium 降级。**可视的静息窗口不受益**——用户报告的场景（开着应用、不播放）大概率看不到这条的收益。
- 模块已经会在 wallpaper / 视频导出 / OBS 浏览器源连上时 stand down（`:39-47`），但**窗口采集无法被检测**。

**建议**：本期不改默认值；只补文案（「最小化/隐藏后降低渲染，OBS 窗口采集请保持关闭」）。若人坚持要默认开，需要单独发版说明 + OBS 用户回归，并接受「窗口采集在最小化时冻结」这一取舍。

## 3. 设置集成清单

设置页 = 设置 → 动画与性能（`src/components/modal/settings/pages/GraphicsPage.tsx`）。
语言包三份：`src/i18n/locales/{zh-CN,en,in}.ts`（zh-TW 由虚拟模块从 zh-CN 生成，不用手改）。

| 开关 | 组 / 位置 | 控件 | 存储键 | store | i18n 键 | 配置码 | 契约 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 启动预热 | PERFORMANCE，`O.lowEndPreset` 之后 | Toggle | `visualizer_startup_prewarm` | `useVisualizerSettingsStore` | `options.visualizerStartupPrewarm` + `…Desc` | 不进 | storeContract 快照 + dedicatus 存储键 + 低配预设快照 |
| 设备像素上限 | RENDER，`O.lyricRenderScale` 之后 | Segmented | `canvas_dpr_cap` | `useVisualizerSettingsStore` | `options.canvasDprCap` + `…Desc` + `…Value` | 建议进（影响观感） | 同上 + `visualConfigTransfer.ts` + `ImportConfirmDialog` 字段名 + `visualSettingsImportExport.test.ts` |

两个键都要过：
- `test/unit/stores/storeContract.test.ts` 的快照（settings 键清单变了）；
- `npm run dedicatus` 的存储键登记（新键会出现在扫描结果里，按它报的基线更新，不要手改 baseline 蒙混）。

③ 不加行（已存在），只在 `options.backgroundThrottlingDesc` 的文案里补一句适用面。

## 4. 实施步骤（三个 PR，每 PR ≤ 15 文件）

| PR | 内容 | 文件数 | 前提 |
| --- | --- | --- | --- |
| P0 | 归因实验：B/C 两档静息读数，结论写回本文 §2.1 | 0（只跑读数，不改代码） | 内存监视打开 |
| P1 | ① 预热开关 + 低配预设 + 三语文案 + 契约快照 | ~7 | P0 结论不需要等——开关无论归因如何都有意义 |
| P2 | ② `canvas_dpr_cap`：util + store + 设置行 + 三语文案（先不接 12 个调用点） | ~8 | P1 合入 |
| P3 | ② 12 个画布调用点接 cap + 单测 + 工装复跑 | ~13 | P2 合入 |

纪律照 AGENTS.md：一次一个主题、不随手跑全量测试（相关测试 + `typecheck` + `dedicatus`），UI 改完开窗看一眼。

### 落地记录（2026-12-12）

- **P1 已落**：`visualizer_startup_prewarm`（默认开）进 `useVisualizerSettingsStore`，`prewarmVisualizers.ts` 两个入口都先看它；设置→动画与性能→性能组有一行开关（紧跟低配预设），低配预设一并关掉；三语文案已加。
- **P2 已落**：`canvas_dpr_cap`（`'auto'|1|1.25|1.5|2`）进 store 与设置 RENDER 组（分辨率倍数下一行，副行显示「本机缩放 → 实际生效」）；`resolveCanvasPixelCap` 只在设备像素比 > 1.5 的屏上把 base 封到 1.5。配置码带 `cdc`，短键/去向/存储键三张登记表都已补。
- **P3 已落**：11 个 `resolveLyricPixelRatio` 调用点 + diorama 的 base 全部接上 cap。Canvas 类（cadenza/diorama/fume/monet/pendolo）订阅 `useCanvasPixelCap()`，改挡位立刻重设画布；Pixi/WebGL 运行时（hanabi/metaphor/nebbia/sonnet/tempera/lumiere）在每次 resize 时用 `readCanvasPixelCap()` 读当前值，**改挡位后下一次 resize / 切歌 / 切样式生效**（没有为它们单开重设接口，避免动运行时生命周期）。
- `resolveLyricPixelRatio` 只在放大（scale > 1）时封 cap：缩小时 2× 屏的 0.5× 恰好是 1:1，再封只会更模糊。
- **P0 已做（单次 A/B）**：2026-12-14 用内存监视跑完，结论与两臂数字见 §2.1「归因结果」——预热的账在 MB 级、方向为负（关掉反而略高 48 MB），① 的开关保留默认开，不做延后改造；下一步的账在 ②（可见面积/DPR）。
- 门：`tsc --noEmit` 0；`visualizer/settings/stores/utils/dedicatus` 相关 279 文件 3128 测试全绿；`dedicatus` 新问题 0（基线 37）。


## 5. 验收

- **内存**：内存监视 `logs/memory/<date>.jsonl`，静息 30 s × 3 次取中位；报告里 workingSet 与 private 分开，标明 DPR 与显示器缩放（`perf-budget.md` §五 的口径注意）。
- **不自行增长**：静息 2 分钟曲线斜率应平；点 1 与点 3 的差 ≤ 5%。
- **工装**：`node dev/perf/app/run.mjs --only pages --trial`（± 对照，改前改后各一次）。
- **功能**：开窗——① 关预热后首次切雾笺正常出画面（等 ≤ 2 s）；② cap 1.25 时雾笺/莫奈/花火无花屏或糊成块；③ 设置改动立即生效、重启保持。
- **门**：`npm run typecheck`、相关单测（`lyricRenderQuality`、`storeContract`、`visualSettingsImportExport`）、`npm run dedicatus`。

## 6. 不做与风险

- **不做**：换内核；`--disable-gpu`；动 V8 `max-old-space`；`--single-process`；批量改 89 处 `devicePixelRatio`（只动走 `resolveLyricPixelRatio` 的 12 条画布路径 + diorama/hanabi 两个 base）。
- **不碰**：`AGENTS.md` 两处禁改区、`electron/hifi/**`、动效词汇表。
- **风险**：① 若归因结果说明大头在别处（合成层/blur/封面位图），本文的 PR 顺序不变，但 ① 的预期收益下调；② cap 默认 `auto` 的边界（1.5）是拍脑袋前的建议值，需要人确认「1.25 屏不封、2.0 屏封到 1.5」是否可接受。

## 附录 A：怎么打开内存监视

设置 → 开发者 → 内存监视（存储键 `debug_memory_monitor_enabled`，采样间隔默认 2000 ms，写 `logs/memory/<日期>.jsonl`）。每行含：`totalWorkingSetMB`、`totalPrivateMB`、`rendererHeapUsedMB`、`rendererPrivateMB`、`processes[]`（逐进程 workingSet/private/peak/heap/blink/cpu）。
读法：**先看 `processes[]` 里 GPU 与 Tab 两行**；GPU private 大 → ② 的方向；renderer heap 涨 → JS 泄漏；两者都平而 workingSet 涨 → 原生分配（音频、ONNX、视频内存）。

## 附录 B：文件地图

| 关注点 | 文件 |
| --- | --- |
| 预热 | `src/components/visualizer/prewarmVisualizers.ts`、`src/bootstrap.tsx:45,97`、`nebbia/nebbiaShaderWarmup.ts`、`nebbia/entry.tsx:96-100` |
| 像素比 | `src/utils/lyricRenderQuality.ts:81-85`、12 个调用点（§2.2 列表） |
| 后台节流 | `electron/backgroundThrottling.cjs`、`src/components/modal/settings/pages/GraphicsPage.tsx:156-160`、`graphics/LowEndPreset.tsx:71` |
| 设置页 | `src/components/modal/settings/pages/GraphicsPage.tsx`、`pages/kit`、`pages/graphics/LowEndPreset.tsx` |
| 内存读数 | `electron/debug/memoryMonitor.cjs`、`electron/debug/debugHost.cjs`、`dev/perf/app/run.mjs` |
