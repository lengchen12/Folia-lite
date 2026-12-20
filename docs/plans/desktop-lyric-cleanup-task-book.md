# 任务书：移除旧桌面歌词模式、小窗更名桌面歌词、清理 macOS/Linux、壁纸入口与托盘退出（2026-12-19）

> 范围：仅 Windows。`dev` 开发，`main` 只在人明确说发版快照时动。
> 需求 d 原本要求「壁纸模式跳歌词可视化页、全屏、下沉壁纸层」，**已有实现，本任务不做**（用户 2026-12-19 明确删除）。
> 状态（2026-12-19）：已实现并合并入 `dev`（§A/B/D/E/F/G 与非冻结部分的 §C）。冻结文件
> （`electron/hifi/**`、`useHifiPlaybackBridge.ts` 等）里的 `darwin`/`linux` 分支按 §C
> 待授权未动。下文保留任务书原文与清单。

## 0. 需求对照

| # | 原始要求（2026-12-19） | 本任务落点 |
|---|---|---|
| a | 移除现有的「桌面歌词」模式；主窗口上的「锁」图标暂时保留 | §A（旧的「四窗口开关组合」模式整体删除）；锁图标由 §F 一并替换 |
| b | 把现有的「小窗播放器」所有相关文案改为「桌面歌词」 | §B（只改用户可见文案与帮助，不改内部标识符） |
| c | 本应用早已不维护 macOS 与 Linux，移除相关冗余 case / 代码 | §C（分平台清理；冻结文件另列确认） |
| d | 壁纸模式跳歌词可视化页并在当前/指定显示器全屏后下沉壁纸层 | **已有，删除，不做** |
| e | 壁纸模式下托盘右键菜单里应有可靠的退出模式 | §E（专用「退出壁纸模式」项 + 主进程单一退出路径） |
| f | 把 a 保留的「锁」icon 换成「壁纸」icon，作为壁纸模式的入口 | §F（同一位置与显隐逻辑，图标与行为换成进入壁纸模式） |
| g | 保留托盘里的「点击穿透」等四个窗口行为 | §G（透明播放背景 / 点击穿透 / 置顶 / 隐藏任务栏图标，加「重置窗口表现」全部保留） |

---

## A. 移除旧「桌面歌词」模式（四开关组合）

### 现状（证据）

旧「桌面歌词」没有独立设置键：它就是「点击穿透 + 置顶 + 透明播放背景 + 隐藏任务栏图标」四个独立开关同时为真的一种预设。相关代码：

- `electron/main.cjs:3201-3345`：`isDesktopLyricModeActive`、`setDesktopLyricMode`、`readDesktopLyricModeState`、`notifyDesktopLyricModeChanged`、`applyDesktopLyricMode`、`enableDesktopLyricsLeavingWallpaperMode`、开发态闸门 `FOLIA_ALLOW_DESKTOP_LYRIC_DEV` / `DESKTOP_LYRIC_DEV_REVERT_MS`；`FOLIA_PENDING_DESKTOP_LYRIC`（约 5603）。
- `electron/main.cjs:3397-3413`：托盘 `trayDesktopLyricMode` 复选项；托盘文案四语（zh-CN / zh-TW / en / in）在 2100/2138/2176/2214。
- `electron/main.cjs:6926-6939`：IPC `desktop-lyric-get-state` / `desktop-lyric-set`；`desktop-lyric-changed` 广播。
- `electron/preload.cjs:150-156`：`getDesktopLyricModeState` / `setDesktopLyricMode` / `onDesktopLyricModeChanged`。
- `src/vite-env.d.ts:424-441`、745-749：`ElectronDesktopLyricModeState` 等类型。
- `src/components/modal/settings/pages/desktop/DesktopLyricModeRow.tsx`（整文件，旧设置行与确认弹窗）。
- `src/components/modal/settings/pages/WallpaperPage.tsx:7,17-18,26,70`：DESKTOP 组、`desktopLyricMode` 选项、该行渲染。
- `src/i18n/locales/{zh-CN,en,in}.ts`：`options.desktopLyrics`、`options.desktopLyricMode*` 共 9+ 键（zh-CN.ts 约 2848-2856），以及 `options.desktopLyricModeDesc/ExitHint/ActiveNotice/WallpaperNotice/DevNotice/Confirm*`。
- `dev/dedicatus/ipcChannels.mjs:49-50`：IPC 登记；`dev/probes/desktopLyricModeRow.probe.tsx`、`test/component/desktopLyricModeRow.spec.ts`。
- `docs/CODEMAP.md:90`；`docs/plans/player-page-and-mini.md`、`docs/ROADMAP.md` 历史条目可不改或加注。

### 要做

- [ ] 删掉上述桌面歌词模式函数、开发态闸门与定时器、`FOLIA_PENDING_DESKTOP_LYRIC`、托盘项、IPC handler、preload 桥接、渲染端类型、设置行与 i18n 键。
- [ ] `resetMainWindowPresentation()` 不再调用 `setDesktopLyricMode(false)`，改为直接复位四个独立开关（关闭点击穿透/置顶/隐藏任务栏/透明播放背景，按原有「重置窗口表现」的结果保持一致），并补一条单测。
- [ ] 删除 `DesktopLyricModeRow.tsx`、probe、component spec，并从 dedicatus IPC 登记表移出两条；跑 `npm run dedicatus` 确认无残项。
- [ ] 四个独立开关本身**保留**（托盘与设置行为不变，见 §G）；`desktopLyricMode` 相关 i18n 文案与帮助页段落删除/改写（与 §B 一起处理）。
- [ ] 全仓 `git grep -i "desktopLyric\|desktop-lyric\|桌面歌词"` 只剩 §B 更名后的「桌面歌词」= 小窗窗口的文案，以及必要的注释/历史文档。

### 验收

- 设置「壁纸与桌面」页不再有旧「桌面歌词」一行/分组；托盘不再有旧「桌面歌词」勾选项。
- 托盘/设置里透明播放背景、点击穿透、置顶、隐藏任务栏图标仍可单独开关；「重置窗口表现」结果与改动前一致。
- typecheck 0、相关单测过、dedicatus 无新增基线项。

---

## B. 「小窗播放器」所有用户可见文案改为「桌面歌词」

### 现状（证据，`git grep "小窗\|迷你播放器"`）

- 主进程托盘与窗口标题：`electron/main.cjs:2093-2094,2131-2132,2169-2170,2207-2208`（`trayOpenRemote` / `trayUnlockRemote`，四套托盘文案：zh-CN / zh-TW / en / in）、`:2465` `REMOTE_CONTROL_WINDOW_TITLE = 'Folia Mini Player'`。
- 渲染端窗口标题：`src/components/remote/RemoteControlApp.tsx:42` `REMOTE_CONTROL_DOCUMENT_TITLE = 'Folia Mini Player'`。
- 设置/命令/文案：`src/i18n/locales/{zh-CN,en,in}.ts` 的 `remoteControl`、`remoteControlGroup`、`hideRemoteControl*`、`remoteControlClickThrough*`、`desktop-unlock-remote-control`、`desktop-toggle-remote-control` 等键（zh-CN 约 1069/1242/1455/2940-2949）；命令定义在 `src/components/command-palette/commands/navigationCommands.ts:51-53`、`settingsCommands.ts:320-322`。
- 帮助（内嵌进设置「帮助」页，`src/utils/help/tutorialContent.ts` 用 `?raw` 引入 `docs/help/*.md`）：`docs/help/01-start.md:28,31`、`03-playback.md:55,57`、`06-settings.md:38-39`、`07-advanced.md:65,67,69,71,127`、`docs/help/README.md:15`、`src/utils/help/tutorialContent.ts:65`。
- 不相关的「小窗」用法**不要改**：`electron/main.cjs:4341,4371`（窗口最大化还原注释）、`src/README.md:10`、`PlayerPageLayout.tsx:14`、可视化目录中的注释、`subtitleFontSizes.ts` 等。

### 要做

- [ ] 用户可见处统一改为「桌面歌词」：托盘「桌面歌词」「解锁桌面歌词」、窗口标题（建议 `Folia 桌面歌词` / `Folia Desktop Lyrics` 或等价三语，不保留 `Mini Player` 字样）、设置页组名/行名/说明/提示、命令面板两条命令的 title/description/keywords、相关 toast/确认文案、帮助页（把小窗/迷你播放器段落改写成「桌面歌词」，并删除旧桌面歌词模式的说明，改写后 `docs/help/07-advanced.md` 原来同时讲两者的段落只保留现在的小窗窗口）。
- [ ] 三份渲染端语言文件 `src/i18n/locales/{zh-CN,en,in}.ts` 与主进程托盘的四套文案（含 `zh-TW`）同步；占位符变量名不要改；新增 key 时更新 i18n 测试快照（如有）。
- [ ] **不改内部标识符与协议**：`remote` / `RemoteControl` / `remoteControlWindow` / `window.electron.remote*` / IPC channel / store key 一律不动，避免迁移。
- [ ] 全仓 grep `小窗播放器|迷你播放器|Mini Player` 应只剩内部标识符、历史文档（`docs/plans/*` 旧计划）与无关的「小窗」注释；`docs/help` 里为 0。

### 验收

- 托盘、设置「壁纸与桌面」页、命令面板、独立窗口标题、帮助正文中该功能全部称「桌面歌词」，无「小窗播放器 / 迷你播放器 / Mini Player」。
- 打开/关闭、点击穿透、解锁等行为与 `window.electron.remote*` IPC 不变。

---

## C. 移除 macOS / Linux 冗余代码

### 现状（证据）

- 主进程与子模块：`process.platform` 约 102 处（main.cjs 约 70 处）；平台专属文件：`electron/linuxPasswordStore.cjs`、`electron/linuxVulkan.cjs`、`electron/macDockMenu.cjs`、`electron/nativeTrafficLights.cjs`、`electron/wallpaper/macWallpaperController.cjs`、`macDesktopClickGuard.cjs`、`macWallpaperHitPanels.cjs`；`packaging/macos/**`。
- 主进程 `darwin`/`linux` 分支已知落点：mac 壁纸会话（`enterMacWallpaperMode` / `exitMacWallpaperMode` / `applyMacWallpaperPosture` / Dock 自动隐藏 / tap / hit panels / 授权）、`app.dock`、mac 托盘/Dock 菜单、`open -a`/`activate`、Linux 壁纸 `windowtolayer` 历史、`linuxPasswordStore`（safeStorage fallback）、`linuxVulkan`、`hifiMpris`、`pipewireProbe`、`voiceInputPause`、`mpvSession`/`hifiIpc`/`gpuPreference` 的 platform 参数、`FOLIA_*` 平台环境变量等（逐处确认）。
- 渲染端平台引用（`git grep -n "window.electron?.platform\|=== 'darwin'\|=== 'linux'\|IS_MAC\|IS_LINUX" -- src`）：
  - `src/components/WindowControls.tsx:27`（isMac）
  - `src/components/app/AppShell.tsx:229,258`（darwin top-1）及样式/`useNativeTrafficLights`（`src/hooks/useNativeTrafficLights.ts`）
  - `src/hooks/useElectronWindowChrome.ts:105`（darwin）
  - `src/components/modal/settings/pages/WallpaperPage.tsx:29-35`（IS_MAC、HAS_WALLPAPER_MODE、MAC_ONLY、DESKTOP 组由 §A 删除）
  - `src/components/modal/settings/pages/desktop/wallpaperDisplays.ts:20`（win32/darwin/linux+x11）
  - `src/components/modal/settings/pages/DesktopPage.tsx:36-40,85-90`（IS_MAC、MAC_ONLY）
  - `src/components/audio-workspace/sections/OutputSection.tsx:19`、`hifi/HifiEngineGroup.tsx:19`、`HifiOutputGroup.tsx:23`（IS_LINUX）
  - `src/components/hifi/hifiSignalText.ts:86,96,378`、`useHifiMediaSessionKeepAlive.ts:57`、`useHifiOutputProbe.ts:22,35`、`useHifiPlaybackBridge.ts:86`、`useHifiSignalPath.ts:46`
  - `src/components/command-palette/globalShortcuts/globalShortcutRules.ts:342`（linux 保留键）
  - `src/utils/glowBlurQuantize.ts:25`（linux）
  - `src/App.tsx`、`src/components/remote/*` 中可能还有；功能调整后用 grep 清零核对。
- 单测/工具：`test/unit/electron/{linuxPasswordStore,linuxVulkan,macDesktopClickGuard,macDockMenu,macWallpaperController,macWallpaperHitPanels}.test.ts`、`dev/perf/darwin.mjs`、`darwinSampler.mjs`、快照 `local-library-linux.png`（如仅测试素材，确认后删）。
- 文档：`docs/wallpaper-mode.md` 的 macOS 与 Linux 两章、`docs/help`、`README.md` 的 mac/linux 说明。
- 打包：`package.json:21-23` 只打 `--win --x64`，配置在 `packaging/portable/electron-builder.json`；`packaging/macos/**` 可整体删除；`packaging/windows/**` 保留。

### 要做

- [ ] **先出清单再删**：按目录逐项判断「win32 永不命中」的 `darwin`/`linux` 分支；删除永不命中的分支、平台 helper 文件、mac 专属 IPC/设置键/文案/类型/测试/探针/构建脚本。
- [ ] 渲染层化简为只考虑 Windows（及非 Electron 网页兜底如仍需要）：`resolveWindowCornerRadius` 简化为 `8px`；去掉 `isMac`/`IS_MAC`/`IS_LINUX`/mac 红绿灯/`top-1` 分支/Linux 探针/Linux 文案/capture。保留「没有 electron 时」的网页兜底（测试/网页运行需要）。
- [ ] 主进程：删除 mac 壁纸整条路径与 Dock/tap/panels、Linux 密码存储/Vulkan/壁纸分支；`isWallpaperModeSupportedPlatform()` 只含 `win32`；删除/折叠 `relaunchForWallpaperModeChange` 的 darwin/linux 分支（Windows 的 `windowsWallpaper` detach + 重建路径原样保留）；删 `packaging/macos/**`。
- [ ] 删除平台专属测试与 perf 工具；纯函数测试若用 `darwin`/`linux` 作参数，随函数删除或改为 win32，不能留下测不到的分支。
- [ ] i18n 删除 mac/linux 专属键与帮助文档中的 mac/linux 说明；`docs/wallpaper-mode.md` 重写为仅 Windows（删除三、四两章与平台对照表，保留共享约定与 Windows 章节）。
- [ ] 保留：`koffi` 依赖（`electron/acoustics/phonon.cjs:145`、`electron/analysis/mnn.cjs:52` 在 Windows 也是可选能力，不能删依赖）；第三方可视化目录不动；Windows 的 gpuPreference/mpv/hifi 行为不变。

### 冻结 / 待确认

- [ ] 触及冻结文件（`electron/hifi/**`、`useHifiPlaybackBridge.ts`、`signalPath.ts` 等，见 AGENTS.md「音质 / 独占输出链路」）的平台分支：按规矩需人确认，且在 `feat/hifi-*` 分支上做；若只删 `platform === 'darwin'|'linux'` 的非 Windows 分支、Windows 路径逐行等价，需向人明确说明并得到允许；否则先只改非冻结文件并在清单里列「待授权」。
- [ ] `storeContract.test.ts.snap` 若因删 mac 专属设置键变化：确认删键对老用户安全（多出的旧键不影响），更新快照并在提交说明写清。
- [ ] `src/components/visualizer/**` 为第三方目录，不做平台清理。

### 验收

- 全仓 `git grep -n "darwin\|linux\|macOS\|Mac lo\|AppImage\|dmg"` 剩余仅为可解释项（Windows helper 里引用第三方许可、内部文案等），且在交付说明里逐条列出。
- typecheck 0；相关单测；`npm run dedicatus` 新问题 0；`node tools/check-offline.mjs` 0；`npm run lint` 新问题 0。
- Windows 打包（`npm run build:electron`）与开窗冒烟正常。

---

## E. 壁纸模式下托盘里「可靠的退出模式」

### 现状（证据）

- 托盘现有壁纸项是复选框 `locale.trayToggleWallpaperMode`（`electron/main.cjs:3414-3444`），点击时若进入且未确认首次 → 请求渲染端确认；退出直接 `store.set('wallpaper_mode', false)` + `refreshTrayMenu()` + `scheduleWallpaperModeRelaunch(false)`。支持平台判断 `isWallpaperModeSupportedPlatform()` 在 `electron/main.cjs:478`。
- Windows 退出路径：`scheduleWallpaperModeRelaunch`（约 759-793，300ms 防抖 + generation）→ `relaunchForWallpaperModeChange(false, generation)`（约 654-753）：`await requestWindowPlaybackHandoff()`（4409，有超时）→ `windowsWallpaper.detach(...)`（500ms 兜底）→ `windowsWallpaperTarget.clear()` → `recreateMainWindowWithTransparencyMode(isTransparentPlayerBackgroundEnabled(), handoff)`。
- 相关约束：壁纸模式下自绘标题栏不渲染；托盘是控制入口；窗口可能随 WorkerW 被销毁并由 `window-all-closed`/`window-destroyed` 重建；helper 可能异常退出/降级（控制器会把 `wallpaper_mode` 清掉并还原普通窗口）。

### 要做

- [ ] 在托盘菜单加**显式**「退出壁纸模式」项（四套托盘文案 `trayExitWallpaperMode`：zh-CN / zh-TW / en / in），仅 `isWallpaperModeEnabled()` 时出现（放在壁纸模式项相邻位置，仅 `!hasMainWindow` 也保持可用，不依赖渲染端存活）；点击走同一个主进程 `exitWallpaperMode()`。
- [ ] 抽出主进程单一退出函数（或复用并加固现有退出路径）并保证：
  - 清理 `wallpaper_mode`（与相关失效标志/计时器、generation 递增），幂等（重复点击/退出中途再次点击安全）；
  - 立即 `refreshTrayMenu()` 反映状态；
  - 发播放交接 `requestWindowPlaybackHandoff`（有超时，绝不能因渲染端无响应卡死退出）；超时/失败时仍继续；
  - Windows：helper `detach`（有兜底超时）、清显示器目标、重建并显示普通主窗口（主窗口已被销毁时同样能重建）；失败降级为清键 + 普通窗口；
  - 退出后主窗口正常显示、可聚焦、播放按 handoff 尽量接续。
- [ ] 进入壁纸模式的首次确认逻辑保留（仅进入路径）；退出路径不弹确认；`wallpaper_display` 的用户选择不清（下次进入仍沿用）。
- [ ] 托盘仍保留壁纸复选框（进入/状态展示）或明确改为「进入/退出」两项，二者行为一致、不出现两个都能点却状态不一致的情况；菜单勾选状态与 `isWallpaperModeEnabled()` 同步。
- [ ] 补主进程单测（退出路径幂等、窗口销毁/无渲染响应/helper detach 超时仍能退出、清键与重建调用），需要 mock Electron。

### 验收（Windows）

- 壁纸模式中，主窗口被点击穿透/隐藏/渲染端卡死/崩后，托盘右键「退出壁纸模式」必能回到普通窗口，退出应用与窗口控制正常；重复点击不损坏状态。
- 壁纸退出不弹确认；再次进入仍记得上次显示器和已确认状态。
- 托盘即时刷新；四个窗口开关（§G）与「重置窗口表现」「退出应用」仍在且可用。

---

## F. 标题栏「锁」icon → 「壁纸」icon，作为壁纸模式入口

### 现状（证据）

- `src/components/app/AppShell.tsx:150-296`：锁按钮在约 228-253，图标 `Lock`/`LockOpen`（`lucide-react`），`aria-label` 与 `title` 走 `remote.enableClickThrough`/`remote.disableClickThrough`，点击 `onToggleMainWindowClickThrough`。
- 显示条件：`src/App.tsx:2191` `showMainWindowClickThroughToggle = isMainWindowClickThroughEnabled ? isClickThroughToggleHotspotActive : isTitlebarRevealed`；关于「点击穿透时锁热区」的逻辑与常量在 `src/utils/clickThroughUnlockHotspot.ts`、`src/hooks/useClickThroughPointerLock.ts`、`App.tsx:2193-2201`。
- 按钮配色目前跟随点击穿透状态（`isMainWindowClickThroughEnabled ? amber 系 : 普通`，`AppShell.tsx:239-250`），`Lock`/`LockOpen` 图标在 251 行附近。
- `AppShell.tsx:254-270`：`ClickThroughMediaControls` 放在锁左侧，仅在点击穿透时显示；`clickThroughLockOffset` / `clickThroughMediaOffset` 依赖 `CLICK_THROUGH_UNLOCK_BUTTON_WIDTH`。
- 壁纸入口现有路径：`useDesktopSettingsStore` 的 `handleToggleWallpaperMode`（`src/stores/useDesktopSettingsStore.ts:305-313`）→ 首次未确认走 `wallpaperEntryConfirmOpen` 确认 → `confirmWallpaperEntry` → `applyWallpaperMode`（`:327` 起，写 localStorage + `saveSettings('wallpaper_mode', true)`）；`WallpaperPage` 与命令面板、托盘共用这一入口。壁纸模式中自绘标题栏本来就不渲染（`usesCustomWindowChrome = isElectronWindow && !wallpaperMode`），所以按钮只承担「进入」。
- 壁纸支持判断使用 `isWallpaperModeSupportedPlatform()`（§C 后只剩 Windows）。

### 要做

- [ ] 锁图标换成壁纸 icon（`lucide-react` 的 `Wallpaper`；确认版本导出名，否则用现成自定义 SVG/图标契约，保持 `16px` 左右一致尺寸）。按钮位置、显隐逻辑（标题栏悬停 / 点击穿透热区）、层级与 `WebkitAppRegion: 'no-drag'` 不变；按钮配色不再跟随点击穿透状态（去掉 amber/锁语义，按壁纸入口的常规按钮样式处理）。
- [ ] 行为：点击调用 `handleToggleWallpaperMode(true)`（进入壁纸模式；首次进入走现有确认弹窗；已进入或壁纸不可用时的处理明确且不报错，壁纸模式中标题栏不渲染）。`aria-label` / `title` / 提示改为「壁纸模式 / 进入壁纸模式」三语文案（新增专门 key，如 `remote.enterWallpaperMode`；不再使用 `remote.enableClickThrough/disableClickThrough`）。
- [ ] 不再由该按钮切换点击穿透；点击穿透的退出仍可用托盘「点击穿透」开关（§G），并在实现说明中写清「原来锁位置的热区解锁点击穿透已移除」。同步清理不再使用的 `onToggleMainWindowClickThrough` 传递与 `remote.enableClickThrough/disableClickThrough` 文案（若其他入口不用）；如果点击穿透时仍需媒体控制条，核对 `ClickThroughMediaControls` 的定位常量与显示条件（`showMainWindowClickThroughToggle` 的语义要改为「壁纸入口的显隐」并改名，避免误导）。
- [ ] 更新/新增组件测试或探针（如现有 AppShell/标题栏测试），覆盖：图标/文案、点击调用进入壁纸、不再切换点击穿透、显隐条件不变。

### 验收

- Windows 正常窗口悬停标题栏出现壁纸 icon（不再是锁/开锁），点击后（首次确认后）进入壁纸模式；点击不改变点击穿透状态。
- 点击穿透开启时：托盘「点击穿透」可关闭；原标题栏热区位置不再承担解锁职责（按 §F 行为说明）。
- typecheck、相关测试、dedicatus（IPC/存储登记无变化）通过。

---

## G. 保留托盘的四个窗口行为

- [ ] 托盘「透明播放背景」「点击穿透」「置顶」「隐藏任务栏图标」四个开关及「重置窗口表现」保留；只删旧「桌面歌词」组合项（§A）与重命名小窗项（§B）。
- [ ] `enabled` 条件保持现状（如壁纸模式中点击穿透/置顶/隐藏任务栏禁用、透明背景在 classic 桌面禁用），§E 的退出项不受这些禁用影响。
- [ ] 托盘「显示/隐藏窗口」「桌面歌词（原小窗）」「退出应用」「壁纸显示器」子菜单保留。

---

## 实施顺序与提交拆分（建议）

1. 分支：从 `dev` 切 `feat/desktop-lyric-cleanup`（或按主题拆两三个分支），提交回 `dev`；按 AGENTS.md 一次改动一个主题、文件数超 15 先拆。
2. **A + B 同一批/紧邻两个提交**：先删旧「桌面歌词」模式，再把小窗改名为「桌面歌词」并同步帮助。理由：名字冲突，必须先删旧名再启用新名。
3. **C 单独一批**（可再拆子提交：electron 平台清理 / renderer 平台清理 / 测试与文档与打包清理）。涉及冻结文件的部分单独列清单，先向用户确认。
4. **E + F 一批**（托盘退出 + 标题栏壁纸入口），都依赖 Windows-only 清理完成（§C 的 `isWallpaperModeSupportedPlatform` / store 入口稳定后接线更干净）。
5. docs 同步：`docs/wallpaper-mode.md`（仅 Windows）、`docs/help/*`、`docs/README.md` 索引，涉及已删文档按规则更新。

## 门禁（每批提交前自跑并报原始输出）

- `npm run typecheck` = 0
- 相关单测（vitest 指定文件；全量只在发版/交接/人点名时跑）
- `npm run dedicatus`（新问题 0；删 IPC/存储项后不残留基线）
- `node tools/check-offline.mjs` = 0
- `npm run lint`（新问题 0）
- 碰 UI/窗口：`npm run dev:electron` 开窗（或打包产物）在 Windows 上人工冒烟；**未经用户明确允许不得在应用界面点击/输入**，需要交互验证时请用户操作或拿到明确许可。
- 发版/打包前跑 `folia-release` 流程与全量测试（不在本任务书范围）。

## 风险与注意

- i18n 键被测试/快照引用：`dev/dedicatus` 与 i18n 快照、dedicatus `ipcChannels.mjs`、`storeContract.test.ts.snap`、`src/vite-env.d.ts`、preload 类型同步清理。
- 删除平台代码后可能出现「形式上通过、实际未测」的纯函数测试（例：把 `darwin` 参数改成 `win32` 后只覆盖单一路径）——随删随改测试意图，别保留无意义 case。
- 第三方目录 `src/components/visualizer/**` 不做重构/平台清理；`docs/help` 由 `src/utils/help/tutorialContent.ts` 用 `?raw` 引入，改 MD 即生效，需同步 `tutorialContent.ts` 里的 summary/标题。
- 壁纸退出路径有 helper detach（500ms 兜底）与播放交接超时，务必保证任何一段失败都不阻断退出的最终落地（失败降级清键 + 重建普通窗口）。
- §F 移除锁的点击穿透切换后，点击穿透的唯一稳定出口是托盘「点击穿透」开关（与「重置窗口表现」），验收时明确提醒用户。
- 禁止改禁改区（书脊渐变 CSS、HiFi 冻结行为）；不引新依赖、不改 `productName`、不写用户文件、不新增出网（offline 白名单）。

## 不做清单

- 不做需求 d（壁纸全屏/选屏/下沉已有，不改）。
- 不重命名内部标识符、IPC channel、存储键与 `RemoteControl` 模块名；不做数据迁移。
- 不重构可视化目录；不动音频独占/HiFi 行为；不改 `productName`；不新增依赖（koffi 保留）。
- 不改 `main` 分支（发版快照另说）；不发布 GitHub、不打 tag（除非人明确要求）。
- 不顺手清理无关的「小窗」注释/可视化文案（如窗口最大化还原、可视化小窗口）。
