# 发布与升级契约（M1-15 落地计划）

> 2026-12-04 起稿，2026-12-05 定稿（范围与四个开放问题已拍板，见 §9）。
> 目标：把「打包版能用现有 data」「覆盖升级不碰数据」「以后不给破坏」写成
> 四条不变量 + 五道自动门 + 一份人工清单，然后按 §7 的顺序落地。
> 配套评估见 [`release-readiness.md`](release-readiness.md)（它记录现状与差距，本文记录方案）。
>
> **范围**：只覆盖 **Windows 桌面版**（`win-x64` 绿色 zip）。不覆盖 Docker、macOS/Linux、浏览器版；
> 这三者一律不作为发布物、不进入验收，任何为它们保留的分支都不进本契约。

## 0. 一句话

打包产物 = **应用根 + 空的 `data/`（只有占位说明）+ 空的模组目录（`data/components/models/`）**；
开发版与打包版**共用同一个 origin、同一个数据根、同一份模组目录**；
「升级」= 解压覆盖应用根，`data/` 在打包脚本、运行时、文档三处都被当成只读之外的禁区。

## 1. 四条不变量（每条都要能用一条命令验）

| 编号 | 不变量 | 为什么是硬约束 |
|---|---|---|
| I1 | **一个数据根**：用户数据只落在 `<root>/data`，开发版与打包版同构 | 用户粘一个目录就能迁移/备份；两套根 = 两套曲库，等于数据丢失 |
| I2 | **一个 origin**：渲染层永远从 `http://localhost:3000` 加载 | LocalStorage / IndexedDB / session 全部按 origin 分区；origin 一变，曲库、评级、歌词草稿全部「消失」 |
| I3 | **一份模组目录**：`<root>/data/components/models`，可整目录拷走 | 用户自备 200 MB 权重；清空数据不该逼他重新下载 |
| I4 | **覆盖升级不碰 data**：zip 里 `data/` 只有占位；运行时只删白名单子目录；`DATA_VERSION` 只升不降 | 升级是用户最容易执行、也最容易失手的动作（全选替换/解压到子目录） |

## 2. 现状证据（2026-12-04 实测）

| 事实 | 影响 | 证据 |
|---|---|---|
| dev 走 `loadURL('http://localhost:3000')`，打包走 `loadFile(dist/index.html)` | 同一个用户在两套存储里各有一半数据 | `electron/main.cjs:4230-4240`；`:3579` 的注释把差异写成常态 |
| dev 数据在 `data/dev/`，打包数据在 `data/` | 开发版里调好的曲库/评级/歌词草稿在打包版里全空 | `electron/portable.cjs:100-143`；`data/dev/session/Local Storage/leveldb` 里 669 条 `http://localhost:3000`、24 条 `:3001`、6 条 `file://`；IndexedDB 三套 `http_localhost_3000.*` / `:3001.*` / `file__0.*` |
| 模组目录 `data/dev/components/models`（dev）vs `data/components/models`（打包） | 同 I2，整目录挪过去也要改一层路径 | `electron/components/paths.cjs:13-16`；`getBundledModelsDirectory()` 在 dev 指 `<repo>/models`、打包指 `resources/models`（`main.cjs:2889-2891`） |
| electron-builder 的 `files` 只有 `dist/**`、`electron/**`、`shared/**`、`package.json` | 打包产物**没有** `data/` 占位，首次运行才由 `canWriteDataDir` 现建 | `packaging/portable/electron-builder.json` |
| 打包 zip 靠手工 `Compress-Archive release\win-unpacked\*` | 有人把跑过的目录打包，就会把 `data/` 一起发出去 | `docs/packaging.md` §打包步骤 |
| `VitePWA({ registerType: 'autoUpdate', devOptions: { enabled: true } })` 无 `ELECTRON` 开关 | 一旦打包版也走 `http://localhost:3000`，SW 会接管页面：覆盖升级后仍可能加载旧 HTML/JS | `vite.config.ts:277-299` |
| 没有 `DATA_VERSION`、没有迁移表、没有降级保护 | 新版把字段改名，旧版打开就静默丢数据 | `git grep DATA_VERSION` 无命中 |
| `README-portable.txt` 两处过时（说只读会回落 `%APPDATA%`、说 AI 是唯一出网开关） | 用户按文档做会做错 | `packaging/portable/README-portable.txt`；`main.cjs:267-277` 与 `AGENTS.md:13` 已是新口径 |

## 3. 决策（每条都写清备选与取舍）

### D1 · origin：打包版内置本地静态服务，URL 与 dev 完全相同

- 做法：主进程起 `http.createServer`，`listen(3000, '127.0.0.1')`，serve `dist/`；`loadAppEntry` 在打包时
  `loadURL('http://localhost:3000' + query)`，dev 不变（vite 已在这个地址）。
- 细节：
  - **只绑 127.0.0.1**，URL 里用 `localhost`（origin 的 host 字符串要一致，`127.0.0.1` 与 `localhost` 是两个 origin）。
  - MIME 表覆盖 `html/js/mjs/css/svg/png/woff2/json/wasm`；未知路径回 `index.html`（查询参数驱动的页面不会 404 到白屏）。
  - 响应头 `Cache-Control: no-store`：覆盖升级后不能拿旧文件。
  - 路径归一化：`path.resolve(distDir, decodeURIComponent(pathname))` 后必须仍在 `distDir` 内，否则 400（防 `..%2f`）。
  - **端口被占**（最常见：dev server 正开着）→ 弹「端口 3000 被占用：请先关闭开发服务器或另一个 Folia」并退出。
    **不允许换端口**——换端口就是换 origin，正是 I2 要禁止的事。
- 备选与不选的理由：
  - B 把 dev 也改成 `file://`：HMR 没了，开发体验不可接受。
  - C 直接把 dev 的 leveldb 迁进 `file://`：leveldb 格式与 Chromium 版本绑定，迁一次坏一次，不可维护。
  - D 自定义 `app://` scheme：origin 稳定且优雅，但 dev 的 HMR 必须走 vite 的 http 服务，两套 origin 又回来了。
- 附带：**Windows 版彻底关掉 PWA**。`VitePWA({ disable: !!process.env.ELECTRON })` 之外，
  启动时再清一次 `serviceworkers` + `cachestorage`（`main.cjs:5717-5730` 已有同样调用的范例）。
  PWA（Service Worker + manifest）只对「浏览器里安装、离线加载」有意义；桌面版不需要它，
  留着反而会让覆盖升级吃到旧缓存。`npm run build`（不带 `ELECTRON`）仍会用插件，但它只是构建门的产物，
  **不是发布物**，不测、不管。

### I2·例外：局域网遥控页（2026-12-21）

默认关闭；用户在主窗口设置页显式打开后，主进程 `electron/lanRemoteServer.cjs` 才在独立端口
`LAN_REMOTE_PORT = 32110` 上做入站监听（`0.0.0.0`，不绑定也不修改 `127.0.0.1:3000`，不服务 `dist/`，
不新增渲染 origin）。只服务手机页三个静态文件（`electron/lan-remote/{index.html,app.js,app.css}`）
与同源、token（`X-Folia-Token` / SSE `?t=`）鉴权的白名单 JSON API；无 CORS 头，严格 Host/Origin/
Content-Type 检查、限流与连接数上限。token 由主进程独占存于 electron-store（`lan_remote_token`），
`save-settings` 拒写 `lan_remote_enabled` / `lan_remote_token` / `lan_remote_pin`；默认生成、可手动轮换，关闭或退出即释放端口。
手机也可用设置页展示的 6 位 PIN 经 `POST /api/connect` 换取每设备会话 token（PIN 配对只交换 token，仍只入站、不出网），之后所有 API/SSE 只认会话 token；会话 15 分钟闲置回收，SSE 上限 16。
手机页无任何外部资源，封面经主窗口 IPC 取本机图后由 hub 同源代理。静态检查见
`tools/check-release-layout.mjs` 与 `tools/check-offline.mjs` 白名单；其余文件仍不得出现非回环监听绑定。
hub 的查询/命令白名单可扩展，仍只入站、同源 token 鉴权（2026-12-23 KTV 查询与点歌/舞台命令沿用此例外）。

### I2·例外：AMLL 在线歌词源（2026-12-25）

仅在用户打开「歌词工作台 → AMLL 在线获取」并显式发起搜索/取原文时，主进程 `electron/amllClient.cjs` 才向固定 origin `https://api.amll.dev` 发 GET 请求（`/v1/lyrics/search`、`/v1/lyrics/get`）；渲染层不发网络请求，只经 preload 暴露的 `amll-lyrics-search` / `amll-lyrics-get` / `amll-lyrics-cancel` 三个第一方 IPC 通道。不带 Cookie/凭据/API key，不跟随重定向，不访问其他主机；单请求 8 s 超时、不自动重试，搜索 JSON ≤1 MB、歌词原文 ≤2 MB（超出丢弃）；429 归为 `rate-limited`，其余失败按类返回；用户可中止，主进程用 AbortController 集合立即取消在途请求。不做磁盘缓存，不发送本地路径、设备信息或曲库内容；关闭浮窗不自动请求。

本地写仅限同页的侧车保存：用户逐条点选并确认后，只写音频同目录、同名基线的 `.ttml` 原始文本（已有同名文件须确认覆盖；不删其他文件、不改音频与标签）。失败按类型回显、不落盘、不重试。

### I2·例外：歌词批量导出本地侧车写入（2026-12-26）

用户在歌词工作台「批量导出」浮窗显式勾选歌曲与格式并确认后，允许在渲染层调用
File System Access 写入音频同目录、同基线的 `.fia` / `.lrc` / `.vtt` / `.ttml` 侧车文件：
同名同格式已存在时默认跳过，选择覆盖前必须二次确认（最多列出前 10 个目标）。
只写这些受控扩展名的侧车，不写其他文件、不删文件、不改音频与标签；
不新增出网、IPC 或持久化存储，ZIP 模式仍走既有浏览器下载。

### D2 · 数据根：dev 也改到 `<repo>/data`，一次性迁移 `data/dev`

- 做法：`applyDevDataPaths` 的 `userData` 从 `<repo>/data/dev` 改为 `<repo>/data`；
  启动时若 `data/dev/config.json` 存在且 `data/config.json` 不存在 → 把 `data/dev/` 的内容整体上移一级，删空目录。
- 要求：幂等（第二次启动什么都不做）、失败不删源（复制成功才删）、迁移失败只 `console.warn` 并继续用旧路径（下次再试）。
- `data/artifacts/` 保留原位：那是探针产物，打包版不会生成；它落在 `data/` 里不碍事（用户删它也不影响曲库）。
- 收益：开发版里扫描好的曲库、评级、歌词草稿，**把 exe 放进仓库根目录**就能直接在打包版里看到——
  这不只是「方便测试」，它同时是 I1 的天然验收集。

### D3 · 模组目录：沿用 `<userData>/components/models`，即 `<root>/data/components/models`

- 不新增第二套路径：`electron/components/paths.cjs` 的 `componentsRoot/componentsModelsDir/modelsDirs` 保持不变，
  数据根一改，它自然落在 `<root>/data/components/models`。
- 打包产物里预置两个占位文件（空目录不进 zip，必须放文件）：
  - `data/README.txt`：「这是你的数据目录，升级时只覆盖程序文件，不要删它」
  - `data/components/models/README.txt`：「用户自备权重放这里；也可以整目录拷走复用」
- 读取顺序（不变量级）：`<root>/data/components/models` → `resources/models`（随包/老用户）→ dev `<repo>/models`。
- 备选 B（`<root>/components/` 与应用根平级）：优点是「清空 data 不丢模型」；不选是因为会出现两个写者、
  违背 I1「一个数据根整体搬走」，而且升级覆盖应用根时它正好在覆盖范围内，反而更危险。

### D4 · 数据版本：`DATA_VERSION` 只升不降

- `config.json`（electron-store，`projectName: 'Folia'`）新增整数键 `DATA_VERSION`，首个发布 = 1。
- 启动顺序：读版本 → `stored > APP_VERSION` 弹「此数据来自更新的 Folia（vN），请使用新版打开」并退出（**禁止**降级写盘）；
  `stored < APP_VERSION` 依次执行迁移函数表（每个迁移必须幂等、只加不改、不删用户数据）；`stored === APP` 不动。
- 迁移示例：改 localStorage 键名、给歌曲对象补字段、把 `data/old-cache` 改名到 `data/cache`。
- 为什么必须：动态曲库 + 评级 + 歌词草稿全在 `config.json`/IndexedDB 里，一次降级足以写坏。

### D5 · 打包产物与升级姿势

- 产物：`release/folia-vX.Y.Z-win-x64.7z`（默认；2026-12-14 起不再默认出 zip，`--zip` 可另出），内部**直接是应用根**（`folia-lite.exe`、`resources/`、`data/`、`README.txt`…），
  不再套一层 `folia-vX/`（套层会让「解压到当前目录」变成 `当前/folia-vX/`，用户随后覆盖的是错的目录）。
- zip 里 `data/` 只含 `README.txt` 与 `components/models/README.txt`；`session/`、`logs/`、`cache/`、`crash-dumps/`、
  `ai-usage.jsonl`、`config.json` 一律不进包。
- 打包脚本产出 `SHA256SUMS.txt`；体积账记入 `docs/packaging.md`。
- 升级说明（随包 `README-upgrade.txt`）：把新 7z **解压到当前应用根** → 提示「是否替换」时选「全部替换」→
  先关应用；**不要删 `data`**；想保底就先复制一份 `data` 到旁边。

## 4. 任务分解

### P0（明天必须完成，按依赖排序）

| # | 任务 | 改动文件 | 验收 |
|---|---|---|---|
| 1 | 本地静态服务 + origin 统一 | 新增 `electron/localAppServer.cjs`；`electron/main.cjs`（`loadAppEntry`、`whenReady`、窗口创建前） | 打包版打开后 `location.origin === 'http://localhost:3000'`；`localStorage.getItem('theme')` 与 dev 同值 |
| 2 | 数据根统一 + `data/dev` 迁移 | `electron/portable.cjs`（`applyDevDataPaths`）；`main.cjs` 调用点 | 首次启动后 `data/config.json` 出现、`data/dev` 消失（或空）；第二次启动无动作 |
| 3 | `DATA_VERSION` + 降级保护 | 新增 `electron/dataVersion.cjs`；`main.cjs` 启动序列 | 手改 `config.json` 的版本为 99 → 弹出退出；改回 1 → 正常 |
| 4 | 关 PWA + 清 SW | `vite.config.ts`（`VitePWA({ disable: !!process.env.ELECTRON })`）；`main.cjs` 启动清理 | 打包版 `navigator.serviceWorker.getRegistrations()` 为空；改一行文案重新覆盖安装后页面是新文案 |
| 5 | 打包脚本 + 占位 + 校验 | 新增 `dev/packaging/buildPortable.mjs`、`dev/packaging/verifyRelease.mjs`；`package.json` 加 `pack:portable` | 产物里 `data/` 只有两个占位文件；zip 不含 `session/`；脚本退出码 0 |

### P1（本周内，跟 P0 同日可做一半）

| # | 任务 | 改动 | 验收 |
|---|---|---|---|
| 6 | 冒烟开关 | `main.cjs` 加 `FOLIA_SMOKE=1`：`did-finish-load` 后打印 `[smoke] origin=.. dataRoot=.. songs=N` 并退出 0 | `verifyRelease` 与人工都用它 |
| 7 | 文档 | 重写 `docs/packaging.md` 的「产物 / 升级 / 回滚」；改 `packaging/portable/README-portable.txt` 两处过时；`docs/ROADMAP.md` 勾 M1-15 子项 | 文档里的步骤能照着跑通 |
| 8 | 冒烟清单 | `docs/packaging.md` §冒烟 | 两台机器各勾一遍（见 §6 的 M1–M4） |

## 5. 代码规范（写进 `AI-CODE-CONTRACT.md` 新章节 §R）

| 规则 | 内容 | 为什么 |
|---|---|---|
| R1 | 数据根唯一：除 `electron/portable.cjs` 外，任何文件不得调用 `app.getPath('userData'/'sessionData'/'logs'/'crashDumps')` 去「另建一套目录」；写盘路径一律从 `userData` 派生 | 第二个根就是第二份数据 |
| R2 | origin 唯一：渲染层入口 URL 只允许在 `electron/main.cjs` 的 `loadAppEntry` 里拼；禁止新增 `file://`、禁止换端口、禁止第二份 `loadURL` 常量 | I2；一旦有人图省事加个端口，数据就分叉 |
| R3 | 打包白名单：`electron-builder.json` 的 `files` 必须显式列目录；新增顶层目录要同步 `docs/packaging.md` 与 release 检查 | 打包产物不该包含任何用户数据 |
| R4 | 删除白名单：运行时只允许删 `data/cache/`、`data/logs/`、`data/session/`、`data/crash-dumps/`、`data/artifacts/`（且仅限「清缓存」入口）；**任何 `rm -rf data`、`fs.rm(dataRoot)`、`git clean` 到 data 都算事故** | 用户数据不可再生 |
| R5 | 迁移只进不退：`DATA_VERSION` 只能 +1；迁移函数必须幂等、只加不改、失败不删源 | 升级可回退，数据不可回退 |
| R6 | 新增持久化键必须登记（`storageKeys.mjs`，已有 D507）；新增 AI 出网路径必须先过 `check-offline` 白名单 | 这两条已经发生过事故 |

## 6. 测试套件

### 6.1 自动（新增 4 个单测文件 + 2 个脚本，接进现有 `npm run gate`）

| 编号 | 文件 | 断言 |
|---|---|---|
| T1 | `test/unit/electron/appOrigin.test.ts` | 单一常量 `APP_ORIGIN = 'http://localhost:3000'`；dev 与打包的 URL 都从它拼出（同一个字符串） |
| T2 | `test/unit/electron/dataRoot.test.ts` | 打包（exe 旁）与 dev（仓库根）推导出的数据根都以 `data` 结尾；`applyDevDataPaths` 迁移幂等、失败不删源 |
| T3 | `test/unit/electron/dataVersion.test.ts` | 1→2 执行迁移；2→1 拒绝启动；同版本不写盘；迁移失败保留原字段 |
| T4 | `test/unit/electron/localAppServer.test.ts` | 只 bind 127.0.0.1；`..%2f` 越界返回 400；`no-store`；未知路径回 index；端口占用返回可读错误 |
| T5 | `tools/check-release-layout.mjs`（新增 `npm run check:release`，挂进 gate） | 静态检查 R1/R3/R4 + `VitePWA` 必须按 `ELECTRON` 关；`electron-builder.json files` 不含 `data` |
| T6 | `dev/packaging/verifyRelease.mjs` | 解 zip 到临时目录：`data/` 只有占位；`resources/app.asar` 存在；无 `data/session`、无 `data/config.json`、无 `ai-usage.jsonl`；`--smoke` 跑通退出码 0 |
| T7 | `dev/packaging/verifyDataCompat.mjs`（`npm run verify:data-compat`） | 解 zip，只搬旧 `config.json`、`session/IndexedDB`、`session/Local Storage`，起包断言 `origin`、`storage=ok`、`store` 含 `local_music`、条数 ≥ `--min-songs`、`dbv` 正常 | 把旧 `data/` 指向新包时必须读出原来的库；探针读的是 Dexie 的 `local_music`，不是已废弃的 `songs` 表 |

### 6.2 人工（发布清单，`docs/packaging.md` §冒烟）

- M1 干净机（无 node、无 `%APPDATA%\Folia`）：解压 → 开窗 → 扫描曲库 → 播放。
- M2 有数据机：把现有 `data` 粘进新目录 → 曲库条数、评级、播放历史一致。
- M3 覆盖升级：v1 用出数据 → 解 v2 覆盖 → 数据不变、`DATA_VERSION` 未降、会话未丢。
- M4 回归：独占输出下连切十首、连拖十次进度条（AGENTS.md 音质基线）；`check-offline` 仍 0。

## 7. 明天执行顺序（约 1 天）

1. **先写测试再改代码**：T1/T2/T4 先红（30 分钟），因为 origin 与数据根是其余一切的地基。
2. D2（数据根 + 迁移）→ D1（本地服务）→ 跑 T1/T2/T4 转绿。
3. D4（`DATA_VERSION`）→ D3（占位与模组目录）→ D5（打包脚本 + `verifyRelease`）。
4. D1 的 PWA 关闭（T5 里加静态断言）→ 跑 `npm run gate` 全量 + `npm run check:release` + `verifyRelease`。
5. 两台机冒烟（M1–M3），截图存 `docs/` 或 PR 描述。
6. 写 §5 的 R 规则进 `AI-CODE-CONTRACT.md`、重写 `docs/packaging.md`、勾 `ROADMAP.md` 的 M1-15。

> 前置：今天的全量门还有 23 条红（`release-readiness.md` §4）。**发布必须先全绿**——
> 这 23 条不修，§6 的自动门就算全绿也不能发。

## 8. 风险与回滚

| 风险 | 处理 |
|---|---|
| 端口 3000 被占（dev server 开着 / 另一个实例） | 明确弹框并退出；不换端口（换端口 = 换 origin = 丢数据视图） |
| 只读目录 / 杀软锁盘 | 复用 `applyPortablePaths` 的 `ok:false` + 错误框路径（`main.cjs:267-277`） |
| `data/dev` 迁移中断 | 先复制后删、失败不删源、下次启动重试；最坏情况 dev 继续用旧路径 |
| 旧 SW 缓存导致「升级没生效」 | 启动清 `serviceworkers` + `cachestorage`；仍异常时删 `data/session` |
| 用户误删 `data` | `README.txt` 首行写警告；`DATA_VERSION` 降级保护只防降级，不防误删——这是文档责任 |
| 回滚 | 代码侧单提交 revert；数据侧只增字段，旧版能读（除非做过破坏性迁移，而 R5 禁止） |

## 9. 已拍板的决定（2026-12-05）

| 问题 | 决定 | 备注 |
|---|---|---|
| 模组目录位置 | `<root>/data/components/models` | 一个数据根，整目录可搬；清空 `data` 会连权重一起没，`README.txt` 里写明 |
| 打包版是否要 `folia-portable.flag` | 不要 | 打包即绿色（`portable.cjs:39-45` 现状），与安装版共存靠目录区分 |
| 发布形态 | `win-x64` 绿色 zip，解压覆盖 | 不做 NSIS；升级说明教「全部替换」 |
| PWA 是否保留 | Windows 构建彻底关闭 | 不保留 Docker 分支；`npm run build` 的 web 产物不发布、不测 |
| 平台范围 | 只有 Windows 桌面版 | 不覆盖 Docker、macOS/Linux、浏览器 |

## 10. 落地记录（2026-12-05 夜）

P0 五条与 P1 三条全部落地，代码与验证如下（人工 M1–M4 需要两台机器，发布前再勾）：

| # | 状态 | 落地文件 | 怎么验 |
|---|---|---|---|
| 1 | 完成 | `electron/appOrigin.cjs`、`electron/localAppServer.cjs`、`electron/main.cjs`（`loadAppEntry` + `whenReady`） | `test/unit/electron/appOrigin.test.ts`、`localAppServer.test.ts`；打包版 `FOLIA_SMOKE=1` 打印 `origin=http://localhost:3000` |
| 2 | 完成 | `electron/portable.cjs`（`applyDevDataPaths` 改 `<repo>/data`、`mergeDirectoryInto`） | `test/unit/electron/dataRoot.test.ts`、`portable.test.ts` |
| 3 | 完成 | `electron/dataVersion.cjs`、`electron/main.cjs` 启动闸门 | `test/unit/electron/dataVersion.test.ts` |
| 4 | 完成 | `vite.config.ts`（`VitePWA({ disable: !!process.env.ELECTRON })`）、`main.cjs` 启动清 `serviceworkers`/`cachestorage` | 打包版 `navigator.serviceWorker.getRegistrations()` 为空；覆盖安装后页面是新文案 |
| 5 | 完成 | `dev/packaging/buildPortable.mjs`、`dev/packaging/verifyRelease.mjs`、`package.json`（`pack:portable`、`verify:release`、`check:release`） | `npm run verify:release -- --smoke <zip>` |
| 6 | 完成 | `main.cjs` 的 `FOLIA_SMOKE=1` 块 | 同上 |
| 7 | 完成 | `docs/packaging.md`（重写产物/升级/回滚/数据版本）、`packaging/portable/README-portable.txt`、`README-upgrade.txt`（脚本生成） | 照文档跑 |
| 8 | 清单已写 | `docs/packaging.md` §冒烟（M1–M4） | 发布前两台机器各勾一遍 |

新增的静态门：`tools/check-release-layout.mjs`（`npm run check:release`）与 `tools/gate.mjs` 的 `release` 门。
新增测试：`appOrigin`、`localAppServer`、`dataRoot`、`dataVersion`、`packaging/releaseLayout` 五个文件。

与计划的偏差：

- 上移/合并失败时保留旧目录、继续用旧路径，不阻塞启动；只有 `DATA_VERSION` 不兼容才退出。
- `README-portable.txt` 通过 `extraFiles` 以 `README.txt` 随包（之前根本没被打进 zip，属顺带修的缺口）。
- 数据版本目前是 1，`MIGRATIONS[0]` 是首版空步骤；真正的迁移等下一次改结构时再加。

## 11. 实测记录（2026-12-05 晚，本机）

设备：Windows，DSH 会话内的 PowerShell；Node 24.21.0；无全局 npm。

打包：

```
node dev/packaging/buildPortable.mjs
→ release/folia-v0.1.0-win-x64.zip  160.7 MB
→ release/folia-v0.1.0-win-x64.zip.sha256
→ app.asar 32.9 MB；zip 根 = 应用根；data/ 只有 data/README.txt 与 data/components/models/README.txt
```

第一次解压运行（`node dev/packaging/verifyRelease.mjs --smoke`）：

```
[verify] sha256 与清单一致
[verify] [smoke] origin=http://localhost:3000 dataRoot=<解压目录>\data storage=ok sw=0 songs=-1 dbs=KineticPlayerDB
[verify] 通过：zip 结构、data 占位、覆盖升级面都符合契约
```

`songs=-1` 是空数据根还没建曲库表；`storage=ok` 证明这个 origin 上 localStorage 与 indexedDB
都能写（等价于「打包版的存储接在应用根下的 data/ 上」）。

覆盖升级演练（`node dev/packaging/upgradeSmoke.mjs`）：

```
[upgrade] 第一次启动：[smoke] origin=http://localhost:3000 dataRoot=...\data storage=ok songs=-1
[upgrade] 覆盖后启动：[smoke] origin=http://localhost:3000 dataRoot=...\data storage=ok songs=-1
[upgrade] 通过：覆盖应用目录没有碰 data/，覆盖后还能起、数据根与 origin 都没漂
```

同一轮的门禁：

| 门 | 结果 |
|---|---|
| `tsc --noEmit` | 0 |
| `vitest test/unit` | 919 files / 11464 passed / 22 skipped |
| `dedicatus` | 新问题 0（基线 37） |
| `dedicatus --lint` | 新问题 0 |
| `check-offline` | 出网 0 处（23 处本机能力） |
| `check-release-layout` | 通过 |

没做：真机干净 Windows 冒烟（本机只能证明「解压就能起窗、origin 与数据根接对、覆盖不碰数据」）；
`M1`–`M4` 的人工步骤仍按 `docs/packaging.md` §冒烟 在发版前勾。
