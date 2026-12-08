# 动画机制对齐：从 iOS / 原生鸿蒙借四条机制

> 2026-11-18 提案，对应 **M2-20–M2-25**。事实基础是 [motion-audit.md](motion-audit.md)（2026-11-16 全仓动画盘点）与 [motion-baseline.md](motion-baseline.md) 的生产口径；本文不重复盘点，只回答三件事：还能借什么、按什么顺序、拿什么数字验收。

## 一、结论

**我们已经对上了 iOS 的「稳态」，没对上它的「提交」和「中断」。**

- 稳态：逐帧值不进 React（`src/stores/motionSignals.ts` 的 motionValue），逐帧动画只走 `transform` / `opacity`，生产 8 秒窗口 worst 17ms、零长任务、约 230fps。这一层不需要再动。
- 提交：换层仍是一次同步的 React 提交。trace 里 213.6ms 的主线程任务有 188.7ms 落在 react-dom 的提交函数上（framer 的 `processBatch` 另占 22.6ms）；生产口径 50/42ms、dev 中位 209ms。曲线、阴影、颗粒、封面飞行都已 A/B 排除。
- 中断：相机 pan 被打断时 `stop()` 再从零重起一条定长曲线；翻牌被打断时 `cancel()` 回到中性位再重放。这不是「接手」，是「重来」。

由此六刀，前三条是纯收益（不改产品语义），第四条是新能力（要拍板），第五条是待验证假设（带否证条件），第六条是收口。

| 编号 | 刀 | 治什么 | 估时 | 状态 |
|---|---|---|---|---|
| M2-20 | 帧的归属：被遮挡就停 | 241Hz 屏上 964 次 rAF/秒在空转 | 0.5 天 | 已实现，待探针验收 |
| M2-21 | 按下即反馈：把提交藏到合成器动画底下 | 那 60–90ms 的可见停顿 | 1 天 | 已实现，形态仍待拍板 |
| M2-22 | 中断即接手：速度连续 | 「一操作快就顿」 | 1.5 天 | 已实现，待探针验收 |
| M2-23 | 手势即进度：交互式转场 | 换层缺少「可回退」这一档 | 2–3 天 | 最小版已实现，待真机 |
| M2-24 | 首帧预取与预合成 | 新层首帧的栅格化 | 1.5 天 | 单卡预热已实现；整页待 trace |
| M2-25 | 动画词汇表与可暂停时间轴 | 时长散落、阶段靠 setTimeout 串 | 1 天 | 已实现；CSS 微过渡未搬（489→465，见 §4.6 落地） |

合计 7.5–10.5 天。20 与 22 可以并行给两个会话；23 若不做，15 与 22 两刀即可收口（5–6.5 天降到 2 天）。

## 二、外部机制拆解

「iOS 流畅是因为动画」这句话需要拆细：它至少有四条彼此独立的机制，只有第一条是「动画系统」，其余三条是「时间与成本的位置」。

| 机制 | iOS | 原生鸿蒙 | 我们在 Electron 里的等价物 | 不等价的地方 |
|---|---|---|---|---|
| 渲染线程与 UI 线程分离 | Core Animation 的 render server：提交后的动画由独立进程按 vsync 推进 | RenderService 与 UI 线程分离 | 合成器线程动画：WAAPI 与 CSS 的 `transform` / `opacity`，主线程阻塞照走 | 没有独立布局线程；主线程上跑的 JS 动画（framer）一样会冻 |
| 保留模式 + 表现层/模型层分离 | model layer 不动，presentation layer 单独存在，重设属性不必重建 | 声明式 UI，动画只改渲染属性 | React 之外的那一层：motionValue + 直接写 DOM / canvas | React 的 commit 仍是同步的，改 state 就要重排 |
| 可中断 + 速度连续 | `UIViewPropertyAnimator` 从当前值和当前速度接手；additive animation 叠加而不覆盖 | `SpringMotion` / `ResponsiveSpringMotion` 跟手 | framer spring 收 velocity 初值；WAAPI 从 `getComputedStyle` 的当前帧起新一段 | 布局属性（width/height）不能像 bounds 那样零成本动画 |
| 离屏预合成与预取 | `UICollectionView` prefetch、`shouldRasterize`、`geometryTransition` | 页面预加载与节点复用 | 提前挂载 + 预热解码 + 首帧前合成一次 | 没有系统级预取，预取谁要自己定 |

所以「借」不是抄 API，而是把每条机制翻译成一句话：**这个成本落在哪个线程、落在用户看见之前还是之后。**

## 三、本仓现状：六条证据

| 现象 | 实测 | 出处 | 判断 |
|---|---|---|---|
| 帧出在没人看的时候 | 241Hz 屏、卡片墙稳态有歌在放：964 次 rAF/秒（`ShaderMount.requestRender` 482、`LatentBackground.updateAudioResponse` 241、`usePlaybackVisualizerBridge` 241）；同状态把宿主 `display:none` 后成本不变 | [motion-audit.md](motion-audit.md) 第二、三节 | 这些帧不属于任何可见对象，是纯浪费 |
| 换层是一次同步提交 | 213.6ms 主线程任务，其中 react-dom 提交 188.7ms、framer `processBatch` 22.6ms | 同上 §6.2 | 曲线救不了，只能挪走或盖住 |
| 生产仍在 50/42ms | 进播放页 50/42ms、ESC 回墙 5ms、队列面板 17ms | [motion-baseline.md](motion-baseline.md) | 用户能感觉到「点下去 → 画面变」的延迟 |
| 相机 pan 速度归零 | `panTo()` 先 `stop()` 旧动画，再从当前相机起一条 0.42s `cubic-bezier(.22,1,.36,1)` | `src/components/wall/useWallCameraPan.ts:42,56-68` | 连按方向键＝反复重起同一条 ease |
| 翻牌中断回正瞬跳 | 清理里 `out.cancel()`，元素回基础样式；下一段从 `rotation(0)` 起 | `src/library/suites/bravais/BravaisTile.tsx:210-217,228-231,256-259` | 中途改主意会闪一下 |
| 降级机制在但没开 | `frameRateLimiter` 把 `null` 与 `auto` 都归 `off`，`src/index.tsx` 于是不装闸 | `src/utils/frameRateLimiter.ts:33-40` | 上限与三档预算都到位了，默认值是关 |

还有两条结构性事实，决定了哪些方案根本不可行：

- `wallLayer.ts` 用 `useAppViewStore.subscribe` + `setTimeout` 串阶段（`WALL_COVERS_PAGE_MS` 500、`VISUALIZER_AFTER_PAGE_ENTRANCE_MS` 900）。阶段是「猜」出来的，不是「事件」驱动的。
- `LatticePoster.tsx:285-295` 用弹簧动 `width` / `height`，`PanelShell.tsx:96-104` 的玻璃节点自己 `scale`。这两处一定触发布局与合成层重建 —— 不是曲线问题。

## 四、六刀

### 4.1 M2-20 帧的归属：被遮挡就停（0.5 天）

**动机**：iOS 的 `CADisplayLink` 由系统按可见性给，没人看的时候本来就不出帧。我们的三条 rAF 源全靠自己判断，而判断条件里没有「是否可见」。

**现状**：`paused` 只由「不在播放」与「后台歌词」决定（`src/components/visualizer/useVisualizerRendererModel.ts:175`）；`src/App.tsx:1907-1910` 的挂载锁只置 `true`、从不清回，于是墙盖住页面后可视化仍按满速跑。

**做法**（三处，不改渲染器内部）：

1. 由墙的覆盖矩形算一个 `isCovered`（`IntersectionObserver` + 覆盖面积比 > 0.98），作为 `paused` 的第三个输入，与现有两个条件取或。
2. `ShaderMount.requestRender` 与 `updateAudioResponse` 的消费端按 `paused` 短路，不排队、不读谱。
3. 挂载锁改成「进入时置 true、离场时置 false」，与第 1 条同一个来源，避免两套真值。

**验收**：稳态 rAF 从 964 次/秒 降到 ≤ 1.1 × 刷新率；TaskDuration 300 ms/s → ≤ 60 ms/s；墙体滚动的帧时 p95 不升（±5% 以内）；把墙收起后 200ms 内恢复出帧（不能醒不过来）。

**风险**：墙半透明时误判。判定用覆盖面积比，不用 `visibility` / `display` 探测 —— motion-audit 已经证明 `display:none` 与成本无关，那说明现有的可见性判断根本没被消费。

**落地**（2026-11-18，已实现）：第 1 条不用 `IntersectionObserver` —— 墙早就在报「实色档 + 缝不透明 = 完全盖住播放页」（`src/library/suites/bravais/bravaisLook.ts:95` 的 `occludesPlayerFor`，经持有者登记进 `useLibraryPlayerOcclusionStore`，卸载 / 换 suite 自动复位），直接把 `selectLibraryOccludesPlayer` 接成 `paused` 的第三个输入。第 2 条只在 Latent 的背景循环上补了「暂停缓动走完就放手、恢复时叫醒」（`PARK_AFTER_PAUSE_MS` = 1300ms）；其余风格 runtime 本来就按 `paused` 停自己的 ticker（pixi 的 `app.stop`、canvas 的 rAF 短路）。第 3 条**没做**：`src/App.tsx:1877` 的挂载锁是刻意的（卸载后重挂要重建 WebGL 上下文，400–670ms），改成「保持挂载、只暂停」—— 这样 964 帧/秒 的根因不靠卸载也能解决，而卸载正是那条注释明确禁止的。

### 4.2 M2-21 按下即反馈：把提交藏到合成器动画底下（1 天）

**动机**：iOS 的转场之所以「跟手」，是因为遮住重活的那层一直在合成器上。我们 2026-11-15 那版幕布（`99cdb109`：先压暗 100ms → 换内容 → 180ms 亮回来）思路是对的，**错在起手时机**：它和要盖住的那次提交在同一个 commit 里，所以反馈迟到，观感是「一顿 + 一闪」。第二版换成 `backdrop-filter` 后才彻底撤掉 —— 模糊要主线程重新采样，在那个年代的目标机器上从没稳定出现过。

**机制**：WAAPI 的 `opacity` 一旦提交，就在合成器线程按 vsync 推进。主线程随后卡 200ms，它照走。这是 render server 分离在 Electron 里唯一可用的等价物。

**做法**：

1. 磁贴点击入口目前只有 `onClick`（`BravaisTile.tsx:420` 的 `handleClick`），补一个只读意图的 `pointerdown`（不改点击语义，不吞事件）。
2. `pointerdown` 立即 `animate` 一层纯色 veil：底色 + 6–8% 黑，`duration` = 目标提交的最坏值 + 一帧，`fill: 'forwards'`，一次性，**不读任何 state**（读 state 就又回到主线程）。
3. 内容就位后 veil 反向淡出，与内容淡入共用同一条时钟，避免「先亮后出图」。
4. 换层入口在 `useAppViewStore.setView`（`src/stores/useAppViewStore.ts:142`）；veil 的起手放在调用方（点击处），不在 store 里 —— store 不知道手指。

**验收**：点击到首个视觉反馈 ≤ 16ms（两次 rAF 内）；提交期间 veil 的 opacity 采样单调且 `document.timeline.currentTime` 前进；生产口径进播放页 p95 从 50/42ms 降到 ≤ 35ms。

**否证条件**：如果 veil 播放期间合成器时间戳不前进（说明它没上合成器，仍在主线程上排队），整刀放弃，不要调参数硬凑。

**风险**：观感。压暗会盖住画面 200–300ms，用户此前对「压暗」的容忍度正好卡在这个量级。所以形态要拍板（见 §八）。

**落地**（2026-11-18，已实现）：`src/components/app/pressVeil.ts`，导出 `startPressVeil(origin)` / `endPressVeil()` / `cancelPressVeil()`；7.5% 黑、淡入 90ms、淡出 200ms、按下后位移 > 8px 或滚轮即退、`data-reduce-motion` 含 `lattice` 时整层不出现。接线在磁贴的 `pointerdown`（只读意图，不吞事件、不改点击语义）与聚焦卡右下角「进入」按钮；`FloatingPlayerControls` 的胶囊没接（它有长按开面板与拖动释放的语义，另开一刀）。第 3 条「与内容淡入共用时钟」**没做**：commit 什么时候结束对 veil 不可见，也不该去问 —— 现在是点击落地就开始退，200ms 的淡出自己盖住停顿。

### 4.3 M2-22 中断即接手：速度连续（1.5 天）

**动机**：iOS 的高频操作不顿，靠的不是快，是「打断时从当前速度和位置继续」。我们两处都是反例。

**做法 A（相机）**：`panTo` 现在把 `0.42s` 定长曲线从 0 重放（`useWallCameraPan.ts:56-68`），位置连续、速度归零。改成 spring：从当前 `cameraRef` 位置、以 `cameraRef` 上一帧的位移速度作初值（framer 的 `animate` 收 `velocity`，或直接换 `useSpring`）。`reducedMotion` 与 `instant` 两支保持 `applyCamera(target, true)` 不变。

**做法 B（翻牌）**：中断时不要 `cancel()` 回中性位。读当前计算值（`getComputedStyle(face).transform` 或 `face.getAnimations()[0].effect.getComputedTiming().progress`），从当前角度起新一段 WAAPI，目标取新方向。`fill` 仍用 `forwards`，让「还在转」的状态天然可见。

**顺带**：`wallPanMotion.ts` 的拖动惯性（`timeConstant` 280ms、`staleRelease` 80ms、`minSpeed` 40）与弹簧表收敛到 M2-25 的同一份词汇表，避免「松手」和「按键」两套手感。

**验收**：

- 连按 5 次方向键，采样相机位移速度，全程最低点 > 0.2 × 峰值，总位移单调不回头。
- 翻牌中途改目标：`rotation` 采样无回跳（相邻两帧差 > 90° 判为回跳，直接算失败）。
- 两处都不新增每帧 `getBoundingClientRect`（下限 3 次/帧的教训见 `bravaisCoverFlight.ts:31-54`）。

**落地**（2026-11-18，已实现）：做法 A 换了 spring（`CAMERA_SPRING` = 墙上重排同一组 300/34，阻尼比 ≈ 0.98），初速度取上一帧相机位移的 px/ms 在「到目标」方向上的投影，换算成每秒进度后夹在 ±8；超过 120ms 没有新采样就算不算数，手指接管（拖动 / 滚轮）时当场清零，免得松手后还带着拖动前的速度。做法 B 读的是 `getComputedStyle(face).transform` 反解出的角度（`atan2(-m13, m11)`）再起新一段 —— 不能直接拿矩阵当关键帧：`rotateY(90deg)` 的矩阵是奇异的，矩阵插值会整段退化成跳变。转出段被打断时把角度存进 `carriedRotationRef`，转进段被打断时现读现用（`inWasFlipRef` 区分翻牌与抬起 / 淡入）。

### 4.4 M2-23 手势即进度：交互式转场（2–3 天，待拍板）

**动机**：iOS 的 interactive transition 是「程序等手势决定」，而不是「手势等程序」。我们全仓有指针拖拽（墙 pan、胶囊珠子、推子），但没有任何手势驱动的页面级转场 —— 换层只有「点一下，然后等」。

**最小版范围**：只做「点磁贴 → 进集合页」这一条，不做全屏滑动返回，不动 ESC 阶梯（`resolveBackStep` 刚在 M2-05 收口）。

1. `pointerdown` 就把目标卡抬到 1.02、下一层以 0.06 预挂（与 M2-21 的 veil 同一个起手点）。
2. 位移超过 12px 进入 scrub，进度 = 位移 / 240px；低于阈值仍走点击。
3. 松手按末速决定 commit 或回弹；回弹 ≤ 80ms。
4. 降级面关掉（`reduceMotionLattice`）时退化成 M2-21 的普通 veil，不进入 scrub。

**为什么阈值是 12px 而不是 0**：磁贴上「点击=播放、长按=进」的语义已经定了（`BravaisTile.tsx:420` 与长按 hook），按下即进入 scrub 会和「点一下播放」打架。

**验收**：40% 处松手回弹 ≤ 80ms 且不闪；取消后回到原状态，`shown` 内容不变；键盘 `Enter` 路径与现在等价；`test/ui` 里磁贴点击的 90 条用例不因加 `pointerdown` 而变红。

**落地**（2026-11-19，最小版）：`src/library/suites/bravais/bravaisPressScrub.ts`，导出 `startPressScrub(element, origin, { onCommit, markDragged })`、`registerScrubPanRelease()`、`canScrubTile()`，常量全在文件顶部。第 1 条的「下一层以 0.06 预挂」**没做**：本仓的墙一次只渲染一层，换层是一次整层提交，既没有可预挂的下一层，也无法在不提交的前提下拿到目标层的条目表 —— 所以这一版是纯手势：按下即随进度抬起（`scale(1 + 0.02p)`）并加深压暗（7.5% → 17.5%），位移决定提交还是回退。第 2 条的 12px 之外还加了方向门：`|dy| ≥ 8` 且 `|dy| > 1.2|dx|` 才 engage —— 横向先动是拖墙，不是 scrub；engage 时调 `releasePan()`（`useWallPointerPan` 新增的 `releaseGesture`，由 `BravaisStage` 用模块级注册挂上）把这一次拖动从相机手里摘掉，否则两套手势会抢同一个指针。第 3 条的门槛是进度 0.35 或向下末速 > 0.6px/ms，收尾 tween 120ms、回弹 80ms，engage 过的松手一律 `markDragged()` 吞掉随后补发的 click（与 `didDragRef` 同一套）。第 4 条：`reducedMotion` 直接不进 scrub，veil 照旧。**已知缺口**：按下时看不到目标层，只有「卡抬起 + 压暗加深」—— 这是结构性限制，调参无解。

### 4.5 M2-24 首帧预取与预合成（1.5 天，实验刀）

**动机**：这是六刀里唯一「把成本挪到用户看见之前」的一条。现有证据已经把阴影、颗粒、封面飞行三项排除，剩下的是新层首帧本身。

**必须先做的事**：加一个 trace 标记，确认那 60–90ms 到底落在「首帧栅格化」还是「提交」。motion-audit §6.2 已经把 188.7ms 归给提交 —— 如果生产的 50ms 也是提交，那预取没有对象，这刀直接否证。**先量后改，不许先写预取再找证据。**

**做法（若确认是栅格化）**：`pointerdown` 或 hover 100ms 后，把下一层首屏 8–12 格的封面解码到 256 档并让容器离屏合成一次（`content-visibility: hidden` 的容器或 1×1 不可见画布）。不预取超过 12 格，不预取整墙（`BRAVAIS_OVERSCAN` 420 的教训：多挂 420 格反而更慢）。

**验收**：冷缓存首次进集合页 p95 从 60–90ms 降到 ≤ 45ms；内存增量 ≤ 30MB。

**否证条件**：改善 < 10%，或内存增量 > 30MB，或冷启动变慢 > 100ms —— 撤，并把结论写回 motion-audit 第七节。

**落地**（2026-11-19，只做了「可证的那一半」）：**没有做整页预取**。这里卡在两件事上 —— 目标层的条目表在 `openFrom()` 之前拿不到，而「悬停即扫墙预热」会为了 12 格去解码几十张，正是 `BRAVAIS_OVERSCAN` 420 反过来教过的错。所以这一版只做单卡预热：`BravaisTile` 在 hover 停留 100ms 或按下时，用既有原语 `prewarmWallPosterArtwork`（`src/components/wall/useWallPosterArtwork.ts:103`）按 `BRAVAIS_ALBUM_COVER_PX` 与 `BRAVAIS_ALBUM_MOSAIC_PX` 两档把这张封面解码进缓存 —— 它保证「按下去的那张」进层页时是热的。因此 §4.5 的验收（整页 p95 ≤ 45ms）**既未达成也未否证**：还要先做上面那条 trace 定位。要继续的话，落点是 `useBravaisInteractions` 的 `openFrom` 回调 —— 条目一到位就对首屏 8–12 格批量 `prewarm`，并同时打 trace 标记。

### 4.6 M2-25 动画词汇表与可暂停时间轴（1 天，收口）

**动机**：时长常量散在 `wallHandoff.ts`（150 / 210 / 420 / 780 / 180）、`wallLayer.ts`（620 / 180 / 500 / 900）、`capsuleTiming.ts`（1000 / 20000 / 500）、`settings/kit/motion.ts`（.12 / .22 / .3 / .48）、`useWallCameraPan.ts`（0.42）；阶段靠 `setTimeout` 串。设置窗已经有一份 `kitMotionTokens` 输出 CSS 变量的先例（`src/components/modal/settings/kit/motion.ts`），说明「一份词汇表」在本仓是可行且被验证过的。

**做法**：

1. 新建 `src/motion/tokens.ts`：时长、三条 ease、一张 spring 表（把 `WALL_REFLOW_SPRING`、`CAPSULE_LAYOUT_SPRING` 也收进来），并用 `motionTokens` 镜像成 `--mt-dur-*` / `--mt-ease-*` 给 CSS 用。
2. 新建一条 `timeline`（`speed` / `timeOffset` / `pause`），给「被遮挡时 speed=0」与「一次性排期」用 —— 这是 M2-20 的第二种实现方式，也是把 `setTimeout` 串换成显式阶段的地方。
3. 不动任何组件的动画实现，只把字面量换成引用。

**验收**：`src` 里动画时长的字面量从 N 处（先数一遍再写进提交说明）降到 tokens 定义处一处；`wallHandoff` 与 `wallLayer` 的阶段不再靠 `setTimeout` 隐式对齐；`data-reduce-motion` 六面仍各自可关。

**不做**：不重写 18 套可视化内部的动画（当第三方目录），不改 `visualizer/styleTransition/layerTransition.ts` 的层进出算法，只让它们读 tokens。

**落地（2026-11-19）**：

- `src/motion/tokens.ts`：`MOTION_MS`（30 个时长：按下 90/200/110/160、翻牌 150/210、接缝 160/240、降低动态 180、交接 18/420/400/1200/1600、墙 620/180/200/500/900、回流控件 140/240、胶囊 20/100/250、scrub 80/120、设置 kit 120/220/300/480）、`MOTION_EASE` 六条（含 `flipOut [0.55,0,0.9,0.45]`、`flipIn [0.2,0.7,0.25,1]`、`tilt [0.45,0,0.2,1]`）、`MOTION_SPRING` 两条（reflow 300/34、capsule 280/24/mass 1）、`seconds()`、`cubicBezierCss()`、`MOTION_CSS_VARIABLES` 与 `applyMotionCssVariables()`；`src/index.tsx` 在 `installGlobalVisualizerFrameRateLimiter()` 之后调用一次，早于首帧。
- `src/motion/timeline.ts`：`createTimeline()` → `{ at(ms, run), cancelAll, pause, resume, setSpeed, pending }`，`at()` 返回可单独取消的 `Stage`。实现是**虚拟毫秒 + 一个 `setTimeout`**（刻意不用 rAF：窗口最小化时 rAF 掉到 2 次/秒，而这些阶段必须在到点时兑现），每次 arm 取最近的一段，暂停期间不推进，变速按 `(now-last)*rate` 累加。`wallLayer.ts` 的两个 `setTimeout` 与两个 `cancel*` 已经换成它的两个 Stage；`flipPlan` / `wallHandoff` / `bravaisConstants` / `capsuleMetrics` / `wallReflowMotion` / `useWallCameraPan` / `pressVeil` / `bravaisPressScrub` / `settings/kit/motion` 只把字面量换成引用，行为未动。
- 单测两篇共 11 条：`test/unit/motion/timeline.test.ts`（5 条：按时间顺序而非书写顺序、阶段内再排下一段、单独取消不影响别的、暂停不前进且 resume 接着走、`setSpeed(2)` 快一倍而 `setSpeed(0)` 停死）；`test/unit/motion/tokens.test.ts`（6 条：时长是正整数毫秒且 `seconds()` 对得上、缓动的两个 x 落在 [0,1]（超了浏览器会静默丢弃这条 timing function）、CSS 镜像逐条 kebab 化且条数守恒、`applyMotionCssVariables` 一次写全、`Lattice.css` 的 `--mt-dur-wall-return-fade` 兜底值与 token 同数、两条弹簧的阻尼比落在 0.3–1.05）。
- **验收的诚实结论**：「降到 tokens 定义处一处」这句没做到，也不该按字面做。按 `.tmp/count-motion-literals.cjs` 的口径（排除 `src/components/visualizer`，数 `duration` / `setTimeout` / `*_MS =` / CSS 的 transition 与 animation 时间），UI 层改造前 **489 处 / 176 文件**，改造后 **465 处 / 170 文件** —— 只有 24 处真的跨面共用，剩下的是 CSS 里的就地手感（`remote.css` 42、`middleBar.css` 26、`capsule.css` 15、`index.css` 15、`bravaisAlbumPoster.css` 15 …）。把它们也搬进 tokens 只会让同一段 CSS 与 TS 两处对表，正是这一刀要消灭的东西。
- 保留的唯一 JS↔CSS 同数桥：`Lattice.css` 的返回淡入写成 `var(--mt-dur-wall-return-fade, 200ms)`，因为 `wallLayer.ts` 的 `WALL_FADE_SECONDS` 必须与它同拍（注释里本来就写着这一条）。若以后还要压 CSS 那一半，做法是把反复出现的 120/160/200/240 收成四档变量，而不是逐条命名。

## 五、不做清单

沿用 [motion-audit.md](motion-audit.md) 第七节的三条否证，**不要重新排队**：

1. 磁贴 75 张阴影分波（paint −21%，帧数持平，Layout +25%）。
2. 面板开合期换哑光玻璃（6/6 更慢，切 `backdrop-filter` 要重建合成层并重绘）。
3. `BRAVAIS_OVERSCAN` 420 → 160（用户否决：收益不大且伤体验）。

本次新增的边界：

4. 不引新依赖。framer-motion 已在，WAAPI 是浏览器自带。
5. 不改 18 套可视化内部（`src/components/visualizer/` 按第三方目录对待）。
6. 不动禁改区：书脊底部渐变与 `.mb-root.mb-spine` 的 `height/padding-bottom/overflow`，见 [seam-narrow-bar.md](../seam-narrow-bar.md)。
7. 不改 `productName`、不写用户文件（本计划产物只在内存与 `data/artifacts/`）。
8. 不做「布局动画免费」的尝试：`width` / `height` 在 React 里一定触发布局，只能改结构（`LatticePoster.tsx:285-295` 若要动，单独立项，不混进本计划）。
9. 不做系统级 ProMotion 模拟：自适应刷新率已有 M2-15 的相对上限（`budgetFpsForCap`），不再加第二套。

## 六、验收协议

- **两口径分开记**：dev 与生产必须分别记录，禁止拿 dev 数字汇报（dev 是生产的 3–8 倍，motion-baseline 的血泪）。
- **n ≥ 10 取中位**，丢弃前 3 次 warm-up；单次数字不进结论。
- **探针**：`folia-probes/ab-run.cjs`（A/B 两遍）、`ab-settle.cjs`（落定判定）、`bench-wall.cjs`（墙体帧时）、`album-flight.cjs`（换层）；预算对照走 `dev/perf/baseline/` 的 `preflight.mjs` / `compare.mjs` / `budget.mjs`。
- **十个陷阱**照 `electron-motion-perf`：最要命的两条是「窗口最小化时 rAF 掉到 2 次/秒而 `visibilityState` 仍是 visible」和「不要用与阻塞同一 commit 的幕布去证明幕布有效」。
- **否证条件先写进提交说明，跑完不改口径**。这一条是 motion-audit 三轮测量留下的唯一方法论：先定「什么算失败」，再看数。

## 七、与路线图的关系

- **为什么归 M2**：不改数据、不改播放链、不改存储，只改「看得见的时间」。M1 只剩 M1-11（跑基线 + 写盘打点），M3 是关键路径（M3-02 → M3-06），都不该塞这个。
- **为什么不占关键路径**：M3-02a 到 M3-06c 是主线约 10–11 个工作日；本计划建议放在并行位（W1 的 B 会话），或等 M2-04 / M2-05 之后。
- **顺序硬约束**：20 → 21 → 22 →（23 待拍板）→ 24；25 在 20 之后任意时刻，但必须在 22 之前落一半（弹簧表要给 22 用）。
- **与 M2-05 的交界**：M2-05 正在改播放页布局层；21 的 veil 只碰墙与换层入口，不改布局层。若并行，先落 20（只动可视化宿主与 `App.tsx` 的挂载锁），避免和布局层改动撞车。
- **与 M2-13 的交界**：胶囊的 `CAPSULE_LAYOUT_SPRING` 与展开/收起时序在 M2-25 里只做「收进 tokens」，不改数值；M2-13 剩 12 条真机验收不受影响。

## 八、待拍板三件

1. **幕布的形态**（影响 21）：纯色压暗 6–8%（推荐，最便宜、最像 iOS 的 `dimmingView`）／ 内容整体轻微上浮＋压暗 ／ 不做幕布只做预取。前两种的验收基线不同（第一种看合成器是否推进，第二种还要看内容位移是否与提交对齐）。
2. **手势转场是否做**（影响 23）：它给「点磁贴」加了一档「按下后可拖动、松手才决定」。点击播放不变、长按进页不变，但磁贴的按下态会从「无」变成「有」。不做的话，20 + 21 + 22 三刀 2 天内收口。
3. **预取的内存预算**（影响 24）：≤ 30MB 可接受吗？当前封面资产 240.2 MB / 1,573 首（≈153 KB/首），预取 12 格 256 档大约 +3–6MB，但要加上容器预热带来的合成层内存。
