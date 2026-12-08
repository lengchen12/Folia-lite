# 教程：移除 Ponder，保留文字框架

> 2026-11-15 决定。范围是 **M2-12**（移除交互教程 + 框架）与 **M3-10**（文字内容分批补）。
> 结论：按 G / 悬停 / 长按的 Ponder 交互教程整体退场；设置里的「教程」保留一个静态框架，只放当前真实存在的功能，正文后续用文字补，不再做逐控件动画。

## 一、为什么整体退场

- `src/components/ponder/` 141 个文件、66 个 surface、42 个 target、107 章、1,092 个步骤、4,729 行 target 数据。
- 42 个 target 与 `playerBar.geometry.ts` 的 git history 都只有 `d4869700e`（M0 导入上游），此后零修改；教程仍讲 Navidrome、在线搜索、私人 FM、账户页、Stage、在线歌词匹配，而这些都已删除。
- 42 个 id 里还有 6 个只在 `src/types/ponder.ts` / 旧 surface 里、没有 target 文件：`grid-action-button`、`local-metadata-match`、`local-track-sorting`、`online-collection-actions`、`lyric-match`、`sign-in`。
- 维持它需要每改一次 UI 就回写 target、geometry、四语言文案；成本高于收益。文字教程没有锚点，不会随布局漂移。

## 二、删什么

### 入口与交互

- `src/App.tsx`：`PonderHost` import 与 `<PonderHost />`。
- 按 G / Ctrl+G / 长按：`usePonderHoldToEnter`、`usePagePonderShortcut`、`usePonderHoverProbe`、`PonderHintCapsule`。
- 触屏按钮：`PagePonderTouchButton` 与 `showPonderTouchButton` 设置。
- 启动门：`useStartupExperienceGate` 的 `'ponder'` 分支、`UserGuideModal`（整个 Ponder onboarding 弹窗）。
- 连点循环提示：`services/ponder/loopShuffleHint.ts` 与 `playerControlSlotActions.ts` / `SoundTiles.tsx` 的 `noteLoopButtonPress` 调用；`status.loopShuffleHint*` 文案。
- 设置：`GeneralPage` 的 `ponderHints` / `ponderTouchButton` 两组，`settingsAnchorModel` 的 `ponderHints`。
- 命令面板：`ponder-current-page`、`settings-ponder-hints`、`ponder-hints-always/unseen/off`、`ponder-touch-button-toggle`，以及 `buildSettingsCommandContext` 里的 `ponderHintVisibility` / `showPonderTouchButton`。
- 设置帮助页：`HelpPage` 的 Ponder 磁贴（改为新的「教程」入口），`UserGuideModal` 的 `openCurrentPagePonder`。

### 实现本体

- 删 `src/components/ponder/**`（141 文件）、`src/services/ponder/**`、`src/hooks/usePonderHoverProbe.ts`、`src/hooks/usePonderSessionKeys.ts`、`src/stores/usePonderStore.ts`、`src/utils/ponder/**`、`src/types/ponder.ts`。
- 删 `test/unit/ponder/**`（28 个 spec 与快照）、`test/ui/ponder.spec.ts`。
- 删 i18n 的 `ponder.*` 全命名空间（目标名、场景、字幕、锚点标签、onboarding）、`help.ponder*`、`options.ponder*`、`status.loopShuffleHint*`。
- `data-ponder` / `data-ponder-*` 属性第一阶段**保留**：它们只是静态属性，不挂监听；等对应组件下次改动时顺手删，避免这次把 100+ 处 UI 标记一起扫。

### 启动门改造（容易漏）

移除 Ponder 这一步后，`hasFinishedThisRelease` 不能再依赖 `lastSeenGuideVersion === appVersion`，否则「发行说明」会在每次启动时重新弹出。改成：

- 发行说明仍按版本记录（`folia_last_seen_guide_version`）；
- 播放去向 / 库界面选择仍按安装记录；
- 整个启动序列在「播放去向」完成后即结束，不再有第三个 blocking surface。
- `lastSeenGuideVersion` / `isUserGuideModalOpen` 等设置键可以保留为废弃键，避免老配置迁移；不再读写。

## 三、留下什么

### 入口

- 设置 → 帮助页：把原来的 Ponder 磁贴换成「教程」，打开新的 `TutorialPage`。
- 帮助页原有的快捷键、播放键、支持、版本信息全部保留。
- 命令面板保留一条「打开教程」（可选），不再有「当前页教程」。

### 框架

- `src/components/tutorial/TutorialPage.tsx`：静态页面，左侧分类，右侧文章列表 / 正文；Esc 返回；不做逐控件高亮、不做时间线、不引 anime.js。
- `src/components/tutorial/tutorialCatalog.ts`：分类、文章标题、摘要、状态、正文（或正文模块）。状态：
  - `ready`：已有文字；
  - `draft`：有草稿，待校对；
  - `planned`：只有标题与摘要；
  - `blocked`：等功能完成（注明 M2-xx）。
- 第一版只放 `planned` 与少量 `ready`，页面显示「正文待补充」，不出现死链接。

### 目录（与实际进度对齐）

| 分类 | 文章 |
|---|---|
| 开始使用 | 界面总览、快捷键、首次导入、播放基本操作 |
| 曲库与墙 | 文件夹监视与重扫、封面与歌词、Bravais 墙、信息条与缝、合集页 |
| 播放与队列 | 底部控制条、右侧面板四页、播放页、队列与打乱、播放后去向 |
| 搜索 | 五字段搜索、范围与排序、墙 / 列表 |
| 设置 | 外观、音频与 Hi-Fi、存储与清理、实验 |
| 进阶 | 自动混音、壁纸（Windows）、桌面歌词（待 M2-06 拍板） |

- 不写：在线平台、Navidrome、私人 FM、Stage、账户登录、在线歌词匹配、云端同步。
- 「播放页」「存储与清理」「桌面歌词」在功能落地前标 `blocked`，不写臆测内容。

## 四、文字内容顺序（M3-10）

先写用户最常撞到的 8 篇，每篇 300–800 字 + 必要的快捷键表：

1. 界面总览
2. 首次导入
3. 底部控制条
4. 右侧面板四页
5. Bravais 墙与信息条
6. 五字段搜索
7. 队列与打乱
8. 设置里的音频 / Hi-Fi

之后按「用户问一次补一篇」推进；不设固定排期。

## 五、验收

- 按 G / Ctrl+G / 长按不再出现任何教程层、提示胶囊或触屏按钮。
- 设置 → 帮助页只有「教程」入口；打开后是静态框架，六个分类都在，未完成项明确标「待补充 / 随 M2-xx」。
- 启动不再弹 Ponder onboarding；发行说明与播放去向仍按原逻辑只出现一次。
- 命令面板搜不到 Ponder 命令；`ponder.*` i18n 键为 0。
- `tsc` 0；单测删掉 Ponder 后全绿；`dedicatus` 0/43；`check-offline` 0。
- 旧 localStorage 中的 Ponder 键不影响启动（保留但不读）。

## 六、工作量

| 步骤 | 内容 | 估时 |
|---|---|---|
| M2-12a | 断入口、启动门、设置、命令面板、提示 | 0.5–1 天 |
| M2-12b | 删 141 文件 + services/hooks/store/types/utils + 28 测试 | 0.5 天 |
| M2-12c | 新 `TutorialPage` + `tutorialCatalog` + 帮助页入口 + 命令 | 1 天 |
| M2-12d | i18n 清理、测试、文档、codemap | 0.5 天 |
| **M2-12 合计** | | **2–3 天** |
| M3-10 | 先写 8 篇文字教程 | 2–4 天 |
