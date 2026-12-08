# 运行期性能：基线读数、诊断与修法

> 2026-11-20。输入是 M1-11 第一份完整基线（`d80a04092`，laptop 档，failed / partial / disturbed 全空）。
> 本文只做两件事：把读数拆成可归因的几项，给出按「收益 ÷ 成本」排序的修法。**先量再改**，不许为数字改产品行为。

## 一、读数

| 维度 | 预算 | 实测（laptop） | 判定 |
| --- | --- | --- | --- |
| 空闲内存 | ≤ 400 MB | 835 MB | 超 109% |
| 播放内存 | ≤ 800 MB | 850 MB | 超 6% |
| 帧时 p95 | ≤ 20 ms | 32.6 ms | 超 63% |
| 换页（最慢：开搜索） | ≤ 100 ms | 218 ms（本次 JSON 记 452 ms，见 §三-C） | 超 118% |
| 冷启动 | ≤ 2.5 s | 1 213 ms | 在预算内 |
| 换歌（到第一声） | ≤ 150 ms | 131 ms | 在预算内 |

进程拆解（`app-baseline/laptop/memory.json`，workingSet / private）：

| 时点 | 页面 | DOM 节点 | renderer | GPU private | 总计 workingSet |
| --- | --- | --- | --- | --- | --- |
| point1 空闲 | 首页 | 2 012 | 300.8 MB | **442.8 MB** | 989 MB |
| point2 播放 | 播放页 | 2 094 | 346.7 MB | 411.4 MB | 1 104 MB |
| point3 停止后 | 首页 | 2 134 | 267.2 MB | 512.7 MB | 1 049 MB |
| point4 20 轮换页后 | 首页 | **46 817** | 636.8 MB | **1 157.3 MB** | 1 607 MB |
| point5 再 20 轮 | 首页 | 46 402 | 576.9 MB | 600.6 MB | 1 520 MB |

DOM 斜率：**每轮 +2 039.9 个节点**（后半程 +2 040.1，说明不是预热抖动）；每次换歌 +0.7（正常）。

换页分项（median）：`homeToCollection` 0.4 ms / 长任务 81 ms；`collectionToPlayer` 1.75 / 0；`playerToCollection` 3.2 / 0（p95 32.6）；`collectionToHome` 7.65 / 52 ms；`openSettings` 316 / 0；`closeSettings` 250 / 0；`openSearch` 452 / 0；`closeSearch` 175 / 0。

## 二、四个问题、证据与假设

### A. DOM 泄漏：每轮 +2 040 节点（确定是 bug，先修）

- 一轮包含：进/出集合页两次、开关设置、开关搜索。20 轮后页面节点 2 134 → 46 817，回首页只回收一半（point5 仍 46 402）。
- 节点量与「一片墙」的量级接近（墙 400 磁贴 × 每贴约 5 个节点），但设置弹窗、搜索缝、封面飞行、可视化 canvas 宿主都有嫌疑，**必须先按子步骤量**，不能猜。
- 定位手段（20 分钟，只读）：`pageRound` 每完成一个子步骤就读一次 `document.getElementsByTagName('*').length` 与 `document.body.children.length`，再对多出来的子树打 `data-*` 归属标签（如 `[data-settings-modal]`、`[data-bravais-stage]`、`canvas`、`[data-cover-flight]`）。哪一步的增量稳定在 2 000 上下，就是它。
- 修法方向：给该组件的 unmount/动画取消补清理（`remove()`、`cancelAnimationFrame`、`cancel()`、portal 容器移除）。**收益**：换页后内存不再线性涨（point4→point5 已回落到 1.5 GB 说明有一部分被 GC，但 DOM 没回收），也是后续三顶指标的前提。

### B. 空闲 835 MB：GPU 进程 private 442 MB 是大头

- 空闲时 renderer 300 MB（JS heap 只有 20 MB，其余是 Chromium 基线 + 封面位图 + canvas）、GPU private 442 MB、browser 125 MB、其他 utility 子进程 294 MB。
- **假设 1（最可能）**：可视化预热。`src/components/visualizer/prewarmVisualizers.ts` 启动即 `prewarmSavedVisualizer()`（保存的样式，雾笺会在后台编着色器），2.5 s 空闲后再对声明 `prewarmWhenIdle` 的样式各预热一次——WebGL 上下文、shader、render target 都算 GPU private。
- **假设 2**：封面位图。`electron/localCoverAssets.cjs` 预热 256/512 两档，1 573 首约 240 MB 封面落盘，但窗口里可见的封面是浏览器解码后的位图。
- 测量法（不需要改产品代码）：临时把 `prewarmVisualizersWhenIdle` / `prewarmSavedVisualizer` 各关一次、把封面预热关一次，各跑一次空闲读数，看 GPU private 与 renderer 各掉多少 → 归因表。
- 修法方向：预热从「启动必做」改成「首帧后再等更久 / 只在第一次进播放页前做」；只编 shader 不建 render target；封面预热改成「先可见封面、其余随用随解码」。**预期**：空闲 −150～300 MB（取决于预热占多少）。

### C. 换页：先区分「动画时长」与「主线程尖刺」

- `closeSettings` 250 ms、`closeSearch` 175 ms 的长任务都是 0 ⇒ 这两项大概率是**设计里的退场动画时长**，不是 CPU 卡顿；`openSearch` 452 ms 无长任务也说明活分散在多帧（挂载 + 布局 + 解码）。
- 真正有主线程尖刺的是 **进出集合页**：`homeToCollection` 81 ms、`collectionToHome` 52 ms。
- 修法方向：①把预算口径拆成「内容就绪 ≤100 ms」与「动画 ≤ 设计时长」，否则永远不可能达标；②对 81/52 ms 那两笔做一次 profile（候选：一片墙 400 磁贴的首帧布局、封面解码、字体度量）；③搜索缝打开改为「先出骨架、结果分帧填」。
- **注意**：基线 JSON 里 `openSearch` settled 是 452 ms，而测试兄弟报告里写 218 ms，两个口径不同（一个含 `sleep(700)` 后的稳定判定，一个是内容就绪）。**报告里必须注明用的是哪一个。**

### D. 播放帧时 p95 28.9～32.6 ms

- `truth-plain` 的播放段：175 帧、p95 28.9 ms、worst 87.5 ms、5 帧超过 2× 帧时；`playerToCollection` 的 p95 32.6 ms 也说明离开播放页那一下最贵。
- 这是「播放页 = 可视化 + 歌词/字幕 + 胶囊」的合成压力，不是单点。现有 `dev/perf/run.mjs`（逐样式每帧成本 + GPU 计数器）就是为这件事准备的，**先跑它拿到每样式预算表**，再决定压哪一层（渲染倍率、不可见图层暂停、合成层数量）。
- 修法禁止碰 C-14 音质链路与动效词汇表；优先做「不可见就停」「按设备像素比限帧」。

## 三、修法优先级（收益 ÷ 成本）

| # | 修法 | 预期 | 成本 | 归属 |
| --- | --- | --- | --- | --- |
| 1 | DOM 泄漏定位 + 修 cleanup | 换页内存不再涨；是其余指标的前提 | 定位 0.5 h + 修 0.5–1 天 | 我定位 / 程序员修 |
| 2 | 预热归因实验（三档开关各跑一次空闲读数） | 把 442 MB GPU private 拆开 | 0.5 天仪器 + 3×10 分钟跑 | 测试兄弟 |
| 3 | 预热策略改造（延后 / 只编 shader / 封面随用随解） | 空闲 −150～300 MB | 1–1.5 天 | 程序员 |
| 4 | 换页预算拆口径 + 集合页 81/52 ms profile | 判断「要不要优化」 | 0.5 天 | 测试兄弟 |
| 5 | 搜索缝骨架 + 分帧填结果 | openSearch 视觉等待减半 | 0.5–1 天 | 程序员 |
| 6 | 逐样式帧成本跑一遍，按预算压渲染倍率/可见性 | p95 32.6 → 20 以内需要有数 | 0.5 天跑 + 1–2 天改 | 测试 + 我 |
| 7 | 空闲内存目标复核（835 → 400 是否现实） | 可能要把预算按「laptop 档 + 本机 GPU」重定 | 0.5 天 | 我 |

**现实判断**：835 MB 空闲里至少 600 MB 是 Electron/Chromium/GPU 基线（renderer 300 + browser 125 + utility 294 − 部分共享），预算 400 MB 在 Chromium 单窗口下基本不可能。要么把预算改成「空闲 ≤ 800 MB」，要么改成「相对基线不掉、不随使用增长」。这一条需要用户拍板，别偷偷改预算。

## 四、验收与复跑协议

- 同一 commit、同一库、同机器：改前已有一份 `app-baseline`，改后用 `--label perf-fixes` 重跑，`compare.mjs` 逐项对比；只比趋势，不跨机器。
- DOM 泄漏：20 轮后节点数应回到 2 000 ± 10%；点 4/点 5 不再 > 8 000。
- 内存：空闲/播放各取三次中位；报告里同时给 workingSet 与 private。
- 帧时：p95 与 worst 一起报，并注明分辨率/刷新率/GPU。
- 换页：分开报「内容就绪」与「动画结束」，并注明用的哪一个。

## 五、明确不做

- 不为数字关掉可视化的产品效果；不固定相机、不砍动效；不碰 C-14 的音质链路与 `AGENTS.md` 的两处禁改区。
- 不把「预算」当橡皮：要改预算必须用户拍板并写清理由。

## 六、计划书（2026-11-20 修订：先定位，再只修有证据的）

### 6.1 预算修订（用户已拍板）

| 项 | 旧 | 新 | 判定 |
| --- | --- | --- | --- |
| 空闲内存 | ≤ 400 MB | **≤ 600 MB，并且不自行增长** | 启动后停在主页静止 30 s 读一次；再跑 20 轮换页回主页，total 与 GPU private 的增量 ≤ 5%（约 ≤40 MB），且第 2、3 次重复不再抬升 |

其余不动：播放 ≤ 800 MB、帧时 p95 ≤ 20 ms、冷启动 ≤ 2.5 s。换页改为**两段口径**：内容就绪 ≤ 100 ms，退场/入场动画按设计时长计、不算卡顿（现在 250 / 175 ms 的长任务都是 0，说明那两项本来就是动画）。

### 6.2 已知事实（只读复核过，不需要再跑）

- 每轮换页 **+2 039.9 个 DOM 节点**，后半段 +2 040.1（斜率恒定）⇒ 泄漏，不是缓存膨胀；20 轮后页面 2 134 → 46 817，回主页只回收一半。
- 同 20 轮里 GPU private 512 → 1 157 MB（约 +32 MB/轮），total 989 → 1 607 MB。
- 空闲读数：total workingSet 989 / renderer 300.8 / browser 124.85 / GPU private 442.8 / 其他 utility 294.1。
- 换页分项（ms / 长任务 ms）：`homeToCollection` 0.4/81、`collectionToHome` 7.65/52、`openSettings` 316/0、`closeSettings` 250/0、`openSearch` 452/0、`closeSearch` 175/0、`collectionToPlayer` 1.75/0、`playerToCollection` 3.2/0。
- 播放段帧时 p95 28.9、worst 87.5、175 帧里 5 帧超 2×。

### 6.3 定位协议（先做，0.5 天，**不需要全量门**）

**P1 · DOM 泄漏定位（15 分钟一轮）**：写 `dev/perf/app/probe-nodes.mjs`（只读探针，不进产品）。
每完成一个动作读 `document.getElementsByTagName('*').length`、`document.body.children.length`，并对新增节点按最近的归属容器打标：`[data-library-stage]`（墙）、`[role=dialog]`（设置/对话框）、`[data-bravais-search]`（搜索）、`.mb-root`（中栏）、`body > div` 里的 portal。
判据：
- delta 落在 `[data-library-stage]` 且集中在进/出集合页 ⇒ 墙的磁贴层没卸载（假设 A）。
- delta 落在 portal 且集中在开关设置/搜索 ⇒ 退出动画未完成导致常驻（假设 B）。
- DOM 不长而 GPU 长 ⇒ 画布/位图被模块级缓存持有（假设 C，转 P2）。

**P2 · GPU / 内存归因（每次 10 分钟，用现成 `--only memory`）**：
A 默认；B 关闭可视化（`visualizerMode` 设 none 或空曲库）；C 空曲库（只留 1 首）+ 关封面。比较 idle 的 GPU private 与 total。442 MB 掉到 200 MB 以下说明是可视化/封面；掉不动说明是 Chromium 合成基线，预算就按新口径认了。

**P3 · 换页拆口径（10 分钟）**：在页面内容真正就绪处（如 `data-library-stage` 出现 + 首屏磁贴 `requestAnimationFrame` 后）打 `performance.mark('content-ready')`，与现有 settle 时间并列记录；把 218/452 拆成「内容就绪 + 动画」。

### 6.4 修法清单（按证据强度排序，先修有证据的）

- **F1 · DOM 泄漏（确定 bug，优先）**。三种形态各自的开法：
  - A 墙磁贴层：确认退出集合页时 tile 层是否保留在 DOM（含 handoff 再现层 `.bravais-handoff-veil` 与翻牌层）；修法 = 退出时显式卸载 + 磁贴层做「视口内挂载」（400 张全挂是本轮 2040 节点的量级来源）。
  - B 弹层常驻：给 `AnimatePresence` 的退出加 `onExitComplete` 兜底与「动画被打断即卸载」；设置/搜索/队列三个 portal 各查一遍。
  - C 模块级缓存：只清「按会话缓存」的 canvas/bitmap，不碰 C-14 音质链路。
- **F2 · 预热策略（GPU 442 MB，归因后改 1–2 处）**：候选 ①`prewarmVisualizersWhenIdle` 推迟到「第一次进播放页之后」；②nebbia 的 prewarm 改到「首次切到该样式前 1 s」；③封面预热只留 256，池上限从 5 张降到 3 张。每处都要能单独回滚。
- **F3 · 换页尖刺**：F1 修完先复测；只有 profile 显示布局/挂载仍占大头，才做「进入集合页时磁贴分帧挂载（每帧 40 张）」。
- **F4 · 帧时**：等 `dev/perf/run.mjs` 的逐样式成本表，再决定压渲染倍率还是按可见性暂停；不在这一轮盲改。
- **F5 · 启动**：M1-13 只剩 i18n 按需（首帧后再加载非当前语言），与本计划无关。

### 6.5 任务拆分（合计 2–3 天，全部不跑全量门）

1. **仪器（0.5 天）**：P1/P2/P3 三个探针 + 一份读数表（测试兄弟可做，只要 `--only pages` / `--only memory` 与 node 脚本）。
2. **代码（1–1.5 天）**：F1 修复 + 卸载单测；F2 按归因结论改 1–2 处，各带一个「能回滚」的开关。
3. **收口（0.5 天）**：预算表回填、ROADMAP M1-14 勾进度、本文件补实测数字。

### 6.6 验收

- 空闲 ≤ 600 MB；20 轮换页后 total 与 GPU private 增量 ≤ 5%，DOM 节点增量 ≤ 1%（20 轮总计 ≤ 500）。
- 换页 content-ready ≤ 100 ms（动画另计）。
- 复测方式：`node dev/perf/app/run.mjs --only pages,memory --label perf-fix-1`，与 `app-baseline` 同名项对比。

### 6.7 不做什么

- 不为数字关效果、不引新依赖、不改 C-14 音质链路与两处禁改区。
- 发布前不再跑全量门（2026-11-20 决定：等认为可发布时再全套）。
- 不重写渲染架构；这轮只清泄漏、调预热、拆口径。

## 七、根因已定案（2026-11-20，探针 `probe-nodes.mjs`）

不是弹层、不是 handoff、也不是 Blink（performance entry 那条是噪声）：`src/library/suites/bravais/useBravaisFrame.ts:72-74` 的 `writtenRef` 是**手写缓存**（普通 `useRef`，React 卸载时不会置空），它的 `.current.trackNode / seamNode / insetsNode` 指向 `.bravais-seam-track` 等节点；这条 ref 又被 Bravais chrome action 的闭包（`useBravaisChromeActions.ts:39-113`，`run: reopenHere`）经玩家页浮层的 props 链路（`playerControlSlotActions.ts:40`、`LatticePlaybackProvider.tsx:18,70`、`useCommandPalette.ts:263`）攥住，于是 `[data-wall-handoff-layer="home"]` 下的整面墙（1661 元素 / 2034 节点）每轮留在堆里一份。

- 严格路径（33 步，排除 WeakMap）：`player-visual-surface` → `onPointerEnter` 闭包 → `canInvokeCommandById` 闭包 → `chrome.actions` → `seam-here.run` → `writtenRef` → `trackNode` → `.bravais-root` → 墙根。
- 交叉路径（28 步，经 WeakMap 元素表）终点同样是 `writtenRef.current.trackNode`，两条独立路径收敛。
- 修复点：卸载时清 `writtenRef`（`trackNode/seamNode/insetsNode` 置 null、字符串清空）。
- 更彻底（可选）：命令上下文只传 id、调用时懒解析，别让墙期闭包被玩家页 props 长期引用。
- 探针：`dev/perf/app/probe-nodes.mjs`；复跑 `& '.runtime\node\node.exe' dev/perf/app/probe-nodes.mjs --retainers --profile=large`（约 14 s，产物 `dev/perf/.build/app/probe-retainers.txt|json`）。
- 测量教训：只数 `document.getElementsByTagName('*')` 看不到这条泄漏（文档节点是平的），必须数 CDP `Performance.getMetrics().Nodes` 并读堆里的 detached 子树；读前强制 `HeapProfiler.collectGarbage` ×2。
## 八、2026-11-27 复核：DOM 泄漏已修，剩下的是 GPU 侧高水位

第一份正式基线（01:19–01:50，91 分钟，`_run.json` 无 failed / partial / disturbed，提交 `7c83b7ef5`）
与 30 分钟后的第二份一起复核后，第七节的结论要与时俱进，也要改一处口径。

### 8.1 DOM 泄漏：已修，不要再按「每轮 +2040」处理

- 第七节那个根因（`useBravaisFrame.ts` 的 `writtenRef` 攥着轨道/缝/缝内容三个节点）**已经修在代码里**
  ——`src/library/suites/bravais/useBravaisFrame.ts:76-80` 现在在卸载时把三个节点与字符串一起清空。
- 11-27 两份基线的实测：`growthPerPageRound.domNodes` = **−0.13/轮**（后半程 −0.04），21 次读数里
  `Nodes` 2119→2111、`JSEventListeners` 837→837 全程平。**没有 DOM 泄漏，也没有 listener 泄漏。**
- 「2040」这个数不是每轮增量，是首页空闲时的绝对节点数（2034）。此前把它当成斜率写进报告是错的。

### 8.2 新的读数（laptop，五个时点，私有内存 MB）

五个时点 = 启动空闲 30 s / 播放 60 s / 20 次换歌后 / 20 轮换页后 / 回首页 20 s 后。

| 项 | p1 | p2 | p3 | p4 | p5 |
| --- | --- | --- | --- | --- | --- |
| total private | 843.8 | 1017.5 | 910.0 | **1535.1** | 1111.7 |
| renderer | 217.5 | 308.6 | 190.8 | 341.4 | 257.1 |
| GPU process | 444.8 | 528.4 | 539.5 | **1010.0** | 672.0 |
| videoMemory | 263.6 | 195.9 | 199.4 | 378.8 | 181.0 |
| page JS heap | 20.4 | 35.8 | 30.7 | 40.7 | 40.6 |
| CDP Nodes | 2034 | 804 | 748 | 2531 | 799 |

每轮的斜率：`jsHeapHeld` +0.45 MB、`rendererPrivate` +2.57 MB、`totalPrivate` +5.71 MB。真正的形状是
**「第一次导航后一次性抬高约 380–450 MB，之后不再线性上涨」**（GPU 私有 550 → 1001 在第一轮，之后
973–1055 震荡，回首页只还回约 340 MB），而不是逐轮累积。排查时按「谁在第一次换页时建了大块纹理 /
离屏表面且不还给 GPU 进程」去想，比按泄漏想更接近。

### 8.3 光栅倍率是唯一可复现的杠杆（口径问题，不是 bug）

窗口固定 1920×1080 CSS，但光栅面积随 device pixel ratio 平方增长。同一份 `dist`、同一台机器：

| | 空闲私有 | GPU 进程 | 合成面积 |
| --- | --- | --- | --- |
| DPR 1.0（基线口径） | 844 MB | 623 MB | 60.9 Mpx |
| DPR 1.5（真机 150%） | 1210 MB | 990 MB | 120.9 Mpx |

所以给 150% 机器的结论要按 1.5 报；工装已加 `--dpr <n>`（见 `dev/perf/app/README.md` 的 Options），
下一份基线按真机倍率跑。**这不改变第四节的目标值**，只说明基线数字描述的是哪种显示器。

### 8.4 试过但测不出收益的（别重复做）

同一台机器、同一天、`--rounds 3`，控制组四次重跑的空闲 612–656 MB / 三轮末态 896–1002 MB 是噪声带：

| 实验 | 三轮末态涨幅 | 判定 |
| --- | --- | --- |
| 对照 | +335…+379 | — |
| 运行时去掉 `backdrop-filter` | +390 | 无差别（层只少 6 个） |
| 8 张块底板合并成 4 张 | +362 | 无差别 |
| 磁贴取图倍率 2.75→1.35 | +335 | 无差别 |
| 封面档位封顶 512 | +350 | 无差别 |
| 隐藏 `canvas` / `img` / 磁贴背景图 | +258 / +226 / +242 | 跌破噪声下限，不可采信 |

另：`imageSummary` 显示页面上只有 4 个 `<img>`（natural 宽都是 512），磁贴封面 URL 无尺寸参数，
所以「图像占 130 MB」这个假设撤回。两个画布是 1280×720 backing 被放大显示，本来就封顶在 720p。

### 8.5 下一步（有证据才做）

1. **首次导航的 GPU 高水位**：用 `probe-memory-attribution.mjs`（`openSession` + 8 开关换页 +
   `LayerTree`/`DOM` 计数）在「第一轮前后」各拍一次 GPU 进程堆与合成层，找出新建后不释放的层/纹理。
   判据：修完后第一轮末态 GPU 私有应贴近换页前的 550 MB。
2. **`disableHomeDynamicBackground` 是死设置**：`src/stores/useThemeSettingsStore.ts` 有读写，
   `src/**` 里没有任何组件消费它，低配模式打开它没有任何效果——要么接上，要么从低配模式里去掉。
3. 光栅倍率若要落地只能是产品级取舍（整窗按 100% 渲染会牺牲清晰度），不在「不改产品行为」的前提下做。
