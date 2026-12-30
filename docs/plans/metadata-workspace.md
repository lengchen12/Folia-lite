# 元数据工作台（第一版）

> 2026-12-03。与歌词工作台并列的第二块「工作台」，入口在墙的「⋯」菜单与命令面板。
> 目的：让用户一眼看出**库里的标签到底缺什么**，并把「值得听一遍 / 值得改一改」的歌挑出来。

## 一、形态

- 两块 tab：**总览**（全部歌曲的可读表格）与**元数据缺失筛查**（按问题种类过滤）。
- 壳沿用歌词工作台那一套：`FloatingPanelFrame`（幕布、Esc、点幕布关闭）+ `SettingsKitThemeContext`
  提供的 `--st-*` 变量。尺寸 `1120 × 820`，两个 tab 都是纵向列表，列表区自己滚。
- 入口两处：墙的「⋯」菜单 `home-metadata-workspace`、命令面板 `metadata-open` /
  `metadata-open-overview` / `metadata-open-issues`（深链直接落到对应 tab）。
- 面板打开时才读库（`getLocalSongs()` + `getLocalPlaylists()`），右上角「刷新」重读；不订阅曲库事件，
  因为这不是常驻页面。

## 二、数据与三态歌词

一行 = 一首歌，字段全部来自 `local_music` 与 `importedMetadata`：

| 用途 | 字段 |
| --- | --- |
| 标题 | `importedMetadata.title`，回退 `title` |
| 歌手 | `importedMetadata.artistNames[]`（本项目没有单独的 artists 字段） |
| 专辑 | `importedMetadata.albumName` |
| 年份 | `releaseYear` |
| 备注 | `importedMetadata.comment` |
| 封面 | `localCoverAssetId` → `getLocalCoverAssetUrl` |
| 音质 | `audioQualityInfoOf(song)`（`src/utils/audioQuality.ts`）：`qualityTier`（CD++/CD+/CD/有损+/有损/有损-/未知）与 `qualitySpec` 规格串；总览表在标题列后显示徽标 |

歌词有三种「有」，它们是彼此独立的事实，同一首歌可能同时有两三种：

| 状态 | 判据 | 图标 |
| --- | --- | --- |
| 应用数据库 | `localLyricsOrigin === 'upload'`（我们写回的；没有 origin 但正文以稿形式存在也算） | `BookOpen` |
| 文件内嵌 | `hasEmbeddedLyrics` 或 `embeddedLyricsContent` 非空 | `FileAudio` |
| 外挂侧车 | `localLyricsOrigin === 'sidecar'` | `FileText` |

**为什么不合并成一个「有歌词」**：这三种来源的可靠性、可编辑性与同步行为完全不同——库内那份会被
工作台重写，内嵌那份要改标签文件，侧车那份跟着文件走。合并会把「要不要动用户文件」这个问题藏起来。

固化产物同理只列三个确定项：封面（`localCoverAssetId`）、歌词（`localLyricsAssetId`）、
分轨（`localStemsAssetId`）。节拍网格的缓存键由调用方传、格式未固化，第一版不列。

## 三、问题判定

| 种类 | 判据 |
| --- | --- |
| `no-cover` | 没有 `localCoverAssetId` |
| `cover-small` | 量到封面短边 < 512 px（**只在量过之后才判**） |
| `artist-unsplit` | 任一 artistName 里还带 `, ， 、 ; ； / & ＋ +` 或 `feat.` / `ft.`，说明标签没拆成多名艺术家 |
| `no-lyrics` | 三种来源一个都没有 |
| `lyrics-untimed` | 有文本但整份没有 `[mm:ss(.xx)]` 形式的行首时间戳 |
| `system-outdated` | 写库之后内嵌/外挂歌词又变过，逐字稿可能已对不上（判据见第十节） |
| `no-title` | 标题为空，或 `titleSource === 'filename'`（标题来自文件名，基本等于没标） |
| `no-artist` / `no-album` / `no-year` | 对应字段为空 |

`key-missing` 是**分组筛选**，等于「上面四个关键字段缺任意一个」，不是一种独立问题。

`high-rated-low-quality` 也是组合筛选：评级 4 星及以上（评级来自内置评级歌单，重复导入的副本 id 按 canonical 对齐），且音质档位低于最高档 `cd-plus-plus`（`cd-plus` / `cd` / `lossy-plus` / `lossy` / `lossy-minus`）。未评级和 `unknown` 不算「低音质」。行上的 `rating` 在 `loadMetadataWorkspace` 时补齐，面板开着收到评级变更事件会重读。

`artist-unsplit` 的正则刻意不把 `.` 当分隔符：`Mr. Children` 是名字不是两个人。

## 四、筛选与排序

- 三个筛选条件（歌单 / 歌手 / 年份）是 **AND**，每个都可以留空；年份下拉额外有「没有年份」（值 `0`）。
- 歌单只列有歌的（内置歌单与用户自建歌单都是 `LocalPlaylist`；智能歌单在库里没有实体，所以不会出现）。
- 排序五种：**问题多优先**（默认）、最近入库或修改（`max(addedAt, fileLastModified)`）、歌手、标题、年份（同年按歌手名升序，保证稳定）。
  默认「问题多优先」是因为这块工作台的存在理由就是清理问题。

## 五、封面尺寸为什么要「量」

`local_artifacts` 没有宽高字段，`localCoverAssetId` 只是个引用，所以「512 以下」在数据库里查不到。
第一版的做法是：**用户点「量封面尺寸」才解码**（`new Image()` 读 `naturalWidth/Height`，并发 6、
8 s 超时），结果按 assetId 缓存在 `localStorage['metadata_cover_sizes_v1']`，下次打开直接用。

不默认全量量的原因是 1500+ 首歌全部解码是一笔可观的 IO；而这件事只影响一个筛选条件，
值得让它显式发生。

## 六、下拉为什么自己画

原生 `<select>` 的弹层由系统画在窗口之外，`--st-*` 管不到它 —— 深色界面里点开是一片白底黑字
（2026-12-03 用户验收时贴图指出）。所以 `ui.tsx` 里的 `Select` 是自绘的：按钮 + 绝对定位列表，
`bg-[var(--st-menu)]`，外点 / `Escape` 收起，`role="listbox"` + `aria-selected`。
批量处理那边（`BatchSection`）也用它。

## 七、未做

- 不能在面板里直接改标签（这是「元数据工作台」下一版的主题）。
- 没有分页：1528 行的列表一次渲染，靠浏览器本身的滚动；真到万首需要虚拟化。
- 「节拍网格」没有进产物列（见第二节）。
- 没有导出（CSV / JSON）：等标签编辑一起做。

## 八、门禁（2026-12-03）

`tsc` 0；`test/unit/services/metadata` 22 条；`test/unit/i18n` + `test/unit/command-palette`
389 条（命令快照新增 `metadata-open` / `metadata-open-overview` / `metadata-open-issues`）；
dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。

## 九、2026-12-03 凌晨细节：分页、表头、图标语义与备注换行

- **分页**：`METADATA_PAGE_SIZE = 10`；`metadataPageCount`（空列表算 1 页）/ `clampMetadataPage` / `metadataPageRows` 都在 `metadataWorkspace.ts` 里，是纯函数、可单测。筛选或排序变化回第 1 页；曲库刷新导致行数变少时页码夹回。
- **表头**：表头与数据行共用 `OverviewSection.tsx` 里的 `ROW_GRID`（`grid-cols-[32px_minmax(0,2.2fr)_minmax(0,1.6fr)_minmax(0,1.6fr)_90px_64px_86px]`），不再各自用 flex 猜比例。封面 44→32 px、行内字号降 0.5–1 px，10 行 + 表头 + 分页器刚好填满面板（820→760 px）。
- **图标语义**：表头按「逐字 | 内嵌 | 外挂 | 封面缓存 | 分轨」写清；产物列的「已固化歌词」音符去掉——它和歌词三态（应用数据库 / 文件内嵌 / 外挂侧车）重复，留着反而让人猜哪个才算数。`MetadataArtifacts.lyrics` 数据层仍保留，只是总览不再画它。
- **备注换行**：`truncate` → `whitespace-pre-wrap break-words`；备注占满列宽折行，行高跟着长，长备注既不被截断也不把列表撑宽。
- **门禁**：`tsc` 0；`test/unit/services/metadata` 24 条（新增 2 条分页用例）；`test/unit/i18n` 50 条；dedicatus 新问题 0；`check-offline` 出网 0。

## 十、2026-12-03：外挂/内嵌变了也不覆盖写库产物，以及「逐字稿可能过期」

### 扫描语义（决策 B）

写库产物（`localLyricsOrigin === 'upload'`，工作台逐字稿与面板上传都是这一类）**永远保留在播放槽位**。
外挂文件增删改只刷新镜像（`localSidecarLyricsContent` 等），不再把 `localLyricsContent` 换掉、也不再把
`localLyricsOrigin` 翻成 `sidecar`；只有没有 upload 的歌才让外挂占播放槽位。翻译槽位同理。这样改的原因：
旧策略「谁的动作更新谁赢」意味着用户在外部改一笔 `.lrc` 就会静默销毁工作台写回的逐字稿，而逐字稿只活在
播放槽位里、没有第二份。

### 三个时间戳与判定

| 字段 | 谁写 | 语义 |
| --- | --- | --- |
| `localLyricsIngestedAt` | `applyUploadedLocalLyrics` | 写库那一刻 |
| `localSidecarLyricsChangedAt` | 扫描 | 外挂正文相对上一份镜像变了 |
| `embeddedLyricsChangedAt` | 扫描后台补标签 | 重新解析出的内嵌歌词相对上一份变了 |

`system-outdated` 的条件：播放槽位确实是 upload 正本，且写库时刻存在（缺 = 未知），且
`max(外挂变化, 内嵌变化) > 写库时刻`。只看已知的时间：缺任一时间戳都不报。

**为什么首次写镜像/首次读到内嵌不算变化**：`EMBEDDED_METADATA_VERSION` 抬版本后，下一次扫描会给全库
补镜像与正文。如果「从无到有」也算变化，整库每首有外挂或内嵌歌词的歌都会得到一条「刚变过」的假问题。
所以时间戳只在「上一份已知」时比较：快照行没有镜像字段（`hasLocalSidecarLyrics === undefined`）或该行
仍是旧扫描版本时，这一轮只建立基线。旧记录因此不会在升级后的第一轮里冒假问题，宁可暂时不报，等下一次
真实变化再报；用户不需要跑迁移脚本。
