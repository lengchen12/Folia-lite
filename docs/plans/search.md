# 搜索：真·全局搜索与结果上墙

> 2026-11-15 定稿。对应路线图 M2-08（搜索重构）与 M3-07（歌词搜索）。只描述目标与拆法，不改代码。

## 一、已定的事

| # | 决定 | 含义 |
|---|---|---|
| 1 | 结果墙用 **Bravais** | 搜索结果可以同时是单曲、专辑、艺术家；用 B 墙的混排卡与原生操作 |
| 2 | 搜索模式：**全部 / 歌曲 / 艺术家 / 专辑** | 不做显式 `AND` / `OR` / `artist:` 字段语法，不做搜索历史；空格分词在后台按 AND 组合，用户无感 |
| 3 | 搜五个字段 | 歌名、文件名、文件夹、艺术家、专辑；全部是子串命中，大小写不敏感 |
| 4 | 只在 **回车** 时搜 | 不做输入即搜，不做 debounce，不需要为“每键重排”做稳定 key |
| 5 | 结果上限 400 | 超过 400 条对用户没有意义；超出截断并在信息条说明 |
| 6 | 搜索入口与模式/排序都在 **缝里的搜索条** | 墙只负责按参数展示，不自己藏一套筛选 UI |
| 7 | **不新增试听队列** | 单曲点击 = 成为当前曲并插到队列第一首；**播放全部 = 替换当前队列**（与旧结果页的 `onPlayTrack` 一致）；机器队列 / 用户队列照旧 |
| 8 | 结果墙按“一级墙”处理 | 从结果打开的专辑/艺术家，ESC 回搜索结果；结果墙再 ESC 回主页（从播放器进入则回播放器）。**不承诺**回到“搜索前的专辑”，除非改成叠层模型（见第七节） |
| 9 | 结果始终填充墙，列表是缝里的侧栏 | 搜索条里有「墙 / 列表」切换：墙模式只填墙；列表模式填墙并自动展开列表；已出结果时切换也会展开/收起。墙不消失，列表不是整页 |

## 二、现状（实施完成后回看）

- 入口：`src/library/suites/bravais/BravaisSeamSearch.tsx` 的缝内搜索条；提交后
  `useBravaisHomeChrome.ts` 的 `submitSearch` 先把词与范围交给宿主（`onSearchCommitted`），
  宿主压进 history 再把路由回灌给 suite（`applyBravaisSearchRoute`）。
- 结果：`src/library/suites/bravais/BravaisSearch.tsx` 在首页的 B 墙上算并画结果；
  查询是 `src/library/search/searchLocalLibrary.ts`（五字段、四模式、五排序、400 上限）。
- 旧的全屏结果页（`src/components/app/search/**`、`src/stores/useSearchNavigationStore.ts`）已删除。
- 返回：地址栏是搜索态的唯一真相（`#search/<q>?mode=&sort=&view=`），刷新能恢复并重跑查询；
  ESC 阶梯是「列表 → 结果 → 主页」，退出搜索不再清集合栈。

## 三、搜索语义

### 3.1 字段与权重

全部字段先做 `NFKC` + `toLowerCase`，再子串匹配。CJK 直接可用；英文不额外做词边界（保持“简单搜索”）。`onlineMetadata` 是旧在线匹配的遗留字段，现在没有任何代码写入（`localMusicService.ts:903` 只做透传）；搜索只读本地字段，不再拼在线名。

| 字段 | 来源 | 相关度权重 |
|---|---|---|
| 歌名 | `LocalSong.title` | 100（精确）/ 70（前缀）/ 50（子串） |
| 文件名 | `LocalSong.fileName` | 20 |
| 文件夹 | `LocalSong.folderName` | 10 |
| 艺术家 | `importedMetadata.artistNames` | 40 |
| 专辑 | `importedMetadata.albumName` | 30 |

空格分词：查询串 `trim()` 后按连续空白切成 token；**每个 token 都必须命中至少一个字段**（可各自命中不同字段），即后台是 AND；不提供 OR、引号、字段前缀。单 token 退化为子串。分数 = 每个 token 的最高字段分求和；所有 token 都命中歌名再加 20。同分按 `addedAt` 降序。没有拼音、变音折叠、模糊匹配。

### 3.2 模式

- **全部**：同时返回单曲、专辑、艺术家；分区展示。
- **歌曲**：只返回单曲；五个字段都可以把一首歌带出来。
- **艺术家**：只返回艺术家实体（按名字匹配）；点击进艺术家页。
- **专辑**：只返回专辑实体（按名字匹配）；点击进专辑页。

艺术家/专辑实体来自 `src/types/localLibrary.ts` 的 `LocalLibraryEntity` / `LocalLibraryAssignment`，不要从歌名里猜。

### 3.3 排序

缝里的排序菜单（以 UI 壳子为准）：相关度（默认）、名称、艺术家、专辑、添加时间。`播放次数` 等 M3-02 有数据后再接；`时长` 暂不做（壳子没有这一项）。排序只影响当前模式内的结果，不影响另一类。

### 3.4 上限

单曲 200、专辑 100、艺术家 100，合计不超过 400；超出时信息条显示“已显示前 400 条”。

## 四、结果模型

纯数据层在 `src/library/search/`，搜索态不塞进任何导航 store 的旧 state；词汇
（`SearchMode` / `SearchSort` / `SearchView` / `SearchRoute`）在
`src/library/core/search/search.contract.ts`，因为 `*.contract.ts` 只能引用别的契约：

```ts
type SearchMode = 'all' | 'track' | 'album' | 'artist';
type SearchSort = 'default' | 'title' | 'artist' | 'album' | 'addedAt';
type SearchView = 'wall' | 'list';
type SearchRoute = { query: string; mode: SearchMode; sort: SearchSort; view: SearchView };

type SearchResults = {
  query: string;
  mode: SearchMode;
  sort: SearchSort;
  tracks: SearchTrackResult[];   // { key, song, addedAt, score }
  albums: SearchAlbumResult[];   // { key, entityId, name, artistNames, songIds, coverSongId, addedAt, score }
  artists: SearchArtistResult[]; // { key, entityId, name, aliases, songIds, coverSongId, addedAt, score }
  matchedTotal: number;          // 截断前
  truncated: boolean;
};
```

查询函数 `searchLocalLibrary({ songs, catalog, query, mode, sort })` 保持纯函数，便于单测；UI 只读结果。

## 五、B 墙怎么接

- `BravaisLayerSurface` 增加 `'search'`；`resolveSeamVariant` / `resolveSeamOpenWidth` 加搜索面分支（搜索面默认 `full`，窄屏 `spine`）。
- 用 `mode: 'finite'`、`shape: 'blocks'` + sections：**最佳匹配**（1 张大卡）/ **单曲** / **专辑** / **艺术家**。结果少时按“少结果排法”铺，不留整块空槽。
- 卡片：单曲卡 `kind: 'track'`，专辑卡 `kind: 'album'`，艺术家卡 `kind: 'artist'`；复用 B 墙原生操作（打开专辑/歌手、播放、入队、展开卡）。搜索页不另造一套右键菜单。
- 单击 = 展开/打开；双击或 Enter = 播放；Esc = 先收起展开卡 / 清焦点，再退出搜索（B 墙既有阶梯，见第七节）。
- 空结果不是空白墙：一张“没有找到”的卡 + 建议（检查拼写 / 切模式 / 清空筛选）。

### 5.1 列表（缝里的侧栏，与墙同时存在）

搜索条右侧有「墙 / 列表」切换。两种模式都先把结果填进 B 墙；区别只在列表是否展开：

- **墙**：只填墙，缝保持搜索条原样。
- **列表**：填墙后，缝自动展开为列表（`BravaisListPanel` 的搜索变体）；墙仍在旁边可见。
- 已出结果时从墙切到列表：直接展开列表，不重查；切回墙：收起列表，墙与相机不动。
- 列表复用 `BravaisListPanel`，行还是 `badge + title + subtitle + duration`；在面板顶部加一个紧凑搜索框（同一个查询，Enter 重查），不另造行组件。
- 列表是缝的导航状态（`panelFor`），ESC / 返回先收列表，再退搜索；从列表打开专辑，ESC 回列表。
- 选中列表行时墙联动高亮/定位；墙上的磁贴悬停时列表滚到对应行——这套联动已经存在。
- 默认墙；列表模式是否记住由用户设置决定（v1 记住本次会话最后一次选择）。

## 六、缝里的搜索条

- 左：搜索框（保持不关闭）；中：模式 chips（全部 / 歌曲 / 艺术家 / 专辑）；右：排序菜单 + 结果计数。
- 提交后缝**不关**，墙原地换成结果层；输入框保留上一次查询，方便改词。
- 清空输入并回车 = 回到进入搜索前的墙与相机。
- 搜索条不承载“播放全部”；播放全部放在墙下信息条。

## 七、导航与返回

搜索不是新的 view，也不是盖在墙上的 overlay：它是 **home 层的一个搜索态**（B 墙上加 `shape: 'search'` 与 `BravaisLayerSurface: 'search'`），集合栈仍然压在它上面。

- 路由：`#search/<query>?mode=<mode>&sort=<sort>&view=<view>`；刷新可恢复查询与结果（不恢复“搜索前的视图”）。
  地址栏是搜索态的唯一真相：历史记录里不再存一份 `search` 快照，`popstate` 就是解析当前 hash。
  首次提交 push 一条，同一查询重复提交 replace，所以后退能回到提交前那一页。
- 进入搜索：从 home / 播放器 / 命令面板进入时把 home 切到搜索态；**不清集合栈**（D 刀改了最初的设计：
  打开搜索不该顺手丢掉来源集合，退出搜索时集合还在）。
- 结果墙是一级墙：从结果打开专辑/艺术家 = 集合栈 +1；ESC 弹栈回搜索态，结果与相机保持。
- 在结果墙再按 ESC：退出搜索态，回 home（或 `returnView`）。这是 `resolveEscapeStep` 新增的一级 `search`，放在 `back` 之前、`query` 之后——避免把搜索词当成过滤词先清掉。
- 浏览器后退 / 应用内返回走同一套 `popstate`，不新增第二套历史。
- **已定（2026-11-15）：根模式**。搜索是 home 的一个状态，不是叠在来源上的层；因此**不做**“从专辑里发起搜索并回专辑”的入口。
  最初的设计写的是“进入搜索即离开原集合”，D 刀改为保留来源（不清栈）：退出搜索后原集合还在，
  但面包屑不回填“搜索前的专辑”——那是叠层模型的活。

## 八、工作拆分

| 步 | 内容 | 估时 |
|---|---|---|
| S1 | 查询层：五字段、模式、排序、上限、纯函数 + 单测 | 1.5–2 天（已完成 `e10dae84`） |
| S2 | B 墙 search surface：surface 分支、结果分区、少结果/空结果排法、卡片映射 | 2–3 天 |
| S2b | 列表侧栏：面板搜索头、墙/列表切换、自动展开、联动 | 1.5–2 天 |
| S3 | 缝 UI：模式 chips、排序、计数、保持打开、清空回原墙 | 1–1.5 天 |
| S4 | 导航：`#search` 参数、来源快照、ESC/返回语义 | 1 天 |
| S5 | 旧结果页下线、i18n、组件测试与手工验收 | 1–1.5 天 |

合计 8–11 天（含列表侧栏）。按“一个代码会话连续投入”估；S1 与 S2 可并行。

**进度（2026-11-15 17:05，M2-08 收口）**：S1 查询层 `e10dae84`（28 条单测）；S2/S2b/S3 结果墙、列表侧栏、
缝里的模式/排序/视图切换分别落在 `85dc8706` 及其后的刀次；S4 导航（本文件 §七）与 S5 旧页下线由 D 刀完成：

- `feat(search): the search state has an address of its own` — `SearchRoute` 与 `#search/...` 编解码
- `feat(search): the search lives at a home state, not behind a page` — 历史、ESC 阶梯、宿主与 suite 的回灌
- `refactor(search): the palette only asks for a search` — 命令面板只发意图；首页页签搬进 `useHomeViewTabStore`
- 旧 `SearchWorkspace` 与 `useSearchNavigationStore` 已删除；`navigateToSearch` 不再清集合栈

## 九、风险与未知

- 搜索态优先做成 home 的 `shape: 'search'` + `BravaisLayerSurface: 'search'`（只影响缝的变体），不新增第 4 个视图；开工前确认 `BravaisStage` 的 surface 分支。
- 结果每回车变一次，`blockKey` 会整块重挂载：可接受（不是每键），但要保留“同一查询内展开态”。
- 专辑/艺术家实体在曲库里可能没有稳定 id（老数据未回填）：需要先确认 `LocalLibraryEntity` 的覆盖率，否则“专辑结果”会漏。
- 400 张卡片同时挂载的封面解码：沿用 B 墙的可见区裁剪与 256 缩略图，不新造图片管线。
- 歌词文本已随整表进内存；若实测 >100 MB，先做 `local_lyrics` 分表（M3-07 前置），否则搜索和启动都会变重。
- 5 字段子串在 1–2 万首时仍是全表扫：先做一次性小写 haystack 缓存（按 `song.id`），曲库变更时失效；不够再谈索引。
- 列表是 420px 侧栏，“全部”模式下列很窄；行只放 badge / title / subtitle / duration，专辑与艺术家用 badge 区分，不塞更多列。
- 展开列表时隐藏缝里的原搜索条，只留面板顶部的紧凑搜索框，避免两个输入框同时吃键盘。
- 面板会挤窄墙的可见宽度，相机与裁剪要按 `panelFor` 的宽度重算；集合墙已有这套处理，直接复用。
- 列表模式自动展开可能挡住墙；用户可一键收起，并记住本次会话的选择。
- 焦点：面板打开时键盘给列表，关闭后还给墙；不要让 ↑/↓ 同时驱动两边。

## 十、验收

1. 搜歌名、文件名、文件夹、艺术家、专辑各一组，命中正确。
2. 四种模式切换，结果类型正确；排序切换顺序正确。
3. 结果超过 400 时截断提示出现。
4. 从搜索结果打开专辑，ESC 回搜索结果，相机位置不变；结果墙再 ESC 回主页。
5. 搜到专辑/艺术家，点进去再返回，回到搜索结果。
6. 空结果、1 条结果、7 条结果三种墙形态都不空、不重复。
7. 点击播放：选中曲目成为当前曲并插到队列第一首；不新增试听队列。
8. 单测：查询层纯函数覆盖五字段、四模式、排序、上限；组件测试覆盖搜索条提交与返回。
9. 墙模式：结果只填墙；列表模式：填墙且列表自动展开；已有结果时切换也会展开/收起。
10. 列表里搜索框仍可改词重查；ESC 先收列表再退搜索；从列表打开专辑，ESC 回列表；墙与相机不动。

## 十一、歌词搜索（M3-07）

### 数据

- 文本确实已经在内存里：`readLocalSongs()` 用 `appDatabase.local_music.toArray()` 整表读（`localSongRepository.ts:54-56`），`useLocalLibrary.ts:45` 再把整组 `LocalSong` 放进 React state；`localLyricsContent` / `embeddedLyricsContent` 就存在同一行（`localMusicService.ts:912,919`），`sanitizeLocalSongForStorage` 只剥 `fileHandle` / `embeddedCover`。不是按需加载。
- 只覆盖本地/内嵌歌词；在线歌词已删；`localLyricsAssetId` 的生成时间轴一期不搜；`matchedLyrics` 可能已转 artifact，一期不扫。
- 匹配前剥 `[..]`、`<..>`、TTML 标签，再做 NFKC + 小写；≥2 字才触发。

### 成本

- 每首 LRC 约 2–6 KB；TTML/YRC 逐字歌词约 10–30 KB。3,000 首、六成有词 ≈ 10–50 MB；10,000 首 ≈ 40–180 MB。这是**已经在付**的内存，不是搜索新增。
- 全扫 3,000 首约 10–40 ms；10,000 首约 40–150 ms（取决于格式与是否现剥标签）。
- v1 不建常驻归一化索引：worker 内按需小写扫描，扫完释放；主线程只收聚合后的 ≤50 首。若实测超过 150 ms，再考虑行级索引。
- 只在“模式=全部/歌曲”且用户勾选“歌词”时扫；默认关。

### 体验

- 结果按歌聚合，显示命中的 1–2 行 + 命中数；点播放并 seek 到该行（LRC 行时间按需解析）。
- 结果卡加一个“歌词命中”徽标；没有歌词的歌不出现，信息条说明“仅搜索有歌词的歌曲”。

### 拆分

| 步 | 内容 | 估时 |
|---|---|---|
| L1 | 歌词清洗 + 扫描 + 按歌聚合 + 上限（worker） | 1 天 |
| L2 | 缝里的“歌词”筛选 + 结果徽标 + 命中行展示 | 0.5–1 天 |
| L3 | 点击 seek + 高亮 + 空/无歌词提示 | 0.5–1 天 |

合计 2–3 天，依赖 M2-08 的 S1（结果模型）。

## 十二、不做

- 不做显式 AND/OR、字段前缀、引号短语、正则；空格分词是唯一的组合方式（后台 AND）。
- 不做搜索历史、热门搜索、联想补全。
- 不做拼音/首字母/模糊/变音折叠。
- 不做年份/流派/BPM 筛选（数据没采；要做得先改导入与库结构）。
- 不做独立试听队列；播放走现有队列语义。
- 不做整页列表；列表只做缝里的侧栏，和集合墙共用 `BravaisListPanel`。
