# 歌词工作台与 AMLL 在线歌词源

> 状态：已完成（2026-12-25）
> 方案：A —— 在线直取（主进程代请求 api.amll.dev），不做离线数据包
> 关联：[`plans/lyrics-workspace.md`](lyrics-workspace.md)、[`plans/release-contract.md`](release-contract.md)

## 1. 目标与边界

两件事一起做：

1. **歌词工作台改为「入口 → 卡片导航 → 子工作台浮窗」**
   - 新增「歌词工作台」浮窗：简单卡片导航，四张卡片——逐字稿、翻译、批量导出、AMLL 在线获取。
   - 逐字稿、翻译、AMLL 在线获取、批量导出各是一个子浮窗；子浮窗可返回卡片导航。
   - 目前分散在各处的「逐字稿」「翻译」两个入口统一改成单个「歌词工作台」入口。
2. **新增「AMLL 在线获取」子浮窗**：在浮窗内搜索本曲库、勾选歌曲（或载入歌单）、批量向 AMLL 公共歌词库查询并取回原始 TTML；用户逐条甄别候选，预览后转为项目私有格式 `.fia` 写入曲库；另可把选定的**原始文本**保存为音频旁的 `.ttml` 侧车文件。

边界（本轮不做 / 明确约束）：

- 「批量导出」只做入口卡片与占位浮窗，本轮不实现导出逻辑；现有 `LyricExportDialog` / `lyricExport` 服务与 `LyricFileButton` 不动。
- 不改音频文件、不写标签；侧车写入仅限用户逐次点选确认后写 `<音频基名>.ttml`。
- 不做离线歌词数据包（方案 B）与元数据索引（方案 C）。
- 不做后台自动匹配/自动请求；**只有用户在 AMLL 在线获取浮窗内主动发起时才发请求**。
- 不新增 npm 依赖。

## 2. 总体架构

### 2.1 网络与安全（方案 A）

```
渲染层（AMLL 浮窗）
  → src/services/amll/amllApi.ts（薄封装）
  → window.electron.amllLyricsSearch / amllLyricsGet / amllLyricsCancel（preload）
  → 主进程 electron/amllClient.cjs（受控出网、超时、大小上限、取消）
  → https://api.amll.dev
```

- 渲染层不发任何网络请求；`contextIsolation` 下只经 preload 暴露的三个 IPC 通道。
- 主进程只访问 `api.amll.dev`，HTTPS，不带 Cookie/凭据/API key；不跟随跨域重定向。
- 超时：单请求 8 s（AbortController）。不自动重试；失败返回带类型的结果（`timeout` / `rate-limited` / `network` / `http:<status>` / `invalid-response`）。
- 响应上限：搜索 JSON ≤ 1 MB、歌词原文 ≤ 2 MB，超出丢弃。
- 不做磁盘缓存；候选原文只驻留在 AMLL 浮窗内存会话中（关闭浮窗即清空）。
- 隐私：只把歌曲标题、歌手与选中的平台 ID 发给 API，不发送本地路径、设备信息或曲库内容。

### 2.2 契约与登记改动（必须一起做）

- `AGENTS.md` 约束 1 增加例外：**AMLL 在线歌词源**——仅在用户打开「歌词工作台 → AMLL 在线获取」并主动发起时，由主进程请求 `api.amll.dev`；默认不请求、不自动、可中止（沿用「默认零出网 + 用户显式动作」的口径，参照 AI 助手/AI 例外写法）。
- `AGENTS.md` 约束 5 增加例外：**AMLL 侧车保存**——用户逐次点选确认后，允许只写与音频同目录、同名基线的 `.ttml` 歌词侧车文件；不改音频、不改标签、不删文件。
- `docs/plans/release-contract.md` 登记 I2 例外（网络出站 `api.amll.dev`；本地写侧车 `.ttml`），写明触发条件、方法、限制与失败行为。
- `tools/check-offline.mjs`：若主进程新模块直接调用 `fetch`/`net.request`，加入 ALLOW 条目（文件、标签、理由、允许条数）；若统一走现有主进程受控出口（`electron/safeNetFetch.cjs` / `electronNet`）则在受控出口的主机白名单登记 `api.amll.dev` 并补 ALLOW/契约说明。跑 `node tools/check-offline.mjs --summary` 必须为 0。
- `dev/dedicatus/ipcChannels.mjs`：登记 `amll-lyrics-search`、`amll-lyrics-get`、`amll-lyrics-cancel`（信任级别与现有 AI/主进程通道同档）。
- 若新增持久设置项（本轮不需要）才登记 `src/services/settingsTransfer/settingDestinations.ts`。限速/候选数等先用代码常量，不落用户设置。
- `docs/README.md` 索引加本文件。

### 2.3 API 用法（以实施时复核上游客户端 `src/utils/lyrics/providers/amllApi.ts` 为准）

- 搜索：`GET https://api.amll.dev/v1/lyrics/search`，参数 `musicName`（歌名）+ `artistName`（歌手）+ `pageSize`（如 50）。按上游注释，上游按 IP 平均约 50 次/秒限流，客户端必须自行限速并把 429 当作硬信号。
- 取原文：`GET https://api.amll.dev/v1/lyrics/get`，参数 `ncmMusicId` 或 `qqMusicId`（目前只支持这两种来源 ID）；响应体为 JSON 信封 `{ status: 200, data: { ..., lyrics: "<TTML 文本>" } }`，客户端必须校验 `status === 200` 并从 `data.lyrics` 取出纯 TTML 文本再交给 xmldom。
- 只有带 `ncmMusicId` 或 `qqMusicId` 的搜索候选才能取原文；其余候选忽略（或在候选提示里显示来源不可取）。

### 2.4 模块划分

新增：

| 文件 | 职责 |
|---|---|
| `electron/amllClient.cjs` | 主进程：`amll-lyrics-search` / `amll-lyrics-get` / `amll-lyrics-cancel` 三个带 sender guard 的 handle；超时、取消、大小上限、URL 固定与错误归一 |
| `src/services/amll/amllApi.ts` | 渲染层薄封装：类型 `AmllSearchCandidate`、`AmllRawLyric`、结果 union；调用 preload API |
| `src/services/amll/amllBatchRun.ts` | 批量获取控制器（模块级运行态，一个窗口一份）：队列入队/出队、限速（请求起点间隔 200 ms，≤1 个在途）、search→候选排序截断→get、429 中止整批、超时/失败不重试、取消、进度回调 |
| `src/services/amll/amllLyricsImport.ts` | 原始 TTML → `LyricData` → `.fia` 转换与校验（复用 `parseLyricsByFormat('ttml')` / `parseTTML`、`buildFoliaLyricDocument`、`serializeFoliaLyricDocument`）；候选排序去重辅助 |
| `src/stores/useAmllSourceStore.ts` | AMLL 浮窗会话状态：当前内部 tab、歌单筛选、搜索词、已选歌曲、每首歌的获取状态与候选列表、当前激活候选、批量运行进度/中止态；不持久化 |
| `src/components/lyrics-workspace/LyricsHubPanel.tsx` | 「歌词工作台」卡片导航浮窗 |
| `src/components/lyrics-workspace/LyricsAmllSourcePanel.tsx` | AMLL 在线获取浮窗外框：标题、返回工作台、两个内部 tab（选择歌曲 / 获取与预览） |
| `src/components/lyrics-workspace/amll/AmllSelectSongsTab.tsx` | 4a：搜索框 + 歌单下拉 + 全宽表格 + 复选框 |
| `src/components/lyrics-workspace/amll/AmllFetchPreviewTab.tsx` | 4b：左窄表格（歌曲信息 + 逐字稿链接）、右侧「新逐字稿」预览与写入/侧车按钮 |
| `src/components/lyrics-workspace/LyricsBatchExportPlaceholder.tsx` | 「批量导出」占位浮窗（说明本轮未实现，不放导出逻辑） |
| `src/services/lyrics/lyricsLibraryWrite.ts` | 把候选 `.fia` 写入曲库的共用入口（复用 `acceptLyricsDraft` 落库路径，或抽出的 `saveFiaToLibrary` 共用函数），写后触发 `LOCAL_MUSIC_UPDATED_EVENT` 与当前播放歌词刷新 |

修改：

| 文件 | 改动 |
|---|---|
| `src/stores/useFloatingLayerStore.ts` | `FloatingLayerId` 增加 `'lyrics-hub'`、`'lyrics-amll-source'`、`'lyrics-batch-export'` |
| `src/components/FloatingPlayerControls.tsx` | 挂载三个新浮层；保留 `lyrics-workspace` 子工作台浮层 |
| `src/stores/useLyricsWorkspaceStore.ts` / 新建 `src/services/lyrics/lyricsHubActions.ts` | 增加 `openLyricsHub()`、`openLyricsAmllSource()`、`openLyricsBatchExport()`；卡片跳转通过 `useFloatingLayerStore.claim` 先关闭当前浮层再打开目标子浮窗；子浮窗提供返回卡片导航的动作 |
| `src/components/modal/settings/pages/LyricsPage.tsx` | 原两个入口（逐字稿/翻译按钮）改为单个「歌词工作台」入口，打开卡片导航 |
| `src/components/app/lattice/Lattice.tsx` | 右栏菜单原「打开歌词工作台 / 打开歌词翻译工作台」两项改为一项「歌词工作台」 |
| `src/components/command-palette/commands/lyricsWorkspaceCommands.ts` | 用户可见入口改为单个「歌词工作台」命令（打开 hub）；旧的分区深链命令保留为内部深链，不再作为两个并列入口展示；按命令面板契约测试同步 i18n |
| `src/components/floating-player/playerControlSlotActions.ts` | 控制条槽位的 `lyrics-workspace` 动作改为打开卡片导航 |
| `electron/preload.cjs` | 暴露 `amllLyricsSearch` / `amllLyricsGet` / `amllLyricsCancel` |
| `electron/main.cjs` | 引入并注册 `electron/amllClient.cjs` 的 IPC（与现有模块注册方式一致） |
| `src/i18n/locales/{zh-CN,en,in}.ts` | 新增全量文案（见 §5）；三语同步，按现有 i18n 契约测试 |
| `tools/check-offline.mjs`、`AGENTS.md`、`docs/plans/release-contract.md`、`docs/README.md`、`dev/dedicatus/ipcChannels.mjs` | 见 §2.2 |

不动：`electron/hifi/**`、音频标签写入、既有 `LyricExportDialog`/`lyricExport`、现有选歌列表（`TranslationLibraryList.tsx` 只作样式参考）。

## 3. 交互设计

### 3.1 入口与卡片导航

- 「歌词工作台」浮窗（新增 `'lyrics-hub'`）：
  - 简单卡片网格（2×2），每张卡片有图标（lucide）、标题、一句说明：
    - 逐字稿 → `openLyricsWorkspace('timing')`（现有逐字稿工作台）
    - 翻译 → `openLyricsWorkspace('translation')`（现有翻译工作台）
    - AMLL 在线获取 → 新 `'lyrics-amll-source'` 浮窗
    - 批量导出 → 新 `'lyrics-batch-export'` 占位浮窗（卡片上带「即将推出」标记也可以，但仍可点开占位窗）
  - 所有浮窗沿用 `FloatingPanelFrame` 的外观与 `id`/`onClose`、`FloatingPanelHeader`、`useFloatingPanelHost`；尺寸参考现有 `lyrics-workspace`（`w-[1080px] max-w-[96vw] h-[860px] max-h-[94vh]`），卡片导航可略小。
  - 从卡片进入子浮窗时先关闭卡片浮窗（同一时刻只有一个临时浮层）；每个子浮窗顶部提供「返回歌词工作台」按钮回到卡片导航。Esc 沿用 `FloatingPanelFrame` 的关闭行为。
- 入口统一（把「分散在两个地方的逐字稿/翻译入口」收成一处）：
  - Lattice 右栏菜单：两项 → 一项「歌词工作台」。
  - 设置 → 歌词：两个按钮/两行 → 一个「歌词工作台」入口（打开 hub）。
  - 命令面板：主入口只留「歌词工作台」；各分区深链保留在代码里供内部跳转与现有测试契约，不出现在两个并列入口位。
  - 播放页控制条槽位：打开 hub。

### 3.2 AMLL 在线获取浮窗

浮窗标题「歌词工作台 · AMLL 在线歌词源」；顶部两个内部 tab（选择歌曲 / 获取与预览），右侧有返回工作台按钮。状态都在 `useAmllSourceStore`，浮窗关闭时 `reset()` 并中止在途批量任务、丢弃未落库的候选原文。

#### 4a 选择歌曲 tab

- 顶部一行：
  - 搜索框：在**本曲库**内按歌名 / 歌手 / 专辑搜索（空串显示当前数据集全部；复用/包装 `searchLocalLibrary` 纯函数或等价的大小写与全半角归一化匹配；不触网）。
  - 歌单下拉：`全部歌曲` + `getLocalPlaylists()` 的本地歌单（自绘下拉，避免系统白底下拉框；参照 `TranslationLibraryList.tsx` / `BatchSection.tsx` 的 `PlaylistPicker` 样式）。切换歌单时把表格数据集合换为该歌单歌曲并清空/重新勾选（默认全不选；若用户改变歌单，清空已选以避免误带）。
- 表格占满卡片宽度，列：复选框 | 歌曲标题 | 歌手 | 专辑。
  - 表头有全选复选框（当前筛选结果内全选/取消）；行高紧凑（参考 36px 行高、固定列宽截断 tooltip）。
  - 显示「已选 N 首」与「下一步：获取与预览」按钮（>0 可点，切到第二个内部 tab）。
  - 列表为空/搜索无结果/歌单为空给出空态提示。
- 切换 tab 不丢已选歌曲；回选歌 tab 时保留搜索词、歌单、勾选（表格可继续增删）。

#### 4b 获取与预览 tab（左窄表 + 右预览）

左右布局：

- **左侧窄表格**（约 240–280px 宽）：表头两列——`歌曲`（歌名 + 歌手 + 专辑信息换行/截断）与 `歌词`。
  - 行由已选歌曲列表生成（按选歌顺序）。未开始获取时显示「点上方『开始获取』」。
  - 「歌词」列显示链接式小字：`逐字稿1`、`逐字稿2`、……（可点击；带下划线/主色，悬停显示来源标题、艺人、专辑、平台与平台 ID）。重复原文按 SHA-256 去重后只显示一条。
  - 取回前该行显示状态：`排队中` / `搜索中…` / `获取中…（k/n）` / `无结果` / `获取失败：<原因>` / `被限流中止` / `已中止`。429 失败的整批提示在顶部；失败歌曲可手动点该行「重试」（用户显式行为，不自动重试）。
  - 点击 `逐字稿N` 即在右侧打开预览；当前候选高亮。
- **右侧「新逐字稿」面板**：标题「新逐字稿」；沿用现有「逐字稿-4.测试和保存」(TestSection) 的预览渲染风格渲染：
  - 候选解析流程：原始 TTML → `parseLyricsByFormat('ttml', raw)` → 校验行非空/有时间 → `buildFoliaLyricDocument(..., { source: 'online', song: {...} })` 得到 `.fia` 内存对象；解析失败在预览区显示失败原因，并禁用写入按钮。
  - 预览显示：歌曲信息 + 候选来源（平台、平台 ID、标题/艺人/专辑）+ 行列表（行起止时间；有逐字时显示 WordGroupStrip/TestLine 风格，无逐字时按行显示）；只读预览，不放播放控制以外的写入操作。
  - 底部动作：
    - **写入曲库**（主按钮）：把该候选的 `.fia` 写入该曲库歌曲的歌词字段（见 §3.4）。若该曲目已有歌词（本地/内嵌）弹确认：「将覆盖现有歌词」；成功后按钮态标记「已写入曲库」（本候选、本会话），并刷新全局事件让播放页/歌词面板立即拿到新歌词。
    - **保存原始文本到侧车位**（次按钮）：把该候选的**原始 TTML 文本**保存到音频旁（见 §3.5）；弹确认展示目标路径与覆盖情况；成功后按钮态标记「已保存侧车」。
  - 多个候选：用户逐个点击 `逐字稿1/2/3` 分别预览；可以写入多个候选中的任意一个（最后一个成功写入的曲库版本为准）；侧车保存同样按候选逐个确认。
  - 顶部批量状态条：「已获取 x/N 首 · 请求 y」「中止」按钮（运行中可点）；离开 AMLL 浮窗/关闭浮窗自动中止并清空内存结果。

#### 批量获取编排（`amllBatchRun.ts`）

- 触发：在 4b 顶部点「开始获取」后，以当前选歌顺序建队列，逐首执行：
  1. `amll-lyrics-search({ musicName: song.title, artistName: song.artistText, pageSize: 50 })`（歌名/歌手清洗：歌名去多余空白，歌手多值按现有 `artistTextOf` 类似拼接或取首歌手；实施时以 API 要求为准）。
  2. 候选排序：只保留有 `ncmMusicId` 或 `qqMusicId` 的候选；按标题/艺人与本地词的归一化相似度排序，取前 `MAX_CANDIDATES_PER_SONG = 3`。
  3. 对每个候选 `amll-lyrics-get({ platform, id })`；失败的候选记录错误并继续下一候选（同类 429 则直接中止整批）；成功且非空原文入结果并去重。
  4. 单曲结束（有候选或无结果/失败）→ 进度回调；继续队列。
- 限速：请求起点间隔 200 ms（约 ≤5 req/s，远低于上游平均 50 req/s/IP），同一时刻 ≤1 个在途。
- 429：立即停止整批（保留已完成结果），未执行歌曲标 `rate-limited`/待重试，顶部提示「API 已限流，已中止；请稍后手动重试」；不自动重试、不排队重试。
- 超时/网络/HTTP 错误：该请求失败，不重试；有候选失败的歌曲标失败原因，继续下一首（429 除外）。
- 取消：顶部「中止」或关闭浮窗调用 `amll-lyrics-cancel`（主进程 AbortController 集合）；在途结果丢弃，未开始歌曲标 `aborted`。
- 可测性：控制器为纯函数 + 注入 `sleep`/`now`/API 依赖，便于单测（fake timers）。

### 3.3 选择歌曲 → 获取的行为细节

- 选择只发生在 4a；进入 4b 后左侧行固定为进入时已选歌曲的快照顺序；若用户回 4a 改选，再回 4b 时新加入歌曲行状态为未获取，已移除歌曲的行与结果丢弃（已写入曲库/已保存的状态随行保留在内存直至关闭窗口）。
- 只有 4b 的「开始获取」/「重试」会触发 IPC；切到别的浮窗/关闭浮窗不能发起新请求，且会中止现有队列。
- 不把任何候选原文放进侧车位，除非用户在 4b 明确点「保存原始文本到侧车位」并确认。

### 3.4 写入曲库（私有格式）

- 复用现有入库路径：按 `TestSection.applyToLibrary` 的做法，把转换好的 `.fia` 包装为 `LyricsDraft { songId, kind:'import', fia, lines, chars:0, refined:false }`，`saveLyricsDraft` 后 `acceptLyricsDraft(draft)`；若现有实现会遗留草稿，则在成功写库后删除该一次性草稿（保持 `LocalMusic` 的现有字段与事件刷新语义）。
- 失败原因原样提示：`not-local` / `empty` / `unreadable` / 写库异常（用 `errorText` 包装）。
- 写库只更新该歌曲的 `.fia` 歌词字段，不写文件、不改音频标签；播放中的同曲歌词通过现有 `LOCAL_MUSIC_UPDATED_EVENT` 刷新。
- 预览解析失败（无有效时间行/空文本）禁止入库并显示错误。

### 3.5 保存原始文本到侧车位

- 仅保存选定候选的**原始 TTML**（`raw`），文件名与位置：与音频同目录、`<音频基名>.ttml`（基名按现有 `getSidecarLyricBasePath` 规则；若与该目录既有侧车命名约定优先形式不同，以现有 resolver 可识别为准）。
- 写入前弹确认框：展示歌曲、目标路径、是否已存在同名文件（覆盖确认）；若目录中已有更高优先级的其他格式侧车（影响播放/扫描实际采用的侧车），在确认框里提示。
- 写入方式优先复用渲染层已有的目录句柄（`dirHandle.getFileHandle(name,{create:true})` + `createWritable`，从歌曲所属导入根目录解析；失败/无权限时提示失败，不静默降级到任意路径）。若现有句柄层不可写，再新增受限 IPC 让主进程写，但路径必须由歌曲的既有相对位置派生并校验扩展名 `.ttml`。
- 写入成功后触发该歌曲所在文件夹的 `resyncFolder`（或现有侧车重读/元数据重建入口），让 `localSidecarLyricsContent` 等镜像更新；不自动写入曲库歌词字段、不覆盖曲库里的 `localLyricsContent`（两者是不同来源）。
- 若同名文件已存在必须用户确认覆盖；不删任何文件。
- 契约同步见 §2.2（约束 5 例外与 release-contract）。

## 4. 状态与数据流

`useAmllSourceStore`（会话期，不持久化、不写 localStorage/IDB）大致形状：

```
tab: 'select' | 'fetch'
query: string
playlistId: string | null          // null = 全部歌曲
selectedSongIds: string[]          // 按选歌表顺序
snapshotRows: { songId, title, artist, album }[]   // 进入 fetch tab 时的快照
rows: Record<songId, {
  status: 'idle'|'queued'|'searching'|'fetching'|'ready'|'empty'|'failed'|'rate-limited'|'aborted'
  error?: string
  candidates: { key, sourceLabel, platform, platformId, meta, raw, parsed?: { fia, lines }, written?: boolean, sidecarSaved?: boolean }[]
}>
active: { songId, candidateKey } | null
run: { active: boolean, done: number, total: number, requests: number, message?: string }
```

- 候选原文只在这份内存 store 中；窗口卸载 `reset()`。
- 表格数据来源：`getLocalSongs()`（或等价只读本地歌曲列表）+ `getLocalPlaylists()`；歌单成员用现有歌单服务解析，保持与曲库当前状态一致（窗口打开时读一次，重开重读）。
- 事件：写库成功 dispatch 现有本地音乐更新事件（沿用 `acceptLyricsDraft`/`saveLocalSong` 已有行为），不新造事件协议。

## 5. 文案（i18n）

- 三语同步新增（`zh-CN.ts`、`en.ts`、`in.ts`；繁中由构建从简中投影，不手写）：工作台标题、四张卡片标题/说明、返回按钮、选择歌曲 tab 搜索占位/歌单下拉默认项/表格表头/全选/已选计数/下一步、获取与预览 tab 状态条/开始获取/中止/逐字稿N/无结果/获取失败/限流中止/已中止/手动重试/新逐字稿/写入曲库/保存原始文本到侧车位/确认覆盖曲库歌词/确认覆盖侧车/成功与失败提示、批量导出占位文案。
- 迁移旧键：Lattice、设置歌词页、命令面板不再使用的旧入口标题键如无引用一并清理（保留仍有深度链接用途的键）。
- 按现有 i18n 契约测试补全。

## 6. 测试与验收

单测（相关文件，不全量）：

- `test/unit/amll/`：
  - `amllApi`/批量控制器：假时钟下限速间隔、候选截断排序、去重、429 中止整批不重试、超时/网络失败不重试但继续下一首、取消后状态、进度计数；注入 fake API（不真的联网）。
  - `amllLyricsImport`：合法 TTML（逐字/逐行）→ `.fia` 往返；非法/空/无时间行解析失败；来源元数据正确。
  - `amllClient`（主进程）：超时/429/超大响应/错误主机拒绝/取消映射的归一类（mock fetch）。
- store 行为：选歌/搜索/歌单切换/勾选/切 tab 快照/写库标记/侧车标记/reset。
- 入口与导航：命令面板契约测试（`lyrics-open` 改为打开 hub；深链保留）、浮层 id 注册、卡片跳转动作；测试文件按现有 `test/unit/lyrics-workspace/` 结构补充/更新。
- 回归：现有 `lyricsWorkspace` 相关测试、`TranslationLibraryList` 等；
- 门：`npm run typecheck`、相关 vitest、`npm run dedicatus`、`node tools/check-offline.mjs --summary`（0）。

手动验收（开发窗 Electron，联网场景只在此手动验证）：

1. 三处入口（Lattice 右栏、设置歌词页、命令面板/控制条槽位）都只出现单个「歌词工作台」入口 → 打开 hub → 四张卡片分别进入对应浮窗并可返回。
2. AMLL 浮窗：搜索本曲库、切换歌单、全选/取消、选择多首 → 进入获取页 → 开始获取：进度更新、可中止；mock 429 时整批停止并提示；关闭浮窗后无网络请求、无内存候选残留（DevTools 观察）。
3. 候选 `逐字稿1/2/…` 点击后右侧按 TestSection 风格正确预览；无效 TTML 显示错误且写入禁用。
4. 写入曲库：确认覆盖提示生效，成功后播放页歌词刷新、重开应用仍在（`localLyricsContent` 持久化），无草稿残留。
5. 侧车保存：确认框显示路径；写出 `<基名>.ttml`；resync 后歌曲外挂歌词镜像更新、设置/侧车优先级行为符合预期；已有同名文件时需确认才覆盖。
6. 批量导出卡片可进入占位浮窗；旧批量导出入口未被破坏。

## 7. 分期与交付

| 阶段 | 内容 | 预估 |
|---|---|---|
| M1 | 浮层 id、`lyrics-hub` 卡片导航、批量导出占位窗、入口统一（Lattice/设置/命令面板/槽位）、i18n 与命令测试更新 | 0.5–1 d |
| M2 | `electron/amllClient.cjs` + preload + 主进程注册 + 契约例外/离线检查/IPC 登记 + 单测 | 1 d |
| M3 | `useAmllSourceStore`、选歌 tab（搜索/歌单/表格/勾选）、批量控制器（限速/进度/中止/429）与单测 | 1.5–2 d |
| M4 | 获取与预览 tab（候选链接/预览/写入曲库/侧车保存/resync）+ 单测与手动验收 | 1.5–2 d |

交付纪律：每次改动一个主题、>15 文件先拆；提交按 M1–M4 拆开；不跑全量测试，只跑相关测试 + typecheck + dedicatus + 离线检查；报完成贴原始输出；UI 改动给截图。

实施记录（2026-12-25）：

- M1–M4 已落地：卡片导航与批量导出占位、三处入口统一、AMLL 主进程受控客户端与三个第一方 IPC、限速批量控制器、选歌与获取预览两页、曲库 `.fia` 写入与 `.ttml` 侧车确认保存。批量导出占位已由后续计划 `plans/lyrics-batch-export.md` 替换为实装。
- 验证：`typecheck`、相关单测（`test/unit/amll`、`test/unit/electron/amllClient.test.ts`、歌词/命令/浮层/i18n 回归）、`node dev/dedicatus/cli.mjs`、`node tools/check-offline.mjs --summary` 均通过。
- 未做 UI 交互验收：按仓库规范未在应用界面上自动点击；联网路径只用注入 fake API 的单测覆盖，真实 `api.amll.dev` 手动验收待在开发窗确认。

用户反馈修复（2026-12-26）：

- AMLL 取原文响应按真实 API 改为解析 JSON 信封（`status`、`data.lyrics`），空/畸形/非 200 响应归一为 `invalid-response`，不再把 JSON 整包交给 TTML 解析器刷屏。
- 歌词工作台 hub 的四张卡片在 `FloatingPanelFrame` 玻璃开启时使用半透明渐变、内侧高光与图标玻璃底，避免不透明 `--st-card` 挡住液态玻璃。
- AMLL 选歌表新增「当前歌词状态」列：复用元数据工作台的 `lyricsStateOf` 与共享 `LyricsStateIcons`（库/内嵌/侧车三态），三语同步。
- 回归：`amllClient.test.ts`（12）、`amll/*`、`metadataWorkspace.test.ts`、`lyricsWorkspaceHubNavigation.test.ts` 共 8 文件 / 95 测试通过；`tsc --noEmit`、dedicatus 通过。

用户反馈修复（2026-12-26 第二轮）：

- AMLL 选歌表与获取预览页队列的表头改为不透明 sticky（`border-separate` + 单元格分隔线），滚动时不再与歌曲行透叠。
- 获取与预览页底部增加「转为简体中文」复选框：仅对 TTML 文本节点/CDATA 逐字繁转简（复用 OpenCC `t → cn` 单字转换，不做地区词汇替换，标签/属性/时间轴不变）；勾选后预览即时显示简体并在预览标题旁标「已转换为简体」，写入曲库与保存侧车按勾选状态输出。
- 回归：新增 `chineseScript.test.ts` 与 store 简化写入/侧车用例；`test/unit/amll` 6 文件 / 39 测试、`tsc --noEmit`、dedicatus 通过。

## 8. 风险与待确认

- **契约先改后写代码**：网络出站（api.amll.dev）与写侧车文件都是现有五条约束的显式例外，`AGENTS.md`、`release-contract.md`、离线检查、dedicatus 登记必须在同一提交里闭环；否则门会红。
- **API 稳定性与限流**：公共 API 可能改动/收紧；所有错误按可重试（用户手动）不可自动重试处理，响应大小与超时设硬上限；接口路径与参数在实施时按上游客户端复核。
- **TTML 质量差异**：AMLL 歌词可能有逐字、逐行、多语言、空行等情况；解析失败必须安全降级为只读提示并可仍允许保存原始侧车（保存原始文本不依赖解析成功）。
- **用户鉴伪**：多候选需要用户自行甄别，界面必须把来源元数据与预览清晰摆出；不自动帮选、不自动入库。
- **写侧车权限**：目录句柄可能缺失或只读；失败要清楚提示，不能悄悄写到别处。
- **默认值待拍板**（先按此实施，若不同意可调）：限速 5 req/s（200 ms 间隔）、每歌最多取 3 个候选、单请求超时 8 s、搜索 pageSize 50、侧车固定 `.ttml`、批量导出占位窗。
