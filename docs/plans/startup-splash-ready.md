# 启动遮罩：等落地页就绪再淡出（A1 + 统一走门）

> 2026-12-16。起因：冷启动时 `#app-splash` 的 F 动画看不见（React 挂载即隐藏），
> 进探索页还会闪一下「正在加载曲库」。目标：**F 动画完整播完后淡出，淡出时落地页已经是就绪画面**。
> 方案已定：**A1（保留动画到它自己的 600ms 结束）+ 统一走门（一个门决定何时隐藏，所有落地面各自报告就绪）**。

> **2026-12-18 修订（冷启动体验）**：原方案里 F 的 180ms 延迟 + 420ms 淡入本身成了「先白/黑屏几百毫秒，
> 再缓慢冒出 F」的来源，且主窗口在首帧绘制前就显示。现改为：
> 1. `index.html` 的 `.app-splash-inner` **不再淡入**（去掉 `opacity:0` 与 `app-splash-in` 延迟动画），
>    F 首帧即完整可见；淡出时 F 自己 `opacity→0 + scale(0.94)`（280ms）与 `#app-splash` 320ms 淡出叠成
>    「交替淡出淡入」切到已就绪的主页。`<script src="/runtime-config.js">` 从 `<head>` 移到 body 遮罩标记之后。
> 2. `src/index.tsx` 把 `import('./bootstrap')` 推迟到首帧绘制之后（双 rAF，400ms 兜底），
>    不再让 bootstrap 的整张依赖图挡住启动屏首绘。
> 3. `electron/main.cjs` 普通桌面启动用 `createWindow({ showImmediately: false })` 隐藏创建窗口，
>    在 `ready-to-show`（首帧已画出）才 `show()+focus()`，4s 兜底并打 `windowShowFallback`；
>    壁纸模式与 `FOLIA_SMOKE=1` 保持立即可见。窗口不再出现首帧前的白/黑空窗。
> 4. `SPLASH_MIN_VISIBLE_MS` 改为 0（2026-12-18 用户口径：主页一就绪不管 F 播到哪一步都直接淡入主页）；其余统一走门口径不变。
> 10§ 里的测试/验收口径不变；`splashHidden` 仍由 `hideAppSplash` 在 320ms 后打点。

## 0. 行为定义（先看这一页）

- **门槛**：同一个「门」同时看两件事——
  1. 最小可见时间：`SPLASH_MIN_VISIBLE_MS = 0`（不再等 F 动画；落地页就绪即淡出）。
  2. 落地页就绪：见 §3 的四种落地面口径（首页 / 探索墙 / 队列墙 / 播放页）。
- **淡出**：两道门槛都满足 → `hideAppSplash()` 加 `is-hiding`（320ms 淡出，`index.html:67-70`）→ 元素移除。
- **看门狗**：从遮罩解析起 `SPLASH_MAX_WAIT_MS = 8000ms` 仍未满足 → 强制淡出并打 `splashGateTimeout`，绝不把窗口永久盖住。
- **不动的东西**：`index.html` 的动画时长、`is-hiding` 过渡、`prefers-reduced-motion` 规则、`splash=0` / `splash=bare` 的既有语义、
  `Lattice` 的 loading 文案（非启动路径仍会用）。`prefers-reduced-motion: reduce` 时动画本来就被关掉（`index.html:343-354`），门槛 1 视为 0。

## 1. 现状事实（改之前先对齐）

| 事实 | 位置 |
| --- | --- |
| 遮罩 DOM 在 `index.html`，React 挂载后由 `AppSplashGate` 的 `useEffect(hideAppSplash, [])` 立刻隐藏（动画刚开始就被掐掉） | `index.html:379-388`、`src/components/AppSplashGate.tsx` |
| `hideAppSplash()` 只做加 class → 320ms 后移除 → 打 `splashHidden`；无其他调用者 | `src/utils/appSplash.ts` |
| 启动打点名字会被主进程注释与 perf 报告引用（`homeMounted`、`landingTimerFired`、`splashHidden`…） | `electron/main.cjs:6570`、`electron/startupTrace.cjs:4` |
| `splash=0`（壁纸窗口）在解析期直接移除遮罩；`splash=bare`（透明播放背景主窗）只去掉底色；`query remote=1` 是远程控制窗口，不挂主 App | `index.html:389-411`、`electron/main.cjs:5133-5136`、`src/utils/appSurface.ts` |
| 崩溃兜底 `AppCrashFallback` 不隐藏遮罩（App 渲染期抛错时 gate 的 effect 不会跑，遮罩会盖住崩溃页） | `src/bootstrap.tsx:63-96` |
| 启动落地面由 `resolveStartupLanding` 决定：`open_player_on_launch` → 播放页（或延迟换队列墙）；否则 `startupPage=explore` → 探索墙、`queue` → 队列墙、其余 → 首页；搜索 hash 强制首页 | `src/hooks/useAppNavigation.ts:97-161,286-353`、`src/stores/useAppViewStore.ts`（B1 初始态）、`src/library/search/searchRoute.ts:55` |
| 探索墙：`useDiscoverWall.loading = isOn && data === null && snapshotSections === null`；读库失败会被填成空墙（`setData(空)`，`loading` 也会变 false）；快照到货也可能先顶首屏 | `src/components/app/lattice/useDiscoverWall.ts:85-165,252-269` |
| 探索墙 loading 文案「正在加载曲库」也在这个 loading 分支 | `src/components/app/lattice/Lattice.tsx:111-127,392-407` |
| 首页墙由 `BravaisHome` 承载：挂载 effect 里 `takeBravaisHomeRowRequest()` 接收启动行请求并 `setLocalMusicState({activeRow})`；启动行请求目前带 600ms 延迟 | `src/library/suites/bravais/BravaisHome.tsx:79-87`、`src/hooks/useStartupPageLanding.ts:15-48`、`src/library/app/homeSectionRequest.ts` |
| 曲库首读入口：`useLocalLibrary.loadLocalSongs()`（`readLocalLibrary` → `applyLibraryRows`），启动时由 `useSessionRestoreController:65-73` 与 `usePlaybackUiEffects:29-30` 触发；无 loaded 信号 | `src/player/useLocalLibrary.ts:62-68` |
| 会话恢复没有「落定」信号：`restoreSession()` 多处提前 `return`（:114/:117/:121/:128/:148/:163/:178/:181/:186/:232），只有统一 `finally`（:242-246）；`canRestoreSession === false` 时整段 effect 直接返回（:76-78，App.tsx:750 第二窗口交接场景） | `src/components/app/playback/restore/useSessionRestoreController.ts` |
| 队列在 `:134 setPlayQueue(seededQueue)` 先上快照，读库重建后在 `:198-199 setPlayQueue(rememberedQueue)` 换成记录；deferred-lattice 由 `useAppNavigation:311-353` 订阅 `playQueue` 自动把 player 换成队列墙 | 同上、`src/hooks/useAppNavigation.ts` |
| 播放页没有独立「就绪」点：`PlayerPageLayout active={currentView==='player'}` 只做布局发布；视图切换由 `useAppViewStore.view` 驱动 | `src/components/app/player-page/PlayerPageLayout.tsx:23-53`、`src/App.tsx:2250-2270` |
| 探测侧 `dev/perf/app/probe.cjs` 用 MutationObserver 记录 `splash-hiding` / `splash-removed`（`'root-mounted' in marks && !splash`），不依赖具体隐藏时机 | `dev/perf/app/probe.cjs:150-200`、`dev/perf/app/README.md:251` |

## 2. 结构：一个门 + 信号总线（都无 React/无 store 依赖，可单测）

### 2.1 `src/services/startup/startupReadiness.ts`（新，纯模块）

模块级状态 + 订阅；snapshot 必须是 **稳定引用**（只有真变了才换对象，供 `useSyncExternalStore` 用）。

```ts
export type StartupSurface = 'home' | 'discover' | 'queue' | 'player';
export type StartupReadinessSnapshot = {
    surfaces: Record<StartupSurface, boolean>;
    libraryLoaded: boolean;        // 曲库首读完成（成功或失败都算）
    restoreQueueKnown: boolean;    // 恢复流程已给出「有没有队列」的结论
    restoreHasQueue: boolean;
    restoreSettled: boolean;       // restoreSession() 走到 finally（或整段被跳过）
    homeRowApplied: boolean;       // 首页已接收启动行请求（没有待办也算）
};

export const markStartupSurfaceReady = (surface: StartupSurface, detail?: string): void;
export const markStartupLibraryLoaded = (detail?: 'ok' | 'error'): void;
export const markStartupHomeRowApplied = (): void;
export const markStartupRestoreQueueDecided = (hasQueue: boolean): void; // 只认第一次
export const markStartupRestoreSettled = (detail?: string): void;        // 只认第一次
export const snapshotStartupReadiness = (): StartupReadinessSnapshot;
export const subscribeStartupReadiness = (listener: () => void): () => void;
export const resetStartupReadinessForTests = (): void;                    // 仅测试
```

- 每个 mark 都是幂等（第一次为准），值变化时通知；不变不通知。
- 可顺带 `markStartupOnce('startupReady.<name>', detail)` 把时间点写进启动时间线（见 §6）。

### 2.2 `src/services/startup/startupSplashGate.ts`（新，纯函数，可单测）

```ts
export type StartupSplashInputs = {
    openPlayerOnLaunch: boolean;
    playbackEntryView: PlaybackEntryView;
    isFmMode: boolean;
    startupPage: StartupPage;
    hasSearchRoute: boolean;
    restoreQueueKnown: boolean;
    restoreHasQueue: boolean;
    currentView: 'home' | 'lattice' | 'player';
};
export const resolveStartupSplashTarget = (inputs: StartupSplashInputs): StartupSurface | null; // null = 等恢复结论
export const isStartupSplashTargetReady = (target: StartupSurface, readiness: StartupReadinessSnapshot): boolean;
export const evaluateStartupSplash = (args: {
    target: StartupSurface | null;
    readiness: StartupReadinessSnapshot;
    elapsedMs: number;
    minVisibleMs: number;
    maxWaitMs: number;
}): 'wait' | 'ready' | 'timeout';
```

判定口径（与 App 自己的落地面严格同源）：

```
if (hasSearchRoute) target = 'home';
else if (isStartupLatticeDeferred({openPlayerOnLaunch, playbackEntryView, isFmMode})) {
    if (!restoreQueueKnown) return null;                 // 恢复结论出来前不猜
    if (restoreHasQueue || currentView === 'lattice') target = 'queue';  // App 已在队列到达时换墙
    else target = 'player';                              // 队列为空，useAppNavigation 留播放页
}
else {
    const landing = resolveStartupLanding({ openPlayerOnLaunch, playbackEntryView, isFmMode, queueLength: 0, startupPage });
    if (landing.view === 'player') target = 'player';
    else if (landing.view === 'lattice') target = landing.latticeSource === 'discover' ? 'discover' : 'queue';
    else target = 'home';
}
```

- 复用 `resolveStartupLanding` / `isStartupLatticeDeferred`（从 `src/hooks/useAppNavigation.ts` 导出中 import；若在意 hook→hook 依赖，可另做一个纯函数搬家提交把它们挪到 `src/services/startup/startupLanding.ts` 并让 `useAppNavigation` re-export，行为零变化）。
- `evaluateStartupSplash`：`elapsedMs >= maxWaitMs` → `'timeout'`；`target !== null && isStartupSplashTargetReady(...) && elapsedMs >= minVisibleMs` → `'ready'`；否则 `'wait'`。

## 3. 四种落地面的「就绪」口径与落点

| target | 就绪条件 | 由谁打点（改哪） |
| --- | --- | --- |
| `home` | 曲库首读完成 **且** 首页已接收启动行 **且** 首页墙已上屏（一次 `requestAnimationFrame` 之后） | 新信号 `libraryLoaded`：`src/player/useLocalLibrary.ts:62-68` 里 `applyLibraryRows(...)` 之后 `markStartupLibraryLoaded('ok')`；`catch` 里 `markStartupLibraryLoaded('error')`（读失败也不挂门）。行接收：`src/library/suites/bravais/BravaisHome.tsx:79-87` 挂载 effect 里，取完 `takeBravaisHomeRowRequest()` / `apply(initial)` 后调 `markStartupHomeRowApplied()`（`initial === null` 也调）。`surface.home`：`BravaisHome` 用 `useSyncExternalStore(subscribeStartupReadiness, snapshotStartupReadiness, snapshotStartupReadiness)` 订阅，`useEffect` 里当 `libraryLoaded && homeRowApplied` 时 `requestAnimationFrame(() => markStartupSurfaceReady('home'))`；依赖 `[libraryLoaded, homeRowApplied, localMusicState.activeRow]`。 |
| `discover` | `Lattice` 已挂载且 `discover.loading === false`（真库到货、快照顶首屏、或读库失败空墙，`useDiscoverWall.ts:118-125,265` 三种都会让 loading 变 false）且该帧已画出 | `src/components/app/lattice/Lattice.tsx`（`discover` 在 :112）：`useEffect(() => { if (!isDiscover || discover.loading) return; const f = requestAnimationFrame(() => markStartupSurfaceReady('discover')); return () => cancelAnimationFrame(f); }, [isDiscover, discover.loading, discover.sections.length]);` |
| `queue` | 恢复流程已给队列结论（`restoreQueueKnown`）**且** `Lattice` 已按当次 `queue` 渲染并上屏 | 同 `Lattice.tsx`：`const readiness = useSyncExternalStore(...)`，`useEffect(() => { if (isDiscover || !readiness.restoreQueueKnown) return; const f = requestAnimationFrame(() => markStartupSurfaceReady('queue')); return () => cancelAnimationFrame(f); }, [isDiscover, readiness.restoreQueueKnown, queue]);`（`queue` 是 Lattice 的 prop，重建后的队列换上来会重跑 effect → 在最终队列上打点）。 |
| `player` | `restoreSettled === true` **且** `view === 'player'` 的那一帧已画出（`surface.player`） | 打点在门里做（不碰播放页）：`useStartupSplashGate` 的 effect 观察 `view` 与 `restoreSettled`，两者都满足且未打过点时 `requestAnimationFrame(() => markStartupSurfaceReady('player'))`。播放页的主题/歌词恢复在 `restorePlaybackSourceForSong` 内（restoreSettled 之前），所以这一帧即带恢复内容的播放页。 |

`isStartupSplashTargetReady`：
- `home` = `libraryLoaded && homeRowApplied && surfaces.home`
- `discover` = `surfaces.discover`
- `queue` = `restoreQueueKnown && surfaces.queue`
- `player` = `restoreSettled && surfaces.player`

## 4. 会话恢复打点（`useSessionRestoreController.ts`）

在 `restoreSession()` 内、`try` 之前加局部状态：

```ts
let queueDecisionSent = false;
const emitQueueDecided = () => {
    if (queueDecisionSent) return;
    queueDecisionSent = true;
    markStartupRestoreQueueDecided(usePlaybackStore.getState().playQueue.length > 0);
};
let restoreOutcome = 'none';
```

- 在 `:197-199` 的 `else { setPlayQueue(rememberedQueue); }` 之后、`if (rewritten())` 两个分支都汇合处（`:200` 前后，`autoPlayOnLaunch` 之前）调 `emitQueueDecided()`——此时队列已到最终形态（重建后的 `rememberedQueue`，或用户替换的队列）。
- `finally`（`:242-246`）里：`emitQueueDecided()`（兜住所有提前 return 与无恢复路径，用当前 `playQueue.length > 0`）；`markStartupRestoreSettled(restoreOutcome)`（`restoreOutcome` 在 `try` 内按路径赋值，或至少给成功/失败两组；不要让 outcome 变量声明在 try 内导致 finally 看不到）。
- `if (!canRestoreSession) return;`（`:76-78`）之前：`emitQueueDecided()` + `markStartupRestoreSettled('skipped')`，否则第二窗口交接到手时会白等 8s 看门狗。
- 注意：`emitQueueDecided` 必须在 `setPlayQueue(...)` **之后**调用，保证订阅 `playQueue` 的 `useAppNavigation` deferred 升级已经同步把 `view` 切成 `lattice`（`useAppNavigation.ts:311-353`）。

## 5. 门本体与接线

### 5.1 `src/utils/appSplash.ts`（改）

- 新增常量并写注释配对 `index.html`：
  - `SPLASH_MIN_VISIBLE_MS = 0`（落地页就绪即淡出）
  - `SPLASH_MAX_WAIT_MS = 8000`
- 新增 `splashElapsedMs(): number`：读 `window.__FOLIA_SPLASH_START__`（见 §5.2）作起点；没有则退回 `0`/`performance.now()`。测试/无 DOM 环境返回 0。
- `hideAppSplash()` 加幂等守卫（`hideStarted` 模块变量；元素已不在时也安全），其余行为不变（加 `is-hiding` → `FADE_OUT_MS = 320` 移除 → `markStartupOnce('splashHidden')`）。

### 5.2 `index.html`（改，1 行）

- 在 `:389` 的 inline `<script>` 里（`var params = ...` 之前）记遮罩开始时间：
  `window.__FOLIA_SPLASH_START__ = performance.now();`
  （`splash=0` 提前 `remove` 的窗口里该值无人读取；`splash=bare` 也照常记。）

### 5.3 `src/hooks/useStartupSplashGate.ts`（新，React 薄壳）

```ts
export const useStartupSplashGate = ({ direct = false }: { direct?: boolean } = {}): void;
```

- `direct === true`（远程控制窗口）：`useEffect(() => hideAppSplash(), [])`，行为与改前一致。
- 否则：
  1. 首渲染用 ref 固化启动输入：`openPlayerOnLaunch`（`localStorage.getItem(OPEN_PLAYER_ON_LAUNCH_KEY) === 'true'`，把 `useAppNavigation.ts:53` 的常量导出复用）、`playbackEntryView`（`usePlaybackEntryViewStore.getState()`）、`isFmMode`（`usePlaybackStore.getState()`）、`startupPage = startupPageOf()`、`hasSearchRoute = parseSearchHash(window.location.hash) !== null`（`src/library/search/searchRoute.ts:55`）。
  2. 订阅：`useSyncExternalStore(subscribeStartupReadiness, snapshotStartupReadiness)`、`useAppViewStore(s => s.view)`（`currentView`）。
  3. 元素不存在（`splash=0` 已移除）→ 直接返回。
  4. 评估：`target = resolveStartupSplashTarget({...inputs, restoreQueueKnown, restoreHasQueue, currentView})`；`evaluateStartupSplash({ target, readiness, elapsedMs: splashElapsedMs(), minVisibleMs, maxWaitMs })`。`minVisibleMs` 在 `prefers-reduced-motion: reduce` 下取 0。
     注意 `resolveStartupSplashTarget` 在 `target === null` 与 `evaluate === 'wait'` 时还要检查「播放页打点」：`currentView === 'player' && readiness.restoreSettled && !readiness.surfaces.player` → rAF 里 `markStartupSurfaceReady('player')`（§3 表格）。
  5. 计时器：一个「到 minVisible」计时器（目标就绪但未到最早时间时预约）、一个「到 maxWait」看门狗计时器；`ready` → `markStartupOnce('splashGateReleased', target)` + `hideAppSplash()`；`timeout` → `markStartupOnce('splashGateTimeout', target ?? 'pending')` + `console.warn('[Startup] splash gate timed out', {...})` + `hideAppSplash()`。用 `releasedRef` 保证只放行一次；`useEffect` 清理清掉计时器/取消 rAF；effect 依赖覆盖所有输入（ready 快照、view）。
  6. 重渲染触发：ready 快照变化或 view 变化都会让 hook 重跑评估；计时器只按剩余时间设一次。

### 5.4 `src/components/AppSplashGate.tsx`（改）

```tsx
import { isMainAppSurface } from '../utils/appSurface';
export const AppSplashGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    useStartupSplashGate({ direct: !isMainAppSurface });
    return <>{children}</>;
};
```
（`isMainAppSurface === !isRemoteControlSurface`，见 `src/utils/appSurface.ts`；`splash=bare` 的主窗仍走门。）

### 5.5 `src/bootstrap.tsx`（改）

- `AppCrashFallback` 加 `React.useEffect(() => { hideAppSplash(); }, []);`（崩溃兜底也要把遮罩拿掉，别让它盖住错误页）。

### 5.6 `src/hooks/useStartupPageLanding.ts`（改）

- 删除 `LANDING_DELAY_MS` 与 `setTimeout`；effect 里立刻判定：
  ```ts
  const row = HOME_ROW_OF[startupPageOf()];
  if (row === undefined) return;
  if (useAppViewStore.getState().view !== 'home') return; // 播放页/墙不进首页行
  markStartupOnce('landingRequested');
  requestHomeSection(row);
  ```
  依赖顺序：`useAppNavigation()` 的挂载 effect 在 App 里先声明（App.tsx:617 一带）先于 `useStartupPageLanding()`（App.tsx:636），所以读到的是它 `replaceState`/`restoreHistoryState` 之后的值；`explore`/`queue` 的初始 view 本来就是 `lattice`（B1）。
- 标记名 `landingTimerFired` 改成 `landingRequested`（查一下报告/脚本有没有按旧名 grep，`electron/main.cjs:6570` 注释与 `electron/startupTrace.cjs:4` 注释同步更新）。

## 6. 启动打点（可选但建议，方便验收与 perf 对账）

新增（都走 `markStartupOnce`）：`startupReady.libraryLoaded`、`startupReady.homeRowApplied`、`startupReady.home`、`startupReady.discover`、`startupReady.queue`、`startupReady.player`、`startupReady.restoreQueue`、`startupReady.restoreSettled`、`splashGateReleased`（detail=target）、`splashGateTimeout`（detail=target 或 pending）。
`splashHidden` 保持原样（移除元素时）。`electron/main.cjs:6570` 的注释清单加一句。

## 7. 时序/竞态检查表（实现时逐条过）

1. **deferred-lattice**（`open_player_on_launch=true` + `playbackEntryView=lattice`）：初始 `view` 可能先是 `home` 再被 `useAppNavigation` 设成 `player`；队列到 `:134` 时订阅者把它同步换成 `lattice`。门在 `restoreQueueKnown` 之前 `target=null` 不放行；结论出来后 `queue`（或空队列→`player`）。`resolveStartupSplashTarget` 里 `currentView === 'lattice'` 就是兜这个同步升级路径。
2. **探索页启动**：`startupPage=explore` 且无搜索 hash → 初始即 `view=lattice`（B1）；`discover` 打点在 `loading=false` 之后，快照顶首屏也算（不会等整库读完）；用户看到淡出时墙已经有内容，「正在加载曲库」不会出现。
3. **`landing` 行是 0 且 `takeBravaisHomeRowRequest` 返回 `null`**：`homeRowApplied` 照打；`home` 仍要在 `libraryLoaded` 后由 `BravaisHome` 的 effect 打点。
4. **空库 / 读库失败**：`useLocalLibrary` catch 也打 `libraryLoaded`；`useDiscoverWall` 失败会 `setData(空)` → `loading=false`；墙显示空态而不是无限「正在加载曲库」。
5. **可还原快照歌曲已从库中删除**（`useSessionRestoreController:161-164`）：`replaceShownSong(null)` 后 `finally` 兜底发队列结论；门按 `currentView`/`restoreHasQueue` 走 `player` 或 `queue`，不挂死。
6. **第二窗口 playback handoff**（`canRestoreSession === false`，`App.tsx:750`）：恢复 effect 立即 `emitQueueDecided` + `markStartupRestoreSettled('skipped')`，不白等 8s。
7. **远程控制窗口**（`remote=1`）：`direct: !isMainAppSurface` → 挂载即隐藏，和改前一样。
8. **`splash=0`（壁纸）**：inline 脚本已删元素，hook 见元素不存在即返回（`hideAppSplash` 也安全）。
9. **`splash=bare`（透明主窗）**：元素在、无底色 → 走门；落地页就绪即淡出，无底色问题。
10. **`prefers-reduced-motion: reduce`**：`minVisibleMs=0`。
11. **StrictMode / dev 双调 effect**：所有 mark 幂等；`hideAppSplash` 幂等；计时器在 cleanup 清掉。
12. **首次启动的引导弹窗**（`useStartupExperienceGate`）：不影响门，弹窗渲染在 App 内、遮罩退场后可见。
13. **崩溃路径**：`AppCrashFallback` 自己 `hideAppSplash()`（ErrorBoundary 在 AppSplashGate 外，bootstrap.tsx:90-96）。
14. **搜索 hash 启动**：`target='home'`（useAppNavigation 对搜索 hash 强制 home，`useAppNavigation.ts:289-292`）；首页墙挂了即就绪；搜索-wall 若在首页内异步画出来不在本门口径内（可接受，见 §8）。

## 8. 边界与不做

- 不改 `Lattice`/`useDiscoverWall` 的加载逻辑与文案；不改首页加载时序本身（只把行请求提前）；不改恢复流程（只在既有路径上发信号）。
- 不改 `index.html` 的动画时间、`is-hiding` 过渡。
- dev/perf 的 `splashGone` 口径会变：以前 ≈ React 挂载，现在 = 内容就绪（≥600ms）+ 320ms 淡出。`dev/perf/app` 的 startup 基线与 `dev/perf/app/README.md:251` 的说明需在实施后补一句口径变化；旧报告数字不与新口径直接相减比较。
- `Lattice` 的加载文案保留（非启动路径：热切换、失败重读等还会用）。

## 9. 测试与验收

单测（纯函数优先，jsdom 可用、仓库没有 testing-library）：
1. `test/unit/services/startup/startupReadiness.test.ts`（新）：mark 幂等、snapshot 引用稳定、订阅只收到变化通知、`restoreQueueDecided` 只认第一次、`resetStartupReadinessForTests`。
2. `test/unit/services/startup/startupSplashGate.test.ts`（新）：
   - target 表：各 `startupPage`（folders/albums/artists/playlists/history/explore/queue）、`openPlayerOnLaunch`（player / 空队列 / deferred 队列非空 / deferred 队列空 / FM）、搜索 hash 覆盖、deferred 在 `restoreQueueKnown=false` 时返回 `null`。
   - ready 表：四种 target 的就绪条件（含 libraryLoaded false、restoreSettled false、restoreQueueKnown false 不得就绪）。
   - `evaluateStartupSplash`：未到 min 不 release；到 min 且 ready → ready；max 到 → timeout；min 与 max 的优先关系（timeout 优先于 wait；ready 在 max 之前）。
3. 受影响的既有单测：`test/unit/navigation/appNavigationHistory.test.ts`、`test/unit/navigation/homeSurfacePresentation.test.ts`、`test/unit/hooks/startupExperienceGate.test.ts`、`test/unit/electron/startupTrace.test.ts`（若依赖打点名/顺序则一并更新）。

只读/人工验收（遵守「未经允许不点 UI」；CDP 只读）：
- 用 `dev/perf/app` 的 probe（已记录 `splash-hiding` / `splash-removed`）或开窗读 `startup-trace.log`：确认顺序 `startupReady.*` → `splashGateReleased`（目标正确）→ `splashHidden`（约 +320ms）；且 `splashGateReleased` 时间 ≥ 启动后 600ms；探索页目标下 `splashGateReleased` 晚于 `startupReady.discover`，且隐藏后看不到「正在加载曲库」。
- 四种配置各验一次：`startupPage=explore`、`folders`（含 home 行正确）、`openPlayerOnLaunch` 开（播放页/队列墙两种 deferred）、`startupPage=queue` 空队列。
- `remote=1` 窗口：遮罩立即消失；`splash=0` 窗口：无遮罩；人为让某信号缺失（或把 `SPLASH_MAX_WAIT_MS` 临时调小）：8s 左右看门狗放行并打 `splashGateTimeout`。
- 崩溃兜底：渲染期抛错时错误页可见（遮罩已移除）。
- 门：`npm run typecheck`、上述相关测试、`npm run dedicatus`（不跑全量）。

## 10. 文件清单（预计 12 个源码 + 测试）

改：`index.html`、`src/utils/appSplash.ts`、`src/components/AppSplashGate.tsx`、`src/bootstrap.tsx`、`src/hooks/useStartupPageLanding.ts`、`src/hooks/useAppNavigation.ts`（导出常量/复用纯函数）、`src/player/useLocalLibrary.ts`、`src/components/app/lattice/Lattice.tsx`、`src/library/suites/bravais/BravaisHome.tsx`、`src/components/app/playback/restore/useSessionRestoreController.ts`、`electron/main.cjs`（仅注释）、`electron/startupTrace.cjs`（仅注释）。
新：`src/services/startup/startupReadiness.ts`、`src/services/startup/startupSplashGate.ts`、`src/hooks/useStartupSplashGate.ts`、两份单测。

> 若把 `resolveStartupLanding` 等纯函数搬到 `src/services/startup/startupLanding.ts`（推荐，避免门 hook 依赖 `useAppNavigation`），文件数会多 1 个；按仓规「文件数超过 15 先拆」，那次搬家可单独先提交（无行为变化），再提交门的接线。
