# 播放页布局与小窗 / 桌面歌词（M2-05 / M2-06）规划

2026-11-18。M2-05 是「播放页没有布局层」，M2-06 是「小窗与桌面歌词只有半套」。两件事写在一份里，因为它们共用同一个前提：**播放页上到底谁占哪块地方**。四锚点没定（M2-05），小窗和桌面歌词就只能是「再开一块屏幕」的即兴发挥。

## 一、现状（只读核对过）

### 1.1 播放页没有布局层

`src/App.tsx` 在 `currentView === 'player'` 时手拼三样东西：

- `:2283` 一段 `data-testid="player-visual-surface"` 的绝对定位 div，里面是 `<SceneHost>`；
- `:2288` 用它当 `PlayerBottomBarLayoutContext.Provider` 的边界；
- `:2290` 之后是 `<AppOverlays>`，`:2326` 是条件挂载的 360px `<PlayerPanel>`。

也就是说：**没有任何组件声明「歌词区在哪、面板在哪、胶囊在哪」**。所有位置由各可视化样式自己写（语法上默认全屏），底部只靠 `usePlayerBottomBarBottomPx` 一层偏移把它们抬起来。

### 1.2 歌词只有下界，没有上界

全仓 `git grep "lyric-top|lyric-bottom|--lyric"` **0 命中**，即没有安全区变量。顶部空白由各样式自己做（有的留得多、有的少）；底部由 `src/hooks/usePlayerBottomBarBottomPx.ts` 的 `usePlayerSubtitleBottomPx` 按「控制条净空 + 胶囊高度」给，`timeline` 态已经会因 `usePlayerSubtitleYieldsToDock` 淡出。所以上下两边的口径一个是「各写各的」，一个是「统一管的」。

### 1.3 ESC 没有播放页这一级

只有 Bravais 有返回阶梯（`src/library/suites/bravais/BravaisStage.tsx:516` 的 `resolveBackStep`、`:528` 的调用）。播放页没有 `resolvePlayerEscapeStep`：命令面板、右侧面板各自处理 Esc，但「面板都关着时 Esc 该回哪」没有统一答案。

### 1.4 进度与音量

进度唯一在胶囊（含收起态那条细进度，HiFi 路线换 `HifiProgressRow`）；音量只有面板「控件」页与胶囊槽位的 `volume` 两处。**这两条其实已经成立**，M2-05 只需在开窗验收时确认没有再长出来，不需要动代码。

### 1.5 桌面歌词 = 主窗口的一次性预设

`electron/main.cjs:3042-3097`：

- `isDesktopLyricModeActive()` 把「点击穿透 + 置顶 + 透明播放背景 + 隐藏任务栏图标」四个开关的当前值当成「是否处于桌面歌词」；
- `setDesktopLyricMode(enabled)` 一次性把这四个开关打开 / 关掉，本身不存状态；
- 入口只有托盘（`:3151`）与「退出壁纸模式后进桌面歌词」（`:3073`，Linux 走 `FOLIA_PENDING_DESKTOP_LYRIC` + relaunch）；
- 渲染层**没有任何代码**读这个模式（`git grep -i desktoplyric -- src` 只命中 i18n 一条「将应用作为桌面歌词壁纸」的说明文字）。

### 1.6 小窗不存在，但「第二个窗口」的架子已经有一套

`src/utils/appSurface.ts` 按 URL 决定本窗口挂哪个根：`?obs=1` → `ObsBrowserSourceApp`，`?remote=1` → `RemoteControlApp`，其余 → `App`。主进程 `createRemoteControlWindow()`（`electron/main.cjs:4663`）已经实现了一个无边框透明置顶窗口：固定尺寸、可拖、可点击穿透、位置记忆（`getRestoredRemoteControlWindowPosition`）、按需改高（`setRemoteControlQueueExpansion`）、以及**播放状态的快照同步**（`sendRemoteControlSnapshot` / `withoutRemoteControlQueue`）。遥控窗不是小窗，但它把小窗要的底层能力先做完了。

## 二、M2-05：四锚点落地（1.5–2 天）

四锚点本身在 2026-11-16 已拍板（见 ROADMAP §4.11）。这里把它拆成可交付的刀。

| 刀 | 做什么 | 主要文件 | 估时 | 验收 |
|---|---|---|---|---|
| 05-a | 新建 `PlayerPageLayout`：声明歌词区、胶囊、侧板、顶部安全区四块；用 CSS 变量发布 `--player-safe-top`（96）与 `--player-safe-bottom`（胶囊高度 + 32），并在 `PlayerBottomBarLayoutContext` 里补上「当前胶囊高度」 | 新 `src/components/app/player-page/PlayerPageLayout.tsx`、`src/App.tsx`、`PlayerBottomBarLayoutContext.ts` | 0.5 天 | 播放页 DOM 里出现 `<PlayerPageLayout>`；两个变量在播放页内可读；非播放页不发布（首页/墙不受影响） |
| 05-b | `VisualizerSubtitleOverlay` 读这两个变量：上下都不越界；**只在播放页生效**（VisPlayground / Theme Park 预览保持现状） | `src/components/visualizer/VisualizerSubtitleOverlay.tsx` | 0.5 天 | 1080p / 1440×900 / 360 宽 / 320 宽四种尺寸下歌词不压胶囊、不顶到边；预览页不变 |
| 05-c | ESC 三级阶梯：新增 `resolvePlayerEscapeStep(state)`（照 `bravaisKeyboardModel.ts:63-84` 的写法），在全局 keydown 一处按 `view` 分派；① 命令面板 → 关；② 右侧面板 → 关；③ 退回来源（墙 / 首页） | 新 `src/components/app/player-page/playerEscape.ts`、全局快捷键入口 | 0.5 天 | 三级各自可退；从墙进播放页、ESC 回墙；从首页进、ESC 回首页；面板与命令面板不被抢 |
| 05-d | 唯一落点核对 + 宽窄验收：确认进度只在胶囊、音量只在两处；360 / 320 宽下四样不互相压 | 无新文件 | 0.5 天 | ROADMAP §4.11 的四条全部打勾 |

**不做**：不改各可视化样式自己的排版（只给边界）；不做小窗；不改 `timeline` 态的让位逻辑；不重写 `AppOverlays`。

## 三、M2-06：三个选项，先拍板

M2-06 原来是「小窗与桌面歌词」两件事，代码上它们是**两件不相干的东西**：桌面歌词是主窗口的开关组合（已能跑、无 UI），小窗是第二个窗口（完全没有）。所以先选走向：

| 选项 | 内容 | 复用什么 | 估时 | 风险 |
|---|---|---|---|---|
| **V1 收口桌面歌词**（推荐先做） | 设置「桌面」页加一组「桌面歌词」：显示当前状态、一键开关、与壁纸模式互斥的说明；托盘入口保留并跟随；再补一句「只显示歌词，其余界面隐藏」的预期说明 | 主进程 `setDesktopLyricMode`（已有）、`DesktopPage.tsx`、四语 i18n | 0.5–1 天 | 小：只加 UI 与状态同步，不新建窗口 |
| **V2 新建小窗** | 第二个窗口只画胶囊（封面 / 标题 / 进度 / 上一首下一首）+ 可选歌词行；无边框、置顶、可拖、位置记忆、跟随主窗口播放 | `?remote=1` 那套骨架（surface 判定、窗口创建、快照同步、位置记忆） | 2–3 天 | 中：播放状态同步要复用 bridge；窗口生命周期与「自动隐藏控件」要定规则；OBS 面不能受影响 |
| **V3 删掉桌面歌词** | 只留壁纸模式，托盘项与主进程预设一起删 | — | 0.25 天 | 小，但会拿走一个已经在用的功能 |

**推荐：先 V1，再决定 V2。** 理由：V1 半天到一天就能把「功能存在但用户看不见、也不知道它在哪」补上；V2 是真正的新窗口，工作量与风险都比 V1 大一个量级，适合等 M2-13 的 12 条真机验收与 M2-05 布局层都落定之后再做（那时小窗可以直接复用 `PlayerPageLayout` 发布的尺寸，而不是再猜一遍）。

若选 V2，拆四刀：

1. **surface 加一支**：`appSurface.ts` 增 `isMiniPlayerSurface`（`?mini=1`），`bootstrap.tsx` 挂 `MiniPlayerApp`——只读播放状态，不挂 `App`。
2. **窗口**：主进程照 `createRemoteControlWindow` 写 `createMiniPlayerWindow`（无边框、透明、置顶、可拖、记忆位置、尺寸 420×96 起）；托盘加「小窗」项。
3. **内容**：`mini/` 下只复用胶囊的 rest/expanded 两态（不引 timeline 板），歌词可选一行；不接命令面板。
4. **同步**：复用 `sendRemoteControlSnapshot` 的快照通道（或抽成通用的 `broadcastPlaybackSnapshot`），保证小窗与主窗口一致。

## 四、顺序与依赖

1. M2-05-a → 05-b（布局层先发布尺寸，歌词边界才有依据）。
2. M2-05-c 可并行（不依赖布局层）。
3. M2-06：若选 V1，随时可做，与 M2-05 无依赖；若选 V2，排在 M2-05 之后（复用其尺寸），并让开 M2-13 的真机验收窗口。
4. M2-13 的 12 条真机验收与 M2-05-d 一起做：同一轮开窗把「胶囊在四锚点里的表现」看掉。

## 五、验收清单（M2-05 + V1）

- 播放页 DOM 有 `<PlayerPageLayout>`，两个 CSS 变量在播放页可读、在首页不可读。
- 1080p / 1440×900 / 360 / 320 四种尺寸：歌词不压胶囊、不顶边；面板不压歌词。
- ESC：命令面板 → 关；面板 → 关；都没有 → 回来源；面包屑语义与 Bravais 一致。
- 进度只有胶囊一处（含收起态）；音量只有面板与胶囊槽位两处。
- 桌面歌词：设置页能看到当前状态、能一键开 / 关；关闭后四个开关回到开之前的组合；与壁纸模式互斥提示出现。
- 门禁：tsc、相关单测（`playerEscape` 全排列）、组件测、18 条真机项里的宽度与 ESC 两项。

## 六、风险

- `PlayerPageLayout` 一旦发布尺寸，各可视化样式的「默认全屏」假设会被第一次约束；**只约束歌词层、不动样式内部排版**是这条边界的底线，否则要改 18 套样式。
- 320 宽下四块地方（歌词、胶囊、面板、顶部工具）本身就可能放不下；验收里允许「面板改抽屉」，但要先量再定。
- 小窗若复用 remote 的快照通道，要确认「两个窗口同时存在」时不会互相覆盖播放状态；V2 的第 4 刀必须先写一条「双窗口同时改状态」的用例。


## 七、M2-06 执行版：V1（2026-11-18 拍板）

选了 V1：只收口桌面歌词，不新建窗口。下面的口径是拿 `electron/main.cjs:3042-3097` 的实际行为校对过的，与「恢复用户原来的开关组合」这个直觉**不一致**，实现与文案都按这里。

### 7.1 主进程的真实语义（改文案前必须知道）

- `isDesktopLyricModeActive()` 不是一个开关，而是**四个独立开关的当前值同时为真**：点击穿透 `mainWindowClickThroughEnabled` + 置顶 `mainWindowAlwaysOnTop` + 透明播放背景 + 跳过任务栏。
- `setDesktopLyricMode(true)` 把四项一次置真（先落置顶 / 跳任务栏 / 透明，最后才开点击穿透）；`setDesktopLyricMode(false)` 把**四项全部置回关**，不会恢复开启前的组合。注释原文：「The preset has no state of its own」。
- 壁纸模式优先：壁纸开着时 `setDesktopLyricMode(true)` 直接返回 `false`（静默无效）。托盘路径会自动先退壁纸再开（`enableDesktopLyricsLeavingWallpaperMode`，含 relaunch）；**设置页不走这条路**（见 7.3）。
- 开启后主窗口整窗点击穿透 ⇒ 设置页本身点不到。退出路径有两条，都已在代码里：标题栏右上角的解锁按钮（`AppShell.tsx:251` 的 `Lock`/`LockOpen`，悬停热区 `CLICK_THROUGH_UNLOCK_HOTSPOT` 会临时抬起穿透）与托盘的「桌面歌词」勾选项。

### 7.2 两刀

| 刀 | 做什么 | 估时 |
|---|---|---|
| V1-a 主进程状态与 IPC | 抽 `readDesktopLyricModeState()`（`{ active, wallpaperActive, supported }`）与 `applyDesktopLyricMode(enabled)`（包住现有 `setDesktopLyricMode`，返回 `{ applied, reason? }`）；新增 IPC `desktop-lyric-get-state` / `desktop-lyric-set`；任何一处改动后 `refreshTrayMenu()` 并广播 `desktop-lyric-changed`；托盘项的 click 也走同一个 helper；preload 暴露 `getDesktopLyricModeState` / `setDesktopLyricMode` / `onDesktopLyricModeChanged`，`src/types/electron.ts` 补类型 | 0.5 天 |
| V1-b 设置行与文案 | 设置 → 桌面 → 在「透明播放背景」之后加一行「桌面歌词」：`Row` + `Toggle` + `hint`；壁纸模式开着时 `disabled` 并给 `note`；已开启时 `disabled` 并给「用标题栏解锁按钮或托盘关闭」；`option(O, ...)` 进 `OPTIONS` 让设置搜索能找到；四语 i18n；组件测 `test/component/desktopLyricModeRow.spec.ts` | 0.5 天 |

### 7.3 已定口径

1. 行的位置在「透明播放背景」**之后**——透明背景是四个开关之一，先说预设、再说单项，顺读不歧义。
2. 文案必须说实话：「开启后：窗口置顶、跳过任务栏、播放背景透明、点击穿透；关闭时这四项都会被置回关。」
3. 壁纸模式开着时**只禁用、不自动退出**。自动退出会触发 relaunch，设置页里做这件事会打断操作；想自动切换的走托盘（现有行为）。
4. 不加入口确认弹窗：可逆、代价低，且托盘本来就没有。
5. 状态真相在主进程。渲染层已有的 `hideTaskbarIcon` / `transparentPlayerBackground` 只覆盖四项里的两项，置顶与点击穿透不在渲染层 store 里，所以**不要用渲染层的组合去推导 `active`**。
6. 平台：`window.electron` 存在即可用（三平台都支持），不做平台过滤；web 构建下整行不渲染。

### 7.4 验收

- 托盘勾选 ↔ 设置行复选框双向同步（任一处改动，另一处立刻反映）。
- 开启后：置顶、跳过任务栏、背景透明、点击穿透四项同时为真；标题栏解锁按钮可点，点后退出点击穿透（因此 `active` 变假）。
- 关闭后：四项全部为关（**不是**恢复开启前）。
- 壁纸模式开着时：行禁用并显示原因；托盘点「桌面歌词」仍按现有逻辑先退壁纸再开。
- 设置搜索能搜到「桌面歌词」；四语都无裸 key。
- 门禁：`tsc` 0、目标单测/组件测通过、`dedicatus` 新增 0、`check-offline` 0。