# Folia 壁纸模式

Folia 渲染为桌面歌词壁纸，窗口常驻桌面最底层。**本项目仅支持 Windows 壁纸模式**（Linux / macOS 路径已删除）：Windows 经 Rust helper 把窗口 `SetParent` 挂入 WorkerW 层。

壁纸模式共享设置键、渲染端门控与交互边界；窗口创建、尺寸处理与交互限制按 Windows 窗口系统适配。代码位于 `electron/`（主进程接线）、`electron/wallpaper/`（控制器与纯逻辑）、`packaging/windows/wallpaper-helper/`（helper 构建）与渲染端设置卡。

## 一、共享约定

### 1. 共享设置键与入口

store 中平台共享的持久化键：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `wallpaper_mode` | — | 壁纸模式开关；renderer 据此隐藏自绘标题栏等 |
| `wallpaper_entry_confirmed` | 关 | 第一次进入前确认是否已确认过。首次进入或托盘直进的首次记录后不再提示；renderer 与主进程各存一份，主进程据它决定托盘是否还要请求渲染端弹窗 |
| `wallpaper_forward_mouse` | 开 | 是否转发桌面鼠标输入（无 UI，变更即时生效） |
| `wallpaper_display` | `null` | 壁纸用哪一块显示器：`null`（或没有这个键）是自动，否则是 `{ id, bounds: { x, y, width, height }, label }` |

Windows 专属键见第二节。启动开关入口三处一致：托盘「壁纸模式」、设置里「应用 → 壁纸与桌面」页的那一行（`src/components/modal/settings/pages/WallpaperPage.tsx`）与命令面板 `settings-wallpaper-mode` / `desktop-toggle-wallpaper-mode`，统一由 `isWallpaperModeSupportedPlatform()` 门控（仅 `win32`）。

**进入前确认（仅首次）**：用户第一次进入壁纸模式时（设置卡片、命令面板、托盘）先弹一次确认（`useDesktopSettingsStore.handleToggleWallpaperMode` → `wallpaperEntryConfirmOpen` → `AppDialogs` 里的 `ConfirmDialog`），文案写明进入后的限制与托盘退出方式。确认进入（或托盘在渲染端不可用时直接进入）会写下 `wallpaper_entry_confirmed`，之后的进入直接生效、不再弹窗；托盘在主进程里读同一个键，已确认后不再经 `wallpaper-entry-requested`（`electron/wallpaper/wallpaperEntryRequest.cjs`）请求渲染端，也不为一次不会出现的对话框把窗口提到前面。取消不进入、不记已确认，下次仍会提示。退出不确认。启动恢复、崩溃重载、降级等程序性路径不经过确认（渲染端走 `setDesktopPreferenceSnapshot`，主进程直接读 `wallpaper_mode`）。

**选显示器**（规则在 `electron/wallpaper/wallpaperDisplay.cjs`，纯函数，不引 Electron）：

- 存的是 `wallpaper_display`。找这块屏：先按 Electron 的 display id，id 找不到（或 id 不可用）再按 bounds 完全相同；找不到就当没选，回到没有这个设置时的规则（「自动」）：Windows 跟主窗口所在的屏（见第二节）。
- 设置里「壁纸与桌面」页壁纸模式开关下面那一行（`src/components/modal/settings/pages/desktop/`）：接了不止一块屏时才画。画的是各块屏的实际排布（编号按从左到右、从上到下，不是系统设置里的编号），外加「自动」。壁纸模式关着时也能选，下次进入时用。托盘菜单也有同样的「壁纸显示器」子菜单。
- 页面和主进程之间三样（`preload.cjs` 里是 `getWallpaperDisplays` / `setWallpaperDisplay` / `onWallpaperDisplaysChanged`）：
  - `wallpaper-displays-get`（invoke）→ `{ displays: [{ id, label, bounds, scaleFactor, primary }], choice, chosenId, activeId }`。`chosenId` 是选中的那块在已接显示器里的 id（没选或没接着是 `null`），`activeId` 是壁纸现在在的那块、或者现在进入会去的那块。
  - `wallpaper-display-set`（invoke，参数是一个 display id 或 `null`）：主进程只认 id，bounds 和 label 取自己手里那块已接的屏；id 不在已接的屏里就什么都不改。存好之后立刻应用，返回同上的状态。
  - `wallpaper-displays-changed`（主进程 → 页面，内容同上）：显示器接上、拔掉、改了分辨率或排布，或者选的那一块变了。
- 壁纸模式开着时什么时候搬屏（`applyWallpaperDisplayChoice`）：
  - 设置里换了选择：按「现在进入壁纸模式会去哪块屏」算，和壁纸现在所在的屏不同就搬。选了一块屏就去那块；选「自动」：Windows 的自动规则是跟主窗口，壁纸开着时没有主窗口可跟，壁纸留在原地，下次进入时再按主窗口所在的屏定。
  - 显示器接上、拔掉、改了：只有选了屏、而且选的那块被拔掉（壁纸正在它上面）或者接回来时才搬（`shouldMoveWallpaper`）。没有选屏时显示器变化不搬窗口，和原来一样。
  - 怎么搬：走重建窗口那条路（`recreateMainWindowWithTransparencyMode`，新窗口先建在目标屏上，helper attach 时铺满窗口所在的屏；helper 没有改）。
- 搬一次屏，页面会重载一次（播放经 `requestWindowPlaybackHandoff` 交接），和开关壁纸模式一样。所以选的那块屏每断开一次、每接回一次，页面各重载一次。

### 2. 渲染端与命令门控

- 壁纸模式下自绘标题栏整体禁用：`usesCustomWindowChrome = isElectronWindow && !wallpaperMode`，窗口控制按钮、拖拽区、穿透开关都不渲染。
- 命令面板隐藏 `browser-fullscreen` 与 `desktop-toggle-main-window-always-on-top`（navigation 上下文 `isWallpaperMode` 门控）；主进程对应 IPC（minimize/maximize/fullscreen/close/always-on-top/overlay 预设）一律拒绝；壁纸窗口创建时带 `movable:false`。
- 三语文案（zh-CN / en / in）与本地存储契约快照（`storeContract.test.ts.snap`）随新键同步。
- Windows classic 桌面下透明背景窗口被拒绝并 toast（见第二节）。

### 3. 交互边界

- **键盘/IME 不可达**：壁纸模式下键盘一律不转发，退出或控制走托盘等入口。
- **鼠标转发统一经主进程 `webContents.sendInputEvent` 注入**：主进程把系统事件换算成窗口相对坐标后注入渲染端。直接给 Chromium 窗口投递窗口消息（如 PostMessage）会让 TrackMouseEvent 因真实光标位于桌面图标层而立刻回发 WM_MOUSELEAVE，hover 在每两条 move 之间被清空。
- **桌面点过滤**：只转发落在「裸桌面」上的事件；点在应用自己的窗口、任务栏或其他浮层上时不转发。

### 4. 会话恢复与退出清理

- **渲染崩溃原地 reload**：窗口几何与在 WorkerW/桌面层中的位置随 BrowserWindow 存活，controller/helper 不重启。
- **主动退出走优雅清理**：`before-quit` 同步还原系统状态（Windows 对 helper 走 `detach()` 而非 kill，避免桌面上残留最后一帧）。
- **连续失败自动降级**：启动/挂载失败达阈值后清除 `wallpaper_mode` 并还原为普通窗口，打断反复崩溃的循环；普通启动或稳定运行一段时间后清除失败计数。
- **区分主动退出与外部销毁**：`isAppQuitting` 区分关闭应用与被系统连带销毁，避免把外部销毁误判成关机直接退出整个应用。

## 二、Windows 壁纸模式

### 1. 架构

```
Electron 主进程 (main.cjs)，下面三个文件在 electron/wallpaper/
  ├─ windowsWallpaperTarget.cjs          目标显示器判定（设置里选的屏，没选就是主窗口所在屏）
  ├─ windowsWallpaperMouse.cjs           helper 物理坐标 → Chromium DIP → sendInputEvent
  └─ windowsWallpaperController.cjs      spawn/心跳看门狗/重挂调度/crash-loop breaker
       └─ folia-wallpaper-helper.exe     Rust 常驻进程（packaging/windows/wallpaper-helper/）
            ├─ attach.rs        WorkerW 双探测（classic + 24H2 raised）→ SetParent + 目标屏几何
            ├─ mouse_forward.rs Raw Input → JSONL 鼠标/滚轮事件（物理像素、前台过滤）
            └─ monitor.rs       WinEvent + TaskbarCreated → 自动重挂 / z 序守卫 / 心跳
```

不重启进程。开关模式时窗口被重建（进程不变），以套用壁纸模式专用窗口选项（`thickFrame:false` 等）；重建期间播放状态经 `requestWindowPlaybackHandoff` 交接。

### 2. helper 协议（`packaging/windows/wallpaper-helper/`）

- CLI：`attach --hwnd <n> [--forward-mouse] [--zguard]`（常驻）、`move --hwnd <n>`、`detach --hwnd <n>`、`refresh`（一次性，重应用当前壁纸）。stdin 收到 `detach`（或 EOF，防孤儿壁纸）先还原窗口再退出。未知选项直接报错退出，避免主进程拼错参数被静默忽略。
- stdout JSONL 事件（主进程 `parseHelperEventLine` 解析）：`attached{mode:"classic"|"raised"}` / `heartbeat`(5s) / `workerw-destroyed` / `explorer-restarted` / `reasserted` / `moved` / `detached` / `error{message, kind?}`。`kind:"window-destroyed"` 是结构化契约（Folia 窗口随 WorkerW 一并销毁、主进程必须重建），`message` 只给人读、主进程不得解析其文本。鼠标事件坐标为**物理屏幕像素**（helper 进程级 per-monitor DPI 感知，无坐标虚拟化）：`mousemove{x,y}`（WM_INPUT 直发，两条至少隔 4ms，被间隔或前台过滤压下的末位置由 16ms 定时器补发；Win11 上后台 RIDEV_INPUTSINK 收到的 Raw Input 实测被限在 125Hz，这就是壁纸模式 move 的上限）/ `mousedown` / `mouseup` / `mousewheel{x,y,deltaX,deltaY}`。
- 实现约束（来自上游踩坑）：
  - **`EnumWindows` 的 windows-rs `Result` 语义是反的**——回调返回 0 提前停止枚举会让 raw API 返回 FALSE、映射为 `Err`；探测结果必须以回调写入的指针为准，不得用 `is_ok()` 判定成败。Win10 classic 路径曾因此永远探测失败，且每次失败多发一次 0x052C，在桌面上堆积废弃 WorkerW。
  - **0x052C 只在 WorkerW 缺失时发送**——对已存在的 raised WorkerW 重发会让 Explorer 重建整个层级并连带销毁已挂入窗口（Seelen UI 陷阱修复）。classic 重探带 10×100ms 重试：WorkerW 创建在 Explorer 侧是异步的，单次立即重探在全新桌面上会竞态失败。
  - **鼠标注入必须走主进程 `sendInputEvent`**（见「交互边界」）；前台过滤（Lively `IsDesktop()`）：仅当 `GetForegroundWindow()` 是 Progman、持有 `SHELLDLL_DefView` 的图标层 WorkerW（classic 桌面点击落点）或壁纸 WorkerW 才上报；mousedown 与滚轮另要求光标下的顶层窗口是桌面（`WindowFromPoint` → `GA_ROOT`）——Raw Input 先于点击激活到达，从桌面点进别的窗口时前台仍是桌面，只看前台会把这次点击漏给壁纸。mousedown 只看光标下、不看前台：同样因为 Raw Input 先于激活，从别的窗口点到桌面那一下前台还不是桌面，加上前台条件会吞掉这一下，前台被常驻窗口占着时会吞掉每一下（#1042）。move 一律受前台过滤（别的窗口里拖拽不再平移壁纸）；只有补发的 mouseup 豁免，避免渲染端卡在按下状态。
  - **`SetParent` 不改变子窗口的父客户区坐标**——重挂后窗口的屏幕位置会平移到宿主 WorkerW 的原点，所以「窗口现在在哪块屏」在重挂后失去意义。目标屏必须在 `SetParent` 之前取，宿主也按该屏挑选（见主进程接入节）；这是多屏下壁纸只铺一块屏的根因。
  - **explorer 重启** = `TaskbarCreated` 广播 + `Shell_TrayWnd` PID 变化（DPI 变化也广播该消息，只有 PID 变化才算重启）。
  - **z 序守卫**：WinEvent `EVENT_OBJECT_REORDER` + 10s 低频重申，可关。
  - **滚轮转发为 Folia 自研**——上游三家均未实现（Lively 该路径被注释、electron-as-wallpaper 吞掉 HWHEEL）。delta ±120/notch，垂直轴直传。
- 许可：AGPL-3.0（Seelen UI 部分）、GPL-3.0（Lively 译码部分）、MIT（electron-as-wallpaper 骨架）；模块级归属见各文件头与 helper README。

### 3. 主进程接入（`electron/main.cjs` + `electron/wallpaper/windowsWallpaperController.cjs`）

- `resolveWallpaperHelperPath()`：`FOLIA_WALLPAPER_HELPER_PATH` 覆盖 → `resources/folia-wallpaper-helper.exe`；缺失时禁用壁纸模式并通知渲染端。
- 控制器状态机：spawn → 心跳看门狗（5s/15s 超时）→ 异常退出重挂（2s 退避）→ 连续 3 次失败降级（清 `wallpaper_mode`、原位还原普通窗口，不重启进程）。要点：**主动 detach 后的 helper 退出不得触发重挂**（否则关闭模式后新窗口被僵尸重挂拖回 WorkerW 层）；迟到 exit 事件以 `helperProcess === child` 判定归属（否则 kill+attach 竞态会在同一 hwnd 上挂两个 helper、鼠标双份注入）；`attach()` 在 `wallpaper_mode=false` 时拒绝启动；**从未 attached 的早夭/心跳挂死会话同样计入降级**（否则损坏的 helper 秒退会无限 2s respawn）；失败计数持久化 `wallpaper_windows_failure_count`，健康 60s 清零。
- `error.kind === "window-destroyed"` → 走窗口重建而非普通重挂；renderer 崩溃 → 原地 reload；窗口随 WorkerW 连带销毁时 `window-all-closed` 同样触发重建（`isAppQuitting` 区分）。helper 的鼠标转发注册失败是致命契约（发 error 后立即退出——其下方图标层使壁纸页收不到任何真实系统输入，无鼠标的壁纸页不可交互），反复失败由降级闩锁关闭壁纸模式。
- 显示器变化监听：`display-added` / `display-removed` / `display-metrics-changed` 都注册（200ms 合并），回调内判 `isWindowsWallpaperMode()`——不能挂在启动时的模式分支：Windows 开关模式不重启进程，运行时开启后监听必须仍在。
- **目标显示器（多屏）**：设置里选了一块屏、而且它接着，壁纸窗口就铺在那块屏上；没有选（自动）时铺在**主窗口所在的那块屏**上。判定顺序（`electron/wallpaper/windowsWallpaperTarget.cjs`）：① 设置里选的屏（`wallpaper_display`，接着才算；见一、1「选显示器」）→ ② 仍在的普通主窗口所在屏（覆盖「窗口最大化在副屏」——最大化不更新 `WINDOW_BOUNDS`）→ ③ 本会话已解析的目标屏（会话内粘性）→ ④ `WINDOW_BOUNDS`（壁纸几何从不写入它，见 `saveWindowState`，即「上次普通窗口位置」）→ ⑤ 主屏（无可用原点，或窗口几何与任何屏都不相交）。关闭壁纸模式时清空会话目标，下次开启重新推导。壁纸所在的屏被拔掉时分两种：选了屏的，主进程在显示器变化时重跑判定，把窗口重建到回落的那块屏上（壁纸窗口不算普通窗口，所以落在 ④ 或 ⑤），选的屏接回来再重建回去；没有选屏的，显示器变化只让 helper `move`（helper 铺满窗口此刻所在的、或离它最近的那块屏），会话目标要到下一次重建窗口时才重新推导。自动规则本身不需要 store 键：`WINDOW_BOUNDS` 就是记忆。
- **helper 选宿主 WorkerW（多屏关键）**：`SetParent` **保留子窗口的父客户区坐标**，所以窗口一旦被塞进某块屏的 WorkerW，就会视觉跳到那块屏上——之后任何「窗口在哪块屏」的查询都只会回答宿主屏，壁纸于是永远只铺那一块屏（初版单主屏时正好蒙对；24H2+ raised 桌面每块屏一个 WorkerW，选错宿主必然铺错屏）。因此 `attach_window` 在 `SetParent` **之前**取窗口所在显示器作为目标，并优先选择**覆盖该显示器的那个 WorkerW**（`EnumWindows` + Progman 子窗口枚举，排除承载 `SHELLDLL_DefView` 的图标层，按矩形覆盖率 ≥80% 匹配）；找不到匹配候选（例如 classic 桌面只有一个跨虚拟屏的 WorkerW）就回退原有的「classic sibling → raised Progman child」探测，此时一个宿主服务所有屏，几何换算照旧。几何重申一律以该目标屏的 `rcMonitor` 为准（`ScreenToClient(实际父窗口)` 换算）。
- 几何重申（`move` / attach 后）用 `GetAncestor(GA_PARENT)` 取父窗口（WorkerW）做 `ScreenToClient` 换算 monitor 原点——对 Folia 窗口自身换算只在「窗口位于父客户区 (0,0)」时碰巧正确，多屏虚拟屏原点非 (0,0) 时会挂错显示器。**因此已挂载窗口的几何只由 helper 负责**：显示器变化时主进程不 `setBounds`（对 WorkerW 的子窗口 setBounds 会被 Windows 按父客户区解释，等于把壁纸搬到宿主屏），只 spawn `move`；壁纸要换一块屏时（设置里换了选择，或者选的屏被拔掉、接回）不是挪窗口，而是整个重建窗口再 attach，让 helper 重新挑宿主。
- 开关路径：`scheduleWallpaperModeRelaunch`（300ms 合并）→ 重建窗口（含 handoff）；显示器变化（200ms 合并）→ 选的屏被拔掉或接回时重建窗口并重新 attach（含 handoff），其余只 spawn helper `move` 重设物理几何（`move` 不带显示器参数，helper 按窗口所在的屏铺）。
- 壁纸窗口创建约束：目标屏 bounds（全屏，含任务栏区域）、`thickFrame:false`、`resizable:false`、不可 click-through。
- 设置键：`wallpaper_mode`、`wallpaper_forward_mouse`（默认开）、`wallpaper_zguard`（默认开）。后两者无 UI，变更会 kill + 重 attach helper（窗口全程不脱层）。
- **透明背景 × 壁纸模式**：透明窗口（`WS_EX_LAYERED`）只有在 raised（Win11 24H2+）桌面能活过 `SetParent` 持续呈现；classic（Win10/早期 Win11）下重挂即黑屏。主进程持久化 `attached.mode`（`wallpaper_windows_attach_mode`，classic 为默认）：classic 下壁纸窗口一律按不透明构建、`setMainWindowTransparentMode(true)` 直接拒绝（`wallpaper-transparent-refused` 事件 + 渲染端 toast）。attach 上报的 mode 与当前窗口构建方式不一致时重建一次对齐。
- **退出清理**：`before-quit` 与窗口重建路径对 helper 走 `detach()` 而非 `killHelper()`——挂载状态下销毁窗口会在桌面残留最后一帧。helper detach 时 `InvalidateRect` WorkerW 兜底，最后一步 `refresh_desktop_wallpaper` 重刷壁纸：classic 的 0x052C WorkerW 层在窗口离开后不再绘制壁纸、只剩灰色空表面，必须显式触发 Explorer 重绘（个别 MSIX 环境可能让 Explorer 重建层级，此时已无挂载窗口、重建无害，故放清理顺序最后）。退出壁纸模式路径等 helper 的 `detached` 事件（500ms 兜底超时）再销毁旧 hwnd。降级闩锁等无优雅 detach 可走的路径由主进程 best-effort spawn 一次性 `refresh` 子命令兜底。
- 鼠标注入（`electron/wallpaper/windowsWallpaperMouse.cjs`）：helper 坐标是物理屏幕像素，主进程先用 `screen.screenToDipPoint` 转成 Chromium 的 DIP 空间再减窗口内容原点——两端都出自 Chromium 自己的映射，混合 DPI 下不再依赖「helper 虚拟化空间 == Electron DIP 空间」这个在异缩放多屏下不成立的假设。move/wheel 越界丢弃；mousedown 同样越界丢弃（壁纸只覆盖一块屏，点其它屏的桌面不该注入点击），mouseup 一律放行以免按住态卡死；clickCount 由主进程按 DIP 合成；拖拽期间为 move 附加 `leftbuttondown` modifier；滚轮 ~100px/notch，垂直轴直传。DPI：壁纸窗口必须 `thickFrame:false`（WS_THICKFRAME 会把客户区内缩一个边框宽）；helper 进程级 PMv2（`main.rs`），`reassert_geometry` 另有一次线程级重申。

### 4. 渲染端 / 构建

- 设置卡片 `WallpaperPage.tsx`（单开关 + 壁纸显示器行）；命令面板 `settings-wallpaper-mode` / `desktop-toggle-wallpaper-mode`（platform `'win'`）；三语文案。
- `npm run build:wallpaper-helper` → `build/folia-wallpaper-helper.exe`；electron-builder `win.extraResources` 单独打包；CI windows-latest 装 Rust + cargo 缓存。
- 前端构建必须在 `ELECTRON=true` 下运行（base 变 `./`），否则 file:// 加载 404。

### 5. 已知局限

1. 键盘/IME、右/中/侧键不转发。
2. z 序只能「最后调整者在上」，与 WE 的竞争靠低频守卫兜底。
3. 只创建一块壁纸窗口：壁纸只铺在目标屏上，其它显示器保持系统壁纸，点它们的桌面不转发给 Folia（属预期）。
4. 换屏在设置「壁纸与桌面」页里选（见一、1「选显示器」），壁纸模式开着也能换，换的时候窗口重建一次。选「自动」时目标屏仍只在**进入壁纸模式时**确定（壁纸窗口 `movable:false`，不可拖动）：要换屏需先退出壁纸模式、把窗口拖到目标屏再重新开启。
5. 目标屏判定依赖 Electron 的显示器几何，落地依赖 helper 选中该屏的 WorkerW 宿主；宿主匹配失败时回退到「唯一的 WorkerW + 窗口所在屏」，多屏异缩放布局下可能落到相邻屏（壁纸与窗口实际所在屏一致，属可接受偏差）。
6. 安全桌面/RDP 会话切换期间壁纸不可见属预期。

### 6. 参考来源

- **Seelen UI**（AGPL-3.0）@`b4708a1c1f`：attach 双探测、0x052C 陷阱修复、样式规范化。
- **Lively Wallpaper**（GPL-3.0）@`c1036feb`：前台过滤、输入转发行为基准、TaskbarCreated+PID 恢复。
- **electron-as-wallpaper**（MIT）@`4d76f1bf`：Raw Input Rust 骨架（已裁剪键盘/中侧键；滚轮转发为 Folia 自研补充）。
