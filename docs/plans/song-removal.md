# 歌曲的两层移除：隐藏当前歌曲 / 从曲库移除

2026-12-10。起因：误点「从音乐库移除」清空 `local_music` 后，用墓碑恢复行，五个内置评分歌单和自建歌单里的成员都回不来。查清后发现「移除」与「文件暂时不见了」在代码里是同一个动作，于是拆成两层：

- **A 隐藏**：这首歌不出现在曲库里，但行、id、歌单成员、评分、播放历史、歌词与标签缓存全部保留；文件回来或用户取消隐藏就回到 `present`。
- **B 从曲库移除**：真正的移除——删行、清歌单成员、清播放历史、删墓碑；再次导入是全新歌曲（新 id、新 `addedAt`）。**两层都不动磁盘文件。**

## 为什么原来会丢

三处独立丢失点叠加：

1. 扫描把「这轮没看到」当删除（`localMusicService.ts` 的缺席分支原本 `rememberDeletedSong` → 删行 → `removeDeletedSongIdsFromPlaylists`）；
2. 读歌单时 `repairPlaylistSongIds` 会把曲库里查不到的 id 就地剪掉并落盘；
3. 墓碑只记身份与播放计数，不记歌单成员，回来也补不回。

## 实现

- 数据：`LocalSong` 增加 `availability?: 'present' | 'missing'`、`missingDetectedAt?`、`hiddenByUser?`（接口在 `src/types/localAvailability.ts`；缺省按 `present`，老库不迁移）。`getLocalSongs()` 默认过滤 missing，需要全量时传 `{ includeMissing: true }`。
- 扫描：找不到文件的行走 `markLocalSongMissing` 并保存，不再删行/写墓碑/摘歌单；文件回来且不是用户隐藏的，清回 `present`。歌单读取的修补只剪「库里完全没有这个 id」的成员。
- 移除（B）：`deleteSongsByIds` / `deleteFolderContents` / `deleteLocalSong` 不再写可认领墓碑，并调用 `purgeSongReferences`（歌单 + `play_events` + `play_daily` + 墓碑）。
- 隐藏（A）：`hideSongsByIds` / `listHiddenSongIds` / `unhideSongsByIds`；目录批量条新增「隐藏」动作；设置 → 存储 → 维护组新增「恢复隐藏歌曲」一行。
- 危险确认：从曲库移除的确认表单加「我明白…」勾选框，未勾选时确认按钮禁用、焦点落在「取消」。

## 迁移与回退

- 迁移：无需一次性迁移；老记录没有 `availability` 就是 `present`，第一次扫描会把缺席行标成 missing。
- 回退：`availability`/`hiddenByUser` 都是可选字段，代码回退后旧版本按普通行处理；被 B 层移除的歌已经在各表里清干净，回退不会把它们找回来。

## 验收

1. 五心歌单里的歌移出扫描目录 → 歌单成员还在、库里显示为「已隐藏/缺失」；放回原路径 → 同一 id 回来，仍是五心。
2. 从曲库移除该歌 → 歌单、评分、播放记录里都不再有它；重新导入 → 新 id、无歌单。
3. 两层的动作前后，磁盘文件数与哈希不变。
4. `getLocalSongs()` 默认看不到 missing；`{ includeMissing: true }` 能看到。
5. 扫描不写墓碑、不摘歌单成员（单测 `localMusicService.test.ts` 的「文件消失只标 missing」「真删除清播放历史」两条锁住）。

## 补丁：两条建议（2026-12-10，提交 `fix(library): hidden members are counted, and unhiding checks the file`）

架构师复核提出的两条「这次没动」的建议，按人要求处理掉：

- **歌单里被隐藏的成员不再静默消失**。宿主在给集合层的描述上带 `hiddenTrackCount`（= 歌单登记的全部 id − 当前可见可播的 id），集合层的 meta 尾巴上说一句「另有 N 首已隐藏」。不出灰行、不给操作：恢复入口只有一个（设置 → 存储 → 恢复隐藏），避免在播放上下文里造第二个删除/恢复面。收藏视图（`isVirtual`）不算：收藏不改自身成员，隐藏就是不可见。
- **取消隐藏前先确认文件在场**。`unhideSongsByIds` 现在对每个候选做一次不弹权限框的 `getFile()`：`NotFoundError`/`TypeMismatchError` 判不在——隐藏标记照清（用户的意思要执行），但行仍标 `missing`，等扫描接回；句柄丢了、权限还没恢复、根目录不在，一律当作「说不准」，照常恢复，交给下一轮扫描。返回 `{ restored, missing }`，设置页的成功提示会补一句「N 首的文件还没回来，仍标为缺失」。
- 门禁：`tsc` 0；`literalKeys` / `settingsAnchorCoverage` / `localSongAvailability` / `localMusicService` 4 文件 67 例全过；`dedicatus` 新问题 0（基线 37）。
