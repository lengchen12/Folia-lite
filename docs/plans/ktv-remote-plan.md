# 局域网 KTV 场景改进策划书：大屏唱、手机点（2026-12-22）

> 状态：**已实现（2026-12-22，`feat/ktv-remote`；2026-12-23 审计修复后合并 `dev`）**。承接 [`docs/plans/lan-remote-task-book.md`](lan-remote-task-book.md)（已实现的局域网手机遥控页，2026-12-22 提交 `7f4b4deac`）。
> 范围：主进程 LAN hub 与查询通道（`electron/`）、渲染层遥控快照与命令（`src/`）、手机页静态资源（`electron/lan-remote/`）、测试与门禁登记；`dev` 开发，`main` 只在明确说发版时动。
> 用户口径（2026-12-22）：PC 接大屏给客人唱 K；客人拿手机控制切歌（上一曲/下一曲）、从曲库搜索后播放或加入歌单、选择歌单、切换屏幕上的歌词可视化、开关人声。**手机端不需要显示歌词、大封面**。

---

## 1. 场景定义与目标

### 1.1 角色分工

| 设备 | 角色 | 显示什么 | 操作什么 |
|---|---|---|---|
| PC + 大屏 | 唱/看 | 现有播放页：歌词、可视化（全部内置样式）、封面 | 大屏不放点歌入口；PC 设置页保留开关、二维码、教程 |
| 手机（同 Wi-Fi，扫码打开 `http://<局域网IP>:32110/#t=<token>`） | 点歌台/遥控器 | 迷你播放条（小缩略图 + 歌名/歌手 + 进度/播放键）+ 四个页签 | 点歌、切歌、选歌单、切可视化、开关人声、队列整理、喜欢 |

- 手机端**不做**歌词区、**不做**大封面区；它们是大屏的职责。手机顶栏只保留 36px 左右的小缩略图与当前曲信息。
- 现有妙控窗与桌面播放页**不受影响**；本次复用同一条 `remote-control-snapshot` / `remote-control-command` 数据流。

### 1.2 一局 KTV 的典型流程

1. 主人：大屏打开应用并停在播放页 → 设置里打开「手机遥控」→ 扫二维码打开手机页（可多台手机扫同一张码）。
2. 客人 A：点「点歌」页签 → 搜索歌名/歌手 → 点结果行的「点歌」→ 歌曲排进队列末尾（toast：已点《xx》，前面还有 N 首）。
3. 客人 B：点同一个搜索结果行的「⋮」→「立即播放」切掉当前曲；或「加入歌单…」→ 选一个歌单 → 加进去。
4. 客人 C：点「歌单」页签 → 选一个歌单 →「整单点歌 / 播放全部」，或展开后点单曲。
5. 任何人：在「舞台」页签点一种可视化样式 → 大屏立即切换；点人声开关「伴奏/原唱」→ 大屏声音切到伴奏（关人声）。
6. 任何人：顶栏进度条拖动、⏮/⏯/⏭ 切歌、循环模式、❤️；「队列」页签整理顺序。

### 1.3 成功标准（改完怎么算达标）

- **点歌链路**：手机端 3 步内（搜索 → 点歌）完成点歌；搜索输入到出结果 ≤ 150 ms（本机渲染层计算，典型 20k 首曲库）；点歌后队列页与 PC 的队列在下次快照（≤ 500 ms 内）一致。
- **手机端负担**：页面不出现歌词文字与 ≥ 200px 的大封面图；不引入任何外部脚本、字体、图片或 CDN；静态文件仍只有 `index.html / app.js / app.css` 三个。
- **舞台控制**：切可视化样式/背景时大屏当前正在显示的样式即时变化（停在播放页/全屏歌词时）；人声开关有明确状态（就绪/分离中/不可用原因），不可用时按钮禁用并写明原因。
- **安全与契约**：仍只监听局域网入站（默认关闭、32110、token + 同源校验），不新增任何出网能力；`node tools/check-offline.mjs --summary` 为 0；`npm run typecheck`、相关测试、`npm run dedicatus` 全绿。
- **多手机**：3–5 台手机同时在线（现有 SSE 上限 8 连接）；某台手机操作后其余手机 ≤ 500 ms 内看到一致状态；不出现同一按钮连点导致重复入队。

### 1.4 非目标（本版明确不做）

- 不做公网/远程 KTV、账号体系、多房间、设备管理列表（token 轮换 = 踢旧设备，仍是唯一手段）。
- 不做手机端的删除/清空/移除类破坏性操作（删歌、清空队列、删歌单、移除歌单曲目、移除曲库）。队列的「下一首播 / 移到底 / 移除」沿用现有按钮，不改语义。
- 不做系统音量/应用音量控制（当前遥控快照也没有音量控制；要做得另立项，涉及 HiFi 音量域）。
- 不碰 `electron/hifi/**` 冻结区；不做 HiFi 路线的人声分离。
- 手机端搜索不接歌词搜索 worker（M3-07），只搜曲库曲目。
- 不新增依赖；不改 `productName`；不改 `electron/lan-remote/` 的部署路径、端口、二维码与教程页面结构。

---

## 2. 现状盘点（只读结论）

| 能力 | 现状位置 | 对 KTV 的可用性 |
|---|---|---|
| 局域网 hub（默认关、32110、0.0.0.0） | `electron/lanRemoteServer.cjs`：`STATIC_FILES:43`、`SIMPLE_COMMANDS:49`、`QUEUE_COMMANDS:52`、`buildPublicSnapshot:251-311`、`normalizeCommand:681-711`、路由 `:819-827`、送渲染层 `:769` | 可直接扩展；查询路由、命令白名单、快照字段都在这一处 |
| Token/二维码/教程 | 设置页现有的「手机遥控」卡片；hub 鉴权 `checkOrigin` / `checkAuth`；轮换 = 踢旧设备 | 不改 |
| 快照/SSE 与命令通道 | 主窗口每 500ms `publishRemoteControlSnapshot(buildRemoteSnapshot(...))`（`useElectronPlaybackBridge.ts:350-370`），主进程存 `latestRemoteControlSnapshot`（`main.cjs:5686-5687`）并 `notifySnapshot`；命令经 `remote-control-command` 交主窗口 `runCommand`（`useElectronPlaybackBridge.ts:396-499`） | 可直接加字段、加命令分支 |
| 快照类型 | `src/types/remoteControl.ts`（`RemoteControlSnapshot`、`RemoteControlCommand`）；`src/utils/playbackSyncBridge.ts:132-175` 生成曲目/队列字段 | 扩展类型 + 生成器 |
| 封面代理 | 快照 `coverUrl` 由 hub 拼 `/api/cover?key=<trackKey>&t=<token>`（`lanRemoteServer.cjs:256-258`）；渲染层 `useLanRemoteCoverResponder.ts:58-116` 只查**当前曲/队列**再 `fetch` 本机封面 | 需扩到「曲库任意歌曲」才能给搜索结果/歌单缩略图 |
| 手机页 | `electron/lan-remote/index.html`（98 行）、`app.js`（731 行）、`app.css`（555 行）：状态栏、大封面、歌名、进度、播放键、歌词区、队列详情 | **需要重排**：去大封面、去歌词，加迷你播放条与四个页签 |
| 曲库搜索 | `src/library/search/searchLocalLibrary.ts`（`SEARCH_LIMITS` track 200 / total 400）；调用样例 `BravaisSearch.tsx:56-171` | 可直接复用；结果对象在渲染层已有 `LocalSong` |
| 播放命令 | `src/player/playerCommands.ts`：`playSongNow(song, queue?)`、`appendToPlayQueue(songs, { next? })`；队列构建 `buildLocalQueue(songs, undefined, catalog)` | 点歌/插播/立即播放直接用 |
| 歌单 | `src/types.ts:1593-1612`（`LocalPlaylist{ id, name, songIds, kind, builtin?, hidden?, ... }`）；`localPlaylistService.ts`（`getLocalPlaylists:397`、`addSongIdsToLocalPlaylist:569`、`LOCAL_PLAYLISTS_UPDATED_EVENT:33`）；`AddToPlaylistHost.tsx`、`GridViewOverlayHost.tsx:163` 有曲目解析口径；`useAddToPlaylistStore.ts` | 列表/详情/加歌/整单播放都可复用 |
| 可视化切换 | `src/stores/useVisualizerSettingsStore.ts`：`handleSetVisualizerMode`（:215-233，写 `localStorage visualizer_mode`）、`handleSetVisualizerBackgroundMode`（:179-184）；模式清单 `src/types/visualizerModes.ts` 的 `BUILTIN_VISUALIZER_MODES` / `BUILTIN_VISUALIZER_BACKGROUND_MODES`；标签 `getVisualizerModeLabel` | 加命令分支调用 store 即可 |
| 人声开关（伴奏/原唱） | `src/stores/useStemMixerStore.ts`：预设 `karaoke:[1,1,1,0]`、`reset:[1,1,1,1]`、`STEM_MIXER_PRESETS`、`applyStemMixerPreset` / `handleToggleStemMixer`；`src/services/stemMixer/stemMixerEngine.ts:11-17`、`stemMixerAvailability.ts:10-23`、`useStemMixer.ts:63-87` 判定 `stemMixerBlock`（`automix/hifi/external/noGpu/tooSlow`）、`stemMixerActive`；`SoundTiles.tsx` 的 K 歌磁贴是现成语义 | 可复用现有 karaoke 预设与可用性判定；**依赖可选组件 HTDemucs 权重 + GPU + Web 输出路线** |
| 门禁 | `tools/check-offline.mjs` 的 `ALLOW` 对 `electron/lan-remote/app.js` 只各允许 1 次 `fetch(` 与 1 次 `new EventSource(`（:55-56）；IPC 登记 `dev/dedicatus/ipcChannels.mjs:56-59`；`tools/check-release-layout.mjs:74` 跳过 `electron/lan-remote/` | 新请求必须走现有 `apiFetch` 单点封装；新 IPC 通道要登记 |

关键约束（改的时候不能踩）：

- **零出网**：所有手机请求都是同源 → LAN hub；不新增 `fetch`/`EventSource` 字面量（保持 ALLOW 计数 1），不加载外部资源。新增 `kind` 查询走既有 `apiFetch`。
- **默认关闭、只入站**：hub 仍只在设置开启后监听 `0.0.0.0:32110`；不监听 3000，不暴露 `dist/`，不做 UPnP/端口转发。
- **不新增依赖**；**不碰 `electron/hifi/**`**；**逐帧值不进 React state**（本次不涉及可视化逐帧渲染）。
- **`ipcMain.handle` 包装层先传 `event`**：新 IPC handler 第一个形参必须是 `event`/`_event`，并且测试要经过 `createSenderGuardedHandler` 那一层。
- 人的口径：手机端不需要歌词与大封面（本策划书 §3 按此设计）。

---

## 3. 产品设计：手机点歌台

### 3.1 信息架构（手机单页）

```
┌──────────────────────────────────┐
│ ● 已连接 · 3 台在线        [⋯]    │  状态条（沿用现有连接状态/提示条）
│ [▣] 歌名 — 歌手   ━━━━●──      │  迷你播放条：小缩略图 + 进度条(可拖) + ⏮ ⏯ ⏭
├──────────────────────────────────┤
│                                  │
│        当前页签内容区             │  点歌 / 歌单 / 队列 / 舞台
│                                  │
├──────────────────────────────────┤
│   🔍 点歌    ☰ 歌单    ▤ 队列    ✦ 舞台 │  底部四页签（固定，safe-area 适配）
└──────────────────────────────────┘
```

- **顶部迷你播放条**（常驻，不随页签切换消失）：36px 小缩略图（`/api/cover`，失败显示默认底色不做大图）、歌名（单行省略）、歌手、进度条（可拖动 seek，沿用现有）、上一曲/播放暂停/下一曲。点击歌名不做跳转，不展开大封面、不展示歌词。
- **不出现**：`#cover` 大封面（≥ 200px 的图）、`#lyricsSection` 歌词区；对应的 `buildPublicSnapshot` 字段与手机 DOM/CSS/JS 一并清理（§4.2、§4.5）。
- **底部四页签**：点歌（默认）、歌单、队列、舞台。开页默认停在「点歌」；`activeTab` 只存在手机端内存/localStorage（可选）。

### 3.2 各页签

#### 3.2.1 点歌（搜索）

- 顶部搜索框：`type="search"`、`enterkeyhint="search"`、placeholder「搜索歌名、歌手、专辑、文件夹」；输入 250ms 防抖 + 组合输入（IME）期间不发请求；输入为空时显示引导文案（「输入歌名或歌手，点「点歌」排队」）。
- 结果行：小缩略图 + 歌名（单行）+ 歌手 · 专辑（次行）；右侧有两个操作：
  - 主按钮 **「点歌」** = 加入队列末尾（`appendToPlayQueue`），KTV 默认动作；
  - 次按钮 **「⋮」** 打开操作表：**立即播放**（替换当前队列并开播）、**插播到下一首**（`next:true`）、**加入歌单…**（选歌单）。
- 结果上限 40 条；超过时显示「只显示前 40 条，输入更多关键词缩小范围」。空结果显示「没有找到匹配的歌曲」。请求失败显示「搜索失败，请重试」。
- 点击「点歌」后 toast：`已点：<歌名>（前面 N 首）`（N 来自最新快照队列位置；拿不到就只说「已加入队列」）；按钮 400ms 内禁用防连点。
- 不展示专辑/艺术家结果组（首版只列曲目，手机屏幕窄，先服务点歌）。

#### 3.2.2 歌单

- 列表行：歌单名 + `N 首`（来自快照 `playlists`）；隐藏歌单不出现；评级货架（favorite 与 1–4 星/心名货架）可看可播，但不可作为「加入歌单」的目标。
- 点一行展开该歌单（首次展开时请求 `/api/query?kind=playlist&id=...`，手机端缓存 10s）：
  - 顶部两个动作：**「整单点歌」**（全部曲目追加到队尾）、**「播放全部」**（用整单替换队列并从第一首播放）；
  - 曲目行：歌名/歌手/缩略图 + 「点歌」按钮（入队尾）。
  - 空歌单：显示「歌单是空的」，动作按钮禁用。
- 展开时若歌单很长：手机只显示前 100 首 + 「还有 N 首未显示」，但「整单点歌/播放全部」仍作用于**整单**（由渲染层解析全部曲目，不依赖手机列表）。
- 搜索页「加入歌单…」与歌单页共用同一个选择歌单的底部弹层（列表来自快照 `playlists` 的可写歌单）；选中即调用加歌命令，成功后 toast「已加入《歌单名》」。

#### 3.2.3 队列

- 沿用现有队列显示与行操作（立即播放该行、下一首播、移到底、移除）；当前曲高亮。
- 不新增「清空队列」。改动点只有：视觉适配新页签壳、迷你播放条占用顶部空间、队列数据来自同一快照。

#### 3.2.4 舞台（可视化 + 人声）

- **可视化样式**：横向可滚动的标签网格（或列表），列出全部内置样式（标签来自快照下发的本地化名称）；当前样式高亮。点一下发 `visualizer-set`；大屏（停在播放页时）立即切换。上方一行小字显示当前样式名。
- **背景**：可折叠的「背景」行，列出 `BUILTIN_VISUALIZER_BACKGROUND_MODES` 的标签；点选发 `visualizer-background-set`。
- **人声**：一个开关行「人声 / 伴奏」——含义与现有 K 歌磁贴一致：
  - 「原唱」（默认，混音全开）↔「伴奏」（应用 `karaoke` 预设：只把 vocals 增益置 0，其余鼓/贝斯/其他为 1）；
  - 开关副文案显示状态：`就绪` / `正在分离人声…`（有进度就带 %）/ 不可用原因（见 §3.3）；
  - 打开始终等价于「启用 stem mixer + 应用 karaoke 预设」；关闭等价于「应用 reset 预设」（恢复原唱全混音）。会丢弃用户手工调过的自定义 stem 增益——与现有 K 歌磁贴行为一致，本版不引入「记住自定义增益」。
- **循环模式**：沿用现有按钮（`cycle-loop-mode`）。
- **刷新**：重新拉一次快照/走现有刷新（token 轮换后旧页面会 401，需要重新扫码——保持现状，不新增设备管理）。
- 若大屏当前不在播放页：切可视化只会写入设置、在下次进入播放页时生效；手机页不做额外提示（KTV 大屏应停在播放页）。

### 3.3 手机端状态与文案（人声不可用原因）

人声开关的可用性完全按现有 `stemMixerBlock` / `stemMixerActive` 口径推导（不另造规则）；手机端只负责显示：

| 情况 | 手机显示 | 开关 |
|---|---|---|
| `stemMixerActive === false` 或 block 为 `hifi` | 「当前为 HiFi 直连输出，人声开关不可用」 | 禁用 |
| block 为 `noGpu`（或未安装 HTDemucs 权重） | 「未安装人声分离模型或缺少 GPU，人声开关不可用」 | 禁用 |
| block 为 `tooSlow` | 「当前设备人声分离过慢，已禁用」 | 禁用 |
| block 为 `automix` / `external` | 「正在自动混音/外部音源，暂不可用」 | 禁用 |
| 可用，phase 为 `waiting`/`separating` | 「正在分离人声…」(+进度) | 可点，操作后等状态 |
| 可用，phase 为 `ready` 或 `on` | 「就绪」；开=伴奏，关=原唱 | 可用 |
| phase 为 `failed` | 「分离失败，可重试」 | 可用（重试） |

> 说明：当前 `HTDemucs` 模型是可选组件（`docs/plans/optional-assets.md`），默认安装包不带；因此默认机器上人声开关会直接落在「未安装模型/缺 GPU」的禁用态。这是预期行为，不是故障。

---

## 4. 技术方案

### 4.1 数据流

```
手机浏览器（同 Wi-Fi，同源 http://<LAN-IP>:32110，X-Folia-Token 或 ?t=）
   │  GET /api/snapshot · /api/events(SSE) —— 状态（新增舞台/歌单字段，去掉歌词）
   │  GET /api/query?kind=search|playlist    —— 查询（新增；主进程转发渲染层应答）
   │  GET /api/cover?key=<trackKey>          —— 缩略图（已有；解析器扩到曲库）
   │  POST /api/command {type, ...}          —— 白名单命令（新增点歌/歌单/舞台命令）
   ▼
electron/lanRemoteServer.cjs（主进程，入站监听 0.0.0.0:32110，默认关）
   │  ① snapshot：读 latestRemoteControlSnapshot（主窗 500ms publish），buildPublicSnapshot 白名单脱敏
   │  ② command：normalizeCommand 校验 → mainWindow.webContents.send('remote-control-command', cmd)
   │  ③ query：sendQueryRequest → main.cjs 发 IPC('lan-remote-query-request') → 渲染层应答 IPC('lan-remote-query-reply')
   │  ④ cover：sendCoverRequest → IPC('lan-remote-cover-request') → 渲染层读本机封面 → IPC('lan-remote-cover-reply')（已有）
   ▼
主窗口渲染层（始终运行的 App 根级 hook）
   ├─ useElectronPlaybackBridge：快照构建（含新字段）+ runCommand（新命令分支）
   ├─ useLanRemoteQueryResponder（新）：searchLocalLibrary / 歌单解析
   └─ useLanRemoteCoverResponder（已有，扩展）：曲库歌曲封面应答
```

所有新能力仍由主进程发起，渲染层不直接监听网络端口；手机端拿不到除公共快照/查询结果外的内部字段。

### 4.2 LAN hub 变更（`electron/lanRemoteServer.cjs`）

#### 4.2.1 公共快照（`buildPublicSnapshot`，:251-311）

新增（继续白名单显式挑字段，不整体透传）：

```ts
playlists: Array<{ id: string; name: string; trackCount: number; writable: boolean }>   // ≤ 100 条；writable = 可作加歌目标
visualizer: {
  mode: string; backgroundMode: string;
  modes: Array<{ id: string; label: string }>;          // 全部内置样式 + 本地化标签
  backgrounds: Array<{ id: string; label: string }>;    // 全部内置背景 + 本地化标签
}
vocal: { muted: boolean; available: boolean; reason: string | null; phase: string | null; progress?: number | null }
```

- `vocal.muted`：`stemMixerActive && gains.vocals === 0`（= 正在放伴奏版）；
- `vocal.available`：`stemMixerActive && block === null`；`reason`：`block` 值或 `no-model` 等（见 §3.3 映射在渲染层定稿）；`phase`：`stemMixerStatus.phase`。
- **手机快照去掉 `lyrics`**（手机不再显示歌词）：`buildPublicSnapshot` 不再拷贝 `raw.lyrics`；同时手机端删掉歌词渲染代码。**主窗口 → 妙控窗的 `remote-control-snapshot`（`main.cjs:3300`）保持原样不动**，只改 LAN hub 的公共快照裁剪。
- 附带收益：SSE 每次推送体积下降（歌词正文不再发给手机）；仍受 250ms 节流。
- 现有字段（`hasTrack/title/artist/coverUrl/currentTime/duration/playerState/...queue/queuePlayingKey/...`）全部保留；`coverUrl` 仍为同源 `/api/cover?...&t=token`。

#### 4.2.2 新查询路由

| 路由 | 参数 | 返回 | 说明 |
|---|---|---|---|
| `GET /api/query?kind=search&q=<urlencoded>` | `q` 去空白后 1–64 字符 | `{ ok:true, kind:'search', query, tracks:[{ songId, key, title, artist, album, durationMs, coverUrl }], total, truncated }` | `tracks` ≤ 40；`key = "local:<songId>"`（与 `getPlaybackSongKey` 口径一致）；`coverUrl` 由 hub 按 `key`+token 拼；失败 `{ok:false, error:'invalid'|'timeout'|'unavailable'}` + 对应 400/504/503 |
| `GET /api/query?kind=playlist&id=<id>` | 歌单 id（长度/字符白名单） | `{ ok:true, kind:'playlist', playlist:{ id, name, total, truncated, tracks:[同上结构] } }` | 曲目 ≤ 100（`truncated` 标识）；歌单不存在 → 404 `{ok:false,error:'not-found'}` |

- 两个路由都走现有 `checkOrigin` / `checkAuth` / 请求方法校验；新增独立限流（建议 10 次/秒；同一时刻只允许 1–2 个在途查询）+ 3s 应答超时（超时回 504）。
- 查询不由主进程访问数据库：hub 只做校验与 HTTP 包装，实际查询经 `sendQueryRequest`（仿 `sendCoverRequest`）转主窗口渲染层。
- 应答不携带 token（除 `coverUrl` 里既有的 `t=` 参数，与现有快照一致）。

#### 4.2.3 新命令（`normalizeCommand` 白名单扩展，:681-711）

沿用现有 `POST /api/command`、4KB body 上限、命令限流（20/s）、送渲染层 `remote-control-command`（:769）。

| 命令 `type` | 载荷 | 校验 | 语义 |
|---|---|---|---|
| `song-play` | `{ songId: string, mode?: 'queue' \| 'next' \| 'now' }`（默认 `queue`） | `songId` 1–100 字符；mode 枚举 | 点歌=入队尾；`next`=插播下一首；`now`=立即播放（替换队列为单曲） |
| `playlist-play` | `{ playlistId: string, mode: 'now' \| 'queue' }` | id 1–100；mode 枚举 | 整单播放 / 整单入队 |
| `playlist-add-songs` | `{ playlistId: string, songIds: string[] }` | 数组 1–50 条、每条 1–100 字符 | 把曲目加进歌单（只允许可写歌单） |
| `visualizer-set` | `{ mode: string }` | `^[a-z0-9-]{1,40}$`（渲染层再对 `BUILTIN_VISUALIZER_MODES` 精确校验） | 切换大屏可视化样式 |
| `visualizer-background-set` | `{ mode: string }` | 同上 | 切换可视化背景 |
| `vocal-set` | `{ on: boolean }` | 严格布尔 | `on=true` → 伴奏（关人声）；`false` → 原唱 |

- 未知 type / 类型不对 / 超长 → 400（与现有命令一致）。
- 不新增任何破坏性命令（不开放删歌/清队列/删歌单/移出歌单）。

### 4.3 主进程 ↔ 渲染层 查询通道

- **主进程 `electron/main.cjs`**（仿现有封面请求 `:1445-1471`、`:5752`）：
  - `pendingLanRemoteQueryRequests = new Map()` + `nextLanRemoteQueryRequestId`；`requestLanRemoteQueryFromMainWindow(payload)`：带 `requestId` 发 `mainWindow.webContents.send('lan-remote-query-request', { requestId, ...payload })`，2.5–3s 超时 resolve `{ok:false,error:'timeout'}`；
  - `ipcMain.on('lan-remote-query-reply', (event, payload) => ...)`：校验来源 + requestId，结算并清理；
  - `createLanRemoteHub` 时注入 `sendQueryRequest`；应用退出（`will-quit`）清理 pending（与 `clearPendingLanRemoteCoverRequests` 同处，`main.cjs:3849/:4329` 附近）；
  - 窗口重载/`did-start-navigation` 时若在途查询无法回来，按超时兜底即可。
- **`electron/preload.cjs`**（:300-308 旁）：新增 `onLanRemoteQueryRequest(callback)`、`replyLanRemoteQuery(payload)`；**暴露面保持窄**，只传请求 payload 与回执。
- **IPC 登记**：`dev/dedicatus/ipcChannels.mjs:56-59` 旁登记新通道（first-party，说明：主窗口应答局域网遥控页的查询）；如有通道快照/契约测试同步更新。
- **渲染层应答器**：新增 `src/hooks/useLanRemoteQueryResponder.ts`（与 `useLanRemoteCoverResponder.ts` 同层挂载；在 App 根部随曲库/歌单 hook 一起挂，**不依赖播放页是否打开**）。
  - 输入：`localSongs`、`localPlaylists`、`catalog`（`useLocalLibraryCatalog` 的产物）的最新引用（ref 化，避免频繁重挂事件监听）；
  - `kind:'search'`：调 `searchLocalLibrary({ songs, catalog, query, mode:'all'?, sort:'default' })` — 只取 `.tracks`（`lyricsMatches` 不传，**不触发歌词搜索 worker**），`slice(0, 40)`；把每条 `SearchTrackResult.song` 转公共行（`key: local:<song.id>`、标题/歌手/专辑/时长，复用 `getSongArtistLabel` 等既有标签函数；缺字段留空字符串）；
  - `kind:'playlist'`：按 id 在 `localPlaylists` 找歌单（隐藏歌单不返回），按 `songIds` 顺序在 `songs` 映射里解析曲目（与 `GridViewOverlayHost.tsx:163` 的 canonical/有效 id 过滤口径一致），截断 100 条并给出 `total`；
  - reply 结构只含 `{ requestId, ...结果 }`，不塞内部字段（不把完整 LocalSong/文件句柄/歌词发出去）。
- **封面应答扩展**（`src/hooks/useLanRemoteCoverResponder.ts:58-72`）：`resolveLanRemoteCoverUrlForTrack(trackKey)` 当前只查 `selectDisplaySong` / `playQueue` / `currentSong`；增加回退：`trackKey` 形如 `local:<songId>` 时在曲库 `localSongs` 找该曲 → `buildLocalQueue([song], undefined, catalog)[0]` → `resolvePlaybackSongCoverUrl`；仍走 `isAllowedLanRemoteCoverUrl`（:44-56）白名单与 512KB 上限，不放开任意 URL。

### 4.4 渲染层命令分支（`useElectronPlaybackBridge.ts:396-499` 的 `runCommand`）

在队列命令过滤之前处理（这些不是 `queue-*` 命令）：

- `song-play`：在最新 `localSongs` 找 `songId`；未找到则忽略。`queue = buildLocalQueue([song], undefined, catalog)`（`SongResult[]`）。
  - `queue`（默认）→ `appendToPlayQueue(queue)`；`next` → `appendToPlayQueue(queue, { next: true })`；`now` → 先 `playSongNow(queue[0], queue)`（`playerCommands.ts`）。返回 `false` 时记一条 warn，不影响其余命令。
- `playlist-play`：在 `localPlaylists` 找歌单（隐藏/不存在 → 忽略）；把 `songIds` 解析为曲目（规范 id 映射同 `buildCanonicalLocalSongIdIndex` / `AddToPlaylistHost.tsx:81-90`），按歌单顺序 `buildLocalQueue(songs, undefined, catalog)`；`now` → `playSongNow(queue[0], queue)`；`queue` → `appendToPlayQueue(queue)`；空歌单忽略。
- `playlist-add-songs`：目标歌单必须存在、非 favorite、非 hidden、且 `writable`；`songIds` 过滤成有效曲目后，按桌面同一规则换算 canonical id 调 `addSongIdsToLocalPlaylist(playlistId, ids)`（`localPlaylistService.ts:569`），随后 `loadLocalPlaylists()` 刷新，快照里的 `playlists[].trackCount` 与手机歌单查询下次即更新；失败只记日志，不改状态。
- `visualizer-set`：`BUILTIN_VISUALIZER_MODES` 包含 `mode` 才调用 `useVisualizerSettingsStore.getState().handleSetVisualizerMode(mode, { notify: false })`（不弹 PC 端 toast，避免 KTV 现场反复弹）；背景同理走 `handleSetVisualizerBackgroundMode(mode)`。
- `vocal-set`：先按 `stemMixerActive` / `stemMixerBlock` 判定可用；不可用直接忽略。`on=true`：若未启用先 `toggleStemMixer(true)`，再 `applyStemMixerPreset('karaoke')`；`on=false`：`applyStemMixerPreset('reset')`。与 `SoundTiles.tsx` 的 K 歌磁贴同一语义；不新增 store 字段、不碰引擎/冻结区。
- **快照构建扩展**（`useElectronPlaybackBridge.ts:207` 的 `buildRemoteSnapshot` + `src/utils/playbackSyncBridge.ts`）：
  - 新增 `playlists`（`id/name/trackCount/writable`，≤100）、`visualizer`（当前 mode/backgroundMode + 模式与标签列表；标签在渲染层用现有 i18n 的 `getVisualizerModeLabel` 生成一次缓存）、`vocal`（muted/available/reason/phase/progress）；
  - 现有 `includeLyrics` 选项保留给妙控窗使用；**LAN hub 的公共快照自行裁掉 lyrics**（见 §4.2.1），渲染层快照不需要删字段；
  - 生成函数尽量保持纯函数，便于 `test/unit/playbackSyncBridge.test.ts` 直接断言。

### 4.5 手机页改造（`electron/lan-remote/`）

保持三文件、零外部资源、零框架、纯原生 JS：

- **`index.html`**：删除大封面与歌词区 DOM；加入迷你播放条（缩略图 `img` + 标题/歌手 + 进度 `input[type=range]` + 三个播放键）、页签内容容器（4 个 section）、底部 tab 栏、底部弹层（歌单选择/操作表）。保留现有 `viewport`、`theme-color`、safe-area、现有状态条与 toast 容器。
- **`app.js`**：
  - 状态：`{ snapshot, tab, search:{query, results, loading, error, seq}, expandedPlaylistId, playlistTracks:Map, sheet }`；
  - 网络：沿用唯一 `apiFetch(path, opts)`（唯一 `fetch(` 字面量，保持 `tools/check-offline.mjs` ALLOW 计数 1）与唯一 `new EventSource('/api/events?...')`（计数 1）；查询走上表路由；命令走 `POST /api/command`；
  - 防抖与过期丢弃：搜索 250ms 防抖 + 请求序号（旧响应丢弃）；IME `compositionstart/end` 期间不触发；
  - SSE 更新：只 patch 数值/列表区域，不整页重建（保持搜索框焦点与光标）；`onerror` 走现有轮询回退；
  - 交互锁：命令按钮点击后 400ms 禁用，避免连点重复入队；失败（HTTP 非 2xx / 429）显示 toast「操作太频繁」等；
  - 队列、进度拖动、循环、喜欢沿用现有实现，仅挪到新布局；
  - 删除歌词渲染与歌词滚动相关代码（`#lyricsSection` 一系）。
- **`app.css`**：底部固定 tab 栏（`padding-bottom: env(safe-area-inset-bottom)`）、44px 最小触控高度、迷你播放条紧凑排版、搜索框固定不随结果滚动（sticky）、横向滚动样式标签；去掉大封面与歌词样式；手机竖屏优先，兼容横屏；暗色高对比（KTV 环境）。
- **体积/预算**：静态文件仍 3 个、无新增文件；`app.js` 去歌词加功能后控制在 ~40 KB 未压缩以内；首屏仅 3 个同源静态请求。

### 4.6 门禁、登记与文档

- `tools/check-offline.mjs`：**不改 ALLOW**（手机新增请求全走既有 `apiFetch`/`EventSource`，无新增字面量；如果实现时不得不多一处字面量，则必须同步 ALLOW 并补理由，并在报告里写明）；`node tools/check-offline.mjs --summary` 必须 0。
- `tools/check-release-layout.mjs:74` 已跳过 `electron/lan-remote/`，不新增文件则不动；`docs/plans/release-contract.md` 的 I2 例外文字补一句「hub 的查询/命令白名单可扩展，仍只入站、同源 token 鉴权」（不改任何断言常量）。
- `dev/dedicatus/ipcChannels.mjs`：登记 `lan-remote-query-request`（如扫描要求）与 `lan-remote-query-reply`（与已有 `lan-remote-cover-reply` 同格式），写清理由；`npm run dedicatus` 通过。
- i18n：PC 端如有新 toast/错误文案，加 `src/i18n/locales/{zh-CN,en,in}.ts` 三份；手机端文案照现有 app.js 风格中文硬编码（本版不引入手机端多语言）；可视化模式/背景名称**不在手机端复制中文表**，由渲染层用既有 i18n 经快照下发。
- 文档：本策划书 + 更新 `docs/README.md` 索引；`docs/plans/lan-remote-task-book.md` 顶部加一行指向本策划书（扩展线）。

---

## 5. 分期与交付切片

每个切片 ≤ 15 个文件，一个主题；每片完成都要 `npm run typecheck` + 相关测试 + `npm run dedicatus`，碰 UI 时在真实浏览器/手机上开窗看一眼。

| 期 | 主题 | 内容 | 验收口径 |
|---|---|---|---|
| **P1** | 舞台控制 + 手机壳重排 | 快照扩展（`visualizer`/`vocal`/`playlists` 可先只读）；`visualizer-set`/`visualizer-background-set`/`vocal-set` 命令与 runCommand 分支；手机页去大封面/歌词、加迷你播放条 + 四页签壳、舞台页签；公共快照去 lyrics | 手机端切样式/背景大屏即时变；人声开关在可用/不可用情况下行为与文案正确；手机不再显示歌词与大封面 |
| **P2** | 点歌（搜索 + 播放） | 查询通道（main/preload/ responder `kind:'search'`）+ `/api/query`；`song-play` 命令；封面应答扩到曲库；手机「点歌」页签 + 操作表「立即播放/插播」 | 搜索→点歌/立即播放/插播全链路；多手机状态一致；搜索延迟达标；离线检查 0 |
| **P3** | 歌单 | `/api/query?kind=playlist`；`playlist-play`、`playlist-add-songs`；手机「歌单」页签 + 「加入歌单…」底部弹层 | 整单点歌/播放全部/单曲点歌；加歌后 PC 歌单立即可见；不可写歌单不可选；空歌单处理 |
| **P4** | 打磨与验收 | 多手机并发与限流；iOS Safari / Android Chrome 实机；token 轮换后旧连接踢出验证；文案与空态；性能数据；文档收尾 | 下方 §6 全套验收矩阵通过 |

---

## 6. 测试与验收

### 6.1 自动化测试（相关文件，不跑全量）

| 文件 | 要覆盖什么 |
|---|---|
| `test/unit/electron/lanRemoteServer.test.ts`（扩展） | 新命令白名单与参数校验（未知类型/坏 mode/超长 songIds → 400）；`/api/query` 鉴权、限流、超时、正常/异常返回；公共快照白名单：含新字段、**不含 `lyrics`**、不泄露内部字段；静态文件仍 3 个 |
| `test/unit/hooks/lanRemoteCoverResponder.test.ts`（扩展） | `local:<id>` 回退曲库解析；非白名单 URL 仍拒绝；512KB 上限不变 |
| **新** `test/unit/hooks/lanRemoteQueryResponder.test.ts` | 搜索只取 tracks、截断 40、空 query 处理、结果行字段齐全；歌单解析顺序、缺失 id 过滤、截断 100 与 total；reply 结构最小化 |
| `test/unit/playbackSyncBridge.test.ts`（扩展） | 快照新增 `visualizer`/`vocal`/`playlists` 字段的纯函数行为（可用性、muted 判定、标签列表来源） |
| **新** `test/unit/remote/lanRemoteCommands.test.ts`（或并入现有 remote 测试） | runCommand 新分支：点歌三种模式调用 `playSongNow`/`appendToPlayQueue`（mock `playerCommands` 与 stores）；歌单整单解析与播放；加歌走 `addSongIdsToLocalPlaylist` 并刷新；可视化白名单校验；人声在 block 下 no-op、可用时调 karaoke/reset 预设 |
| `test/unit/settings/lanRemoteSettingsPage.test.ts` | 无需改动（设置页不动）；确认仍过 |

- 遵守纪律：**不随手跑全量 `npm run test`**；只跑上述相关文件。测试里 mock 掉 IPC / store；涉及 `ipcMain.handle` 的必须经过 `createSenderGuardedHandler` 包装层（repo 规则）。

### 6.2 手动验收矩阵（同一 Wi-Fi，1 台 PC + 至少 2 台手机：iOS Safari、Android Chrome）

1. 设置页打开手机遥控 → 大屏二维码 → 两台手机分别扫码打开；旧手机页若缓存旧 JS，强刷后加载新页。
2. 手机首页不出现歌词与大封面；顶栏迷你播放条显示当前曲/缩略图/进度且随大屏切歌更新。
3. 搜索：输入歌手/歌名 → 结果 ≤ 40 条；点「点歌」→ toast + 队列页出现该曲在末尾；「立即播放」→ 大屏立刻切歌；「插播到下一首」→ 队列第二位。连点按钮不重复入队。
4. 歌单：歌单页签列出全部（不含隐藏）；展开看到曲目；「整单点歌」把全部追进队列；「播放全部」替换队列并开播；空歌单禁用；搜索页「加入歌单…」加歌后 PC 歌单页立即可见。
5. 舞台：点另一个可视化样式 → 停在播放页的大屏立即切换；背景同理；另一台手机高亮同步。若大屏不在播放页，设置仍写入，进入播放页生效。
6. 人声：默认（无模型/无 GPU 或 HiFi 路线）开关禁用且文案正确；有 HTDemucs + GPU + Web 路线时，切到伴奏（人声消失、其余声部保留），切回原唱恢复；分离过程中显示「正在分离人声…」，期间连点不崩；失败可重试。
7. 队列：现有行操作（下一首播/移到底/移除）正常；不做清空。
8. 多手机并发：A 点歌同时 B 搜歌/切可视化；无串状态、无重复项；命令超过限流返回 429 时手机有提示且不破坏状态。
9. 安全：未带 token 的请求 401；跨源 Origin 被拒；轮换二维码后旧手机命令被拒、刷新/重扫恢复；关闭遥控开关或退出应用后端口释放。
10. 门禁：`node tools/check-offline.mjs --summary` → 0；`npm run typecheck`；`npm run dedicatus`；相关测试全部通过。
11. 性能抽查：典型曲库（≥ 1 万首）下搜索往返（手机发出到渲染）≤ 150 ms，HTTP 响应 ≤ 20 KB；SSE 快照体积明显小于改造前（无歌词）。

---

## 7. 风险、取舍与待确认

| 项 | 事实/权衡 | 本策划书建议 |
|---|---|---|
| 人声开关依赖 | 仅 `stemMixerActive && block===null` 可用：需要可选组件 HTDemucs 权重 + GPU + **Web 输出路线**；HiFi 路线固定 block，`electron/hifi/**` 冻结不能为其加分离 | 接受：手机页禁用并写明原因；KTV 要关人声就用 Web 路线 + 装模型。如未来要 HiFi 人声分离，另立项 |
| 伴奏预设会重置自定义 stem 增益 | 现有 K 歌磁贴语义是 karaoke/reset 二态预设，不记住用户手工混音 | 保持与桌面一致；后续若要「保留自定义增益」再改 |
| 手机页去歌词/大封面 | 按用户指示；公共快照去掉 lyrics 可以减小推送，但手机原本滚动歌词的能力消失 | 执行；若之后想「手机可选看歌词」，另开一个只在手机端展开的文本面板，不放进本次 |
| 搜索走渲染层查询 | 主权在渲染层（曲库在记忆里）；主窗口若挂起/重载，在途查询 3s 超时返回 504 | 超时 + 错误 toast；主窗口永远在运行（LAN hub 只在设置开启时监听） |
| 大曲库搜索耗时 | `searchLocalLibrary` 为全量过滤；40 条截断在查询 resp 里做，但 library 过滤本身仍扫全曲库 | 上线前用 1–2 万首曲库实测；若不达标再考虑 worker/索引（不在本版） |
| 多手机并发 | 现有 SSE 上限 8、命令限流 20/s、快照节流 250ms；查询再加独立限流 10/s、在途 1–2 | 保持现有上限；KTV 3–5 台手机足够；更多设备另评估 |
| token 轮换踢旧设备 | 现有轮换会换 token；旧手机 SSE 连接是否立即关闭需在实现时确认（若未关闭则补断开逻辑） | 作为 P4 必测项 |
| iOS Safari 后台/缓存 | SSE 回前台重连、旧 JS 缓存、100vh/safe-area | 沿用现有重连/轮询回退；给静态资源核对缓存头，避免轮换后手机仍跑旧页 |
| 手机端只显示中文 | 现有 app.js 文案为中文，手机端不引入 i18n 框架 | 保持；后续要多语言再统一 |

**按默认执行、除非用户另说：** ① 手机端按「点歌=入队尾、立即播放=替换队列」的语义；② 歌单「整单点歌/播放全部」都可；③ 人声只走现有 karaoke 预设二态；④ 不做手机端歌词与大封面、不做破坏性操作、不做音量控制；⑤ 手机页继续中文。

---

## 8. 文件影响清单（预估）

| 文件 | 改动 |
|---|---|
| `electron/lanRemoteServer.cjs` | 公共快照新字段、去 lyrics；`/api/query` 路由与限流/超时；新命令白名单与校验；`sendQueryRequest` 注入 |
| `electron/main.cjs` | 查询请求/回执 pending 通道（仿封面）；hub 注入；退出清理 |
| `electron/preload.cjs` | `onLanRemoteQueryRequest` / `replyLanRemoteQuery` |
| `electron/lan-remote/index.html` | 去大封面/歌词区；迷你播放条 + 四页签 + 弹层容器 |
| `electron/lan-remote/app.js` | 页签状态与渲染、搜索防抖/序号、查询/命令调用、SSE 增量渲染、按钮防连点；删歌词逻辑 |
| `electron/lan-remote/app.css` | 新布局（tab 栏、迷你播放条、sticky 搜索框、安全区、44px 触控）；删大封面/歌词样式 |
| `src/types/remoteControl.ts` | 快照新字段、命令联合新增项 |
| `src/types/lanRemote.ts` | 查询/回执 IPC 类型（如有类型定义集中处） |
| `src/utils/playbackSyncBridge.ts` | 快照纯函数新增 `visualizer`/`vocal`/`playlists` 输入与输出 |
| `src/components/app/playback/bridges/useElectronPlaybackBridge.ts` | `buildRemoteSnapshot` 新字段、`runCommand` 新命令分支 |
| `src/hooks/useLanRemoteQueryResponder.ts`（新） | 查询应答（搜索/歌单）+ 曲库/歌单/catalog 最新引用 |
| `src/hooks/useLanRemoteCoverResponder.ts` | 曲库 `local:<id>` 封面回退解析 |
| `src/App.tsx`（或播放桥挂载点） | 挂载查询应答器并传曲库/歌单/catalog |
| `dev/dedicatus/ipcChannels.mjs` | 登记新 IPC 通道 |
| `docs/plans/release-contract.md` | I2 例外文字补记（不改断言常量） |
| `test/unit/electron/lanRemoteServer.test.ts`、`test/unit/hooks/lanRemoteCoverResponder.test.ts`、`test/unit/playbackSyncBridge.test.ts`、`test/unit/hooks/lanRemoteQueryResponder.test.ts`（新）、`test/unit/remote/lanRemoteCommands.test.ts`（新） | 见 §6.1 |
| `docs/plans/ktv-remote-plan.md`（本文件）、`docs/README.md`、`docs/plans/lan-remote-task-book.md`（加指针） | 文档与索引 |

> 需要实现前确认的实现细节（不阻塞本策划书定稿）：查询回执的 IPC 通道最终名、`vocal.reason` 的枚举与手机端文案、`playlists` 列表是否按「非隐藏」过滤、`searchLocalLibrary` 的 mode 参数选值、查询限流具体数值——这些在 P1/P2 的 issue 里按测试钉死。

---

## 9. 实现记录（2026-12-22）

- 查询 IPC 通道：`lan-remote-query-request`（主进程 → 渲染层）与 `lan-remote-query-reply`（渲染层 → 主进程），已登记 `dev/dedicatus/ipcChannels.mjs`；主进程 2.8 s 超时、hub 侧 3 s 超时并返回 JSON 错误。
- `/api/query` 只接受 `GET`，独立限流 10 次/s/IP、最多 2 个在途查询；`kind=search` 取 `q`（1–64 字），`kind=playlist` 取 `id`（`[A-Za-z0-9:_-]{1,100}`）；搜索最多 40 首、歌单最多 100 首。
- 新增命令白名单：`song-play`（`mode: queue|next|now`）、`playlist-play`（`mode: queue|now`）、`playlist-add-songs`（1–100 个 `songIds`）、`visualizer-set`、`visualizer-background-set`、`vocal-set`。
- 快照新增 `playlists`（非隐藏、最多 100 个）、`visualizer`（内置样式与背景）、`vocal`（`available`/`muted`/`reason`/`phase`/`progress`），并移除 `lyrics`。
- 新增 `src/utils/lanRemoteLibrary.ts`、`src/hooks/useLanRemoteQueryResponder.ts`；封面应答支持曲库 `local:<id>` 回退。
- 手机页改为迷你播放条 + 四页签（点歌/歌单/队列/舞台），含搜索防抖与序号防乱序、命令防连点、SSE 增量更新与轮询回退；去掉了大封面与歌词区。
- 门禁：`tsc --noEmit` 通过；5 个相关测试文件 42/42 通过；`dedicatus` 新问题 0；`check-offline --summary` 出网 0 处。

### 9.1 审计修复（2026-12-23，合并 `dev` 前）

- `src/utils/lanRemoteLibrary.ts`：`isWritableLanRemotePlaylist` 改用 `ratingOfShelf(playlist) === null`，五个评级货架（`kind: 'favorite'`、`builtinStars: 1–4`、名字为 `♥+`）都不再列为加歌目标，与桌面 `createLibraryMutationPort.ts` 一致。
- `src/hooks/useLanRemoteQueryResponder.ts`：搜索回执 `total` 改用 `results.matchedTotal`，`truncated` 兼顾 `results.truncated` 与 40 条展示上限；超过单曲 200 条上限时不再误报总数。
- `electron/lan-remote/app.js`：人声开关按快照 `available` 决定可用性，`waiting`/`separating`/`failed` 只改提示文案；等待/分离中与失败重试时可点，与 §3.3 一致。
- 测试新增：评级货架不可写（含 1–4 星与心名）、搜索 230 条匹配时 `total=230`、`truncated=true`；相关 5 个测试文件 44/44 通过，`tsc --noEmit` 通过，`node --check electron/lan-remote/app.js` 通过。

---

## 10. 第二轮改进策划（2026-12-23）

> 状态：**已实现（2026-12-23，`dev` 工作区）**。本节承接第一版（§1–§9）；其中 10.1 手机页适配、10.3 人声开关位置与可用性、10.2 标题栏入口，覆盖 §3.2.4 / §3.3 / §4.5 中对应写法。实现时按用户追加要求把桌面音量胶囊人声开关也加入 `CapsuleVolumeBar.tsx`，手机页控制行保留同一人声开关；PIN 在关闭/重开开关后保留，重新生成连接码才轮换 PIN。

### 10.1 手机页横竖屏与华为 Pura X Max（阔折叠）适配

目标设备是 **Pura X Max**（不是外屏 1:1 的 Pura X）：

| 形态 | 屏幕 | 物理分辨率 | CSS 视口（vp，约 DPR 2.75） | 比例 | 特点 |
|---|---|---|---|---|---|
| 折叠态（外屏竖屏） | 5.4 英寸 | 1264×1848 | 459×672 | 10:14 | 比直板更宽更矮 |
| 展开态竖屏（内屏） | 7.7 英寸 | 1828×2584 | 664×939 | 14:10 | 接近平板，面积显著变大 |
| 展开态横屏（内屏） | 7.7 英寸 | 2584×1828 | 939×664 | 10:14 横放 | 主要适配目标 |

- 来源：[华为 Pura X Max 规格参数](https://consumer.huawei.com/cn/phones/pura-x-max/specs/)（屏幕尺寸/分辨率/120 Hz LTPO）、[华为开发者「阔折叠/阔直板应用开发」](https://developer.huawei.com/consumer/cn/doc/doccenter-multi-device/bpta-purax-guide)（vp 折算与三态说明：折叠态外屏宽而矮、展开态接近平板；展开态跟随传感器旋转）。vp 随系统「显示大小」设置会略有出入，只作为设计基准，真实判定一律用媒体查询，不写死机型。
- 约束：窗口会随折叠/展开、横竖屏、分屏与键盘变化；页面不重载、不丢状态（搜索词/结果、当前页签、输入焦点）。全部用 CSS 响应式（`@media` + 视口单位）实现，**不新增 JS 监听 resize 重排**、不新增文件、不新增依赖。

布局矩阵：

| 视口类 | 判定（CSS） | 布局 |
|---|---|---|
| 竖屏单列（外屏 459、展开竖屏 664、普通直板） | 默认 | 沿用现有单列：迷你播放条 + 四页签 + 面板；`.app { max-width: 560px; margin: 0 auto }` 仍居中 |
| 展开横屏（939×664） | `@media (min-width: 760px)` | `.tabs` 从底部横向四等分改为**左侧固定竖栏（约 72px，图标+文案）**；内容区在右侧，最大宽 760–820 居中（不再被 560 掐死）；迷你播放条照旧 sticky 顶部；弹层改居中对话框（`max-width: 520px`、`max-height: 80dvh`） |
| 矮横屏（阈值 **500px**，分屏/横屏窄高度） | `@media (orientation: landscape) and (max-height: 500px)` | 竖栏缩到 56px（小字/图标），迷你条压成约两行（封面 34–36px；状态条可折叠），面板内边距收紧；搜索框保持 sticky |
| 超窄/超矮保护 | `@media (max-width: 380px)`、`@media (max-height: 420px)` | 仅收边距与次要文案，不隐藏控制键 |

具体清单（对应 `electron/lan-remote/app.css`、`index.html`）：

- 安全区：容器左右 `padding-left/right: max(12px, env(safe-area-inset-left/right))`，底部 `max(14px, env(safe-area-inset-bottom))`；横屏刘海不压按钮（`index.html:5` 已有 `viewport-fit=cover`）。
- 高度：把 `100vh`（`.auth-hint`，app.css:65）与将来新增的登录页改为 `100dvh`/`min-height:100dvh`，键盘弹出不把控件顶出屏；搜索框字号 15px → **16px**（避免 iOS Safari 聚焦自动放大整个页面）；面板自身滚动，避免 body 与面板双滚动。
- 触控：所有可点目标实测高度 ≥ 44px（现 36px 的 `.icon-button` 在触控下用 padding/伪元素扩热区，或直接 44px）；横屏下 `.row-actions` 不折行；`-webkit-text-size-adjust: 100%`。
- 横屏大屏：迷你播放条的 `controls` 一行居中且保持 `⏮ ⏯ ⏭` ≥ 44px；结果/歌单行宽放宽，标题可显示更长；`.chips`（舞台页签）横向滚动或自动换行；双列可选（仅宽度 ≥ 860px 时把点歌结果改为两列，否则保持单列）。
- 登录/PIN 卡片、`.toast`、`.sheet` 同样遵守 `max-width: min(92vw, 560px)` 与安全区。

验收矩阵（Chrome DevTools 设备指标 + 至少一台真机/模拟器）：

- 尺寸：`459×672`、`664×939`、`939×664`、`939×420`、`360×800`、`390×844`；每种检查：`document.scrollingElement.scrollWidth <= window.innerWidth`（无横向滚动）、页面首屏无需双指缩放、🌐 搜索→结果→点歌/加入歌单可完成、迷你条与页签始终可点、输入框聚焦不触发缩放、键盘弹出后按钮不被遮挡、展开/折叠/旋转过程中搜索词与结果保留；
- 视觉：亮暗只走现有配色变量；横屏下页签左栏与内容不重叠；弹层不超出视口。

### 10.2 右上角「遥控器」图标入口

现状：`src/components/app/AppShell.tsx:213-234` 在自绘标题栏只画了一个 28×28 玻璃圆钮（`Wallpaper` from `lucide-react`；`h-7 w-7 rounded-full border backdrop-blur-md ...`，亮/暗两套 class），位于 `style={{ [titlebarEdge]: titlebarButtonOffset }}`（`titlebarSide` 支持左右镜像），可见性由 `showTitlebarWallpaperEntry`（`App.tsx:2196`：点击穿透时=热点激活态，否则=`isTitlebarRevealed`）控制；点击穿透的解锁钮/媒体键组几何在 `src/utils/clickThroughUnlockHotspot.ts:15-36`，主进程 `electron/main.cjs` 的 `MAIN_WINDOW_CLICK_THROUGH_UNLOCK_HOTSPOT` 是同一份坐标。

方案：

- 在同一个玻璃容器内、壁纸钮旁并排加第二个 28×28 玻璃圆钮：图标 `Smartphone`（`lucide-react`，`AppShell.tsx:4` 同行补 import），`title/aria-label = t('remote.lanRemoteEntry')`（三语：遥控器 / Remote control / Remote）；亮暗 class、hover、`click-through-interactive` 与壁纸钮共用一套，视觉完全同画风。
- 点击行为：打开设置弹窗并定位到「局域网遥控」分组（`openSettings('options', 'electron', null, 'lanRemote', null)`；`useSettingsModalStore.ts:170-177` 已支持 `initialAnchorId`，`LanRemoteGroup.tsx:12` 的 `REMOTE.id = 'lanRemote'` 即锚点；若设置弹窗的 anchor 滚动需要补一小段支持，就在打开后 scrollIntoView 一次，不改设置结构）。不直接切换开关、不弹二维码浮层——保持“入口=进设置页”，用户在那里看二维码/PIN/状态与教程。
- 显示条件：跟壁纸钮一致（`showTitlebarWallpaperEntry` 与窗口自绘时才有；壁纸模式里整个自绘栏不显示，用户仍可从设置进入）。点击穿透时两个按钮一起显示，`ClickThroughMediaControls` 仍在其左侧。
- 几何：按钮组宽度从 1×28 变 2×28+6 间距；同步更新 `clickThroughUnlockHotspot.ts` 的媒体键组右距（214/258 → +34）、解锁热点宽度（172 → +34）及 `electron/main.cjs` 镜像常量与相关单测；防止媒体键组压到窗口最小化/最大化按钮（现有注释的 176px 约束保持）。
- 命令面板不强制加入口（设置里已有）；不改 `electron/hifi/**`。

### 10.3 人声开关放到播放控制附近；自动切 Web 引擎、操作后正确回 HiFi 独占

现状缺口：

- 手机页的人声开关在「舞台」页签里（`index.html` 的舞台块；`app.js:1082-1114` `renderVocal`，`:1220-1231` 提交 `vocal-set`），离 `⏮ ⏯ ⏭` 很远。
- 渲染层 `vocal-set` 分支（`src/components/app/playback/bridges/useElectronPlaybackBridge.ts:560-579`）只改 `useStemMixerStore` 与预设，**没有走路线切换**；判定里 `enabled = stemMixerEnabled || !engineOnHifi`，HiFi 引擎开着且分轨未开时直接把命令忽略；快照把 `hifi` 当不可用原因（`src/types/remoteControl.ts:94`）。
- 已有唯一正确入口：`src/components/hifi/toggleStemMixerWithRoute.ts:13-37` 的 `toggleStemMixerWithRoute(enable)`（音效窗口、SoundTiles 的 K 歌格、命令面板都走它）。开：若 `playbackRoute==='hifi'` 先 `currentHifiRouteSwap()?.toWeb('the stem mixer was turned on')`，成功（`current` 存在）后 `handleToggleStemMixer(true)`，失败返回 `'swap-failed'`；关：`handleToggleStemMixer(false)`，若 `playbackRoute==='web' && !stemMixerForcedOn()` 则 `currentHifiRouteSwap()?.toHifi('the stem mixer was turned off')`。`toWeb` 由 `useHifiPlaybackBridge.ts:132-143` 安装：`hifiEngine.markSongForcedWeb(track.songKey)` + `moveHifiTrackToWeb(playSong, track, label)`（把当前曲按原位交给 Web 引擎，标记本曲强制 Web，避免立刻被路线判断弹回 HiFi）；`toHifi` = `moveCurrentSongBackToHifi`（把当前曲送回 HiFi）。两者都在冻结区（`useHifiPlaybackBridge.ts`、`hifiRouteTransport.ts`），**只调用、不修改**。

方案：

1. 渲染层命令语义**复用音频工作台「改造这首」里那个成熟开关**（`RemixSection.tsx:3,28` 直接复用的 `src/components/panelTab/equalizer/StemMixerSection.tsx:61-306`：总开关 `onChange`(:286-296) 调 `toggleStemMixerWithRoute(next)` 并在 `'swap-failed'` 时显示 `routeNote``ui.stemMixer.swapFailed`；预设芯片 `:68/:237` 调 `handleApplyStemMixerPreset(preset)`，`chosen` 由 `STEM_MIXER_PRESETS` 反查）。不要为新命令另写一遍逻辑：把 `StemMixerSection` 里的「设预设 + 开关 + 路线互换 + 失败提示」顺序抽成共享函数（放 `src/components/hifi/toggleStemMixerWithRoute.ts` 同目录新小模块或该文件内，绝不改冻结区），`StemMixerSection` 与手机命令都调用同一函数；`useElectronPlaybackBridge.ts` 的 `vocal-set` 只做命令 -> 该函数的薄适配（同时兼容 `SoundTiles.tsx:36-45`、命令面板的预设现状）：
   - `on === true`（手机点为「伴奏」）：先做设备能力判定（`stemMixerDeviceBlock()`：`noGpu/tooSlow/automix/external` → 拒绝并保持状态）；若已经在 Web 且分轨已开且是当前预设则无操作；否则调用 `toggleStemMixerWithRoute(true)`，返回 `'swap-failed'` 则放弃（不打开分轨、不改预设）；成功后 `handleApplyStemMixerPreset('karaoke')`（与 `SoundTiles.tsx:36-45`、`buildSettingsCommandContext.ts:276-281` 一致：先确保分轨开，再套 karaoke 预设）。
   - `on === false`（手机点回「原唱」）：`handleApplyStemMixerPreset('reset')`，并 `toggleStemMixerWithRoute(false)` 把分轨关掉；若此时在 Web 且全局 HiFi 仍开着（`!stemMixerForcedOn()` 即 `hifi.enabled`），`toggleStemMixerWithRoute(false)` 内部会调 `toHifi` 把当前曲送回 HiFi 独占（`moveCurrentSongBackToHifi`）。失败只 warn，不弹窗；快照在 500ms 内反映实际路线。
   - 注意顺序与幂等：已在 HiFi 且开关关时点伴奏 = 切 Web→开分轨→套 karaoke；点回原唱 = 重置预设→关分轨→回 HiFi。若全局 HiFi 本来关着（本来就跑 Web），点伴奏/原唱只动分轨与预设，不做路线迁移。
   - 判定 `vocal.available` 的口径同步调整（`src/utils/playbackSyncBridge.ts:99` 的 `buildRemoteVocalState` + `RemoteControlVocalState` 类型）：**`hifi` 不再是禁用原因**，只要设备能力可用（GPU/HTDemucs 权重/`stemMixerDeviceBlock()===null`）即可点，点击后由渲染层自动切 Web；`automix`/`external`/`noGpu`/`tooSlow` 仍禁用并给原因。为了手机能显示“当前输出路线/切换中”，快照 `vocal` 增加 `route: 'web' | 'hifi'`（取自 `usePlaybackStore.playbackRoute`），以及供 UI 显示的派生字段/文案（`muted` 仍表示是否处于伴奏预设；`available` 重新定义见上；`reason` 仅剩真实阻塞原因）。可选加 `switching` 布尔（`toWeb` 后到 `phase` 变化之间的窗口），不加也行——手机用现有 400ms 锁 + “正在切换/分离中”即可。
2. 手机页布局与交互（`electron/lan-remote/index.html` + `app.js` + `app.css`）：
   - 迷你播放条 `.controls` 一行中，把 `⏮ ⏯ ⏭` 后的控件重排为：`⏮ ⏯ ⏭ [人声/伴奏] [循环] [刷新]`（或把人声放在 `⏭` 右侧紧邻，样式为小号 pill/icon 按钮：`原唱` ↔ `伴奏`，`aria-pressed`）。大屏点歌控制就这一行、不用切页签。
   - 删除「舞台」页签里原有的人声开关块（保留可视化/背景切换）；`renderVocal` 改画到控制行按钮：状态 → 文案/禁用态（`!available` 用原因文案，`waiting/separating` 显示「分离中 xx%」并允许再点取消？——保持现有“等待中可点”行为，状态由快照驱动）；`vocalToggle` 事件处理器保留 `sendCommand({type:'vocal-set', on})` 与按钮锁，`renderStage` 不再负责它。
   - 若快照在命令后 500ms 仍未变成目标状态（例如 `'swap-failed'`），手机端恢复按钮状态并用现有 toast 提示「切换失败：当前没有可播放的歌曲或引擎切换失败」（服务端命令是单向的，不做逐条 ack；靠状态回读判定）。
   - Web 路由/PC 面板原有人声入口行为不变（它们已走 `toggleStemMixerWithRoute`）。
3. 验收：
   - HiFi 独占播放中（播放页）：手机点「伴奏」→ 大屏声音切换到 Web 引擎当前曲（保持进度）→ 分离就绪后伴奏生效；手机再次点回「原唱」→ 分轨关闭并回到 HiFi 独占（徽标恢复金标、`playbackRoute==='hifi'`）；在 HiFi 被禁用/无模型/GPU 的机器上按钮禁用并写明原因；
   - 切换过程不出现从头播放/静音卡死（HiFi 路线自身的拖动/独占冻结规则不动）；切歌、暂停、锁屏期间重复点不崩不重复分离；快照 `vocal.route` 500ms 内跟随变化；
   - 单测：`runCommand` 的 `vocal-set` 分支用 mock 的 `toggleStemMixerWithRoute`/store 断言调用顺序与 swap-failed 分支、`buildRemoteVocalState` 的 available/reason/route 新口径；手机端无单测，用 `node --check` + 静态断言脚本核对元素 id/事件绑定。

### 10.4 探讨：多人同时控制、PIN 连接

#### a) 多人同时扫码控制（可行性：可行，现有架构已经支持基础，低改动）

现状（第一版实现）：同一张二维码 URL 可被任意多台手机打开；hub `MAX_SSE_CLIENTS=8`（超出后 SSE 被拒绝，页面会自动回退到 2s 轮询快照）；快照 250ms 节流广播；命令限流 20/s/IP；查询限流 10/s/IP、在途 2；没有用户/权限/设备身份；所有持 token 的手机权限相同；`regenerateToken` 会 `destroySseClients()` 断开旧连接再换 token（`lanRemoteServer.cjs:1234-1237`）。

- 结论：KTV 3–8 台手机同时点歌、切歌、切可视化、开关人声**现在即可运行**；需要补的主要是并发正确性、上限与“设备在线/闲置回收”（见 10.4c），而不是新架构。
- 建议补的工程（按优先级）：
  1. **显式 `play` / `pause`**：手机播放钮当前发 `play-pause`（toggle），两台手机同时按会互相抵消。白名单已有 `play`/`pause`，手机按快照 `playerState` 决定发哪个即可（不用新命令）。
  2. **在线上限**：`MAX_SSE_CLIENTS` 8 → 16（每个 SSE 连接开销很小；超出仍走轮询回退）。在线数与闲置回收见 10.4c；不做设备列表/单独踢单/权限。
  3. **队列命令的并发校验**：`queue-*` 带 `index`，并发操作下 index 可能错位——渲染层执行前校验 `queue[index].key === command.key`（或改按 key 查找），不引入锁；队列操作保持“最后到达生效”。`song-play` 重复点同曲导致重复入队可接受（已有单机 400ms 按钮锁）；可选在 hub 侧对同 `{type,songId}` 做 300–500ms 去重。
  4. **轮换语义已成立**：token 轮换 = 踢掉所有手机（含 SSE），天然满足“更换 PIN/二维码就是清场”。
  5. 验收：3 台手机并发点歌/切歌/切样式 100 次无卡死、无重复切歌错位；同毫秒两台点播放不会一开一关（显式 play/pause 后应幂等）；9 台同时打开时第 9 台能正常操作（走轮询），16 台内 SSE 全部在线。

#### b) PIN 连接形式（可行性：可行，关键是「PIN 只换会话」而不把 PIN 当长期凭据）

目标流程：PC 设置显示「连接 PIN」与可手输的地址 `http://<ip>:32110/`；手机浏览器打开裸地址（无 `#t=` 参数）时页面显示 PIN 输入卡片；输入电脑上的 PIN → 校验通过换取**本设备的会话 token**（见 10.4c）→ 进入现有遥控界面；后续与扫码完全同一套鉴权、SSE、命令与查询链路。二维码与 PIN 两种入口并行。

- 可行性评估：不需要新依赖、不出网（仍是同源入站请求）；只改 hub 一个路由 + 静态页登录态 + 设置页展示。工作量约 0.5–1 天（含测试）。安全模型与二维码相同——PIN 只是“换取 bearer token 的第二个入口”，token 仍是 256-bit；轮换 token 时把 PIN 一起重生成并断 SSE 即可清场。
- PIN 位数（已定）：**固定 6 位**（1,000,000 组合），但**允许用户在设置页自定义这 6 位数值**（不提供 4 位选项；输入框 `maxlength=6`、`pattern=[0-9]*`、`inputmode=numeric`，允许前导 0）。启动时由 `crypto.randomInt` 生成默认值；用户改 PIN 后旧 PIN 立即失效（不影响已配对会话，除非同时点「重新生成连接码」）。轮换连接码时同时生成新 PIN 并清空全部会话。
- hub 侧设计（`electron/lanRemoteServer.cjs`）：
  - 新配置键 `lan_remote_pin`（与 `lan_remote_token` 同用现有 store）；`generatePin()` 用 `crypto.randomInt(1_000_000)` 左补零；设置页可 `setPin(pin)`（校验 6 位数字后写 store、立即生效、清失败计数）；`getStatus()` 返回 `pin`（设置页要显示）；`regenerateToken()` 同时重生成 PIN 并清空全部会话（保持“一个按钮清场”）。
  - 新路由 `POST /api/connect`（取代原 `/api/pair` 命名）：在 `handleRequest` 的路由表里与 `/api/health` 同级；仍需 Host/Origin 校验与 `Content-Type: application/json`；body ≤ `MAX_BODY_BYTES`；接受两种凭据之一：`{pin:'123456'}`（需限流）或 `X-Folia-Token: <主 token>`（二维码流程，从 `#t=` 换会话）。PIN 校验用 `crypto.timingSafeEqual`；失败计数 `connectFailures` 限流（每 IP 5 次/分钟，连续/全局失败 ≥10 次冷却 30–60s）；日志不打印 PIN；成功返回 `{ok:true, sessionToken, sessionId}`，**不返回主 token**。
  - 鉴权分两层：主 token 只用于设置页二维码 URL 的 `#t=`、`/api/connect` 握手，以及本机渲染层（`RemoteControlApp` 等原生入口不走 hub）；hub 的其余 `/api/*` 与 `/api/events` 只认会话 token。这样每台设备才是可数、可回收的单位。
- 手机页（`electron/lan-remote/`）：
  - `index.html`：把无 token 时显示的 `#authHint` 卡片改为 PIN 登录卡片（标题「输入连接 PIN」、输入框 `inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code"`、提交按钮、错误行、提示「PIN 显示在电脑的 设置 → 局域网遥控」）；仍保留“断开/令牌失效”时的回退显示，401 时回登录卡片而不是死胡同。二维码流程（URL 带 `#t=`）完全不经过登录卡片。
  - `app.js`：`start()` 发现无会话 token 时显示 PIN 卡片（裸地址）而非 `handleAuthFailure()`；提交时用现有唯一 `apiFetch('/api/connect', { method:'POST', body: JSON.stringify({ pin }) })` —— 需要让 `apiFetch` 在未登录时不附加 `?t=` / `X-Folia-Token`（保持全文件 `fetch(` 字面量仍 1 处，不改 `tools/check-offline.mjs` ALLOW 计数）；二维码流程先以临时 `X-Folia-Token: <#t=>` 调一次 `/api/connect` 并用 `history.replaceState` 洗掉 hash。成功后 `token = res.sessionToken`、存 `sessionStorage`（如 `folia_lan_token`；刷新保留、关页签/重开浏览器需重新扫码或重输 PIN）并进入原来 `start()` 的拉快照 + SSE 流程；任何 API 401 时清掉会话回 PIN 卡片。SSE 仍 `new EventSource('/api/events?t=' + encodeURIComponent(token))`。
  - 一次性改造 `app.js` 里的 `parseToken()`：仍优先 URL hash/query；空则读 `sessionStorage`。
- PC 设置页（`LanRemoteGroup.tsx` + i18n 三语 + `src/types/lanRemote.ts`）：
  - 在既有的地址选择行下加一行「连接 PIN」：大号等宽数字（如 `123 456`，带 `aria-label` 分组读法）、**可点击编辑的 6 位输入**（保存走新 IPC `lan-remote:set-pin`，`dev/dedicatus/ipcChannels.mjs` 登记）、旁边「重新生成连接码」沿用现有按钮（提示中说明会同时更新二维码与 PIN 并踢掉全部在线设备）；再加一行可复制的裸地址 `http://<address>:32110/`（不含 token，供 PIN 登录用）。
  - 教程（现有 5 步）追加两条：①没有相机/不方便扫码：打开「遥控器 / 设置 → 局域网遥控」里显示的地址，输入 PIN 连接；②同一 Wi-Fi 下若连不上，检查电脑防火墙/路由器 AP 隔离（用户要求加简单教程，不在应用内做检测、探测或提示）。
  - 类型与状态：`LanRemoteStatus` 增加 `pin?: string`、`onlineCount?: number`、`idleTimeoutMinutes?: number`（来自现有 `getLanRemoteStatus` IPC 推送）；新增 `lan-remote:set-pin` 与 `lan-remote:set-idle-timeout`（如做可选；默认 15 分钟可暂不做设置）。
- 门禁/文档：`tools/check-offline.mjs --summary` 保持 0 出网且 `app.js` 的 `fetch(` 仍 1 处；`docs/plans/release-contract.md` 的 I2 例外文字补一句「PIN 配对只交换 token，仍只入站」；`AGENTS.md` 约束 1 的局域网 hub 例外描述补充 PIN；`docs/plans/lan-remote-task-book.md` 加指针；不改端口、部署路径与静态文件数。
- 测试：`test/unit/electron/lanRemoteServer.test.ts` 增加 PIN 生成（前导零/长度）、自定义 PIN 校验与旧 PIN 失效、状态返回、`/api/connect` 成功换 sessionToken、错 PIN 401、5 次失败限流 429/冷却、主 token 换会话、会话 token 鉴权、轮换后旧会话/新 PIN 失效且 SSE 被断开；`test/unit/settings/lanRemoteSettingsPage.test.ts`（PIN 展示、编辑保存、重新生成后的刷新）；`node --check electron/lan-remote/app.js`；无新增依赖。

#### c) 在线数与闲置回收（会话 token 落地）

两种 token 的差别（已选会话 token）：

- **主 token**（设置页那个长期密钥，二维码 `#t=` 里的值）：拿到就永久有效，除非电脑上重新生成。若 `/api/connect` 直接返回主 token，所有手机共用同一把钥匙，服务端分不清 A 手机与 B 手机；“踢掉某台久不活跃设备”做不到（它重开就能用），也无法准确显示在线数（轮询/重复连接会重复计数）。
- **会话 token**（采用）：每台手机在扫码或输 PIN 时由 hub 内存新建一条会话 `{ sessionId, token, deviceId, lastActiveAt, lastSeenAt, sse? }`，返回只属于该设备的随机 token；之后所有 API/SSE 只认会话 token。好处：设备单位唯一、在线数准确、可单独回收、轮换主 token 一次清空。代价：hub 重启后内存会话清空，所有手机需要重新扫码/重输 PIN（PC 进程退出本来就断连，提示“已断开，请重新连接”即可）。

设计（`electron/lanRemoteServer.cjs`）：

- 会话表 `Map<sessionId, session>`；`deviceId` 由手机在 `sessionStorage` 保存（`crypto.randomUUID()`，每个页签/设备一个）；同 deviceId 在会话未过期时再次 `/api/connect` 沿用旧会话（续期），避免刷新页面导致在线数 +1。
- 在线数：`onlineCount` = 当前有活跃 SSE 或最近 30s 内有过请求的会话数（非历史会话总数）；设置页和手机状态行显示「在线 N」；手机可经 `/api/health` 的 `{online}` 或快照查询获得（不把心跳噪声塞进每个快照点）。
- “活跃”定义：**用户操作**（命令、查询、`/api/connect`）刷新 `lastActiveAt`；SSE 心跳与页面保持打开**不算**活跃。
- 闲置回收：默认闲置 **15 分钟**（常量，可后续做设置项）；sweeper 每 30s 扫描，删除 `now - lastActiveAt > 15min` 的会话、向该会话 SSE 推 `event: kicked` 后断开；手机收到后立即清空 `sessionStorage` 并显示「长时间未操作，已断开，请重新扫码或输入 PIN 连接」；之后任何请求 401 同处理。
- 上限保护：会话总数上限 32、SSE 上限 16；超限时先回收最久不活跃的会话，而不是直接拒绝新设备。
- 设置页：「在线 N 台」+「断开全部设备」（清会话、保留 PIN 与二维码）或「重新生成连接码」（清会话+换主 token+换 PIN）。
- 验收：两台扫码+一台 PIN 后在线 3；A 后台挂 15 分钟不发命令→被踢，在线变 2，A 页面出现已断开提示；B/C 正常；重新生成连接码后全部掉线且旧 token/旧 PIN 均 401；断开全部设备后在线 0 但原 PIN 仍可重连；同一手机刷新页面不增加在线数；SSE 16 满时第 17 台走轮询仍被计一次在线。

### 10.5 本轮实施顺序与文件影响

推荐顺序：**P0** 10.3（人声按钮 + 路由互换，复用 `toggleStemMixerWithRoute`）+ 10.1（纯 CSS 适配）→ **P1** 10.2（标题栏入口）→ 10.4b（PIN）→ 10.4a（多人幂等与上限）。每个切片单独提交、只用相关测试 + `typecheck` + `dedicatus`，不跑全量。

| 文件 | 改动 |
|---|---|
| `electron/lan-remote/app.css` | 横竖屏/阔折叠断点、左侧竖栏、矮横屏紧凑、安全区、16px 输入框、44px 触控、dvh、居中弹层 |
| `electron/lan-remote/index.html` | 人声开关移出舞台块（或改到控制行）；PIN 登录卡片；保留三文件与 CSP 内联无脚本 |
| `electron/lan-remote/app.js` | 控制行人声按钮渲染/事件/状态、显式 play/pause、PIN 登录/POST `/api/connect`/sessionStorage、401 回登录；保持唯一 `apiFetch` 与 `EventSource` |
| `electron/lanRemoteServer.cjs` | `lan_remote_pin`（可自定义）、`/api/connect` 与限流、会话 token 表与在线数、15 分钟闲置回收、status 返回 `pin/onlineCount`、`setPin`、`regenerateToken` 同步重生成 PIN 并清会话；SSE 上限 8→16；队列 index 校验（渲染层为主） |
| `electron/main.cjs` | 点击穿透热点镜像常量随标题栏入口宽度更新；`lan-remote:set-pin` 通道（登记 `ipcChannels.mjs`）；会话相关消息经既有 status 推送 |
| `src/components/app/AppShell.tsx`、`src/App.tsx` | 标题栏第二个 28×28 玻璃钮（`Smartphone`）+ `onOpenLanRemote` 打开设置 `lanRemote` 锚点；复用显示与亮暗 class |
| `src/utils/clickThroughUnlockHotspot.ts` | 双按钮宽度与新右距常量、热点宽度、单测 |
| `src/components/app/playback/bridges/useElectronPlaybackBridge.ts` | `vocal-set` 走从 `StemMixerSection` 抽出的共享「设预设+开关+路线互换」函数（内部即 `toggleStemMixerWithRoute`）；swap-failed 放弃；显式 play/pause 已存在；队列校验 |
| `src/components/panelTab/equalizer/StemMixerSection.tsx` | 抽出共享 handler 给音频工作台开关与手机命令共用（视觉不变）；不改 `electron/hifi/**` |
| `src/utils/playbackSyncBridge.ts`、`src/types/remoteControl.ts` | `buildRemoteVocalState`：`available/reason/route` 新口径（HiFi 不再禁用，仅作路线提示）；可选 `switching` |
| `src/components/modal/settings/pages/LanRemoteGroup.tsx`、`src/types/lanRemote.ts`、三语 locales | PIN 行（可编辑 6 位）/裸地址行/在线数/断开全部设备/教程、按钮文案；`remote.lanRemoteEntry`；`LanRemoteStatus.pin/onlineCount` |
| 测试 | `test/unit/electron/lanRemoteServer.test.ts`、`test/unit/settings/lanRemoteSettingsPage.test.ts`、`test/unit/playbackSyncBridge.test.ts`、`test/unit/hooks/...`（vocal 命令）、`test/unit/utils/...`（点击穿透常量）、`node --check electron/lan-remote/app.js`、`tools/check-offline.mjs --summary` |
| 文档 | 本文件 §10、`docs/README.md`（描述即可）、`docs/plans/release-contract.md`（PIN 一句）、`AGENTS.md`（例外描述）、`docs/plans/lan-remote-task-book.md`（指针） |

> 已定（2026-12-23 用户拍板）：PIN 固定 6 位且用户可在设置页自定义；使用**会话 token**；显示在线数并带闲置回收（默认 15 分钟）；人声开关复用音频工作台成熟开关（抽共享函数）；矮横屏阈值 **500px**（`(orientation: landscape) and (max-height: 500px)`），400px 以下再收次要文案。
