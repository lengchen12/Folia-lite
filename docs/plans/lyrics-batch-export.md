# 歌词工作台「批量导出」实装策划书

> 状态：已实装（2026-12-26；2026-12-28 修复侧车定位并收口旧入口，记录见 §9）
> 关联：[`plans/lyrics-workspace-amll-source.md`](lyrics-workspace-amll-source.md)、[`plans/release-contract.md`](release-contract.md)、`AGENTS.md` 约束 5
> 基线：`feat/lyrics-workspace-amll-source`（`82bd8281f`）

## 1. 目标与边界

把「歌词工作台」里目前只有占位浮窗的「批量导出」卡片做成真功能：

1. 在选择页按条件筛选本曲库，勾选一批歌曲（支持全选当前筛选结果）。
2. 在导出页选格式与冲突策略，把**当前曲库口径下可用的歌词**导出：
   - **主路径：写入每首歌音频同目录的侧车文件**（`<音频基名>.fia/.lrc/.vtt/.ttml`）。
   - **备选路径：沿用现有打包逻辑下载一个 ZIP**（结构不变，含 manifest，不与磁盘已有文件冲突）。
3. 导出页对「已存在的同名同格式外挂歌词」给出二选一：**跳过（默认）/ 覆盖**；覆盖前有确认。
4. 2026-12-28 起旧 `LyricExportDialog` 已下线：设置→存储、播放条歌词文件按钮的批量导出入口、命令面板「批量导出歌词」全部改指本工作台的批量导出面板；`LyricFileButton` 的单曲导出与单曲命令保留。新面板复用 `lyricExport` 下的 serializers / archive / adjustments，不再复制一套。

边界：

- 不改音频文件、不写标签、不删任何文件；不碰 `.t.lrc` / `.t.vtt` 翻译侧车。
- 不引新依赖；不新增出网请求。
- 记忆/设置不落盘：筛选、选择、格式等为浮窗会话态，关闭即清；不新增持久存储键。
- 导出源以 `resolveLocalSongLyrics(song, priority)`（含用户「来源优先」设置与手动钉住的来源）为准，不导出「所有来源的合集」。

## 2. 现状盘点（要求 1）

### 2.1 「导出歌词」目前分布在哪些地方

| 入口 | 位置 | 行为 |
|---|---|---|
| 设置 → 存储 → 批量导出 | `src/components/modal/settings/pages/StoragePage.tsx:400` 的 `openLyricExportDialog()` → `LyricExportDialogHost`（`App.tsx:2335` 挂载）→ `LyricExportDialog.tsx` | 选格式（`fia` / `lrc` 卡片 + `vtt` / `ttml` chips；默认 `fia`+`lrc`，`includeTranslation: true`，`includeRomanization: false` 且不暴露），运行后**只下载 ZIP**（`buildLyricExportArchive`） |
| 播放条歌词文件按钮 | `LyricFileButton.tsx` → `LyricFileDialog.tsx` | 当前歌曲按格式导出（`exportCurrentSongLyrics` → `downloadLyricFile`）走导入/导出 |
| 命令面板 | `src/components/command-palette/commands/lyricExportCommands.ts` | 当前歌曲按格式导出（`exportCurrentSongLyrics`） |
| 歌词工作台「测试和保存」 | `src/components/lyrics-workspace/sections/TestSection.tsx` | 当前歌曲逐格式导出下拉（`exportCurrentSongLyrics`）+ 保存 |
| 备份页 | `BackupPage.tsx:6` | 只复用 `triggerBlobDownload` 下载助手，不导歌词 |
| 歌词工作台「批量导出」卡片 | `LyricsBatchExportPanel.tsx` + `useLyricsWorkspaceStore.openBatchExport()` | 已实装为选歌 + 导出两页（2026-12-26）；旧入口见 §9 的 2026-12-28 收口记录 |

### 2.2 旧批量导出（`LyricExportDialog` + `lyricExport/*`，2026-12-28 已下线）的行为与缺口

已具备（直接复用，不重写）：

- 4 种公用格式：`fia`（Folia 私有 `.fia` 无损）、`lrc`（**增强型 LRC**：`[mm:ss.xx]<mm:ss.xxx>词…` 逐字标签，逐行歌词只写行首标签；含翻译/罗马音可选；无「普通 LRC」导出档）、`vtt`、`ttml`（`LYRIC_EXPORT_FORMATS`）。读取侧会区分 `lrc` 与 `enhanced-lrc`（`utils/lyrics/formatDetection.ts`：尖括号/行内标签认作增强型；逐行歌词导出的产物可被当普通 LRC 读回）。
- 逐字稿/歌词的落库后处理：`applyUserAdjustments`（把人工切分 `applyLyricWordSegmentation` 与手动偏移 `readLyricOffset` 烘进歌词）。
- 元数据补充：`resolveExportMetadata`（只有在线来源才查缓存；本地歌用自身 title/artist/album 即可）。
- 序列化与文件名：`buildLyricFileContent`、`buildLyricFileBaseName`、`buildLyricExportArchive`（ZIP 内按格式分目录、`local/<曲库相对目录>/<音频基名>.<ext>`、`manifest.json`）。
- 单曲导出的取源口径：`src/services/lyricExport/currentSongExport.ts` 的 `buildCurrentSongExportEntry` 使用 `resolveLocalSongLyrics`（内嵌 / 外挂 / 数据库任一路都能导），并 `judgeLyricsForExport`。

缺口（本轮的出发点）：

1. `collectLocalLyrics`（批量导出用）**只导内嵌标签歌词**（`source === 'embedded'`，要求 `hasEmbeddedLyrics || embeddedLyricsContent`）；数据库里的逐字稿/翻译、外挂侧车歌词完全不进批量导出。这是最值得修的语义缺口——新卡片用 `resolveLocalSongLyrics` 收每一首「当前生效来源」的歌词，与单曲导出一致。
2. 只能下载 ZIP，不能落盘成音频旁侧车；没有同名同格式文件冲突处理。
3. 没有筛选条件与勾选；每次都是全库遍历。
4. 没有面向歌词的批量导出进度/结果明细（现有只有 `collect/metadata/package` 三阶段进度、可控取消）。
5. 未暴露 `includeRomanization`（`LyricExportDialog` 固定 `false`）。

### 2.3 可复用的现成部件

- 浮窗外壳：`FloatingPanelFrame` / `FloatingPanelHeader`（`src/components/floating-base/FloatingPanelFrame.tsx`）；容器宽度按现有工作台 `w-[760px]` 档，本面板可 `w-[860px] max-w-[94vw] max-h-[90vh]`。
- 「歌词工作台」卡片导航已经接好 `openBatchExport`，不需要改 hub 导航逻辑，只把占位面板换成实装面板；仍走 `useLyricsWorkspaceStore.batchExportOpen` / `closeBatchExport` / `returnToLyricsHub`。
- AMLL 选歌页已有成熟模式：`AmllSelectSongsTab.tsx` 的 `PlaylistPicker`（自绘歌单下拉，含全部/歌单/计数）、复选框全选（indeterminate ref）、搜索框、`lyricsStateOf(song)` + `LyricsStateIcons` 歌词状态角标、表格样式；可直接照搬结构与样式变量。
- 写侧车的现成逻辑：`src/services/lyrics/lyricsLibraryWrite.ts`（388 行）已有 `saveAmllRawLyricsSidecar` / `deriveAmllSidecarTarget`：按 `getDirHandles(filePath)` 逐段找目录句柄、`ensureWritePermission`（query→request）、`getFileHandle` 判存在、`createWritable` 写完自动替换、`overwrite-needed` 错误码、成功后 `resyncFolder(folderName,{announceUnavailable:false})`。当前写死 `.ttml`；需泛化。
- 歌词判定：`judgeLyricsForExport`（`exportableLyrics.ts`，返回 `export|noLyrics|pureMusic`）；`readLocalSongLyricInventory` / `storedGranularity` / `granularityOfLyrics`；`lyricsStateOf`（`library/embedded/sidecar` 三态）。
- 歌单/评级/历史：`getLocalPlaylists()`（五档心货架也在 `local_playlists` 里）、`collectSongRatings`（评级 5→1，`songRating.ts`）、`loadPlayEventsSince(since)`（`play_events`，含 `songId/startedAt`）；`local_music.playCount/lastPlayedAt` 直接可用。

## 3. 交互与口径

### 3.1 浮窗结构

```
FloatingPanelFrame id="lyrics-batch-export"
├─ FloatingPanelHeader  title=t(lyricsWorkspace.batchExportTitle)
│                       左侧返回「歌词工作台」按钮（returnToLyricsHub）
├─ Tab 条：「选择歌曲」 | 「导出」
├─ Tab1 选择歌曲（BatchSelectSongsTab）
│   ├─ 工具行：搜索框 + 歌单下拉 + 范围下拉（+ 筛选结果计数 / 已选计数）
│   ├─ 全宽表格：复选框 | 标题 | 歌手 | 专辑 | 歌词状态（可选，复用 LyricsStateIcons）
│   └─ 底栏：「已选 N 首」+「全选当前结果 / 清空已选」+「下一步：导出」
└─ Tab2 导出（BatchExportTab）
    ├─ 摘要：已选 N 首（其中可导出 M、无歌词/纯音乐 K）
    ├─ 格式选择：fia / lrc（卡片式）+ vtt / ttml（复选）；默认只选 lrc（增强型 LRC）
    ├─ 选项：☑ 包含翻译（默认开）；☐ 包含罗马音（默认关，暴露出来）
    ├─ 输出位置（单选）：(●) 写入歌曲所在目录（侧车）  ( ) 打包为 ZIP 下载
    ├─ 冲突处理（仅侧车模式显示，单选）：(●) 已存在同名同格式文件 → 跳过  ( ) 覆盖
    ├─ 进度/状态区：阶段（准备/收集/检查/写入/刷新/完成） + 进度条 + 计数 + 取消
    └─ 结果区：成功/覆盖/跳过/失败/无歌词列表，失败原因；「再导出一次」/「关闭」
```

- 运行中 Esc/关闭：先弹确认（中止导出），放在原 AbortController + 结束后再关。
- 所有新增文案走 i18n（`zh-CN.ts` / `en.ts` / `in.ts` 三份；zh-TW 构建转出）。

### 3.2 选择页（Tab1）的筛选

- **搜索框**：匹配 `title`、艺人（`artistDisplayOf` / 曲库现有 `localSongArtistText`）、专辑（`localSongAlbumText`）的大小写不敏感子串；空串不筛。输入即时过滤。
- **歌单下拉**：默认「全部歌曲（N 首）」；列出 `getLocalPlaylists()` 全部歌单（含内置/评分货架），显示名称与 `songIds.length`。选中后取 `songIds` 并按 `buildCanonicalLocalSongIdIndex`/canonical id 映射回当前 `LocalSong`（忽略已不存在的 id 与 missing 行）。不存在歌单时只显示「全部歌曲」。
- **范围下拉**（新增、与歌单和搜索 **AND** 叠加）：
  - `all` 全部歌曲（默认）——当前 `getLocalSongs()`（present 可见行）。
  - `libraryLyrics` 数据库里已有逐字稿——`readLocalSongLyricInventory(song).system !== undefined` 且有非空正文（即 `localLyricsContent`）。**不要求 word 粒度**；仅内嵌/仅外挂/仅翻译不算（与「数据库里」字面一致）。老记录的摘要行可能缺正文？`getLocalSongs()` 返回全量行，字段可用。
  - `favoriteTop50` 最喜爱 Top50——有评级的歌按 `SongRating` 降序（5→1）→ `playCount` 降序 → `lastPlayedAt` 降序（缺失视为 0），取前 50；无评级的歌不进入。
  - `recentTop50` 最近常听 Top50——`loadPlayEventsSince(now - 30 天)` 按 `songId` 计数，次数降序 → 最近一次 `startedAt` 降序，取前 50；只统计仍存在的 present 行。
- 表格每行：复选框、标题、歌手、专辑、歌词状态列（`lyricsStateOf` 三灯或简化为「有/无」文字，随 AMLL 样式）。`无歌词/纯音乐` 行**可勾选**但导出会跳过（结果里记成「无歌词」），或直接禁用勾选——采用**可勾选、导出时跳过并在摘要里提前显示可导出数**，避免筛选时反复重算。
- 表格支持「可选择当前筛选结果全部」的复选框（indeterminate 用 ref，同 AMLL 实现）。选择集合跨筛选/搜索保持；切换歌单/范围不丢已选；点「清空已选」清空。
- 点「下一步：导出」切到 Tab2（已选为空时禁用）。切回 Tab1 保留选择。

### 3.3 导出页（Tab2）语义

- **导出源**：对每首已选歌曲：
  1. `resolveLocalSongLyrics(song, priority)`（`priority` 取 `useLyricSettingsStore` 当前值，与播放/单曲导出同一口径；优先链包含用户手动钉住的 `lyricsSource`）。它返回 `{lyrics, source, status}`，内嵌/外挂/数据库任一路都能导。
  2. `resolveLocalSongLyrics` 内部已经解析过正文；再 `judgeLyricsForExport(lyrics)`：`noLyrics` / `pureMusic` → 记跳过（原因）。
  3. 组装 `ExportableLyric`：`songKey: getPlaybackSongKey(song)`、`lyrics`、`source`、`song: songToExportMetadata` 的本地等价字段（title/artist/album）、`offsetKey: getLocalSongId(song)`、`localPath: getLocalLyricExportPath(song)`（去音频扩展名）。
  4. `applyUserAdjustments(entry)`：把人工逐字切分与手动偏移烘进去（与单曲导出相同）。
- **格式与内容**：
  - `fia` → `serializeFoliaLyricDocument`（无损）；`lrc` → 增强 LRC；`vtt` → `serializeVtt`；`ttml` → `serializeTtml`。
  - 复用 `buildLyricFileContent(entry, format, {includeTranslation, includeRomanization})`；每份文件的内容与 ZIP 模式完全一致。
  - 文件名/目标路径：侧车模式 = 音频同目录 `<音频基名>.<ext>`（`LYRIC_EXPORT_EXTENSIONS`）；ZIP 模式沿用 `local/<曲库相对目录>/<音频基名>.<ext>`（现有 `buildLyricFileBaseName`/`buildLyricExportArchive`）。
- **输出位置（单选）**：
  - **写入歌曲所在目录（默认）**：用现有 directory handles（`getDirHandles`）写到 `song.filePath` 的父目录；不写子目录、不写根目录之外、不碰未选格式与其他文件。
  - **打包为 ZIP 下载**：完全沿用旧打包（Zip 内格式目录 + manifest + 去重改名 allocator）；无冲突单选/无需确认覆盖；不落盘到用户曲库目录。
- **冲突处理（侧车模式）**：
  - 单选项：**跳过**（默认）/ **覆盖**。只比较「同一目录、同一目标文件名」（同名同格式）；其他格式、`.t.lrc/.t.vtt` 翻译侧车、同名不同扩展名一律不算冲突、不删不动。
  - 写入前对每个目标实测存在性（`getFileHandle`）；若选「跳过」：存在则跳过并记入结果；若选「覆盖」：存在则在开始前弹一次 `ConfirmDialog`（汇总「将写入 X 个文件，其中 Y 个已存在将被覆盖」，列出最多前 10 个）——用户确认后才继续写入。
  - 批内撞车：同一首歌的音频同名不同扩展（如 `a.flac` 与 `a.mp3` 同目录）会在同一批次产生同一目标（`a.lrc`）；导出计划按目标路径去重，只写第一首、其余记「同目录同名目标，已跳过」并警告（不静默覆盖批内前一个）。
- **权限与目录**：
  - 每个涉及目录在首次写入前 `ensureWritePermission`（已有逻辑：query→request）。用户拒权/无句柄 → 该歌失败并给可操作原因（`missing-handle` / `permission-denied`），不中断整批（除非 Abort）。
  - 写完每个受影响根目录后调用一次 `resyncFolder(rootFolderName, { announceUnavailable: false })`（合并到一份去重集合，避免每个文件 resync 一次）；resync 后侧车会进 `localSidecarLyricsContent` 镜像，可能改变该曲的播放来源候选（按既有来源优先规则），并在结果里注明。
  - `.fia` 已在 `LYRIC_EXTENSIONS`（`localMusicService.ts:203`）内；扫描端对 `.fia` 的解析能力在实现时确认（若解析器不支持，只写文件并将 resync 结果以镜像字段为准；不影响其他格式）。.
- **进度 / 取消**：
  - 阶段：`准备`（取歌单/歌单权重？）→ `收集`（逐首解析+调整，按已选顺序并发 4，可取消）→ `检查`（存在性/权限）→ `写入`（侧车按目录顺序；并发 2，单文件写完后更新计数）→ `刷新`（resync）→ `完成`。ZIP 模式：`收集` → `打包`（旧流程）→ `下载`。
  - 每个阶段上报 `{phase, done, total}` 到面板；`AbortController.signal` 在各循环与文件间检查；取消后已写入文件保留，结果区标明「已取消，已写入 N / 共 M」；不删除已写文件（避免二次写文件系统）。
  - 导出进行中：禁止切换歌单/筛选/选择（面板切回 Tab1 时保留但禁用编辑或弹提示）；关闭/返回需确认中止。
- **结果区**：
  - 成功数、覆盖数、跳过数（已存在）、批内重复跳过数、失败数（逐条原因）、无歌词/纯音乐数；侧车模式另列「已刷新目录数」。
  - 部分失败不整批回滚；按每首展示可复制的原因。ZIP 模式显示归档文件名与总条目。
- **默认值**：格式只选 `lrc`（增强型 LRC）；`includeTranslation=true`；`includeRomanization=false`；输出=侧车；冲突=跳过。其余格式由用户按需加选（无「普通 LRC」单独选项）。

### 3.4 与「其他完善」相关的小决定

- 导出页把 `includeTranslation` / `includeRomanization` 都做成可见开关（旧对话框不露后者）；仅影响能编码该信息的序列化器（现成 serializer 已支持）。
- 结果中额外给出「来源分布」（内嵌 X / 外挂 Y / 数据库 Z），便于发现哪些歌其实没有库内逐字稿。
- 面板关闭时清空本会话状态（避免下次带旧选择）；导出运行中被关闭走「中止确认」。

## 4. 技术方案

### 4.1 新增模块

| 文件 | 职责 |
|---|---|
| `src/services/lyricExport/collectSelectedLyrics.ts` | 新收集器：接收 `LocalSong[]`、`LocalLyricsPriority`、`AbortSignal`，逐首 `resolveLocalSongLyrics` → `judgeLyricsForExport` → 组装 `ExportableLyric`（含 `songToExportMetadata` 等价字段 / `offsetKey` / `localPath`）→ `applyUserAdjustments`（并发 4）；返回 `entries` + `skipped[{song, reason}]`；不改旧 `collectLocalLyrics.ts` |
| `src/services/lyricExport/batchExportFilters.ts` | 纯函数筛选：`filterBatchExportSongs(songs, playlists, ratings, recentEvents, {query, playlistId, scope})`；`topFavorites(ratings, songs)`、`topRecent(recentEvents, songs)`；`hasLibraryTranscript(song)`；各取前 50 的常量 `FAVORITE_TOP_N=50`、`RECENT_TOP_N=50`、`RECENT_WINDOW_DAYS=30` |
| `src/services/lyricExport/batchSidecarExport.ts` | 侧车导出编排：由 `entries + formats + overwrite` 产出计划（目标路径、格式、内容、批内去重），扫描/检测存在、写入（调用泛化后的 `lyricsLibraryWrite`）、收集结果与目录集合、最后 resync；支持 AbortSignal 与进度回调（`plan/project` 可单测，写盘依赖注入） |
| `src/services/lyrics/lyricsLibraryWrite.ts`（改） | 泛化侧车写：`writeLocalLyricSidecar({ songId, dirHandle..., ext, content, overwrite })`，受控扩展名集合 `['ttml','fia','lrc','vtt']`，保留旧 `saveAmllRawLyricsSidecar` 行为与错误码（`not-local`/`empty`/`missing-handle`/`write-failed`/`overwrite-needed`/`permission-denied`），`getFileHandle` 存在检测在写前再做一次防竞态 |
| `src/stores/useBatchExportStore.ts` | 浮窗会话状态：`tab`、`librarySongs`、`playlists`、`ratings`、`recentEvents`、加载态/错误、`query`、`playlistId`、`scope`、`selectedIds`（有序或 Set+order 数组）、`formats`、`includeTranslation`、`includeRomanization`、`outputMode`、`conflictPolicy`、运行状态/进度/结果。动作：`loadLibrary`、`toggleSong`、`selectAllVisible`、`clearSelection`、`setQuery/Playlist/Scope`、`goExport/goSelect`、`start`、`cancel`、`reset`（关闭时）；不持久化 |
| `src/components/lyrics-workspace/LyricsBatchExportPanel.tsx`（改写占位） | 浮窗外框 + 两个 tab 的外层（复用现有 `open/close/returnToLyricsHub`、`FloatingPanelFrame`、`FloatingPanelHeader`） |
| `src/components/lyrics-workspace/batch-export/BatchSelectSongsTab.tsx` | 选歌 tab：搜索框、歌单下拉（PlaylistPicker 复制/共享）、范围下拉、表格、全选、下一步 |
| `src/components/lyrics-workspace/batch-export/BatchExportTab.tsx` | 导出 tab：摘要、格式与选项、输出位置/冲突单选、确认覆盖、进度、结果 |
| `src/components/lyrics-workspace/batch-export/ConflictConfirmDialog.tsx`（可选） | 覆盖前确认（数量摘要 + 前 10 个目标路径）；也可复用现有 `ConfirmDialog` 壳（优先复用，不另建） |

### 4.2 修改的现有文件

| 文件 | 改动 |
|---|---|
| `src/services/lyricExport/collectSelectedLyrics.ts` 等新文件 | 见上 |
| `src/services/lyrics/lyricsLibraryWrite.ts` | 泛化写侧车（见下） |
| `src/components/lyrics-workspace/LyricsBatchExportPanel.tsx` | 占位 → 实装（同文件改名/重写均可） |
| `src/i18n/locales/zh-CN.ts`、`en.ts`、`in.ts` | 新增 `lyricsWorkspace.batchExport.*` 等 key（约 30 条）；不必写 zh-TW（构建转出） |
| `AGENTS.md` 约束 5 | 例外从「仅 AMLL `.ttml` 侧车」扩展为「**歌词批量导出**：用户在批量导出浮窗勾选歌曲、格式并确认后，允许写入音频同目录的 `.fia` / `.lrc` / `.vtt` / `.ttml` 侧车；已有同名同格式文件默认跳过、选择覆盖时需确认；不改音频、不改标签、不删文件」 |
| `docs/plans/release-contract.md` | 在本地写侧车例外条目补「批量导出多格式侧车」的触发条件、限制与失败行为 |
| `docs/README.md` | 本文件索引入口（实现时把占位描述改为实装描述，并加一行本计划或直接把本计划挂上） |
| `docs/plans/lyrics-workspace-amll-source.md` | 把「批量导出只占位」的 scope 注记改为指向本计划（不重写历史方案） |

不需要改（2026-12-28 更新：旧 `LyricExportDialog` 已删除，入口统一改指工作台批量导出；`LyricFileButton` 只保留单曲导出）：

- `electron/` 主进程、preload、IPC（全部在渲染层用现有 directory handles 完成；无新通道、无新出网）。若后续发现需要主进程辅助写侧车，再按 IPC 登记规则新增；本轮不引入。
- `LyricExportDialog`、`LyricFileButton`、`collectLocalLyrics.ts`（保持旧行为）。
- 现有 `FloatingPanelFrame` / `LyricsWorkspaceHubPanel` / `useLyricsWorkspaceStore`（只在面板内读取 `batchExportOpen`/`closeBatchExport`/`returnToLyricsHub`；不需要新 hub 动作）。

### 4.3 侧车写入泛化（`lyricsLibraryWrite.ts`）

现状：`saveAmllRawLyricsSidecar({ songId, ttml, overwrite }, deps?)` 从 `getLocalSong(songId)` 取歌，`deriveAmllSidecarTarget` 固定 `音频路径去扩展名 + .ttml`，内部完成：

1. `getDirHandles(filePath)` 逐段到父目录；无 handle → `missing-handle`。
2. `ensureWritePermission`（queryPermission→requestPermission）；拒绝 → 错误。
3. 目标名 `stripExt(filePath) + '.ttml'`；`dir.getFileHandle(name)` 判 `existed`；`existed && !overwrite` → `{ ok:false, code:'overwrite-needed' }`。
4. `createWritable()` → `write(content)` → `close()`。
5. `resyncFolder(folderName, { announceUnavailable: false })`。

改造为：

- 抽出 `resolveSidecarWriteTarget(song, ext)` / `writeSidecarText({ song, ext, content, overwrite, deps })`，返回 `{ok:true, existed:boolean, written:boolean, folderName}` 或失败 code；只接受受控 ext（`fia|lrc|vtt|ttml`）。
- `saveAmllRawLyricsSidecar` 保留为 `writeSidecarText({ext:'ttml'})` 的薄封装，错误码与调用方（`AmllFetchPreviewTab` / `lyricsLibraryWrite.test.ts`）不变。
- 权限与目录查找逻辑复用（抽公共 helper，避免两个写路径漂移）；`ensureWritePermission` 需能在批量场景对「同一根目录」只请求一次（deps 可注入已有 handles 缓存，或由 `batchSidecarExport` 预先求并集权限）。
- 写文件用 `createWritable` 的默认行为（写入临时文件、close 时替换），避免半写损坏；路径用已有的安全校验（不得越出音频所在文件夹，目标名只能是 `基名 + 受控扩展`）。

### 4.4 导出执行流程

```
startExport()
  ├─ 校验：selected 非空 & formats 非空
  ├─ 收集（collectSelectedLyrics）：逐首 resolveLocalSongLyrics → judge → entry → applyUserAdjustments
  │    └─ 无歌词/纯音乐 → skipped 计数（继续）
  ├─ 若 outputMode=zip：
  │    └─ buildLyricExportArchive(entries, options) → triggerBlobDownload → 结果
  └─ 若 outputMode=sidecar：
       ├─ 由 entries 构造每首每格式的 target {song, format, fileName, content}
       │    批内同目标去重（保留首个，其余记 duplicate）
       ├─ 首次 contact：对每个 (目录) 确保权限（query→request；被拒的目录记失败，跳过其歌曲）
       ├─ 逐目标检查存在性（getFileHandle / 或目录枚举一次）
       │    ├─ 存在 & policy=skip → skipped
       │    └─ 存在 & policy=overwrite → 需要 ConfirmDialog（只有存在数 >0 才弹；确认后继续）
       ├─ 写入（并发 2；每完成一个上报进度；Abort 检查在每项开始前）
       └─ 去重所有成功写入的 root folderName → resyncFolder 逐个（失败仅记警告）
结果汇总：written / overwritten / skippedExists / skippedDuplicate / failed[{song,format,reason}] / skippedNoLyrics / resyncFailures
```

确认对话框的触发时刻：`startExport` 先做收集与存在性检查？为减少「点开始后又大面积权限提示」的惊讶：采用**两段式**：

1. 点「开始导出」→ 收集 + 权限/存在检查（显示「检查中…」）→ 若侧车模式且 policy=overwrite 且存在同名文件 >0 → 弹确认框（取消则回导出页，不改文件）；否则直接写。
2. ZIP 模式无确认框（下行文件由浏览器下载，不碰曲库目录）。

## 5. 分步实施（建议 3 个 commit/PR，便于审查）

- **P1 数据与筛选层**：`batchExportFilters.ts` + `collectSelectedLyrics.ts` + 单测（纯函数、无 UI）。先确保「旧的嵌入-only 收集器不动」。
- **P2 面板与导出**：`useBatchExportStore.ts`、`LyricsBatchExportPanel`、`BatchSelectSongsTab`、`BatchExportTab`、i18n、侧车写泛化 `lyricsLibraryWrite.ts`、`batchSidecarExport.ts`、单测/组件测试；替换占位并做一次界面手验。
- **P3 契约与文档**：`AGENTS.md` 约束 5、`release-contract.md`、本计划状态、README 描述；`check-offline`/`check-core-boundary`/`dedicatus` 复核。

（实现顺序上 P2 里可先接 ZIP 模式跑通筛选/收集/面板，再接侧车模式；ZIP 模式可先证明「批量导出覆盖数据库逐字稿/外挂/内嵌全部来源」这一语义修补。）

## 6. 测试与验收

必须跑的：

- `npm run typecheck`
- 相关单测（`npm run test:unit -- <文件>` 或 `npx vitest run <文件>`，不跑全量）
- `npm run dedicatus`（边界/登记表；如新增测试读文件按规则登记；本方案无新依赖、无新 IPC、无新存储键）
- `node tools/check-offline.mjs --summary`（0；本方案无出网）
- `node tools/check-core-boundary.mjs`（若新增 services 文件涉及分层）

建议新增/更新的单测：

- `test/unit/lyricExport/batchExportFilters.test.ts`：搜索/歌单 canonical 映射/范围（library-only 判定、评级 5→1 + playCount 排序、近 30 天事件计数与并列）；空歌单、缺 id、0 事件、Top50 截断。
- `test/unit/lyricExport/collectSelectedLyrics.test.ts`：数据库/外挂/内嵌三种来源都能被收集；纯音乐/无歌词跳过；`applyUserAdjustments` 生效（offset 与切分）；取消信号。
- `test/unit/lyricExport/batchSidecarExport.test.ts`：格式→扩展名、音频基名（含路径/中文/特殊字符 + 无扩展名边界）、skip/overwrite/overwrite-needed 分类、批内同名目标去重、缺失句柄、取消后计数、目录 resync 去重；注入 fake deps 不真写盘。
- `test/unit/lyrics/lyricsLibraryWrite.test.ts`：保留 AMLL `.ttml` 既有用例，新增 fia/lrc/vtt 写入、overwrite 开关、不存在时新建、拒绝权限；`lyricsLibraryWrite` 测试里已有 fake DirectoryHandle 可复用。
- `test/unit/lyricExport/useBatchExportStore.test.ts`：选择跨筛选保持、全选可见、清空、切 tab、导出参数校验、关闭 reset。
- 现有回归：`test/unit/lyricExport/collectLocalLyrics.test.ts`、`currentSongExport.test.ts`、`test/unit/lyrics-workspace/lyricsWorkspaceHubNavigation.test.ts`、`test/unit/lyrics/lyricsWorkspaceLyrics.test.ts`、`test/unit/amll/lyricsLibraryWrite.test.ts`、`test/unit/services/lyrics/sidecarIngest.test.ts` 全绿。

手动验收（按交付纪律：UI 给截图；禁止未经允许点击真实导出/覆盖按钮做自动探测）：

- 打开 hub → 批量导出：两 tab 切换、返回 hub、Esc 关闭；无歌词/有歌词计数正确；空选无法下一步。
- 选择 2–3 首测试歌（非生产曲库）→ 选侧车 + 仅 `lrc`、`fia` → 写入后文件出现在音频同目录、内容与 ZIP 模式一致；再导一次默认「跳过」不覆盖；切「覆盖」出现确认框并覆盖。
- 选 ZIP 模式：下载 zip，解包结构与旧 `LyricExportDialog` 一致（local/... + manifest.json）。
- 模拟一侧车已存在 `.lrc` 再选 `lrc`+`vtt`：只冲突 `.lrc`，`.vtt` 正常写；`.t.lrc` 不动。
- 取消行为：大选择下点取消，结果区显示「已取消，已写入 N/M」，无未完成半写文件（createWritable close 原子替换）。

## 7. 风险与约束

- **约束 5（不写用户文件）**：本功能会向音频目录写侧车，属于已提出的新例外，必须在实现 PR 中同步更新 `AGENTS.md` 与 `release-contract.md`（用户已明确要求此功能，仍按契约登记；不改音频/标签/不删文件）。
- **来源优先语义**：`resolveLocalSongLyrics` 受设置「本地/内嵌优先」与手动钉住来源影响；导出内容可能和用户期望的「原始内嵌」不同；结果页提供来源分布并在文档/空态说明。若需要「全部来源逐个导」是另一功能（每种来源多文件命名规则不同），本轮不做。
- **resyncFolder 副作用**：侧车写入后重扫该目录会更新 `localSidecarLyricsContent` 镜像，可能影响该曲后续来源选择（按既有规则），且大目录 resync 有耗时——按根目录去重后各一次，进度里显示「刷新中」。
- **大量歌曲**：按并发 4 解析、并发 2 写入，避免主线程长阻塞（解析在渲染层；必要 `await` 让出事件循环）；取消信号检查。ZIP 模式内存持有全部 entry（沿用旧实现），选数千首时内存上升属既有风险，可在实现里对非 ZIP 模式使用流式逐首写来规避。
- **同名 `.fia` 与扫描解析**：`.fia` 在 `LYRIC_EXTENSIONS` 里；resync 对 `.fia` 的具体识别/解析（`localLyricsFormat` 只列了 vtt/ttml/yrc/qrc/krc）需实现时验证——若扫描不认识其格式，`.fia` 仍安全落盘，只是不作为播放侧车来源；不影响本轮导出成功判定（以文件写入为准）。
- **文件在手/打开中**：Windows 上目标文件被播放器或记事本占用时 `createWritable`/替换可能失败 → 记该目标失败原因，不中断整批。
- **不引入依赖/不新增出网/IPC**：若实现中发现必须探测目录需经 preload/IPC，停下按 IPC 通道登记流程评审；目前判断不需要。

## 8. 默认口径（实现即按此；需改可再调）

| 项 | 默认 |
|---|---|
| 输出位置 | 写入音频同目录侧车；ZIP 下载为可选第二模式 |
| 冲突单选 | 跳过（默认）/ 覆盖（覆盖前确认） |
| 格式默认 | 只选 `lrc`（增强型 LRC，逐字逐行按 `enhancedLrcSerializer` 自动判定） |
| 包含翻译 / 罗马音 | 翻译开、罗马音关（均可见开关） |
| 「数据库里已有逐字稿」 | `readLocalSongLyricInventory(song).system` 有非空正文（`localLyricsContent`）；不限粒度 |
| 最喜爱 Top50 | 有评级：`SongRating` 降序 → `playCount` 降序 → `lastPlayedAt` 降序，前 50 |
| 最近常听 Top50 | 近 30 天 `play_events` 次数降序 → 最近 `startedAt` 降序，前 50；窗口常量 `RECENT_WINDOW_DAYS=30` |
| 导出源 | `resolveLocalSongLyrics(song, current priority)`，与单曲导出一致 |
| 选择保持 | 跨筛选/搜索保持；关闭面板清空；重复打开重新加载曲库 |
| 批内同名目标 | 保留首首、其余跳过并警告 |

## 9. 实施记录（2026-12-26）

- 新增模块：`src/services/lyricExport/batchExportFilters.ts`、`collectSelectedLyrics.ts`、`batchSidecarExport.ts`，会话状态 `src/stores/useBatchExportStore.ts`；`LyricsBatchExportPanel.tsx` 替换占位，选歌/导出两页在 `src/components/lyrics-workspace/batch-export/`。
- `src/services/lyrics/lyricsLibraryWrite.ts` 泛化为 `.fia` / `.lrc` / `.vtt` / `.ttml` 侧车写入，保留 AMLL `.ttml` 包装；批量探测/写入共享根目录权限缓存，权限只请求一次。
- 已按默认口径实现：只选 `lrc`、翻译开/罗马音关、侧车默认「跳过」、覆盖前确认、批内按目标路径（大小写不敏感）保留首首并计重复、逐目标失败不中断整批、按根目录去重 `resyncFolder`、写入并发 2 且支持取消。`ZIP` 走既有 `buildLyricExportArchive` 与浏览器下载。
- 来源收集优先顺序遵循 `resolveLocalSongLyrics(song, useLyricSettingsStore.localLyricsPriority)`；`noLyrics`/`pureMusic` 行可勾选但导出时跳过，结果单列；来源统计区分 database / sidecar / embedded / online / imported。
- 契约同步：`AGENTS.md` 约束 5、`docs/plans/release-contract.md` I2·例外（2026-12-26）、`docs/README.md` 与 AMLL 计划占位说明。无新增依赖、IPC、出网或持久化存储。
- 验证：`tsc --noEmit` 通过；相关测试 21 文件 / 115 测试通过（`test/unit/lyricExport`、`test/unit/amll`、`test/unit/lyrics-workspace`、`test/unit/lyrics/lyricsWorkspaceLyrics.test.ts`），含新增 4 文件（筛选、收集、侧车写入/取消/权限、store 选择/格式校验/重置）；`dedicatus`：新问题 0（error 0，基线内 37）；`check-offline --summary`：出网能力命中 0 处（另有 29 处本机能力）；`check-core-boundary`：核心目录尚不存在（M1.1 前），跳过检查。

### 9.1 2026-12-28 修复与收口

- **根因与修复**：侧车导出曾用 `collectSelectedLocalSong` 的 `offsetKey`（`getLocalSongId` 返回的数字曲库 id）当歌曲 id，而 `buildSidecarExportPlan` 只认字符串 `offsetKey`，导致真实曲库条目全部报 `missing-song`；测试用字符串伪造 `offsetKey` 因而未发现。现在 `ExportableLyric` / `SourceCountEntry` 显式携带 `localSongId`（曲库 string id），侧车计划与来源统计改用它；`offsetKey` 仍保留给元数据偏移/导出文件名。新增 `test/unit/lyricExport/batchExportIntegration.test.ts` 走真实 `collectSelectedLyrics` → `buildSidecarExportPlan`，并补强 `batchSidecarExport.test.ts`、`useBatchExportStore.test.ts`（ZIP 来源统计）。
- **旧入口收口**：设置→存储、播放条 `LyricFileButton` 的批量导出入口、命令面板「导出歌词缓存」统一调用 `openBatchExport()`；删除 `LyricExportDialog.tsx`、`LyricExportDialogHost.tsx`、`lyricExportParts.tsx`、`useLyricExportDialogStore.ts`、`runLyricExport.ts` 及其 store 测试（`collectLocalLyrics.ts` 保留给单曲导出/回归测试）。同步三份 locale 的按钮标题、命令描述与「导出歌词」说明（原文误写为 txt）。
- **验证（2026-12-28）**：相关单测 12 文件 / 66 项通过（`test/unit/lyricExport` 全部、`lyricsWorkspaceHubNavigation`、`lyricsWorkspaceLyrics`、`lyricsLibraryWrite`、`sidecarIngest`、`commandRegistryContract`）；`tsc --noEmit` 0；`dedicatus` 新问题 0（error 0，基线内 37）；`lint` 新 error 0（7 条既有 warning/notice，无新增 error）；`check-offline --summary` 出网能力 0 处（29 处本机能力）；`check-core-boundary` 核心目录尚未创建，跳过。未跑全量 `npm run test`（未在点名/发版/交接场景）。
