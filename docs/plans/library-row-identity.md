# 库行身份与「匹配旧歌曲」

> 2026-12-09。起因：智能歌单「陌生的 › 新入库未播」把 143 首很早就在库里、只是更新过元数据的老歌列成了「今天入库」。
> 本文分两半：§1–§4 是已经落地的机制修复，§5 是「匹配旧歌曲」手动入口的任务书（未实现）。

## 1. 症状

- 用户截图：`新入库未播` 列出 10 首 Witcher 歌曲，播放 / 播完 / 听时 / 最后播放全是 0，入库列全是 `2026-12-09`。
- 库里实测（只读，经 CDP 读 IndexedDB）：`local_music` 共 1710 行，其中 **143 行的 `addedAt` 是 12-09**；这些行全部带 `identityKey`、全部没有播放计数。
- 今天新增 id 的时间戳分两簇：`09:37:34` 约 20 行、`10:49:50–51` 约 123 行（`…990/991/994` 三个毫秒值同批写入 38+22+12 行，是一次 `putLocalSongs` 批量写）。
- `local_music_tombstones` 34 条，其中 20 条 `deletedAt = 10:49:51`，这 34 条对应的歌现在都不在库里；今天新行里 **0 行认领到墓碑 id、0 行带历史**。

## 2. 根因链

1. **扫描把「这次没看到」当删除**：`collectImportDiffPlan` 里
   `removedSongs = existingSongs.filter(song => !currentAudioPaths.has(song.filePath) && !keptUnreadableSongIds.has(song.id))`
   （[localMusicService.ts:815](../src/services/localMusicService.ts#L815)）。「整个根一行都要删」已有 `resyncFolder` 的 `LocalFolderUnavailableError('empty')` 保险拦下；但**部分**路径消失（外部标签工具锁文件、某个子目录这次没读全、驱动器休眠）不在保险范围内，每一行照样删。
2. **删行时只记有播放历史的墓碑**：`rememberDeletedSong` 原来有 `hasHistory` 门槛（播放/完成/跳过/听时任一 > 0）。这些老歌从没放过 → 没有墓碑。
3. **文件回来时是空手到的新行**：没有墓碑可认领，`addedAt = Date.now()`、播放计数归零（`addedAt` 全仓只有 [localMusicService.ts:1100](../src/services/localMusicService.ts#L1100) 一个写点，取的是「复用行」的旧值，新行就取当下）。
4. **`新入库未播` 只看 `addedAt` 与播放数**（[familiarity.ts:346](../src/services/discover/familiarity.ts#L346)，窗口 30 天）：于是老歌以「今天入库、没放过」的样子进榜。

另外 20 首**有**历史的老歌在 10:49 那轮被删、也留了墓碑——说明那一轮扫描确实认为 20+ 个路径不见了（文件当时不可见），不是用户真的删了歌。

## 3. 身份模型：有没有「UUID」？

没有跨行生命周期的全局主键。现有的三样东西各管一段：

| 东西 | 形如 | 生命周期 | 能不能当 UUID |
|---|---|---|---|
| `local_music.id` | `local_<Date.now()>_<rand9>`（[localMusicService.ts:322](../src/services/localMusicService.ts#L322)） | 行插入时生成；行删即亡，重加就是新值 | 是 Dexie 主键，但不是曲目身份 |
| `identityKey` | `标题|艺人|专辑|时长桶(2s)`（[localMusicIdentity.ts:49](../src/services/localMusicIdentity.ts#L49)） | 派生值，随标签变 | 故意允许重复：同一首歌两份副本同键，所以认领要求「唯一」 |
| `fileSignature` | `path::size::mtime` | 随移动 / 重打标签变 | 只用于「这行有没有变」 |

约束 5（不写用户的文件）意味着不能像文件夹那样在音乐旁边放一个 `.folia-id` 侧车；所以**稳定身份只能靠继承**：旧行被删时留墓碑，新行回来认领旧 id。这正是 `claimTombstone*` 与 `claimMovedSongs` 在做的事——「把新 ID 改为旧 ID」不是新机制，是已有机制，缺的是**覆盖面和最后手段**。

## 4. 本次修复（已落地）

| 改动 | 文件 | 效果 |
|---|---|---|
| 墓碑覆盖未播行：去掉 `hasHistory` 门槛，只留「有 identityKey」这一条拒绝 | [songTombstones.ts](../src/services/history/songTombstones.ts) | 未播行删除时也留 id，歌单引用与「到库时间」有处可回 |
| 墓碑多记两样：`filePath`、`addedAt` | [localHistory.ts](../src/types/localHistory.ts) | 认领后 `addedAt` 回到旧值，「新入库」不再重启 |
| 认领时带上 `addedAt`：`carryTombstoneStats`、`carryPlayStats` | songTombstones / [localMusicIdentity.ts](../src/services/localMusicIdentity.ts) | 移动 / 重加两条路径都保留到库时间 |
| 新增第三级认领 `claimTombstoneByPath`：key → 指纹（size+时长）→ 路径 | songTombstones / localMusicService | 改了标签又改了大小（key 与指纹都失效）时，同路径回来仍可认领；两个墓碑同路径则拒绝（不猜） |

「整个根读空」仍由 `resyncFolder` 原有的 `LocalFolderUnavailableError('empty')` 保险拦下（本次不改它：它同时要允许 `.foliaignore` 把内容全部忽略后的合法清空，把这条保险搬进 diff 会误伤后一种情况）。本次新增的是**部分消失**之后的恢复能力。

表格与墓碑表都在 IndexedDB 里，没有 schema 变更（`SongTombstone` 只加可选字段），不需要版本迁移；回退只需还原这几个文件。

**已知仍不覆盖的情况**（正是 §5 手动入口要接的）：墓碑 180 天过期或超过 2000 条被裁、旧版本删掉的未播行（当时没写墓碑）、路径与标签同时变了且大小也变了、文件从别处整批换掉（真·换文件）。

## 5. 任务书：设置 › 应用数据 › 用户数据 › 「匹配旧歌曲」

> 2026-12-09 定稿口径见 [song-dockets.md](song-dockets.md)：主键 = 永久曲目档案（UUID），匹配证据与手动面板是服务它的机制；本节保留交互与写入语义的细节，冲突时以 song-dockets.md 为准。

### 5.1 目的

自动认领失败时，给用户一个**手动把「库里现在的这一行」和「旧身份的一条记录」对上**的入口：确认后把新行的 id 改成旧 id、合并播放计数、把仍指向旧 id 的历史/歌单/关联统一起来。不做自动猜测，一次只配一对。

### 5.2 入口

- 位置：`src/components/modal/settings/pages/StoragePage.tsx` 的 `Group def={USER_DATA}`，放在「重构歌词」之后、「重置用户数据」之前。
- 行：`<Row option={O.matchOldSongs} note={t('options.matchOldSongsNote')}>`，按钮打开面板；挂载方式照 `openLyricsRebuild()`（面板注册在 `AppOverlays`，先开面板再 `closeSettings()`）。
- 文案 key（`src/i18n/locales/zh-CN.ts` 的 `options` 段）：`matchOldSongs`（匹配旧歌曲）、`matchOldSongsNote`（当播放记录或歌单与曲库对不上时，手动把一首歌认领回旧记录）、`matchOldSongsEmpty`、`matchOldSongsConfirm`、`matchOldSongsDone`。
- `storage/options.ts` 的 `O` 加一项。

### 5.3 数据源：旧条目池（两路合并）

1. **墓碑**：`local_music_tombstones` 全表（上限 2000，过期 180 天）。每条给出：旧 id、`identityKey`、`filePath`、`addedAt`、六项计数、`deletedAt`。
2. **无主引用**：`local_music` 里找不到的 id，但被下面的表引用：
   - `play_events.songId`、`play_daily.songId`（按 id 聚合：事件数、首末时间）
   - `local_playlists` 的 entries（引用次数）
   - `song_affinity.songId`、`local_library_assignments.songId`
   这类条目没有墓碑，只能从引用反推；显示「无墓碑 · 历史 N 次 · 歌单 M 处」。

旧条目排序：有墓碑优先，然后按 `addedAt` 旧→新、引用多→少。

### 5.4 交互

- 两列：左「当前曲库」（搜索框 + 列表：标题 / 艺人 / 相对路径 / `addedAt` / 播放数）；右「旧条目」（`identityKey` 拆成可读三行：标题 / 艺人 / 专辑；播放数、最后播放、歌单引用数、`deletedAt` 或「无墓碑」）。
- 各选一条 → 底部预览一句话：「把《X》（2026-12-09）认领为《Y》（2026-11-15）：播放 0 + 7 = 7，最后播放 2026-11-20，歌单 3 处、历史 12 条」。
- 确认按钮 → 写事务 → 面板显示结果并清空选择；同一条旧 id 用过即从右列移除。
- 空态：两边都空时显示 `matchOldSongsEmpty`，不给按钮。

### 5.5 写入语义（一个事务）

以「当前行 cur」和「旧条目 old」为例：

1. 合并行：`{...cur, id: old.id, addedAt: old.addedAt ?? cur.addedAt}`，计数取 `max(cur, old)`（每项单独取大，`lastPlayedAt` 取大、`firstPlayedAt` 取小）。
2. 删除 `cur` 原来的 id 行；`put` 合并后的行。
3. 重指向 `cur.id` 名下、本次事务之前产生的一切引用：`play_events.songId`、`play_daily.songId`、`local_playlists` entries、`song_affinity.songId`、`local_library_assignments.songId`。**旧 id 名下的引用不动**（它们本来就指向合并后的行）。
4. 若旧条目来自墓碑，删除该墓碑；若来自无主引用，无墓碑可删。
5. 写一条 `console.info('[LocalMusic][Match] …')` 诊断日志（标题、两个 id、合并数字）。

### 5.6 规则与边界

- **只手动**：列表里不出现「推荐匹配」，不做模糊自动配对。
- **一对一**：同一旧 id 只能被认领一次；同一当前行只能被认领一次（认领后该行 id 已变）。
- **两行不合并**：本入口不把「库里两行」合成一行（那是去重，另立项）。
- **不碰文件**：不写标签、不改路径、不删任何文件。
- **历史保护**：当前行如果已经有事件，弹确认时写清「两条播放历史会合并」，不静默。
- **失败路径**：事务失败整体回滚并报错；旧 id 在 `local_music` 里已存在（并发）→ 拒绝并刷新列表。

### 5.7 验收

- 类型检查 / 单测 / `dedicatus` / 离线检查全绿。
- 单测：合并函数（计数取大、`addedAt` 取旧、引用重指向）纯函数化后可测；面板选择状态的 reducer 测「同一旧 id 只能选一次」。
- 手测：
  1. 用今天的 143 行做样本：任选一首与它的旧记录（若有墓碑）匹配 → 入库列回到旧日期、播放数合并、歌单打开正常；
  2. 匹配后重新扫描一次曲库 → 该行不被重建（`addedAt` 不变）；
  3. 取消 / 关闭面板 → 无写入；
  4. 同一旧 id 匹配两次 → 第二次右列已无该条目。
- 报告里附面板截图（列表 + 预览 + 结果三态）。

### 5.8 不做（本轮）

- 不做批量匹配、不做「从备份 library.json 自动回填」（备份里确有 `addedAt`，可以作为后续独立小工具）。
- 不做撤销：写前提示「建议先做一次备份」，与 `BackupPage` 的备份入口互相引用即可。

## 6. 验收清单（本修复）

1. `npm run typecheck` 0；`vitest` 全量通过（`songTombstones.test.ts` 新增/改写的 6 条、`localMusicIdentity.test.ts` 新增 2 条）。
2. `npm run dedicatus` 无新增。
3. 行为核对：未播行删除 → 墓碑有记录（`filePath`/`addedAt` 在）；同路径回来 → 认领到旧 id 与 `addedAt`；两个墓碑同路径 → 拒绝认领（新行按新 id 落地，不猜）；整根读空 → 仍由 `'empty'` 保险拦住、一行不删；有 `.foliaignore` 的合法清空 → 照旧删行。
4. 回退：还原 `localMusicService.ts`、`localMusicIdentity.ts`、`songTombstones.ts`、`localHistory.ts` 与两个测试文件；墓碑表多出来的未播行标记无害（过期/上限会自动清）。
