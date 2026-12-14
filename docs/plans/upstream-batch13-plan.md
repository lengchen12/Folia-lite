# 上游第十三批移植计划书

日期：2026-12-14　基线：`dev` @ `a2b5857d9`（`chore(logs): 收掉四处会灌屏的日志`，工作区干净；其下是 `bc9e49e64` Release 2026-12-14）
上游镜像：`D:\Code Env\Dev\folia-major` @ `a6f58ae29`（v0.8.3）

> 先更正一处说法：上一轮我写「本仓 0.1.0 基线」不准确。`src/components/app/dialogs/StatusToast.tsx` 自 fork 导入（`b4ff24a5c`）后**没有后续提交**，但仓库整体早已前进到上面这个 HEAD。本计划全部按 `bc9e49e64` 的现状写，不按导入版。

## 一、范围（已定）

做：

| 编号 | 事项 | 形态 |
|---|---|---|
| A | toast 视觉改版 | 只取视觉层，**位置不动**（底部居中） |
| B | 歌单批量移除 | 只做歌单页；**星级歌单的「移除」= 清零评分** |
| C | 忽略规则 UI | 挂进现有 `StoragePage`，砍掉在线部分，不做新页面/命令面板入口 |

不做：书背/目录双栏、播放页编辑与还原、在线曲库相关、`LocalLibraryPage`、Ofla/命令面板入口。

---

## 二、项目 A：toast 视觉改版

### A1 目标效果

保持单张、底部居中（`AppDialogs.tsx` 的 `bottom-[176px] grid justify-items-center` 不动），只换卡片本身：

1. **图标砖**：40px 圆角方块承图标；错误红、成功绿、加载中走 `LoadingBars`、其余走主题色淡底。（本仓没有 provider 图标组件，`providerId` 只用于文案，砖里不放 provider 标。）
2. **主题色卡片**：边框/底/阴影由当前主题推导（`useSettingsKitTheme().theme` 的 `accentColor`/`primaryColor`，缺省回退现有 `--toast-*` 变量）；日间模式另有一套。
3. **环形倒计时**：右侧 48px 环（`pathLength=100`、周长归一，剩余时间 = 环的剩余弧），悬停/聚焦时 `animation-play-state: paused`，与现有 `holdStatusMessage` 同源；环体用主题色，末 1s 变红。
4. **副标题**（`subtitle`）：主行下方一行弱化文字，最多一行省略。
5. **关闭按钮**：右上角 ×，只关自己（本仓单槽，`setStatusMessage(null)` 即可）。
6. **进场**：从右 24px 滑入 + `layout="position"`；退场沿用现在的上移淡出；`is-calm` 下全部降为纯淡入淡出。

**保持不动**：悬停展开第二行（`quote` 全文 + `countdown.text`）、`chip`、动作/取消按钮、`persistent` 语义、`role=status`/`aria-live`、`usePlayerOverlayObstacle('status-toast')` 占位、`useGlassSurface({preset:'toast'})`。

### A2 文件级改动

| 文件 | 改动 | 行数 |
|---|---|---|
| `src/components/app/dialogs/StatusToast.tsx` | 重写渲染层（砖/环/关闭/副标题/滑入）；`rest()`、`holdStatusMessage`、`opens` 判定保留 | ~140 → ~200 |
| `src/components/app/dialogs/statusToast.css` | 新增 `.status-toast-icon-tile`、`.status-toast-ring`、`.status-toast-subtitle`、`.status-toast-close`；改根卡片的边/底/阴影；删旧的 `.status-toast-fill` | +120 / −40 |
| `src/stores/useStatusMessageStore.ts` | 新增 `toastRevision`（`setMessage` 每次替换 +1）；供环重启动画 | +8 |
| `src/types.ts` | `StatusMessage` 增 `subtitle?: string` | +2 |
| `src/components/app/dialogs/buildAppDialogsModel.ts` | 透传 `subtitle`、`toastRevision` | +4 |
| `src/components/app/dialogs/AppDialogs.tsx` | 把 `toastRevision` 传进 `StatusToast`（`key` 仍用 `toastKey`） | +2 |

合计 6 文件、约 +280/−60，落在 400 行上限内。

### A3 关键机制

- **环**：`const remain = 1 - elapsed / duration`，`strokeDasharray: 100`、`strokeDashoffset: 100 * (1 - remain)`；`persistent` 时环不画、关闭按钮常显。
- **计时暂停**：现有 `holdStatusMessage(on)` 已把全局钟停住；环用 CSS `animation-play-state: paused`（`.status-toast.is-open` 或 `held` 时）+ 重挂载时以 `toastRevision` 作 `key` 重启。
- **主题色**：`useSettingsKitTheme()` 在 `AppShell.tsx:285` 已包住整个 App，toast 可直接取；`theme` 为空（默认主题）时只用 CSS 变量，保证求解器/日间两态都不炸。
- **provider 图标**：复用 `src/components/app/ProviderIcon`（已有，`providerId` 已由多条消息带上）。

### A4 明确不做

- 多张堆栈、频道归并、每张卡独立时钟 —— 本仓 store 是单槽（`message` / `held`），做堆栈要动 79 个调用点，收益为零。
- 不做 `toastChannel`、不改 `setStatusMessage` 签名。

### A5 测试

- `test/unit/app/statusToast.test.tsx`（新）：砖的四种状态类名、环在 `persistent` 下不画、悬停时 `holdStatusMessage(true)` 被调、关闭按钮只调 `setStatusMessage(null)`、日间/夜间类名、`subtitle` 省略号。
- 现有 store 测试补 `toastRevision` 递增。

### A6 验收（开窗）

1. 播放一首没封面的歌 → 真错误：红砖、红环、可关。
2. 导入完成 → 绿砖、主题色环跑满消失。
3. 悬停 → 第二行展开、环停住、移开继续。
4. 日间模式切换 → 两种配色都不糊。
5. 窄窗（< 520px）不溢出、不压到播放条。

### A7 风险

- 主题色在「封面取色」主题下对比度可能不够：环与文字用 `onAccentColor()` 同款判断，不要直接白字压浅色主题。
- `useGlassSurface` 与新的 `background` 叠加可能发灰：卡片底色走 `color-mix` 半透明，别不透明。

---

## 三、项目 B：歌单批量移除（星级 = 清零评分）

### B1 语义定义

| 当前页 | 判定 | 提交时做什么 | 数据接口 |
|---|---|---|---|
| 星级货架（收藏 5 心 → 1 心） | `ratingOfPlaylist(playlist) !== null` | **清零评分**：从所有评级货架摘掉，并更新「上次评分/听歌证据」 | `rateSong(id, null)`；批量新增 `rateSongs(ids, null)` |
| 自建 / 外部歌单 | `playlist.kind === 'user'`（含导入的 m3u） | 只移出成员 | `removeSongsFromLocalPlaylist(playlistId, ids)`（经 `port.local.removePlaylistSongs`） |
| 只读集合（在线/每日推荐） | `capabilities.canEdit` 为假 | 不显示选择入口 | — |

要点：**「移除」在星级货架上不是删成员，是清零**。这样 `collectSongRatings` 读数、`rememberLastRating`（下一首自动点赞的起点）、`recordRatingChange`（品味统计）三处不会互相打架——今天单首移除直接走 `removeSongsFromLocalPlaylist`，评分读数会变、但 `lastRatings` 不变，本身就是一个已存在的小不一致。

### B2 交互规格

1. 入口：歌单页底部操作条加「选择」（与首页目录批量同一心智），列表/墙进入选择态。
2. 选择态：卡片右上角圆形勾选；列表行左侧勾选；顶部显示「已选 N / 共 M」；底部条：`播放`、`入队`、`全选/清空`、`移出歌单`（危险色）、`取消`。
3. 提交：先弹确认（沿用 `BravaisSeamForm` 的 `confirm-delete` 形态），文案按 B1 分两种：
   - 星级货架：「清零 N 首的评分？它们会从所有星级里摘掉，下一首自动点赞的起点也会重置。歌还在曲库里。」
   - 普通歌单：「从「X」移出 N 首？歌还在曲库里。」
4. 提交后：退出选择态；成功数/失败数用 toast 报（`gridFolderRemoveSelected` 同款措辞）；失败项保持选中，停在原页。
5. `persistent` 不做「撤销」：上游也没有真撤销，只有提交前取消。**除非你要，我不做快照式 undo。**

### B3 文件级改动

| 文件 | 改动 | 行数 |
|---|---|---|
| `src/library/suites/bravais/useBravaisSelectionMode.ts`（新） | 选择态：进入/退出、勾选、全选、按页类型决定提交动作、确认表单状态 | ~150 |
| `src/library/suites/bravais/BravaisCollection.tsx` | 卡片勾选层、选择态样式类、底部条接线 | +80 |
| `src/library/suites/bravais/BravaisListPanel.tsx` | 列表行勾选、批量条 | +60 |
| `src/library/suites/bravais/bravaisCollection.css` | 勾选圆点、选择态遮罩、批量条 | +45 |
| `src/library/core/collection/mutations/collectionMutations.service.ts` | 新增 `removeEntries(entries[])`：按同一 `resolveEntryRemovalKind` 分派，复用 `removalScope` 去重；星级货架分支改为 `rateSongs(ids, null)` | +45 |
| `src/services/songRating.ts` | 新增 `rateSongs(ids, null)`：一次读歌单、循环摘除、一次记账，避免 N 次全量读 | +30 |
| `src/library/suites/bravais/useBravaisCollectionSeam.ts` | 暴露 `removeEntries`、`selectionMode` | +20 |
| i18n ×3（`en` / `in` / `zh-CN`） | 约 14 个键 | +42 |

合计 8 文件、约 +470 行。拆两个提交：①交互（selection mode + UI + i18n）；②数据（`removeEntries` + `rateSongs` + 测试）。

### B4 与「曲库里隐藏」链路的关系（盘点结论）

- 隐藏 = `LocalSong.hiddenByUser`（`localMusicService.ts:1804 hideSongsByIds`、`:1881 unhideSongsByIds`、`localSongAvailability.ts:23`）；隐藏的歌不在 `localSongs` 可见快照里，**但歌单成员关系保留**，歌单头显示「另有 N 首已隐藏」（`hiddenPlaylistMembers.ts`）。
- 移除 = 库层：清歌单成员/评分/历史，**不删磁盘文件**（`zh-CN.ts:1836` 的措辞）。
- 冲突点只有一个：**隐藏的成员不在可见快照里**，所以选择态选不到它们，也不该被「全选」隐式带上——实现时用可见条目集合做全选，不碰 `hiddenByUser` 标记。
- 规则：批量移除**不清除** `hiddenByUser`（歌若还在曲库但被隐藏，用户取消隐藏后仍应看不到它在已删的歌单里——这是两件事）。删除库记录（`deleteSongsByIds`）才连行带标记一起没。

### B5 测试

- `test/unit/library/bravais/selectionMode.test.ts`（新）：星级页提交走 `rateSongs(null)`、普通页走 `removeSongsFromLocalPlaylist`、只读页不显示入口、全选只取可见项、失败项保留选中。
- `test/unit/services/songRatingBatch.test.ts`（新）：批量清零后 `collectSongRatings` 为空、`lastRatings` 被清、只读一次歌单。
- `test/unit/library/collectionMutations.removeEntries.test.ts`（新）：去重/单飞与逐条 `removeEntry` 等价。

### B6 验收

1. 5 心货架选 3 首「移出」→ 确认文案说「清零评分」→ 提交后三首从所有星级消失、播放页心标变空。
2. 自建歌单选 3 首移除 → 只从该歌单消失，星级不动。
3. 隐藏一首歌后进歌单 → 头显示「另有 1 首已隐藏」，选择态选不到它、全选不含它。
4. 在 1 心货架移除一首 5 心的歌（不应出现，因为不在一档里）→ 无操作、提示「所选不在该歌单」。

### B7 风险与工作量

- 风险：`rateSongs` 必须维持「先加后清」的既有写入顺序（`songRating.ts` 注释里写了理由），批量版要保留这个不变式；失败时只回滚记账，不回滚已清成员。
- 工作量：**1.5–2 天**，约 470 行。

---

## 四、项目 C：忽略规则 UI（挂进 StoragePage）

### C1 范围

- 在 `StoragePage.tsx:461`（`FolderWatchGroup` 之后）挂 `<IgnoreRulesGroup />`。
- 不做 `LocalLibraryPage` 新页、不做命令面板入口、不做在线组、不做「编辑器内新建文件夹」。
- 「文件夹监视」分组保持原样（它现在只有监视状态），忽略规则独立成组。

### C2 数据流

```
.localLibraryIgnoreFiles.ts
  readRootIgnore(rootFolderName) -> { text, rules, mtimeMs }        // 读根目录 .foliaignore
  writeRootIgnore(rootFolderName, text) -> void                     // 先读后写，保留手写注释
  listIgnoreRoots() -> [{ rootFolderName, path, ruleCount }]        // 只列真实根，不列被忽略目录
  previewIgnoreBudget(rootFolderName, nextText) -> { removed, added } // 预算：这次保存会移出/加回多少首
```

- 读：复用 `src/utils/foliaIgnore.ts` 的匹配器（`createFoliaIgnoreMatcher` / `isIgnoredByFoliaMatchers`），保证 UI 与扫描器同一套规则。
- 写：**永远写根目录 `.foliaignore`**，不动 `localLibraryFolderIgnore.ts` 的快照 `ignoredFolderPaths`（那是「整目录忽略」的另一条路，UI 里不暴露）。
- 预算：对每个根，先取一份「当前可见曲目清单」，再用 `nextText` 的匹配器过滤，差集大小即 `removed`；`added` 反向。曲目清单用库快照，不重扫磁盘（≤200ms 量级，切页时算一次）。

### C3 文件级改动

| 文件 | 改动 | 行数 |
|---|---|---|
| `src/services/localLibraryIgnoreFiles.ts`（新） | 上面四个函数 + 冲突处理（写失败/权限/只读卷） | ~300 |
| `src/services/localMusicService.ts` | `resyncFolder` / `scan` 入口接预算：保存后若 `removed > 0` 先返回「需确认」而不是直接扫；`resync` 日志带出被忽略数 | +60 |
| `src/components/modal/settings/pages/storage/IgnoreRulesGroup.tsx`（新） | 组 UI：每个根一行（路径、规则数、编辑/清空），编辑器为受控 textarea + 规则预览；保存前预算确认 | ~230 |
| `src/components/modal/settings/pages/StoragePage.tsx` | 挂载一行 | +3 |
| i18n ×3 | 约 16 键 | +48 |

合计 5 文件、约 +640 行。

### C4 语义细节（逐条，全部要实现）

1. **保存前算预算**：`removed > 0` 时弹确认（`ConfirmDialog`）：「这条规则会让 N 首已导入的歌从曲库消失，文件不会删。继续？」；`removed === 0` 直接保存。
2. **写失败就放弃**：`.foliaignore` 只读/被占用 → 不更新任何内存态、不触发重扫、报确切原因（`EPERM`/`EACCES`/`EROFS` 分别给不同文案）。
3. **取消忽略失败要报错**：删除某条忽略规则时，若文件不可写或规则已被外边改掉，明确提示「规则没有改成功，文件仍是原文」，不要静默重读。
4. **新建先读磁盘**：文件不存在时**先尝试读**，读到内容就基于它追加，绝不整文件覆盖（防覆盖用户手写的注释和别的规则）。
5. **只认最后一次读取**：连续切根/切页时用 `requestId` 守卫，旧响应丢弃（防「切到根 B 却显示根 A 的规则」）。
6. **不列被忽略目录里的 `.foliaignore`**：列根时跳过已被忽略的子树。
7. **撤销后不自动重扫**：删除规则只更新文本与预览，重扫由「保存并重扫」按钮触发一次（避免每次敲键触发扫描）。

### C5 测试

- `test/unit/services/localLibraryIgnoreFiles.test.ts`（新）：读写往返、保留注释、写失败分支、读取竞态丢弃、列根跳过被忽略子树。
- `test/unit/settings/ignoreRulesBudget.test.ts`（新）：预算数字正确（含 `!` 取反、目录规则、`*`/`**`）、`removed === 0` 不弹确认。
- `test/unit/services/localMusicResyncContract.test.ts`（扩）：预算确认后 resync 的调用顺序。

### C6 验收

1. 设置→存储→忽略规则：列出两个根，显示规则条数。
2. 加一条 `*.tmp` → 预算 0 → 直接保存 → 扫描日志出现新的规则数。
3. 加一条 `Live/**` → 预算 12 → 确认框 → 确认后 12 首从曲库消失、磁盘文件都在。
4. 把 `.foliaignore` 设成只读 → 保存 → 明确报错、文本回到原样。
5. 快速在两个根之间切换 → 显示的永远是当前根的规则。

### C7 风险与工作量

- 最大风险在**扫描管线**：上游的预算挂在 `localMusicService.ts` 的 `resync`（56 行），本仓的扫描入口是 `localLibraryCatalogService` + `rescanFolder`；必须先读懂 `runLocalFolderMutation` 的串行语义再加预算，不能照抄。计划里把它单列成第一个提交，先落「只读列表 + 规则编辑 + 保存」，预算确认放到第二个提交，避免一次改穿。
- 工作量：**2 天**，约 640 行，3 个提交（service / UI / 预算与 rescan 接线）。

---

## 五、提交切分与门禁

| 序 | 提交 | 文件 |
|---|---|---|
| 1 | `feat(toast): 图标砖、主题色卡片与环形倒计时` | A2 六文件 |
| 2 | `feat(library): 歌单批量选择模式` | B3 前四项 + i18n |
| 3 | `feat(library): 批量清零评分与移出成员` | `removeEntries` + `rateSongs` + 测试 |
| 4 | `feat(settings): 忽略规则读写与预算` | `localLibraryIgnoreFiles.ts` + 测试 |
| 5 | `feat(settings): 存储页忽略规则组` | UI + StoragePage + i18n |
| 6 | `feat(settings): 保存前预算确认并重扫` | `localMusicService.ts` 接线 + 测试 |

每个提交：`npx tsc --noEmit` 0、相关目录 `vitest run` 全绿、`node dev/dedicatus/cli.mjs` 新问题 0、`node tools/check-offline.mjs` 0。全量 `npm test` 不在日常跑（2026-12-10 的规矩），发版/交接时再跑。

## 六、附录：首页目录批量「移除」到底删什么（回答你的问题）

- 入口：`BravaisHomeDirectory.tsx` → `BravaisDirectoryPanel.tsx` 底部条；动作经 `useBravaisDirectoryPanel.ts` 的 `run()` 落到 `src/library/app/createLibraryDirectoryBatchPort.ts`。
- 三个不同的动作，别混：
  - **移除（`remove`）**：`deleteSongsByIds` —— 从**曲库**删记录：歌单成员、评分、播放历史一起清掉，**磁盘文件不删**（`zh-CN.ts:1836/1840` 原文如此）。
  - **隐藏（`hide`，`gridBatchHide`）**：`hideSongsByIds` —— 只做可见性，`hiddenByUser=true`，歌还在库里、还在歌单里，歌单头显示「另有 N 首已隐藏」；恢复在设置→存储页。
  - **移除根目录（`remove-root`）**：`removeImportedRoot` —— 移除「导入的文件夹」本身及其曲目，文件仍在磁盘。
- 与「隐藏」链路的冲突审计：
  1. 隐藏的曲目不在可见快照里 → 首页目录批量的「全选」本来就选不到它（现状即如此，不是新问题）。
  2. 新增歌单批量移除时同样以可见条目为准，**不**去动 `hiddenByUser`。
  3. 唯一需要注意的边界：对「已隐藏但仍在歌单里」的歌，用户看不到、也选不到——这是有意为之；如果以后要支持「清理隐藏成员」，那是一个独立入口（隐藏管理页），不在本次范围。

## 七、需要你确认的四个点

1. **A 的关闭按钮与副标题**：我按「默认做」写进了计划（`persistent` 卡片需要手动关闭）。若你只要纯配色/环/砖，我把这两项去掉。
2. **B 的 undo**：默认不做快照撤销，只有提交前取消。要做 undo 的话预算 +1 天。
3. **C 的确认阈值**：默认「`removed > 0` 就确认」。若嫌烦可以改成 `> 20` 才确认，其余直接保存并 toast 告知移除数。
4. **C 的规则编辑形态**：默认整文件 textarea + 规则预览（简单、可保留注释）。若要「一行一条、可增删的列表」，多 1 天。
