# 歌曲的两层移除：隐藏当前歌曲 / 从曲库移除（只读盘点 + 设计）

2026-12-10。起因：误点「从音乐库移除」清空 `local_music` 后，用墓碑恢复行，五个内置评分歌单和自建歌单里的成员都回不来；用户从生产环境恢复 `data` 后提出两个目标：

1. 文件丢失后再加回来，不应丢掉歌单（评分歌单或自建歌单）。
2. 「从音乐库移除」这条链路要看清楚是不是上游语义、和当前「全局歌曲 ID + 认领」机制不匹配；希望拆成两层：
   - **A 隐藏当前歌曲**：这首歌不出现在曲库里，但所有数据都在；
   - **B 从曲库里移除歌曲**：真正移除这首歌的全部信息，今后再加进来等于全新歌曲；
   - A、B **都严禁删除用户的实体文件**。

本文只做只读盘点与设计，不改代码。

## 1. 文件暂时消失时，歌单为什么找不回来

答案：**对**，而且有三处独立的丢失点。

### 1.1 扫描的删除分支

`src/services/localMusicService.ts`：

- 上一次快照里有、这一次没找到的音频文件，进 `removedSongs`（`localMusicService.ts:820`）：
  ```ts
  const removedSongs = existingSongs.filter(song => !currentAudioPaths.has(song.filePath) && !keptUnreadableSongIds.has(song.id));
  ```
- 删除时先写墓碑、再删行、再**从所有歌单里摘掉这些 id**（`localMusicService.ts:1675-1683`）：
  ```ts
  for (const song of removedSongsToDelete) {
      await rememberDeletedSong(song);
      fileHandleMap.delete(song.id);
      await dbDeleteLocalSong(song.id);
  }
  await removeDeletedSongIdsFromPlaylists(removedSongsToDelete.map(song => song.id));
  ```
- `removeDeletedSongIdsFromPlaylists`（`localMusicService.ts:220-247`）对每个歌单做 `songIds.filter(...)` 并落盘。

「这次扫不到」= 文件被删除、被移动、硬盘没插、NAS 离线、目录被改名、同步盘暂停——代码一视同仁。只有**目录读取报错**有保护：`keptUnreadableSongs`（`:812-820`）会把读不到的子树下的歌原样留着；文件本身不见了没有这层保护。

### 1.2 读歌单时的「修补」也会删

`getLocalPlaylists`（`src/services/localPlaylistService.ts:397-410`）每次读歌单都对着当前曲库做 `repairPlaylistSongIds`（`:154-190`）：曲库里找不到的 id 直接 `changed = true; return;` 丢掉，然后 `saveLocalPlaylists` 落盘。也就是说：即使行还在（比如以后改成「保留缺失行」），只要读歌单时曲库里没有这首歌，成员也会被这条修补清掉。

### 1.3 墓碑只认领身份，不认领歌单

`src/services/history/songTombstones.ts` 的 marker 带 `id / identityKey / filePath / addedAt / 文件大小与时长 / 六个播放计数 / lyricsSample`；回来时 `carryTombstoneStats` 只回填计数与 `addedAt`（`:118-129`），没有歌单字段。文件回来能认领旧 id，但歌单成员在 1.1 已经删掉了，没人补回。

### 1.4 结论

「文件暂时消失 → 记录还在 → 找不回歌单」不是单一 bug，是「扫描把缺席当删除」+「歌单读时修补」+「墓碑不带歌单」三层叠加。只补墓碑字段能救「重新导入」的情况，救不了扫描当场就摘成员的情况。

## 2. 「从音乐库移除」链路：只读盘点

### 2.1 入口与动作

- 面板：`src/library/suites/bravais/useBravaisDirectoryPanel.ts` 的批量动作（播放 / 加入队列 / 新建歌单 / 从音乐库移除 / 清空选择 / 折叠全选…），以及文件夹行尾的移除（`remove-root`）。
- 控制器：`src/library/core/directory/localDirectoryActions.service.ts`（从 `LocalGrid3DView` 的批量配置原样搬来）：
  - `remove`：对「整个文件夹都被选中」的真实文件夹先 `deleteFolderSongs(path)`，再对范围内 id `deleteSongsByIds`，最后 `refreshLibrary`；
  - `removeRoot`：`removeImportedRoot(root)`；
  - 虚拟条目（「全部歌曲」）不按文件夹删。
- 确认：`BravaisSeamFormView` 的 `confirm-delete` 表单（标题「移除已选歌曲？」+ 计数 + 说明），确认按钮是危险动作但**默认聚焦**，且与批量条上的「从音乐库移除」同名——2026-12-10 的误点就发生在这里。

### 2.2 实际做了什么（`src/services/localMusicService.ts`）

| 动作 | 行/文件 | 磁盘 | 数据库 | 歌单 | 忽略标记 | 快照/句柄 |
|---|---|---|---|---|---|---|
| `deleteSongsByIds` | `:2106-2128` | 不动 | 删行 | 摘 id | — | — |
| `removeImportedRoot` | `:2134-2153` | 不动 | 删该根所有行 | 摘 id | — | 删根句柄 + 快照 |
| `deleteFolderSongs` | `:2274-2304` | 不动 | 删该子树所有行 | 摘 id | **置 ignored=true** | — |

三处都先 `rememberDeletedSong(song)` 写墓碑，再删行——这是「认领」机制的前提，但也是「移除」和「隐藏」混在一起的原因。

### 2.3 与上游/现行机制的不匹配

1. **上游语义是「删掉这份拷贝」**：`LocalGrid3DView` 时代曲库就是扫描结果，删掉 = 从此没有这首歌；现在有全局歌曲 id、认领、墓碑、docket，删掉的行还能以同一 id 回来，语义已经变了。
2. **「移除」留下了 ignored 标记**：`deleteFolderSongs` 把子树置 ignored，之后扫描不再进来；用户重新选中同一文件夹也不会自动取消忽略（有单独的「取消忽略」动作）。这与「从曲库移除 = 用户明确不要这份拷贝」接近，但与「隐藏」完全不同。
3. **歌单成员被当场摘掉**：与第 1 节同一段代码；移除 → 再导入，id 回来、歌单不回来。
4. **「全部歌曲」虚拟条目不按文件夹删**：只按 id 删，行为与真实文件夹不一致（可以接受，但要在 UI 上说清）。
5. **默认聚焦危险按钮**：`confirm-delete` 的确认按钮自动聚焦，回车即执行；批量条上同名按钮紧挨着，就是 12-10 事故的路径。

## 3. 设计：两层移除

### 3.1 状态模型

给 `LocalSong` 增加「可用性」，而不是把缺失当删除：

```ts
type LocalSongAvailability = 'present' | 'missing'; // missing: 文件暂时找不到，行与全部数据仍在
```

- `present`：正常，出现在库、可播、可入队、计数；
- `missing`：**不在**普通库视图/播放/入队/统计里出现；**行、id、歌单成员、评分、播放历史、歌词/标签缓存全部保留**；文件回来（同路径或认领成功）→ 回 `present`；
- 隐藏动作 = 用户手动把一首歌置 `missing`（与「文件暂时不在」同一状态，但来源记为 `hiddenByUser`），不影响磁盘。

歌单读取的修补改为：**只修剪「曲库里完全没有这个 id」的成员；`missing` 行保留**。这样文件丢失不会摘成员。

### 3.2 「从曲库移除」（B 层）

- 删除 `local_music` 行、所有歌单里的该 id、播放日志/统计里指向它的引用（按「全部信息」口径）；**不写可认领的墓碑**（或写 `forgotten: true` 的墓碑，扫描永不认领）——这样再次导入就是全新歌曲、新 id、`addedAt` 从现在算。
- 对根目录：删根、句柄、快照；对子文件夹：不再只靠 ignored（否则「移除」与「忽略」混为一谈），移除是移除，忽略是忽略。
- 磁盘文件一律不动（现有代码已经如此）。

### 3.3 界面与确认

- 批量条与确认表单分两个动作、两个文案：「隐藏」（安全，保留数据）/「从曲库移除」（危险，清数据，不可恢复）。危险确认加红色 + 默认不聚焦 + 需要二次确认（例如输入或勾选「我明白」）。
- 歌单里 `missing` 的歌曲显示为「缺失」，可移除或等待文件回来。

### 3.4 迁移

- 上线时把现有 `local_music` 行全部标 `availability = 'present'`；
- 现有墓碑继续按「认领」使用；B 层的新移除不再产生可认领墓碑；
- 第一次全量扫描时，把「文件不在」的行标 `missing` 而不是删除（配套 §1 的修补改动）。

## 4. 验收（改代码时要有）

1. 把一首在 5 心歌单里的歌移出扫描目录 → 歌单成员还在，歌曲在库里显示缺失；放回原路径 → 同一 id 回来，仍是 5 心。
2. 从曲库移除该歌 → 歌单、评分、播放记录里都不再有它；重新导入 → 新 id、新 `addedAt`、无歌单。
3. 两者都不改磁盘文件（前后 `Get-FileHash` / 文件数一致）。
4. 歌单读取修补不再删 `missing` 成员；仍会删「完全不存在」的 id（历史脏数据）。

## 5. 不做

- 不改上游 `LocalGrid3DView` 的旧批量语义的实现位置（只改控制器/服务层）；
- 不删除任何磁盘文件；
- 不在本轮改 UI 视觉，只记录入口与确认语义。
