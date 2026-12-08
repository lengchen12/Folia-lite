# 歌手信息与歌手照片（策划书）

> 2026-12-03。本文只做可行性分析与落地设计，不改代码。
> 目标：让「歌手」成为曲库里的一等公民——有简介、有自己的照片，而不是「借名下歌曲的封面」。

---

## 一、一句话结论

**能做，而且大部分是「接线」而不是「造轮子」。**

- 数据层：加两张表（`artist_profiles` / `artist_photos`）+ 一个新目录，DB 从 1.5 抬到 1.6。
- 照片链路：照抄封面那一套（内容寻址、缩略图、`folia-cover://` 协议、并发闸门、孤儿清理），
  唯一区别是**按歌手分子目录存原始 jpg/png**（用户明确要求）。
- 视图层：首页歌手卡与歌手页海报都有现成的位置（`coverUrl` 字段已在契约里），换数据源即可。
- 元数据工作台：加第三个 tab（现在是 `overview` / `issues`），挂简介 + 照片预览。
- **AI 只有一半能落地**：写简介文本完全可行（已有 AI 文本链路 + 提示词覆盖机制）；
  「联网搜图并下载」当前**没有任何实现**，而且会违反「默认零出网」这条不可协商约束，
  必须由你明确授权、并进 `tools/check-offline.mjs` 白名单才能做（见第八节）。

---

## 二、需求拆解

你给的六条，归成四块能力：

| # | 原始要求 | 归属 | 难度 |
| --- | --- | --- | --- |
| 0 | DB 新增「歌手信息」（一段文本）+「歌手图片」（一对多） | 数据模型 | 低 |
| 1 | 歌手视图不再借歌曲封面，改用自己的照片 | 视图改造 | 低 |
| 2 | 歌手照片专用的固化缓存链路，每歌手一个子目录，直接 jpg/png | 存储链路 | 中 |
| 3 | 用户可自己放图；多图时刷新随机取一张 | 交互 + 授权 | 中 |
| 4 | LLM 联网搜图、核查尺寸、人工过目后落盘 | **需授权** | 高（合规成本 > 技术成本） |
| 5 | 元数据工作台加「歌手」面板（简介 + 照片预览），简介由 LLM 联网搜索整合 | 面板 + AI | 中 |
| 6 | 歌手视图卡片消费「歌手信息」 | 视图改造 | 低 |

---

## 三、现状盘点（能复用什么）

### 3.1 实体已经是一等公民，但没有任何「属于实体本身」的内容

- 表：`local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt'`、
  `local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin'`
  （`src/services/appDatabase.ts:251-252`）。
- 形状：`LocalLibraryEntity { id, kind: 'artist'|'album', displayName, aliases, normalizedAliases, mergedInto?, needsReview?, createdAt, updatedAt }`
  （`src/types/localLibrary.ts`）。
- **id 是 UUID**（`src/services/localLibraryCatalogInternals.ts:7` 的 `createLocalLibraryEntityId()`），
  扫库时靠 `normalizedAliases` 复用同一个实体，所以 id 跨扫描稳定——这正是我们挂简介/照片要的键。
- 合并走 `mergedInto` 软链接：`src/services/localLibraryEntityMutations.ts:10 mergeEntities(target, sources)`，
  读侧必须跟随跳转：`src/services/localLibraryEntityRepository.ts:77 resolveEntityRedirect()`、
  `src/utils/localLibraryIndex.ts:30 followEntityRedirect()`、`:43 getActiveEntities()`（过滤掉被合并的）。

> 结论：**不要**新建「歌手实体表」，用 `entityId` 做外键即可。唯一要处理的是合并/拆分时把简介与照片搬过去或跟随过去。

### 3.2 封面链路就是照片链路的样板

| 环节 | 现有实现 |
| --- | --- |
| 内容寻址 | `sha256:<hex>`（`src/services/localCoverAssetService.ts` 的 `prepareLocalCoverBlob`） |
| 原始文件 | `data/dev/local-cover-assets/<hex>.bin`（打包版为 exe 旁 `data/…`，见 `electron/portable.cjs`） |
| 缩略图 | `<hex>.bin.<size>.jpg`，`256 / 512 / 1024` 三档 |
| 协议 | `folia-cover://asset/<id>?size=N`（`src/services/localCoverAssetUrl.ts`；主进程 `electron/localCoverAssets.cjs` 注册并生成缩略图） |
| 元数据行 | `local_artifacts`（`LocalArtifactKind` 现为 `'cover'`、`'lyrics'`、`'stems'` 三值，`src/types/localArtifact.ts:5`） |
| 写盘闸门 | 主进程缩略图 6 并发 + 串行 warm 队列；渲染层持久化 3 并发 |
| 清理 | `src/services/artifactHousekeeping.ts:30` 只清 `kind === 'cover'` 的孤儿 |

**这里有一条刚踩过的教训**（`5c0a3c836`）：`electron/localCoverAssets.cjs` 的 `write()` 曾经「内容寻址但不查存在」，
每次启动把 795 个封面重写一遍，既浪费 IO 又让 mtime 全变。照片链路必须继承修好后的写法：
**先 `stat` 比对字节数，命中就返回，绝不重写**。

### 3.3 视图侧的位置已经存在

- 首页歌手卡：`src/library/core/home/localHomeModel.ts:159-172` 逐实体生成 `LocalLibraryGroup`，
  `coverUrl: getLocalCoverUrlOf(songs)`（第 166 行）——就是「借名下第一首有封面的歌」。
- 歌手页：`src/library/core/artist/artistModel.ts:213-220` 的 `detail` 里
  `coverUrl: albums[0]?.coverUrl`、`description: t('artistGrid.localArtist', { artistName })`（一句占位文案）。
- 契约已经给了两个字段：`LibraryArtistDetail { coverUrl?, description?, … }`
  （`src/library/core/artist/artist.contract.ts:52-60`）——**不需要扩类型**，只要把真数据填进去。
- 卡片消费简介：`LocalLibraryGroup` 有 `description`（首页歌手卡现在填的是 `t('localMusic.artists')`），
  墙面已在读它（歌手卡副标题）。所以「卡片上消费歌手信息」= 把简介的首句塞进 `description`。

### 3.4 元数据工作台是现成的容器

- `src/stores/useMetadataWorkspaceStore.ts`：`MetadataWorkspaceSection = 'overview' | 'issues'`，
  开/关/切分区都有非 React 入口（命令面板与「⋯」菜单在用）。
- `src/components/metadata-workspace/MetadataWorkspacePanel.tsx`（155 行）：`FloatingPanelFrame` 壳 +
  `TABS` 数组 + `section === 'overview' ? <OverviewSection/> : <IssuesSection/>`。
  **加第三个 tab 的成本 = 一个 id + 一个组件 + 一条 i18n。**
- 数据侧只有「按歌一行」的模型（`src/services/metadata/metadataWorkspace.ts`），没有「按实体」的读取器 →
  面板需要自己的加载器（见第六节）。

### 3.5 AI 侧：文本很强，图像为零

- 门面 `electron/aiTextClient.cjs`（约 1000 行）：OpenAI 兼容 `/v1/chat/completions`、Gemini `generateContent`、
  Anthropic（`electron/ai/anthropicClient.cjs`）；请求走 `electron/main.cjs:3672 fetchWithOptionalSystemProxy`。
- **没有** web-search 工具、**没有**图片下载、**没有**图片生成。`electron/ai/` 目录只有
  `anthropicClient.cjs` / `modelDiscovery.cjs` / `modelDiscoveryIpc.cjs` / `requestText.cjs`。
- 但**提示词覆盖机制刚做好**（`71a63606e`）：`shared/aiPromptOverrides.cjs` + `electron/main.cjs` 的
  `aiSystemPrompt(task, fallback, language)`，任务枚举 `['theme','segmentation','polish','lookup','translate']`。
  加一个 `artist-bio` 任务 = 三处小改（枚举、fallback、调用点），用户还能在设置里改这段提示词。

### 3.6 约束（决定第 4 条能做多深）

`AGENTS.md` 五条不可协商约束里的第 1 条与第 5 条直接相关：

1. **默认零出网**，`node tools/check-offline.mjs` 必须 0；例外只有「AI 助手（用户自填 key）」
   与「组件页下载（manifest 镜像 + 逐文件校验）」两处，**新增出网代码必须先登记白名单理由**。
5. **不写用户的文件**：产物一律落在程序目录（`data/…`），不许碰用户的音乐目录。

→ 「LLM 联网搜图并下载」= 一条**新的出网通道**（不是 AI 文本通道的延伸，因为图片不在 chat completion 的返回里），
    技术可行、合规上必须你点头（第八节给两个方案）。

---

## 四、数据模型（DB 1.5 → 1.6）

### 4.1 新增两张表

```ts
// src/services/appDatabase.ts：this.version(1.6).stores({ ...原样保留, 追加两个 })
artist_profiles: 'id, updatedAt',
artist_photos: 'id, entityId, createdAt, [entityId+createdAt]',
```

```ts
// src/types/artistInfo.ts（新文件）
/** 一个歌手一段简介。多段靠换行，不拆字段——你要的就是「一个文本字段」 */
export interface ArtistProfile {
  /** = 歌手实体 id（UUID）；合并后跟随 mergedInto，不复制正文 */
  id: string;
  /** 纯文本，段落之间用空行分隔；支持 {{language}} 之外的普通 Markdown 裸文本 */
  bio: string;
  /** 'manual' | 'ai' | 'import'：谁写的，决定「刷新简介」时要不要覆盖 */
  bioOrigin: 'manual' | 'ai' | 'import';
  /** 最后写入时间；AI 生成时同时记 model 与 promptVersion，便于「同一条提示词不重复花钱」 */
  updatedAt: number;
  model?: string;
  generatedAt?: number;
  /** 简介用的语言（'zh-CN' 等），换语言时可以重生成 */
  language?: string;
}

export interface ArtistPhoto {
  id: string;              // 照片行 id（UUID）
  entityId: string;        // 歌手实体 id
  /** 相对 data 根目录的路径，如 artist-images/<entityId>/<hash>.jpg */
  file: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
  bytes: number;
  /** 'user'（拖进来/选文件）| 'ai-search'（联网下载，需授权）| 'import'（随备份恢复） */
  origin: 'user' | 'ai-search' | 'import';
  createdAt: number;
  /** 用户手动指定「这张当主图」时可标记；随机取图时优先它 */
  pinned?: boolean;
  /** 版权/来源说明，AI 搜图时必填（见第八节） */
  credit?: string;
  sourceUrl?: string;
}
```

**为什么不复用 `local_artifacts`**：那张表是「平铺内容寻址 blob」（`<hex>.bin`），
而你要的是「每歌手一个子目录、原始 jpg/png 可直接打开」。两套磁盘布局混在一张表里会让清理逻辑分叉。
照片表自己带路径 + 尺寸，清理按 `entityId` 目录走，更直白。

### 4.2 磁盘布局

```
<data>/                            # dev: 仓库 data/dev；打包版: exe 旁 data
  artist-images/
    <entityId>/
       <sha1-16>.jpg               # 原图，扩展名随 mime
       <sha1-16>.jpg.512.jpg       # 缩略图（卡片墙/海报用，按需生成）
       meta.json                   # 可选：缓存 { byId: {width,height,bytes,origin} }，损坏可删
```

- 每歌手一个目录（你的要求 ③），目录名用实体 UUID，改名/合并都不受影响。
- 原图**保留 jpg/png 本体**，不加密、不打包——用户能直接拿去看/换。
- 缩略图沿用封面的三档尺寸与命名习惯，便于复用同一套 `<img srcSet>` 逻辑。
- 单张上限建议 **12 MB**、宽或高不超过 **8192 px**；超出直接拒绝并提示（不做静默缩放，避免「看图很糊」）。

### 4.3 与合并/拆分的关系

- 读：一律先 `resolveEntityRedirect(entityId)` 再查表；被合并的实体自己的行留着也没关系（不会显示）。
- 写：`mergeEntities` 成功后追加一步「把 source 的 `artist_profiles` / `artist_photos` 的 `entityId` 改写成 target」，
  同一歌手重复照片按内容哈希去重。
- 删：现在没有「删除歌手」入口（只有合并与改名），所以照片只随「实体被合并」移动。
  孤儿清理仍需一条兜底：目录存在但 `artist_photos` 无行 → 删；行存在但文件丢失 → 删行（下次扫描不复活）。

---

## 五、照片链路（怎么落地第 ②③ 条）

### 5.1 导入（用户自己放图）

入口三处，都用同一个服务函数 `addArtistPhotos(entityId, files: File[])`：

1. 元数据工作台 › 歌手面板：拖拽区 + 「选择图片」；
2. 歌手页「⋯」菜单：`为该歌手添加照片`（`useBravaisArtistSeam` 的菜单数组已有插入点，第 80-95 行）；
3. 首页歌手卡右键/长按菜单（可选，P1）。

处理顺序（**全在渲染层做解码与尺寸校验，只把字节交给主进程落盘**）：

```
file → createImageBitmap(file)             // 拿 naturalWidth/Height，顺便验证能解码
     → 尺寸/体积闸门（见 4.2）              // 不合格：逐条报原因，不静默丢
     → 统一转码：jpg 保持 jpg，png 保留 png，webp 转 png（避免老格式兼容问题）
     → sha1(内容) 命名
     → 若该歌手已有同哈希照片：跳过并提示「已存在」
     → window.electron.saveArtistPhoto({ entityId, fileName, bytes })   // 新 IPC
     → 写 artist_photos 行（宽度/高度来自解码结果）
```

### 5.2 主进程落盘（新 IPC，4 个）

| 频道 | 作用 | 备注 |
| --- | --- | --- |
| `artist-photo-save` | 收 `{ entityId, fileName, bytes }`，写 `artist-images/<entityId>/`，返回 `{ file, bytes }` | 目录不存在则 `mkdir -p`；文件名只允许 16 位十六进制加 `.jpg` / `.png` |
| `artist-photo-delete` | 删单张（连同缩略图） | 删除前二次确认在 UI 层 |
| `artist-photo-list` | 列某歌手的文件（用于「文件在、行不在」的自愈） | 只在打开面板/歌手页时调 |
| `artist-photo-clean` | 按 `artist_photos` 行清理无主文件 | 进 `sweepOrphanArtifacts` 同一趟维护 |

**不上 `local_artifacts`，但复用「协议 + 缩略图」那套**：把 `folia-cover://` 的处理函数扩一个分支
`folia-cover://artist/<photoId>?size=N`（`electron/localCoverAssets.cjs` 里已有协议解析与 6 并发闸门），
避免第二个 protocol scheme（Electron 里 scheme 注册是全局的，多一个就要同步 `registerSchemesAsPrivileged`）。

### 5.3 随机取图（第 ③ 条后半）

- 纯函数 `pickArtistPhoto(photos, { entityId, salt })`：`hash(entityId + salt) % photos.length`。
  - `pinned` 的照片优先（用户手动指定主图）；
  - `salt` 由「墙的挂载序号 + 当前 tab + 当天的日序号」组成 → **同一帧内稳定，刷新/重进就换一张**；
  - 只有 1 张时永远那张（不做无谓抖动）。
- 卡片与海报都用 `?size=512` / `?size=1024`，避免原图（可能 5 MB）直接进 `<img>`。
- 预取：沿用 `src/library/suites/bravais/bravaisCoverFlight.ts` 的「首屏优先、其余排队」思路，
  不要一次性给几百个歌手发请求。

### 5.4 回退策略（重要）

没有照片的歌手**不能变成空白**。回退顺序：

1. 用户/导入照片 → 2. `pinned` → 3. 名下歌曲封面（现状逻辑，保留为兜底）→ 4. 现有渐变占位。

这样「歌手照片」是增强而非替换，P0 先落数据与链路时页面看起来不变（只是多了个可填的槽）。

---

## 六、视图改造（第 ①②⑥ 条）

### 6.1 首页歌手卡

`src/library/core/home/localHomeModel.ts:159-172`：

- `coverUrl` 改成 `artistPhotoUrlOf(entity.id) ?? getLocalCoverUrlOf(songs)`；
- `description` 从 `t('localMusic.artists')` 改成简介首句（`bioSummary(bio, 60)`），没有简介时用现文案。

`artistPhotoUrlOf` 需要「实体 id → 照片列表」的内存索引：在 `getLocalLibraryCatalogSnapshot()`
同一趟里读 `artist_photos`（就像现在读 entities/assignments 一样），避免每张卡各查一次 DB。

### 6.2 歌手页

`src/library/core/artist/artistModel.ts:213-220` 的 `deps` 加两个可选函数：

```ts
deps.artistPhotoUrl?.(entityId)   // 已有照片：返回 folia-cover://artist/... url
deps.artistBio?.(entityId)        // 已有简介：返回正文
```

`detail.coverUrl` 用照片，`detail.description` 用简介（截断到 `ARTIST_BIO_PREVIEW_CHARS = 220`），
没有时保持现在的 `t('artistGrid.localArtist', { artistName })`。

海报/seam 那一层不用改：`useBravaisArtistSeam` 已经在读 `snapshot.detail.coverUrl`。

### 6.3 卡片上「消费歌手信息」

- 卡片副标题：简介首句（`bioSummary`）。
- 卡片角标（可选，P1）：照片数量 ≥2 时画一个「◍ N」小徽章，暗示可翻。
- 歌手页缝里（窄条）加一行简介摘要 + 「查看歌手信息」入口（复用现成的 `edit-entity` 菜单项，
  它现在打开的是「实体信息」对话框——把简介与照片并进去，而不是再开一个面板）。

---

## 七、元数据工作台 ›「歌手」面板（第 ⑤ 条）

### 7.1 形态

第三个 tab：`MetadataWorkspaceSection = 'overview' | 'issues' | 'artists'`，
`TABS` 加一条 `{ id: 'artists', labelKey: 'metadataWorkspace.tabArtists' }`。

左列歌手清单（按名字排序，带「有无简介 / 照片数」两列徽标），右列详情：

```
┌ 歌手 ─────────────────────────────────────────────┐
│ [照片网格：可拖入、可删除、点开看大图]              │
│ 简介（多行文本，可直接编辑）                        │
│ [AI 生成简介]  [保存]  [清除]                      │
│ 来源：AI（deepseek-chat）/ 手动 · 生成于 2026-12-03 │
└───────────────────────────────────────────────────┘
```

### 7.2 数据加载

新文件 `src/services/metadata/artistWorkspace.ts`（与 `metadataWorkspace.ts` 并列）：

- `loadArtistWorkspace()`：`getLocalLibraryEntities('artist')` + 过滤 `mergedInto` +
  关联 `artist_profiles` / `artist_photos` + 每歌手歌数（`artistEntityIds` 反查）；
- 纯函数 `artistWorkspaceRows(...)`：搜索、排序、「缺简介 / 缺照片」筛选，全部可单测。

### 7.3 简介的保存与生成

- 保存：写 `artist_profiles`（`bio`/`bioOrigin:'manual'`/`updatedAt`），并把该实体从「AI 可覆盖」名单里摘出来——
  **手动改过的简介，AI 不许静默覆盖**（与歌词那条「写库产物永不被扫描覆盖」同一条纪律）。
- 生成：`generateArtistBio(entityId)` → 新 IPC `ai-artist-bio`（主进程）→ 见第八节。

---

## 八、AI 可行性（第 ④⑤ 条）

### 8.1 简介（第 ⑤ 条）：**可行，且不新增出网通道**

- 走现有 `aiTextClient`：`requestText` 发一次 chat completion，`aiSystemPrompt('artist-bio', fallback, language)`。
- 输入只放**本地已知事实**：歌手名、别名、专辑名列表、曲目数、最早/最晚年份、曲风标签（如果有）。
- 输出约定：`{ bio: string }`（JSON mode 或纯文本二选一；建议纯文本 + 首行标题，减少解析失败）。
- 隐私：只发送名字与专辑题目录，不发送文件路径、播放历史、口味分数。
- 成本控制：同一 `entityId + model + promptHash` 只生成一次；`bioOrigin === 'manual'` 时默认跳过，
  用户点「重新生成」才覆盖（并弹二次确认）。
- **不联网也能用**：用户可手写简介，AI 只是「帮写」按钮。

### 8.2 联网搜图并下载（第 ④ 条）：**当前能力为零，且违反零出网**

先说清楚三件事：

1. **chat completion 拿不到图片字节**。LLM 能「说出图片 URL」，但把 URL 变成文件是**我们自己发起的第二次请求**——
   那就是一条新的出网通道，不是 AI 通道的延伸。
2. 现有 AI 通道只允许「用户自填 key → 文本」，`tools/check-offline.mjs` 的 ALLOW 里没有图片下载这一项。
3. 图片的质量与版权无法自动判定：模型给的 URL 可能 404、可能是演唱会糊图、可能是带水印的饭拍。

**能做，但要按下面这个形状做（需你拍板）：**

#### 方案 A（推荐，零出网，立刻可做）

「为该歌手添加照片」= 用户自己丢文件/选目录。
再给一个「从剪贴板粘贴图片」的入口（右键歌手卡 → 粘贴）。**没有任何网络请求，不违反任何约束。**

#### 方案 B（需要你授权的新通道）

「为该歌手下载 N 张照片」：

- **来源只允许白名单主机**（建议先用 Wikimedia Commons / Wikipedia REST：免 key、可商用、要求署名）；
  不接搜索引擎、不接 Google Images。
- 流程：主进程发 `https://commons.wikimedia.org/w/api.php?action=query&generator=search&…` 拿候选 URL →
  逐个下载到 `data/artist-images/.incoming/` → `nativeImage.createFromBuffer` 解码拿尺寸 →
  过滤（短边 < 600 px、体积 > 12 MB、宽高比 > 3:1、纯色/低熵）→ **候选网格给用户逐张勾选** →
  勾中的才搬进正式目录并写 `artist_photos`（`origin:'ai-search'`，带 `credit` 与 `sourceUrl`）。
- 合规成本：`tools/check-offline.mjs` 加一条 ALLOW（文件、标签、理由、条数），
  `AGENTS.md` 约束 #1 的例外清单从两处变三处，并在设置里给「允许联网获取歌手照片」的显式开关（默认关）。
- 工作量：约 **2–3 天**（搜索/下载/校验/候选 UI/取消与超时），且此后每次改动都要维护这条出网路径。

> 建议：**先做 A，把 B 留到照片链路跑顺之后**。B 的价值主要在「冷启动时几百个歌手没有图」，
> 而这批图恰好也是最容易出错的（同名歌手、乐队 vs 个人、语言差异）。

---

## 九、分阶段落地

| 阶段 | 内容 | 交付物 | 估时 |
| --- | --- | --- | --- |
| **P0 数据与目录** | DB 1.6 两张表；`artist-images/` 目录与 4 个 IPC；`saveArtistPhoto` 手写测试；合并时搬行 | 能把一张图挂到某歌手并在库里查到 | 0.5 天 |
| **P1 视图接线** | 首页歌手卡 + 歌手页 detail 换数据源；`artistPhotoUrlOf`/`artistBio` 注入；随机取图 + 回退链 | 歌手卡显示真照片（没有照片时和今天一样） | 0.5 天 |
| **P2 面板与手工编辑** | 工作台第三个 tab：照片网格增删、简介编辑保存、缺简介/缺照片筛选 | 用户可完全手动维护歌手信息 | 1 天 |
| **P3 AI 简介** | `artist-bio` 提示词任务 + `ai-artist-bio` IPC + 「生成/重新生成」+ 手动不被覆盖的规则 | 一键写简介 | 0.5–1 天 |
| **P4（可选，需授权）** | 方案 B 的联网搜图 | 「下载 N 张照片」+ 候选勾选 | 2–3 天 |

**每一阶段都能独立验收、独立提交**；P1 之后即使不做 P2，页面也已经「有照片就用」。

---

## 十、验收与测试

- 单元测试（纯函数优先）：`pickArtistPhoto`（随机稳定性/单图/pinned）、`bioSummary`（截断/空/多段）、
  `artistWorkspaceRows`（排序/筛选/合并跳转）、`addArtistPhotos` 的校验分支（超限/坏图/重复）。
- 主进程侧：`electron/artistImages.cjs` 的 `write()` 必须有一条「同字节二次写入不改 mtime」的测试
  （照抄 `test/unit/electron/localCoverAssets.test.ts` 那条，防止重蹈 795 次重写的覆辙）。
- 集成：合并两个歌手后，照片与简介都出现在目标歌手；删掉文件后重开面板能自愈删行。
- 手工验收（开窗）：歌手卡随机换图、歌手页海报、工作台面板拖拽、AI 生成一次简介、
  重启后不重复读盘（`Get-ChildItem data\dev\artist-images -Recurse | Measure-Object` 前后文件数不变）。
- 门禁照旧：`tsc --noEmit`、`test/unit/{services,library,settings}`、`dedicatus`（基线 37）、`check-offline` 必须 0。

---

## 十一、风险与开放问题

**风险**

1. **磁盘增长**：1500 首歌的曲库大约 300–800 个歌手，若每个 3 张原图 × 2 MB ≈ 2–5 GB。
   → 建议「原图 + 缩略图」双份，原图默认只留 1 张（`pinned`），其余落盘时转成 512 长边 jpg（用户可关）。
2. **图像编码差异**：HEIC/AVIF 在 `createImageBitmap` 上平台行为不一。→ 白名单只收 jpg/png/webp，其余提示转格式。
3. **合并语义**：照片跟着 `mergedInto` 走，但「用户对 A 的简介」与「对 B 的简介」冲突时没有正确答案。
   → 规则：目标为空则搬过去；目标已有则保留目标，源简介存档到 `artist_profiles_history`（可选，或者直接丢并提示）。
4. **AI 简介的事实性**：模型可能编造「出道年份/成员」。→ 提示词里明确「只允许基于给定事实改写，
   不确定就不写」，并在 UI 上标注「AI 生成，未核对」。

**需要你拍板（4 个）**

1. **P4 的联网搜图做不做？** 做就等于给 `AGENTS.md` 加第三处出网例外（还要写白名单）。
2. **照片是否自动压缩？** 原始 jpg 直存（你说的「直接拿 jpg/png」）会让 `data/` 长得很快；
   折中方案：原图存，但**超过 2048 px 的长边在落盘时降采样到 2048**（肉眼无差，体积降一个数量级）。
3. **随机取图的「刷新」定义**：切 tab/重进页面就换（我倾向这个），还是加一个显式「换一张」按钮？
4. **简介写在哪**：只写工作台面板，还是也进「实体信息」对话框（那个对话框现在是改名/合并用的）？

---

## 十二、明确不做的事

- 不写用户的音乐目录（照片只进 `data/artist-images/`）。
- 不把照片塞进 `local_artifacts`（保持两套存储语义清晰）。
- 不引入新的图片来源依赖（不装 `sharp`、不引 `node-fetch`），解码用 `createImageBitmap`（渲染层）与
  `nativeImage`（主进程，Electron 自带）。
- 不在 P0–P3 阶段碰任何出网代码；`check-offline` 保持 0。

---

## 十三、2026-12-03 调整：四个来源、更长的简介、去掉「为什么」

1. **检索从两个来源扩到四个，并按配额轮流取**：Wikipedia 主图 / Commons / Bing 图片 / DuckDuckGo，
   各占 6 / 3 / 3 的坑位（`PROVIDER_QUOTA`）——原先「维基先填满十二个坑位」是「每次搜出来都一样」
   的直接原因。前两个免 key、带许可信息；Bing 解析结果页的 `murl`；DuckDuckGo 走结果页拿 `vqd`
   再请求 `i.js`（唯一免 key 还带宽高的一路）。**Google 图片用不了**：无 key 的结果页已是脚本壳，
   实测 200 / 95 KB / 0 个图片地址。因此：
   - 候选一律要 1024 的缩略图（`iiurlwidth` / `pithumbsize`）。原图动辄 6000×4000，一次勾七八张
     必然 429，缩略图走 CDN、体积小一个数量级，仍然远超落盘要求的 400 px 短边。
   - 列表里的门槛比落盘更严：知道宽高的候选短边不足 600 px 直接不列出（`SEARCH_MIN_EDGE`）；
     落盘再按解码结果卡 400 px。Bing 不给宽高，只能靠落盘这一道。候选地址一律升级成 https。
   - 下载改为一秒一张、失败补一次；主进程对 429/502/503 最多重试三次（优先 `Retry-After`）。
   - 下载只允许 https，拒绝本机与内网主机；单张 ≤12 MB；短边不足 400 px 落盘时丢弃。
   - Bing / Google 不给宽高，尺寸靠下载后的解码结果兜底。
2. **简介写长**：`ARTIST_BIO_MAX_OUTPUT_TOKENS` 700 → 1600，提示词要求四到七句、约 420 字（上限 900），
   并且必须用应用语言书写。`zh-CN` 这类标签翻成人话（`Chinese (Simplified, 简体中文)`）再进提示词，
   否则模型经常回英文。
3. **移除「为什么看到这些歌」浮层**：它回答的是「这首歌为什么排在这里」（打分、播放、播完、听时、
   最后播放、入库），一列数字就是全部内容，而它自己的 CSS 与应用其余部分不是一套。数字搬进
   「元数据工作台 → 歌手」：选中一位歌手时，标题下多一行「播放 N 次 · 播完 M 次 · 累计 H 小时 ·
   最近 YYYY-MM-DD」，由 `artistWorkspace` 一次 `bulkGet` 汇总这位歌手名下所有歌的终身计数。
   区域标题上的 info 按钮、store、面板与 `home.sectionWhy*` 十四条文案一并删除。

