# 全仓动画盘点（2026-11-16）

范围：卡片墙、可视化宿主、播放页/面板/弹窗等共享动效。方法：三路只读代码审计（墙 / 可视化宿主 / 共享 hooks）+ 本机 CDP 实测。**只盘点，不改代码。**

## 一、结论

稳态路径是干净的：逐帧值不进 React、逐帧动画只走 transform/opacity、`will-change` 刻意不用、WebGL 上下文与纹理的卸载路径完备。真正在被浪费的地方集中在三类：

1. **被遮挡时仍在全速出帧**——墙盖住可视化之后它继续以刷新率渲染；
2. **一次性的挂载/栅格化尖峰**——换层、翻牌、封面飞行里的强制布局与预热；
3. **少数「每帧重测或重画」的特例**——封面量测、阴影过渡、每格 rAF 轮询。

## 二、实测（dev 构建，本机 241 Hz 屏，窗口 1230×1011，dpr 1.5）

| 场景 | 主线程 TaskDuration | ScriptDuration | rAF 回调 |
| --- | --- | --- | --- |
| 卡片墙稳态（**有歌在放**） | 300 ms/s（≈30% 单核） | 42 ms/s | **964 次/秒** |
| 同一状态，把可视化的宿主 `display:none` | 299 ms/s | 40 ms/s | — |
| 卡片墙稳态（无歌播放） | 0.2 ms/s | 0 ms/s | 0 |
| 进播放页（dev，无封顶） | — | — | 同上量级 |

rAF 归因（同一状态，按调度栈聚合，3 秒采样）：

| 每秒 | 调度点 |
| --- | --- |
| 482 | `ShaderMount.requestRender`（`@paper-design/shaders`，每帧 2 次） |
| 241 | `LatentBackground.updateAudioResponse`（`src/components/visualizer/backgrounds/latent/LatentBackground.tsx:172`） |
| 241 | `usePlaybackVisualizerBridge` 的 `schedule`/`tick`（`src/components/app/playback/bridges/usePlaybackVisualizerBridge.ts:247`） |

两条硬结论：

- 「`display:none` 后成本不变」说明**视觉上藏起来不等于停算**——要省必须接暂停，而不是隐藏或卸载（卸载另有 400–670 ms 重建代价）。
- 241 Hz 屏 + 无封顶 = 所有循环跑满刷新率。帧率封顶的默认值是 `'off'`：`parseVisualizerFrameRate`（`src/utils/frameRateLimiter.ts:33-40`）把 `null`/`'auto'` 都归 `'off'`，`installGlobalVisualizerFrameRateLimiter()`（`src/index.tsx:23`）于是直接不装。**这和上游逐字相同，不是本仓引入的回归**，但仍是一条随时可用的总闸：设成 120 就把上表三条循环的调用次数减半。

## 三、问题清单（按「收益 / 风险」排序）

### P0

**1. 被墙盖住后可视化仍全速出帧**（实测见上，964 rAF/s）
证据：`src/App.tsx:1907-1910` 的挂载锁只置 true 从不清回；`:2327` 只是让遮挡层盖住它；`:1911-1914` 被遮挡时只停 resize。`paused` 的唯一来源是「不在播放」或「后台歌词被持有」，与「被遮挡」无关（`src/components/visualizer/useVisualizerRendererModel.ts:175`）。
样式侧已完备：pixi ticker 暂停时只 `renderOnce()`（`createHanabiPixiRuntime.ts:203-233`）、machi（`createMachiRuntime.ts:696-698`）、nebbia（`createNebbiaRuntime.ts:345`）、`SoraBackground.tsx:156-169`、`VideoLayer.tsx:93-99`。
改法：把「被墙遮挡」接进已有的 `paused` 输入（淡出 0.62 s 结束后再暂停，回来先补一帧 `renderOnce`），**不要改回卸载**。

**2. 封面飞行每帧做强制同步布局**
`src/library/suites/bravais/bravaisCoverFlight.ts:31-54` 每帧在终点元素里插入 3 个探针 `<span>`、读 3 次 `getBoundingClientRect()`、再移除；`:305-307` 的 `target: () => measureQuad(cover)` 每帧调用；`:181-188` 的 `readCoverShadow` 每帧 `getComputedStyle(cover,'::before')` + `offsetWidth`。飞行 640 ms、回程 560 ms，正好叠在海报入场缩放与整墙移动上。
改法：探针常驻只在需要时读、或每 4 帧量一次；阴影改为飞行开始时读一次、由 `draw` 插值。

**3. 落定后 600 ms 的阴影/滤镜过渡**
`bravais.css:32-36` 的 `transition: box-shadow 600ms ease, filter 600ms ease`，`:673-678` 在 `[data-bravais-settling]` 期间把两者设为 none。settling 撤掉的那一刻，~50 张磁贴的阴影从 none 过渡回来，600 ms 内每帧逐张重画（paint，不是合成）。
改法：固定阴影放 `::after` 只动 opacity；或过渡缩到 150–200 ms；或干脆不「长回来」。

**4. 场景模式下的停靠机制完全失效**
`src/components/scenes/engine/visualizerPark.ts:11-37` 只拦截 `runtime.resize`，而唯一内建场景的 `frame` 返回 `{ frame, dispose }` 没有 `resize`；尺寸由 `threeStage.ts:58,61` 自建的 `ResizeObserver` + `ctx.quality.onChange` 处理，绕过 park。`isVisualizerParked()` 全仓无调用者（死导出）。
后果：被墙盖住或停靠期间任何窗口尺寸变化仍会重建全屏 drawing buffer 与 render target。

### P1

**5. 每张磁贴 90 帧 rAF 轮询封面失败表**：`src/library/suites/bravais/BravaisTile.tsx:288-300`，`coverUrl` 一变就轮询 90 帧；~50 张 ⇒ 1.5 s 内每帧 50 个额外回调，并让页面一直处于「有动画」状态。改法：让 `useWallPosterArtwork` 在解码失败时自己置失败态（返回 `{url, failed}`），磁贴删掉轮询。

**6. `BRAVAIS_OVERSCAN = 420` 让挂载磁贴约为所需的 2 倍**：`src/library/suites/bravais/bravaisConstants.ts:57,59`；1920×1080@scale0.76 时视口约 25 张、外扩后约 52 张，每次换层都多解一倍封面、多栅格化一倍磁贴。改法：降到 240–280；或屏外 overscan 区的磁贴不挂封面（进屏再取）。

**7. 整屏 WebGL 上叠 `filter: blur(24px)`**：`src/components/app/presentation/playerVisualizerBackdrop.ts:36-47` 应用到包含整个 SceneHost 的 div（首页/库界面露出墙时）。改法：让遮罩层自己做 `backdrop-filter`，或对静态快照模糊、降低半径。

**8. 面板展开时「玻璃节点自己被 scale」**：`src/components/panelTab/shell/PanelShell.tsx:96-104`（`initial {opacity:0, scale:0.92}` + 同节点 `backdrop-blur-[40px]`）——backdrop-filter 在元素坐标系里采样，scale 每帧变化 ⇒ 模糊核每帧重采样，持续 0.3 s。同类：`SongHeader.tsx:47-55` 封面动 `width/height/border-radius`、`PanelShell.tsx:127-129` tab body 动 `height`、`FloatingPlayerControls.tsx:806-838` 底部胶囊 `layout` 补间带 `backdrop-blur-xl`。

**9. 播放页卡片伸缩动 `width/height`**：`src/components/app/lattice/LatticePoster.tsx:285-295` 用弹簧补间 `width/height`（`wallReflowMotion.ts:14` 的 300/34 或 `:217` 的 360/24），同帧还叠 `scaleX/scaleY/rotateY`。改法：宽高一次到终值，只补间 x/y/scale（子节点已有反向缩放这套）。

**10. cinema 每秒 4 次窗口捕获 + PNG 编码**：`cinema/cinemaRuntime.ts:127-159`、`engine/surfaceSample.ts:38`（`SAMPLE_SECONDS = 0.25`）→ IPC `scene-screen-capture` → `capturePage(rect)` → `toPNG()` → 渲染端 `createImageBitmap`。改法：采样降到 beat 级或 0.5–1 s；改 `toBitmap()` 省 PNG 编码；窗口被遮挡/最小化时停采样。

### P2

11. 加载期每张空格各自跑无限呼吸动画：`bravaisCollection.css:571-580`（同相位，50 层合成层 → 提到世界层就 1–2 层）。
12. 常驻 `will-change` 3 处：`WallToolsQueueIsland.css:447`（合理）、`middleBar/middleBar.css:1900`、`:1978`（可收窄到 `data-spinning`）。
13. `placeSurfaces` 每帧重算矩阵字符串与线性查找：`SceneHost.tsx:218-236`（`quadToMatrix3d` 调两次、每次 16 个 `toFixed(9)` + `join`）。
14. cappella 气泡度量缓存无上限：`cappella/VisualizerCappella.tsx:55,154`、`cappellaBubbleMetrics.ts:66-78`（换歌时 clear，或改用仓内 `rememberBounded`）。
15. 歌词偏移预览每帧「写全部字渐变 → 读 offset」：`GlobalLyricOffsetPreview.tsx:90-135`（缓存 offset，渐变改 clip-path）。
16. 23 个样式 entry 与各自设置面板静态进主包：`visualizer/registry.tsx:15` 的 `import.meta.glob(..., { eager: true })` + 每个 entry 顶部静态 import 设置面板；只有 renderer 是 lazy。
17. `transition: all 0.3s`：`src/index.css:160`（`.theme-polaroid-card`）。
18. 进入场景建两套样式 runtime、其中一套随即销毁：`SceneHost.tsx:332` 与 `:339-343`、`pixi/pixiRuntimeHost.ts:139-149`。

## 四、已确认没问题（不用再怀疑）

- **逐帧 setState 不存在**：`src/stores/motionSignals.ts:5-15` 逐帧值以 MotionValue 存在 store 之外；`playerOverlayLayout.ts:51-54` 注释即设计（通知时去抖量测，不逐帧）；`usePlaybackVisualizerBridge.ts:182-186` 行号没变就不 set。
- **逐帧动画只走 transform/opacity**：翻牌/波次全走 WAAPI（`BravaisTile.tsx:170-237`），`useBravaisFrame.ts:76-180` 每帧只写 `style.transform`/`visibility`/dataset 并做数值去重。
- **墙上的 `will-change` 是刻意不加的**：`wall.css:81-91` 注释说明会把 Chromium 栅格 scale 钳到原生 scale，墙常驻 0.52–0.76 ⇒ 缩绘。
- **卸载路径完备**：`pixiRuntimeHost.ts:139-149`、`threeStage.ts:92-100`、`pixiDisplayResources.ts`（显式倒序 destroy）。
- **缩略图请求尺寸 × DPR 的乘法正确**，且解码完成前不换帧（`useWallPosterArtwork.ts:128-141`）。
- **设置窗动效刻意只用一条 transform 串、遮罩纯色无 blur**（`SettingsModal.tsx:575,580-590`）；底部胶囊形态切换走 `clip-path`（`bottomDock.css:104-116`）；紧凑档 layout 补间为 0（`FloatingPlayerControls.tsx:66`）。
- **中条形变没有高频 setState 或每帧布局读取**（`MiddleBarNav.tsx:14-15,84-114`、`RadialDial.tsx:95,111-132`）。
- **AnimatePresence 没有大量子节点**：全仓无 `staggerChildren`/`delayChildren`，抽查 top10 均为单元素子树。

## 五、建议的动手顺序

1. **P0-1 + P0-4**：把「被遮挡」接进 `paused`，顺手修好场景停靠。收益最大、可观测（964 rAF/s 应降到个位数），风险集中在回播放页的首帧。
2. **P0-2 + P0-3**：封面飞行的每帧量测与落定阴影过渡。都在开合专辑路径上。
3. **P1-5 + P1-6**：磁贴轮询与 overscan。纯局部改动，改完数一次 `document.querySelectorAll('.bravais-tile').length` 对账。
4. **P1-7 + P1-8 + P1-9**：blur 与布局动画，逐项 A/B。
5. 每次改动都在**打包版**复测（dev 与 prod 差 3–8 倍，`file://` 与 dev 的 IndexedDB 是两个库）。

验证工具：CDP 探针（`entry`/`esc`/`search` 三个场景 + rAF 归因 + `Performance.getMetrics`）。注意 `.tmp/` 与并行会话共用、会被清掉，探针应固化到 `tools/motion/`。

## 六、2026-11-16 复测：P0-2 / P0-3 都不是那一下的来源

上一节把「点开卡片」「从集合页回墙」那一下的最差帧归给了「封面飞行每帧量测」与「落定后 600 ms 阴影过渡」。这一轮把它们各自单独关掉再量，两个假设都不成立。

### 1. 封面飞行（P0-2）：关掉它，最差帧一动不动

探针 `entry-nofly.cjs` 在点击前往 `<html>` 上写 `data-reduce-motion="lattice"`（`reducedMotion()` 认这个值，飞行整体不发生，采样器确认 `.bravais-cover-flight` 出现 0 次），其余不变。dev、同一张卡、同一位置：

| 组合 | 最差帧（10 次或 6 次） | 中位 |
| --- | --- | --- |
| 改动前（每帧量测） | 318 / 258 / 199 / 190 / 214 / 209 / 208 / 204 / 210 / 200 ms | 208.5 |
| 采样器 + 阴影样式只读一次（已提交 `9abd1b7e7`） | 333 / 285 / 212 / 194 / 219 / 199 / 195 / 210 / 201 / 217 ms | 209.5 |
| **飞行完全关闭** | 200 / 204 / 208 / 207 / 191 / 195 ms | 202 |

结论：那 ~200 ms 与封面飞行无关。采样器改动仍保留，因为它把 640 ms 飞行里每帧 4 次强制布局读降成落定后每 150 ms 一次，但**不要声称它改善了手感**。

### 2. 落定后的阴影过渡（P0-3）：只占掉帧的一小部分

探针 `settle-shadow.cjs`：进文件夹再点返回，量回墙那一程（`data-bravais-settling` 撤掉后 ~52 张磁贴的 `box-shadow` 从 none 长回来）。A/B 用注入 `* { transition-property: transform, opacity !important }` 让阴影直接出现、其余过渡不变：

| 组合 | 最差帧（5 次） | >32 ms 帧数 |
| --- | --- | --- |
| 自然（600 ms 阴影过渡） | 262 / 183 / 196 / 204 / 200 ms | 5 / 5 / 6 / 6 / 5 |
| 阴影瞬间出现 | 242 / 225 / 196 / 179 / 149 ms | 3 / 2 / 2 / 6 / 1 |

结论：阴影过渡大约解释 10–20% 的掉帧，不是主体。主体是回墙这次的 React 提交。

### 3. 真正的来源：一次 React 提交

`trace-back.cjs`（进文件夹 → 点返回 → 采 1.6 s trace）在 dev 上测得：最长主线程任务 **213.6 ms**，其中单个 `react-dom_client.js` 的提交函数 **188.7 ms**，另有 `framer-motion` 的 `processBatch` 22.6 ms 与数次 scheduler 分片（22 / 16.5 / 15.9 / 15.7 ms）。

`entry-prof-files.cjs`（点卡片进播放页后 0.8 s，按文件聚合自身采样）在 dev 上：`react` 23.4%、`react-dom` 12.2%、`(program)` 25.9%、`createTask` 10.4%、`(idle)` 8.8%、`src/utils/fitSettledTitle.ts` 3.2%、`framer-motion` 1.8%。

生产构建（`vite build` + `electron .`，同一份曲库的 `file://` 侧）点卡片进播放页 8 次：最差帧 **58 / 71 / 121 / 63 / 78 / 65 / 87 / 67 ms**（中位 67）。同一动作 dev 中位 ~209 ms。即这 200–330 ms 里的大头是 dev 运行时（未压缩 React + jsxDEV + source map），生产版剩下 60–90 ms。

### 4. 一个会伪造数字的坑：窗口最小化

窗口最小化时 `document.visibilityState` 仍然是 `"visible"`、`document.hasFocus()` 仍然是 `true`，但 rAF 掉到 **2 次/秒**——所有帧间隔、TaskDuration 都会看起来像「卡死了」。这一轮我先被它骗了一次（量到 3 帧 / 1.8 s）。量之前先跑一次 1 秒 rAF 计数（应 ~241）或用 `IsIconic` 检查，必要时 `ShowWindowAsync(SW_RESTORE)` 把窗口还原。

### 5. 下一步该往哪打

按收益排序，都在「减少一次提交里的工作」，而不是继续调帧率或过渡：

1. `src/utils/fitSettledTitle.ts` 的 DOM 版 `fitTitle()`（`getBoundingClientRect` 二分）与 `readTitleMetrics()`（`getComputedStyle`）：换层时若每张卡都重算，就是 52 次强制布局。缓存「标题 + 宽度 + 字体 → 结果」。
2. `framer-motion` 的 `processBatch`：确认换层时是否对全部磁贴注册了 layout 动画；只对视口内的注册。
3. 磁贴的 `arePropsEqual`（`src/library/suites/bravais/BravaisTile.tsx:116`）逐项比引用；换层时投影会重建 `BravaisItem`，所以 memo 可能整片失效。若如此，改成按「key + 标题 + 封面 + 徽标 + 选中态」比较。

## 七、2026-11-16 晚：三条都试过了，全部否证

前面第六节之后，按「点开卡片那一下」和「面板开合」两条线各做了一次配对 A/B。方法是同一个实例、同一次开机、用 `git stash` 切换代码前后各测一轮，量之前强制把窗口拉回前台（否则 rAF 从 241/s 掉到 130/s，两段不同源）。工具在 `D:\Code Env\Dev\folia-probes\ab-run.cjs`（面板）与 `ab-settle.cjs`（磁贴阴影）。

### 1. 封面飞行（P0-2）：已单独提交，但只省了布局读，没省帧

改法与数据见第六节。结论不变：飞行期间每帧 4 次强制布局读确实去掉了（`step` 117–134 → 41–49 ms），但进播放页那一下的总成本没动。生产版飞行帧数从 6–8 升到 46–55、最差帧 173–234 → 33–46 ms，这一笔是真实的（提交 `85f8588e3`）。

### 2. 磁贴阴影按 6 波错开：paint 少了，帧没变好

原实现：换层时 75 张磁贴的 `box-shadow` 过渡同一帧起跑、各 600 ms（`bravais.css` 的 `.bravais-tile-face`）。改成 6 波 × 110 ms（`BRAVAIS_SETTLE_WAVES` / `BRAVAIS_SETTLE_WAVE_MS`，按 `slot.x + slot.y` 斜向分波，通过 `--bravais-settle-ms` / `--bravais-settle-delay` 下发）。

配对 A/B，每组 5 次，专辑一级页点同一张右侧专辑：

| 指标 | 分波 | 原版 |
| --- | --- | --- |
| 飞行帧数 | 24 / 19 / 25 / 24 / 25（中位 24） | 22 / 17 / 25 / 20 / 24（中位 22） |
| 飞行期最差帧 | 108 / 142 / 63 / 75 / 88 ms（中位 88） | 92 / 79 / 87 / 79 / 104 ms（中位 87） |
| Paint 合计 | 161 / 168.5 / 167 / 159 ms（中位 164） | 192.8 / 193.4 / 172.7 / 187.1 ms（中位 190） |
| Paint 次数 | 2,793 | 3,547 |
| Layout 次数 | 93.5 | 74.5 |
| JS 合计 | 646 ms | 637 ms |

结论：paint 少了两成（次数少 21%，耗时少 14%），**但飞行期帧数与原版持平、Layout 次数反而多了 25%**，用户看得到的那几帧没有改善。为这点收益多一个 prop、两个 CSS 变量和一段分波计算不值得，已 `git checkout` 回退。

### 3. 面板开合期间把 backdrop-blur 换成哑光玻璃：更慢

原实现：`.st-window` 带 `backdrop-blur-[40px] backdrop-saturate-[1.3]`，补间期间每帧重采样。改法是在常驻的 `.dock-companion--panel-surface` 上打 `data-tweening`（`onAnimationStart` 起身、`onAnimationComplete` 收、420 ms 定时兜底；离场元素拿不到新 props，所以标记必须挂在包装层而不是 `AnimatePresence` 里的 surface 上），补间期间 `backdrop-filter: none` + 更实的玻璃色 `--pn-glass-solid`。

配对 A/B，开/合各 3 次：

| 指标 | 哑光 | 原版 |
| --- | --- | --- |
| 打开最差帧 | 192 / 158 / 150 ms（中位 158） | 142 / 121 / 125 ms（中位 125） |
| 关闭最差帧 | 88 / 85 / 83 ms（中位 85） | 75 / 58 / 50 ms（中位 58） |
| 带 blur 的采样帧（打开） | 907/921、950/1022、942/1006 | 全部 |

结论：6 次开合全部更慢。在 Windows / D3D11 + `directComposite` 下，缩放补间中的 `backdrop-filter` 不是瓶颈，而**切换 `backdrop-filter` 本身要重建合成层并重绘一大片区域**，代价大于省下的重采样。已回退。

### 4. 现在的判断

三条机理上最可疑的都已实测否证。生产构建上剩下的可见成本是：开场最差一帧 100 ms（模块求值 + 首次提交）、进播放页中位 67 ms、专辑页 1.8 s 内 restyle 468 ms、偶发 33–63 ms 的单帧。再往下打只剩「减少一次提交里的工作」这一条路（第六节末尾三条），都属于几小时的活儿、收益以十几毫秒计。

建议：动画这一线收口，回到 `docs/ROADMAP.md` 的 M1/M2。
