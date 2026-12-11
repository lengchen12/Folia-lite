# 发布后审计（2026-12-10）

`main` 的快照是 `2ce53f2c0`。审计对象是快照之后落在 `refs/heads/dev` 上的 12 个提交
（`ac4df94ec` … `8690ad067`），目的是发版前确认「提交信息说的」和「代码做的」是同一件事，
并修掉能直接看到的小问题。**不构建、不打包、不 push。**

审计期间 `dev` 上又多了一条 `4cee7facb`（纯文档：`docs/plans/lyrics-workspace-split.md` +
README 索引，另一会话），不在下面 12 条之内，只做了粗读：没有代码、没有 i18n 键、没有登记表项，通过。

## 1. 逐条结论

| 提交 | 主题 | 结论 |
|---|---|---|
| `8690ad067` | 探索墙的「⋯」菜单收进回首页 / 歌词可视化 / 设置；下拉只用一块玻璃底板 | 通过。`LatticeMoreMenu` 的 `role`/`aria-*`/Esc/外点关闭齐全，三语同改 4 行 |
| `e97245666` | 评级归一从「每次启动全库扫」改成一次性迁移 | 通过。`web:song_rating_normalized_v1` 已在 `dev/dedicatus/storageKeys.mjs` 登记；`once` 只在 `bootstrap.tsx:134` 用，运行期补净（`localFavorites.ts:60`）仍每次真扫；抛错不记标记 |
| `0dce7af3d` | 能等的维护排到首屏之后 | 通过。`startupIdleQueue` 的 30 s / 5 s / 200 ms 三个常量有注释；`bootstrap.tsx` 里 `renderApp()` 在前、内置歌单 3 s 在后 |
| `a2e328b55` | 规则：不经允许不点界面；两层移除的分析 | 通过。`docs/plans/library-song-removal.md` 的「扫描删除分支 / 读歌单时的修补 / 墓碑不认领」三条与代码一致（`src/services/localMusicService.ts` 的 `purgeSongReferences` 与 `localPlaylistService` 的修补） |
| `43f3421ee` | 窄条里的文件夹入口也叫「列表显示」 | 通过。三语 `wallNavFolders` 与 `middleBarAdapter.ts:63`、`middleBarSeamPanel.tsx:45` 两处硬编码 map 同步 |
| `df4795241` | 规则：不要随手跑全量测试 | 有小问题（已记录，未改代码）。这条 docs 提交**顺手把 `43f3421ee` 的改名整块回退了**（三语 + 两个 map 全回「目录 / Folders / Folder」），属于陈旧缓冲误提交；后由 `3eb6895f6` 再改回。HEAD 现状正确（`git grep wallNavFolders` 一致），但「docs 提交碰源码」这件事值得记一笔 |
| `9fd6580b6` | 缝上停靠栏里不再有设置，期望跟着挪 | 通过。期望值与 `8690ad067` 的 `DOCK_TOOLS` / `APP_TOOLS` 一致：dock `stage/search/queue`、page `directory/manage-hidden`、app `player/settings` |
| `49663eb71` | 文件不在 ≠ 用户不要了 | 通过。`availability: 'missing'` 是新增状态、老行按 present 处理（`src/services/localSongAvailability.ts:11`）；`getLocalSongs()` 默认过滤（`src/services/db.ts:267`），`includeMissing` 才看得见 |
| `3eb6895f6` | 隐藏保留一切，移除清空一切 | 通过（**服务层缺测试，本轮补**）。`docs/ROADMAP.md`、`docs/plans/song-removal.md`、README 索引三处都同步了；三语各 12 行 |
| `1a7d2725e` | 等一个安静的时刻而不是放弃；播放中维护继续等 | 通过。`startupCatchUpScan` 的 `isQuiet` 判定与 `reportWaiting` 只报一次；`findOrphans` 改分块读（500 一行一批，批间让出主线程） |
| `13b33c610` | 移除的歌不留喜爱度行与库归属；隐藏要重读文件夹树 | 通过。`purgeSongReferences` 补 `song_affinity.bulkDelete` / `local_library_assignments.bulkDelete`；`useLibraryHomeLocal.ts` 的 `afterAction` 把 `hide` 也算进「树要重读」 |
| `ac4df94ec` | 隐藏成员被计数；取消隐藏前查文件 | 有小问题已修（见 §2.1）+ 一处语义缺陷已记录（见 §3.1）。`unhideSongsByIds` 的 `missing` 分支写回丢失，是这轮唯一的功能性 bug |

两条规则线（`a2e328b55`、`df4795241`）都能对上 `AGENTS.md` 的现行段落；12 条里没有一条把磁盘文件
删掉或改写——`deleteSongsByIds` / `purgeSongReferences` / `removeImportedRootContents` 只动 Dexie 行、
封面缓存与目录句柄。

## 2. 本轮改掉的小问题

### 2.1 取消隐藏时，文件确实不在的那首歌会被存成「可见」

`src/services/localMusicService.ts` 的 `unhideSongsByIds` 原来是这样：

```ts
const restored: LocalSong = { ...song };
clearLocalSongMissingState(restored);
if (!(await isLocalSongFileStillThere(song))) {
    markLocalSongMissing(restored, { hiddenByUser: false, now: Date.now() }); // 返回值被丢掉
    missing += 1;
}
rows.push(restored);
```

`markLocalSongMissing` 是纯函数、返回新行（`src/services/localSongAvailability.ts:26`），不写回就等于
把「文件不在」的歌按**可见**存进库：返回值里报 `missing: 1`，界面却把它当可用歌显示，点播放才失败。
改成 `restored = markLocalSongMissing(...)`，并补了断言这一点的测试。

### 2.2 隐藏 / 取消隐藏一整条链路没有测试

`3eb6895f6` 与 `ac4df94ec` 给服务层加了两层移除的语义，但测试只覆盖了「移除清引用」和纯函数
`markLocalSongMissing`。`test/unit/services/localMusicService.test.ts` 补了 6 条：隐藏保留
播放历史 / 喜爱度 / 库归属、未知与已 missing 的 id 被跳过、`listHiddenSongIds` 只列用户隐藏的行、
文件还在时恢复干净、文件不在时仍留 missing 标记、扫描器标的 missing 不被 `unhide` 碰。

### 2.3 `LatticeChromeBar.css` 的中文注释被写坏、文件带 BOM

`8690ad067` 重写这个样式表时把 4 处中文注释写成了乱码（GBK 往返），并在文件头留了 UTF-8 BOM
（CSS 的 BOM 本身合法，但同目录其他表都没有）。注释按 `2ce53f2c0` 的原文恢复，并补了一行说明
「⋯」入口；`git diff --numstat` 只有 13+/8−，全部落在注释里，规则本体一个字没动。

### 2.4 `docs/plans/library-song-removal.md` 没进 `docs/README.md` 索引

`a2e328b55` 新建了这份 123 行的分析，README 只登记了实现文档 `plans/song-removal.md`。按
`docs/README.md` 开头的规矩（「docs 只描述仓库里还活着的东西」+ 索引即目录）补了一行。

## 3. 没修的问题（需要拍板或跨层）

### 3.1 「另有 N 首已隐藏」把「文件不见了的歌」也算进去

- `src/library/app/GridViewOverlayHost.tsx:159`：`hiddenTrackCount = playlist.songIds.length - songIds.length`。
- `songIds` 是 `validSongIds` 过滤后的，而源数据 `surfaceProps.localSongs` 来自 `getLocalSongs()`
  （默认过滤 `availability !== 'missing'`，`src/services/db.ts:267`）。于是扫描器标的 missing 与用户
  主动隐藏**落在同一个差里**。
- 文案在 `src/library/suites/bravais/BravaisCollection.tsx:354-359`（`libraryBravais.hiddenMembers`，
  「另有 {{count}} 首已隐藏」）。

要分开这两类必须把 `hiddenByUser` 从 `App → homeModel → surfaceProps` 穿下来（真正区分需要
`listHiddenSongIds()`，`src/services/localMusicService.ts:1817`，async 读 `local_music` 全表），
是跨层协议改动，超出「小问题」的范围。用户能感知的错误：盘里拔掉一首 → 歌单头显示「另有 1 首已隐藏」，
点进隐藏管理却看不到它（那里只列 `hiddenByUser`）。
**建议**：要么把文案改成中性的「另有 N 首不在曲库」，要么下一轮把 `hiddenByUser` 加进 collection 契约。

**已修（2026-12-10，同一天）**：`useLocalLibrary` 读整表时顺手分出 `hiddenSongIds`（经
`LibraryHomeData.hiddenSongIds` 传到集合宿主），歌单头的计数改由
`core/collection/hiddenPlaylistMembers.ts` 求交，文案保持「已隐藏」；单测见
`test/unit/library/core/hiddenPlaylistMembers.test.ts`。`listHiddenSongIds()` 仍是 async 全表读，
没有进渲染路径。

### 3.2 `df4795241` 的「docs 提交回退源码」

见 §1。当前 HEAD 正确，但这类误提交没有门禁能挡住（`dedicatus` 只看登记表）。建议后续 docs 提交前
`git show --stat` 自查一遍「文件数超过 15 个先拆」之外的规则：docs 提交的文件名应只有 `docs/`、`*.md`、`AGENTS.md`。

### 3.3 启动维护队列没有取消 / teardown

`src/services/startupIdleQueue.ts` 的 `started` / `draining` 是模块级布尔，`startStartupIdleQueue()`
调一次就不再重来；没有 `stopStartupIdleQueue()`。开发期热重载或整页重挂会留下一条 2 s 轮询的
`waitForQuiet`（只在播放中才轮询）。`1a7d2725e` 加的 `startupCatchUpScan` 有 `cancel`，队列这条没有。
生产环境单次启动无影响，因此不改。

### 3.4 播放中不插队

`waitForQuiet()` 只在任务**开跑前**判一次；任务跑到一半用户点播放，任务继续跑完。这是
`0dce7af3d` 注释里写明的取舍（「宁可这次会话不跑，也不打断播放」），但只覆盖了「等」，没覆盖「让」。
真正的「任务中途开播就让路」需要每个任务支持 `AbortSignal`，跨多个服务，记录不修。

### 3.5 一直播着的会话里，这些维护永远不跑

同 §3.4 的直接后果：老封面迁移、孤儿清理、喜爱度播种、内置歌单只在「没在播放」时跑。用户如果只在
播放时开着应用、从不暂停，它们要等下一次启动。设计如此（宁可推迟不打断），但值得在发布说明里不承诺
「打开就完成」。

## 4. 门禁原始输出

在 `dev` 工作区（含本轮四处改动、不含他人未提交的两个 middleBar 文件）跑：

```
> folia-lite@0.8.2-0.1 typecheck
> tsc --noEmit
exit=0
```

```
> folia-lite@0.8.2-0.1 dedicatus
> node dev/dedicatus/cli.mjs
Dedicatus：新问题 0 条（error 0），基线内 37 条，模式 report
exit=0
```

```
> folia-lite@0.8.2-0.1 lint
> node dev/dedicatus/cli.mjs --lint
D491 [warning] src/components/app/lattice/Lattice.tsx:327:65：Unnecessary optional chain on a non-nullish value.
Dedicatus：新问题 1 条（error 0），基线内 0 条，模式 report
```

`D491` 是 `8690ad067` 之前就有的那条可选链警告（Lattice.tsx:327），不属本轮；本轮没有新增 lint 问题。

```
> npx vitest run test/unit/services/localMusicService.test.ts
✓ test/unit/services/localMusicService.test.ts (66 tests) 260ms
Test Files  1 passed (1)
     Tests  66 passed (66)
```

按 2026-12-10 的规矩没有跑全量 `npm run test`；没有碰渲染层，因此没有开窗（见 §5）。

## 5. 未验证项与残余风险

- **UI 未验证**：`LatticeChromeBar.css` 的注释恢复不改变样式，但「⋯」菜单在窄条里的落位（宽 212px、
  贴顶 24px）没有开窗量过；`BravaisCollection` 的「另有 N 首已隐藏」也没有在实际盘里拔文件复现过。
- **全量测试未跑**：只跑了 `localMusicService.test.ts`；`dedicatus`、`typecheck`、`lint` 是门禁的另外三条。
- **数据库迁移**：这 12 条没有改 `src/services/appDatabase.ts` 的版本号或 `upgrade`，所以没有迁移风险；
  `availability` / `hiddenByUser` 是 `LocalSong` 上的新可选字段，老行读到 `undefined` 等价 present。
- **回退**：两层移除是纯行级标记，回退到旧版本后 `availability`/`hiddenByUser` 被忽略，隐藏的歌会重新出现；
  没有不可逆的数据删除（除了用户自己点的 B 层移除，那是本意）。
