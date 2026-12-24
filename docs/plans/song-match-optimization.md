# 匹配旧歌曲（SongMatch）逻辑优化策划书

> 2026-12-24 起稿，状态：**已实施（2026-12-24，M1–M5 已实现并审计）**。需求来源：用户对「匹配旧歌曲」面板的策划要求（§1）。
> 范围：数据库行的「旧条目 / 重复条目」清理、合并、与硬盘文件的对账；不修改扫描器的自动认领规则，不触碰用户硬盘文件。

## 1. 背景与口径（用户拍板）

- **歌曲（数据库条目）≠ 歌曲文件**。软件里的所有记录挂在 `local_music` 行（`id`）上，不是挂在硬盘文件上；修订元数据、升级音质、换文件格式都只是换文件，记录应当跟着「这首歌」走（`src/services/localMusicIdentity.ts:4-18` 已是这个口径）。
- 现状：**从数据库记录匹配文件**——适合「库里的歌曲条目还在、文件已经删了/改坏了」的场景（扫描把行标成 `availability: 'missing'`，保留行与引用）。用户认为匹配核心较完善，但要求先**审核**（§3）。
- 用户认为缺失并要补的四块：
  1. **旧数据库条目的删除**：确实不需要的旧条目可以删，但要二次确认（§5.2）。
  2. **有文件但没有数据库条目**：应该不大可能出现，但要有兜底与可见性（§5.4）。
  3. **疑似重复条目的合并**：升级音质时把「千千阙歌」误写成「千千阕歌」被认成两首歌；或 live 版升级成录音室版后希望合并记录（§5.3、§5.1）。
  4. **我认为还需要的场景**（§5.5）。
- 既有约束（AGENTS.md）：纯本地零出网；不引新依赖；**不写用户的文件**（不改标签、不删曲库文件）；合并/删除必须事务化、可解释、确认前不写库。

## 2. 现状盘点

### 2.1 身份与文件关联

| 概念 | 位置 | 规则 |
|---|---|---|
| 主键 `id` | `src/services/localMusicService.ts:335` | `local_<time>_<random>`，代理键；扫描按 `filePath` 复用同一行 |
| 身份键 `identityKey` | `src/services/localMusicIdentity.ts:21-73` | `title\|sorted artists\|album\|floor(duration/2000s)`；`normalizeIdentityText` NFKC+小写+去标点符号；只在扫描写（`:1603/2014/2020`） |
| 强指纹 | `localMusicIdentity.ts:105-146` | `{fileSize, duration}`，字节数完全相等 + 时长 ±200 ms；不解析音频（无依赖） |
| 自动认领 | `localMusicIdentity.ts:171-268` | `claimMovedSongs` 两遍：身份键 / 指纹；**双向唯一**才认领（一个到达配一个离开），否则不猜 |
| 墓碑/旧档案 | `src/services/history/songTombstones.ts` | 表 `local_music_tombstones`；`SongTombstone` 带 id、identityKey、尺寸/时长、filePath、addedAt、歌词样本 300 字、6 个统计；只有 `id, identityKey, deletedAt` 有索引 |
| 缺席与隐藏 | `src/services/localSongAvailability.ts` | `availability === 'missing'` 为不可见（`hiddenByUser: true` 是用户主动隐藏，同走 missing）；`markLocalSongMissing` 保留行与数据；`getLocalSongs()` 默认滤掉 missing |
| 分析键 | `src/utils/appPlaybackGuards.ts:31-34` + `representationRegistry.ts:57-73` | `getPlaybackSongKey = "local:" + songId`；分析键再加 `@representationId` |

### 2.2 扫描与文件消失/回来的链路（`src/services/localMusicService.ts`）

- `importFolderContents`（`:1864-2159`）：
  - `collectImportDiffPlan`（`:961-1206`）按 `filePath` 对账：文件在且路径同 → `reusedSongs`（同 id）；变化/新文件/元数据版本旧 → 重建；快照里有而这次没有的音频 → `removedSongs`。
  - 空根保护：根下原本有歌、这次 0 个相关文件且全部要删 → 抛 `LocalFolderUnavailableError('empty')`，不删不存快照（`:1918-1928`）。
  - `claimMovedSongs`（`:2040-2069`）在 `arrivals` 与 `removedSongs` 之间自动继承 id；未认领的 `removedSongs` **不删行**，只写 `markLocalSongMissing(..., hiddenByUser:false)`（`:2084-2092`）。注释明确「真正的删除只有用户点『从曲库移除』那一层」。
  - 文件回到原位：`availability === 'missing'` 且 `!hiddenByUser` 的行清掉标记（`:2027-2038`）；被隐藏的保持隐藏。
  - 回来的文件可认领旧墓碑（`:2094-2136`）：先按 identityKey，再按指纹，再按 filePath；`survivingKeys` 里有同键存活行时不认；找到的 `marker` 在成功 `saveLocalSongs` 之后才 `deleteTombstone`（`:2134-2136`）。
- 删除路径（`purgeSongReferences` `:2173-2188`）：删歌单成员、`play_events`、`play_daily`、`song_affinity`、`local_library_assignments`，并 `deleteTombstone` 清掉这些 id 的旧档案。`deleteSongsByIds`（`:2647-2671`）/`deleteLocalSong`（`:2300-2308`）/`deleteFolderContents`（`:2816-2842`）/`removeImportedRootContents`（`:2678-2696`）调用它；并清 `cover_local_<id>` 缓存、清内存句柄。
- `hideSongsByIds`（`:2194-2212`）只标 missing+hiddenByUser；`unhideSongsByIds`（`:2271-2297`）恢复可见（文件不在时仍 missing、用户隐藏标记清除）。
- `rebuildLocalLibraryMetadata`（`:2786-2792`）= `resyncAllFolders({ force: true })`：强制重读元数据但按路径复用行 id。

### 2.3 手动匹配面板现状（`src/components/song-dockets/` + `src/services/library/songDockets.ts`）

- 打开时读 `getLocalSongs({ includeMissing: true })` + `listSongDockets()`（`SongMatchDialog.tsx:115-138`）：
  - 右栏候选 `songs` = 非 missing 的现存行（按 `addedAt` 倒序）；
  - 左栏「旧条目」= **墓碑档案 `dockets` + `availability === 'missing'` 的行**（`SongMatchDialog.tsx:154-160`），按丢失/删除时间倒序；**`hiddenByUser` 的 missing 行也混在其中**。
- 左栏搜索只按 `title/artists/album` 的归一化串子串过滤（`:196-205`）；右栏候选由 `rankDocketCandidates` / `rankMissingCandidates` 出 top 6（分数 ≥ 0.3，选中项钉住），或右栏搜索在全库现存行里按标题/艺人/专辑/文件名列出前 60；「选择文件…」用 `window.electron.pickSongDocketFile()` 拿绝对路径，再按 `pathsMatchSong` 字符串匹配现存行的 `filePath`（`:303-330`）。
- 只允许 **现存行（song）→ 旧条目（docket 或 missing 行）** 的合并；`matchSongToTarget`（`songDockets.ts:465-520`）单事务改 7 张表：`local_music`、`local_music_tombstones`、`play_events`、`play_daily`、`local_playlists`、`song_affinity`、`local_library_assignments`。
  - 合并结果：保留旧条目的 id；行的其余字段（文件路径、元数据、歌词、封面字段等）用现存行（survivor 内容来自 song）；统计用 `maxCounter`；`firstPlayedAt` 取早、`lastPlayedAt` 取晚、`addedAt` 取旧条目（`songDockets.ts:292-316`）。
  - 引用重指向：`play_events.songId` 改 id；`play_daily` 主键 `${day}:${songId}` 重算、同日相加（`:343-364`）；`local_playlists.songIds` 去重替换、**不动 `updatedAt`**（`:367-375`）；`song_affinity` 取 `lastEvidenceAt` 更新的行 + `history` 取大（`:383-403`）；`local_library_assignments` 迁移后删旧（`:410-415`）。
  - 冲突：目标 id 若已是 `local_music` 里的行 → 拒绝 `id-conflict`；缺任一端拒绝；合并后删除墓碑（docket）或覆盖 missing 行。
  - 选择后自动预演（`previewSongMatch`/`previewSongToMissingRow`），预演结果对应选中对才点亮「认领为这首」；确认时 `matchSongForEntry` 单点防重入（`SongMatchDialog.tsx:163-275`、`songMatchText.ts`）。
  - 删除：**仅 docket 可删**（`deleteSongDocket`，有 `ConfirmDialog`，失败重读不假装成功，`SongMatchDialog.tsx:277-301`）；**missing 行没有删除按钮**（文件头注释 `:8` 明说）。
- 评分（`songDockets.ts:49-75,119-276`）：标题 0.5 / 艺人 0.2 / 时长 0.3，外加歌词样本二元组 Dice 最多 0.1 奖励；门槛：艺人相似 <0.5 → 0；有标题且标题相似 <0.5 → 0（除非时长相似 ≥0.9 的例外分支只在标题缺失侧？见 §3 A10）；时长差 10 秒内线性；**专辑不参与**（怕重发合辑）。CJK 标题用字符二元组 Dice（`cjkBigramSimilarity`），`splitFeaturedTitle` 拆 `feat/ft/featuring`。
- 入口：设置 › 应用数据 › 用户数据 ›「匹配旧歌曲」按钮（`StoragePage.tsx:463-471`）先 `openSongMatch()` 再关设置；面板 `SongMatchPanel` 挂在全局 `AppOverlays`（`useSongMatchPanelStore`）；i18n `settings.matchSongs.*`（`zh-CN.ts:5377` 起，另 en/in 两份）。

### 2.4 所有按 song id 存的东西（合并/删除时必须处理）

| 位置 | 形态 | 现有合并是否处理 |
|---|---|---|
| `local_music` | 行本体；`local_music_summaries` 由 dbcore 钩子在写事务里自动同步（`appDatabase.ts:318-360`） | 是（put/delete 行）；摘要随钩子 |
| `local_playlists` | `songIds` 数组；**五个评级货架**（`ratingNames.ts`，kind favorite=5 心 / builtinStars / ♥ 命名）事实上互斥（`songRating.ts:115-160`、`localPlaylistService.ts:569-585`） | 只重指向+去重，**不处理跨评级货架互斥**（§3 A2） |
| `play_events` | `songId`（索引含 `[songId+startedAt]`） | 是（改 songId） |
| `play_daily` | 主键 `${day}:${songId}` | 是（删旧建新、同日相加） |
| `song_affinity` | 主键 `songId` | 是（合并） |
| `local_library_assignments` | 主键 `songId` | 是（迁移） |
| `local_music_tombstones` | 旧档案 | 合并 docket 时删墓碑；删除路径只会清 |
| 封面缓存 | `media_cache` 里 `cover_local_<songId>`（`coverCache.ts`）；`removeCachedCover` 只在删除路径调用（`localMusicService.ts:2305/2665/2836`） | **否**（§3 A5） |
| 资产引用 | 行内 `localCoverAssetId` / `localLyricsAssetId` / `localStemsAssetId`；`local_cover_assets`、`local_artifacts` 由孤儿回收扫描（`artifactHousekeeping.ts`、`localCoverAssetService`） | 部分：合并保留 song 的资产引用；旧行资产留待孤儿回收 |
| 分析缓存 | `metadata_cache` 按 `getPlaybackAnalysisKey(song)`（= `local:<songId>`[`@representationId`]）：`automix_profile_*`、`beat_grid_*`、`inspect_visuals_*`、歌词草稿 `lyricsDraftKey(songId)` 等（`profileService.ts`、`inspectVisualsKeys.ts`、`lyricsDraft.ts`） | **否**（换 id 后查不到，需重算/迁移，§3 A5） |
| 内存/运行态 | `localMusicService.ts:186` 的 `fileHandleMap`（id→FileSystemFileHandle）；`usePlayerStore` 队列 / `currentSong` 里是带 `sourceRef` 的 SongResult；播放桥的 snapshots | **否**（§3 A5/A6） |
| 其他 | `local_music` 行上的 `identityKey` 只在扫描写入；元数据编辑（`localLibraryCatalogService.ts:105/167`、`metadataWorkspace`）直接 put 行不复算 | **否**（§3 A8） |

### 2.5 全部入口与路径

- 设置 › 应用数据 › 用户数据（`StoragePage.tsx:430-471`）：重构歌词、重构元数据（整文件夹 force rescan）、恢复隐藏歌曲、匹配旧歌曲。
- 曲库目录 / 批量操作（`src/library/core/directory/localDirectoryActions.service.ts:108-124`）：hide → `hideSongsByIds`；remove → `deleteFolderSongs` + `deleteSongsByIds`（确认 UI 在别处，删除动作本身不做二次校验）。
- 扫描自动恢复/自动认领：见 §2.2。

## 3. 审核结论（按严重度）

> 只读审查（2026-12-24）。行号为当前 `dev`（`1c15e7dc5` 之后）。

| 编号 | 级别 | 问题 | 依据 | 建议 |
|---|---|---|---|---|
| A1 | P0 | **「档案（docket）」不再产生**：全仓 `rememberDeletedSong` / `rememberDeletedSongById` 只有定义与测试，没有生产调用；删除路径反而清墓碑（`purgeSongReferences`）。所以新删除的行永远不会留下可匹配档案，只有旧版本数据里可能残留墓碑 | `git grep rememberDeletedSong`；`localMusicService.ts:2173-2188` | 拍板产品语义（§8-4）：显式删除=彻底忘掉（推荐，且与「确实不要的删掉」一致），旧墓碑只作为历史数据可删；或恢复删除时留档。无论哪种都更新 ROADMAP/帮助文案，不留误导 |
| A2 | P0 | **合并不维护评级互斥**：两条记录各自在 2 心 / 5 心货架时，`repointPlaylists` 只做歌单内去重，合并后一首歌同时占两个评级货架；`normalizeSongRatings` 平时不跑（仅启动 once 与收藏刷新） | `songDockets.ts:367-375`；`songRating.ts:108-160,180-205` | 合并事务内解析评级冲突，只保留一个货架（规则见 §8-3），并摘掉其它货架里的该 id；预览显示评级迁移结果 |
| A3 | P0 | **统计用 max 而不是 sum**：`mergeSongRows` 对 `playCount/completedCount/skipCount/totalHeardMs` 取大（`:278,302-316`；预览 `:425-435` 同样）。missing 行保留旧统计、新文件新行累积新统计，两条是**不重叠的两段历史**，取大会丢掉较小一侧的播放量/时长；docket 统计也是它被删时的独立快照。注释写的「nothing is lost by merging」与实现相反 | 同上 | 手工合并改成**相加**（四列），`firstPlayedAt=min`、`lastPlayedAt=max`、`addedAt` 取更早（0 值忽略）；预览同步；更新现有断言 max 的测试。需拍板（§8-1） |
| A4 | P0 | **旧条目删除缺一半**：missing 行没有删除按钮也没有服务；docket 删除是单次 `ConfirmDialog`，不显示会影响多少历史/歌单 | `SongMatchDialog.tsx:8,277-301` | 加 missing 行删除（走 `deleteSongsByIds` 同语义，不删文件）＋删除前影响面预览（歌单/评级/播放记录/收藏数）＋确认框；docket 同样加影响说明（§5.2） |
| A5 | P0 | **合并后的缓存/资产/句柄/队列没跟着走**：封面缓存只删不迁（合并路径一次都没清），合并后 id 的旧封面（missing 行时期缓存）或旧 id 的缓存会残留/串图；`metadata_cache` 的分析结果、歌词草稿等按 `local:<songId>` 键存，换 id 后作废；`fileHandleMap` 仍挂旧 id；正在播放/队列里旧 id 的 SongResult 之后找不回；合并后没有 `notifyLocalMusicUpdated()`，曲库视图/搜索/当前播放可能停在旧列表 | `localMusicService.ts:186,2173-2188`；`getPlaybackSongKey`；`coverCache.ts`；`songDockets.ts:465-520`（无事件通知） | 合并事务提交后：失效两边的 `cover_local_*`（或重指）、迁移/删除两边 songKey 的分析缓存键、清/移 `fileHandleMap`、替换播放队列与 currentSong 里的旧 id（`replacePlaybackSongInQueue` 已有工具）、`window.dispatchEvent(LOCAL_MUSIC_UPDATED_EVENT)`（并保持 `local_artifacts` 由孤儿回收处理） |
| A6 | P0 | **不能两条现存行合并（2c 主场景之一）**：`matchSongToTarget` 的目标只能是 docket 或 missing 行；两条都 present 的重复（同名同艺人、或 live/录音室两个文件都在）无法合并，也没有「保留哪条文件/元数据」的选择 | `songDockets.ts:482-497` | 增加 `mergePresentSongs(keepId, mergeId)`；被并文件保留在硬盘（不能删用户文件），其行走「mergedInto 隐藏行」方案（§5.1、§8-2） |
| A7 | P0 | **用户的典型例子被现有评分门槛挡掉**：`千千阙歌` vs `千千阕歌` 的 CJK 二元组 Dice = 1/3 ≈ 0.33（共享「千千」一个 bigram，`songDockets.ts:195-214`）< `TITLE_GATE=0.5`；`scoreSongAgainstIdentity:246-247` 两边都有标题时直接返回 0，连候选 top 6 都进不去（只能靠右栏全库搜索/选文件兜底）；升级音质后 fileSize 变化也不能靠指纹兜底 | `songDockets.ts:63-75,195-258` | 评分加**字符级相似度**（单字 Dice/编辑距离）兜底，标题类 gate 用 `max(bigram, charDice)`；指纹（size+duration）相符时允许越过标题门槛并标注理由「文件指纹相同，标题不同」；加 4 个真实例子的单测（含千千阙歌/阕歌、孤儿/孤儿仔、feat 改动、live→录音室） |
| A8 | P1 | **`identityKey` 会过期**：只在扫描写；元数据工作台改标题/艺人/专辑、`applyMetadata`/`restoreImportedMetadata` 直接 put 行不重算 identityKey；之后跨根搬家/墓碑认领按旧键会认错/认不到 | `localMusicService.ts:1603,2014,2020`；`localLibraryCatalogService.ts:105,167` | 所有改标题/艺人/专辑的写点统一 `recomputeIdentityKey(song)`（或写 db 钩子层）；补测试 |
| A9 | P1 | **隐藏歌曲混进「旧条目」**：`hiddenByUser` 的 missing 行（用户主动隐藏，文件可能还在）与真正文件丢失的行都进左栏；若把现存行认领到隐藏行，合并用现存行字段（不含 hiddenByUser）→ 结果**悄悄取消隐藏**；若目标隐藏行本来文件还在，合后语义混乱 | `SongMatchDialog.tsx:123-131,154-160`；`mergeSongRows`（spread song） | 左栏把 `hiddenByUser` 行单独分组（或默认不进「旧条目」，放到「已隐藏」筛选）；明确合并到隐藏行是否保持隐藏，默认保持「隐藏」并提示；加测试 |
| A10 | P1 | 散落缺口：`matchSongToTarget` 不检查目标 `hiddenByUser`/是否已 merged；`buildSongMatchPreview` 不显示评级/资产/封面/文件路径，用户看不到结果差异；候选搜索只覆盖现存行及 `fileName` 子串，文件名改了难找；「选择文件…」只按 `filePath` 精确字符串匹配现存行，库里没行的文件直接报 `pick-missing` | `songDockets.ts:417-463`；`SongMatchDialog.tsx:219-230,303-330`；`songMatchText.ts` | 预览加 `ratingBefore/After`、文件路径、隐藏状态、是否已并；选文件时若文件不在库里，提示「文件未入库，去『文件对账』」；合并前拒绝 merged 目标 |
| A11 | P2 | 每开面板读全量 `local_music`（含歌词正文，`getLocalSongs({includeMissing:true})`），大库慢且占内存；候选搜索每次全扫 | `SongMatchDialog.tsx:119-131` | 用 `local_music_summaries`（已存在的摘要表）做列表/搜索，只有评分需要歌词样本时按需取 |
| A12 | P2 | 删除/合并后的孤儿资产（封面/歌词/伴奏）依赖空闲 `sweepOrphanArtifacts` 与 `localCoverAssetService` 回收，合并时只是放任不处理 | `artifactHousekeeping.ts`、`artifactRepository.ts:72-73` | 合并/删除后显式触发一次孤儿回收（仅 DB 行处理，不删用户目录文件） |
| A13 | P2 | `deleteSongsByIds` 不做二次校验（调用方负责确认）；`matchSongToTarget` 成功只写一条 `console.info [LocalMusic][Match]`，没有可查的操作记录 | `localMusicService.ts:2647-2671`；`songDockets.ts:510-517` | 危险动作统一要求 UI 二次确认；`[LocalMusic][Match]` 日志保留，可选在设置里展示最近几次操作（不做持久化审计表） |

自动认领规则本身（双向唯一、空根保护、墓碑先读后删、隐藏不自动恢复、`survivingKeys` 守卫）**审查通过**，不在本次改动范围。

## 4. 目标与非目标

**目标**
1. 旧条目（missing 行、遗留 docket、隐藏行）可安全删除，全部有影响面预览 + 二次确认。
2. 任意两条「同一首歌」的行可合并：present→missing、present→docket、present→present，以及反向保留现存 id；统计、引用、评级、资产引用、缓存、运行态一致。
3. 疑似重复可被**建议**（不自动合）：典型改错字、升音质、live→录音室、重复拷贝、同名不同专辑；每条给证据与预览。
4. 「有文件无数据库条目」可被发现和解释（文件对账面板），并能一键重扫入库。
5. 修掉 §3 的 P0/P1 缺口。

**非目标（本次不做）**
- 不写/删/移动用户硬盘文件；不改标签；不自动合并；不做声学/音频指纹（无新依赖、不解码）；不后台自动推荐弹窗；不做跨设备；不改自动认领的一对一规则；不做 song id 的语义变更（id 仍是永久主键）。

## 5. 方案设计

### 5.1 统一合并服务（核心，`src/services/library/songDockets.ts` → 建议拆出 `songMerge.ts`）

**入口与命名**
- 保留 `matchSongToDocket(songId, docketId)`、`matchSongToMissingRow(songId, missingSongId)` 兼容现有调用（内部改走统一实现）；新增：
  - `mergeSongs({ keepId, mergeId, keepMetadataFrom?: 'keep' | 'merge', keepFileFrom?: 'keep' | 'merge' })`：两条现存行或现存+旧条目。
  - `matchSongToPresent(keepId, mergeId)`（present→present 的两个方向都允许）。
  - `deleteOldEntry({ kind: 'docket' | 'missing' | 'hidden', id })`（见 §5.2）。

**合并矩阵（最终 id = keepId）**

| keepId 行 | mergeId 行 | 结果行内容 | mergeId 行去向 |
|---|---|---|---|
| present | missing / docket | keep 行的文件+元数据 + merge 行的统计/引用（**相加**），`addedAt` 取更早 | 删除行 / 删墓碑 |
| present | present | keep 行的文件+元数据，统计相加，merge 的引用重指 | **变成 merged 隐藏行**（`availability:'missing' + hiddenByUser:true + mergedIntoId:keepId`），文件原样保留 |
| missing / docket | present | 等价旧 `matchSongToMissingRow`：文件+元数据用 present，id=旧 id；统计相加 | present 行删除（id 被覆盖） |
| missing | present | 允许（用户想保留旧 id）→ 同上一行 | 同上 |
| 任一 | 已 merged 的行 | 拒绝 `merged-song` | — |
| 任一 | 自己 | 拒绝 `same-song` | — |
| present→present 但同 `filePath` | — | 走同一逻辑（数据异常兜底） | — |

> 反向「keep=missing 吸收 present」与现有行为一致（旧 id 是歌曲永久身份）；正向「keep=present 吸收 missing/docket」新增用于用户更想保留当前 id 的情况。界面必须明确选择「保留哪一条的封面/标题/文件」。

**合并规则细节**
- **计数**：`playCount/completedCount/skipCount/totalHeardMs` 相加（忽略 `undefined` 视为 0；都缺失则不写该字段）；`firstPlayedAt` 取更早非空、`lastPlayedAt` 取更晚非空；`addedAt = min(非0的 addedAt)`（旧条目/更早一方）。预览同算法。
- **文件与元数据**：结果行的 `filePath/folderName/fileName/title/importedMetadata/lyrics 字段/localCoverAssetId/localLyricsAssetId/localStemsAssetId/availability/...` 取自「文件/元数据来源方」（present 行，或 preserve id 情形）；`hiddenByUser`/`mergedIntoId` 清掉；仅当结果方缺歌词/封面时可选从另一方补（P2，先只取结果方）。
- **评级冲突**（A2）：合并后先收集两边所在评级货架；默认**保留 keepId 行原有评级**，keepId 无评级则继承 mergeId 的；随后从其它评级货架移除 `keepId`（直接改 `local_playlists` 数组并去重，事务内）。普通歌单（非评级货架）的成员只做重指向与去重，不受影响。
- **引用重指**：沿用现有 5 张表（play_events、play_daily、local_playlists、song_affinity、local_library_assignments）统一按 `from=mergeId → to=keepId`；`local_playlists.updatedAt` 不动；`song_affinity` 保留 `lastEvidenceAt` 更新的一行。
- **present 吸收 present 的 loser 行**：写 `mergedIntoId: keepId`（`LocalSong` 加可选字段，Dexie 无需升版本，非索引字段）。扫描时该行按 `filePath` 复用：
  - `clearLocalSongMissingState` 的保护条件加上 `!song.mergedIntoId`（扫描发现文件在也不清 missing、不恢复可见）；
  - `listHiddenSongIds`、`unhideSongsByIds`、`getLocalSongs()`（已滤 missing）均排除/不复活 merged 行；`hideSongsByIds` 不允许 hide 已 merged；
  - 若 keep 行之后被删除，merged 行暂时留在库里（不可见），清理随下次扫描/后续版本处理；孤儿文件对账将其状态显示为「已合并（指向 X）」。
  - 可替代方案：删除 loser 行 + 在 `data` 内记「忽略的路径」（需要新存储），见 §8-2；默认用 mergedIntoId 隐藏行方案，少一次 schema 变更。
- **合并后的运行态/缓存**（A5）：
  1. 清理 `cover_local_<keepId>` 与 `cover_local_<mergeId>`（用 `removeCachedCover`）；
  2. 迁移 `metadata_cache` 中按 `local:<id>` / `local:<id>@*` 存的键：读旧键 → 写新键（覆盖）→ 删旧键（只做点名前缀：`automix_profile_`、`beat_grid_`、`inspect_visuals_` 等；实现时用 `Object.keys(prefixes)` 集中登记）；歌词草稿 `lyricsDraftKey(songId)` 同样迁移或清掉；
  3. `localMusicService` 导出 `remapLocalSongHandle(fromId, toId)` / `forgetLocalSongHandle(id)` 并在合并成功后调用；
  4. 播放队列/currentSong 中的旧 id 替换为新 id（`getPlaybackSongKey` 相等 → 替换 `sourceRef.mediaId` 与 `id`，现成 `replacePlaybackSongInQueue` 可参考）；正在播放不打断；
  5. `window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT))`。
- **事务**：沿用 `appDatabase.transaction('rw', [...7 张表])`，加上 `local_music_summaries` 由 dbcore 钩子自动；封面缓存/事件/队列属于事务后副作用（先提交 DB，再清缓存/发通知；通知失败不影响 DB）。失败保持零写入（现有 id-conflict 语义不变）。
- **预览**（`SongMatchPreview` 扩字段）：除计数/events/playlistEntries 外，新增 `ratingBefore`（各评级货架名）、`ratingAfter`、`keptFilePath/fileName/fileSize/duration`、`absorbedFilePath`、`absorbedRowAfter: 'deleted' | 'hidden-merged'`、`coverCacheInvalidated`，以及「哪边元数据/文件保留」说明。
- **旧 docket 的定位**：保留为「遗留档案」（旧版本删行留下的），不新建（见 §8-4）；面板对 docket 行标明「已删除档案」。`rememberDeletedSong*` 若决定不再新建，则从导出面/测试标注 legacy 或删除（拍板后再动）。

### 5.2 旧条目删除（用户点 2a）

- 服务：`deleteOldEntry(id, kind)`：
  - `missing` / `hidden`：确认该行存在且 `availability === 'missing'`（或 hiddenByUser）→ `deleteSongsByIds([id])` 同一语义（删行 + `cover_local_<id>` + `purgeSongReferences`；**不删文件**、不建墓碑、不写新 docket）；`present` 不允许从此入口删除（提示用曲库的「从曲库移除」）。
  - `docket`：`deleteSongDocket(id)`（已有）——只是打消遗留档案。
- 影响面预览：`previewOldEntryDelete(kind, id)` 返回 `{ playEvents, playlists, ratingShelves, playCount, lastPlayedAt, favoriteCount }` 等，对话框文案说明「将删除这条数据库记录和它的播放历史引用；硬盘上的音乐文件不会动；不可撤销」。
- 界面：左栏 missing 行与隐藏行增加删除按钮（垃圾桶图标，沿用现有 docket 删除样式）；点击弹出 `ConfirmDialog`（danger）显示预览；确认前不写、连点只写一次；失败不假装成功并重读（沿用现有 `delete-failed` 模式与状态条）。
- 隐藏行也纳入「旧条目」需先说清排序/分组：分组顺序「缺失（文件不在） → 隐藏（用户手动） → 遗留档案」；左栏每行显示类型徽标。
- 批量删除（多选几条旧条目）放 P2，仍逐条预览计数总和 + 一次确认。

### 5.3 疑似重复检测与合并（用户点 2c）

**候选检测（纯函数，新文件 `src/services/library/songDuplicates.ts`）**
- 输入：`getLocalSongs({includeMissing:true})`（或摘要行）。排除已 merged 行；隐藏行默认排除或单独标警告。
- 成对评分理由（按置信度排序，仅建议不自动做）：
  1. `same-path`：两条同 `filePath`（DB 异常，强）；
  2. `same-fingerprint`：`fileSize` 完全相等且 `duration ±200ms`（同文件拷贝/重命名）；
  3. `same-identity-key`：`identityKeyOfSong` 相等；
  4. `title-typo`：同艺人 + 时长差 ≤10s + **字符级相似度 ≥0.75**（如 `千千阙歌`/`千千阕歌` 字符多重集 Jaccard 0.75；`孤儿`/`孤儿仔` 2/3=0.67 可按阈值调到 0.6 后进入候选）+ 或二元组 Dice ≥0.5；
  5. `same-title-artist`：标题/艺人归一后相等（允许专辑/时长不同；live/录音室场景给「时长/专辑不同」警告，不自动屏蔽）；
  6. `title-merely-different`：标题差异大但指纹一致（升音质改标签）；
  7. present↔missing 与 docket 的组合沿用现有 `scoreSong*`（≥0.3）并与上面求并集。
- 输出分组：`{ songA, songB, evidence: [...], confidence: 'high'|'medium', warnings: ['不同时长', '不同专辑', ...] }`，同曲多条时按连通分量成组，默认按置信度/丢失时间排序，限 30 组。UI 展示证据与建议的 survivor（默认：有文件者 > 元数据更完整者 > addedAt 更早者）。

**评分修复（A7，与 §5.1 一起）**
- `titleSimilarity` 改为 `max(textSimilarity, cjkBigramSimilarity, cjkCharSimilarity)`；`cjkCharSimilarity` 用字符 bigram 之外的单字 Dice（或简单 Levenshtein 归一 1 - dist/maxLen，中文短标题更稳）；门槛/权重保持并加入单测（`千千阙歌` vs `千千阕歌` 必须 ≥0.6、`孤儿` vs `孤儿仔` 进候选）。
- 指纹一致时（size 相等 ±200ms）即使标题相似低也保留候选，理由标 `指纹一致（标签不同）`。

**界面（`SongMatchDialog` 扩展为两个页签）**
- 页签 1「匹配旧条目」= 现在的左右两栏 + missing 行删除 + 隐藏分组 + 新预览；页签 2「合并重复」= 左侧重复建议列表/或顶部「检测到 N 组疑似重复」卡片；点一组进右侧两栏对照（两条完整行：标题/艺人/专辑/时长/文件大小/路径/评级/播放次数/文件是否在），选择「保留这条」与「以哪边的标题艺人封面为准」（默认保留行本身），点「预演合并」显示合并结果与引用转移，确认（ConfirmDialog，一次）才写。
- 按钮仍只有「匹配旧歌曲」入口时也可以进两个页签；设置行文案可加副说明「匹配旧文件 / 合并重复记录」。
- 预演展示：保留 id、被并行的结果（删除/隐藏-已合并）、统计前后（相加）、播放/歌单条目迁移数、评级变化、文件保留情况（文件永不删除，仅从库隐藏）、分析缓存处理方式。
- 错误与安全：`id-conflict`、`same-song`、`merged-song`、`stale`（预演后行/引用变化）全部处理为错误状态条并重读；确认按钮仅在预演对应当前选择且非 busy 时亮起；连点只写一次。

### 5.4 有文件但没有数据库条目（用户点 2b）

- 结论先说：正常扫描下不会出现（新音频文件会被 `collectImportDiffPlan` 当 changed/新条目入库；失败的条目下次扫描重试）。真实来源：
  1. 文件在**未导入的根**/未授权句柄的目录里；
  2. `.foliaignore` 或应用内忽略文件夹规则排除；
  3. 扩展名不在 `isKnownAudioFile` 白名单；
  4. 导入时元数据/时长解析异常导致该轮没建行（会被重试）；
  5. 新的 present→present 合并后 loser 文件仍在硬盘（由 merged 隐藏行占位，不是孤儿）；
  6. DB 异常/旧版本遗留。
- 新增「文件对账」：`src/services/library/localFileReconcile.ts`
  - 输入各根目录 `getDirHandles()`（只读扫描，复用 `buildSnapshotTree` 并遵循 `.foliaignore`；需要从 localMusicService 导出只读扫描 helper 或 `listRootAudioFiles(rootFolderName)`）。
  - 输出：`orphanFiles`（磁盘上是已知音频、`local_music` 里没有对应 `filePath` 且不是 merged 行）、`ignoredFiles`（被规则排除的单独列）、`missingRowsOnDisk`（有行无文件——与 missing 行数量交叉核对）、`staleMissingRows`（标记 missing 但文件其实在）。
  - 纯比较函数可单测（vitest 里不碰真文件系统；扫描部分手测）。
- UI：设置 › 应用数据 › 用户数据 › 新行「文件对账」打开只读面板：分组展示（未入库文件 / 被忽略文件 / 标记缺失但文件在），每项显示路径、大小、时长（可读）；操作只有「重新扫描该文件夹」（调 `resyncFolder(root, { changedPaths, force:true })`，不会删文件）和「去文件位置」（若已有 IPC 可复用）——**不做应用内删除文件**。忽略原因尽量用人话解释（`.foliaignore 第 N 行` / 未授权的导入根）。
- 不新增数据库表：结果即时扫描；「已合并」状态来自 `mergedIntoId` 行。

### 5.5 我认为还需要补的场景（用户点 2d）

1. **合并/删除后的分析缓存与封面迁移**（§3 A5）——否则用户升级音质后花时间分析的响度/波形/拍点全丢，或显示旧封面。
2. **评级冲突与隐藏状态规则**（§3 A2/A9）——否则合并会造出「一首歌两档评级」或悄悄取消隐藏。
3. **身份键刷新**（§3 A8）——否则在元数据工作台改过名的歌，后续搬根/认领失效。
4. **待匹配/重复提示**（P2，可选）：扫描后只读统计「有 N 条旧条目可匹配、M 组疑似重复」，在设置入口显示小徽标或提示行，点击打开面板；不做弹窗、不自动改数据。
5. **删除/合并操作日志**：沿用 `[LocalMusic][Match]` 的 `console.info` 结构化字段（from/to/title/playCount/时间），不建审计表；用于用户回报问题定位。
6. **撤销**：不做；改为预演 + 二次确认。因为删除/合并跨 7 张表与缓存，撤销表代价大。
7. **合并后的「文件选择」兜底**：当候选被误改到全库搜索也找不到时，「选择文件…」选到一个库里没有的文件时，提示「这个文件还没有入库，先到『文件对账』重新扫描该文件夹」。

## 6. 分期与文件清单

按 AGENTS「一次改动一个主题、文件数超过 15 先拆」，分 5 刀落地（每刀可独立提交）：

| 刀 | 内容 | 预计改动文件（≤15） | 依赖 |
|---|---|---|---|
| **M1 合并服务硬化** | 统一 `mergeSongs` 核心、计数相加、评级冲突解析、present→present 与反向 keep、mergedIntoId 隐藏行与扫描保护；预览扩展；不变量测试 | `src/services/library/songDockets.ts`（或新 `songMerge.ts`）、`src/services/localMusicService.ts`（handle helper、clear-missing 保护、removeCachedCover 暴露/调用）、`src/utils/appPlaybackGuards.ts`（队列重映射 helper 已有，按需）、`src/services/localMusicCatalogService.ts`（identityKey 重算）、`src/types.ts`（`mergedIntoId?`）、`src/services/history/songTombstones.ts`（若去/留记旧档案）、单测 2–3 个 | — |
| **M2 旧条目删除 + 面板修正** | missing/隐藏行删除服务与预览、docket 影响面说明、左栏分组（缺失/隐藏/旧档案）、缓存/通知修复、确认框 | `src/services/library/songDockets.ts`、`src/components/song-dockets/SongMatchDialog.tsx`、`SongMatchRows.tsx`、`songMatchText.ts`、三语 i18n、`test/unit/components/songDockets/SongMatchDialog.test.tsx`、单测 | M1 |
| **M3 疑似重复检测与合并 UI** | `songDuplicates.ts` 评分/分组/卡片、`SongMatchDialog` 两页签与预演、评分字符级修复、指纹理由、测试 | 新 `src/services/library/songDuplicates.ts`、`SongMatchDialog.tsx`、`SongMatchRows.tsx`、`songMatchText.ts`、三语 i18n、`test/unit/services/library/songDuplicates.test.ts`、更新 `songDockets.test.ts`、`SongMatchDialog.test.tsx` | M1 |
| **M4 缓存/运行态收尾** | metadata_cache 按 songKey 重键/清理、封面缓存失效、fileHandleMap 迁移、播放队列/currentSong 重写 id、事件通知、孤儿回收触发、手测脚本 | `src/services/library/songDockets.ts`、`src/services/db.ts`/cache 读写 helper、`src/services/coverCache.ts`、`src/player/*`（队列替换）、`src/services/artifactHousekeeping.ts`、测试 | M1 |
| **M5 文件对账面板** | `localFileReconcile.ts` 只读扫描与比较、设置行与面板、忽略原因展示、重新扫描 | 新 `src/services/library/localFileReconcile.ts`、`src/components/song-dockets/*`（或新文件）、`StoragePage.tsx`、`storage/options.ts`、三语 i18n、单测 | M1–M3（决策 6，单独一刀） |

（缓存/队列部分若实现发现需改超过 15 个文件则再拆为「DB 缓存键」与「运行时队列」两刀。）

## 7. 测试与验收

**单测（新增/修改）**
- `songDockets.test.ts`：合并矩阵每格；统计**相加**、first/last/addedAt；评级冲突规则（同档/不同档/仅一边有）；`play_daily` 同日相加；`local_playlists` 去重且 `updatedAt` 不变；`play_events`/`song_affinity`/`assignments` 重指；预览与落库一致；`same-song`/`id-conflict`/`merged-song`/`missing-*` 拒绝且零写入；present→present 后 loser 行 hidden+mergedIntoId，扫描/隐藏列表/恢复隐藏均不复活。
- `songDuplicates.test.ts`：`千千阙歌/千千阕歌`、`孤儿/孤儿仔`、feat 改写、live vs 录音室（同名不同时长）、同指纹不同标题、同 filePath、隐藏行排除、分组与证据排序。
- `localFileReconcile.test.ts`：纯比较函数（孤儿/被忽略/缺失/已合并排除）。
- `SongMatchDialog.test.tsx`：两页签；删除 missing 行需确认且确认前不写；连点只调一次；失败报错并重读；隐藏行单列；旧档案删除保留；预演 stale 时确认钮不亮。
- i18n 三语键齐全；`test/unit` 相关项通过（不随手跑全量，按 AGENTS 规则）。

**门禁**：每刀 `npm run typecheck`、相关 vitest 文件、`npm run dedicatus`（新增导出/事件若无契约影响应 0 新问题）；涉及 UI 的刀手开窗口目视 + 截图；如果新增 `mergedIntoId` 字段确认备份导出/导入兼容。

**手测脚本（M1/M2 完成时）**
1. 复制测试曲库到独立目录 → 打开应用导入 → 改名「千千阙歌」→「千千阕歌」并升音质/换文件 → 关应用改文件 → 重开扫描 → 面板出现两条旧条目/重复候选 → 预演（吉他/统计相加）→ 合并 → 查 `local_music`、`play_events`、`play_daily`、`local_playlists`、`song_affinity`、`local_library_assignments` 数量/归属、封面正确、播放器里旧曲可播。
2. 两条现存同名文件（live/录音室）→ 合并 → 被并文件仍在硬盘、行 hidden+mergedIntoId；重启应用重扫→被并行不复活、不重新入库；再删掉保留行 → 不崩溃。
3. missing 行删除：确认框取消不写；影响预览数字与库一致；确认后播放历史/歌单成员清掉，文件不动。
4. 改元数据标题后再搬文件/重扫，确认自动认领仍生效（A8）。
5. `文件对账`：往根里放一个未知扩展名/被 ignore 的文件、手动制造一个无行音频 → 面板能区分原因；重新扫描后未入库文件被导入。
6. 回滚：以上操作失败路径（模拟 id 冲突、事务抛错）数据库无半写。

## 8. 已拍板决策（2026-12-24，全部按推荐项）

1. **合并计数改为相加**（A3），包括 docket 路径（docket 快照与被删行不重叠）；预览与测试同步改。不再保留「取大」。
2. **present→present 合并后 loser 行**：留 hidden+`availability: 'missing' + hiddenByUser: true + mergedIntoId` 隐藏行，不删行、不建忽略路径存储；扫描/恢复隐藏/`listHiddenSongIds` 均不复活它。文件原样留在硬盘。
3. **评级冲突**：保留用户选为 keep 行的评级，keep 无评级则继承另一边；同一事务内从其它评级货架摘除 keepId；普通歌单只重指向去重。
4. **显式删除不再生成 docket**：删除=彻底忘掉；遗留 docket 可在面板里删除；`rememberDeletedSong*` 不再作为生产写入路径（是否删除导出面在 M1 实现时随测试一起清理）。
5. **疑似重复合并入口**：现有「匹配旧歌曲」对话框加「合并重复」页签，复用预演与确认流程；不另开设置项。
6. **文件对账（M5）**：先做完 M1–M3（合并服务/删除旧条目/重复合并与缓存收尾），M5 单独一刀后做。文件忽略只用 `.foliaignore` 说明 + 重新扫描，不做 app 自有的文件级忽略名单。
7. **旧条目删除范围**：只允许 missing/隐藏行从「匹配旧歌曲」面板删；present 行仍走曲库的「从曲库移除」（已有确认），不双轨。
