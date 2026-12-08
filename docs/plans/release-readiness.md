# 发布就绪与数据迁移评估

> 2026-12-04 夜，基于 `main` = `28dec79d4`。回答四个问题：离发布差什么、开发版的 `data` 能否直接放进打包版、覆盖目录能否安全升级、不能的话缺什么。

## 结论

| 问题 | 结论 | 一句话 |
|---|---|---|
| 离发布多远 | **四门红：unit 10 条、component 10 条、e2e 3 条、codemap 过期，另有 2,072 条 lint 新问题；修完 2–3 天可发** | 代码功能已远超 M1，但发布门不是「差一个 tag」，是四项工程债 |
| 开发版 `data` 粘进打包版 | **不能直接用** | 两个硬阻塞：浏览器的 origin 不同（`http://localhost:3000` vs `file://`），数据目录形状不同（`data/dev` vs `data`） |
| 新 release 覆盖目录更新 | **基本可行，但有三处会伤数据** | 数据确实在 `data/`、zip 里没有 `data/`，但打包命令不排除它、解压容易解成嵌套目录、没有版本校验 |
| 需要修什么 | 见 §4 | 最小修复是把渲染入口统一成一个 origin；数据形状可以首启迁移兜底 |

## 1. 为什么开发版的 data 粘进去打不开

浏览器的 localStorage / IndexedDB 按 **origin** 隔离，而 dev 和打包版的 origin 不同：

- 开发：`electron/main.cjs:4232` 在 dev 下 `win.loadURL('http://localhost:3000')`（`npm run dev:electron` 先 `wait-on tcp:3000`，`vite.config.ts:233` 固定 3000）。
- 打包：`:4238` `win.loadFile(path.join(__dirname, '../dist/index.html'))`，即 `file://`。

同一台机器的同一个 profile 里已经有三种 origin 的库并存，这是实测，不是推测：

| origin | localStorage 键数 | IndexedDB |
|---|---|---|
| `http://localhost:3000` | 669 | `http_localhost_3000.*`（11 文件，9.49 MB） |
| `http://localhost:3001` | 24 | `http_localhost_3001.*` |
| `file://` | 6 | `file__0.*`（9 文件，5.53 MB） |

（在 `data/dev/session/Local Storage/leveldb` 与 `data/dev/session/IndexedDB` 里按前缀计数。）曲库、歌单、评级都在 IndexedDB（`src/services/db.ts`），设置与 `web:*` 键在 localStorage；因此把 `data/dev` 改名成 `data` 之后，打包版读的是一个**空的 `file://` 库**，曲库和设置都不会出现。曲库还存了 `FileSystemDirectoryHandle`（`src/services/localMusicService.ts:242`），这个句柄本身也与 origin/profile 绑定，换 origin 后即使数据能读出也需重新授权目录。

第二个不一致是目录形状：开发版的数据根是 `<repo>/data/dev`（`electron/portable.cjs` 的 `applyDevDataPaths`，`userData = app.getAppPath()/data/dev`），打包版是 `<exe>/data`。所以「把 `data/dev` 直接盖到 `data`」还会把 `dev/` 套进去。

## 2. 覆盖目录升级的风险

好消息：用户数据全部位于 `data/` 下（`config.json`、`session/`、`artist-images/`、`local-cover-assets/`、`cache/`、`logs/`），代码在 `resources/app.asar` 与 `resources/models`。`docs/packaging.md` 的 zip 命令只压 `release\win-unpacked\*`，**不含 `data/`**，所以正常情况下覆盖解压不会碰数据。

三处会伤数据：

1. **打包时 `data/` 可能已经在 `win-unpacked` 里。** `packaging.md` 的流程是先 `electron-builder --dir`、再加 `folia-portable.flag`、再 `Compress-Archive`。如果打成包后在 `win-unpacked` 里试跑过一次，`data/` 就会生成在 exe 旁边，被下一次 zip 一起带走。用户「全部解压、覆盖」后，自己几年的数据会被打包者的一小段试跑数据覆盖。打包脚本必须显式排除 `data/`，或者在 zip 前校验 `win-unpacked/data` 不存在（只留 `folia-portable.flag`）。
2. **Windows 资源管理器「全部解压」默认新建同名子目录。** 用户把 zip 解到 `Folia` 旁边，会得到 `Folia\folia-lite-0.1.0-portable-x64\...`；在新文件夹里启动就是一套全新数据，旧数据还在旧目录里「消失」了。要么在发布说明里写清「解压到当前文件夹、覆盖」，要么在 zip 里放一个 `README-portable.txt` 讲这件事（文件已存在，但没有更新/覆盖说明）。
3. **没有版本校验。** 老版本覆盖新版本目录不会报错，只会按旧代码读新数据。`config.json` 里现在只有 locale、窗口几何、API 设置，没有 `dataVersion`。建议下次改数据形状前先写 `dataVersion`，升级时比对，不认识就拒绝启动并提示「用更新版本打开」。

## 3. 修复方案（按性价比）

| 方案 | 做法 | 代价 | 能解决 |
|---|---|---|---|
| A（推荐） | 打包版也走 `http://localhost:3000`：主进程起一个只服务 `dist/` 的静态 HTTP 服务，`loadURL` 指向它 | 需要处理端口占用、CSP `connect-src`、`file://` 下的相对资源路径；约 1–2 天，含测试 | origin 一致，dev 的 `data` 可直接粘进打包版；`FileSystemDirectoryHandle` 也一致 |
| B | 反过来：dev 也用 `file://`（`server.fs` 已 allow 仓库根） | 改 `main.cjs` 的 `loadAppEntry` 一处；但 HMR 会失效，开发体验变差 | origin 一致，但日常开发变慢 |
| C | 不改 origin，首启迁移：打包版发现 `session/Local Storage/leveldb` 与 `IndexedDB` 里有 `http://localhost:3000` 的数据就转成 `file://` | 要写 leveldb 迁移，不可靠；只能覆盖 localStorage，IndexedDB 迁移风险更高 | 只解决「粘 data」的一次性场景，不解决长期一致 |
| D | 统一数据形状：`applyDevDataPaths` 改回 `data/`（去掉 `dev`），或在打包版首启发现 `data/dev` 就上提 | 小；但要同时处理旧 dev 数据的迁移 | 目录形状不一致 |

最小可行组合是 **A + D**：origin 一致、数据形状一致，之后再叠打包脚本排除 `data/`（§2.1）与 `dataVersion`（§2.3），那么「粘 data」和「覆盖更新」两个目标都会成立。

## 4. 发布差距清单（M1-15）

`docs/ROADMAP.md:129` 自己写的口径：「M1-15 发布准备仍是唯一发布阻塞（2–3 天）：修门 → 全量门一次全绿 → 重打包 → 干净机冒烟 → 发版材料」。2026-12-04 夜跑 `npm run gate -- --full` 的十一门实测：

| 门 | 结果 | 原始数字 |
|---|---|---|
| typecheck | 绿 | 5 s |
| unit | **红** | 906 文件过、10 条用例失败（`aiTextClientRequests` 2、`storageKeys` D507 2、`bravais` 6） |
| dedicatus | 绿 | 新问题 0（基线 37） |
| offline | 绿 | 出网 0 处 |
| boundary | 绿 | — |
| codemap | **红** | `docs/CODEMAP.md` 与代码不一致，跑 `npm run codemap` |
| glass | 绿 | — |
| component | **红** | 153 过、10 失败（`playerBottomBar` 4、`playlistPicker` 3、`bravaisPerf` 1、`playerSubtitleSafeArea` 1、`automixTransitionSwitches` 1） |
| e2e | **红** | 75 过、3 失败（都在 `historyBoard.spec.ts`：TOP 10 门、虚拟专辑、周窗口） |
| build | 绿 | 12 s |
| lint | **红** | 新问题 2,072 条（其中风格类 1,341 条可 `npm run lint:fix-style` 自动修） |

所以「离发布多远」的准确答案是：**四门红、23 条失败用例 + 2,072 条 lint 新问题**，不是「只差一个 tag」。工作量上：unit 10 条与 codemap 半天，lint 自动修 + 人工看约半天，component/e2e 13 条要看是环境残留还是真回归（组件用例在 `playerBottomBar` 上集中，e2e 集中在历史看板），打包与干净机冒烟 1 天，发版材料半天 —— 与路线图写的「2–3 天」吻合。

另外发现两处**文档与代码打架**（会影响发布说明与用户信任）：

- `packaging/portable/README-portable.txt` 写「如果 exe 放在 Program Files 这类只读目录，程序会回落到 `%APPDATA%\Folia`」，但 `docs/packaging.md:72-84` 与 `electron/main.cjs:267-277` 明确说 2026-11-14 起**不再回落**，会弹「无法写入数据目录」并退出。这份 txt 会随包发给用户，必须改。
- 同一份 txt 写「AI 主题生成与 AI 歌词分词……是唯一会出网的开关」，但 `AGENTS.md` 第一条已经有三处出网（AI、组件下载、歌手照片联网找图），也过时了。


## 5. 明天可以做的顺序

1. 修 10 条红（墙几何 6 条是同一原因，storageKeys 3 个未登记键 + 扫描器参数传递盲区，aiTextClient 2 条是 JSON 提醒的策略问题）。
2. 跑 `npm run lint` 拿真实数字，决定是清账还是先记基线。
3. 用方案 A + D 做 origin 与数据形状统一（先开分支，不碰禁改区）。
4. 打包脚本：zip 前校验 `win-unpacked/data` 不存在；`README-portable.txt` 补「解压到当前文件夹」「覆盖不要删除 data」两段。
5. `dataVersion` 写进 `config.json`，首次落盘即写；读到时高于代码支持就拒绝启动。
