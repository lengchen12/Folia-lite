# 上游动向记录

分叉点固定为 `a7e6208`（2026-11-11）。本文件只回答一个问题：上游之后的提交，哪些值得拿回来。对齐以本地镜像 `D:\Code Env\Dev\folia-major` 的 `main` 为准：用户从 GitHub 拉取后，本仓只 `git fetch upstream`，不直接连 GitHub。2026-12-20 的最新参考是 `908eaeec5`（本地镜像 `main`，`v0.8.4`）。执行细节（分支、worktree、回退、合并窗口）见 upstream-sync.md（已删除）。

## 2026-12-30 非 main 活跃分支盘点（2026-10-30 以来）

按「tip 日期 ≥ 2026-10-30 且相对 `origin/main` ahead > 0」扫描远程分支，共 30 个；其中大多是文档、截图资产、发布分支或已移植分支。本轮**未改代码**，候选按价值排序：

| 分支 | tip 提交 | 唯一改动 | 判定与备注 |
|---|---|---|---|
| `origin/WIP-claude-fm-ascii` | `2edd47e32`（2026-12-12） | 26 文件，+1407/−12 | 新可视化样式 **Claude FM**：PixiJS 字符画场景 + 漂浮像素歌词，含 4 套 OFL 像素字体许可与 777 KB 的 `fusion-pixel-10px.fpx`。本地已有 `pixi.js ^8.21.0` 与 `src/components/visualizer/pixi/`，不用凭空加依赖；但上游分支是 WIP 未合入，属于可选新样式而非 0.8.6 对齐项，若用户要新样式可先做移植评估 |
| `origin/perf/nebbia-cold-start-no-gpu-wait` | `15152f2cc` | 4 文件，+132/−12 | 「雾笺」冷启动：建 WebGL 上下文前按宿主尺寸定画布；无 `KHR_parallel_shader_compile` 时用 fence 等待，避免主线程读链接状态时等 GPU 进程。本地 `createNebbiaRuntime.ts`/`nebbiaGl.ts`/`nebbiaPrograms.ts` 文件都在且已演化（8 个程序、scene/glass 等），需要适配后取，建议附单测 |
| `origin/perf/nebbia-skip-road-reflection`、`origin/feat/nebbia-on-stem-run` | `f5bd75e63`、`1a97b23d3` | 2 个 GLSL 小改 | 雨夜街景/雪夜街道里，楼群跳过碰不到当前像素的邻居楼；路面以上跳过倒影计算。本地 `src/components/visualizer/nebbia/nebbiaSceneGlsl.ts` 仍无条件算 `lampsSigns`/`neonLights` 倒影（约 231/234 行），本地「雾笺」又多了雪夜街道、梦海流萤（水族箱）等窗外场景；适配成本低，需确认画面一致 |
| `origin/feat/nebbia-on-stem-run` | `569de0af9` | 1 个行为修复 | 关闭智能动感时「疏雨轻车」不颠。本地 `src/components/visualizer/nebbia/nebbiaDrizzleRide.ts:31` 仍是 `motion.beginFrame(now, frozen, bumps && !drums)`，智能动感关闭时仍会随机颠；本地多了一个 `bumps` 参数（水族箱不颠），修法要保留它（约 `bumps && on && !drums`） |
| `origin/feat/bit-visualizer`、`origin/claude/tetris-lyrics-visualizer-4d829e` | `1d36c06a3` 等 / `e54490fd8` | 已移植 | 本地已有 `src/components/visualizer/bit/` 与 `tessera/`；分支本身仍未合入 main，不再重复取 |
| `origin/feat/glow-word-avoid-overlap` | `1a53db1d2` | 单测超时 | 只把 machi 晾衫碰撞测试超时放宽到 30s，无功能改动；如需减 CI 抖动可单独取 |
| `origin/feat/scratchpad-bravais`、`origin/fix/scratchpad-narrow-rail` | `4d4da35cb` / `ae1242142` | 40 / 3 个提交 | 速记簿相关；本地已按 M2-11 删除 `src/components/app/scratchpad/`（`c36f9d3b1`），无落点，不取 |
| `origin/claude/intelligent-turing-g7jqge` | `bbcf78fa9`、`88e598117` | 同步工程 | D514–D516 设置入口登记表、`pr-setting-entries` 工作流与契约测试；本地没有 `dev/dedicatus/settingEntries.mjs`，属开发门禁工具而非产品功能，可另行评估是否引入 |
| 其余 | — | — | `claude/friendly-cray-p7bq5h`、`docs/race-hardening-plan`、`docs/deploy-0.8.3`、`claude/mod-size-24mb-*` 等仅文档；`assets/*` 为截图/原型，`assets/bravais-seam-two-column` 无 merge base；`release/realeco-v085` 为发布分支；`all-contributors/*` 为贡献者配置；`claude/pr-979-merge-main` 是 Apple Music 在线 Companion。本地无对应基础或不适用。 |

另外 `origin/main` 在 `v0.8.6`（`770fe5c92`）之后只有 `dee99ca42`（Contributors 名单更新）这一笔非源码提交，没有新的源码提交。

## 2026-12-20 复核（第十四批）：`a6f58ae29..908eaeec5`（main，102 个提交，`v0.8.4`）

本批 15 个 PR merge、6 个直接提交。用户拍板**取**：`39d6be35e`（#1511 筛选后点歌播整个集合）、`6a603a49a`+`0477c2c6f`（#1445 LRC 行首时间标签）、`5fd155a6d`+`3dbcd2408`+`02b30669a`（#1473 雾笺白天/雪天场景）、`aa100ba44`（#1517 本地专辑封面借用）、`4538dace4`（#1518 Windows 原生 SMTC）、`86c2dd795`（#1522 music-metadata 13.3.0 与 SYLT 合并）。**不取**：`a3011ce93`（#1496 壁纸输入浮窗）、`9e05acfed`（#1359 字体笔画手写 CJK）——详细提交/文件/代码块/许可与理由见 `docs/plans/upstream-batch14-not-taken.md`；其余无本地对应/在线/updater PR 也在该文末简表。

移植在干净分支 `feat/b14-integration`（基于 `dev` `fea4d7d4d`）完成，尚未合入 `dev`（主仓库当时有别的会话未提交改动）：`9d61398e1`、`b373c913e`（#1445/#1511）、`fb27fa92b`（#1522）、`3a7af2f5e`（#1473）、`e98418eb8`（#1517）、`32a886f63`（#1518）、`0de78f48e`（未取内容文档）。

## 2026-12-14 复核（第十三批）：`4bae38ec9..a6f58ae29`（main，419 个提交，`v0.8.3`）

`4bae38ec9..a6f58ae29` 共 419 个提交：380 个非 merge、101 个 merge 节点（其中 37 个是空提交），两者按 `--no-merges` / `--merges` 分别计数。这个区间已经把上游拉进「商用多平台」阶段（QQ 音乐、汽水音乐 B 站 MV、免费电台、在线 STAR 模型），**本仓没有在线层，绝大多数落在这上面**。

- **取（2026-12-14 已做）**：分支 `feat/visual-upstream-20261214` 的 11 个提交合入 `dev`，69 文件 +6618/−143。
  - 调谐 `tune`：整套新可视化样式（`src/components/visualizer/tune/`，含像素字体 `fusion-pixel-10px.fpx` 与 4 套 OFL 许可）、注册表条目、文案、存储键 `tune_tuning`、单测。
  - Nomand 字符画：字形表与图片分析（`backgrounds/nomand/ascii/`）、独立画布渲染层、六种背景效果与命令面板入口、背景设置页。
  - 视频导出：Windows AAC 采样率预判 + 重采样重录（`services/videoExportRecording.ts`）、停止与播完不再判整首作废、录制错误留日志（`cba7d64ec` `1c2626ef8` 及其上游族）。
- **讨论后另行排期（计划书 `docs/plans/upstream-batch13-plan.md`）**：toast 视觉改版（只取样子，位置不变）、歌单批量移除（只做歌单；星级歌单的「移除」= 清零评分；隐藏/删除链路不动）、忽略规则 UI（挂进现有 `StoragePage`）。播放页编辑与还原、本地曲库设置页、Bravais 书背三项**不取**。
- **不取**：在线音源/电台/私人 FM/Apple Music/QQ（19 条）、免费电台（11 条）、存储键与 IPC 登记表合并（50 条，登记表本身不同）、测试/CI/文档/打包（26 条）、导航与设置/命令面板/i18n（7 条）、版本号与 HTML/CSS（3 条）、在线曲库与在线搜索扩展——本仓没有 `src/stores/useUserStore.ts`、`src/services/online*`、`src/components/onlineMusic/` 这些目录。

## 2026-12-07 复核（第十一批）：`d88a6f056..4bae38ec9`（main，21 个提交）

最新参考 `4bae38ec9`（2026-12-07，本地镜像 `main`）。21 个提交、13 个非 merge，八个 merge 的载荷逐个看过。这一批几乎全落在本地：静音下拖音量条的脱节、分词切开的计时词、Partita 每帧重算布局、空白字重被钳成 100、存储键快照自带一套正则。汽水音源移除与模组市场两批在 `src/mods`、`sources/`、`electron/modSystem`，本仓都没有。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 调音量即解除静音（音量与解除静音同一次 set） | `a93743711` `adf11bc3c` `ed8dec9be`（#1362，merge `4bae38ec9`） | **取** | 3 文件 30+/12−。本仓 `src/App.tsx:492` 的 `getTargetPlaybackVolume` 已是「静音则 0」，但 `:534-553` 的 `handlePreviewVolume` 不看 `isMuted`，`src/stores/useAudioSettingsStore.ts:546-549` 的 `handleSetVolume` 只写音量——静音里拖滑块，声音出来了、界面还显示静音、滑杆回弹。上游把规矩落到 store 层一次写，避免订阅方收到「旧音量 + 已解除静音」的中间状态。模组订阅相关的两条用例本仓没有，丢掉 |
| 分词边界切开计时词时只合并冲突区段 | `6b198e747`（#1372，merge `a82d000d0`） | **取** | 3 文件 96+/26−。`src/utils/lyrics/cjkSemanticLayout.ts` 与上游父节点逐字节相同（0/0）。现在 `mapSegmentsToWords` 一旦对不齐就整行退回「一词一单元」，「海风吹|过」这种被分词切开的行会整行失去逐词计时 |
| Partita 布局缓存只认上一次请求 | `9ade489fb`（#1371，merge `d6faa847f`） | **取** | 3 文件 80+/24−。`partitaLayout.ts`、`VisualizerPartita.tsx` 都是 0/0。现在每帧都要重算缓存键（要读 `line.fullText`），预热窗口里时间每跳一次就白算一遍；顺带把 `graphemeCount` 只在 chaotic 时才算 |
| 空白字重读成模式默认值 | `8837a2538`（#1403，merge `cbbacb505`） | **取** | 2 文件 77+/1−（含新测试 73 行）。`readStoredFontWeight` 只在 `saved === null` 时返回 null，空串走 `Number('')` = 0 再被 `normalizeFontWeight` 钳成 100——本该是「没存过」被读成「最细」 |
| 存储键快照改用全仓同一套扫描器 | `2df4bbb62`（#1401，merge `96261458f`） | **取** | 2 文件 27+/21−。本仓已有 `dev/dedicatus/storageKeys/scanStorageKeys.mjs`（D507 与 D511 都在用），`test/unit/stores/storeContract.test.ts` 却自带一套正则；接上之后「扫描器看不见某个键」会同时露在快照和登记表里。代价是按本仓键集重生成快照 |
| 移除内置汽水音源、留迁移说明 | `b3eaf3233` `cd5b61211` `b3dec9e2e`（#1410，merge `ea0d2bcae`） | 不取 | 落在 `sources/qishui`、`src/mods`、`electron/modSystem`，在线音源，本仓都没有 |
| 模组市场直接装 Awesome-Folia 的 Release | `54f2991eb` `5fb3e02e1`（#1408，merge `cc7ff9141`） | 不取 | 同上，模组体系 |
| README、代码地图、release | `90485327b`（#1385）等 | 不取 | 本仓 README 与文档索引自己维护 |

### 已跟进（2026-12-07，分支 `upstream/20261207-batch11`，base `a9aac817f`）

五笔在分支上做，**没有合入 `main`**（用户要求先验收）：`c43042620`（音量解除静音，含 `ed8dec9be`）、`0821a3664`（分词切开的计时词）、`fb637601a`（Partita 缓存）、`26c372e0e`（空白字重）、`065b1c8c5`（存储键快照共享扫描器）。合计 14 文件 323+/81−。

- 音量那笔用补丁分两个文件打（`git apply --3way`），`useAudioSettingsStore.ts` 一处冲突手工解；`test/unit/mod-system/*` 的模组用例本仓没有，跳过。
- 存储键快照那笔多出一条本仓适配：扫描器要额外扫 `src/utils/audioEqualizer.ts`（`AUDIO_EQUALIZER_STORAGE_KEY` 在那里，store 文件里扫不到）。
- 门禁：`npx tsc --noEmit` exit 0；全量 `npx vitest run -c vitest.config.ts` 920 文件通过 / 1 跳过、11349 用例通过 / 24 跳过（72.71s）；dedicatus 新问题 0（基线 37）；offline 合计 0 处（23 ALLOW）。
- 补丁留在 `upstream-patches/20261207`，附 READY.md。

## 2026-11-27 复核（第十批）：`3b91924f1..d88a6f056`（main，22 个提交）

最新参考 `d88a6f056`（2026-11-27，本地镜像 `main`；范围里有 `release: v0.8.1`（`9a14c7fca`）与 `release: v0.8.2`（`2ac1f6262`））。22 个提交、15 个非 merge。这一批的主题是 **Electron 本体升到 43.8.13**，而它带出来的连锁反应比版本号本身大：43.8.12 回移的 Chromium 改动会作废所有旧目录句柄，43.7.6 起沙箱读不到安装目录会直接退出。用户 2026-11-27 决定**不跟 Electron 升级**，只取两笔崩溃弹窗文案。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 崩溃弹窗里的卡巴斯基说明改成实测结论 | `354ea1783` | **取** | 2 文件 8+/6−。原文写「设为受信任的程序并勾选不监控」，实测结论是卡巴斯基把不认识的 exe 放进受限制的组、由系统监控拦下页面进程，必须加进「受信任的应用程序」并勾选「不监控应用程序活动」，只改信任组无效；`electron/debug/crashLog.cjs` 的 `BLOCKED_PAGE_START_HINT` 同改。冲突只在 `electron/main.cjs` 的 `vi` 语言块（本仓已删越南语），整段丢弃 |
| 繁体文案按简体转换结果写 | `e9961f2f4` | **取** | 1 文件 1+/1−，同一功能的收尾（群組→組、新增、不管用） |
| Electron 43.7.5 → 43.8.13 | `5d13a2d3d` | 延后（与下面那笔同批） | 2 文件 5 行。**没有可感知收益**：两版的 Chromium 都是 `150.0.7871.250`、V8 都是 `15.0.245.31`，43.8.13 只多了 Node 24.22.3 与证书吊销缓解（只影响 AI 助手那条 HTTPS）。代价是 43.7.6 起沙箱读不到安装目录就退出（`--no-sandbox` 也救不了）、43.8.12 起旧目录句柄全部作废 |
| 旧文件夹句柄作废后重新选文件夹、保留歌 id | `5a1143f50` | 延后（与升级绑定） | 18 文件 1120 行、8 处冲突（`localMusicService.ts` +288、`db.ts` +86、新目录 `src/components/local-folder-access/`、启动末尾一次性迁移页、四份 i18n）。本仓 `db.ts:335` 的 `saveDirHandles` 与上游同理，整行写失败会连新导入都存不上，所以**升级必须先补这一笔** |
| 安装后给安装目录授应用包组读取权限 | `2abe5b2f3` | 不取 | 1 文件 34 行，`build/installer.nsh` 的 `customInstall`；本仓 `packaging/portable/electron-builder.json` 只打 `dir`，用不上 |
| 切歌自动聚焦的开关回到墙面工具面板并加进设置页 | `6e18304bd` `ceca87572` | 未取（可选） | 8 文件 73 行。本仓有这个设置（`useLatticeSettingsStore.autoFocusOnSongChange`），但入口在命令面板、墙面工具面板已按 `capsule-slot-bar §2.1` 精简，要移植得先重新决定入口 |
| QQ / 私人 FM 四笔 | `0ad9abf79` `2c3cc2b34` `5e8cce5f2` `f5cc66193` | 不取 | 全部落在 `src/services/qq*` 与 `dev/qq-backend`，在线平台 |
| 版本号、README、release | `9a14c7fca` `2ac1f6262` `27291cbba` | 不取 | 本仓版本与 README 自己维护 |

### 已跟进（2026-11-27，已合入 `main`，base `ce40d4ca8`）

两笔在分支 `upstream/20261127-crash-text` 上做，主仓当时干净，`git merge --ff-only` 直接快进。

- `354ea1783` → `9a5a76647`，2 文件 8+/6−；`electron/main.cjs` 的冲突块是上游继续维护 `vi` 语言块，整段删除，zh-CN / zh-TW / en / in 四份取新文案。
- `e9961f2f4` → `0ca91c913`，1 文件 1+/1−，自动合并。
- 门禁：`node --check` 两个文件 exit 0；`npx tsc --noEmit` exit 0；`test/unit/electron` 64 文件 906 用例；全量 `npx vitest run -c vitest.config.ts` 841 文件通过 / 1 跳过、9922 用例通过 / 1 expected fail / 24 跳过（56.89s）；dedicatus 新问题 0（基线 38）；offline 合计 0 处（25 ALLOW）。
- 未验证：真触发一次「安全软件拦下页面进程」需要卡巴斯基或在受控环境复现，弹窗排版（正文两处空行）只做了字符串级检查。

## 2026-11-25 复核（第九批）：`ccfe82140..3b91924f1`（main，47 个提交）

最新参考 `3b91924f1`（`v0.8.0`，2026-11-25，本地镜像 `main`）。范围里 47 个提交、34 个非 merge（另 13 个 merge 节点）。这一批的绝大多数仍落在本仓没有的子系统上：在线音源（酷狗/QQ/Spotify/Apple Music）、音源模组体系、速记簿与歌曲评论、透明视频导出、副歌在线缓存。落在本地曲库、播放页与卡片墙上的有五笔，用户点名全取，五笔已在分支 `upstream/20261125-batch9` 上移植完。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 歌手为空时显示原始键名 `ui.unknownArtist`；顺带加一条「不许写字面键名」的扫描测试 | `93516ac8e` | **取** | 10 文件 60+/6−。`src/App.tsx` 与 `src/components/app/overlays/NowPlayingToast.tsx` 直接把键名当文案显示。扫描测试一次报出本仓 25 处字面键名（`common.close`、`hifi.settings.session*`、`commandPalette.searchPlaylists`、`libraryBravaisCollection.reorder*`、`options.browserCacheCleared` 等），逐处指到本仓已有的正确键，另外补了三条缺文案。冲突只在 `src/App.tsx`（上游同块带 Stage API 的 `isNowPlayingStageActive`）与 `ThemeNameRow.tsx`（上游整块主题同步按钮，本仓没有该特性），两处都只挑 i18n 那两行 |
| 进度条在副歌起点画一道刻度 | `64feb29b1` | **取** | 22 文件 289+/51−。只标「歌词来源给出的」副歌（`chorusOrigin === 'source'`：TTML 的 songPart），按重复歌词猜出来的不画；设置项在「播放页 › 控制栏 › 进度条副歌标记」，默认开，命令面板有开关。⚠️ 上游依赖 `src/utils/lyrics/chorusResolver.ts`，本仓从未有这个文件（全仓只有 `hanabiScreenBloom.ts:8` 一句注释提到它），移植时把只有它驱动的测试一并删掉；冲突共 10 处（`appearanceDestinations.mjs`、`storageKeys.mjs`、`LatticePlaybackControls.tsx`、`settingsCommands.ts`、`PlayerPage.tsx`、三份 i18n），一律保留本仓现状、只挑副歌相关行 |
| 首页只用有限墙（`library_wall_home_finite`，默认关） | `f83b12092` | **取** | 18 文件 130+/12−。开启后首页墙按 rank 排、不重复、拖到尽头停住；过滤/批量/只看隐藏照旧，来源没卡片时仍是无限墙。与上游 `55551b1d9`（集合页倾斜开关，本仓没取）改在同一批行上，10 处冲突一律「保留本仓 + 只挑 `homeFinite`」，`BravaisHomeExplore.tsx`（本仓已删）与 `vi.ts`（本仓已删越南语）保持删除 |
| 莫奈样式歌名阴影被自己的裁切框切成直角 | `ab852b02c` | **取** | 1 文件 20+/15−，干净合入 |
| 安全软件拦住页面进程时，崩溃弹窗说明原因和办法 | `d5dfe0bc9` | **取** | 3 文件 172+/14−，`electron/debug/crashLog.cjs` 干净、`electron/main.cjs` 与越南语块冲突（本仓已删越南语，只删冲突段）。用户可感知：被杀软拦截时不再是一个空窗口 |
| 酷狗/QQ/Spotify/Apple Music 在线侧 | `1ed774c2c` `07e05dda4` `b9ffea59e` `d5d6dfb45` `52f3ab092` `1f2d23122` `8735e39f9` | 不取 | 全部落在 `sources/*`、`src/services/{kugou,qq,spotify,appleMusic}*`、在线搜索与播放适配 |
| 音源模组体系（`05ac34300` 78 文件 5219 行）与社区模组开关 | `05ac34300` `8dccd5aac` `2c452f4df` `8ceb20cfd` | 不取 | 落在 `electron/modSystem/`、`src/mods/`、`packages/folium-source-kit/`，本仓这些目录都不存在 |
| 速记簿 / 歌曲评论 | `d843c2b3b`(50 文件) `4d3996f8c`(74 文件) `c1671e7fc`(19 文件) | 不取 | 本仓没有速记簿（`git grep scratchpad` 只剩登记表与测试残留 3 个文件），新功能且上游实现挂在在线音源上 |
| 透明视频导出 | `70166ab36`(29 文件) `c5b97207b` `248712db2` | 不取 | 本仓没有导出子系统，`ffmpeg` 只出现在 HiFi 的 mpv 路径里 |
| 副歌在线缓存、Stage API 歌词会话、妙控窗开关 | `d3163f8c5` `b9887ccec` `1d764aff3` `4675c1dad` `a27ef8740` | 不取 | `src/mods/folium/dto.ts`、`test/unit/playback/previewLyricClock.test.ts`、`src/components/modal/settings/pages/RemotePage.tsx` 本仓都不存在 |
| 版本号、README、代码地图、发布草稿模板、上游计数快照 | `3b91924f1` `54fc07144` `7a93f626c` `86b2b6c37` `8fd9c7f1a` `dae8d238a` | 不取 | 本仓文档与版本自己维护 |

### 已跟进（2026-11-25，分支 `upstream/20261125-batch9`，base `35427da71`）

按用户 2026-11-25 的批复把五笔全取了，在独立分支 `upstream/20261125-batch9` 上做（主仓当时有兄弟会话在改 `AGENTS.md`、`AI-CODE-CONTRACT.md`）；并发会话收工后，**2026-11-26 已合入 `main`**（merge `dd98ec3e4`，分支已删除）。

- `ab852b02c` → `634cc947c`，1 文件 20+/15−，cherry-pick 干净。
- `d5dfe0bc9` → `44e833f09`，3 文件 172+/14−；`electron/main.cjs` 的冲突块是上游新加的 `vi` 崩溃文案（本仓已删越南语），整段删除。
- `93516ac8e` → `bc732498b`，12 文件 85+/27−（含新增 `test/unit/i18n/literalKeys.test.ts`）；除上游两处修正外，按扫描结果把本仓 24 处字面键名指到已有键，并补 `localMusic.reorderFailed`、`options.browserCacheCleared` 两条缺文案。
- `64feb29b1` → `6fcc36077`，22 文件 289+/51−；`chorusResolver.ts` 本仓不存在，只有它驱动的测试一并删除。
- `f83b12092` → `078c906e2`，18 文件 130+/12−；与未取的倾斜开关同批行冲突 10 处，只挑 `homeFinite`。
- 门禁：`npx tsc --noEmit` exit 0；全量 `npx vitest run -c vitest.config.ts` 829 文件通过 / 1 跳过、9758 用例通过 / 1 expected fail / 24 跳过（53.52s，rebase 到 `35427da71` 之后重跑）；dedicatus 新问题 0（基线 38）；offline 合计 0 处（25 ALLOW）。**2026-11-26 合入 `main` 后复跑**：`tsc` 0；全量 829 文件通过 / 1 跳过、**9,891 用例通过 / 1 expected fail / 22 跳过**；dedicatus 新问题 0；offline 0 处。
- 未验证：副歌刻度在真实歌词下的位置（需要同时有 TTML 行级时间和副歌行的歌）、有限墙拖到尽头的观感、莫奈歌名阴影在 4K 与窄窗口下的观感、崩溃弹窗要真被安全软件拦一次才看得到。

## 2026-11-23 复核（第八批）：`847bb51dd..ccfe82140`（main，382 个提交）

最新参考 `ccfe82140`（2026-11-23，本地镜像 `main`）。范围里 382 个提交、337 个非 merge，是至今最大的一批：**244 个是音源模组体系（folium-2）**——把 qq/网易云/ytm/spotify/酷狗/汽水/飞牛/波点搬进 `sources/<id>/`、宿主撤掉各家静态注册与主进程桥、加「设置 → 音源」页与安装包；29 个是 **Folia 聚合歌单**（跨音源聚合成一份歌单，`4b355affc` 起了 JSON 文件格式）；13 个是首页两级页签。这三块都建立在「有多个在线音源」之上，本仓按「没有的功能默认不跟」整块不取。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 音源模组体系：`sources/` 迁家、宿主撤掉各家静态注册/主进程桥/IPC/preload、音源清单与安装包、开箱引导「你用哪些平台听歌」、社区模组开关 | 244 笔（`f9d869dbe`、`01677624c`、`558a0c328`、`1dc097c09`、`00f2a45f7`、`3d68af3a8`、`a0facd07a`、`b115490e0`、`ba26e592e`、`601ea71e0`、`09ea9ae72` 等） | 不取 | 全部落在 `sources/*`、`electron/modSystem/`、`src/mods/`、`packages/folium-source-kit/`、`docs/folium/` ——本仓这些目录都不存在；且是为在线音源服务，与零出网冲突。同批唯一的共享文件只有四份 i18n（在删各平台文案） |
| Folia 聚合歌单：按条目存、JSON 文件格式与导入导出、跨窗口同步、集合页「存成 Folia 歌单/从原歌单更新」、收藏框两栏 | 29 笔（`4b355affc`、`20298b49e`、`a837337bb`、`e8c073de1`、`40aa223e0`、`182b9d903`、`ded3c1518` 等） | 不取 | 「聚合」的前提是跨音源取材；本仓只有一个本地来源。`bee8da30c`（38 文件 265+/821−）还把本地歌单并进聚合歌单、删掉 `LocalPlaylist` 与旧服务，方向与本仓相反——本仓刚把歌单迁到独立表 `appDatabase.local_playlists` |
| 首页两级页签、在线组页签当音源切换器、窄档短标签、信息条记住二级页 | 13 笔（`7e035a8f7` 15 文件 481/63、`8afd12963`、`48830ff01`、`8a271373a`、`e6fb50df3`、`cebba12ed` 等） | 不取 | 两级页签是给「本地组 + 在线组」用的，本仓首页只有本地页签；离线后这一套模型没有第二种页签可放 |
| 导入的文件夹读不到时，重扫不再把里面的歌当成已删除 | `066d223b6` | **取（分支 `upstream/20261123-folder-unavailable`）** | 9 文件 475+/14−（含 296 行单测）。原来遍历目录时把读取错误吞成「空目录」：移动硬盘没插、NAS 离线时重扫，整夹的歌被删、存空快照，歌单行随后被清，盘插回来也回不来。新增 `LocalFolderUnavailableError`（unreadable/empty）、读不到的子目录沿用上次快照分支、`resyncFolder` 加 `announceUnavailable`。本仓 `localMusicService.ts` 分叉 258/239 且清歌单走 `removeDeletedSongIdsFromPlaylists`（上游用 `removeDeletedLocalSongsFromFoliaPlaylists`）→ 需手工解；`localLibraryAutoScan.ts` 只差 1/7 行 |
| 浮动播放器自定义按钮面板在浅色模式下用白字 | `76e764ccd` | **建议取（待用户点头）** | 1 文件 5+/1−。面板 portal 到 body，拿到的是歌曲主题色（深色封面取出的白），底色按 `isDaylight` 是白玻璃 → 白字白底。改成自己定墨色。本仓同文件分叉 23/13（多了 `glass.on` 分支），改 5 行 |
| 导入文件夹的自动增量扫描默认开启 | `f632b9a54` | **取（分支 `upstream/20261123-folder-unavailable`）** | 1 文件 2+/2−，本仓 `useLocalLibrarySettingsStore.ts` 与上游父节点逐字节一致，可干净 cherry-pick。收益：新文件不用手点重扫；代价：默认多占目录监听句柄 |
| 整张读完的列表重读失败后，定位仍按「读全了」回答 | `f88977fa6` | 可选，低优先 | 契约加可选 `tracksWhole`，Bravais 与 grid 各一行；但生产者是已删的 `onlineCollectionResource.service.ts`，本仓要落到 `createCollectionResource.service.ts` 才有行为变化 |
| 开发版 Vite 端口可指定、驱动补悬停/选文件/拖动三个命令 | `bf0ddb813` | 可选 | 3 文件 58+/13−，`dev/run-desktop/driver.mjs` 本仓有（312 行）；只影响开发与 UI 测试，用户无感 |
| 「远程控制」改叫「妙控窗」、代码地图、组件用例跟到新行为 | `28097ed85`、`0be8dbb23`、`cc12c2302` 等 | 不取/暂缓 | 命名是产品决定，且本仓遥控窗口的文案自己维护；用例与探针改的是在线与音源外置后的行为 |

### 已跟进（2026-11-23，已合入 `main`，base `f3cad7d53`）

按用户 2026-11-23 的批复只取两笔（`066d223b6`、`f632b9a54`），`76e764ccd`（浮动播放器浅色白字）不要；在一个干净分支上做，base `c77283401`（主仓当时 `git status --porcelain` 为空），合并前分支 rebase 到 `f3cad7d53`，再 `git merge --ff-only`。

- `066d223b6` → `19dd958f6`：9 文件 484+/18−。冲突七处，按本仓现状解：i18n 取上游四条新文案（`folderUnreadable`、`folderScanEmpty`、`folderUnavailableNote`、`playlistExportSkipped`），`vi.ts` 保持删除（本仓 `747212506` 已去掉越南语）；`LyricsPage.tsx` 只带 `LocalFolderUnavailableError` 那个判断，不带上游同一条 import 里的在线音源状态；`localMusicService.ts` 保留本仓 tombstone 回领与 `removeDeletedSongIdsFromPlaylists`（上游用同功能的 `removeDeletedLocalSongsFromFoliaPlaylists`，本仓已随 Folia 歌单一起删），`resyncFolder`/`resyncAllFolders` 保留本仓 `force` 选项、叠加上游的 `announceUnavailable`；上游测试里对 `removeDeletedLocalSongsFromFoliaPlaylists` 的 mock 断言，改成播种一份真歌单再断言行数。
- `f632b9a54` → `ce8b94b71`：1 文件 2+/2−，`autoScanEnabled` 默认改 `true`（已存的选择照旧生效）。
- 门禁：`npx tsc --noEmit` exit 0（分支与合并后的 `main` 各跑一次）；`test/unit/{services,stores,i18n,settings}` 99 文件 894 用例通过；全量 `npm test` `Test Files 1 failed | 808 passed | 1 skipped (810)`、`Tests 1 failed | 9553 passed | 24 skipped (9578)`——唯一红是 base 上就有的 `test/unit/dedicatus/contracts/appearanceConfig.test.ts`（D511：兄弟会话 `b8d4992c9` 新增的 `random_background_mode_per_song`、`random_background_modes` 未登记进 `APPEARANCE_DESTINATIONS`），与本批无关；dedicatus 新问题 0（基线 38）；offline 合计 0 处（25 ALLOW）；`check-core-boundary` 跳过（M1.1 之前）。
- 未验证：真拔掉移动硬盘 / 断掉 NAS 之后重扫一次，确认歌还在、快照没被清空、盘插回来不重复导入；自动扫描默认开启后首次开窗有没有额外目录监听开销。

## 2026-11-21 复核（第七批）：`c6560bced..847bb51dd`（main，19 个提交）

最新参考 `847bb51dd`（2026-11-21，本地镜像 `main`）。19 个提交里 6 个是 merge 节点，真实新提交 13 个。**本轮 0 个可取**：13 个提交动到的 30 个文件里，本仓只剩 `src/App.tsx` 与四份 i18n，且 App 那 13 行依赖已删的搜索 store。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| grid 紧凑档十笔（页头居中、去搜索框间距、logo 居中/隐藏、顶部胶囊改收纳按钮、导航布局、留出窗口控件高度、队列拼贴按钮位置、搜索框体验） | `fd24b1763` `2add09c4d` `446981951` `aaeb7b0d4` `c17c6fe46` `78704b712` `c329c6c3d` `e46a4d3ea` `de2b59b2e` `721e9cb82` | 不取 | 十笔几乎全改同一个文件 `src/library/suites/grid/home/Grid3D.tsx`（`c329c6c3d` 另带 `HomeSearchHistory.tsx`），本仓 `src/library/suites/grid/` 整个 suite 已删、只剩 bravais 卡片墙，文件不存在；i18n 只加 `navMenu`、`searchButton`、`searchClose` 三个 grid 专属键 |
| 搜索滚到底自动加载；本地与 Navidrome 分页并支持专辑、歌单（#1307） | `865fb1e25` | 不取 | 9 文件 474+/86−，其中 5 个落在已删的搜索架构（`src/components/app/search/{SearchWorkspace,SearchResultsList,SearchCollectionRow,localSearchCollections}.tsx`、`src/stores/useSearchNavigationStore.ts`），`src/services/navidromeService.ts` 是在线平台。唯一可能独立站住的 hunk 是 `src/components/app/playback/start/usePlaybackQueueController.ts` 的 68 行，但那个 controller 本仓也没有（播放链在 `src/player/`）。本仓搜索是另一套：`src/library/search/searchLocalLibrary.ts`、`src/library/suites/bravais/bravaisSearch{Store,Route}.ts` |
| issue 限期拆分、到期自动关闭 | `0d02e4379` | 不取 | 14 文件全在 `.github/scripts/triage/*`、`.github/triage/config.json`、`test/unit/triage/*`，本仓这三个位置都没有；只服务上游 issue 机器人，与播放器无关 |
| 搜索 store 的 mock 补一行 | `ca300d9ac` | 不取 | 只改 `test/unit/playback/onlinePlaybackStop.test.ts`，该文件本仓不存在 |
| 6 个 merge 节点与 `v0.7.29` 之后的版本改动 | — | 不取 | merge 只把 main 并回 PR 分支；版本号与文档本仓自己维护 |

### 第六批（未落盘，讨论中）：`e7be5f97a`

上游「本地自建歌单可调整歌曲顺序」（#1247，39 文件约 1200 行）只做过只读判定，没有落盘，也没有提交：存储层那半（把歌单读改写塞进 Dexie 双表 rw 事务、缓存行 `local_playlists`）本仓已迁移到独立表 `appDatabase.local_playlists`，取回是倒退；可取的是 UI 层四个新文件（`src/components/local-playlist-order/`，拖整组/暂存区/撤销重做/自然序/保存前版本比对）与命令入口，且入口要从 grid 换到 bravais。等用户定。

## 2026-11-18 复核（第五批）：`619cd7955..a8885a875`（main，29 个提交）

最新参考 `a8885a875`（2026-11-18，本地镜像 `main`）。29 个提交里 6 个是 merge 节点，真实新提交 23 个。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 墙体熄灯在日光主题下压暗而不是变白 | `33b831a8d` | **取（已入 main）** | 纯 CSS 4 文件 32+/10−，`--3way` 直接过。用户可感知：日光主题下熄灯不再把海报蒙成白、磁贴间不再露白线 |
| 分轨调音台：音效窗口加四轨推子（人声/鼓/贝斯/其它 0.0–2.0×），worklet 在 deck 的元素与 ReplayGain 之间发声 | `8f8e73a08`…`f7c77cb2b` 共 16 笔（含 `dev/stemSplit/` 原型 2 笔） | **取（已入 main，用户点名）** | 剔掉纯 dev 原型后 44 文件 3847 行、10 个新文件，落地 15 个提交（13 笔 cherry-pick + 2 笔自写的存储键登记/快照 + 1 笔权重随包）。只跳过 `8f8e73a08`、`bdac8103e`（只动 `dev/stemSplit/*`）与 `f7c77cb2b`（上游检查规则维护 + opencc 子路径，与本功能无关）。用户可感知：把人声推到 0 就是伴奏/卡拉 OK，推子拖动不重渲染整棵 App |
| 原生毛玻璃在 Win11 22H2 之前禁用 | `4eed1a5f1` | 可选 | 10 文件 51+，新文件 `src/utils/nativeBlurSupport.ts`；但 `electron/main.cjs`、`preload.cjs`、`GraphicsPage.tsx` 三处冲突（本仓这三个文件分叉 316/1823、5/96、37/20）+ i18n 4 键。收益只落在 Win10 / 早期 Win11 |
| 界面缩放开关与固定挡位（#1264） | `a40d496f7` | 暂缓 | 27 文件 357+，依赖本仓未移植的 D190 设置锚点表（`src/utils/settingsAnchorModel.ts`），另有 `utils/uiZoom.ts`、`services/uiZoomRuntime.ts` 两个新文件；`bootstrap.tsx` 已是冲突态。要做先移 D190 或把依赖手改成不查锚点表 |
| Folium 1.10：`folium.theme` 读当前主题、按颜色做主题、模组主题盖在歌曲主题上（#1284） | `1e4557ce8` `04efc2c56` | 不取 | 28 文件里 22 个在 `mods/`、`src/mods/`、`electron/modSystem/`、`docs/folium/` ——本仓这些目录已删；剩 6 个文件离开模组系统没有意义 |
| 代码地图同步 | `218ef5ab8` `dd5624ab5` | 不取 | 本仓文档自己维护 |

### 已跟进（2026-11-18，已合入 `main`，base `6dca4ea1a`）

- `33b831a8d` → `9a28e8572`：4 文件 32+/10−。门禁：tsc 0；`test/unit/library` + `test/unit/theme` 97 文件 911 用例通过；dedicatus 新问题 0（基线 42）；offline 合计 0 处（25 ALLOW）。未验证：日光主题下真的熄一次灯看观感（尤其是全透明的缝档与窗里开着 visualizer 的那张卡）。
- 分轨调音台（16 笔里取 13 笔，另 3 笔自写）：`f5f741a33` `ea6f41f70` `3d66b5de7` `dd64c2d8d` `d82f1cf45` `29cf52da9` `d1aca7d7c` `a537b0e61` `fb16d11b4` `3eb74eef7` `070a6aa16` `186890d39` `553a2aa84` `e55bdef6b` `c79396449`。冲突三处：`storageKeys.mjs`（取 ours 后另提交登记 `web:folia_stem_mixer_enabled`、`web:folia_stem_mixer_gains`）、`storeContract` 快照（取上游那份后按本仓实际读写的键重生成）、`eslint-suppressions.json`（必须保留本仓那份——上游是 13,493 行，本仓 8,090 行；中途误取上游版本，已 `git checkout HEAD~1 --` 后 amend）。门禁：tsc 0；`test/unit/{analysis,stemMixer,stores,command-palette}` 72 文件 735 用例；全量 `npm test` 757 文件通过 1 跳过、9114 用例通过 10 跳过；dedicatus 新问题 0（基线 42）；offline 0（25 ALLOW）。未验证：真机听感（分离质量、推子扫动有没有咔嗒、CPU 与 GPU 两条路的切换）、整首分离的耗时与内存。
- 分离权重随包：`81d9dec75`。`build:electron`/`build:electron:dir` 改跑 `npm run models`（两个都拉、按 sha256 校验），`packaging/portable/electron-builder.json` 把 `htdemucs-wgsl.bin` 也列进 extraResources。实测打包 exit 0，`win-unpacked` 498,099,162 B（475.0 MiB），`resources/models/` 132,941,417 B；`modelsPresent()` 对产物里的 models 目录求值 `{beat_this:true, htdemucs:true, htdemucs_gpu:true}`，对空目录全 false。未验证：真开窗后设置页与推子的加载（本机启动打包产物后进程立即退出，未定位原因，启动验尸留待开窗那一轮）。

## 2026-11-17 复核（第四批）：`1f73b512e..619cd7955`（main，43 个提交）

版本情况：`v0.7.29`（`4c4c3c3be`）已出，只动版本号、新特性列表、用户指南与部署目录的版本文件，不取。`7dfd28781..619cd7955` 看着有 66 个提交，但大半是此前已并入的并行分支提交；真实新增从上一批的终点 `1f73b512e` 起算：43 个，其中 34 个有实际改动、9 个是 merge 节点。

判定口径仍是「本仓没有的功能默认不跟；只有本地播放、UI、或对现有功能的新特性才进讨论，讨论前不擅自移植」。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 行级 TTML 按字估算时间，折行后不再几行同时扫字 | `b36ad1330` | **取（本轮已移植）** | 2 文件 55+/0−，`ttmlConversion.ts` 与上游父节点只差 Prettier 换行（本仓有一批文件是单行长 import）。用户可感知：导入行级 TTML（苹果导出的逐行歌词）后折行不再几行同时点亮 |
| 隐喻（Metaphor）新样式，十个提交 | `8a08fc11b` `a20084394` `381658479` `9f2545a5d` `c7684fbe6` `20e130a4d` `d6dd562cc` `dc80ecaae` `8006b40f6` `0a84c5169` | **取（本轮已移植，用户点名）** | 新样式不是修 bug，本该先讨论；用户 2026-11-17 明确要求取。29 文件里 22 个在自己目录，对外只碰 `visualizerModes.ts` 一行、四份 i18n 各 17 行、`beatEffects.ts`、`LivePicture.tsx`、`dev/perf/scenarios.mjs` 与几个快照；另新增 `src/utils/whenIdle.ts`。约 6200 行 |
| 集合页倾斜开关（`library_wall_collection_tilt`，默认开） | `55551b1d9` | 可做，本轮未取 | 18 文件 99+/7−，`bravaisTilt.ts` 与上游父节点一致，但 `useLibraryWallLookStore`、`BravaisWallGroup.tsx`、`command-palette/types.ts`、四份 i18n、`appearanceDestinations.mjs` 均已分叉，`git apply` 与 `--3way` 都不行，要手工解 4 处 + 3 键 ×4 语言 + 3 测试 2 快照 |
| D190 三组重构（`colorMix`/`textMeasureCache`、设置锚点表、置顶命令偏好各自挪到 `src/utils`、`src/stores`） | `3878da6ce` `5f0b152ff` `dfdadcb9c` `9c18f77a8` `58e814a4c` `5f0409210` | 延后 | 纯挪文件 + 改 import，114 文件但只动引用行；收益是剪掉 2–3 条 dedicatus 基线条目，用户无可感知。70 个引用方里 10 个落在已删目录，要挑出来 |
| OBS 链接的外观配置码改放 URL 片段 | `e5d9cafeb` | 延后 | 动机是网页版部署在托管平台时查询串超长导致新 OBS 源 404，本仓是桌面端、链接指本地，收益需重估；且上游把浏览器源拆成两个组件，本仓只有一个 `ObsBrowserSourceApp.tsx` |
| 电台墙十一个提交（手势、频谱、信号包、进场性能、审查修复） | `714399200` `a1cf58585` `312ec9a6d` `576d8e59e` `62e9fca13` `4cd4fd722` `c70f37571` `d61fbdad9` `06efe715e` `dc0e3b163` `ba6a26fd1` | 不取 | 主力文件在已删的 `src/components/app/lattice/radio/`。`a1cf58585` 混着歌词收益（字号试探改二分、测量缓存跨挂载共享），但与电台墙频谱揉在同一文件集且 `latticeLyricRaster.ts` 已分叉，只记下「字号二分可单独重写」，不取整提交 |
| release / readme / 代码地图 | `4c4c3c3be` `4858dfee6` `239332115` `619cd7955` | 不取 | 版本号与文档本仓自己维护 |

### 已跟进（2026-11-17，已合入 `main`，base `3a78a08c3`）

两笔按主题分开（12 个提交，含文档一笔），`git am` 一次通过、无冲突；合入时主仓另有别的会话的未提交改动，与本批文件不重叠。补丁与 READY 留在 `upstream-patches/20261117`，供对账与回退。

- F1 `b36ad1330` → `0c08b9aee`：2 文件 55+/0−。门禁：tsc 0；`test/unit/lyrics` 47 文件 685 用例通过；dedicatus 新问题 0（基线 42）；offline 合计 0 处。未验证：真实行级 TTML 文件导入后播放页的扫字观感。
- F2 十个提交 → `e676317a4` `3963bcadf` `89c1978b7` `7b70b1848` `4df3dbd1f` `87a254631` `c2880c437` `6a43ae71d` `7f4e3ae87` `7c5df2739`：新增 20 个文件、共用面 18 个文件，合计 38 文件 5929+/24−。逐笔 `cherry-pick -x` 无冲突（i18n 与快照自动合并）。门禁：tsc 0；`test/unit/visualizer` + `test/unit/command-palette` + `test/unit/stores` 224 文件 2573 用例通过；合入后全量 `npm test` 752 文件通过 1 跳过、9184 用例通过 8 跳过；dedicatus 新问题 0；offline 0。未验证：新样式在真机上的观感与帧率（需要在 23 套样式里切到「隐喻」逐段看，含纯音乐长间奏与关键字着色开关）。

## 2026-11-16 复核（第三批）：`ceb85eff..1f73b512e`（main，21 个提交）

版本情况不变：最新 release 仍是 `v0.7.28`（`a44758bb`），这批全在 `main` 上。21 个提交里 8 个是 merge 节点，13 个有实际改动。

判定口径按 2026-11-16 定下的规矩：本仓没有的功能默认不跟；只有在**本地播放、UI、或对现有功能的新特性**上才进入讨论，且讨论前不擅自移植。下表的「文件对得上」指该提交动到的文件在本仓 `HEAD` 与上游提交父节点逐字节一致，可以直接 cherry-pick。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 封面主题取色按面积聚类、强调色改在 OKLCH 生成 | `dae91ddc1` | **推荐，最干净** | 7 个已有文件与上游父节点逐字节一致，另有 2 个新文件（`src/utils/oklab.ts`、`colorExtractor` 新测试）。用户可感知：封面选出的主题色更接近封面本身，强调色不再发脏。代价：9 文件 510+/108−，超 600 行要拆两提交 |
| 播放条音量键点开后音量条落在鼠标下 | `6233673c4` | **推荐，小** | 4 文件里 3 个一致，只有 `CommandPalette.tsx` 分叉；点完音量键不用挪鼠标就能拖。92+/4−，0.5 小时 |
| 可视化选择器「选择后保持打开」、选择器不再全屏模糊 | `0a62df74a` `921b29352` `20fb71c9d` | **推荐，小** | 5 个核心文件一致；连续试几种可视化不用反复开面板。代价：新增存储键 `visualizer_picker_keep_open`，要按 D507 登记 `dev/dedicatus/storageKeys.mjs` 与 `storeContract` 快照；`types.ts`/`useCommandPaletteContext`/四份 i18n 需手工并（都正在被别的提交改）。73 行 |
| 切歌时少渲染几次整棵 App（倒计时挪出 App、自动分词搬进 host） | `36c7d55a7` `54e22532a` | **讨论：收益大、冲突中** | 生产构建一次切歌 App 渲染播放页 12 → 7、海报墙 9 → 7。代价：`src/App.tsx` 已分叉（在线移除、OBS 关死 `isObsBrowserSourceRendering = false`），OBS 那一半本仓没有落点，只能取倒计时与分词两部分；净 ~11 文件 300 行 |
| 点击穿透时锁旁边加窗口置顶键 | `35f5dda16` | **讨论：新按钮** | 本仓点击穿透整套都在（`ClickThroughMediaControls`、热区、`main.cjs`），但没有主窗口置顶键。5 文件 144+/18−，`AppShell.tsx` 与 `electron/main.cjs` 已分叉，需手工并 |
| 遥控窗口设置独立成页、歌词可设两对四行 | `204137289` `921c6a65f` | **讨论：最大** | 本仓有遥控窗口，但设置还挤在 `DesktopPage`，歌词是自动拟合行数。代价：30 文件 808+/93−，必须拆 2–3 提交；22 个文件已分叉（设置导航、四份 i18n、命令面板契约快照、`electron/main.cjs`），2–3 天 |
| Apple Music 曲末 `stopped` 也算播完 | `373bcf248` | 不取 | 在线平台 |
| 电台墙按设计稿细化、审查修复 | `0140f697d` `d06ba92ae` | 不取 | 本仓没有 `src/components/app/lattice/radio/`，且挂私人 FM |
| 合并节点 | `101519043` `1365eee5f` `a755f88a3` `c0a2b39f5` `a8db882e0` `fb99fbb38` `9edbc7682` `1f73b512e` | 不取 | 无独立内容；`20fb71c9d` 是 lint 抑制清理、`921b29352` 是选择器存储键登记，分别跟随 `0a62df74a` |

建议顺序（等用户点名再动手）：`dae91ddc1` → `6233673c4` → `0a62df74a` 三件小且干净的先做；`36c7d55a7`+`54e22532a` 次之；`35f5dda16`、`204137289` 需要单独排期。

### 已跟进（2026-11-16，已合入 `main`，base `af54e47fb`）

四组按文件判定移植完，八提交已按序 `git am` 进 `main`（合并时主仓另有别的会话的未提交改动，与本批文件不重叠，未受影响）。补丁与 READY 留在 `upstream-patches/20261116`，供回退与对账。

- E2 `dae91ddc1` → `4f038b4ab` + `3fca5d047`：9 文件 510+/108−，拆两笔（OKLab/OKLCH 数学与取色聚类；强调色与调色板面积）。门禁：tsc 0、相关 vitest 3 文件 24 用例。未验证：真实封面上选出的主题色观感。
- E3 `6233673c4` → `9d2531b69`：4 文件 92+/4−，`CommandPalette.tsx` 自动合并（本仓只有那一处上下文分叉）。未验证：实机点音量键后能否真的不挪鼠标就拖。
- E4 `0a62df74a` `921b29352` `20fb71c9d` → `f60eb8cc1` `15a6ce21c` `336560c17`：15 文件 75+/3−。存储键 `visualizer_picker_keep_open` 已按 D507 登记进 `dev/dedicatus/storageKeys.mjs` 与 `storeContract` 快照；上游同条还登记了 `web:folia_perf_check_offered`，本仓没有那个功能，没搬。门禁：tsc 0、`test/unit/command-palette` 与 `storeContract` 31 文件 343 用例。
- E1 `36c7d55a7` `54e22532a` → `1cb13234d` `a58c7cd3b`：13 文件 394+/160−。OBS 那一半没有落点（本仓没有 `useObsBrowserSourcePublisher`，`src/utils/obsBrowserSource.ts` 的 `resolvePublishedObsCoverUrl` 也就取不到调用方），只取倒计时进 store/host 与自动分词搬进 `AutoLyricSegmentationHost`；`App.tsx` 冲突处保留本仓的 `LatticeFmNotice`。门禁：tsc 0、`trackEndCountdown` 8 用例与 `useTrackEndCountdown` 3 用例。
- 全量门禁（合入后的 `main`）：tsc 0；`npm test` 743 文件通过、1 跳过，8980 用例通过、8 跳过；dedicatus 新问题 0（基线 42）；offline 合计 0 处。分支上的同一批在 rebase 到 `af54e47fb` 时也跑过一遍：742 文件、8843 用例全过（差的那一个文件是主仓未提交的 `frameBudget.test.ts`）。
- 未验证汇总：以上四组都没有开窗实机看（E1 的渲染次数按上游生产构建口径，未在本仓重测）；E1 的 App 渲染 12 → 7 是上游口径。
- 镜像继续前进到 `7dfd28781` 之后（`1f73b512e..7dfd28781` 共 11 个）全是电台墙与私人 FM（`445e5ca33` `1813b3356` `402bba927` `3ec125565` `ce15601b1` `32d974f14` `486e547e4` `c8eec3e08` `218554fe9` `adf637f08` `7dfd28781`），按「在线平台不跟」未取；其中 `ce15601b1` 的倾斜按压动效、`3ec125565` 的发射点频谱若将来做本地卡片墙可再按文件拆。

## 2026-11-15 复核（第二批）：`045419a0..ceb85eff`（main，13 个提交）

版本情况不变：GitHub 最新 release 仍是 `v0.7.28`（`a44758bb`），这批全在 `main` 上，没有新 tag。

13 个提交是两块：PR #1243「电台墙成为 Lattice 的第二种形态」+ PR #1244「同心圆转外层合成层」的性能修补，外加一次 codemap 同步。整批落在私人 FM / 电台墙这条线上：

| 上游改动 | 提交 | 判定 | 理由 |
| --- | --- | --- | --- |
| 电台墙（形态切换、问号卡渐变、频谱发射点、倾斜按压、FM 续歌、面板入口） | `445e5ca33` `3ec125565` `ce15601b1` `32d974f14` `486e547e4` `c8eec3e08` `402bba927` `1813b3356` | 不取 | 私人 FM 是在线平台，本仓没有 `src/components/app/lattice/radio/`，也没有 FM UI；整块墙面要连 provider/队列一起搬，违反原则 2。`32d974f14` 的点击/空格事件修复也只在墙面内成立 |
| 同心圆旋转改转外层合成层（`will-change`，翻牌不再卡） | `09362c0dc` | 不取，思路记下 | 只改 `RadioBackdrop.tsx`/`RadioWall.css` 与 probe；2560×1440 下十次切歌掉帧 25 → 7。文件都在 radio 目录，脱离墙面无法单独 cherry-pick；以后本仓有同类「SVG `<g>` 旋转压住主线程」再加合成层 |
| 合并与文档同步 | `adf637f08` `218554fe9` `ceb85eff9` `7dfd28781` | 不取 | 合并节点无独立内容；`7dfd28781` 只改 `docs/CODEMAP.md` |

结论：本批 13 个提交全部复核完，**没有可独立站住的本地部分**，不产生移植提交。对齐参考推进到 `ceb85eff9`。

## 2026-11-15 复核：`b0d2d74e..045419a0`（main，50 个提交）

先说版本：GitHub 上最新 release 仍是 `v0.7.28`（`a44758bb`，2026-11-11），`/releases/latest` 也指向它；`045419a0`（2026-11-15 17:46）是 release 之后的 `main`，没有 v0.7.29。所以这次真正的增量是 50 个 main 提交，不是一个新 tag。

判定仍按「本仓还存在的文件」来给。本仓 M2-08 正在改 `BravaisSeam*`、`BravaisSearch` 与搜索契约，缝相关的一律等 M2-08 落地后再动。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| 导入归属按索引预取 | `ac6ff0ab` | **值得，优先** | 一万首补元数据从十几分钟降到 2–5 秒；本仓 `localLibraryImportCatalog`/`localLibraryResolver`/`localLibraryNames`/`localSongRepository` 与基线一致，`appDatabase` 只多 30 行。代价：接 Dexie 迁移与回填、带 167 行对拍测试，0.5–1 天 |
| GPU 分析按实测 GPU 时间切片 | `61e427d1` | **值得，优先** | Windows 上 htdemucs 一段 3.9 秒音频从 3–16 秒降到 0.15–0.2 秒；本仓 `beatThisGpu.ts`、`htdemucsWgsl/runtime.ts` 与基线一致。代价：新增 `gpuSlices.ts` 与三个运行时接线，`dev/htdemucs-wgsl/coexist*` 本仓没有、可不带；需 RTX 机器验收，1–1.5 天 |
| Sonnet/花火/绘光滤镜跟随画布分辨率与抗锯齿 | `44c38489` `8b909952` | **值得** | 12+6 文件、约 190 行；本仓 Sonnet 文件与基线一致（`VisualizerSonnet.tsx` 有差）。代价：小冲突 + 实机看撕裂条带，0.5 天 |
| 本地首曲莫奈背景不停在原图 | `08c5df5c`（`082ddf27` 与之同树） | **值得** | 62 行，`monetBackgroundPipeline.ts` 与基线一致；取一个即可，0.5 小时 |
| 洗牌「一轮不重复」+「播放全部」拆两半 | `202efe16` | **可延后到 M3-06** | 队列正在重做；只值得拿 `shuffleRound.ts`/`useShuffleRoundTracking.ts` 的状态机，其余 45 文件里的命令面板与 i18n 不适合直接套，1–2 天 |
| 信息条动作按优先级直达、首页本地动作收进「⋯」 | `b845c209` | **等 M2-08 后** | 改 `BravaisSeam*` 与 `bravaisHome.css`，与正在做的搜索缝/列表直接冲突；落地后 0.5–1 天 |
| 设置紧凑档布局与 Escape 行为 | `4ba0d14a` `13b341b5` `c24c6087` | **可延后** | 本仓没有紧凑档导航，等于新增一套；1–2 天，不是当前瓶颈 |
| perfCheck 性能检测 | `071813ab` `0b070f75` | **可延后** | 1500+ 行、新 IPC 与主进程协作；3–5 天，等 M2 动效收口后再评估 |
| mockLibrary 模拟曲库 | `01d90ccd` | **可延后（测试线）** | 7 文件 250 行，对 `test/ui` 有用；0.5 天，交给测试会话 |
| dedicatus 默认 enforce | `b49ccd88` | **等 M1-04** | 只有一行，但本仓基线内还有 43 条；直接切 enforce 会让门红，基线清零后再切 |

不取：

- 搜索历史三连 `f4186634` `ee510e54` `0b400eb1`：M2-08 已定不做搜索历史。
- 私人 FM `af3dfc57`：本仓没有 FM UI，只有 i18n 残字。
- Apple Music 上传歌曲 `3d202afa`、YTM 注册表 `38255257`：在线平台已删。
- AI 设置 `91898150` `48d94117`：本仓没有 AI 设置页。
- 更新下载进度 `1bf5a10a`：本仓没有自动更新。
- grid 搜索历史 `ded133f7`：grid 已删。
- CI 滚动版 `5c1e6fa0`、i18n 卡拉 OK 词条 `2dbcb07e`：与本地 fork 无关。

### 建议顺序

1. `ac6ff0ab` 导入预取（用户可感知的启动卡顿）。
2. `61e427d1` GPU 切片（Windows 分离/拍点的硬性能）。
3. `44c38489` + `8b909952` 可视化滤镜；顺带 `08c5df5c` 莫奈首曲。
4. M2-08 收口后再看 `b845c209`；M3-06 时再借 `shuffleRound`。

### 已跟进（2026-11-15，已合入 `main`，base `31b3a868`）

本批四组已按文件判定移植完，九个提交已按序 `git am` 进 `main`；合并时 `types.ts` 已无冲突，A 不再等 M2-08。补丁与 READY 仍留在 `upstream-patches/20261115`，供回退与对账。

- A `ac6ff0ab` → `88a09755` + `f68eb5ab`：12 文件 660+/88−。本仓 `appDatabase` 已有 1.0 的产物泛化，另加 `version(1.1)` 建 `albumContextKey` 索引并回填；迁移测试补 v0.9 → 1.1。门禁：tsc 0、相关 vitest 2 文件 11 用例、dedicatus 新问题 0（基线 43）、offline 0。未验证：一万首真实曲库的端到端补元数据耗时（单测只覆盖索引路径）。
- B `61e427d1` → `7a0c49ee` + `37c9138a` + `e7cf926c`：21 文件 923+/146−。去掉本仓没有的 `dev/htdemucs-wgsl/coexist*`，`dev/beat-this-wgsl` 对照脚本跟着改；慢机保护（屏上连续 3 段慢于实时就本会话停掉分离）一并带入。门禁：tsc 0、相关 vitest 9 文件 88 用例、dedicatus 0、offline 0。未验证：本机有 RTX 5080 Laptop，但 `models/` 没有 htdemucs 权重和 `segments.f32`，真实分离的段耗时/掉帧/逐位一致未验收，只跑了单测。
- C `44c38489` `8b909952` → `3af80c1c` `5e019603`：18 文件 194+/33−。`VisualizerSonnet.tsx` 自动合并，只接 `antialiasMode` 与场景滤镜参数，本仓的挂载/尺寸逻辑未动。门禁：tsc 0、`test/unit/visualizer` 168 文件 1885 用例通过。未验证：实机看撕裂条带（要开窗占 GPU，本轮未做）。
- D `08c5df5c` → `ca405b25`：2 文件 62+/2−。`folia-cover://` 封面也按 CORS 加载，出图失败不再缓存。门禁：该文件 vitest 8 用例、tsc 0。未验证：重启后第一首本地歌曲的实机背景（需真实曲库）。

## 2026-11-12 复核：`a7e6208..a44758bb`（v0.7.28，28 个提交）

上游这 28 个提交分五类。判定按「本仓还剩什么」来给，不看上游本身的价值。

| 上游改动 | 提交 | 判定 | 理由与代价 |
| --- | --- | --- | --- |
| bravais 整层倾斜重构（倾斜抽成共用一套、歌单页 −4°、缝出血跟随内容、锚点垫量） | `ad2d8918` `0620e693` `ace2b7a5` `8ad9abac` `f47b0989` `8df5e190` `f86a88fa` | **值得，优先** | 卡片墙是本仓的产品核心，这批改动直接改观感；并且带来三个纯函数单测（`bravaisTilt.test.ts` 218 行、`bravaisTiltCull.test.ts` 581 行、`bravaisTiltReveal.test.ts` 146 行），正好补上 O2e 缺的墙测试。代价：`useBravaisPosterTilt.ts` → `useBravaisTilt.ts` 改名、`bravaisConstants/Frame/Stage/Camera/Focus` 若干处要解冲突（我们改过 seam row fit 与 account 槽） |
| 莫奈镜像 / 关闭肖像 / 自定义描述 / 三态显示 / 沿环翻译 | `2a83a712` | **值得，第二批** | 23 套样式全保留，莫奈在用；这批是莫奈的可见功能。代价：动 `src/types.ts`(36) 与 `appearanceCodec.ts`(102)，等于新增外观存储键，要按 D507 登记进 `dev/dedicatus/appearanceDestinations.mjs` 与四份 i18n；另有快照测试（`storedSettingsPins`、`modTuningKeys`）要一起收 |
| 封面尺寸规则（各平台主机规则、专辑墙保留原图、1024 档封顶 1200、莫奈与漫游背景用原图） | `8693bd7f` `bbc1f32d` `980ca434` `3ec117c9` `037e495f` | **部分值得** | 只取与本仓有关的两处：`src/components/wall/useWallPosterArtwork.ts` 的封顶 1200、`backgrounds/{monet,nomand}/entry.tsx` 的「背景用原图」。主机规则表（网易/酷狗/QQ/Apple/YouTube）随平台一起删，不取 |
| 外部播放器单曲循环（Soloist、Apple Music 自己转回开头的样子） | `34affd0e` `d6ab1402` | **不值得** | `externalPlayback.ts` 与本仓外部播放器桥一起已删 |
| fnmusic 两个中继集群、发布 v0.7.28、贡献者名单、代码地图同步 | `ac9e95c5` `a44758bb` `712b483a` `61b63221` | **不值得** | 平台已删；版本号与文档无意义 |

### 建议顺序

1. 修到绿灯之后先拿 bravais 倾斜（观感收益最大，且顺带补测试）。
2. 再拿莫奈那批（要动存储键登记表，单独一刀）。
3. 封面两处顺手带上，其余不取。

### 已跟进（2026-11-12，分支 `o2b2b-wip`）

按上面的判定实际 cherry-pick 了 9 个提交：

- 卡片墙倾斜七连：`5c42b761` `5b24368e` `f666995f` `751c6b04` `cde27aea` `19660dfa` `9b2d5bef`(封面) 之前的六个 —— `ad2d8918` `0620e693` `ace2b7a5` `8ad9abac` `47b09892` `8df5e190` `f86a88fa`。
  冲突全部落在我们已删的 `test/component/bravais*.spec.ts` 与 `libraryBehavior.spec.ts`，按删除处理。
  **带回三个纯函数单测**：`test/unit/library/bravais/{bravaisTilt,bravaisTiltCull,bravaisTiltReveal}.test.ts`，在本仓实测 50 个用例全绿（`npx vitest run test/unit/library/bravais/bravaisTilt*.test.ts`）。
- 莫奈：`218d0cf8`（原 `2a83a712`）——干净应用，`monetLayoutOptions` / `monetSettings` 两个单测在本仓通过。
- 封面封顶：`9b2d5bef`（原 `980ca434`）——冲突在 `src/utils/coverUrl.ts` 与它的单测，按上游版本整体接收。

遗留两件（归到 O2e）：

- `src/utils/coverUrl.ts` 现在带回上游的平台主机规则（酷狗/QQ/网易/波点/酷我）。这些分支在本仓永远不命中，属死代码，O2e 里连同它们的测试一起删，只留 `COVER_SIZE_STEPS`/`COVER_MAX_SIZE`/`getSizedCoverUrl`/`getOriginalCoverUrl` 与本地/Navidrome 规则。
- `test/unit/utils/coverUrl.test.ts` 现在经 `songFacts → songAvailability → providerRegistry` 撞到已删模块（这是 O2b-2b 的既有悬空引用，不是这次带进来的），修到绿灯时一起处理。

### 复核触发条件

上游发版（`release: v*`）或单日提交超过 15 个时重新跑一遍本文的表格。当前对齐参考点是 `b0d2d74e`，命令：

```
git -C ../folia-major fetch --quiet origin
git -C ../folia-major log --oneline --no-decorate b0d2d74e..origin/main
git -C ../folia-major diff --stat b0d2d74e..origin/main
```

判定口径：只保留「本仓还存在的文件」上的改动；落到已删目录（在线平台、登录、账号、grid/tui、外部播放器、mods）的一律不取。

### 2026-12-14 审计待复核（发布 0.8.2-1.1 之后）

- `.foliaignore` 落在用户曲库根目录：`localLibraryIgnoreFiles.ts` 用 `create: true` 写文件，和 AGENTS 第 5 条「不写用户的文件」正面冲突；设置页在移出数 > 0 时有保存前确认，但这是设计取舍，待人定。
- 歌单批量移除没有二次确认框，只有 9 秒撤销 toast；单曲一次点击即执行。是否补确认，待人定。
- ROADMAP 没记这批：视频导出、nomand 字效、调谐、忽略规则、批量移除五批只出现在 docs/plans 与提交里。
- 已修的小问题：StatusToast 关闭键 `common.close`、海报胶囊 `settings.title` 两个字面量键；6 处 lint（non-null、未用导入、catch 变量、恒真比较、目录句柄判空）；补回 appearanceCodec 漏掉的块体。
