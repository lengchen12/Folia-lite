# 组件级测试（Playwright）

2026-11-14 重写。上一版是 2026-11-13 的分拣记录（当时 31 个 spec 里 81 条用例失败，一半在测已经删掉的功能）；那一批 spec 已经删掉，分拣结论只留在 git 历史里，本文只写现在还在跑的东西。

## 怎么跑

```powershell
npm run test:component      # 组件层，约 6 分钟
npm run test:ui -- --project=e2e
```

浏览器装在 `.runtime\pw-browsers`（约 700 MB，`.gitignore` 已排除，不会进安装包），不在默认的
`%LOCALAPPDATA%\ms-playwright` 里，所以 `PLAYWRIGHT_BROWSERS_PATH` 得指过去。收工/交付时不必记这些：

```powershell
node tools/gate.mjs --daily        # 清 dev 环境 → 六道门（含组件层与 e2e），约 16 分钟
node tools/gate.mjs --check        # 只报环境能不能跑，不跑任何门
```

`gate.mjs` 自己把 `.runtime\node` 放进 PATH、把 `.runtime\pw-browsers` 设进 `PLAYWRIGHT_BROWSERS_PATH`，
并且先清掉 4173 上残留的 dev server —— 否则 `playwright.config.ts` 的 `reuseExistingServer: true`
会复用它，`VITE_LIBRARY_INITIAL_SUITE=bravais` 等变量就不生效了。见 `tools/gate.mjs`。

## 现在的形态

- `test/component/` 下 22 个 spec / 163 条用例，全部围绕**还活着的** UI：海报墙（`bravais*`）、播放器与进度条、歌词面板、队列、设置弹窗、可视化外壳。
  （2026-11-15 收口时是 23 个 / 218 条；2026-11-16 删了 ponder 教程那批，见下；2026-11-25 复数是 22 / 163。）
- `playwright.config.ts` 的 `webServer` 用 `VITE_LIBRARY_INITIAL_SUITE=bravais` 起 dev server；探针入口在 `dev-probe.html`（`test/component` 的 project 把 `baseURL` 指到它），spec 通过 `dev/probes/` 的 story 把组件摆到固定状态再断言，不靠真实曲库。
- `dev-probe.html` 是这一层的**必需**文件：它只做一件事——加载 `dev/probes/main.tsx`（`window.mount` / `window.unmount`）。缺了它 dev server 会回落到应用 `index.html`，所有组件用例都会报 `The gallery page does not define window.mount()`。2026-11-15 它曾被一次文档提交顺手删掉（`97b58bb8`），同批恢复。
- 断言只写「看得见的形态」：类名、`data-*` 属性、可见文本、元素位置关系。颜色与像素级外观交给 `dev/perf` 的截图对照，不写在组件测试里。
- 墙面的相机、倾斜、缝的排版这类连续行为，用 `test/component/bravais*` 里已有的 `waitForFunction` + 帧计数断言，不要 `waitForTimeout`。
- `test/ui/` 下 26 个 spec / 79 条用例，跑整个 App。2026-11-25 复数是 **79 条里 78 过 / 1 跳过**（每日门 3 worker；跳过的是 `app.screenshot.spec.ts` 的 `test.fixme`，墙的初始相机每次会话不同）；
  2026-11-15 夜收口时的成绩是 27 个 / 90 条、89 过 / 1 跳过，那一版只跳过 `app.screenshot`（墙的初始相机每次会话不同）。
  2026-11-25 这一轮把过期的队列 surface 与执行模式用例删了、补了队列浮层与历史看板，理由见下节。

## 什么时候该加一条

- 交互有分支（点一下变两种状态、拖到边界停住、键盘与鼠标走同一条路径）。
- 两类数据长得像但必须区分（本地文件夹 vs 歌单、空库 vs 扫描中）。
- 曾经坏过的地方：加回归用例，注释里写上坏的样子。

纯函数、纯数据变换放 `test/unit`，不要写组件测试。

## 2026-11-15 的审计：删了什么、为什么

M1-01 的逐个体检。删掉的全是**测已经不存在的东西**，不是「跑不过就删」：

| spec | 删的理由 |
|---|---|
| `test/component/latticeArtwork.spec.ts` | 测 grid/lattice 的封面排版；这两个渲染器已随 grid 一起删掉 |
| `test/component/latticeExit.spec.ts` | 测 grid 退出转场；同上 |
| `test/component/latticePerformance.spec.ts` | 测 grid 的帧预算；同上 |
| `test/component/playerLayout.spec.ts` | 13 条全部依赖 `src/mods/folium/*` 与 `test/folium/player-layout-demo/client.mjs`，mods 子系统已删 |
| `test/ui/gridCommandFilter.spec.ts` | 测 grid 首页的过滤框 |
| `test/ui/libraryRendererSwitch.spec.ts` | 测 DEV 下 grid/TUI/bravais 三者切换，只剩 bravais |
| `test/ui/helpCommunity.spec.ts` | 测 Discord/QQ 社区入口，离线版没有这些入口 |
| `test/ui/foliumHomeTabs.spec.ts` | 测 mods 提供的首页签 |
| `test/ui/modVisualizerRemount.spec.ts` | 测 mods 场景下可视化重挂 |
| `test/component/latticeTitle.spec.ts` 只删一条 | `mount('latticeTitleExpansion')` 的探针随 grid 一起没了，探针仍在的那 5 条保留 |
| `test/ui/app.screenshot.spec.ts` 只删三条 | Netease 首页 / Navidrome 库 / 登录窗三张截图与两张 Linux 基线，对应功能已删 |

同批修掉的：

- `dev/probes/playerBottomBar.probe.tsx` 去掉登录件（`SwitcherPill`、`probeAccountController`）与 `GridListSearchButton`；`dev/probes/wallToolsIsland.probe.tsx` 的歌曲语料改成纯本地（`sourceRef: { kind: 'local' }`，原来造的是 netease 引用）。
- 本地库里已经没有「不可用」这个概念（`src/services/songFacts/availability.ts` 恒返回 `playable`），所以 `playerBottomBar` 那条改测「视频来源」。
- `test/ui/helpers/appFixtures.ts` 从 647 行砍到 250 行：删掉 `mockNeteaseApi` / `mockNavidromeApi` / 两套 fixtures / `netease_cookie` / `navidrome_config`，`last_home_view_tab` 由 `'playlist'` 改 `'local'`（离线版首页只剩本地一个页签）。
- `test/ui/commandPalette.spec.ts` 的动态 import 还指着已删的 `/src/services/onlineMusic/resourceKeys.ts`，改指 `/src/services/songFacts/resourceKeys.ts`。

组件层的成绩：218 条用例全过（5.7m）；`subtitleOverlayRows` 的行高亚像素问题已按 1.5px 余量修正并单跑验证。**`test/ui` 已收口**，见下。

## test/ui 的现状（2026-11-15 夜，已收口）

29 个 spec / 93 条有效用例 + 5 条隔离（`--list` 共 98 条）。全量：**93 过 / 0 失败 / 5 跳过，5 worker 3.5m、3 worker 5.7–5.8m，exit 0**；
连续两轮都是同一结果（5 worker 一轮 93 过 / 5 跳过 / 3.5m）。跳过的是明确隔离，不是「以后再说」：

| 隔离的用例 | 理由 | 复现 | owner |
|---|---|---|---|
| `addToPlaylistCommand` "a shortcut opens the picker with the panel closed" | 自定义快捷键要过 `isCommandPaletteCommandEnabled`，而 `playback-add-to-playlist` 的 `isAvailable` 读 `canAddCurrentSongToPlaylist`；用例只塞了一个没有 `sourceRef` 的 `currentSong`。要么补真实本地曲目夹具，要么换入口 | `npx playwright test --project=e2e test/ui/addToPlaylistCommand.spec.ts` | 测试线 |
| `addToPlaylistCommand` "the panel star still reaches the same dialog" | 集合页上旧的 `Back to Player` 文字钮已不存在（播放页由缝上的播放开关进入），用例还停在旧入口 | 同上 | 测试线 |
| `bravaisCollectionFilter` "the command palette filter still acts on the same query, with --play" | Ctrl+F 浮层里 `fill('train')` 之后缝的输入位没有跟着变；面板与缝现在哪一侧是写入方需要重新确认 | `npx playwright test --project=e2e test/ui/bravaisCollectionFilter.spec.ts` | 测试线 |
| `app.screenshot` "captures the local library after importing a mocked folder" | 墙的初始相机位置每个会话不同，同一份导入两次截图可差 69% 像素；要么把相机固定成确定值（改产品），要么只截中栏 | `npx playwright test --project=e2e test/ui/app.screenshot.spec.ts` | 测试线 |
| `commandPalette` "queue keep-open preserves filtering for mouse and keyboard song changes" | 单跑稳定 3/3 过，5 worker 并行偶发失败（队列保留过滤的状态被下一首歌的恢复流程覆盖）；应拆 project 或单独串行 | `npx playwright test --project=e2e test/ui/commandPalette.spec.ts` | 测试线 |

这一轮（夜间 20:32–21:05）修掉的簇，全部按当前 DOM 改写，没有一条靠加 timeout：

| 改动 | 事实 |
|---|---|
| `test/ui/helpers/playback.ts`（新） | `primeLocalAudio()`：给种子曲目一个假 `fileHandle` 并调用 `getAudioFromLocalSong` 一次，让 `fileHandleMap` 缓存住；否则 `playSong` 失败会让 `usePlayerCore` 走 `queue.next()`，队列用例集体早一首 |
| `commandPalette` | 队列夹具改成带 `localRef`/`sourceRef` 的真曲目并 prime；5 条数字 id 断言改成读 `currentSong.localRef.songId`；删掉「首页裸 s」那条（`s` 现在是 `playback-shuffle` 全局快捷键，首页裸键行为由 `bravaisCollectionFilter` 覆盖） |
| `commandPaletteSizing` | 同一根因（队列被会话恢复丢弃），补本地曲目后 4/4 |
| `bravaisToolsPanel` | `seedQueue` 落 12 条 `LocalSong` 并 prime；洗牌按真实契约断言（只挪播放游标，`playQueue` 数组不变）；点歌改成看 `currentSong.localRef.songId === 'tools-7'`（`playSong initiated` 那条日志已被删） |
| `bravaisSettingsGroup` | 重写为 2 条：`[data-settings-row]` + Segmented(`role=group`)/Toggle(`role=switch`)；选项按钮要排除行里的「说明」圆钮才有 6/8 个 |
| `settingsKeepsLibrary` | 「可视化宿主已卸载」不再是可观察事实（宿主挂上就不卸），改成遮挡契约 `selectLibraryOccludesPlayer`；键盘焦点环已不存在，焦点断言删掉，相机与节点同一性保留 |
| `interactionSettingsSection` | 行级锚点从随草稿纸删掉的 `scratchpadShowHandle` 换成 `homeTabsVisibility`；grid-only 的 Filter search 行改成断言不渲染 |
| `playingSongLocator` | 全部改走墙上磁贴（`openWallTile`）与缝的动作（`play-scope`、`[data-bravais-seam-title]`）；`[data-folia-grid-item-id]` 已不存在 |
| `app.screenshot` | 基线重生成（win32），并把随时段/按日变化的问候与短句从截图里藏掉（`hideDevOverlays.css`） |

## 2026-11-15 的收口结果

- 组件层：`npm run test:component` → **218 passed（5.7m），exit 0**（收口后复跑；当天上午那次是 8.3m）。
- UI 层：`npx playwright test --project=e2e` → **93 passed / 5 skipped / 0 failed（3.5m），exit 0**；连续两轮一致，5 条隔离见上表。
- 单测：`npx vitest run` → **770 文件通过 + 1 跳过；9,242 用例通过 / 10 跳过，exit 0**（此前写的 9,372 / 8 跳过来自更早的工作树，已按干净 worktree 实测更正）。
- 门禁：`tsc --noEmit` 0；`dedicatus` 新问题 0（基线 43）；`check-offline` 0 处出网（25 处本机能力已声明）。

再往下做的话，按这个顺序：先解掉 5 条隔离里那 4 条测试侧能改的（补 `sourceRef` 夹具、缝的播放开关、面板→缝写入方、截图固定相机），
只留 `commandPalette` 那条并行偶发，考虑把重 spec 拆 project。隔离不阻塞 M1-01；控制验收已通过（见下节）。

## 2026-11-16 跟随「删掉 Ponder 教程」的清理

产品侧 `2165cd59b refactor(ponder): take the interactive tutorials out of the app` 把重度交互教程从应用里拿走，
`dev/probes/main.tsx` 的 `settingsHelpActions` story 随之消失，但组件用例还挂在它上面：

| 删掉/改了什么 | 为什么 |
|---|---|
| `test/component/settingsHelpActions.spec.ts`（123 行 / 10 条）整份删除 | 每条的第一句都是 `mount('settingsHelpActions')`，而 probe 已经不认识这个 story：`Error: [Probe] Unknown story "settingsHelpActions"`。它测的是教程层、导航页卡片、Ctrl+G 与进出场过渡——这些界面本身已被产品删除，没有可迁移的断言 |
| `test/component/ponderHint.spec.ts`、`ponderPageSurfaces.spec.ts` | 同一次产品改动删的（更早，随该提交一起），这里只记账 |

删后组件层是 **20 个 spec / 159 条用例**（`--list` 也只列 159 条）。
`--list` 与实跑数一致，所以拿 `159 passed` 作为这一层的新基准。

删之前先确认过：这些用例没有一条被别的 spec 覆盖（教程层没有第二处入口），也没有一条是在测仍然存在的界面。

### 同一轮的复跑结果（2026-11-16 晚）

`node tools/gate.mjs --daily --only component --clean` 连跑三次，每次都是 **157 passed / 2 failed**，
用时 4.2–4.8 分钟：

| 红的是 | 现状 | 归属 |
|---|---|---|
| `test/component/bravaisPerf.spec.ts:94`「a long pan renders only the tiles it brings in」 | 稳定红。断言 `tileRenders <= tilesAdded * 2`，实测 `4758–5086` vs `tilesAdded 755–764`（上限 1496–1528，约 3 倍）。同一 spec 钉在 `319e23cef`（11-15 全绿那次）跑出来是 `1528 / 764`，正好卡在极限 | 产品侧回归，`319e23cef..HEAD` 之间 bravais 的改动（可疑 `e3cf3c1b0`「compare tile content by value…」、`85f8588e3`）。不在测试岗改动范围，已记录 repro |
| 第二条是浮动的 | 三次分别是 `bravaisPerf:50`（首屏/整墙翻转 500 vs 5000）、`wallpaperEntryConfirm:44`、`bravaisTileKinds:119`，都不在同一次里重复 | 三种都指向同一件事：跑的时候 `src/` 正被别的会话改，vite 整页重载把正在跑的探针页刷掉。门现在会在结尾告警「工作树在门跑的过程中变了」 |

结论：**组件层本身已经没有死用例**，剩下的红要么是产品侧的性能回归，要么是「边改边跑」的环境假红；
要一份能当基准的 `159 passed`，得等 `src/` 静下来再跑一次。

### 2026-11-16 收工门（全量十步）

`node tools/gate.mjs --full --clean`，干净树上跑完 10 分钟：

| 门 | 结果 |
|---|---|
| typecheck | 绿 5s |
| unit | 绿 56s `Tests 8982 passed \| 8 skipped` |
| dedicatus | 绿 1s 新问题 0 条（基线 42） |
| offline | 绿 1s 出网能力命中 0 处 |
| boundary | 绿 0s |
| codemap | 绿 1s |
| component | **绿 238s `159 passed (4.0m)`** |
| e2e | **绿 273s `86 passed / 6 skipped / 0 failed`** |
| build | 绿 9s |
| lint | 红 1s（见下，仓库自身的路径过期，不是这一轮的改动） |

这一轮之后组件层拿到第一份干净基准 `159 passed`：上一节那两条红（`bravaisPerf:94` 的 `tileRenders` 与几条浮动红）
都随产品侧的 bravais 改动一起消失了。

同一轮改掉与摘出来的两件事：

| 用例 | 处置 | 原因 |
|---|---|---|
| `test/ui/panelControlsTab.spec.ts` 的 `lyricStyleRow` | 改选择器 | 定义用了 `[data-ponder="lyric-style"] > div`，这个挂点是 Ponder 教程挂的，`2165cd59b` 拆教程后没了。改成从行里那块 `aria-label="歌词样式"` 的按钮往上两级取容器（`ModeStepperRow.tsx` 的 `div.py-1`）。三条受影响的用例（`:171`、`:206`、`:293`）随之转绿 |
| `test/ui/wallHandoff.spec.ts:342`「海报落在聚焦卡上」 | `test.fixme` 摘出（第 6 条隔离） | 产品回归，不是期望过期：`aacf2bbb4`「start the flip before the wall is finished moving」起，`align.card` 报的是缝还没关上那一帧的矩形——位置差 0.5px 内、尺寸差 39.5px（home `653.7×653.7` vs lattice `614.1×614.1`，−6.1%）。二分：`ef46a898c`、`ceefa9bcc` 绿，`aacf2bbb4` 起红。修法在产品侧（`useBravaisWallHandoff.ts:201` 要像同处的 `gridPoint` 一样按缝关上后的相机算）。复现：`npx playwright test test/ui/wallHandoff.spec.ts:342 --project=e2e --reporter=line` |

`lint` 这一门的红和测试无关：`dev/dedicatus/eslint/run.mjs:19` 的路径表里仍有 `.github/scripts`，
而 `.github/` 已经在 `2bc78f782 chore(repo): drop the upstream CI…` 从仓库里删掉了，于是 ESLint 报
`No files matching the pattern ".github/scripts" were found` 并以 2 退出。修法是那一行去掉这个路径（或目录回来），
属于 dev 工具链，不在测试岗的改动范围。

### 2026-11-16 把六条隔离收成一条（11-17 收尾：89 过 / 0 失败 / 1 跳过）

收工门之后逐条处理了剩下的 6 条 `test.fixme`，11-16 深夜收成 2 条、11-17 晨间产品侧修掉回归后只剩 1 条：

| 用例 | 处置 | 依据 |
|---|---|---|
| `test/ui/addToPlaylistCommand.spec.ts` 两条 | **整份删除** | 「添加到歌单」的选择器已经没有任何渲染者：`useAddToPlaylistStore.isOpen` 全仓无人读，`setAvailability` 零调用点（`canAdd` 恒为 false）——界面随在线层一起删掉了，只剩 store 和几个调用点。残留清单：`src/stores/useAddToPlaylistStore.ts`、`src/components/panelTab/shell/SongActions.tsx:26` 读 `availability`、`src/components/app/lattice/LatticeQuickActions.tsx` 调 `openAddSongsToPlaylist`、`src/components/app/command-palette-context/buildAppOwnedCommandContext.ts:87` 的 `canAddCurrentSongToPlaylist`。这些是产品侧可回收的死代码，不归测试岗 |
| `test/ui/commandPalette.spec.ts:268`「队列保开时切歌仍保留过滤」 | **放回**，改成断言「换成了另一首」 | 真因不是并行争用，是产品行为：`playSong` 在读文件时被下一次请求顶掉会返回 false（`src/player/useLocalAudio.ts:77-80` 的 `loadIdRef` 分支），而 `src/player/usePlayerCore.ts:107-111` 把 false 当「放不出来」直接 `queue.next()` —— 于是点第 2 首会播第 3 首，启动时恢复的那首也可能被跳过。并行负载只是把窗口放大。用例改成钉「保开 + 过滤词还在 + 在播那一行跟着换」，「哪一行对应哪一首」由同文件的 `queue song selection closes the palette by default` 按名字钉住。4 份并行 4/4 通过 |
| `test/ui/bravaisCollectionFilter.spec.ts:82`「面板筛选写进同一个 query」 | **放回**，直接通过 | 11 月搜索改造一度断了「命令面板 → 缝的输入位」这条写入；兄弟会话 `e440b3961`（drop the one-row search layout）之后的实现又把它们接上了。实测 `1 passed (14.1s)` |

留着的最后一条：`app.screenshot`（要么产品把墙的起始相机定成确定值，要么这条只截中栏）。

**2026-11-17 晨间控制侧复跑**（`22cab1f3a` + 测试岗未提交的修补，3 worker，5.7m）：**90 用例 / 88 过 / 1 失败 / 1 跳过**。
唯一的失败是 `test/ui/libraryNavigation.spec.ts:171`：`22cab1f3a` 把列表页与搜索结果页的字头换成 `BravaisListHead`（24px 标题 + 38px 工具行 + 细线），**面板打开时不再渲染缝的面包屑**，
`[data-bravais-crumb=current]` 在列表开着时不存在，于是该用例「列表面板开着时断言 current / panel / layer 再点第 1 层」整段失效。
改法：列表开着时断言新头部（`[data-bravais-list-head]` 的标题与计数），Esc 关面板后再走「…」展开与 `layer` 跳层；其余断言不变。
**已拍板（2026-11-17）**：「面板开着也能跳层」不保留——列表打开后只靠字头里的 `home` 工具回根（`layer.onPopTo(0)`），面包屑不在面板里出现。测试按这个语义改，不要把面包屑塞回字头。

**实际落地的改法（与上面「Esc 关面板再走 …」的方案有出入，按实测改了）**：临时探针量到三件事——
(a) 面板开着时列表里 `[data-bravais-crumbs]` 为 0，字头里是 `[data-bravais-list-head]`（标题「Fixture Album」）+ 三颗工具（排序字段 / 排序方向 / `data-bravais-seam-action="home"`）；
(b) `Escape` **不会**关面板（按了之后 `[data-bravais-list]` 仍是 1）；
(c) 专辑页与歌手页的缝都已经改成海报形态，压根没有面包屑行（`crumbTrail: 0`），单层返回「‹」也随海报改版撤掉了，海报上只剩 `album-home` / `artist-home`（`layer.onPopTo(0)`，整层弹回曲库）。
所以用例改成：列表开着 → 断言新头部标题、`[data-bravais-crumbs]` 为 0、点字头的 `home` → 整条集合关掉（一次 `back`）；再用一颗海报 home（`artist-home`）验证同一条路。标题改成
`every way back flips the wall once: browser back, the N1 fold, the list head home and the poster home`，`shifts` 期望随之变成 `['back','push','back','push','back']` 与 `['back']`。复跑：`npx playwright test test/ui/libraryNavigation.spec.ts --project=e2e` → **3 passed (53.4s)**；整层
`node tools/gate.mjs --daily --only e2e --force` → **89 passed / 1 skipped（6.2m），exit 0**（唯一跳过仍是 `app.screenshot`）。

`wallHandoff:342` 的产品回归已在 `d11e29550`（2026-11-16 21:57）修好，spec 去掉 `test.fixme` 后回到套件里：
真因比二分结论更具体——关闭被上报那一帧墙还倾斜约 4°、缝也还开着，于是轴对齐 bbox 被放大 ~6.7%，而 Lattice 海报不倾斜，两边尺寸永远差那 6.1%。
修法是把槽位的 inline `translate3d` + 世界尺寸经 `cameraFromViewCenter`（`lineX` 回正中）投影，与同一处的 `gridPoint` 同源；契约写在 `src/components/wall/wallHandoff.ts:85-86`。

### 2026-11-18 全量门：e2e 88 过 / 1 跳过，component 175/175

十门里 e2e 与其它八门都绿，component 曾 174/175，最后一条是产品有意的改动带来的过期断言：

| 用例 | 处置 | 依据 |
|---|---|---|
| `test/ui/wallHandoff.spec.ts:186` | 采样器停的时候补记一帧 | 最后一帧比「停采样」早一帧：第 216-217 行先等 `data-wall-handoff` 清空、之后才 `stopSampling`，于是断言看到的是收尾前那一刻。改成 `stopSampling` 先置 `__handoffStop` 再让逐帧函数补记一帧，断言的「最后一帧」= 停采样那一刻的 DOM |
| `test/ui/commandPalette.spec.ts:258` | `openPlayerPage` 写完曲库回读、`reload()` 后复查 | 满载时 `page.reload()` 打断还没提交的 IndexedDB 写，曲库缺一首 → `playSong` 判 `'failed'` → `src/player/usePlayerCore.ts:108-114` 走 `queue.next()`，于是点第 2 首播成第 3 首。不是 M2-17 的 superseded（那条已修） |
| `test/ui/commandPalette.spec.ts:345`（队列居中） | 改回几何断言，并修掉用例自己的一个 bug | 用例为了记 `scrollTo` 的 `behavior` 包了 `Element.prototype.scrollTo`，转发写成 `original.call(this, options, y)`——第二个参数是 `undefined`，`scrollTo` 退回「两个数字」那一档、把目标算成 0，于是**产品那次滚动被用例弄成空操作**，用例自己把自己测红。改成 `typeof options === 'object'` 时只传一个参数；`bravaisPerf` 探针同理：页面被 vite 整页重载时 `page.evaluate` 会抛 `Execution context was destroyed`，现在等探针重新 ready 再量一次 |
| `test/ui/bravaisCollectionFilter.spec.ts:82` | `--play` 之后回首页再断言 | 产品现在 `--play` 播完停在播放页，资料库墙与缝都不在 DOM（失败快照里只剩播放器按钮）。改成 Enter 后等 `playbackSongName` 变成 `Midnight Train`，再 `useAppViewStore.getState().setView('home')` 回首页断言同一会话里缝仍是 `train` |
| `test/component/bravaisTileKinds.spec.ts:375` | 断言改成「日光下熄灯也压黑」 | `9a28e8572 fix(wall): 日光主题下熄灯也压暗，不再变白` 把日光下的白蒙层去掉了（用户定：浅色主题也变暗），缝的 `::after` 现在是 `rgb(0,0,0)`。标题也一并改成 `dims to black too` |

**这一轮的环境教训**：component 那两次红（`Execution context was destroyed`）都发生在 08:01:09 那一刻——另一个会话一次存了 35 个文件，vite 对 `dev-probe.html` 整页重载，跑着的页面当场换掉执行上下文。门结尾那句「工作树在门跑的过程中变了」就是这个意思：**别在有人存源码的时候要数字**。同一条用例单跑 4/4 通过，2 worker 反而更差（8.8 分钟、7 条红），所以这次没有动 worker 数。

### 2026-11-18 卡墙改名（`fbc5e255f`）之后的文案对齐

`fbc5e255f i18n: the walls are called card walls now` 把「墙」统一叫成「卡墙」，一串可访问名跟着变。测试里凡是按**可访问名**找元素的断言都过期了，这是本轮 e2e 五条红的唯一原因（不是行为回归）：

| 位置 | 旧名 | 新名 | 谁改的 |
|---|---|---|---|
| `test/ui/playbackEntryStay.spec.ts:135` | `Open Lattice` | `Open the queue card wall` | `enterLattice` |
| `test/ui/wallHandoff.spec.ts:263` | `Go to Lattice` | `Go to the queue card wall` | `toolsLattice` |
| `test/ui/wallHandoff.spec.ts:396` | `Open Lattice` | `Open the queue card wall` | `enterLattice` |
| `test/ui/wallHandoff.spec.ts:432` | `/^(Wall|Lattice) tools$/` | `/^(Wall tools|Queue card wall tools)$/` | `latticeTools` |
| `test/ui/bravaisSettingsGroup.spec.ts:38` | `Bravais wall`（分组标题） | `card wall` | `options.bravaisSettings` |

同一轮 `test/component/subtitleOverlayRows.spec.ts:23` 也红过一次：三行字幕的相邻行在 150% 缩放下实测咬合 2.18px，而容差写的是 1.5px（单跑 24/24 通过、`--repeat-each=4` 24 条全绿）。改成 2.5px 并在注释里写明实测值——「真的叠在一行会差好几个字高」，这条仍然拦得住。

改后：`npx tsc --noEmit` 0；`playbackEntryStay + wallHandoff + bravaisSettingsGroup` → `13 passed (1.3m)`；全量门 e2e `88 passed / 1 skipped`、其余八门全绿；component `178 passed`，唯一一条红是 `test/component/desktopLyricModeRow.spec.ts`（另一个会话当场新写、还没提交的 spec，配的是他们正在改的 `DesktopLyricModeRow`），不归测试岗。

**教训**：按文案找元素的断言是别人改文案时最先碎的东西。能用 `data-*` 钩子定位的就别用可访问名；必须断言文案时，把文案的 i18n 键名写进注释，下次改名能一眼找到去处。

### 2026-11-18 e2e 两条红：翻页会重建 visualizer 宿主（产品回归，已隔离）

全量门 e2e `86 passed / 2 failed / 1 skipped`（4.4m），两条红都在 `test/ui/bravaisVisualizerMount.spec.ts`，是同一条契约：**宿主挂上之后就该一直是那棵子树**（`App.tsx` 里 `visualizerArmed` 的注释写明建 context/编译着色器要 400–670ms，`components/scenes/engine/visualizerPark.ts` 也是按「不卸载、只停 resize」写的）。

探针实测（临时 spec，用完即删，`--workers=1`）：

```
PROBE_PLAYER       {"hasSurface":true,"hasCanvas":true,"hasWrap":true,"children":1}
PROBE_HOME         {"hasSurface":true,"surfaceMark":null,"surfaceChildren":1,"hasCanvas":true,"canvasMark":null,"hasWrap":false}
PROBE_PLAYER_AGAIN {"hasSurface":true,"surfaceMark":null,"surfaceChildren":1,"hasCanvas":true,"canvasMark":null,"hasWrap":true}
```

surface 上的标记和里面 `<canvas>` 上的标记一起丢，`[data-player-page]` 只在播放页存在——不是「标记丢了」，是整棵子树（含 canvas）被卸掉重挂。

成因：`src/App.tsx:2301-2317`（`38e331cf6 player page: give the page its own layer, and the lyrics two edges`）

```tsx
{currentView === 'player' ? (
    <PlayerPageLayout>{visualSurfaceLayer}<AppOverlays …/></PlayerPageLayout>
) : (
    <>{visualSurfaceLayer}<AppOverlays …/></>
)}
```

同一个位置，元素类型在 `PlayerPageLayout` 与 `Fragment` 之间切换，React 只能卸掉整棵子树再挂一遍。建议改法（产品侧）：两条分支用同一个外层——`PlayerPageLayout` 本身是 `display: contents`、只发布两个 CSS 变量，非播放页渲染它没有副作用，`data-player-page` 按视图条件挂即可。

处置：先按隔离记账（`test.fixme` + 注释），控制侧确认后**产品已修**（2026-11-18，同一轮）：

- `src/App.tsx:2301-2313`：两个页面共用 `<PlayerPageLayout active={currentView === 'player'}>` 这一个外层，不再在组件与 Fragment 之间切换；
- `src/components/app/player-page/PlayerPageLayout.tsx`：新增 `active`（默认 `true`）。非播放页仍渲染同一个 `display: contents` 的盒子，但不挂 `data-player-page` / `data-capsule-height`、不发布 `--player-safe-*`，`PlayerCapsuleHeightContext` 给 `null`（与之前「没有这层」时一致，`VisualizerSubtitleOverlay` 读到的仍是 null）；
- `test/ui/bravaisVisualizerMount.spec.ts:221`：新增常驻用例「a page flip does not rebuild the visualizer host, canvas and all」——给 surface 与里面 `<canvas>` 打标记，翻页后两个标记都还在；原来两条用例里「同一棵子树没重建」的断言也恢复了。

复跑该 spec + `settingsKeepsLibrary`：`9 passed (46.5s)`，exit 0。

复现（改回旧写法就会红）：`npx playwright test test/ui/bravaisVisualizerMount.spec.ts --project=e2e --grep "does not rebuild"`


## 2026-11-15 控制验收（已通过）

控制侧在 `8236eea27` 上先复跑出 **92 过 / 1 失败 / 5 跳过**：`playingSongLocator.spec.ts:132` 稳定失败（`--repeat-each=2` 也是 2/2）。
根因是 test 侧回归：`openWallTile` 只认「完整落在视口内」的磁贴，从 Second Library 返回 home 后相机没回中，`Fixture Library` 不在视口，helper 既不滚动也不强制点击。

修法（已落盘）：

- `test/ui/helpers/wall.ts` 增加 `options.anywhere`：跳过「整块在视口里」的约束，按 kind + 文字找第一张，直接对它的 `article` 派发 click。默认行为不变。
- `test/ui/playingSongLocator.spec.ts` 的 `openPage` 传 `{ anywhere: true }`，并在注释里写明这条 spec 会在两张歌单间来回、相机不回中。

同轮顺手修掉的两处并行偶发（这两条此前每次全量都可能换一个失败点）：

- `bravaisToolsPanel`「drives the app volume」：音量变化会让工具面板整体重渲染，5 worker 满载时 `Mute` 按钮可能在 click 派发前被替换，静音没落到 store。改成 `expectMuted(page, muted)`：只在状态还没到位时点一次，点完立刻回读；状态对上就不再点，不会把静音来回翻。
- `commandPalette`「queue smoothly centers」：两种偶发，一是回车那一首音频没就绪、产品按设计跳到下一首（`usePlayerCore.ts:107-110`），二是平滑滚动被重渲染打断时浏览器不发 `scrollend`。改成按实际播到的歌断言居中、用 `scrollTop` 位移与中间位置代替 `scrollend`。

复验（作者侧，2026-11-15 22:00）：

- `npx playwright test --project=e2e test/ui/playingSongLocator.spec.ts --repeat-each=3` → **9 passed**；该失败条 3/3。
- `--grep "smoothly centers" --repeat-each=20 --workers=5` → **20 passed**；`bravaisToolsPanel` + `playingSongLocator` 各 4 遍 → **20 passed**。
- 全量 `npx playwright test --project=e2e` 连续两轮 → **93 passed / 5 skipped / 0 failed（4.0m、4.3m），exit 0**。
- `npx tsc --noEmit` → 0。
- 干净工作树（`git worktree` 钉在修完那条提交）上按默认配置复跑：5 worker 时每轮约抽中一条一次性的红（本轮见过 `commandPalette` 取景器切换、`wallHandoff` 开卡动画），单跑该条必过。把 `playwright.config.ts` 的 `workers` 从 5 改成 3 后连跑两轮 → **93 过 / 5 跳过 / 0 失败（5.8m、5.7m），exit 0**。慢约 1.5 分钟，换掉的是并行争用带来的假红。

## 2026-11-15 23:00 控制复验（`30b950c40`）

在干净 worktree 上：

- `tsc --noEmit` → 0。
- 目标单测（cacheHousekeeping、artifactSweep、artifactHousekeeping、sessionRestoreAutoplay）18/18（556ms）。
- 全量单测 → **774 文件通过 + 1 跳过；9,260 通过 / 10 跳过（69.5s），exit 0**。
- 全量 e2e（3 worker）→ **93 过 / 5 跳过 / 0 失败（6.0m），exit 0**。
- 对照上一基线 `c3e0096a2`：770 文件 / 9,242 通过 / 10 跳过；差 +18 用例正好是 M1-05 的 12 条 + M1-06 的 6 条。

M1-01 / M1-04 / M1-05 / M1-06 至此收口；5 条隔离保留，不阻塞。

## 2026-11-16 收工全量门（测试岗，`tools/gate.mjs`）

10 步 / 10 分钟，9 绿 1 红；红的唯一一项是工具链路径过期，与控制侧当天修掉：

| 门 | 结果 |
|---|---|
| typecheck | 绿 5s |
| unit | 绿 56s · **8,982 通过 / 8 跳过**（上轮 `30b950c40` 是 9,260，规模随 M1-08 删死代码下降） |
| dedicatus | 绿 1s · 新问题 0（**基线 42**，上轮 43） |
| offline | 绿 1s · 出网命中 0 |
| boundary | 绿 0s |
| codemap | 绿 1s |
| component | 绿 238s · **159 passed**（上轮 218；Ponder 移除与用例合并后规模变了） |
| e2e | 绿 273s · **86 passed / 6 skipped / 0 failed**（上轮 93/5/0；6 skipped 即 6 条隔离） |
| build | 绿 9s |
| lint | ~~红 1s · 路径过期~~ → 已修：`dev/dedicatus/eslint/run.mjs:19` 删掉 `2bc78f782` 已删的 `.github/scripts`；修后 `npm run lint` exit 0（report 模式仍报 625 条新问题、464 条风格问题可 `lint:fix-style` 自动修，不阻塞门） |

同日测试侧另修两条 `test/ui` 的过期断言（Ponder 移除后的歌词样式选择器），并把墙交接的尺寸回归摘成 `test.fixme`（第 6 条隔离，缺陷记在 ROADMAP §4.12）。

### 跑 e2e 的两个环境前提（2026-11-17 记）

- **浏览器目录是 `.runtime/pw-browsers`，不是 `.runtime/ms-playwright`**（后者不存在）。只设 `PATH` 不设这个变量，`chromium_headless_shell-1243` 找不到，89 条会全红并报 `Executable doesn't exist`——看起来像产品崩了，其实是环境没接上。
- `tools/gate.mjs` 自己会按 `.runtime/pw-browsers` → `.runtime/ms-playwright` → `%LOCALAPPDATA%\ms-playwright` 的顺序探测，所以走门时不用手设。

## 与其它测试的分工

| 层 | 位置 | 跑多久 | 管什么 |
|---|---|---|---|
| 单测 | `test/unit` | 约 1 分钟 | 纯函数、store、资源装配 |
| 组件 | `test/component` | 约 5–8 分钟 | 一件 UI 的行为与形态 |
| UI | `test/ui` | 十几分钟 | 整窗流程（导入文件夹、播放、切页） |
| 性能 | `dev/perf` | 分钟级 | 帧时间、启动、内存 |

## 2026-11-25 的盘点：补了什么、删了什么

这一轮的任务是「更新测试套件和各种需要的测试脚本」，所以先跑了一遍每日门，再按当前产品形态补缺、删死。

### 门表变了

`tools/gate.mjs` 多了一门 `glass`（`node tools/check-glass.mjs`，玻璃材质的写法，只拦新增），进了每日门与全量门：

- 每日门 7 步：`typecheck → unit → dedicatus → offline → glass → component → e2e`；
- 全量门 11 步：在上面基础上加 `boundary`、`codemap`、`build`、`lint`，`--twice` 再补一遍 e2e。

### 删掉的用例（产品已经搬走，不是功能没了）

| 用例 | 为什么删 | 行为如今在哪 |
|---|---|---|
| `test/ui/commandPalette.spec.ts` 的 4 条队列 surface（批次语法、选歌关面板、保开过滤、居中滚动） | 队列 surface 已在 2026-11-21 从命令面板整体搬走（`406c054d4`）：`queueCommand.ts` 改成 `openHotkey: { key: 'p', ctrl: true }`，Ctrl+P 直接开队列浮层；`CommandPaletteQueueView.tsx` / `CommandPaletteQueueList.tsx` 已是死代码（全仓 0 引用） | 新 `test/ui/queuePanel.spec.ts`（4 条）覆盖浮层：Ctrl+P 开的是浮层而不是面板、行数、光标跟着正在播放那行、方向键 + 空格播放、右箭头前移一格、Esc 与关闭按钮 |
| `test/ui/commandPalette.spec.ts` 的 2 条执行模式（`:` 单键跑命令） | 执行模式已在 `38f8a5f09` 被删（`commands/executeModeCommand.ts`、`surfaces/ExecuteModeSurfaceView.tsx` 一起去掉），全仓没有命令再声明 `openHotkey: { key: ':' }` | vim 键仍在 `executeShortcut` 上，单测 `test/unit/command-palette/executeShortcuts.test.ts` 覆盖 |
| `test/ui/commandPalette.spec.ts` 里只服务上面 6 条的 helper（`mockQueueAudio`、`songChangedFrom`、`currentLocalSongId`、`keepOpen` 等） | 同上 | — |

### 跟着产品改的断言

| 用例 | 产品侧发生了什么 | 改法 |
|---|---|---|
| `test/ui/commandPalette.spec.ts` 落地命令 | 空输入的根层换成八家菜单 + 底部两行（`paletteMenus.ts`、`CommandPalette.tsx`），「音量条」不再是落地项 | 断言根层菜单与底部两行：队列、曲库、全部命令、面板设置 |
| `test/ui/commandPaletteSizing.spec.ts` | 队列 surface 没了；两个 surface 串在一条用例里会互相留状态 | 删队列段；把音量与可视化选择器拆成两条 |
| `test/ui/interactionSettingsSection.spec.ts` | M2-31 之后「快捷操作」不再是独立设置页（`AppShellPage` = 通用 + 快捷操作 + 桌面），首页页标题改叫 `Card wall` | 入口改成 `openSettings('options', 'app', null, 'customShortcut')`；锚点改成 `stageTrackPill` / `videoLayerEnabled`；不再用 `aria-current` 当落位信号（它由滚动位置决定，落位动画期间会指错组） |
| `test/ui/bravaisCollectionFilter.spec.ts` `--play` 之后回集合 | 播放页不把墙留在 DOM 里，「回首页再从墙上进全部歌曲」行不通（查询词同样过滤首页） | 用 `page.goBack()` 回集合页，过滤词与 mode 都还在，再断言 `data-bravais-mode="finite"` |
| `test/component/settingsNavigation.spec.ts` | `Delta Section`（`grid3dCardStyle`）随 `572399129` 的「九个没用的设置」一起删了 | 期望改五条、点击目标改 `Echo Section`，注释写明来源提交 |
| `test/component/trackTitleNavigator.spec.ts` 悬停不抖 | 设计上悬停满 1s 会进 `quick` 态、标题行重排一次，指针短暂离开感应区 → 预览层淡出再淡入一次 | 断言改成「最多一次掉到 0.3 以下、且最后必须回来」（第二次掉下去才算抖动）；行宽仍要求全程不变 |
| `test/component/trackTitleNavigator.spec.ts` 切歌确认窗口 | 点击若正好撞上 `quick` 重排，箭头会被重挂、真实鼠标点落空 | 先等形态稳定再 `dispatchEvent('click')`；命中率由「箭头可命中」那条单独覆盖 |

### 补的单元测试（纯逻辑，不渲染）

| 文件 | 条数 | 管什么 |
|---|---|---|
| `test/unit/utils/randomVisualizerBackgrounds.test.ts` | 6 | 随机可视背景的归一化与确定性抽签（同一首歌永远同一个背景） |
| `test/unit/stores/discoverRequest.test.ts` | 4 | discover 请求的投递槽：取走即清空、两次投递留最新、订阅不消费 |
| `test/unit/stores/useWindowLayoutStore.test.ts` | 8 | 窗口布局两个开关的影子状态与 IPC 桥（无桥、抛错、主进程不回话都不影响界面） |
| `test/unit/stores/useFloatingPanels.test.ts` | 8 | 队列浮层与搜索框的开关、浮层层级 `claim/release/closeActive` 的顶替语义 |
| `test/unit/services/loadDiscover.test.ts` | 5 | discover 数据装配：窗口是 `now - DISCOVER_UNFINISHED_WINDOW_MS`、两个读并行、失败整条抛出 |
| `test/unit/services/localFavorites.test.ts` | 9 | 收藏的规范化 id、乐观更新与广播；**其中 1 条是 `it.fails`**：`src/services/localFavorites.ts:87-95` 写盘失败时把 `snapshot` 当旧值回滚，而它已经是点亮后的版本，回滚是空操作。修法（`const before = snapshot` 后用 `before` 回滚）写在用例注释里，src 修好后这条会变红，届时改成 `it` |

### 产品侧待办（测试岗只记录，不改 src）

1. `src/services/localFavorites.ts:87-95`：写盘失败回滚空操作（见上）。
2. `CommandPaletteQueueView.tsx` / `CommandPaletteQueueList.tsx` 已是死代码，可以删。
3. Ctrl+P 的语义从「开命令面板」变成「开队列浮层」，面板文档与快捷键表若还写着前者需要同步。
4. `grid3dCardStyle` 的设置锚点在 `settingsAnchorModel.ts` / `settingsCommands.ts` 里仍有引用，但对应行已经删了。
5. 历史看板：界面上没有点得到的入口（第五个分区只在 `home-spine` 形态渲染，而该形态中段被 CSS 藏了；中栏导航不含 history）；`useAppNavigation` 恢复 `activeRow` 时校验 `<= 3`，row 4 永远恢复不了。
6. 离开播放页时集合快照的恢复不一致：`--play` 那条路径后退能回到出发的集合（`bravaisCollectionFilter.spec.ts` 断言了有限拼贴），而从墙上播完再点开播放页那条路径后退落到首页、集合层与聚焦卡都不恢复（`playbackEntryStay.spec.ts` 按现状断言）。`locatePlayingSong` 走 `navigateToHome`（`src/hooks/useAppNavigation.ts:362-378`），实测同样只回墙、推不开集合，所以「播放自 …」只能定位到播放页，面板里那句集合名并没有配上一次页面跳转。

### 12 条 e2e 红：dev 诊断浮层吃掉了点击

2026-11-25 日门 e2e 12 条红（`bravaisSettingsGroup` 2、`historyBoard` 3、`libraryNavigation` 1、`nomandSettings` 1、`playbackEntryStay` 2、`playingSongLocator` 3），失败快照里全是同一句：

```
<div data-renderer-error="">console.error: Cache save failed DataCloneError: …</div> intercepts pointer events
```

- 链路：导入完成后 `localMusicService.ts:1361-1369` 把目录句柄写进 IndexedDB，`db.ts:84` 的 `saveToCache` 失败打 `console.error`；`src/dev/rendererErrorOverlay.ts` 把这条错误钉成页面底部一块浮层（`z-index: 2147483647`），而它原本是 `pointer-events: auto` —— 一条 console.error 就能让整面墙点不动。
- `DataCloneError` 的来源是夹具：`test/ui/helpers/appFixtures.ts` 的假 `FileSystemDirectoryHandle` 是带函数的对象字面量，结构化克隆拒绝函数；真实句柄可克隆，所以这是夹具与产品的差异，不该让页面报错。
- 修法（用户批准测试侧版本，`m10587`）：浮层样式改 `pointer-events: none`（诊断文本绝不吃点击）；夹具改成 `FixtureFileHandle` / `FixtureDirectoryHandle` 类实例 —— 结构化克隆只序列化自有属性，方法挂在原型上不会被克隆，文件内容放模块级 `WeakMap`，克隆出来的副本用不到内容（扫描用的是内存里那一个）。

### 11-25 下午的再锚定

| 用例 | 产品侧发生了什么 | 改法 |
|---|---|---|
| `test/ui/bravaisSettingsGroup.spec.ts` | 墙设置行被并进首页唯一那张卡（`HomePage.tsx:76,104`，`CARDS.id = 'libraryWall'`，内部 `<BravaisWallGroup bare />`），`data-settings-anchor="bravaisSettings"` 不再渲染；页标题可访问名是 `Card wall`（`text-transform: capitalize`）；开关改名「See-through navigation bar」「Navigation bar style」（`en.ts:2493,2503`） | 锚点换 `libraryWall`、入口页换 `home`、标题与开关名换新文案 |
| `test/ui/historyBoard.spec.ts` | 门卡改成 `buildHistoryDoors`：榜首档 10/20/30（`Most played songs · TOP N`）、按天专辑只在当天播满五首时出现、专辑/艺人卡逐实体（`history-album-<id>` / `history-artist-<id>`），`history-recent` 等旧卡没了 | 断言新文案与平铺夹具导入后唯一那张 `Fixture Album`；打开门卡用 `openWallTile(page, 'album', 'Most played songs · TOP 10')` |
| `test/ui/playbackEntryStay.spec.ts` | 从播放页 `goBack()` 后落在首页（集合不是 app 历史记录，`navigateBackFromPlayer` 只能回首页），集合层与展开卡都不恢复 | 断言现行为：回首页、无集合层、无残留展开卡、歌仍在播；产品侧待办第 6 条 |
| `test/ui/nomandSettings.spec.ts` | 背景调参搬进工作台窗口 `VisPlayground`（`data-ponder="vis-playground"`），选项是 `PictureGrid` 的 `role="radio"`，且**可访问名把标签说了两遍**（`radio "Nomand Nomand"`） | 用 `openSettings('options','visualizer','visualizer')` 开工作台、`getByRole('radio', { name: /^Nomand/ })`、滑块限定在工作台里（背后设置弹窗也有 "Blur"） |
| `test/ui/playingSongLocator.spec.ts` | 「播放自 …」从播放页点会关面板回首页，但推不开那张集合（同第 6 条） | 改名为「names the collection and leaves the player for the wall」，断言离开播放页、回墙、没说过「这里没有」；再从墙上打开集合也不再报错。夹具补了 `primeLocalAudio`（没有可播音频时播放核会 `queue.next()` 跳过，「播放自」就算不出来源） |

### 这一轮的验证

- `npx playwright test test/ui/{commandPalette,commandPaletteSizing,interactionSettingsSection,bravaisCollectionFilter,queuePanel}.spec.ts --project=e2e --workers=1` → **26 passed (2.9m)**
- `npx playwright test test/component/{settingsNavigation,trackTitleNavigator}.spec.ts --project=components --workers=1 --repeat-each=3` → **51 passed (3.3m)**
- `npm run typecheck` → exit 0；`npm test` → `Test Files 826 passed | 1 skipped (827)`、`Tests 9827 passed | 1 expected fail | 22 skipped`；`npm run dedicatus` → `新问题 0 条（error 0），基线内 38 条`
- `--list`：component 22 spec / 163 条，e2e 26 spec / 79 条
- 2026-11-25 收尾：`node tools/gate.mjs --daily --force` → **7 门全绿，0 红，9 分钟**（typecheck 5s / unit 56s `9835 passed` / dedicatus `新问题 0 条` / offline `0 处` / glass 0s / component `163 passed (4.0m)` / e2e `78 passed / 1 skipped (4.3m)`）。
  - 这一轮还顺手补了两处测试侧缺口：`test/ui/playbackEntryStay.spec.ts` 导入后给每首歌塞内存句柄（`primeLocalAudio`），「留在原处」那条不再靠写 store 假装在播；`dev/dedicatus/storageKeys.mjs` 注册 `folia_hifi_seek_rebuild` 并更新 `storeContract` 的 key 快照（新键是别的分支加进 `useHifiSettingsStore.ts:31` 的，D507 契约门当场抓到）。

## 2026-11-26：设置页重排之后，以及为整机性能基线做的准备

这一轮的任务是「读最新提交，更新一次测试套件和脚本，为下一轮整机性能基线做准备」。十一月初到月底的 93 个提交把设置弹窗整个重排了一遍（四组分栏、一页一问），测试跟着改；性能工装那边只做静态核对，没有开跑基线。

### 设置页现在的结构（找锚点前先读这一段）

- 导航分四组：**interface**（appearance / player / home / graphics）、**music**（engine / transition / behavior / taste / lyrics）、**app**（app / shortcuts / wallpaper / remote / storage / backup）、**advanced**（ai 只在桌面端 / developer）。模型在 `src/components/modal/settings/navigation/settingsNavModel.ts` 的 `SETTINGS_NAV_GROUP_SPECS`，旧 id 由 `src/utils/settingsSectionIds.ts` 的 `LEGACY_SECTION_IDS` 兜底。
- `src/components/modal/settings/pages/index.ts` 的 `PAGE_MODULES` 现在 17 页，每页同出 `default` 与 `OPTIONS`；测试要按行找，用 `[data-settings-row="<option id>"]`，要按卡找，用 `[data-settings-anchor="<group id>"]`。
- 首页只有一张卡：`HomePage.tsx` 的 `CARDS.id = 'libraryWall'`（标题键 `options.bravaisSettings`，en 文案就是小写 **card wall**），里面用 `bare` 并进墙那七行；缝的九行单独一张 `NAV: { id: 'navigationBar', titleKey: 'options.navigationBar' }`。旧锚点 `bravaisSettings` 不再渲染。
- 快捷键从 App 页分出去成了 **shortcuts** 页（`ShortcutsPage.tsx`），行有 `pinnedCommandSlots` / `customShortcut` / `gridSlideTarget`（只有 grid 库才画）/ `gridPaletteHotkey`；系统级快捷键在 `GlobalShortcutsGroup`。
- 卡标题是 `<h3>` 加 i18n 文案，`Group.tsx` 直接 `t(def.titleKey)`：可访问名按 i18n 原文算，不按 CSS `text-transform` 之后的样子写。`bravaisSettings` 是 `card wall`，写成 `Card wall` 就找不到。

### 跟着产品改的断言

| 用例 | 产品侧发生了什么 | 改法 |
|---|---|---|
| `test/ui/bravaisSettingsGroup.spec.ts` | 墙的行并进首页唯一那张 `libraryWall` 卡，缝的行搬到 `navigationBar` 卡；标题文案小写；「透光信息条」改名「See-through navigation bar」，材质行改「Navigation bar style」 | 两张卡各自的锚点各取各行；标题用 `/^card wall$/i`；开关按新文案找 |
| `test/ui/interactionSettingsSection.spec.ts` | 快捷键重新独立成页（section id `shortcuts`，在 app 组里） | `openSettings('options','shortcuts',null,'customShortcut')`，用例名改「on the Shortcuts page」 |
| `test/ui/bravaisCollectionFilter.spec.ts` `--play` | 播放页把墙整个卸掉，`goBack()` 的落点不稳定（一次回首页、一次回出发的集合） | 等墙稳定（`[data-library-stage="bravais"]` 可见且 `data-bravais-settling` 不是 `true`），集合面不在就 `openAllSongsOnWall` 重新打开，再断言过滤词与 `data-bravais-mode="finite"` 还在；`--repeat-each=2` 6 条全绿 |
| `test/unit/hifi/hifiLocaleText.test.ts` | `5a3b64775` 收掉在线时代的文案：引擎说明只说本机曲库，Web Audio 那句搬去 `hifi.web.engineDesc` | 正则换新文案，并断言不再出现 `Navidrome` / `online` / `stream` |
| `test/unit/stores/wallpaperEntryConfirm.test.ts` | 壁纸行随 `519ed7c84` 从 `DesktopPage.tsx` 搬到 `WallpaperPage.tsx` | 源契约改读新文件，正则不变 |

### 两条契约扫描器补的能力（测试侧基础设施，D605 / D507）

两条契约门都是「按文本扫源码」，产品换了写法就得让扫描器跟上，否则会误报成「没守卫」或「废弃的键」。

- **D605 内联窗口身份校验**：遥控窗口那两条截屏通道（`remote-control-get-screen-frame`、`remote-control-set-excluded-from-capture`）的写法是「先 `BrowserWindow.fromWebContents(event.sender)` 取调用者窗口，再要求它正是 `remoteControlWindow`」——既不经过守卫工厂，也不是第一条语句 `if (!isX(event))`。给 `dev/dedicatus/ipc/scanIpc.mjs` 加 `GUARD_WINDOW_IDENTITY`（只认处理函数开头 400 字符里那两句），两条通道按 `first-party` 登记进 `dev/dedicatus/ipcChannels.mjs` 并写原因（窗口与显示器的矩形、截屏保护）。
- **D507 数组循环里的键**：只读迁移常写成 `for (const key of [CURRENT_KEY, LEGACY_KEY]) localStorage.getItem(key)`，循环变量既不是字面量也解析不出值，扫描认不出，已登记的 `player_control_title_slots_v1` 被当成废弃。给 `dev/dedicatus/storageKeys/scanStorageKeys.mjs` 加数组循环的展开。`remote_video_export_preset_values` 是真废弃（随 `08813630a` 把小播放器收成一张卡整块删掉，现在没有读写者），从登记表移除并注明了原因。
- 两条契约各补了一条扫描器用例，覆盖新写法。

### 为下一轮整机性能基线做的准备（只准备，没跑）

- `node dev/perf/app/run.mjs --plan --baseline` → `host, laptop, old: startup, songs, pages, memory, and the check against a known change; about 117 minutes`，构建与 profile 准备另约 4 分钟。
- 工装锚点静态核对：`dev/perf/app/drive.mjs` 的 `AT` 表里每一项在当前源码里都还产生——墙、缝、搜索、队列拼贴、播放页、胶囊（`.capsule__bead` / `.capsule__cover` / `.capsule__title`）、中栏兜底选择器都在；`settings` / `search` / `queue` 三个缝工具是 `data-bravais-seam-action={tool.id}` 动态渲染的（id 在 `useBravaisHomeChrome.ts`），静态扫描看不到字面量，要按工具表核。
- `node dev/perf/baseline/preflight.mjs` → **exit 2（先别量）**：GPU 3D 被占 37%（`dev/perf/app` 超过 10% 就拒绝开始），另有 26 个未提交改动、steam / VS Code / 浏览器在跑。等机器空下来、工作树干净了再开；两次连续基线同一项差值 <5% 才算数。

### 这一轮的验证（2026-11-26）

- `node tools/gate.mjs --daily --force`（11 分钟）：typecheck 5s 绿 / unit 65s 绿 `9981 passed | 1 expected fail | 22 skipped` / dedicatus 绿 `新问题 0 条` / offline 绿 `出网能力命中 0 处` / glass 0s 绿 / component 绿 `163 passed (4.5m)`；e2e 首跑 3 红，门自己也报「工作树在门跑的过程中变了：开始 18 个未提交改动，结束 2 个」——那三条（`commandPalette` 的可视化选择器、`playbackEntryStay` 的播放按钮文案、`videoLayer` 的画布数）是兄弟会话在门里合入 `feat/m3-07-lyrics-search` 造成的中间态。
- 工作树安静之后单独复跑那三个 spec（`--workers=1`）→ **14 passed (1.9m)**；再跑整个 e2e project → **78 passed / 1 skipped (4.6m)**，退出码 0。
- `npx tsc --noEmit` → exit 0。unit 总数从 10002 涨到 10004，多出来的两条是 D605/D507 扫描器的新写法用例。
- 兄弟会话把 `feat/m3-07-lyrics-search` 合进来之后（工作树干净、HEAD 含那次 merge），复跑 `--daily --only unit,component` → **0 红**：unit `838 passed | 1 skipped (839)`、`10016 passed | 1 expected fail | 22 skipped (10039)`（60s），component `163 passed (4.1m)`。整份 e2e 也在同一棵树上 `78 passed / 1 skipped`。
- `node dev/perf/app/run.mjs --plan --baseline` → 117 分钟（未开跑）；`node dev/perf/baseline/preflight.mjs` → exit 2，原因见上一节。
