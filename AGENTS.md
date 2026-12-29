# AGENTS.md

给所有进这个仓库的人与 agent 的规则。**先读这一页，再读 `AI-CODE-CONTRACT.md`（14 条硬规则）与 `docs/ROADMAP.md`（现在该做什么）。**

## 这是什么

`folia-lite`：一个**纯本地**的桌面音乐播放器，fork 自 [folia](https://github.com/chthollyphile/folia-major)（上游冻结在 `a7e6208`）。只播本机文件，不联网、不登录、不下载。可视化（23 套样式）是核心资产，约 12 万行，按第三方代码对待。

当前阶段：**M1 · 底板收口**（见 `docs/ROADMAP.md`）。M1 没做完之前不加新功能；M2 的界面批次可以与 M1 交错做。

## 五条不可协商的约束

1. **默认零出网。** `node tools/check-offline.mjs` 必须是 0。例外只有四处，都由主进程发起、渲染层只经 IPC 拿结果：①AI 助手——用户自己填的 API key 触发的请求（`electron/aiTextClient.cjs` 与 `electron/ai/*`，走 `electronNet.fetch`），密钥用 `safeStorage` 密封；②组件页的「下载」——用户自备的权重/运行时，地址只来自 `shared/modelManifest.json` 的镜像清单，下载后必须按 manifest 逐文件校验才落地（`electron/components/download.cjs`，见 `docs/plans/optional-assets.md`）。③歌手照片的「联网找图」——用户主动点「联网找图」后，主进程访问四个图片来源（`electron/artistPhotoSearch.cjs`：Wikipedia 的 `pageimages`、Commons 的 `generator=search`、Bing 图片结果页、DuckDuckGo 的 `i.js` 接口；都免 key、无登录。Google 图片没有可用的免 key 接口——它的结果页已是脚本壳，实测 200 / 95 KB / 0 个图片地址——所以用 DuckDuckGo 顶替）；候选图只在渲染层列成文字行，**必须由用户勾选**才下载落盘。下载只允许 https，且拒绝本机与内网主机（`localhost`/`127.`/`10.`/`192.168.`/`172.16-31.`/`169.254.`/`::1`/`*.local`），单张 ≤12 MB，落盘时短边不足 400 px 的图直接丢弃。④AMLL 在线歌词源——仅在用户打开「歌词工作台 → AMLL 在线获取」并主动发起搜索/取原文时，由主进程 `electron/amllClient.cjs` 请求固定的 `https://api.amll.dev`（只 GET `/v1/lyrics/search`、`/v1/lyrics/get`；不带 Cookie/凭据/API key，不跟随重定向，单请求 8 s 超时、不自动重试，搜索 ≤1 MB / 原文 ≤2 MB，可中止，不做磁盘缓存，不自动请求）；渲染层只经 `amll-lyrics-search` / `amll-lyrics-get` / `amll-lyrics-cancel` 三个第一方 IPC 通道，按发布契约 I2·例外（2026-12-25）登记。另允许「默认关闭的局域网遥控页 hub」（只做入站监听、独立端口 32110、不监听 3000、同源 token/会话 token 鉴权、6 位 PIN 配对只交换 token，仍只入站、不发起任何出网请求），按发布契约 I2·例外（2026-12-21）登记；仍禁止任何出网。要新增任何「会发出请求」的代码，先看这个检查器的白名单里有没有登记理由；没有就是不准。
2. **音频只有一个来源。** `PlaybackSourceRef` 只有 `{ kind: 'local'; mediaId }` 一支。不要为了让某个来源「也能播」而重新引入分支——播放链在 `src/player/`，只服务本机文件。
3. **逐帧值不进 React state。** 时间、频谱、包络走 `src/stores/motionSignals.ts` 的 `motionValue`，组件用 ref/canvas 画。
4. **不引新依赖，不改 `productName`。** `productName` 决定 `%APPDATA%` 路径，改了等于让所有用户丢曲库。运行时依赖只保留现有清单（见 `docs/packaging.md`）；2026-12-21 用户批准的例外只有二维码模块 `uqr@0.1.3`（MIT、零传递依赖），不得再加别的依赖。
5. **不写用户的文件。** 不改音乐文件的标签、不删用户的曲库目录；产物一律落在程序目录下的 `data/artifacts/`（见 `docs/plans/asset-storage.md`）。例外只有两类歌词侧车写入：①**AMLL 侧车保存**——用户在 AMLL 在线获取浮窗逐次点选并确认后，只允许写音频同目录、同名基线的 `.ttml` 侧车文件；已有同名文件必须确认覆盖；②**歌词批量导出**——用户在批量导出浮窗勾选歌曲、格式并确认后，只允许写音频同目录、同基线的 `.fia` / `.lrc` / `.vtt` / `.ttml` 侧车；已有同名同格式文件默认跳过，选择覆盖时须确认。两类都不删其他文件、不改音频与标签（按发布契约 I2·例外登记，2026-12-25 / 2026-12-26）。

## 分支与发版（2026-12-08 起）

**日常开发在 `dev`。`main` 是发布线，只在人要发版时才动。**

- 新功能、修复、重构：从 `dev` 切分支（或直接提交到 `dev`），合回 `dev`。
- `dev` 上的提交会带着完整历史留在本地；**远端 GitHub 上的 `main` 只有一个「发布快照」提交**，没有中间历史。
- 发版时（人明确说「发版」才做）：

  ```bash
  git switch main
  git merge --squash dev        # 只取树，不取历史
  git commit -m "Release x.y.z"
  git push origin main
  ```

- **不要** `git merge dev`（`main` 与 `dev` 没有共同祖先，`--allow-unrelated-histories` 会把 `dev` 的全部历史一次推上 GitHub，等于放弃「无历史发布」）；也不要在 `main` 上直接开发。
- `upstream` 远端已从本仓库移除（它原本指向 `../folia-major` 的本地镜像）；需要复核上游时用 `git remote add upstream ../folia-major` 临时加回。


## 禁改区（改之前先问人）

有些地方被修坏过不止一次。下面是**已经发生过事故、并立了规矩**的两处（第三条事故出现时，第三处也按同样格式加在这里）：

### 中间控制栏「书脊」（窄信息条）底部渐变

- **症状**：书脊内容底边与窗口底之间出现一条横向硬边（「上面玻璃、下面灰板」），而不是连续渐隐。
- **两次改动**：`34e1053d8`（2026-11-15，加 `MB_SPINE_BOTTOM_FADE`：`mask-image: linear-gradient(180deg, #000 0 calc(100% - 96px), transparent 100%)` 挂在 `.mb-root.mb-spine` 上）；`69ee9d3cf`（2026-11-17，把同一个 mask 搬到 `.mb-spine__cover` / `.mb-spine__scrim`、96→140，起因是真 bug：等高 mask 会把竖排最后的「展开」按钮一起淡掉）。
- **机制**：`.mb-root` 自带 82% 底色且 `overflow: hidden`；`cover` 的 140px apron 与淡出区间都落在 root 盒底之下被裁掉，渐变等于没写。
- **禁改清单**（未经人类确认不得动）：`MB_SPINE_BOTTOM_FADE` 这条 mask、`.mb-root.mb-spine` 的 `height/padding-bottom/overflow`、`.mb-spine__cover` / `__scrim` 的高度与 mask、`.bravais-seam:has(.mb-spine)` 与 `.bravais-seam-home-nav:has(.mb-spine)`、四个窄条共用的 `50% + blur(20px)` 那条。
- **正确改法**：mask 搬回 `.mb-root.mb-spine`，起淡点对齐 `padding-bottom` 的 120px（这样「展开」不会被吃）。
- **验收三条**：量 `.mb-root` 与 `.mb-spine__cover` 的 `getBoundingClientRect()` + `overflow`；在内容底边下方 1px `elementFromPoint` 应命中墙的封面而不是一条平色；目视连续渐隐且「展开」可点。
- 细节、两次提交的原样 CSS、实测 rect 与第六/七/八节全在 [`docs/seam-narrow-bar.md`](docs/seam-narrow-bar.md)。

**通用规矩**：同一处**症状**第三次出现时，停手，先写文档（症状 / 两次改动的原样代码 / 真实机制 / 正确改法 / 验收），再动代码。判断顺序固定为「先量 rect 与 overflow → 再 `elementFromPoint` 确认命中层 → 最后才动 CSS」。症状相同不等于原因相同。

### 音质 / 独占输出链路（2026-11-19 冻结）

- **症状**：独占输出下拖动进度条或切歌出现刺啦/顿挫/「只换标题从头放」/「进度条在跑但没声音」。这几类问题 2026-11-18～19 反复修坏过多次。
- **机制与结论**（完整版见 [`docs/plans/hifi-baseline.md`](docs/plans/hifi-baseline.md)）：
  - **「回独占」本身会弄坏流**：会话中途 `set_property audio-exclusive true` 会让 mpv 重开 WASAPI，要么 0.3–0.5 s 无样本（听作暂停），要么把当前这首从头放。只在**没有声音要保护的时刻**换输出：换歌（等新流 `audio-out-params` 到达后）与 stop/重启。
  - **中途切共享再要回不能重置坏状态**；同进程只有 `ao-reload` 能重建干净流。
  - **暂停钩子会打断切歌**（上一首按钮先暂停），任何「暂停就回独占」的钩子都会造成「标题变了、声音停几秒、从头放」。
  - **测量必须在干净状态**：用户重启后、纯扬声器、无 mpv 占用时，stock mpv 独占 seek 四档缓冲全部 0 条 under-run；脏状态同一命令 240–283 条。
  - **端点音量是硬件的**（`QueryHardwareSupport = 0x7`），独占下系统音量照常生效，**不得**再把端点音量折进 mpv 音量（曾导致 −40 dB = 没声音）。
  - `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 是**无害重试日志**，不是故障。
- **冻结文件**（未经人类确认不得改）：`electron/hifi/mpvSession.cjs`、`mpvArgs.cjs`、`stagedSources.cjs`、`hifiEngine*`、`hifiRouteTransport.ts`、`useHifiPlaybackBridge.ts`、`signalPath.ts`、`hifi-volume.md` 定的音量模型。
- **允许的改动**：纯文案 / 徽标视觉 / 新增只读诊断日志 / 在既有规则下加测试。
- **必须问人的改动**：任何会改变「什么时候 arm audio-exclusive」「什么时候 ao-reload」「音量在哪个域生效」的代码。
- **验收三条**：①独占下连切十首、连拖十次进度条，无刺啦/顿挫/从头放；②每次切歌后徽标回到金标（真直连）；③软件音量关时，改系统音量声音跟着变、信号链仍「已绕过」。

- **2026-11-25 深夜音质基线（当前，可回退）**：tag `hifi-ao-baseline-2026-11-25-night` → `bee56b853`。曲内拖动**不再拆建 WASAPI 独占设备**：mpv 默认带 `--audio-stream-silence=yes`，seek 落地后若那条输出仍有效就跳过 `ao-reload`。实验报告 [docs/plans/hifi-stream-silence-report.md](docs/plans/hifi-stream-silence-report.md)：C 臂（重建开关开 + stream silence）10/10 拖动 0 设备重开 / 0 掉共享 / 0 under-run、全程 `exclusive 44100/s16`；20 分钟纯连播与「边播边拖」soak 同样全绿。旧基线 tag `hifi-ao-baseline-2026-11-25`（`47dc27753`，每次拖动拆建设备、250–430 ms 刺啦）保留作回退。
- **仍被接受的残余（不是 bug，当前不修）**：暂停期间独占设备仍被我们占着（silence 不新增占用，这是独占模式的固有属性）。**禁止**未经人类确认改 under-run 风暴判定、改 arm/`ao-reload` 时机、或调 `--wasapi-exclusive-buffer`；要修必须先立项并给出探针对比（见 `docs/plans/hifi-output-regression.md`）。2026-12-24 已按用户确认修正短暂提示音被误判成风暴，见下条。
- **动音质必须先开分支**：任何碰 `electron/hifi/**`、`ao-reload` 时机、`audio-exclusive` 时机、`streamSilence` 默认值、音量域的改动，一律在 `feat/hifi-*` 分支上做，主分支保留上述基线；合并前必须跑 `dev/perf/app/` 的探针（≥50 次真实拖动）并给出前后对比，不接受凭听感的结论。
- **2026-12-24 短暂提示音容错（用户确认）**：`noteUnderrun` 只把 `NORMAL_PLAYBACK` 下同时满足以下条件的 under-run 认作风暴并退回共享 + `ao-reload`：同一 episode 内（相邻事件间隔 ≤400 ms，超过就结束旧 episode）首尾跨度 ≥3 s，且最近 500 ms 内至少 4 条。任何阶段的切换、错误停机、`stop`、重新绑安静窗都会结算或清空 episode；被放弃的短 episode（≥4 行）记一条 `[HiFi] ignored short under-run episode` 并计入快照 `ignoredUnderrunBursts` / `longestIgnoredUnderrunMs`。更短的 burst（ShareX、微信、系统提示音等任意短暂抢占独占流）不再降级或重开输出。改动限于 `electron/hifi/mpvSession.cjs`、`src/types/hifi.ts`、单测与文档，探针对比见 `docs/plans/hifi-output-regression.md`；`--wasapi-exclusive-buffer`、arm/`ao-reload` 时机与音量模型未改。
- **指标口径**：`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 只能说明「WASAPI 初始化遇到缓冲对齐并重试」，**不能**单独等价于「设备被关闭重开」或「听得到刺啦」。对外/新代码里改叫 `bufferAlignmentRetry`，另立 `aoRecreate` / `exclusiveLost` / `audibleGlitch` 等指标，别混为一谈（专家 2026-11-25 建议）。

## 目录地图

| 路径 | 是什么 |
|---|---|
| `src/player/` | 播放核：`sequencing`（顺序）、`useLocalAudio`（`<audio>`）、`useQueue`（读写 `usePlaybackStore`）、`useSongLyrics`、`useLocalLibrary`、`usePlayerCore`（组装） |
| `src/components/visualizer/` | 23 套可视化 + 宿主。**当第三方目录**：只做定点改动，不重构 |
| `src/components/app/` | 外壳：库界面、面板、对话框、播放页、命令面板、历史 |
| `src/components/modal/` | 设置弹窗（`settings/pages/*` 一页一个文件） |
| `src/library/` | 库的领域层：`core/`（契约与服务）、`app/`（端口与宿主）、`suites/bravais/`（唯一保留的卡片墙） |
| `src/services/` | 本地能力：曲库扫描、封面、歌词解析、分析（拍点/分离）、automix、备份 |
| `electron/` | 主进程：窗口、协议（`folia-cover://`）、HiFi/mpv、缓存、便携路径 |
| `dev/dedicatus/` | 边界检查、存储键登记、IPC 登记、lint |
| `tools/` | `check-offline.mjs`、`import-closure.py`、`check-core-boundary.mjs` |
| `docs/` | 索引在 `docs/README.md`；计划在 `docs/plans/` |

## 常用命令

```bash
npm run dev:electron      # 开窗开发（vite + electron）
npm run typecheck         # tsc --noEmit，必须 0
npm run test              # vitest 全量
npm run dedicatus         # 边界/登记表检查；-- --prune 删已修的基线项
npm run lint              # ESLint（真问题，不是抑制清单）
node tools/check-offline.mjs --summary
node tools/check-core-boundary.mjs
```

打包见 `docs/packaging.md`。**`vite build` 必须 `ELECTRON=true`**，否则 `base` 是 `/`、打包后白屏。

## 交付纪律

- 一次改动**一个主题**，文件数超过 15 个先拆。
- **不要随手跑全量测试**（2026-12-10 人定的规矩）：除非人明确要求，日常改动只跑**相关的**测试文件 + `typecheck` + `dedicatus`；全量 `npm run test` 只在发版、交接、或人点名时跑——一个小改动跑全量要一分多钟，纯属浪费。
- 三份门必须自己跑过再报完成：`typecheck`、相关测试、`dedicatus`；碰了渲染层再加「开窗看一眼」。
- 报完成时给**原始输出**，不要只说「已修好」。
- 改了 UI 给截图；改了存储/数据结构先说清迁移与回退。
- 删文件前 `git grep` 确认无引用；删文档同时更新 `docs/README.md` 的索引。

## 给 agent 的额外提醒

- **未经人类明确允许，严禁在应用界面里做任何点击/输入操作。** 2026-12-10 已出过事故：探测「列表显示」时用脚本点击了「从音乐库移除」的确认按钮，两次点击清空整库 `local_music` 并丢光五个内置评分歌单的成员。探测 UI 只用只读的 CDP 读取（DOM 巡检、`Runtime.evaluate` 读状态），**不点任何按钮**；需要交互时停下问人；经人明确允许后才可操作，且只碰确认过无害的入口（移除/删除/清空/上报/导入一律视为危险按钮）。

- **永远不要把「上下文够不够」当作做不做的理由。** 计划该做的事就做：先动手，再压缩上下文；报告里不要出现「余量不够所以没做」这类话。

- 批量改源码**只能用脚本 + `fs`**（`.tmp/*.cjs`），不要用 `Get-Content`/`Set-Content`：它按 GBK 读，会把中文注释写坏。
- 不要执行 `git checkout/restore/reset/stash` 来「恢复现场」——会吞掉别人未提交的改动。
- **删 worktree 前先断 junction。** worktree 的 `node_modules` 常常是指向主仓库的 junction，`git worktree remove`／`Remove-Item -Recurse` 会跟进去把主仓库的 `node_modules` 一起清空（2026-11-18、11-19 各出过一次）。正确顺序：`cmd /c rmdir "<worktree>\node_modules"` → 确认没有 reparse point → 再删目录。
- 不要杀用户正在跑的进程，尤其不要在没有确认的情况下重启应用。
- **`ipcMain.handle` 的包装层总会先传 `event`**（`electron/ipcAccessGuard.cjs` 里是 `handler(event, ...args)`）。handler 的第一个形参必须是 `event` / `_event`，业务参数从第二位开始；**禁止** `(sourceKey, size)` 这种「省掉 event」的写法——`hifi:stage-source` / `hifi:stage-chunk` 曾因此整条整首暂存从未生效，mpv 的每次 seek 都退回「主进程 ⇄ 渲染端」的字节往返。新 handler 的测试要经过 `ipcMain.handle` / `createSenderGuardedHandler` 那一层，不直接调 handler。
- 判断「该删还是该改」时用这条：**如果这个分支在本仓永远不可能命中，就删掉它，不要留一个返回空值的假实现。**
