# 播放历史：表、字段与固化逻辑

> 2026-11-19 盘点（M3-02 收口后）。代码即事实，本文每一节都能落到具体文件与行号；
> 与设计稿 history-dashboard.md 的差别写在最后一节。

## 0 一句话

一次聆听在三个分辨率上留痕：**明细**（`play_events`，一行一次，留 3 年）、**按天汇总**（`play_daily`，一行一天一首，永久）、
**每首歌的终身计数**（`local_music` 上六列，是前者的和，与前者同事务写入）。三者在同一个 Dexie 库里，同一次事务提交，
任何一半都不会单独存在。

## 1 库与表

`src/services/appDatabase.ts` 的 `AppDatabase extends Dexie`，库名 `folia_music_db`（v1.3）。历史相关的是三处：

| 表 | 主键 | Dexie schema（`version(1.3)`） | 生命周期 |
|---|---|---|---|
| `play_events` | `id` | `id, songId, startedAt, day, endReason, [songId+startedAt]` | **3 年**，越界每天剪一次 |
| `play_daily` | `id` = `${day}:${songId}` | `id, day, songId, [day+songId]` | **永久** |
| `local_music` | `id` | 既有索引 + `albumContextKey, playCount, lastPlayedAt` | 跟歌曲同寿（删歌即删行） |

库里的其它表（`local_playlists`、`local_library_entities`、`local_library_assignments`、`local_cover_assets`、
`local_artifacts`、`theme_registry`、四张 cache 表）与历史无写入关系，只在**读取**侧被 join（歌手/专辑榜）。

索引为什么是这几个：

- `play_events.startedAt` —— 剪枝（`where('startedAt').below(cutoff)`）与「最近 N 条 / 24 小时 / 周几」都走它。
- `play_events.[songId+startedAt]` —— 单曲时间线（目前只有测试与将来的单曲详情会用）。
- `play_daily.day` —— 最近播放要「按天倒序取最新几天」；`[day+songId]` 是单曲日曲线的复合键。
- `local_music.playCount` / `lastPlayedAt` —— 熟悉/陌生两个池子与「最常听」榜单都靠索引读，不扫明细。

## 2 字段：每个字段存什么

### 2.1 `play_events`（`src/types/localHistory.ts:18-38`）

| 字段 | 类型 | 内容 | 谁写 |
|---|---|---|---|
| `id` | `string` | `${startedAt.toString(36)}-${6 位随机}`，`playTracker.ts:118-120` | 收尾时生成 |
| `songId` | `string` | `local_music.id`（库内 id，不是文件路径） | `localHistorySongIdOf`（`:55-64`） |
| `startedAt` | `number` | **第一声真的响了**那一刻（ms）。不是「点了播放」那一刻 | `noteListenStart(song, …, Date.now() - step*1000)` |
| `endedAt` | `number` | 收尾那一刻（ms），可能远晚于 `startedAt + heardMs`（中间暂停过） | `noteListenEnd(reason, at)` |
| `heardMs` | `number` | **真的响过**的毫秒数：暂停、拖动、跳转都不计 | `noteHeard` 累加 |
| `durationMs` | `number` | 收尾时「这首歌被认为多长」，用来日后重算百分比；未知时为 `0` | `lengthOf()`（`usePlayHistoryRecorder.ts:64-70`） |
| `completed` | `0 \| 1` | 见 §3.4 的判据 | `isCompleted`（`playTracker.ts:112-116`） |
| `endReason` | `'ended' \| 'skipped' \| 'replaced' \| 'error' \| 'quit'` | 为什么结束：播完 / 用户按下一首 / 换歌顶掉 / 播放失败 / 退出 | 调用方传入 |
| `seekCount` | `number` | 这次聆听里拖了几次进度条（不记位置） | `noteSeek` |
| `day` | `number` | 这次聆听**开始**所在的「听众日」，见 §3.5 | `dayOf(startedAt)` |

`skipped` 这个理由当前不会被写入：全仓 `noteListenEnd` 只有四个调用点（`usePlayHistoryRecorder.ts:92/106/112/128`），
传入的是 `'ended'`、`'quit'`、`'replaced'`——用户按「下一首」走的是 `replaced`，不是 `skipped`。
`play_daily.skipped` 的语义因此是「非 completed 的聆听数」，不是「按了下一首的次数」。
连带一处死代码：`HistoryTab.tsx:159` 会为 `endReason === 'skipped'` 画一个徽标，而这一支永远不会出现。

### 2.2 `play_daily`（`src/types/localHistory.ts:41-52`）

| 字段 | 内容 |
|---|---|
| `id` | `${day}:${songId}` |
| `day` / `songId` | 同上 |
| `plays` | 这一天这首歌被听了多少次（每次 `play_events` +1） |
| `completed` | 其中 `completed = 1` 的次数 |
| `skipped` | 其中 `completed = 0` 的次数（`plays = completed + skipped`） |
| `heardMs` | 这一天这首歌的总发声毫秒 |
| `legacy` | `1` = 这一行来自旧存档的「按天次数」回填，不是真实聆听明细（`play_events` 里没有对应行）；真实聆听累加的行是 `0` |

### 2.3 `local_music` 的六列（`src/types/localHistory.ts:58-71`，挂在 `LocalSong` 上）

| 列 | 含义 | 特别之处 |
|---|---|---|
| `playCount` | 终身聆听次数 | 与 `play_daily.plays` 之和一致（同一事务） |
| `completedCount` | 终身播完次数 | 同上 |
| `skipCount` | 终身未播完次数 | 同上 |
| `totalHeardMs` | 终身发声毫秒 | 同上 |
| `firstPlayedAt` | 第一次聆听的 `startedAt` | **只有真实聆听才写**；回填不伪造（`historyBackfill.ts:125-126`） |
| `lastPlayedAt` | 最近一次聆听的 `endedAt`（取 max） | 回填会用旧存档的 `at` 抬高它 |

这六列是「读得快」的副本，不是第二本账：它们与 `play_daily`/`play_events` 在同一个 `transaction('rw', …)` 里写
（`playTracker.ts:152-190`）；测试里也按「和」来断言。

## 3 记录与入库逻辑

### 3.1 谁在说话

```
audio 元素（Web 路线）  ─┐
HiFi 媒体壳（mpv 路线）  ─┴→ getObservedMedia() → usePlayHistoryRecorder → playTracker → 事务写三处
```

- `getObservedMedia`（`src/services/hifi/hifiMediaShim.ts`）给两条路线同一个形状：`currentTime` / `duration` /
  `paused` / `ended` / `addEventListener`。HiFi 那半是 `MediaShim`，按 **250 ms** 派发一次 `timeupdate`
  （`src/services/mediaShim.ts:15`），与 `<audio>` 的 ~4 Hz 同频。
- 记录只在**一个**地方做（`usePlayHistoryRecorder`），不再有第二个读同一元素的读者——两份读者会各差一帧，
  也会对「什么算一次」给出两个答案。

### 3.2 每一步「听见了多少」

`whenHeard`（`usePlayHistoryRecorder.ts:43-59`）逐次 `timeupdate` 取位置差：

| 情况 | 判定 | 结果 |
|---|---|---|
| `audio.paused` | 暂停中 | 不计（且更新基准点，恢复后不会把暂停时长算进去） |
| `step <= 0` | 位置没动或倒退 | 不计 |
| `step > 2 s` | 跳转 | 不计（`MAX_STEP_SECONDS = 2`，`:28`） |
| 其余 | 真在响 | `onSound(step)` → `noteHeard(step)` |

### 3.3 一次聆听什么时候开始

`noteListenStart` **不在**「加载了歌」时调用，而在**第一声真的响了**时（`usePlayHistoryRecorder.ts:96-103`）：

```
sounded(step):
  if currentListen() === null: noteListenStart(song, lengthOf(audio, song) * 1000, Date.now() - step*1000)
  noteHeard(step)
```

- `startedAt = 现在的时刻 − 这一步的秒数`，所以起点是「第一声」而不是「第一次 `timeupdate`」。
- 同一 `songId` 再次 `noteListenStart` 不会新起一次，只补写 `durationMs`（`playTracker.ts:86-90`）——
  路线切换（Web ⇄ HiFi）、automix 换 deck 都不该把一次聆听劈成两半。
- 非库内歌曲（`localHistorySongIdOf` 返回 `null`）直接 `reset()`，不留痕：历史只能指向 `local_music` 的行。

### 3.4 什么时候算「已播放」、什么时候算「播完」

**入库门槛**：`heardMs < 5000` 的聆听**什么都不写**（`playTracker.ts:23, 134`）。这条门槛与工业界惯例一致，
也是旧「最近播放」列表用过的同一个数——两本账对「什么算一次」口径相同。

**播完判据**（`playTracker.ts:112-116`）：

1. `endReason === 'ended'` → `completed = 1`（歌真的放完了，不看百分比）；
2. 否则 `durationMs > 0 && heardMs >= durationMs × 0.95` → `completed = 1`；
3. 其余 `completed = 0`。

第 2 条是「拖到 96% 再让它放完几秒」也算播完的那种情况；第 3 条意味着 `durationMs = 0`（长度未知）且不是自然播完时，
永远不会被判为播完。

### 3.5 「听众日」的边界

`dayOf`（`src/services/history/historyDay.ts`）：**凌晨 04:00 换日**，按本机时区。夜里听到 1 点仍算前一天。
同一公式也用在旧存档上，所以 `play_daily` 的 day 与旧记录的 day 是同一天。

### 3.6 收尾的五个入口

| 触发 | 调用 | `endReason` |
|---|---|---|
| 音频 `ended` | `onEnded`（`usePlayHistoryRecorder.ts:105-108`） | `'ended'` |
| 换歌（`songKey` 变） | 新 effect 开头（`:91-93`） | 元素已 ended ? `'ended'` : `'replaced'` |
| 窗口关闭 | `pagehide`（`:109-113`） | `'quit'` |
| effect 清理（关窗、切路线、换 deck） | `:126-129` | 元素已 ended ? `'ended'` : `'replaced'` |
| 测试/重置 | `resetListenForTests()` | 不写 |

`noteListenEnd` 先 `reset()` 再判断，所以**重复调用安全**：第二次没有状态可写，返回 `null`。

### 3.7 一次提交写三处

`playTracker.ts:151-190`，单个 `transaction('rw', play_events, play_daily, local_music)`：

```
play_events.put(event)
play_daily: 有行则 { plays+1, completed+completed, skipped+!completed, heardMs+heardMs }
            无行则 { id, day, songId, plays:1, completed, skipped, heardMs, legacy:0 }
local_music.update(songId, { playCount+1, completedCount+completed, skipCount+!completed,
                             totalHeardMs+heardMs,
                             firstPlayedAt: 已有则 min，没有则 startedAt,
                             lastPlayedAt: max(已有, endedAt) })
```

- `local_music` 里**没有这首歌**（已被删除/移动）时，事件与日行照写，计数跳过 —— 计数发生了，行不在了。
- 事务失败：`console.error('[History] the listen could not be written:', error)` 并返回 `null`；**这一次聆听丢失**，
  没有重试队列（见 §7 偏差 4）。
- 成功后 `notifyHistoryChanged()` 广播 `folia:history-changed`，explore 墙的两段与设置页的计数会重读。

## 4 读取侧（谁在用这些表）

| 消费者 | 读什么 | 入口 |
|---|---|---|
| 面板「历史」页九块 | `play_daily` + 年内 `play_events` + `local_music` 计数 + 实体表 | `historyStats.ts` / `historyDashboardModel.ts` |
| 熟悉 / 陌生两个机器队列 | `local_music.playCount`、`lastPlayedAt` | `startQueue.ts:38-67` 的 `poolForMode` |
| explore 墙「最近播放」「再听一次」 | `play_daily`（按天倒序去重）与 `local_music`（`playCount > 1`） | `recentListens.ts` |
| 存储页「播放历史明细」 | `play_events.count()` | `historyMaintenance.ts:48` |

`poolForMode` 的口径：熟悉 = 听过的按 `plays` 降序（同分按 `lastPlayedAt`，再同按 id，保证两次抽取顺序稳定）；
陌生 = `plays === 0` 的按 id；两者池子为空时退回整库（新装或全听光）。

## 5 生命周期（自动跑的两件事）

`startHistoryMaintenance()` 在本地曲库启动流程里调用一次（`useLocalLibraryCatalog.ts`，在 `setCatalog` 之后，
避免与曲库重建抢 `local_music`）：

1. **回填一次**（`historyBackfill.ts`）：若 `folia_history_backfill_v1` 不是 `'1'`，读旧存档 `folia_recent_plays`
   （只读不写），把每条 `days: [day, listenings][]` 变成 `play_daily` 行（`legacy: 1`），并给 `local_music`
   加 `playCount` 与 `lastPlayedAt`；`firstPlayedAt` 不伪造。幂等靠两件事：marker，和「已存在的 `legacy = 1` 行直接跳过」。
   **不生成 `play_events`** —— 按天次数不是一次聆听，伪造会把假的钟点塞进时段图。
2. **剪枝，一天一次**（`historyMaintenance.ts:32-38, 82-97`）：`folia_history_prune_day_v1` 存 `dayOf(now)`，
   当天已跑就跳过；否则删 `startedAt < now − 3×365 天` 的明细。窗口按自然天数算，不按听众日。
   `play_daily` 不动，所以年曲线与完成率在明细被剪后仍然正确。

设置页「存储与备份 → 清理」里的「播放历史明细：N 条 · X MB」调 `clearPlayEvents()`：清空 `play_events`，
`play_daily` 与六列不动（`PLAY_EVENT_BYTES = 240` 只是量级承诺，不是测量）。

## 6 测试覆盖（现在是这些）

| 文件 | 覆盖 |
|---|---|
| `test/unit/services/playTracker.test.ts`（12） | 5 秒门槛、95% 判据、`ended` 必 completed、同日累加、`firstPlayedAt`/`lastPlayedAt` 取极值、seek 不进 `heardMs`、库里无此歌仍写日行、重复收尾、id 三条来源、换路线续算、换歌新建 |
| `test/unit/components/historyFromPlayback.test.ts`（3） | 真接缝：播 30 s 换歌 → 一条 `replaced` + 日行 `skipped: 1` + 六列；播 2 s 换歌 → 什么都不写；播 30 s 播完 → `completed: 1` |
| `test/unit/services/historyBackfill.test.ts`（9） | 回填形状、只读不写、marker、幂等、坏数据、缺歌 |
| `test/unit/services/historyMaintenance.test.ts`（7） | 剪枝窗口、一天一次、计数与清空、清空后 `play_daily` 仍在 |
| `test/unit/services/historyStats.test.ts`（13） | 纯函数：合计/月/年/24 小时/周几/连续天数/榜单/日序列/最近 |
| `test/unit/services/recentListens.test.ts`（6） | 按天去重、已删歌跳过、复听排序、limit |
| `test/unit/components/historyDashboardModel.test.ts`（19） | 九块的折叠、榜内缩放、空态 |

## 7 已知偏差与风险（按重要性）

> 2026-11-19：第 1、2、3 条已修（`3adb49dcc`）——cleanup 只在 `audio.ended` 时收尾，换 deck/换路线不再把一次聆听劈成两条；元素 `loadstart`（同一首重新装载）或「拖回开头」都会先收尾再开新的一次；死徽标换成 `!row.finished`（键 `history.unfinished`）。余下第 4–9 条未修。

1. **换路线会把一次聆听劈成两条。** effect 的依赖是 `[audioRef, activeDeck, playbackRoute, songKey]`
   （`usePlayHistoryRecorder.ts:133`），而清理里无条件 `noteListenEnd`（`:128`）——清理分不清「这首歌听完了」
   和「只是换了个观察对象」。Web ⇄ HiFi 在同一首歌播放中切换时会命中：先写出一条部分明细（`'replaced'`，
   `playCount +1`），紧接着新 effect 又从第一声起算第二次。`noteListenStart` 的「同一 songId 续算」救不回来，
   因为清理已经把状态清空。
   automix 换 deck **不是**这个问题：换 deck 意味着旧那首到头了，收尾正是对的；只是新那首的起点会比交叉淡入的
   真实起点晚几秒。
   *建议改法*：清理里不写；把「这首歌结束了」交给换歌那一段（`:92`）、`ended`（`:106`）、`pagehide`（`:111`），
   再补一个只在组件卸载时跑的 effect 兜底。这样路线切换时 `currentListen()` 仍非空，`noteHeard` 会继续累加到
   同一次聆听上，正是代码注释想要的语义。
2. **同一首歌手动重播会并成一次。** 点同一首（`songKey` 不变）时元素回到 0，`seeked` 只加 `seekCount`，
   后续位置差仍是小步 → `heardMs` 继续累加，不新起聆听。结果：听两遍只记 1 次，`heardMs` 却是两遍之和
   （因此很容易被判成 `completed`）。
   *建议改法*：`seeked` 里若位置回到 0 且已有 `heardMs >= 阈值`，先收尾再起新的。
3. **`endReason = 'skipped'` 从未被写入**，而 `HistoryTab.tsx:159` 为它准备了徽标（见 §2.1）。
   要么把这个理由用起来（按「下一首」时传它），要么删掉这个徽标。
4. **`durationMs` 未知时百分比不可用。** `lengthOf` 会兜底到目录时长或 4 分钟，但两者都没有时写 `0`；
   这种行只能靠 `endReason === 'ended'` 判播完。
5. **写失败即丢。** 事务失败只记一条日志，没有重试。断电/崩溃同理（`listen` 只在内存）。
6. **`timeupdate` 分辨率 250 ms。** 「刚好 4.9 秒」可能被记成 5.1 秒，反之亦然；`heardMs` 的绝对误差也在 ~250 ms 量级。
7. **交叉淡入的那几秒只算一条。** 同一时刻两个 deck 都在响，记录跟着 `activeDeck`（`getDisplayElement`）走，
   淡出那一侧的尾巴不计入它的 `heardMs`。
8. **`legacy = 1` 的行没有明细。** 任何「按小时/按周几」的图在升级前的那段历史里是空的；
   dashboard 的时段图因此只覆盖本版本运行过的时间。UI 尚未对这一点加标注（设计稿 §八 要求标注，未实现）。
9. **时区/夏令时。** `dayOf` 用调用时刻的本机时区；一次跨时区或跨 DST 的聆听按开始时的规则落在一天里。

## 8 与设计稿的差异

| 设计稿（`history-dashboard.md`） | 现状 |
|---|---|
| H0 写「Dexie 1.1 加两张表」 | 实际是 **1.3**（1.1 被 `albumContextKey`、1.2 被歌单占用） |
| H1 写「`recentPlays.ts` 双写保留」 | 双写在 M3-02e 整份删掉，旧存档只被回填读一次 |
| §五 要求 `legacy = 1` 的行在 UI 标注「2026-11-14 之前仅有按天次数」 | **未实现**（见风险 8） |
| §五 要求设置页「只清明细」一行 | 已实现（`363039610`） |
| §六 的榜单来源 `play_daily` join `local_library_assignments` | 已实现，沿 `mergedInto` 链解析到存活实体 |

## 9 身份：一首歌是怎么被认出来的（2026-11-19 追查）

结论先说：**不是按内容指纹认的，是按「库内相对路径」认的。**

- 主键 `LocalSong.id` 是代理键：`local_${Date.now()}_${随机}`（`src/services/localMusicService.ts:201-202`），与音频内容无关。
- 扫描时按路径认人：`const existingSongsByPath = new Map(existingSongs.map(song => [song.filePath, song]))`（`src/services/localMusicService.ts:589`），
  新文件用 `existingSongsByPath.get(snapshotFile.relativePath)` 找前身（`:722`），找到就沿用 `existingSong.id`（`:864` 的 `const songId = existingSong?.id || generateId();`）。
- `fileSignature = buildFileSignature(relativePath, size, lastModified)`（`:350`）只决定「要不要重读元数据」（`:615`），不影响 id。

### 9.1 什么情况是安全的

同一路径换文件（原地升级音质、重新 rip、换内嵌封面）：`filePath` 不变 → 同一行、同一 id → `play_events`、`play_daily` 与六列全部连续。

### 9.2 什么情况会分裂

- 换路径：`01.flac` → `01.flac24`、搬到 `Album (Hi-Res)/`、改名；
- 删掉旧文件、扫描过、再加新文件；
- 换库根（整个库重新添加）。

后果：新行新 id，六列从 0 开始；旧的 `play_events` / `play_daily` 变成孤儿——仍在库里、仍计入总播放次数，
但 `local_music` 里没有对应行，历史页「最常听」查不到名字，熟悉/陌生池子也当两首歌。

### 9.3 处理方案（按代价从低到高）

1. **收窄口径、写清说明**（零成本）：明确「原地替换安全、换路径即新歌」，升级音质时保留原文件名与原目录。
2. **加 `identityKey`（推荐先做这个）**：`local_music` 加一列
   `identityKey = normalize(title) | normalize(artist) | normalize(album) | round(duration / 2s)`。扫描遇到新路径时先按 `identityKey` 找「同一首歌」：
   - 只找到一条、且它的文件已不在库里 → 让新行**继承旧 id**（`local_music` 换 id 或直接复用），历史自动连上；
   - 找到一条仍在库里的（同一专辑的两个来源）→ 不合并，按两首歌记（避免同名同长误并）；
   - 找到多条 → 不自动处理，留给用户。
   真要合并数据时：`play_events.songId` 批量改写 + `play_daily` 同日行相加 + 六列相加，一个事务里做完。
3. **墓碑**：删除时保留 `{ id, identityKey, deletedAt }`（或 `local_music` 行留着标 `missingAt`），
   让「删掉又放回来」「换库根后重新添加」能认领历史，而不是从 0 开始。
4. **内容指纹**（Chromaprint/AcoustID，或自己解码算 PCM 哈希）：真正与路径、标签无关；
   但要么带 native 依赖、要么解码整首算哈希，与「零出网、不引运行时依赖」的纪律冲突，只在 2、3 都不够时再考虑。

### 9.4 建议的落地顺序

先做第 2 步的「识别 + 继承 id」（不动历史数据也能覆盖改名、搬目录、换库根三种最常见场景），
再决定合并动作是自动（扫到就合）还是让用户确认（历史页给一条「这可能是同一首歌，要合并吗」）。

### 9.5 已实现：`identityKey` 与「搬家继承」（2026-11-19）

- 新模块 `src/services/localMusicIdentity.ts`：`normalizeIdentityText`（NFKC、小写、去标点与符号、折叠空白）、
  `identityKeyOf({ title, artistNames, albumName, durationMs })`、`identityKeyOfSong(song)`（从 `title` + `importedMetadata` + `duration` 取）、
  `claimMovedSongs(arrivals, departures)`、`carryPlayStats`，以及 `IDENTITY_DURATION_BUCKET_MS = 2_000`。
  时长取**向下取整**的 2 秒桶（取整会把桶边界放在半格上，重编码差 1ms 就换键）；歌手名排序后再拼，`A feat. B` 与 `B feat. A` 同键；
  没有标题的行返回 `null`——不给它发键，否则所有无标题文件会互相认领。
- `LocalSong` 加 `identityKey?: string`（`src/types.ts`），随每次扫描写入：新行在 `buildImportedSong` 之后补，
  被复用的旧行若还没有键，也在这趟扫描里补写（`reusedNeedingKey` 一并进 `saveLocalSongs` 的批量写）。
- 认领规则（`src/importFolderContents` 内，删旧行之前）：同一键下**恰好**一个新路径、**恰好**一个消失的旧行，才认领。
  两个新文件同键（同一首歌两份拷贝）或两个旧行同键都不认领——宁可让它成为两个记录，也不把别人的收听史接上去。
  认领后：新行**继承旧 id**、把六列播放计数搬过来（`carryPlayStats`，旧行没有的字段保持缺失）、`fileHandleMap` 换键；
  被认领的旧行不删（同 id 的 `bulkPut` 正好覆盖它）。
- 因此这些引用继续指向同一首歌：`play_events.songId`、`play_daily.songId`（键是 `${day}:${songId}`）、
  歌单里的 `songId`、`local_library_assignments`，以及熟悉/陌生池子的 `local_music.playCount`。
- 覆盖到的场景：库内改名、换文件夹、换扩展名（`01.flac` → `01.flac24`）、删旧同时加新（同一次扫描内）。
- **还没覆盖**：跨库根搬家、以及「先删掉、扫描过、过一阵再放回来」——这两种情况旧行在扫描时已被删除，没有东西可继承，
  需要 §9.3 第 3 步的墓碑表（**已实现，见 §9.6**）；两行都在库里的合并也不自动做。

### 9.6 已实现：墓碑（2026-11-19）

- 新表 `local_music_tombstones`（Dexie v1.4，`'id, identityKey, deletedAt'`），行是
  `SongTombstone extends LocalSongPlayStats { id; identityKey; deletedAt }`——它只记住「这首曾经存在、有多少次收听」，
  不记标题、路径、封面，因为这些都会随新文件重写，记了反而要维护两份。
- 模块 `src/services/history/songTombstones.ts`：`rememberDeletedSong(song)`（无 `identityKey` 或无历史就**不写**）、
  `rememberDeletedSongById(id)`（按 id 取行再调上面的）、`claimTombstone(identityKey)`（同键**恰好一条**才取走并**立即删除**）、
  `carryTombstoneStats(song, marker)`、`pruneTombstones(now)`。
- 为什么无历史就不写：标记只有一个用处——把收听史还给回来的文件；一次都没听过的行没有可还的东西，
  留着只是给每次「这首又被删了」多发一张牌。
- 为什么用掉即删：同一首歌的两份拷贝先后回来时，第二份不该再继承同一段历史；`claimTombstone` 拿不到就不再找。
- 保留期 `TOMBSTONE_RETENTION_DAYS = 180` 天、上限 `TOMBSTONE_LIMIT = 2_000` 条（超了按 `deletedAt` 从旧到新裁），
  与播放明细同时在同一趟清扫里剪（`startHistoryMaintenance` → `pruneTombstones` → `prunePlayEvents`）。
- 四条删除路径都留标记：扫描时消失的行（删前）、`deleteLocalSong(id)`、`deleteSongsByIds(ids)`（含「移除已导入根文件夹」）、
  `deleteFolderContents(folder)`。扫描侧另有 `survivingKeys` 守卫：同键还有存活行时**不**认领墓碑，
  免得把「同一首歌的另一份拷贝」的历史接给新文件。
- 认领发生在 `importFolderContents` 里、`claimMovedSongs` 之后：仍无 id 的新行按 `identityKey` 找墓碑，
  命中就 `carryTombstoneStats` + 继承 id，日志 `[LocalMusic][Import] N returning file(s) took their old row back.`。
- 现在覆盖到的场景：跨库根搬家（旧根移除时留标记 → 新根扫描时认领）、删掉 → 扫描 → 过一阵放回（180 天内）。
- **仍然不自动做**：两行都在库里时把两份记录合并成一条（要改 `play_events.songId`、合并同日 `play_daily`、六列相加），
  以及墓碑保留期外的回归（超过 180 天就真的从 0 开始）。

### 9.7 已实现：强指纹兜底（2026-11-26）

§9.5/§9.6 的两条路都依赖 `identityKey`，而键里含标题、歌手、专辑——**改名同时改标签**时键会变，
文件明明还在，历史却被拆成「删一首 + 加一首」。补的是一条不看标签的证据：

- `src/services/localMusicIdentity.ts` 新增 `SongFingerprint = { size, durationMs }`、
  `fingerprintOfSong(song)`（取 `fileSize` 与 `duration`）、`isUsableFingerprint`（两个数都要 > 0）、
  `isSameFingerprint`（**字节数完全相等**，时长允许 ±`FINGERPRINT_DURATION_TOLERANCE_MS = 200` ms——
  重编码会差一两帧，200 ms 远小于两首不同歌撞在一起的概率）。
- `claimMovedSongs` 现在是两遍：先按 `identityKey`（原规则不变），**没被认领的**再按指纹认领；
  指纹这一遍同样要求**双向唯一**——一个到达只配一个离开、那个离开也只被一个到达要，否则两边都不认。
  返回值多了 `inheritedByFingerprint`，日志里会写「N 个搬家文件继承了旧行（其中 M 个靠文件大小与时长）」。
- 墓碑侧：`SongTombstone` 加可选 `fileSize` / `durationMs`（不建索引、不做 Dexie 迁移；最多 2,000 行，内存过滤足够），
  `rememberDeletedSong` 顺手记下这对数，新函数 `claimTombstoneByFingerprint(fingerprint)` 在
  `claimTombstone(key)` 拿不到时兜底；`claimTombstone` 本身不动，老调用方与老标记照旧。
- 不做的：内容哈希/声学指纹（要解码音频或引依赖，违反「零出网、不引新依赖」）；「字节数 + 时长」相同但
  时长差超过 200 ms 的不认（宁可丢一次历史，也不把别人的收听史接上去）。
- 测试：`test/unit/services/localMusicIdentity.test.ts`（指纹本身、±200/±201 边界、双向歧义、identity 优先）、
  `test/unit/services/songTombstones.test.ts`（写入指纹、改键后靠指纹认领、歧义拒绝、用掉即删）。

