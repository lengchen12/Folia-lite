# 命令面板收口（B 档）

> 2026-11-17 定稿。用户拍板「按 B 做」：面板瘦回命令行，把「有连续值的控件」和「整页设置项」搬回各自的家。
> 关联路线图条目：M2-18。

## 一、现状（只读盘点）

- 规模：`src/components/command-palette/` 共 101 个文件；`CommandPalette.tsx` 751 行、`useCommandPalette.ts` 31.7 KB、`types.ts` 29.6 KB、`settingsCommands.ts` 49.9 KB。
- 命令：约 59 条，按组统计 `settings` 25、`visualizer` 11、`playback` 6、`libraryWallLook` 4、`navigation` 4、`hifi` 2、`lyricExport` 2，其余 1–2 条。其中 20 条声明 `requiresInput`、18 条声明 `surface`。
- surface：`surfaces/` 31 个文件、2,449 行、113.7 KB。契约在 `surfaces/types.ts`：`presentation`（overlay/inline）、`backdrop`（blur/clear）、`keepsClearOfPlayerBar`、`load`、`mapProps`、`inputProps`、`buildMatches`、`onSubmit`、`onQueryChange`、`onEscape`、`onKeyDown`、`useLiveQuery`。
- 三种外壳：inline（唯一使用者 `filterViewSurface.ts`，就地顶替过滤框）、capsuleFrame（从播放胶囊长出，`isReversedList`，输入行在底）、overlay（`fixed inset-0 z-[150] pt-[18vh] max-w-2xl`）。
- 面板外的固定位：`PinnedCommandRow` 三颗，默认 `playback-prev` / `playback-next` / `panel-queue`，存 `command_palette_pinned_commands_v1`；胶囊形态放面板上面（`placement='above'`），浮层形态放下面。
- 首屏 10 条：`DEFAULT_LANDING_COMMAND_IDS` = `queue`、`search-current`、`playback-volume`、`playback-next`、`playback-prev`、`playback-shuffle`、`playback-loop`、`panel-queue`、`settings-options`、`settings-appearance`。
- 行版式：36px 图标框 + 标题 + **mono 别名 chip**（`getCommandPrimaryTerm`：首个 ASCII 触发词，否则英文标题首词，否则 id）+ **大写组名** + 描述 + 选中时「↩ 执行」。

## 二、诊断：五种割裂来自同一个决定

那个决定是「命令可以要一个参数，参数区可以整块换成一个任意控件」。它让面板同时承担了三种语义：

1. **搜索命令** —— 面板最擅长的部分。
2. **就地编辑参数** —— 音量、睡眠定时这类连续值控件被塞进面板，于是输入框和 surface 各有一套提交路径（滑杆松手提交、数字回车提交）。
3. **整页设置** —— 字幕、减少动效、网格卡片、墙外观、歌词分段、歌词导出、套件、可视化选择都长成了整页 UI，等于在应用里又长了一个应用。

由此派生的其余四处：

4. **外壳分裂成三种**，关闭语义也跟着分三种：inline = 退出过滤、capsule = 收面板、overlay = 关浮层。
5. **同一状态两个家**：8 块 surface 与设置页重叠，改了这边那边不知道。
6. **面板外还有入口**：三颗固定位按钮直接执行命令，与面板平行。
7. **行内噪音**：mono 别名本是搜索索引的副产物，被渲染成了 UI 元素；首屏 10 条里 6 条胶囊上已有。

## 三、B 档目标形态

一句话原则：**连续值与设置项不进面板；离散列表与一次性动作留在面板。**

- 面板只负责「搜索 → 跳转 / 执行」，行版式回到「图标 + 标题 + 一行说明」。
- 有连续值的东西（音量、睡眠定时）回到胶囊或面板控件；整页设置项回到设置页。
- 列表型 surface 保留：它们本来就是「换一种数据源的搜索结果」。
- 两种外壳保留（overlay / capsuleFrame 是同一内容的两种入场），`inline` 只服务「就地过滤」，不再作为命令的伪装。

## 四、surface 处理清单

| surface | 体量 | 处置 | 目标家 |
| --- | --- | --- | --- |
| `queueSurface` + `QueueSurfaceView` | 102 + 35 行 | 保留 | 列表型，与搜索同源 |
| `pickerSurface` + `PickerSurfaceView` | 39 + 162 行 | 保留 | 需要可视化预览，`backdrop:'clear'` 的特例 |
| `librarySuitePickerSurface` + view | 68 + 106 行 | 保留 | 列表型，套件只有 2–3 项 |
| `lyricExportSurface` + view + parts | 16 + 192 + 170 行 | 保留 | 一次性任务，面板正合适 |
| `lyricSegmentationSurface` + 清单 + 操作条 | 103 + 275 + 63 + 120 行 | 二期再定 | 任务型工具，搬进设置页会更复杂 |
| `volumeSurface` + `CommandPaletteVolumeControl` | 54 行 + 8.8 KB | 搬走 | 面板 `ControlsTab` 的 `VolumeRow` + 胶囊音量键直调 |
| `sleepTimerSurface` + view | 49 + 6 行 | 搬走 | 设置 → 播放 新建「睡眠定时」组 |
| `subtitleSettingsSurface` + view | 22 + 117 行 | 搬走 | 设置 → 歌词 新建「字幕」组 |
| `reduceMotionSurface` + view | 18 + 17 行 | 搬走 | 设置 → 图形，已有 `MotionReductionSettingsSection` |
| `gridViewCardsSurface` + view | 17 + 17 行 | 搬走 | 设置 → 外观 新建「卡片」组 |
| `libraryWallLookSurface` + view | 268 + 108 行 | 搬走 | 设置 → 墙外观，已有 `BravaisWallGroup` |
| `executeModeSurface` + view | 45 + 71 行 | 搬走 | 设置 → 交互 |
| `latticePosterTintSurface` + view | 21 + 16 行 | 搬走 | 并入墙外观组 |
| `filterViewSurface` | 59 行 | 保留 inline | 它本来就是「过滤器」，不是命令 |

搬走 8 项之后，`surfaces/` 从 31 个文件降到约 14 个，面板里不再出现整页表单。

## 五、三刀

### 刀 1 · 表面收口（0.5–1 天）

1. 行版式两层：删掉 mono 别名 chip 的渲染（搜索索引仍保留 `getCommandPrimaryTerm`，只管检索与「点全部命令回填输入」）；组名只在 `isShowingAllCommands` 的全命令列表里作分节头显示，搜索结果里不显示。
2. 首屏去重：`DEFAULT_LANDING_COMMAND_IDS` 删掉胶囊上已有的 6 条（prev / next / volume / shuffle / loop / panel-queue），保留 `queue`、`search-current`、`settings-options`、`settings-appearance`；首屏上限 6 条。
3. 固定位并进面板：三条固定命令作为首屏顶部「常用」三行（保留 storage key 与默认值、保留可换的能力），面板外不再渲染 `PinnedCommandRow`，`placement='above' | 'below'` 一并删掉。
4. 验收：胶囊形态与浮层形态的首屏内容一致；无别名 chip；无面板外固定位。

### 刀 2 · 把 8 块设置项搬回家（2–3 天）

每一项都按同样三步走，**只换 UI 不换设置键**，避免数据迁移：

1. 在目标家补 UI（复用现有 store / 设置键 / 分组组件）。
2. 命令保留为「跳转到该设置项」（`settings-anchor` 机制已有），删掉它的 `surface` 与 `requiresInput`。
3. 删掉对应的 view / control 文件与只服务它的 i18n。

音量单独处理：胶囊音量键改为直接弹一条小浮动音量条（快捷行里已有 volume 按钮），面板里回 `ControlsTab` 的 `VolumeRow`；删除 `CommandPaletteVolumeControl.tsx` 与 `volumeSurface.ts` 的 surface 部分。**2026-11-18 更新**：`VolumeRow` 已随播放页面板齿轮一并删除（`ControlsTab.tsx` 现在只剩场景行 / 分组线 / 音效磁贴 / 均衡器），音量只剩胶囊浮动滑杆与设置页两处；另新增 `panel-open` / `player-transparent-background-toggle` / `animation-intensity-cycle` / `wall-look-cycle` / `wall-poster-tint-toggle` / `wall-lights-toggle` 六条命令。

### 刀 3 · 收口（0.5–1 天）

- 更新 `surfaces/index.ts` 注册与 `CommandPaletteSurface` 的空分支；删掉搬走后只剩 import 的文件。
- 测试：`test/unit/command-palette/` 的命令注册、surface 契约、`commandRegistryContract` 快照；e2e 的 `commandPalette.spec.ts`、音量相关用例。
- i18n 四语（en / in / vi / zh-CN）：删搬走的 surface 文案，保留命令标题（改为「打开设置」类）。
- `npm run codemap` 更新 `docs/CODEMAP.md`；`plans/player-chrome.md` 里「点胶囊开命令面板」的链路说明同步（音量不再走面板）。

## 六、验收

1. 面板首屏不超过 6 条，且与胶囊上已有的按钮不重复。
2. ~~59 条~~ **61 条**命令逐条过一遍（2026-11-18 深夜 M2-26 新增六条后为 61）：没有一条会打开「整页表单」（列表型与内联过滤除外）。
3. 音量在面板与胶囊两处都能调，但只有一条控件路径，且拖拽即时生效。
4. 睡眠定时在设置页可设、胶囊槽位可打开，改完两处显示一致。
5. 8 块设置项在设置页可见，改完回面板再改不会出现双值。
6. `inline` 过滤仍可用，Esc 语义仍是「退出过滤」。
7. 门禁：`tsc` 0、`npm test`、`test:component`、e2e、`dedicatus` 新增 0、`check-offline` 0。

## 七、风险

- 8 块设置项的键分散在 `useSleepTimerStore`、`useLyricSettingsStore`、`useVisualizerSettingsStore`、`useHomeLayoutSettingsStore` 等处；搬迁只动 UI，键不动。
- `backdrop: 'clear'` 与 `keepsClearOfPlayerBar` 两个特例原本就是给墙外观与字幕用的，搬走后可以删——但要先确认可视化选择器不需要 `clear`。
- 歌词分段是任务型工具，本轮不搬；若以后要搬，先补一个「歌词工具」入口页，不要直接塞进设置页。

## 八、不做

- 不重写命令注册表与搜索索引。
- 不合并 overlay 与 capsuleFrame 两种入场（它们只是入场不同）。
- 不删 `@` / `--` 语法（队列与过滤仍在用）。
- 不做命令面板的自定义配置。

## 九、落地记录（2026-11-17，分支 `feat/m2-18-command-palette`）

刀 1 `96022ca96`：行版式删掉别名 chip 与大写组名（标题一行）、首屏 `DEFAULT_LANDING_COMMAND_IDS` 从 10 条收到 4 条（`queue` / `search-current` / `settings-options` / `settings-appearance`）、三条固定命令并进面板作首屏顶部「常用」行、面板外不再渲染 `PinnedCommandRow`（`placement` 两种位置一并删）、四语加 `commandPalette.frequent`。

刀 2 五笔：
- `6904da7ea` 四块编辑器回设置页：网格卡片外观 → 外观 `gridViewCardSettings`；海报墙叠色 → 播放 `playbackEntryView`；减少动态效果 → 图形 `graphicsMotion`；墙面外观四条 picker → 已有的 `settings-bravais`（`bravaisSettings`）。命令降级成 `createSettingsAnchorCommand` 跳转，9 个文件（605 行）删除，命令数 59 → 55。
- `0d9c17424` 睡眠定时：**保留打字**（用户定），只删 surface，时长搬进设置 → 播放的新组（开关 + 小时/分钟两条滑杆 + 倒计时脚注）。
- `fbd3fd119` 字幕：surface 与 `SubtitleSettingsSurfaceView` 删除，七行搬进设置 → 歌词的新组 `subtitleSettings`，命令改跳转，仍是胶囊动作（`createSettingsAnchorCommand` 因此接受 `capsuleAction`）。
- `168d07bf9` 音量：删 `CommandPaletteVolumeControl.tsx` 与 `volumeSurface.ts` 的 slider 部分，`playback-volume` 只留 0–100 输入；HiFi 固定音量规则搬到 `command-palette/hifiVolume.ts`。
- 刀 3：`surfaces/` 从 31 文件降到 17（六个 surface 留存：queue / picker / librarySuitePicker / lyricExport / lyricSegmentation / filterView），四语与快照收口，`npm run codemap` 重生成。

偏差两条（都在提交说明里写了原因）：

1. **执行模式没搬。** `executeModeSurface` 不是「整页设置」，它是面板的输入模式：`useLiveQuery` + `onQueryChange` 在键入缓冲命中唯一快捷键时立刻执行命令，`mapProps` 给的是「还能按哪些键」的自学清单。搬到设置页等于删掉 `:` 这个功能（或退化成一张只读表）。要搬迁得先给面板加一个「快捷键缓冲」的内置分支，属于重写面板，不在 B 档范围。
2. ~~音量的胶囊键改为打开输入框~~ **已改回浮动条（2026-11-17 追加）**：用户否掉了输入框方案。现在胶囊音量键弹一条 `CapsuleVolumeBar`（浮在胶囊上方 8px、材质与胶囊同一套），拖动只预听（走 App 的 `handlePreviewVolume`，不写设置）、松手才落盘；面板 `ControlsTab` 的 `VolumeRow` 仍是面板内唯一的滑杆，命令的 0–100 输入也没删。拦截点在 `FloatingPlayerControls` 的 `resolvedSlotContext.invokeCommandById`，命令本身不动。

音量那条另有一笔：`src/components/floating-player/CapsuleVolumeBar.tsx` + `volumeTrack.ts`（几何与读数，纯函数），`FloatingPlayerControls` 只负责开合与拦截派发，`buildAppOverlaysModel` 把 `volume`/`isMuted`/`previewVolume`/`setVolume`/`toggleMute` 从 App 转进去。

验收对照：首屏 4 条且与胶囊不重复；命令里不再有整页表单（`v 40` 与睡眠定时的 `30` 仍是一次性输入）；音量三处能调（胶囊浮动条、面板 VolumeRow、命令输入）但拖动路径只有两条、且都不会逐帧写设置；睡眠定时与字幕两块在设置页可见；`inline` 过滤与 Esc 语义未动；门禁见各笔提交。
