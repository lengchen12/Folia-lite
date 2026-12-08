# 歌单

> 2026-11-15 定稿。范围：现有歌单链路的死链修复、歌单固化（从缓存迁到 Dexie）、五个内置智能歌单、M3U8 交换格式收尾。
>
> 决策（2026-11-15）：内置「我喜欢的 / 最近添加 / 最常听 / 从未播放 / 很久没听」五个；**不做规则编辑器**，**不加「新建智能歌单」入口**，**不做年份 / 码率 / 时长**；历史数据先用带「示例数据」标记的 mock，M3-02 后换真；顺序是**先修死链 → 再固化 → 再智能歌单 → 最后修 M3U8 导出**。

## 一、现状盘点

### 1.1 生成链路

| 生成方式 | 入口 | 代码 | 状态 |
|---|---|---|---|
| 队列存为歌单 | 播放页队列、壁纸工具队列岛 | `useLocalLibrary.saveCurrentQueueAsLocalPlaylist` → `createLocalPlaylist` | 活 |
| 选中歌曲新建歌单 | Bravais 选择态 / 目录批量 | `createLibraryDirectoryBatchPort.createLocalPlaylist` | 活 |
| 导入 M3U / M3U8 | 首页缝「导入歌单」 | `importLocalPlaylistFile` → `parseM3uPlaylist` → `matchM3uPathsToLocalSongs` → `createLocalPlaylist` | 活；路径匹配失败会跳过 |
| 点心 → 我喜欢的音乐 | 播放器 / 面板星标 | `handleLike` → `setLocalSongFavorite`；首次自动建 favorite | 活 |
| 播放 / 入队 / 移除 / 改名 / 删除 / 导出 / 封面 | 歌单集合页 | collection mutation | 活；favorite 受限 |
| 加到已有歌单 | 星标、Lattice 快捷动作、命令面板 | `openAddToPlaylist` / `openAddSongsToPlaylist` | **死** |
| 歌单内拖拽排序 | 歌单集合页 | `reorderLocalPlaylistSongs` | **死**（service 有函数，无调用方） |

### ~~1.2 两条死链的根因~~

~~两条都已在 2026-11-18 之前修好（M2-09 三刀）。留档结论：①「加到已有歌单」断层——旧 `AddToPlaylistHost` 在 `1c16a3f0` 被整文件删除，之后 `useAddToPlaylistStore.setAvailability` 零调用，`availability` 恒为 `UNAVAILABLE`，面板星标因 `isApplicable === false` 连渲染都没有；②歌单内排序断层——`reorderLocalPlaylistSongs` 零调用，列表面板只有自动排序。~~

### 1.3 数据层

- 模型：`src/types.ts:1586` `LocalPlaylist { id; name; songIds: string[]; createdAt; updatedAt; isFavorite?: boolean }`。只有静态列表，没有 `kind` / `rules` / `sort`。
- 存储：不是 Dexie 表，而是缓存条目 `local_playlists`，经 `src/services/localPlaylistService.ts` 的 `getFromCache` / `saveToCache` 落到 `api_cache` / `user_cache` / `media_cache` / `metadata_cache` 之一。
- 风险：
  - `saveToCache` 内部 catch 后只 `console.error`，**写盘失败静默**；
  - `clearCacheTables()`（清空全部缓存）只保留 bootstrap marker，会连 `local_playlists` 一起删；目前 `clearCache()` 在 src 内没有调用者，所以还没触发，但这是运气不是设计；
  - 分类清理 `'playlist'` 只匹配 `user_playlists` / `playlist_` / online provider 键，**不匹配** `local_playlists`，说明它被放在了分类体系之外。
- `getLocalPlaylists()` 会规范化、修复失效 songId、把重复导入 canonical 化，必要时回写；没有 favorite 时自动补一条 `Liked Songs`。

### 1.4 我喜欢的音乐

- `isFavorite` + `isVirtual`。`collectionMutationCapabilities.ts:48` 的 `isLocalPlaylistCollection` 特意排除 `isVirtual`，所以「我喜欢的音乐」不能改名、不能删除、**不能在集合页移除单曲**——想取消只能回播放器点心。
- 禁止删除合理；禁止移除单曲不合理。
- 导出 M3U8 的能力只看 `type === 'playlist' && playlistId`，不看 `isVirtual`，所以 favorite 可以导出。

### 1.5 本地数据能支撑什么

`LocalSong` 可用：`addedAt`、`releaseYear?`、`bitrate?`、`mimeType`、`duration`、`trackNumber`、`discNumber`、`folderName`、`filePath`、`importedMetadata.artistNames/albumName`、`replayGain*`、`localCoverAssetId`、`hasLocalLyrics`。

**没有** `genre`、`playCount`、`lastPlayedAt`、`BPM`。`releaseYear` / `bitrate` 可选，覆盖率取决于标签。

历史现状：只有 `src/components/app/history/recentPlays.ts` 的 localStorage（30 天、最多 300 首、按天计数、7 天半衰期）。M3-02 才落 `play_events` / `play_daily` / `local_music` 六列。

## 二、交换格式

### 2.1 内部存储是私有的，但这不算问题

歌单需要顺序、favorite、封面、以后的智能规则，这些不是 M3U 能表达的。**内部继续用私有 JSON + ID 列表**，不把 M3U8 当数据库。真正要修的是持久化位置（缓存表 → Dexie）和导出边界。

### 2.2 当前 M3U8 实现

`src/services/localPlaylistFileService.ts`：

- 解析：`#EXTM3U`、`#PLAYLIST:`、`file://`、Windows 路径、相对路径、带引号路径；路径匹配有“完整路径 / 去掉曲库根 / 只比文件名”三层兜底。
- 导出：`#EXTM3U`、`#PLAYLIST:名字`、`#EXTINF:秒数,艺术家 - 标题`、CRLF、`.m3u8`、UTF-8。
- 导出文件名：`sanitizeDownloadFileName(playlist.name, 'playlist')`。

### 2.3 已知的导出问题（M3-09 修）

1. **盘符被剥掉**：`normalizeM3uPath` 会去掉 `E:/`；当歌单里的歌不属于同一个根目录时，导出的是没有盘符的绝对路径，Windows 播放器解不开。
2. **相对路径的基准错了**：同根时导出的是“相对曲库根”的路径（`Artist/Album/1.flac`），但 M3U 的相对路径是**相对 .m3u8 文件所在目录**解析。用户把文件下载到“下载”文件夹再拖进 VLC，会去 `下载/Artist/...` 找，失败。只有把 .m3u8 放进曲库根目录才碰巧能用，界面没有提示。
3. `#PLAYLIST:` 是常见扩展，不是 M3U 规范的一部分；VLC / foobar 一般容忍，不算标准保证。
4. 导入完全忽略 `#EXTINF` 的标题 / 艺术家 / 时长，跨 App 导入时路径对不上就丢歌。

### 2.4 格式选择

- **M3U / M3U8**：事实标准，VLC、foobar2000、MusicBee、AIMP、Poweramp、Windows Media Player 都认；M3U8 是 UTF-8 版。**继续做唯一默认交换格式。**
- **XSPF**：Xiph 的开放 XML 标准，能带 title / creator / album / duration；VLC、foobar、Clementine 支持。它是「跨应用重建」最合适的书写格式，**排到 M3-11 做**（读 + 写），不并进 M3-09。
- **PLS**：老、能力弱，不做。
- **iTunes XML**：Apple 生态，不适合作通用交换。
- **JSON / CSV**：私有，不给别人。

### 2.5 修复原则（M3-09，2026-11-16 定稿）

**总原则：不跟路径写法较劲，把力气花在「认歌」上。** 对方的 `file:///D:/…`、`D:\…`、`../Music/x.mp3`、带引号、带 BOM 这些写法，现有 `normalizeM3uPath` 能认多少算多少，**不再扩展解析规则**；认不出来的直接进「未解析条目」，交给灰行人工处理。产品上不承诺「路径一定能解」。

- 内部不改成 M3U8；只修导出/导入边界。
- 导出默认写**本机绝对路径**（保留盘符，如 `E:\Music\A\1.flac`），同机换应用最可靠；不再提供「相对曲库根」这种半错的相对路径，相对路径只作为「全部条目在同一个目录树下才可用」的选项。
- 保留 `#EXTINF:秒数,艺术家 - 标题`（这是 M3U 里唯一的元数据位），导出时写**真实时长**，供找回时做裁决。
- 导入读 `#EXTINF`：只按**第一个逗号**切（标题里常带逗号），时长可能是 `-1`；读不出就当作无元数据。
- 路径匹配保持现状（绝对 → 去根 → 文件名），作为「同机同库」的顺手命中，**不投入更多规则**。
- 认歌主力是元数据 + 指纹：精确 artist+title → 叠时长/文件大小 → 单边模糊 → 双边模糊（只当候选），详见 §八。
- 单测只覆盖「正常写法 + 一个乱码样本」，不做路径写法的穷举；手工用 VLC + foobar2000 各导入一次即可。

## 三、固化（M2-10）

**唯一真源**：Dexie `local_playlists` 表。

```ts
interface LocalPlaylistRecord {
  id: string;
  name: string;
  kind: 'manual' | 'favorite' | 'smart';
  songIds?: string[];        // manual / favorite；smart 不存
  builtin?: 'recent' | 'top' | 'never' | 'forgotten';
  createdAt: number;
  updatedAt: number;
}
```

- **写穿**：所有增删改直接写表；写失败要冒泡到 UI，不再静默。
- **迁移**：旧缓存 JSON → 表；去重、修复失效 ID、保留 favorite；迁移失败可回滚，旧键先留着，验证后再删。
- **favorite**：`kind:'favorite'`，固定 id，禁止删除；允许集合页移除单曲。
- **manual**：`songIds` 就是顺序。
- **smart**：只存 `builtin` 与设置阈值，不存 `songIds`；打开时求值。
- **封面**：继续走 `local_collection_covers` 的 `playlist:<id>`，不迁进歌单表；删除歌单时连带删封面。
- **备份**：M3-03 的备份 zip 要包含这张表；智能歌单的规则包含，求值结果不包含。

## 四、智能歌单（M3-08）

### 4.1 五个内置

| 内置 | 规则 | 排序 / 上限 | 现在 |
|---|---|---|---|
| 我喜欢的 | favorite | 加入顺序 / 无上限 | 已有 |
| 最近添加 | `addedAt` 在最近 N 天内 | 新到旧 / 100 | 可做（不需要历史） |
| 最常听 | `playCount` 取 Top X | 播放次数降序 / X | 需要历史；先 mock |
| 从未播放 | `playCount === 0` | 入库时间降序 / 100 | 需要历史；先 mock |
| 很久没听 | `lastPlayedAt` 早于 D 天且 `playCount > 0` | 最久未听优先 / 100 | 需要历史；先 mock |

设置（设置 → 曲库 → 智能歌单）：

- 最近添加：7 / 14 / 30 / 60 / 90 天，默认 14；
- 最常听：25 / 50 / 100，默认 50；
- 很久没听：60 / 90 / 180 / 365 天，默认 90；
- 示例数据开关（开发/验收用），默认关；打开时卡片带「示例数据」徽标。

### 4.2 不做

- 不做规则编辑器；
- 不加「新建智能歌单」入口；
- 不做年份 / 码率 / 时长；
- 不把智能歌单存成静态 `songIds`（避免“快照”与“动态”两套语义）。

### 4.3 Mock 历史

```ts
interface PlaylistHistorySource {
  isMock: boolean;
  stats(songIds: string[]): Map<string, { playCount: number; lastPlayedAt: number; completed: boolean }>;
}
```

- mock 用 `hash(song.id)` 生成稳定的 `playCount / lastPlayedAt`，同一曲库每次结果一致，便于验收与截图。
- UI 必须标「示例数据」；默认不在正式版开启。
- M3-02 落地后换成 `play_daily` + `local_music` 的真实读取，接口不变。

### 4.4 求值

- 纯函数 `evaluateSmartPlaylist(builtin, songs, stats, thresholds)`；10k 首 O(n) 过滤约 5–20ms。
- 打开时求值；不做每帧 / 每次 render 重算；计数按 `libraryRevision + historyRevision` 缓存。
- 播放语义与搜索一致：播放全部 = 替换队列；单曲 = 插队首。

## ~~五、死链复活（M2-09，已完成 2026-11-18）~~

### ~~5.0 前置：删掉 Navidrome 那组空实现（已完成 2026-11-16，`50e948ec4`）~~

~~根因与刀 1 的全部改动已落地（`ports.contract.ts`、`createLibraryMutationPort.ts`、`mutations.contract.ts`、`collectionMutationCapabilities.ts`、`collectionMutations.service.ts` 及能力层测试）：`LibraryNavidromeMutationPort` 整组删除，本地端口补 `availablePlaylists` / `addToPlaylist` / `createPlaylist`，能力改判本地。逐文件的改动清单见 git `50e948ec4`。~~

**刀 2（不在本次，单独立项，约 1–1.5 天）**：`source: 'navidrome'` 这条**来源线**还有 192 处引用，牵着 hifi 的 `NavidromeSong` 与信号路径文案，不能顺手删：`collection.contract.ts:9,63`（`GridViewCollectionSource`）、`GridViewOverlayHost.tsx:251,392,461`、`gridViewCollectionAdapters.ts:59`、`createPlayerPanelCollectionEntries.ts:96,112`、`artist.contract.ts:96`、`directory.contract.ts:152,173`、`directorySession.ts:12`、`homeSpecialCards.ts:23,43`、`resource.contract.ts:10`、`HifiSignalPathPanel.tsx:74`、`hifiSignalText.ts:306,311`、`useHifiPlaybackBridge.ts:267`、`hifiPlayback.ts:155`、`hifiTrackLoad.ts:20,68,95`、`hifiTrackStore.ts:17`、`signalPath.ts:225`，以及 `src/types/navidrome.ts`（330 行 Subsonic 响应类型，M1-08 已列出其中 23 个死类型）。建议并进 M1-08 的第三刀或单独开「在线来源残留清扫」。

### ~~5.1 加到已有歌单~~

~~已由 5.3 的刀 A 落地（`f77e10995`）：`PlaylistPickerDialog` + `AddToPlaylistHost` 常驻 App 根部，四条入口全部接上，宿主按值比较发布 `availability`。~~

### ~~5.2 歌单内排序~~

~~已由 5.3 的刀 B 落地（`b4231f6c5`）：上移 / 下移（hover 两颗按钮 + `Alt+↑/↓`）、乐观重排、失败回滚并 toast；favorite 与过滤态按设计禁用。拖拽仍未做。~~

### ~~5.3 明天的三刀（2026-11-17 晚定，2026-11-18 已完成）~~

~~三刀全部落地并验收：刀 A `f77e10995`（选择器 + 宿主 + 四入口 + 11 例模型单测 + 10 例组件测）、刀 B `b4231f6c5`（列表上移 / 下移 + 乐观重排 + 顺序单测）、刀 C `6dca4ea1a`（favorite 视图可移除单曲，改名放开、删除仍禁止）。验收读数：tsc 0、相关单测 170、组件 10、dedicatus 新 0 / 基线 42。留三处尾巴（`reorderFailed` 四语缺 key、`dedicatus --lint --base` 10 条新问题、store 注释仍提 Navidrome），与真机待验项见 ROADMAP M2-09。原计划里的「补回全应用 e2e 一例」改由组件测覆盖，整窗流程仍未覆盖。~~

## 六、任务与验收

| 编号 | 内容 | 估时 | 验收 |
|---|---|---|---|
| ~~M2-09~~ | ~~死链复活：picker + 本地 addToPlaylist + 歌单排序~~ | ~~2–3 天~~ | ~~从播放器星标能把歌加进已有歌单；能新建；排序重启后还在；Lattice 不再“点了没反应”~~ |
| M2-10 | 固化：迁 Dexie、写穿、迁移、favorite 可移除、备份 | 1.5–2 天 | 旧缓存迁移不丢；重启后歌单在；写失败有提示；favorite 能移除单曲；备份包含表 |
| M3-08 | 五个内置智能歌单 + 阈值设置 + mock 历史 | 2–3 天 | 五个卡片直接出现；没有「新建智能歌单」入口；阈值生效；mock 有「示例数据」标记；不重复、不空 |
| M3-09 | **歌单备份与跨应用重建**：读 EXTINF、导出绝对路径、元数据+指纹三层找回、未解析条目（灰行）+ 手动选文件 | 4–5 天 | 从 foobar / MusicBee 导出的 M3U8 能导进来：同机且已导入曲库的条目自动命中，认不出的进灰行并可逐个指定文件或删除；不带盘符的半截路径不再出现；VLC / foobar 能读我们导出的文件 |
| M3-11 | XSPF 读写 | 1.5–2 天 | 能导出 `.xspf`（含 title/creator/album/duration）给支持 XSPF 的播放器；能导入 `.xspf` 并走 M3-09 同一套找回逻辑 |

顺序固定：M2-09 → M2-10 → M3-08 → M3-09 → M3-11。M3-09 是「跨应用重建」的主体，M3-11 补上标准格式；备份打包（zip 里带 `playlists/*.m3u8` 与扫描根）归 M3-03，共用 M3-09 的匹配引擎。

## 八、歌单备份与跨应用重建（M3-09 扩 + M3-11）

### 8.1 定位

一句话：**把歌单带得走、带得回**。三个场景按优先级：

1. **同机换应用**（主场景）：用户从 foobar2000 / MusicBee / AIMP 迁到 Folia，或反向迁走。两边读同一块硬盘，路径往往直接命中，元数据找回是二次保险。
2. **同机重装 / 换机（备份恢复）**：打包带走歌单 + 曲库扫描根，恢复时同一套引擎重新认歌。这半并入 M3-03 备份 zip，不重复实现。
3. **跨用户交换**（尽力而为）：对方库里没有、版本不同、同名多份，自动匹配只能给候选，最终靠灰行人工。

**不承诺**：不读任何播放器的私有库格式（foobar `.fpl`、MusicBee `.mbp`、Traktor `.nml`、Rekordbox `.xml`、Serato crate、iTunes `.xml`）。用户要从对方软件**导出 M3U / XSPF** 再导进来。这样承诺面小、维护成本低。

### 8.2 找回分层（认歌的主力，按顺序）

| 层 | 判据 | 精度 | 说明 |
|---|---|---|---|
| 0 路径 | 绝对 → 去曲库根 → 文件名 | 同机同库几乎 100% | 保持现状，不扩展规则 |
| 1 元数据精确 | artist + title（NFKC + 小写 + 空白折叠） | 高 | 需拆多艺人（`/`、`&`、`feat.`、`、`） |
| 2 强指纹 | `fileSize` 完全一致，或时长 ±2 秒 | 很高，能分同名版本 | 不依赖标签，换机场景最可靠 |
| 3 单边模糊 | artist 精确 + title 相似 ≥0.85 | 中 | 只作「候选」，默认不写进歌单 |
| 4 双边模糊 | artist ≤0.85 + title ≤0.85 | 低 | 只列候选，必须人工点确认 |

实现要点：预建索引（归一化 artist → songs、title → songs、size → songs），**不要**照现有兜底分支那样对每条未命中路径做全库 filter；歧义要显式返回候选（top 3），不再把它混进「跳过 N 首」。

### 8.3 未解析条目（灰行）

`LocalPlaylist` 现在只有 `songIds: string[]`（`src/types.ts:1482-1489`），装不下「缺失的条目」。需要加 `unresolved: { rawPath, durationSec?, artist?, title?, reason, candidates? }[]`（或把 `songIds` 升级为 `entries`），并处理缓存里旧数据的规范化。灰行要求：

- 显示 EXTINF 里的 `艺术家 - 标题` 与原因（未找到 / 有多个候选 / 路径无法解析）；
- 每行「选择文件」（用已有目录/文件选择能力）与「删除」；选中后写回歌单、去重；
- 「按最佳候选全部接受」（只接受第 1–2 层，模糊层不自动接受）；
- 导入报告四组：命中 / 近似 / 未命中 / 歧义；重复曲目要明说「N 条重复已合并」（现在 `dedupeSongIds` 是静默合并）。

**权限约束**：Folia 只能匹配已导入曲库里的文件（FSA 句柄模型，不能任意扫盘），所以「文件在硬盘上但这个目录没导入曲库」一定会落到灰行——这不是 bug，是模型边界；灰行里要能引导用户把所在文件夹加入曲库。

### 8.4 四刀

| 刀 | 内容 | 估时 |
|---|---|---|
| 1 | 读 `#EXTINF`（首个逗号切、`-1` 时长）、导出保留盘符的绝对路径、单测（正常 + 一个乱码样本） | 0.5 天 |
| 2 | 纯函数 `matchPlaylistEntries`：分层 0→4 + 预建索引 + 候选 top 3，单测覆盖同名多版本、无标签文件、时长吻合 | 1 天 |
| 3 | 数据模型加 `unresolved` + 缓存规范化兼容 + 集合页/列表渲染灰行（不可播放） | 1–1.5 天 |
| 4 | 导入结果面板（四组可展开）+ 每行选文件/删除 + 批量接受 + 去重报告 | 1–1.5 天 |

合计 **3.5–4.5 天**；加上 M3-11 的 XSPF 读写 1.5–2 天。M3-09 报 4–5 天（含缓冲）。

### 8.5 明确不做

- 不扩展路径写法的解析（`file:///`、引号、BOM、混合斜杠只做现状能力，认不出算未解析）；
- 不做 GBK 自动识别（顶多在解码失败时试一次 `TextDecoder('gbk')`，**若嫌麻烦可省**，乱码就进灰行）；
- 不读私有库格式、不做声学指纹（Chromaprint）、不做云端歌单链接；
- 不把 M3U8 当数据库（内部仍是私有 JSON + ID）。

## 九、风险与未决

- **mock 信任风险**：必须标「示例数据」；正式版默认关。否则用户看到假 top 50 会不再相信统计。
- **favorite 语义**：`isVirtual` 同时承担“喜欢”和“虚拟集合”，能力层两套判断；固化时改 `kind:'favorite'`，不要再靠 `isVirtual` 猜。
- **缓存表丢歌单**：迁表是根治；迁移完成前不要清缓存。
- **Dexie 版本协调**：M2-10 与 M3-02a 都会升 `appDatabase` 版本。谁先落地谁占 1.1，后一个顺延；最好并到同一个 migration 窗口，避免两套 `upgrade` 互相覆盖。
- **`releaseYear` / `bitrate` 覆盖率**：本轮不做这两类智能歌单，避免“歌掉出去”。
- **未解析条目是持久化数据**：一旦写进缓存/Dexie，就要考虑回滚与旧版本兼容；宁可丢「灰行」也不能把歌单本身写坏。
- **匹配率取决于标签质量**：Folia 里 `titleOrigin` 可能来自文件名，这类歌导出的 EXTINF 会写文件名派生标题；所以第 2 层（大小 / 时长）必须保留，它是唯一不依赖标签的兜底。
- **在 M3-09 之前**，导出的文件只适合「放进曲库根目录 + 同机」这一种用法；文档与 UI 不要暗示它已经可移植。

## 十、落地记录（2026-11-26，M3-09 四刀）

- 提交：`b1a9c7458`（读 `#EXTINF` + 导出保留盘符绝对路径 + GBK 一次性回退）、`15cb0fd72`（五层找回纯函数 + `playlistPath.ts`）、`18b2a4a86`（未解析条目持久化 + 灰行）、`b89babf30`（四组导入报告 + 报告面板）；合并为 `2565eb9f6`。
- 四组计数：`matched` / `candidates` / `unmatched` / `duplicates`；不变量 `unresolved.length === unmatched + candidates.length` 在服务层与面板层各有断言。真实 M3U 端到端：`entries=34 matched=30 duplicates=1 candidates=1 unmatched=2 unresolved=3 elapsed=1ms`。
- 层序（同层 2+ 候选一律 ambiguous，不自动挑）：路径 → artist+title 精确 → `fileSize` + 时长 ±200 ms 强指纹 → 单边模糊（≥0.85，只给候选）→ 双边模糊（只给候选）。「全部接受」只覆盖第 1–2 层，模糊层必须逐条点。
- 未解析条目：`LocalPlaylist.unresolved` 可选字段，持久化沿用 `local_playlists` 缓存（不做 Dexie 升版）；灰行只在 Bravais 列表面板展示（不进墙，避免污染卡片流），带 `data-playlist-unresolved` 便于测试；「选择文件」等系统文件选择器 IPC，当前禁用占位。
- 性能：10k 曲库 + 1k 条索引/匹配 105–132 ms（多次运行）。
- 与任务书的偏差：①新增 `src/services/playlists/playlistPath.ts` 拆路径归一化（避免 dedicatus D301 运行时环，`localPlaylistFileService` 仍 re-export `normalizeM3uPath`）；②`PlaylistMatchEntry` 增加可选 `fileSize`（EXTINF 只有秒，只有带 size 的来源才命中指纹层）；③空文件不建歌单、只有未解析条目也建歌单（否则灰行无处挂）；④旧 `matchM3uPathsToLocalSongs` 保留给既有测试，`importLocalPlaylistFile` 已切新 matcher；⑤报告面板只在宿主提供 `showPlaylistImportReport` 时替换旧状态条。
- 残余：①「选择文件」要等文件选择器 IPC，之后接 `acceptUnresolvedPlaylistEntry`；②报表 pending 以 path 为键，同一 M3U 内同路径出现两次会一起消掉；③取消导入若删歌单失败，会显示错误行且不自动回滚（歌单仍在）；④e2e / build / 真机目检未跑（按纪律只跑 tsc + 本任务单测 + dedicatus）。

## 十一、落地记录（2026-11-27，M3-11 XSPF 读写）

M3-11 按「读 + 写都做」收口，两条提交：`362eff251`（解析器 + 8 条用例）、`1f1d71fcb`（导入导出接线，16 文件）。

**读**：`src/services/playlists/xspf.ts` 不引 XML DOM。`@xmldom/xmldom` 只在 devDependencies，为一个「歌单标题 + 每轨几个叶子元素」的结构拉 DOM 不值；手写解析器只认 `location` / `title` / `creator` / `album` / `duration`，支持命名空间前缀、CDATA 与五个 XML 实体，不认识的行不丢、当作普通文本。

**单位**：`duration` 在 XSPF 是毫秒、在本仓是秒，换算只发生在这一处（`Math.round(ms / 1000)`，负数与不可解析当 null）。

**私有的那一格**：`fileSize` 没有标准元素，导出时写 `<meta rel="https://folia.local/ns/xspf/1#fileSize">`；别的播放器忽略它，而我们自己的文件再导入时仍带着 M3-09 要的强指纹（`fileSize` + 时长）。

**写**：`serializeLocalPlaylistToXspf(playlist, localSongs)` 输出 `title` / `location`（`file:///…`，盘符、空格、`#`、`?` 都编码）/ `title` / `creator`（多艺人逗号连接）/ `album` / `duration`(ms)；找不到的歌 id 直接跳过，不留空轨。

**导入**：`importLocalPlaylistFile` 先按扩展名与「文本以 `<playlist` 开头」双重判据分流，XSPF 解析后的条目与 M3U8 走同一个 `matchPlaylistEntries` —— 路径层、元数据层、强指纹层、模糊候选、灰行、四组报告全部共享，没有第二套找回逻辑。

**导出**：歌单「⋯」里多一条「导出 XSPF」，与「导出 M3U8」并列。它是一条独立能力 `exportPlaylistXspf`（`ports.contract` / `mutations.contract` / `collectionMutationCapabilities` / `collectionMutations.service` / `librarySuites` / `suite.contract` / `createLibraryMutationPort` / Bravais 缝菜单），这样只有一种格式的宿主不会看到点不动的项；M3U8 保留给车机与老播放器。

**验收**：`tsc` 0；全量 `test/unit` 853 文件通过 / 1 跳过、10,167 通过 / 1 expected fail / 22 跳过；`dedicatus` 新问题 0（基线 38）；`check-offline` 0 处。新增 8 条 XSPF 用例与 1 条 `.xspf` 端到端导入（`test/unit/services/localPlaylistFileService.test.ts`）。

**没做的**：私有库格式（`.fpl` / `.mbp` / `.nml` / `.xml` / Serato crate）照旧不读；XSPF 里的 `<extension>` 不解析、只原样忽略；不做「按 XSPF 里的 `image` / `annotation` 回填封面与备注」。
