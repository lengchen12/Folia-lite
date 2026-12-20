# 歌词工作台（Lyrics Workspace）

> 2026-11-27 立项。目标是给歌词做一块和「音频处理」同构的浮层工作台：**一个入口、五个分区、草稿可审、写库可见**。
> 本文是规格与切片；拍板结果见 §三，实现顺序见 §七。

## 一、定位

现在歌词相关的能力散在至少八个地方：播放面板的「歌词」页（分词编辑）、面板里的「歌词文件」按钮与对话框（导入/导出）、面板里的时间轴偏移、设置 → 全局歌词偏移、命令面板的过滤规则弹窗、歌词可视化面板的 18 宫格样式、歌曲信息页的「逐字歌词」与「歌词草稿（听写）」两行、设置里的批量开关。它们各自都能用，但用户没有一个「我看见这首歌的歌词、我知道它从哪来、我能改、我能听、我能交出去」的单一位置。

工作台要回答五个问题，所以按五个分区切（按意图切，不按后端链路切）：

| 分区 | 回答的问题 |
| --- | --- |
| 来源 Source | 这首歌词从哪来？内嵌 / 本地文件 / 机器生成 / 没有；怎么换？ |
| 内容 Content | 词对不对？逐行改、删、合并；分词与过滤规则；翻译行 |
| 时间 Timing | 对不上拍子？偏移、时间轴、拖动行、逐字对齐 |
| 样式 Style | 播放时怎么显示？（跳转歌词可视化，见 §三） |
| 输出 Output | 交出去：单曲 `.fia` / `.lrc`、批量 zip、清理机器稿 |

## 二、现状盘点（要搬的东西）

| 能力 | 现有实现 | 去向 |
| --- | --- | --- |
| 分词编辑器 | `src/components/panelTab/lyrics/LyricsPanelTab.tsx` → `LyricsTab.tsx` → `LyricsTabView.tsx`（`useLyricSegmentationStore` + `lyricSegmentationActions`） | Content |
| 歌词来源切换 | `LyricsPanelTab.tsx` 的 `onChangeLyricsSource`（local / embedded） | Source |
| 导入 / 导出单曲 | `LyricFileButton.tsx` → `LyricFileDialog.tsx`（`.lrc/.vtt/.ttml/.qrc/.yrc/.krc/.txt/.fia/.json`） | Source + Output |
| 批量导出 | `LyricExportDialog.tsx` + `services/lyricExport/*`（zip、`.fia`/`.lrc`） | Output |
| 单曲偏移 | `LyricTimelineOffsetControl.tsx` | Timing |
| 全局偏移 | `GlobalLyricOffsetModal.tsx` + `GlobalLyricOffsetRuler/Preview` | Timing |
| 时间轴 | `LyricsTimelineModal.tsx`（逐行圆点、点击 seek） | Timing（并升级为可拖动） |
| 过滤规则 | `LyricFilterSettingsModal.tsx` + `modal/lyric-filter/*`（`lyricLineRules`、staff 吸收） | Content |
| 播放时样式 | 歌词可视化面板 `AppearanceSection` 的歌词样式 18 宫格 + 随机池 | Style（只放跳转） |
| 逐字歌词生成 | `panelTab/WordTimingGenerateRow.tsx` + `services/lyrics/wordTimingRun.ts`（M3-04） | Source / Content |
| 听写草稿 | `panelTab/AsrLyricsDraftRow.tsx` + `services/lyrics/asrLyricsRun.ts`（M3-23） | Source / Content |
| 批量听写 | `modal/settings/pages/AsrLyricsBatchSetting.tsx` | Source（保留设置里那一份，工作台里给入口） |
| 字号 / 字体 / 桌面歌词 | 设置 → 歌词页；`customLyricsFont` | Style（跳转） |

## 三、拍板结果（2026-11-27，用户）

1. **草稿存 Dexie cache**，和 analysis 缓存同层：关窗重开能续，不因为一次误关丢一次 30 秒的听写。
2. **样式分区不重做 UI**，只放「打开歌词可视化」的跳转。理由：两套样式 UI 会慢慢漂移。
3. **允许在工作台里直接编辑并保存歌词文本**（把现有分词编辑器升级成正式文本编辑器）；**写库前显示 diff**。
4. **加用户可见的「机器识别」标记**：`.fia` 信封里已经有 `source:"asr"`，把它变成界面上的角标与提示。

## 四、架构

照抄 `src/components/audio-workspace/` 的形状：

- `src/stores/useLyricsWorkspaceStore.ts`：`open`、`section`、`openLyricsWorkspace(section?)`、`closeLyricsWorkspace()`、`setSection()`；非 React 入口 `openLyricsWorkspace` 供命令、胶囊槽位、歌曲信息页调用。
  - `type LyricsWorkspaceSection = 'source' | 'content' | 'timing' | 'style' | 'output'`。
- 浮层：在 `useFloatingLayerStore` 注册 id `lyrics-workspace`（与 `audio-workspace` 同层），`AudioWorkspacePanel` 的兄弟。
- `src/components/lyrics-workspace/LyricsWorkspacePanel.tsx`：`FloatingPanelFrame`（`w-[860px] max-w-[94vw] h-[620px] max-h-[86vh]`）+ `FloatingPanelHeader` + 一条快捷条（当前歌名 / 来源 / 是否有逐字 / 接受或丢弃草稿）+ `LyricsSectionRail` + `LyricsSectionBody`；套 `SettingsKitThemeContext`（kit 变量在面板外不存在）。
- 五个分区各自一个文件：`sections/SourceSection.tsx`、`ContentSection.tsx`、`TimingSection.tsx`、`StyleSection.tsx`、`OutputSection.tsx`。
- 入口：胶囊槽位新增 `lyrics-workspace`（`playerControlSlots.ts` 的 action id，与 `taste-like` 同批加，注意 19→20 个动作）、命令面板一条 `lyrics-workspace-open`、歌曲信息页顶部一个按钮。
- 不新建样式/时间轴的第二套实现：分区里的控件直接复用上面 §二 的组件，必要时把「modal 里的内容」抽成无壳的 section 组件（`LyricsTimelineModal` 拆 `LyricsTimelineBody`）。

## 五、草稿机制（D1）

- 缓存类别：`src/services/repositories/cacheRepository.ts` 的 `CacheCategory` 加 `'lyricsDraft'`；键 `lyrics_draft_v1_<songId>`，值 = `{ songId, createdAt, kind: 'asr'|'wordTiming', fia: string, lines, chars, refined, params }`。
- 生命周期：生成成功 → 写草稿（**不写曲库**）→ 工作台/歌曲信息页显示「草稿待接受」→ `acceptDraft()` 把 `fia` 写进 `localLyricsContent`（沿用 `applyUploadedLocalLyrics`，`localLyricsOrigin='upload'`）并删草稿 → `discardDraft()` 只删草稿。
- 上限与清理：`LYRICS_DRAFT_TTL_MS = 7 天`、每条 ≤ 512 KB、总数 ≤ 200 条；`cacheUsage` 的「清歌单/清缓存」不得误删（`matchesCategory('lyricsDraft')` 要写对）；孤儿（曲目已删）随 GC 清。
- `asrLyricsRun` / `wordTimingRun` 的输出从「直接写库」改成「返回 fia + 写草稿」，调用方（`AsrLyricsDraftRow`、`WordTimingGenerateRow`、批量开关、工作台）统一走 accept/discard。**批量入口保留「生成完即接受」的旧行为吗？** 不做：批量的语义就是「听写并接受」，仍走 accept；工作台里才有草稿审。

## 六、审核与编辑（D3）

- 内容分区左侧是行列表，右侧是播放器里的同一个 `LyricsTabView` 预览（或裁剪版）。
- 草稿行：新增 / 被过滤 / 空行三种标记；逐行可改字、删行、合并上下行；改动即时写回草稿（不写库）。
- 写库前的 diff：接受时弹一个对照表（`+ 新增 N 行 / ~ 修改 N 行 / - 删除 N 行`，置信度低的行标黄），确认才写。
- 机器识别标记：`source:"asr"` 在播放页歌词区、面板歌词页、歌曲信息页显示一枚「机器识别」小角标；tooltip 写清「由本机听写生成，可编辑」。逐字生成也算机器（`source:"local"` + `isWordByWord` 是推断，不标）。

## 七、切片

| 片 | 内容 | 预算 | 依赖 |
| --- | --- | --- | --- |
| D1 | 草稿机制：cache 类别、`lyricsDraft.ts`、run 输出改草稿、accept/discard、TTL | 1–1.5 天 | 无 |
| D2 | 工作台骨架：store、浮层、rail、五分区空壳；先搬 Source / Style（跳转）/ Output | 1.5–2 天 | D1（快捷条要显示草稿） |
| D3 | 内容审核：草稿逐行编辑、diff、机器识别角标 | 1.5–2 天 | D2 |
| D4 | 时间：时间轴搬进分区并升级为可拖动行、偏移合并、逐字可视化 | 2–2.5 天 | D2 |
| D5 | 批量与模型：每首失败原因列表、重跑、M3-22 组件页联动 | 0.5–1 天 | M3-22 A3 |

合计 **6.5–9 天**。顺序 D1 → D2 →（D3、D4 可并行）→ D5。

## 八、验收

- 生成一首没有歌词的歌 → 草稿出现 → 关掉工作台再打开，草稿还在 → 丢弃，曲库不变。
- 同一首歌再生成 → 接受 → 播放页歌词滚动，且带「机器识别」角标；库里的 `localLyricsContent` 与接受前 diff 一致。
- 有歌词的歌：工作台所有生成入口都不出现（与 M3-23 的 `has-lyrics` 一致）。
- 时间分区：拖动一行后 `startTime` 变化、播放到该行高亮跟着走、退出重进仍是新时间。
- 样式分区：只有跳转，点开的是同一个歌词可视化面板（不出现第二套样式 UI）。

## 九、不做

- 不做在线歌词源（M0 起就删了；工作台不复活它）。
- 不写用户目录侧车文件（沿用 M3-04 的 A 口径：库记录 + 导出对话框）。
- 不做实时听写 / 边播边出词。
- 不重做样式、时间轴的现有视觉（只搬与接线）。
- 不动音频链路与 Hifi 冻结区。

## 十、落地记录（2026-11-27）

合并：`git merge --no-ff feat/m3-24-lyrics-workspace` → **`cc30945ac`**。

| 提交 | 内容 |
| --- | --- |
| `1965845b7` | D1 草稿机制：`lyricsDraftModel.ts`（TTL 7 天 / 200 条 / 512 KB）、`lyricsDraft.ts`（`lyrics_draft_v1_` 前缀，清全部缓存不吞草稿）、两处面板行改为「生成 → 草稿 → 接受/丢弃」 |
| `a81c6f76b` | D2 工作台骨架：`useLyricsWorkspaceStore`、浮层 `lyrics-workspace` 860×620 + rail 五区、`lyrics-open` 与五个深链命令 |
| `19700464a` | D3 内容审核：`lyricsDraftDiff.ts`（等长按同位改写算 changed）、`lyricsDraftEdit.ts`（改字/删行/合并）、`DraftEditor`、`MachineBadge`、写库前 diff 确认 |
| `e621e0c2a` | D4 时间：`LineTimeline`（拖动改行起点、夹在上一行与行末之间）、`writeLineStarts`、`loadCurrentLyricsFia` |
| `3c38e1400` | D5 出口：胶囊槽位动作 19→20（`lyrics-workspace`）、批量听写的失败逐条原因（最多 8 条） |

**门禁（main 上复跑）**：`tsc` 0；全量 `test/unit` 846 文件 / 10,117 用例通过（1 expected fail、22 跳过）；dedicatus 新问题 0（基线 38）。

**与原计划的三处差异**：

1. **草稿没有新增 `CacheCategory`**：分类会把设置页的缓存四联面板一起改（`SettingsModal` / `settingsPageContext` / `cacheUsage` / worker），而收益只是「分类清理多一项」。改用键前缀 `lyrics_draft_v1_`，在 `getCacheTableName` 归到 `metadata_cache`，并在 `clearCacheTables` 显式保住——「清全部缓存」不会吞掉还没接受的草稿。
2. **`options` 命名空间的键必须不含点**：`literalKeys` 的契约测试按 `.` 拆层查找，写成 `"options.asrLyricsBatchReason"` 会永远查不到；最终用 `asrLyricsBatchFailuresHeader` / `asrLyricsBatchReasonLine`。
3. **时间区只做「拖行起点」**：整段搬 `LyricsTimelineModal` 的视觉会重蹈两套时间轴，D4 只做能改数据的那个（拖动珠子 → `writeLineStarts`），播放页的只读时间轴保持不动。

**仍待人工**：开窗看一眼五区（尤其 860×620 里 rail 与 body 的滚动、`MachineBadge` 与播放页角标口径一致）、真机上走一遍「听写 → 草稿 → 改字 → diff → 接受 → 播放页滚动」。

## 十一、D6：把剩下的歌词操作收进工作台（2026-12-01 定稿）

D5 之后工作台只覆盖「生成 / 草稿 / 时间 / 跳转」，而歌词的真实操作还有六处散在外面：单曲导入（播放面板「歌词文件」）、多格式导出（只有 `.fia` 与 LRC）、批量听写与批量逐字（设置 → 歌词页）、全局偏移（设置弹窗）、过滤规则（独立弹窗）、样式（歌词可视化）。D6 把它们收进同一块浮层，并补齐第三方格式的进出。

### 11.1 六条决策（用户 m26644 逐条确认）

1. **来源切换取代「语种介绍」**：Source 区直接列「内嵌 / 用户导入」两条来源，点一条即时换；播放面板已有同一套优先级通道，复用不另造。库里没有内嵌时，这条切换器不画。
2. **听写按需**：只有「本地既无内嵌、也无导入歌词」时才提示需要听写；不再有「至少 20 条」之类的前置门槛——没有歌词就是空文档，直接读。
3. **草稿命名**：听写生成的草稿默认以歌名命名（`<歌名>.fia`，去非法字符、截 60 字），在草稿列表里可改名。
4. **草稿角标**：`source:'asr'` 显示「机器识别」；`ai` 与 `manual` 分开列出、各自保留，不互相覆盖。
5. **入口归拢（2026-12-01 二轮改为整体删除）**：批量听写 / 批量逐字不再占页而是**下线**（见 §十三），设置页只留一个「打开歌词工作台」跳转；单曲流程全部在工作台里走。
6. **技术边界（不做）**：
   - 不做云端歌词时间轴对齐——时间轴只由本地分析进程（sherpa-onnx 强制对齐 / 起音 DP）产出，LLM 只做文本层润色与 JSON 校验，**绝不让模型猜时间戳**；
   - 不做「内嵌歌词 / 翻译 / 罗马音」的提取与内部转写——FFmpeg 渲染不了它们，只有原文件才有；第三方格式一律走导入 / 导出；
   - 不做 AI 改错字（对齐与人工校对负责）；
   - 不碰时间轴之外的音乐数据（频谱、调性、混音建议）。

### 11.2 格式矩阵（定死）

| 方向 | 格式 | 说明 |
| --- | --- | --- |
| 导入 | `.lrc` / enhanced LRC / `.vtt` / `.ttml` / `.qrc` / `.yrc` / `.krc` / `.txt` / `.fia` | 解析器已在 `formatDetection.ts` + `LocalFileLyricAdapter` / `QrcLyricAdapter`，**不重写**；扩展名只用来选 parser |
| 导出 | `.fia` / enhanced LRC / `.vtt` / `.ttml` / `.qrc` / `.yrc` / `.krc` | `.fia` 与普通 LRC 已有；其余 D6-b 补 |
| 只进不出 | `.txt` | 当作纯文本歌词来源 |

单曲与批量（多选后一次导出）都要有；导出文件命名 `<歌名>[.artist].<ext>`，冲突时加序号而不是覆盖。

### 11.3 落点

- **导出**：`src/services/lyricExport/types.ts` 扩 `LyricExportFormat`；新增 `src/services/lyricExport/formats/{lrc,vtt,ttml,qrc,yrc,krc}.ts`（纯函数：`FoliaLyricDocument` → 文本），由 `lyricExportFiles.ts` 统一取名与落盘；现有 `.fia` / LRC 路径不动。转换器以 `FoliaLyricDocument` 为唯一中间态，避免每种格式各读一遍库。
- **导入**：复用 `src/components/panelTab/LyricFileDialog.tsx`；工作台内加「导入到当前歌」，落地前给「覆盖本地 / 只存草稿」二选一，默认存草稿。
- **Source 区**：`src/components/lyrics-workspace/sections/SourceSection.tsx` —— 来源切换器 + 工具行（导入 / 导出 / 改名）+ 无歌词时的听写 CTA。
- **Content 区**：`sections/ContentSection.tsx` —— 草稿按 `asr / ai / manual` 分组、机器角标、改名。
- **Timing 区**：逐字生成留在 `sections/TimingSection.tsx`（已有）。
- **Output 区**：`sections/OutputSection.tsx` 从「三个跳设置页按钮」改为真正的导出与批量；批量听写/逐字从 `src/components/modal/settings/pages/{AsrLyricsBatchSetting,WordTimingBatchSetting}.tsx` 搬核心逻辑过来（组件本身保留供设置页跳转复用，或整体移入工作台）。
- ~~**选歌**：新增「全部歌词」多选区~~ —— **已被 §十三 取代**：工作流只针对当前播放 / 队列第一首，不选歌、不批量。

### 11.4 刀单（~~6 刀，3.5–5 天~~）

> **本节已被 §十三 的 13.4 取代**（流水线化 + 删批量 + 新增 AI 任务），下表只留作追溯。

| 刀 | 内容 | 估时 |
| --- | --- | --- |
| D6-a | 来源切换 + 无歌词听写 CTA + 草稿改名 | 0.5–1 |
| D6-b | 导出多格式（先 LRC 增强 / VTT / TTML，再 QRC / YRC / KRC）+ 单曲入口 | 1–1.5 |
| D6-c | 工作台内单曲导入 + 覆盖/草稿二选一 | 0.5–1 |
| D6-d | Output 区搬入批量听写/逐字 + 「全部歌词」多选 | 1 |
| D6-e | 设置页移除两个批量入口、只留跳转；命令与胶囊深链不变 | 0.25 |
| D6-f | 验收：`.fia`→各格式往返、导入外部歌词、批量导出 zip | 0.25 |

### 11.5 验收

- 一首有内嵌歌词的歌：Source 区能切「内嵌 / 导入」，切换后播放页立即换。
- 一首没有歌词的歌：Source 区直接提示听写，生成后草稿带「机器识别」角标，可改名、可接受。
- 同一首歌分别导出 `.fia` / LRC / VTT / TTML / QRC，再导入回来，逐行文本与逐字时间轴一致（±1 ms 允许）。
- 「全部歌词」多选 10 首导出，zip 内 10 个文件、命名不冲突。
- 设置 → 歌词页不再出现两个批量块，跳转能打开工作台。

﻿## 十二、AI 分工（2026-12-01 用户补充，定死）

云端 LLM 与本地小模型各管一半，**都不许越界**。LLM 永不生成时间轴（§11.1 第 6 条不变），本地模型永不负责语义判断（搜文本、改写、翻译）。

### 12.1 云端 LLM（用户自配密钥；唯一出网面；只在用户点按后调用）

| 角色 | 输入 | 输出 | 落点 |
| --- | --- | --- | --- |
| a1 润色听写文本 | 听写草稿的逐行文本 | 同长度、改正错字与标点的行数组 | 已有 `polish` 任务（`shared/lyricsPolishPrompt.mjs` + `src/services/lyrics/lyricsPolish.ts`），只写草稿 |
| a2 按元数据取回正确歌词文本 | 标题 + 艺术家 + 专辑 + 时长 + 语言 | 仅**文本行**（无时间轴），带 `confidence` 与「不确定」标记 | 新增 AI 任务 `lyric-lookup`：草稿 `source:'ai-text'`，永不直接写库 |
| a3 外文歌词翻译 | 逐行原文（分批 ≤100 行）+ 目标语言 | 与原行等长的译文数组 | 新增 AI 任务 `translation`：写 `translationContent`（双语），原文不动，只写草稿 |

落地要点：

- **a2 的适用场景**就是「内嵌歌词其实不匹配」：内嵌有歌词但明显对不上（行数/内容与音频不符、纯音乐标记错误、卡拉 OK 版本差异）时，用户主动点「按歌曲信息搜歌词文本」，拿回一版正确文本再配时间轴。
- a2 **不解析网页、不新增抓取通道**：请求发往用户已配置的 AI provider，是否联网检索是 provider 侧的能力；本仓出网面仍只有 AI 一处（`check-offline` 白名单不扩大）。
- a2 的结果必须**标注来源与可信度**，进草稿后由人工核对；用时长做合理性闸门——行数与「时长 ÷ 每行平均 2–6 秒」差太远的直接拒收并提示重试。
- 三个任务都要在 `shared/ai/aiTasks.mjs` 的 `AI_TASKS` / `REASONING_ALLOWANCE` 里登记，并按 provider 的能力表补 attempt；a2 / a3 的输出是结构化 JSON，沿用润色那套「行数必须一致」的校验。

### 12.2 本地小模型（分析进程，离线，不占出网）

| 角色 | 输入 | 输出 | 落点 |
| --- | --- | --- | --- |
| b1 给任意文本配时间轴 | 音频人声轨 + 任意文本行（a2 搜来的、导入的、粘贴的） | **行级**时间轴 + 覆盖率 | 把 `alignLyricLines(language, samples, lines)` 从「当前歌词的行」泛化为 `alignTextToAudio(song, lines)`（`wordTimingRun` 现在耦合了 `lyrics.lines`，要抽出来） |
| b2 行级歌词升级为逐字 | 已有行级时间轴的歌词 + 音频人声轨 | 逐字时间轴 `.fia` | 已有 `wordTimingRun`（M3-04）与 `applyAlignedWordTiming`，只需搬进工作台 Timing 区，并允许对 b1 的结果直接续跑 |

为什么必须这样分：时间轴要与**这首歌的真实音频**对齐，只有本地对齐器做得到；语义判断（哪版歌词对、怎么翻译、怎么改错字）只有大模型做得好，但它看不见波形，凭标题猜时间戳只会更糟。

### 12.3 工作台里的主流程（D6 之后的一等公民路径）

1. 内嵌歌词对不上 → **a2 搜回文本**（草稿，`source:'ai-text'`）。
2. 人工或 **a1 润色**校对文本。
3. **b1 配行级时间轴**（本地对齐，覆盖率低要报出来）。
4. **b2 升级逐字**（可选）。
5. **a3 翻译**（可选，双语）。
6. 导出：`.fia` / 增强 LRC / VTT / TTML 等（见 §11.2）。

这条路径要能在 Source / Content / Timing 三区之间连续操作而不必换窗口：每一步都产出「草稿」，接受才写库；任一步失败只影响该步，已产出的草稿保留。

### 12.4 新增 AI 任务的刀单（并入 D6，估时 1.5–2.5 天）

| 刀 | 内容 | 估时 |
| --- | --- | --- |
| D6-g | `lyric-lookup` 任务：结构化 JSON、行数/时长合理性闸门、草稿来源 `ai-text` | 0.75–1 |
| D6-h | `translation` 任务：分批、等长校验、`translationContent` 双语草稿 | 0.5–1 |
| D6-i | b1 泛化：`alignTextToAudio(song, lines)` + 覆盖率回报；对 `ai-text` 草稿一键配时间轴 | 0.25–0.5 |

﻿## 十三、工作流定稿（2026-12-01 用户第二轮补充，取代 §十一 的批量设想）

**一句话：歌词工作台不是「五个工具箱」，是一条只对一首歌的流水线。** 所有歌词工作流都基于「当前播放的那一首」，没有在播时用「队列第一首」；**不再批量跑**（批量听写、批量逐字整体下线，不是搬进工作台）。

### 13.1 目标歌曲

- 进入工作台时锁定当前播放的歌；没有在播就用队列第一首；两者都没有 → 空态「先放一首歌」。
- 顶部显示封面 / 标题 / 艺术家 / 时长，并给一个「当前播放 ↔ 队列第一首」的切换（只在两者不是同一首时出现）。
- 目标歌一旦确定，整个流程只作用于它；换歌 = 重开一条流程（未保存的草稿按歌保留，可回来续）。

### 13.2 五步流程

| 步 | 内容 | 出口 |
| --- | --- | --- |
| 0 目标 | 锁定歌、显示元数据 | 换歌 / 开始 |
| 1 现有歌词 | 读本地（`localLyricsContent`）/ 内嵌 / 侧车；显示来源、行数、**有没有时间轴** | 「本地这版可靠，直接用」→ 跳到 3；「没有 / 不可靠」→ 2 |
| 2 获取文本 | 两个按钮：**本机听写**、**LLM 联网搜索文本**；旧歌词只读放左边做参照，新文本放右边**可编辑**；此步可穿插**添加翻译** | 用户核对并确认文本 → 3 |
| 3 时间轴 | 本地对齐（b1 行级 / b2 逐字）；**已有时间轴时先问「保留旧时间轴 / 覆盖」**，默认保留；没有时间轴就直接加 | 覆盖率与结果确认 → 4 或 5 |
| 4 逐字（可选） | 对 3 的结果跑逐字对齐；也可以停在做行级 | 结果确认 → 5 |
| 5 保存 / 导出 | 写库（先给 diff）或只存草稿；导出 §11.2 的格式 | 结束 |

细节：

- **步 2 的听写与搜索是二选一还是都跑**由用户点按钮决定，跑完两版都留在对比区，用户挑一版或手工合并；新文本区始终可编辑。
- **步 2 的翻译**：调用 LLM 逐行翻译，输出必须与原文行等长并配对（`translationContent`），单行可改、可删；翻译不改变原文，也不会自己写库。
- **步 3 的「不覆盖时间轴」是硬规则**：已有时间轴默认保留，覆盖必须由用户显式勾选并二次确认；对齐失败/覆盖率低只提示，不动旧数据。
- **步 5 之前不写库**：整条流程的产物都活在工作区（内存 + 草稿缓存 `lyrics_draft_v1_*`），只有「接受」才写 `localLyricsContent`，取消/关窗不破坏任何已有歌词。

### 13.3 下线清单（批量）

- 删 `src/components/modal/settings/pages/AsrLyricsBatchSetting.tsx` 与 `WordTimingBatchSetting.tsx` 及 `LyricsPage.tsx` 里对应的两块；
- 删/改与批量听写、批量逐字相关的命令、文案与测试（保留 `lyrics-open*` 深链与胶囊槽位入口）；
- §十一 里计划过的「全部歌词」多选区**取消**（不再需要选歌，目标歌由播放决定）；
- **保留**存储页的「导出全部歌词缓存」（`export-lyric-cache`，`.fia` + LRC 的 zip）：那是备份，不是生成流程。

### 13.4 刀单（修订，6–9 天）

| 刀 | 内容 | 估时 |
| --- | --- | --- |
| D6-a | 工作流壳：步骤条、目标歌（当前 / 队首）、现有歌词读取与「可靠/不可靠」入口 | 1–1.5 |
| D6-b | 步 2 文本：本机听写接线 + LLM 搜索（`lyric-lookup` 任务）+ 旧新对比编辑 | 1.5–2 |
| D6-c | 步 2 翻译：`translation` 任务 + 逐行配对与编辑 | 0.5–1 |
| D6-d | 步 3 时间轴：`alignTextToAudio` 泛化 + 覆盖确认（默认不覆盖）+ 覆盖率 | 1–1.5 |
| D6-e | 步 4 逐字（可选）+ 步 5 保存 diff 与多格式导出 | 1.5–2 |
| D6-f | 删批量（设置页两组件、命令、文案、测试） | 0.25–0.5 |

### 13.5 验收（单曲走完整条）

1. 选一首**有内嵌歌词但没有时间轴**的歌：步 1 显示「内嵌 / 12 行 / 无时间轴」→ 步 2 搜回文本 → 步 3 对齐 → 步 5 写库 → 播放页歌词跟着走。
2. 选一首**已有时间轴**的歌：步 3 默认保留旧时间轴，勾选覆盖后才改，取消不破坏原数据。
3. 选一首**无任何歌词**的歌：步 2 走听写 → 编辑 → 步 4 逐字 → 导出 `.fia`，再导入回来逐字一致。
4. 步 2 点「添加翻译」：原文不动，译文逐行配对；导出增强 LRC 时双语都在。
5. 设置 → 歌词页不再有任何批量块；工作台里没有「选一批歌」的入口。

## 十四、工作台交互改造：逐字可以手改了（2026-12-02）

用户验收「逐字能看见了」之后提的第二批要求，共七组：面板加高、翻译页文案与「暂存」语义、时间轴/测试页的固定条与单行显示、测试页词级选中与 ←→ 微调、行/词都不许压邻居、删冗余文案与卡片标题、写曲库集中到第 5 步。

### 14.1 结构与文案

| 要求 | 做法 |
| --- | --- |
| 面板加高 | `LyricsWorkspacePanel` 由 `860×620` 到 `900×760`（`max-h-[92vh]`），主工作区是纵向时间轴；删掉标题下的副标题 |
| 一根滚动条 | `LyricsSectionBody` 在 `timing` / `test` 两页不再套 `overflow-y-auto`（改 `overflow-hidden`），滚动交给时间轴容器自己 |
| 固定操作条 | 新增 `ui.tsx` 的 `Bar`（`sticky top-0 z-30` + 玻璃底 + 圆角），时间轴页四按钮与测试页播放控件都放进去，滚动歌词时不跟着走 |
| 去卡片标题 | 时间轴页、测试页、翻译页、输出页都不再渲染 `SectionTitle`；只保留操作条 + 内容 |
| 文案规范 | 「保存草稿 / 丢弃草稿 / 生成逐字稿 / 校对时间轴」「翻译为中文」「暂存草稿」；`draftPreview` 缩成一句「正在预览草稿（未写入曲库）」，`testHint` 缩成「选中一行按 ↑↓ 挪整行；选中一个字按 ←→ 挪这个字」 |
| 写库位置 | 第 2/3/4 步只存草稿（「暂存草稿」= 落盘，不是发布）；新增第 5 步 `output-apply`「写入曲库」，全工作台只有这一处会改曲库歌词 |

翻译页另加一条语义：**「翻译为中文」跳过本来就是中文的行**（CJK 占比 ≥ 0.5 视为中文），选中的行全是中文时只提示「不用再翻译」，不调模型——把中文翻一遍只会把它改坏。

### 14.2 词级编辑

测试页的竖轴改成「能改的对象」：

- 点一个字选中（`data-word`、`aria-pressed`），再点取消；**不做框选/批量选字**（一行字不多，批量反而要解释「什么是范围」）。
- 选中字后 `←` `→` 平移这个字（步长沿用全局 100 / 500 / 1000 ms）。**100 ms 是下限也够用**：一是人耳对词头的分辨力大约就在几十毫秒量级，再细只能靠 AB 对比而不是耳朵；二是 100 ms 以下的偏差在整行都对的歌里基本看不出来；三是更小的步长会让「按一下没反应」变成常态。
- 选中行后 `↑` `↓` 仍然挪整行，但**行被挪走时它的字一起平移**（`writeLineShifts`），不再退化成「整行一个词」——这是上一轮留下的已知代价，用户一句「每个词的时间戳整体前移或者后移，不就行了」点破了它。

### 14.3 邻居约束（硬规则）

两种微调都不许把内容压到邻居身上，判定全部在写盘函数同一处做（界面只负责不发无效请求）：

| 动作 | 下界 | 上界 |
| --- | --- | --- |
| 行 ↑↓ | 上一行起点 + `LINE_GAP_MS`（80 ms）；第一行 0 | 下一行起点 − 80 ms；最后一行 `duration − 100` |
| 字 ←→ | 本行起点（首字）/ 前一个词结束 + `WORD_GAP_MS`（40 ms） | 本行终点 − 词宽（末字）/ 下一个词起点 − 40 ms − 词宽 |
| 行内字的整体边界 | `writeWordTimings` 把行首/行末绑到首个/最后一个字，词与词之间强制单调（40 ms 下限） | 同左 |

行被搬走时时长跟着走（否则字会伸出行右边缘），但行末不许越过下一行的起点。

### 14.4 落点

- `src/utils/lyrics/lyricsDraftEdit.ts`：新增 `writeLineShifts`（行 + 字整体平移、保留 `isWordByWord`）与 `writeWordTimings`（替换某行的词时间、行边界跟随首末词、词间单调）；**删掉**已无调用者的 `writeLineStarts`（被 `writeLineShifts` 取代）。
- `src/components/lyrics-workspace/LineTimeline.tsx`：`forwardRef` + `LineTimelineHandle { save, discard, dirty }`（操作条上的按钮要能驱动时间轴），新增 `fill`（吃满高度）、`onDirtyChange`、`onWordSelect`；单选模型（行 / 字）；`data-anchor` 描边保留。
- `sections/TimingSection.tsx` / `TestSection.tsx`：重排成「`Bar` + 时间轴」，草稿横幅与两段说明文字删除；测试页新增「暂存草稿 / 丢弃草稿」。
- `sections/ContentSection.tsx`：操作条化 + 中文跳过 + 「暂存草稿」；`sections/OutputSection.tsx`：新增「写入曲库」（`acceptLyricsDraft`）。
- `LyricsSectionBody.tsx`：按分区决定外层是否滚动。i18n 三语同步（新增 `timelineDiscard` / `timelineWordSelected` / `translateAlreadyChinese` / `outputApply` / `outputApplied` / `outputNoDraft`）。

### 14.5 未做 / 已知边界

- 词的**时长**不可单独调（只挪起点，宽度跟着原时长走）；需要时先改「行内字的密度」再微调，这一轮不做独立的手柄。
- 批量选字、跨行多选、吸附到节拍都不做。
- 实机听感验收仍归用户（上一轮 V4 未关）。

### 14.6 门禁（2026-12-02）

`tsc` 0；`test/unit/lyrics` + `test/unit/i18n` **72 文件 / 908 用例全过**（新增 `writeLineShifts` 5 条、`writeWordTimings` 5 条，删 `writeLineStarts` 5 条）；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。

## 十五、二次改造：行多选恢复、方向键归属、相邻行首尾重叠（2026-12-02 下午）

用户在第一轮改造后实机试用，提了六条：面板再大、时间轴字号再大；「写入曲库到底写去哪」；去掉 QQ / 网易云 / 酷狗三种导出；设置里歌词恒 0 B；来源页两个来源按钮错位与文案；**逐字稿相邻行首尾时间重叠**；测试页方向键失灵、字选不中、行复选框与多行微调「都没了」。

### 15.1 六个问题与修法

| 现象 | 根因 | 修法 |
| --- | --- | --- |
| 上一行末字与下一行首字时间重叠 | 对齐器每行窗口带 0.3 s 余量，逐行答案是彼此独立的，没有人把它们串起来 | `wordTimingRun.applyAnswersToLines` 增加**顺序收口**：按行序维护 `cursor`，每行 `floor = max(cursor, line.startTime)`、`ceiling = line.endTime`（无行时间时 `floor = cursor`、`ceiling = ∞`），词起止夹在 `[floor, ceiling]` 内并保证 `end > start + 10 ms`，`cursor = 该行末词结束`。有行时间的行不再改行边界，只修词。 |
| 测试页方向键被卡片墙吃掉 | 卡片墙（Bravais）也在 `keydown` 上挪磁贴焦点，冒泡阶段处理器抢不过 | 时间轴的监听从容器 `onKeyDown` 改成 `window.addEventListener('keydown', fn, true)`（捕获阶段）+ `stopPropagation()` + `preventDefault()`，忽略输入框与可编辑元素。 |
| 行复选框与多行上下微调没了 | 上一轮把「单选」误读成「删掉多选」 | 恢复两个复选框（`data-select-self` 只选本行、`data-select-through` 本行到最后一行），行状态改回 `Set<number>`；`↑↓` 改为**整组同位移**：组两端夹在「上一行 + 80 ms」与「下一行 − 80 ms」之间（整组只取可行区间交集，放不下就不动）。 |
| 字只能点选、点不掉，且编辑态不能点 | 逐字块只在测试态是按钮，选中后没有再点取消的分支 | 两种模式都改成可点按钮，再点同一个字取消；点字时清空行选择，点行时清空字选择。 |
| 只有内嵌歌词时「外挂」按钮不禁用 | `resolveLocalSongLyrics` 在首选来源缺失时会**回落**到另一种，而代码只看「有没有解析到歌词」 | 看返回的 `source` 字段：`localRes.source === 'local'` 才算有外挂，`embeddedRes.source === 'embedded'` 才算有内嵌。按钮文案改为「现有内嵌 / 现有外挂」，随标题左移（去掉 `justify-between`）。 |
| 设置里歌词恒 0 B | 那一行统计的是**缓存分类**（`cacheUsage.ts` 的 `category === 'lyrics'` 只认 `lyric_` 前缀），而歌词正文归 `local_music`（曲库索引）与 `local_artifacts` | 数字本身没错，是标签在骗人：`options.lyrics` 三语改成「歌词缓存 / Lyric cache / Cache lirik」，表示「解析缓存」而不是「歌词总量」。 |

另外两条用户要求：面板 `1080×860`（`max-w-[96vw] max-h-[94vh]`）；时间轴刻度、行时间、逐字块、整行文本、译文/罗马音全部加大（逐字 13 px、时间戳 9.5 px、整行 14 px、行时间 12.5 px）。

### 15.2 导出格式退场

QQ 的 `.qrc`、网易云的 `.yrc`、酷狗的 `.krc` 从**导出侧**移除：`LyricExportFormat = 'fia' | 'lrc' | 'vtt' | 'ttml'`，`LYRIC_EXPORT_FORMATS` 同步；`lyricExportFiles.ts` 去掉扩展名/MIME/`switch` 分支；`LyricExportDialog` 的 `SUBTITLE_FORMATS` 只留 `vtt`/`ttml`；`OutputSection` 的标签表去掉三条。

**解析器与序列化器保留**（`lyricFormatSerializers.ts` 的 `serializeQrc/Yrc/Krc`、`parserCore`、格式探测、本地歌词文件序）：读别人的私有格式仍是一等能力，只是我们不再输出；未来要恢复输出，接回 dispatch 与格式表即可。

### 15.3 写入曲库落点（回答「写哪里去了」）

`acceptLyricsDraft` → `applyUploadedLocalLyrics` → `saveLocalSong`，写 **Dexie 的 `local_music.localLyricsContent` + `localLyricsOrigin: 'upload'`**；不打开、不重写、不读取用户音频文件的内嵌标签（AGENTS.md 硬规则）。内嵌标签只在**导入**时被 `music-metadata` 读取，产品里没有任何写回音频文件的能力。

### 15.4 门禁（2026-12-02 下午）

`tsc` 0；`test/unit/lyrics` + `test/unit/i18n` **72 文件 / 908 用例全过**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。实机验收仍归用户。
## 十六、逐字时间的第二次收口，以及「词长」到底该不该存在（2026-12-02 傍晚）

用户看截图后报了三个现象：行内大量单字时间一致；上一行末字与下一行首字时间一致；每行最后 2–3 个字不准。同时提出一个更根本的问题：增强型 LRC 只有「每个字的开始时间」，我们为什么还存每个字的长度？是不是私有格式 `.fia` 造成的？要不要改用增强型 LRC / TTML？

### 16.1 三个现象的成因

| 现象 | 成因 | 处置 |
| --- | --- | --- |
| 行内单字时间一致 | 一半是**显示精度**（逐字时间戳只显示 0.1 s，快唱时相邻两字本来就差几十毫秒）；另一半是真被压平——旧收口把词起点夹到「前一个词的结束」，一夹就是一个相同值 | 显示改到 0.01 s；收口按「保留对齐节奏、强制 30 ms 间隔」重排，而不是夹 |
| 上一行末字 == 下一行首字 | 旧收口 `floor = max(cursor, 行起点)` 把下一行首字也夹到 `cursor`，于是两行共用同一个时间 | 行间留 80 ms：下一行的词一律在「上一行末词结束 + 80 ms」之后 |
| 每行最后 2–3 字不准 | 旧收口把词夹在 `行终点` 之内：行终点是按行级歌词来的、常常比实际唱完早一点，于是尾部几个字全被压在同一刻 | 行终点装不下时**让末字把行末撑开**（不越过下一行 − 80 ms），而不是把字压平 |

### 16.2 新收口算法（`wordTimingRun.applyAnswersToLines`）

`spreadStarts(positions, weights, from, to, gap)`：把 n 个词的起点铺进 `[from, to]`。

1. 对齐器给出相对节奏（`positions` 不全相同）就照用；全相同（被压平的行）则按**字数权重**分摊。
2. 依次强制 `start[i] >= start[i-1] + gap`（词间 30 ms）。
3. 末位越界时按索引整体回压（不是截断），保证顺序与间隔都还在。
4. 行级：`low = max(行起点, 上一行末词结束 + 80 ms)`；`high = min(行终点, 下一行起点 − 80 ms)`，且至少容得下 `(n-1) × 30 ms`（容不下就让行末撑开）。
5. 词终点**派生**：`end[i] = start[i+1]`，末字 `end = max(行终点, 末字起点 + 30 ms)`（有行时间时）。

### 16.3 「词长」的语义与格式分析

- **增强型 LRC 的逐字写法**是行内 `<mm:ss.xx>` 标记：时间戳意味着「从这里开始唱下一段文字」。一个字/词的「长度」不是独立字段，而是「下一个时间戳 − 这个时间戳」。当词与词之间有静音时，标准写法会在空隙处再写一个时间戳（无文字），表示「上一段到这里就停了」——**只有空隙才需要终点信息**。
- **TTML** 的 `<span begin end>` 天生带 begin/end，所以导出时终点必须有值；但那也只是「派生值」的一种写法。
- **`.fia`** 是我们的**内部文档**（JSON），它承载译文、罗马音、ruby、背景和声、锚点等增强 LRC/TTML 放不下的东西；`.fia` 不是「只能关在 Folia 里」的交换格式——导出侧的 `lrc / vtt / ttml` 都是标准格式，`.fia` 只是我们自己的存档格式（也是播放链按内容嗅探读回来的那份）。所以「换成增强型 LRC 当存储」会丢掉译文/罗马音/多来源信息，不划算。
- **结论**：词长度不应该是独立维护量。现状已经是「派生」（`spreadStarts` 后 `end[i] = start[i+1]`），UI 也只有起点可调；`Word.endTime` 字段保留（解析器、TTML、增强 LRC 的空隙标记仍然要读），但**不再是第二个可编辑自由度**。用户「一句话一个起点、自然过渡到下一个起点就够」的判断与实现一致；真要处理大间隔，正确做法是拆行（用户原话），不是调字长。

### 16.4 门禁（2026-12-02 傍晚）

`tsc` 0；`test/unit/lyrics` + `test/unit/i18n` + `test/unit/services/lyrics` **74 文件 / 929 用例全过**（新增收口用例 3 条）；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。实机听感仍归用户。

## 十七、时间轴按时间铺字、点空白不再跳播、字与行都留 100 ms（2026-12-02 夜间）

### 17.1 用户规格

| # | 要求 | 落地 |
| --- | --- | --- |
| 3a | 暂停时点空白不该「跳到当前行继续播放」，只有点时间轴节点才跳 | 轴线空白与行卡片的 seek 全部删掉；点珠子（位移 ≤2 px 视为点击、不算拖动）才 `seekTo` |
| 3b | 行内歌词按实际时间轴长度按比例水平分布 | 逐字块改为 `relative` 容器 + 绝对定位，`left = (词起 − 行起) / 行宽`、`width = 词长 / 行宽` |
| 3c | 最小步长 0.05 s，保留 0.1 / 0.5 / 1 | `STEP_CHOICES = [50, 100, 500, 1000]` |
| 3d | 不做多字选择（保持单字） | 维持 `selectedWord` 单值 |
| 3e | 选中字时同时选中它所在行；←→ 挪字、↑↓ 挪行 | 点字即 `setSelectedRows(new Set([行]))`，并给 scroller 补焦点 |
| 3f | 字与字、上一行末字与下一行首字至少 0.1 s | `LINE_GAP_MS` / `WORD_GAP_MS` 由 80 / 40 统一为 100 |
| 3g | 碰壁时给邻居同款高亮，再按则「推箱子」 | `nudgeWord` 重写：越过 `headLimit` / `tailLimit` 时把身后 / 身前的字按 100 ms 顶出去，顶不动再整体回退；被推的字 `data-pushed` + 同款高亮 |
| — | 主轴行级时间戳要精确到 0.01 s | `formatClock` 改 `m:ss.xx`（轴线、行时间列、珠子提示同源） |
| — | 部分逐字块显示被截断 | 去掉 `truncate` / `overflow-hidden`，给 `minWidth = max(16px, 字数 × 15 + 8)`，宁可轻微压邻居也不切字 |

### 17.2 「点珠子才跳」与「推箱子」的实现要点

- 拖动与点击共用指针事件：`dragRef` 记 `startMs` 与 `moved`，`|dy| > 2` 才算拖动；`endDrag` 里只有「没拖动 + test 模式」才 `seekTo(startMs)`。这样拖珠子改起点不会顺带把播放头甩走，点一下珠子则等价于「从这一行听」。
- 推箱子是**顺序约束下的整体位移**，不是逐个 clamp：向右时 `layout(index) = max(原起点, target + (index − from) × 100ms)`，越出 `tailLimit` 就把 `target` 整体回退到 `tailLimit − 需要的跨度` 再重算；向左对称。只有真正越界、且真的推动了别人时，被推动的字才加高亮——这是「碰壁提示」与「真的推了」两种反馈的区分。
- 行组微调（↑↓）仍按 `selectedRows` 整组同位移，组两端夹在相邻行 100 ms 之内；`writeLineShifts` 带着词时间一起平移，不再把逐字退化成整行一词。

### 17.3 第 1 步的两处增强

- **「使用当前歌词」同步载入时间戳**：左栏有时间轴时，右栏文本写成 `[mm:ss.xx] 文本` 的行；`applyCandidate` 的 `existing` 分支按章解析回时间，没章的行按同序号兜底，一行时间都凑不出来才退化成纯文本草稿（第 3 步再对齐）。
- **回车新增行取中点**：光标处插入 `\n[mm:ss.xx] `，时间取「上面最近一行」与「下面最近一行」的中点；只有单侧时 ±3 s；纯文本歌词不接管回车（没有可参照的时间）。光标 `requestAnimationFrame` 后落到新行。

### 17.4 门禁（2026-12-02 夜间）

`tsc` 0；`test/unit/lyrics` **66 文件 / 858 用例**、`test/unit/i18n` **6 文件 / 50 用例**全过；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。比例布局与推箱子的实机手感仍待用户验收。

## 十八、第四步合并「测试和保存」、逐字改按字数平分（2026-12-02 深夜）

### 18.1 用户七条与处置

| # | 用户要求 | 处置 |
| --- | --- | --- |
| 1 | 逐字改成「按字数平分、只是标出真实时间」 | 采纳。放弃按时间比例的绝对定位 |
| 2 | 高亮框要框住「字 + 时间」且不压邻居，保留推箱子 | 采纳。`inset` 描边 + 每个字带时间戳，推箱子未动 |
| 3 | 「校正时间轴」好像没用了 | 分析后**降级为兜底**：只在逐字失败时出现 |
| 4 | 首字时间与原有行级时间冲突怎么办，偏差大要提示 | 现状是「保留行级时间」；新增 1 s 偏差记账 + 提示 |
| 5 | 生成逐字必须从标记的起点开始，没标记就提示 | 采纳。没有起点直接不跑 |
| 6 | 移除「保存与导出」页，工作台剩四步 | 采纳。写入曲库挪进第四步，导出按钮暂时下线但保留接线 |
| 7 | 逐字生成依赖已有时间轴吗？要不要加「手动标行时间」 | 不依赖；**不需要**新增该步骤（见 18.7） |

### 18.2 布局改回按字数平分

- 按时间比例铺字的代价在这两轮里暴露得很直接：唱得快的字被压成一条缝，`minWidth` 一保底就会压到邻居，长行里根本读不出来。用户要的是**可读的文本 + 可读的数字**，不是一张速度图。
- 现在每个字是一枚 `flex` 项，`minWidth = 字数 × 15 px`，内部两行：字（13 px）+ 真实时间（9.5 px、`m:ss.xx`、`tabular-nums`）。选中与被推的描边用 `inset`，所以永远不会盖住邻居。
- 代价说清楚：**视觉上不再反映节奏密度**，节奏只能靠数字读。这是用户明确选的方向。

### 18.3 起点强制：没有起点就不生成

- 没时间的行没有位置信息，窗口只能来自听写或估算。第 68 次重排的对照量过：整首均分窗口平均误差 **14.19 s**，听写实测窗口 **1.74 s**。也就是说，一旦放开「没有起点也能跑」，就是把猜测伪装成测量。
- 实现：`TimingSection.run()` 在 `anchorLine === null || !anchorText` 时直接 `setNeedsAnchor(true)` 返回，不调模型；`markAnchor()` 成功后清除该提示。文案：「先在时间轴上选中人声真正开始的那一行，点『标记为起点』；没有起点就不生成。」

### 18.4 行级时间与首字时间的冲突

- 当前逻辑（`wordTimingRun.applyAnswersToLines`）：**有行时间的行保留原 `startTime` / `endTime`**，只把词铺进这个窗口；只有原本没时间的行，才由首词起、末词止决定行边界。
- 保留而不替换的理由：行级时间多半来自人工 LRC 或人工对齐，是这个文件里唯一「有人确认过」的量；用模型结果覆盖它是破坏性的，而且一旦覆盖错了没有任何回退线索。
- 本轮新增的是**记账**：`DRIFT_SECONDS = 1`，只要有行的首字时间和原行起点差超过 1 s 就计数并记最差值，第四步/第三步提示「{{count}} 行的首字时间和原有行级时间相差 1 秒以上（最多 {{worst}} 秒）；原有行级时间被保留，不一致的地方值得听一遍。」
- 没有做「一键采纳首字时间」——那等于让模型改人工标注，需要用户明确要求才加。

### 18.5 「校对时间轴」为什么降级而不是删除

- 生成逐字成功后，每一行都有行时间（首词起点 / 末词终点），再从文本重算行时间是**没有新增信息**的，所以它平时不该出现。
- 但它无法完全删除：听写拿不到内容（`coverage-low`）或对齐器拒收（`align-declined`）时，逐字这条路是断的，只剩「整行文本 + 实测窗口」这一条退路。所以按钮改为**只在这两种失败后出现**，注释写明它是兜底。

### 18.6 第四步合并「测试和保存」，导出页退场

- `PipelineHeader` 变成四步：来源 → 草稿 → 时间轴 → **测试和保存**；`LyricsWorkspaceSection` 去掉 `'output'`。
- 「写入曲库」（`acceptLyricsDraft` → Dexie `local_music.localLyricsContent`，不碰音频文件）挪到第四步操作条右侧、原来放步长的位置；步长组用 `mx-auto` 居中。
- 删除 `sections/OutputSection.tsx`；**多格式导出按钮暂时下线，接线全部保留**（`src/services/lyricExport/*`、`src/components/panelTab/LyricExportDialog.tsx` 一行未动），后续由「元数据工作台」承载。批量导出与缓存管理同样移除（与设置页重复）。
- 命令注册表同步：删 `lyrics-open-output`，测试入口文案改「歌词测试与保存 / 从头播放验证时间轴，然后把草稿写进曲库」。顺带修了一个**先前就存在的红**：`541878f23` 加了 `lyrics-open-test` 命令却没加四语文案，注册表的「每条命令都要有翻译」用例一直会挂。

### 18.7 为什么不需要新增「手动标记行级时间戳」步骤

- `wordTimingRun` 只看两样东西：文本行 + 音频。行有时间就用它当窗口约束，没时间就 `needsWindows = untimed > 0` 走 `asrWindowsFor`（听写实测窗口）。**它不依赖已有时间轴。**
- 需要人工给的只有一个**锚点行**（「人声从这一行的第一个字开始」），用来把「听写时间轴」和「文本行」对上。这已经在第 3 步做完了。
- 所以再让用户手工标每一行的起点，是把机器能做的事交给手速与耐心，项目也更复杂——不做。

### 18.8 门禁（2026-12-02 深夜）

`tsc` 0；`test/unit/i18n` + `test/unit/lyrics` + `test/unit/services/lyrics` + `test/unit/command-palette` + `test/unit/lyrics-workspace` **106 文件 / 1268 用例全过**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。按字数平分的观感、推箱子的手感、偏差提示是否够醒目，仍待用户实机验收。

### 18.9 逐字时间的默认行内分布：按字数均摊（2026-12-03 中午）

- 第 3 步生成的逐字稿，默认把每行的词起点按 `text.trim().length` 在行窗 `[startTime, endTime]` 内重新均摊（首词 = 行起点、末词 end = 行终点、标点也占时长、每词 ≥30 ms）；行窗与词序仍来自对齐器/歌词，只是不再直接采用对齐器的行内估算。
- 偏好 `lyrics_word_distribution_v1`（默认 `proportional`），设置 → 歌词 →「逐字时间按字数均摊」可关；关掉回到对齐器自己的估算（`aligned`）。批量处理不单独存偏好，自动继承。
- 依据见 word-reference-experiment.md §11–§12：同一份可信参照上行内 MAE 0.445 → 0.337 s。注意这跟 18.2 的「按字数平分」不是一件事：那里分的是**画布局宽**，这里分的是**时间**。

## 十九、采用首字、系统歌词与批量处理（2026-12-02 深夜 → 12-03 凌晨）

第四批要求：行级时间与首字时间的偏差要能一键校正、第 1 步要能读回库里那一份、工作台要能整张歌单跑。

### 19.1 采用首字：>0.2 s 才给按钮

- 现象：内嵌 LRC 的行时间整体偏移并不少见（有的晚 2 s），而听写出来的首字时间有时反而更准。
- 做法：`LineTimeline` 新增 `ADOPT_DRIFT_MS = 200`；某行满足「有行时间 + 有逐字 + |首字 − 行起点| ≥ 200 ms」时，该行出现「采用首字」按钮（`data-adopt-first-word`），`title` 写着差了几秒。
- 点击 = `commit(new Map([[index, 首字时间]]))`，走 `writeLineShifts`：**行整体位移，词时间一起平移**，不是重写词时间，所以逐字不会被打散。
- 为什么不给「采用行时间」按钮：行时间准而首字不准时，选中整行按 ↑↓ 就能对齐（行内词时间跟着走），多一个反向按钮只会把「以谁为准」变成每次都要想的问题。

### 19.2 步长加 0.01 s，默认 0.05 s

- `STEP_CHOICES = [10, 50, 100, 500, 1000]`，标签用 `toFixed(2)` 显示（0.01s / 0.05s / 0.1s / 0.5s / 1s）。
- 默认放在 **0.05 s**：0.01 s 是「还差一点」时的最小粒度，日常微调 0.05 s 既听得出也不至于按一百下。

### 19.3 「读取系统歌词」= 读回库里的那一份

- 第 1 步右栏新增渠道 `system`（按钮 `read-system`）：只在 `localLyricsOrigin === 'upload'` 时可用——那是本工作台/批量处理写回 `local_music.localLyricsContent` 的那一份。
- 和「现有外挂」不是一回事：外挂是音频旁边的 `.lrc`（`sidecar`），系统歌词是我们自己写回去的，**常常带逐字时间**。
- 搬进右栏时带 `[mm:ss.xx]` 行首章；「应用为新歌词」时若行文本没改，把 `words` 原样带进 `.fia`；行首章被改过就按位移平移词时间。所以「读取系统歌词 → 应用为新歌词」不会把已有的逐字打散。
- `LyricsCandidateChannel` 增加 `'system'`。

### 19.4 批量处理：一个歌单从头跑到尾

- 入口：步骤条同一行右端（`data-lyrics-batch-open`）→ `BatchLyricsPanel`：选歌单、勾「翻译非中文歌词」、开始/停止、进度与汇总。
- 面板里只能选**落库的实歌单**（内置「我喜欢的音乐」也在内）；智能歌单在数据里没有实体（`LocalPlaylist` 没有 kind/rules），所以天然选不到，不是漏了。
- 每首的流程：找现有歌词（内嵌 / 外挂 / 已入库）→ 生成逐字稿 →（可选）翻译 → 写库。
- **三条原则**（写进 `batchLyricsRun.ts` 文件头）：
  1. **不联网**：文本只从这首歌自己的库里找，找不到就跳过。批量是无人值守的，一次网络失败会让整晚的队列卡在第一首。
  2. **幂等**：库里已有「机器批量生成」标记或已经是逐字稿即跳过，不重跑也不覆盖；中断后再按开始就是续跑。
  3. **不碰用户草稿**：翻译要复用 `translateLyricsDraft`（它按草稿工作并写回草稿），批量用一次性的内存草稿，写库后删掉；这首歌本来有草稿就跳过翻译，只写逐字稿。
- **跳过 ≠ 失败**：`no-lyrics` / `no-lines`（这首歌本来没有可对齐的文本）计入 skipped；对齐覆盖率不够、人声分离失败等计入 failed。两者在汇总里分开报。
- **标记行**：写完的歌词开头插一行「机器批量生成」（0 – min(0.5 s, 首行起点)），它既是给人看的说明，也是幂等判据。
- **翻译失败不拖垮逐字**：`translateForBatch` 任何失败都返回未翻译的 fia，照样写库——逐字稿是这批任务的主产品。
- **中文不翻译**：中文判定抽到 `src/utils/lyrics/lyricsLanguage.ts`（`looksChinese` / `isMostlyChinese`），`ContentSection` 与批量共用。判据是汉字占字母类字符一半以上。
- **批量不给锚点**：无人值守拿不到「人声从哪行开始」，逐字走 `asrWindowsFor` 的听写实测窗口；单曲交互仍强制锚点（第 3 步）。这是有意的不一致：批量的代价是精度，单曲的代价是用户点一下。
- 文件：`src/services/lyrics/batchLyricsRun.ts`、`src/components/lyrics-workspace/BatchLyricsPanel.tsx`、`src/utils/lyrics/lyricsLanguage.ts`；入口挂在 `PipelineHeader`。

### 19.5 门禁（2026-12-02 → 12-03）

`tsc` 0；`test/unit/lyrics` + `test/unit/i18n` + `test/unit/lyrics-workspace` + `test/unit/services/lyrics` + `test/unit/command-palette` **108 文件 / 1282 用例全过**（新增 `batchLyricsRun.test.ts` 7 条、`lyricsLanguage.test.ts` 7 条）；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。批量的真实手感（面板、进度、跳过与失败的区分、标记行在播放页的观感）仍待用户实机验收。

## 二十、三个来源并成一组、逐字稿能核对、批量搬进工作台（2026-12-03 凌晨）

用户 m31257 的八条：翻译框描边太晃眼；「读取系统歌词」改成「现有系统」并与另两个来源并成一组、正确处理禁用；「应用为新歌词」改「下一步」；批量处理不要悬浮面板、改成与 1–4 步平级的 tab；下拉菜单在深色主题下要正确；批量进度行改成「当前进度：《歌名》，阶段 + 数字」；汇总行改成常显「总进度：x/y」；读回系统逐字稿后右栏要显示行时间与逐字时间，并且能接续 2/3/4 步。

### 20.1 三个来源是一组，不是三种权威

- 左栏固定三颗按钮：**现有内嵌**（音频标签）/ **现有外挂**（音频旁边的 `.lrc`，sidecar）/ **现有系统**（`local_music.localLyricsContent` 且 `localLyricsOrigin === 'upload'`，也就是工作台或批量处理写回去的那一份）。
- 同一份 `localLyricsContent` 按 `localLyricsOrigin` 分成两件事：`upload` → 现有系统，其余（`sidecar`）→ 现有外挂。判定只能看 `resolveLocalSongLyrics` 返回的 `source`，因为它在内嵌缺失时会回落，光看「有没有」会把回落当成独立来源。
- 三颗按钮始终渲染，没有的那颗 `disabled` 并降透明度；只有「两个都有」时才显示切换，会让「只有内嵌」看起来像没有来源——上一轮就是这个问题。
- 有「现有系统」时默认选中它：批量产物要人工核对，而核对的对象几乎总是曲库那一份。
- 「应用为新歌词」改「下一步」：它做的不是把新词写进歌单/播放页，只是把这些词变成工作台的草稿，然后自然进第 2 步。

### 20.2 右栏的只读逐字预览

- 「使用现有歌词」把这一份搬进右栏时，若这份带逐字（`wordByWord`），右栏下方出现 `[data-lyrics-source-words]` 预览：每行 `[ mm:ss.xx ] 行文本`，下一排是每个字自己的起唱时间。
- 它只读、不参与编辑：要改字就改上面的文本框；改完按「下一步」，带章的行照章写成草稿（行文本没改，`words` 原样带入；行首章改过就按位移平移词时间）。
- 预览区的存在解决了「批量生成的逐字稿要人工核对」这一场景的最小闭环：读回来 → 看得见每个字的时间 → 不对就进第 3 步调 → 没问题回第 4 步验。

### 20.3 批量处理搬进工作台，成为与 1–4 步平级的一条轨

- 删掉 `BatchLyricsPanel`（浮层 + 原生 `<select>` + 组件本地状态）；改为 `useLyricsWorkspaceStore` 的第六个分区 `'batch'`，入口是步骤条右端的 `data-lyrics-batch-tab`（一条竖分隔线之后，视觉上与步骤同级但不是第五步）。
- 运行状态搬到服务层：`batchLyricsRun` 里加 `getBatchLyricsState` / `subscribeBatchLyrics`（`publish` 在开始、换歌、阶段变化、取消、结束时各推一次），`BatchSection` 用 `useSyncExternalStore` 订阅。因此切到别的分区再回来、甚至关掉工作台再打开，进度都还在——旧的组件本地 state 一卸载就丢。
- 歌单选择器自绘（`data-lyrics-batch-picker` / 菜单 `data-lyrics-batch-menu` / 选项 `data-lyrics-batch-option`，按钮内部 `mousedown` 外部点击与 `Escape` 关闭，配色走 `--st-menu` / `--st-fill1/2`）。原因很实际：原生 `<select>` 的下拉是系统画的，在深色窗里会跳出一片白。
- 进度拆成两行：`data-lyrics-batch-current` 是「当前进度：《歌名》，阶段 · x/y」，`data-lyrics-batch-total` 是常显的「总进度：x/y」。前者随换歌跳动，后者是这一屏唯一稳定的数字。

### 20.4 翻译框描边为什么晃眼

`ContentSection` 的译文输入框与可勾选行用的是 `border-[var(--st-border)]`，而 `SettingsKitThemeContext` 注入的 token 表（`src/components/modal/settings/kit/kitTheme.ts`）里**没有** `--st-border`。变量未定义时 `border-color` 落到 `currentColor`（近白），于是整块输入框像被描了一圈高亮。改用 `--st-line`（8% 前景色）与 `--st-line2`（16%）。

### 20.5 门禁（2026-12-03 凌晨）

`tsc` 0；`test/unit/i18n` + `test/unit/lyrics` + `test/unit/lyrics-workspace` + `test/unit/services/lyrics` + `test/unit/command-palette` **108 文件 / 1282 用例全过**（命令快照加 `lyrics-open-batch` 一条）；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。实机观感（tab 切换、下拉配色、进度两行、右栏预览与三颗来源按钮）仍待用户验收。


## 二十一、进度看得见，跳过和失败说得清（2026-12-03 凌晨）

### 21.1 两根细线

批量跑一首歌要几分钟，界面原来只有「3/55」这种文本：看不出是卡住了还是快好了。现在两条 3 px 的线
（`ThinBar`）：一条是当前这首歌自己的进度，一条是整轮 55 首的进度。前者跑的时候动，后者每跑完一首跳一格。

单曲进度不是均分的，按阶段给权重：人声分离占 0.02–0.72（它自己有分块计数，按完成比例走），
强制对齐 0.74（对齐器没有更细的进度，只有开始和结束），翻译 0.95，写库 0.97，写完 1。

### 21.2 跳过与失败必须分开，而且要写理由

原来只有一行汇总「写入 49 首，跳过 1 首，失败 5 首」。用户问「跳过和失败的都是哪些」——这个汇总答不了。

- **跳过** = 这首本来就没什么可做：`already-produced`（已经写过逐字稿）、`no-lyrics`（没有歌词文本）、
  `no-lines`（歌词里没有能对上的行）。
- **失败** = 本来能做但没做成：`model-missing`、`vocals-unavailable`、`vocals-failed`、`align-declined`、
  `coverage-low`、`write-failed`、`unreadable`。

`BatchLyricsState.entries` 记下每一首的结局与理由（`BatchLyricsEntry { songId, title, outcome, reason }`），
面板按两份清单列出来：`《歌名》· 理由`。理由文案走 `batchReason-*` 的 i18n 键，没有理由时落到 `unknown`。

### 21.3 第三步也有单曲进度

「生成逐字稿」在同一页跑，所以进度条也加到那一条操作条的说明行上方（`data-lyrics-timing-progress`），
位置就在「正在预览草稿（未写入曲库）。」上面一行。

### 21.4 门禁

`tsc` 0；`test/unit/lyrics` + `services/lyrics` + `i18n` + `lyrics-workspace` + `command-palette`
共 108 文件 / 1287 用例；dedicatus 新问题 0（基线 37）；`check-offline` 0。

## 二十二、对齐覆盖率：模型选错、制作名单、整张偏移（2026-12-03 凌晨）

用户拿 *My Heart Will Go On* 试，报「对齐覆盖率不够」。三个独立的原因，都不是对齐器本身不行
（前面测过：窗口正确时行级误差 0.27–0.86 s）。

### 22.1 「只要有一行汉字就切中文模型」

原来的判据是 `alignLanguageFor = 任一行含汉字 ? 'zh' : 'en'`。双语歌词（英文原词 + 中文译文各行一条，
或者反过来）里只要出现一行汉字，整首就被送进中文模型，于是每一条英文行都对不上——覆盖率自然崩。
制作名单（`作词: Will Jennings / James Horner`）同样会触发。

### 22.2 现在的三个信号

1. **标题与歌手**里含汉字 → 中文（一首叫「晴天」的歌，内嵌译文不影响判断）。
2. **译文重复行**：两行起点相差 0.25 s 以内且一中有西，后一条是前一条的翻译，投票时丢掉。
3. **加权投票**：剩下的可唱行里，汉字按字计 1 分，拉丁文按词计 2 分，多数决；平票选英文。

### 22.3 制作名单不是歌词

新增 `isSingableLine(text)`：`作词/作曲/编曲/…: `、整行括号注释（`【此版本为正式授权翻唱作品】`）、
纯占位（`……`、`---`）、印刷时间戳行，一律不送给对齐器。它们留在文档里，只是没有逐字时间——
本来就不是唱出来的。判据同时进了 `isAlignableLine`，所以「校对时间轴」那条线也一起受益。

### 22.4 整张时间轴偏移时重测一遍

如果歌词自带时间且整体偏移（抓轨带入的偏移、译文行），每个窗口都错在一起，覆盖率会报低。
以前这就直接失败。现在：当窗口来自歌词自己（`windowsFrom === 'caller'`）而覆盖率 < 0.5 时，
**用听写的实测时间重算窗口再对齐一遍**（多一次人声分离，通常 1–2 分钟），谁放下的行多就用谁的结果。

### 22.5 门禁

`tsc` 0；`wordTiming` 14 条、`wordTimingRun` 11 条（含「制作名单不会被问」「偏移时重测」两条新用例）；
其余同上。

## 二十三、2026-12-03 凌晨细节：时间轴左对齐与批量预扫描

### 23.1 原文 / 译文 / 注音统一左对齐

`LineTimeline` 的卡片、文本列、逐字块显式 `text-left`（此前逐字块内部是 `items-center text-center`，逐字与译文、注音混排时看起来像整体居中）。逐字块仍按词起点摆放，`justify-start` 让整行从左边开始；行高与字号的取舍不变。

### 23.2 批量：先扫描、再动手、日志留到关面板

- **预扫描**：`runBatchLyrics` 开头先对整张歌单跑 `preScanSkipReason`——已产出（`alreadyProduced`）/ 没有歌词（本地与内嵌都没有）/ 没有可唱行（`isSingableLine` 全不命中）。跳过项立刻 `publish` 出来，界面先显示「跳过 x 首」，`BatchLyricsPhase` 增加 `'scanning'`。扫描阶段不调用生成，因此不会为了一首没歌词的歌去分离人声。
- **只跑剩下的**：扫描完只对 `pending` 逐首做人声分离 → 对齐 →（可选）翻译 → 写库；失败照常记 `failed`，并保留扫描后的二次确认 `alreadyProduced`（扫描期间用户可能手写歌词）。
- **日志不清空**：`running` 结束后 `entries` 与 `summary` 都保留，跳过 / 失败清单继续显示。只有离开这块面板（切分区或关工作台）才清：`BatchSection` 卸载时调 `resetBatchLyricsState()`；如果这一轮还在跑，只记标记，等它收尾后再清——避免「界面清了、任务还在写库」。切回来时再调 `keepBatchLyricsState()` 把这个标记撤掉：用户正看着这一轮，不能在跑完那一刻把清单抹掉。
- **门禁**：`tsc` 0；`batchLyricsRun` 10 条（新增「先扫描再生成」「跑完日志还在、按需才清」「切回分区不抹清单」）；`test/unit/i18n` 50 条；dedicatus 新问题 0；`check-offline` 出网 0。

## 二十三、四首「对齐覆盖率太低」的歌，四个不同的原因（2026-12-03 傍晚）

用户在批量跑完之后贴了失败清单：写入 17、跳过 48、失败 4。四首全是 `coverage-low`，看起来像
「对齐器对这几首不行」，实际是四条互不相同的原因——用真实文件与真实标签逐个查出来的。

### 23.1 刀郎《2002年的第一场雪》：标点让整首歌 0 覆盖

歌词是 28 行纯中文，每行都以「，」「。」结尾（副歌整段重复）。`wordsFromAlignedLine()` 要求
对齐器的 token 精确拼回整行，末尾 `rest.trim()` 非空就整行作废——而对齐器从不返回标点，于是
28 行全部作废，0/28 < `MIN_SONG_COVERAGE`。

这条从来没暴露过，是因为此前成功对齐的 8 首参照歌都来自 LDDC，LDDC 的歌词本来就去掉了标点。

修法：残余只含标点就挂到末词上；残余里还有字母或数字（词表真的跑偏）仍然整行作废。

### 23.2 《Wolven Storm 狼之风暴》：中文标题把英文歌词送进了中文模型

24 行英文原词 + 24 行中文译文交替。旧 `alignLanguageFor` 第一条规则是「标题含汉字就选中文」，
这首歌的标题恰好是「Wolven Storm 狼之风暴」，于是整首被交给中文模型，译文行还被当成对齐目标。

修法：新的 `planLyricAlignment()` 先按「同起点、脚本不同」把译文行摘出去，再按汉字字数 vs
拉丁词数×2 投票；标题只在「没有字母」或「平票」时定夺。译文行另外按「与目标语言脚本不同、
相邻或同起点有目标语言行」补判一次。

### 23.3 《歌唱动荡的青春》：这台机器没有俄语模型

62 行里 5 行纯西里尔、6 行纯中文、51 行「俄语 + 中文译」挤在同一行。中文模型对西里尔行 0 覆盖。

修法：`planLyricAlignment()` 统计西里尔、假名、谚文、阿拉伯、泰、天城文；其它脚本总字符数
超过「汉字 + 拉丁」时返回 `unsupported-language` 与具体脚本名。批量把它记「跳过」而不是「失败」：
这不是代码的问题，也不是这首歌的问题。

### 23.4 《Hedwig's Theme》：流派已经说了是纯音乐

`genre: ["Soundtrack"]` 命中 `DEFAULT_INSTRUMENTAL_GENRES`，歌词只有「作曲 : John Williams」与
「纯音乐，请欣赏」。旧批量完全没查纯音乐，「找歌词」按钮却早就查了——两边不一致。

修法：批量预扫描先查 `matchedInstrumentalGenre()`（与「找歌词」共用同一个标记列表），命中即
`instrumental-genre` 跳过；另外 `looksInstrumentalLyrics()` 兜住「没有流派但歌词只有一句占位」的情况。

### 23.5 顺带修掉的两处界面问题

- 批量 tab 右上角的 `65/69` 与下面「总进度：65/69」是同一个数字，改成这一首的百分比。
- 跑完之后「当前进度：《歌名》，阶段」会停在最后一首上，看起来像还在跑；收尾时 `publish({ progress: null })`，那一行整行退场（跳过/失败清单仍然保留）。

### 23.6 门禁（2026-12-03 傍晚）

- `tsc` 0。
- `test/unit/lyrics` + `test/unit/services/lyrics` + `test/unit/i18n`：**86 文件 / 1059 用例全过**（新增：行尾标点、`planLyricAlignment` 四条、`looksInstrumentalLyrics`、纯音乐与西里尔两条入口、译文行不计入总数、批量三条跳过理由）。
- dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。

### 23.7 没做的

- 不猜「这首歌是什么语言之外的语言」：只报「不支持」，不尝试西里尔音译。
- 不自动修整首偏移（§2.3 已证起音估偏移是噪声）。
- 不把「纯音乐」加进默认流派列表：用户自己的列表里加更可控，代码只负责匹配。


## 二十四、第一步的手动清洗、声学首尾、以及两栏的忠实显示（2026-12-03 夜间）

### 24.1 清洗改写的是 `.fia`，不是投影

用户口径是「**原则上不丢弃文本，只规范行**」，并明确「清洗不改原先的内嵌或者外挂，只影响我们项目内部使用的 fia 文件」。
因此这里没有走「原文保留 + offsets 映射回原文」的投影方案：**先清洗、再对齐**，`.fia` 里存的就是清洗后的文本，
词直接对清洗后的 `fullText` 切片。好处是对齐器看到的文本、`.fia` 存的文本、后续翻译/注音/分词用的文本是三份同一份，
不会出现「匹配用 A 文本、显示用 B 文本」的双轨。代价是 `.fia` 的标点变成空格、多余空白折叠，第一步「现有系统」与播放页
看到的就是清洗后的样子——这是用户接受的代价，因为原文（内嵌/外挂）一个字没动，随时可以重新生成回来。

### 24.2 规则（`src/utils/lyrics/lyricSheetCleaner.ts`）

| 步骤 | 做什么 | 不做什么 |
|---|---|---|
| 归一 | NFKC：全角字母/数字变半角，弯引号变直引号 | 不做繁简转换 |
| 标点 | 标点变空格；词内 `'` / `’` / `-` 保留（`don't`、`twenty-one` 不能被拆开） | 不删字符，只换成空格 |
| 空白 | 连续空白折叠成一个空格，行首尾 trim | 不动行级时间戳 |
| 切段 | 一行里混两种脚本时按脚本切连续段：演唱语言那段留在 `text`，其余段追加到 `translation` | 制作名单行与纯音乐占位行不切段（否则「作词 : Will Jennings」会被拆成「Will Jennings + 译文 作词」） |
| 不丢行 | 输入 N 行、输出 N 行；整行都不是演唱语言的（纯译文、纯标注、纯音乐）文本原样留着，只标 `alignable: false` | 不删除任何行、不合并行 |
| 词时间 | 文本没变就保留 `words`；文本改了就把词时间丢掉（行级时间不动），靠「现有系统」重新对齐 | 不尝试按比例重排词时间 |

演唱语言的判定顺序：调用方传入 → 整张表里字符最多的脚本（`dominantSheetLanguage`）。
`planLyricAlignment` 那套「行首提示 + 译文行剔除」仍然在服务层管对齐目标；清洗器只负责把行规范成一种语言。

### 24.3 手动触发，批量默认不清理

清洗按钮在第一步右栏按钮行（`data-lyrics-source-clean`），只作用于右栏候选文本；批量处理（`batchLyricsRun`）**没有**这个开关。
理由：大多数歌不需要清洗，少数需要的（混排译文、脏标签）最好由人对着两栏看清了再动。

右栏候选里译文与注音用**标记行**表示（`// 译文`、`~ 注音`），不用「译文：」这种中文标签——候选文本会进跨语言的候选缓存，
也可能被别的渠道读回，中文标签在英文/印尼文界面下会变成歌词正文。`applyCandidate` 因此多了一条分支：右栏自带行首时间戳时
走「读章节 → 写时间轴草稿」，标记行挂回上一行的 `translation` / `romanization`，`[mm:ss.xx]` 永远不会变成歌词正文。

### 24.4 两栏忠实显示

第一步左栏（`data-lyrics-source-pane="existing"`，只读）每行显示：`[行时间] 原文`，有译文/注音/逐字时各起一行
（`data-lyrics-source-line-translation` / `-romanization` / `-words`）。右栏 textarea 保持纯文本可编辑，
下方预览块只要候选或来源带行时间/译文/注音之一就渲染（`data-lyrics-source-words`、`data-lyrics-source-word="行:字"` 保留）。
用户提的场景是「发现当前逐字稿不准需要调整」与「批量生成的逐字稿要人工核对」——两栏得能同时看到「歌词说了什么」与「机器量出了什么」。

### 24.5 声学首尾：前奏与尾奏的行不算失败

`src/utils/lyrics/vocalActivity.ts` 新增 `singingSpan(envelope)`：扫能量包络，返回「第一帧有声 → 最后一帧有声」。
中间的静音段不切分——调用方只看两端，起点必须落在第一段人声上。2026-12-04 修：原来按
1.2 s 静默重置起点，有间奏的歌会把主歌整段判成 `unsung`（而且分母同步缩小，覆盖率仍报 ok）。

`generateWordTimingLyrics` 在拿到人声样本后（`onVocals` 本来就会在分离阶段无条件回调，零额外成本）：
- 整行落在区间外（容差 `0.5 s`）的行摘出对齐目标，也不算进覆盖率分母（否则前奏 30 秒的歌会被自己的前奏判「覆盖率太低」）；
- 结果回报 `unsung: { lines }`，第三步状态行显示 `timingUnsung`；
- 摘行之后答案要按行号重排（`pickAnswers`），否则会把上一行的词贴到下一行。

### 24.6 遗留

- 繁简混排仍未处理（繁体歌词对简体模型）；
- 清洗只认「演唱语言」一种脚本，中英混排的**中文歌**（英文副歌）会把英文段当译文塞进 `translation`，需要按行判定而不是整首判定；
- 批量若将来要加清洗，必须是显式开关，且不能改变「无人值守」的前提。

## 二十五、行尾真的收住了，没有模型的语言也能出逐词（2026-12-03 深夜）

### 25.1 三个被问到的点

1. **行末对不上**：行首来自歌词自带的行时间，一直很准；行尾在长停顿处仍然摊到了下一行开始的时间，
   于是「字与字之间」多出一整段没人唱的空白，越靠后越晚。P1 的收尾逻辑接上了，但没有真正收住。
2. **最小间距还在**：`applyAnswersToLines` 里词间 30 ms、行间 80 ms（`WORD_GAP_SECONDS` /
   `LINE_GAP_SECONDS`），`redistributeWordsByLength` 里每词至少 `MIN_WORD_SECONDS = 0.03`。
   这是「不重叠」的下限，不是「字间要有停顿」。
3. **重跑没有变化**：链路是确定性的（同一首歌、同一份歌词、同一个模型 → 同样的窗口与答案），
   重跑只会得到同一份结果。要变好得换窗口口径（`transcript: 'fine'`）、换分布，或者手动拖。

### 25.2 为什么 P1 没把行尾收住

- 阈值是**整首的绝对电平**：包络用整首 p20 当静音底、p90 当满量程，判「有声」用固定 0.22。
  句间的混响、串音、鼓点往往高于这条线，于是「最后一帧有声」仍然是原窗口的末尾。
- 「有声」只要求**一帧**：一个 20–40 ms 的尖峰就能把行尾拖到最后。
- 就算收短了，`spreadStarts` 写回时用的是 `Math.max(endTime, cursor)`——上一行末字的游标会把
  这一行已经收短的右端**重新撑长**，等于把空白又摊回行内。

### 25.3 修法（`src/utils/lyrics/vocalActivity.ts`、`src/services/lyrics/wordTimingRun.ts`）

- **行内相对阈值**：`LINE_TRIM_PEAK_RATIO = 0.35`，阈值 = `max(0.22, 本行窗口 p95 × 0.35)`。
  跟「这句话自己有多响」比，−9 dB 以下就不再算在唱，串音再响也压不过本行峰值。
- **持续才算有声**：`MIN_VOICED_RUN_SECONDS = 0.12`，要求最近 0.12 s 里至少 70% 的帧过阈；
  单帧尖峰不算。`MIN_LINE_TRIM_SECONDS` 从 0.15 收到 0.12。
- **不再被游标撑回**：有了 `endOverrides` 的行，写回时保持收尾点（`trimmedEnd === null` 才走
  `Math.max(endTime, cursor)`）。

### 25.4 没有对齐模型的语言也能出逐词（`divideTimedLinesByLength`）

- 触发条件：`planLyricAlignment` 判出西里尔/假名/谚文等不支持脚本（`plan.unsupported`）。
- 做法：**不拿 en/zh 模型硬对**（俄语文本喂 en 模型只会得到错误对齐），直接在**每行自己的
  `[startTime, endTime]` 里按字数均分**：CJK 逐字、西文/西里尔按词（词内撇号与连字符不拆、
  标点跟着前一个词），拼回去正好是整行原文。
- 前提是行有时间（歌词自带或听写给出）——那是事实；行内分布是估的。所以结果多一个字段
  `fallback: 'line-window'`，第三步状态行明确说「行时间是真的、行内按字数均分」，
  不会让用户把估计当成测量。
- 纯文本、没有任何行时间的歌仍然返回 `unsupported-language`：没有时间锚，均分到哪都说不通。
- 答案按行号重排：`answers` 是按送出去的行序排的，摘掉区间外的行之后用 `positionOf` 对回去。

### 25.5 原文与译文怎么判（回答「最起码告诉用户怎么判定」）

`src/utils/lyrics/wordTiming.ts` 的 `planLyricAlignment(lines, hint)`：

1. 只统计**可唱行**（制作名单、括号注、占位行、打印时间行先排除）。
2. 「同起点（<0.25 s）且脚本不同」的后一行视为前一行的译文，投票前剔除。
3. 按「汉字字数 ×1 vs 拉丁词数 ×2」投票选模型；两边相等或都为 0 时才看标题/歌手（含汉字 → zh）。
4. 其它脚本（西里尔、假名、谚文、阿拉伯、泰、天城文）总量超过「汉字 + 拉丁」→ 判 unsupported。
5. 译文行 = 脚本 ≠ 所选语言、且相邻或同起点是所选语言的那些行，不进对齐目标。

这条规则解释了两个现象：《狼之风暴》（元数据/文件名是中文翻唱，歌词表里是英文原词 + 中文译文）
会判成 en、把中文当译文；而「歌唱动荡的青春」这种一行里俄语与中文混排的，靠同起点规则判不出来。
要根治需要两件事：**用户可覆盖「演唱语言」**（第一步的一个小选择），以及**跨语言译文检索**（见下）。

### 25.6 还没做的两件（等用户确认再动）

- **演唱语言覆盖**：第一步加「自动 / 中文 / 英文 / 其它」，选中后强制模型并仍按脚本剔译文。
  （纯前端 + `options.languageOverride`，约半天。）
- **翻译优先用公认译本**：给 `translate-lyrics` 的提示词注入「标题 + 歌手」（不加专辑，一首歌可能
  被多张专辑收录），要求优先采用这首歌广为流传的中文译本、否则逐行直译、输出行数必须相等。
  （改主进程提示词 + 传参，约半天；需要用户确认是否接受「模型凭记忆复述译本」这件事。）

### 25.7 门禁

- `node node_modules/typescript/bin/tsc --noEmit` → 0
- `vitest run test/unit/lyrics test/unit/services/lyrics test/unit/i18n test/unit/lyrics-workspace`
  → **89 文件 / 1090 用例全过**
- `dev/dedicatus/cli.mjs` → 新问题 0（基线 37）
- `tools/check-offline.mjs` → 出网 0（23 处 ALLOW）

## 二十六、整首偏移：当每一行都错得差不多（2026-12-03 深夜）

### 26.1 为什么要单独处理

用户报「大量歌词整体发不准」。逐行看，每行都晚/早一点点，但方向上一致——这是**整首平移**，
不是对齐器不准：抓轨对不齐、歌词来自另一版母带、LRC 是从别的视频扒的，都会这样。
逐行手调治不完（用户原话：用桶分类，不要逐首 steel tuning）。

旧代码只在「覆盖率 < 50% 且窗口来自歌词」时才用听写重算窗口。可整首偏 1–2 s 时，对齐器在错误
的窗口里仍然能拼上大部分行（词序对、只是位置整体偏），覆盖率高于门槛，于是**静默通过**。

### 26.2 怎么判「这是平移，不是乱」

`src/utils/lyrics/vocalActivity.ts` 新增 `estimateSheetOffset(lines, envelope)`：

- 对每个有行时间的行，取行首向外 2 s 内最近的人声起音（`nearestVocalOnset(..., 2)`），
  收集 `delta = 起音 − 行首`；
- 判据三条，缺一不动：**行数够**（≥8 行，且 ≥60% 的行能找到起音）、**中位偏差 ≥0.25 s**、
  **IQR ≤0.6 s**（大家错得一样多才是平移；散着错是局部问题，平移会弄坏本来对的行）；
- 返回 `{ seconds, lines, spread }`，正数 = 唱得比歌词晚，歌词表该整体往后挪。

### 26.3 怎么用

`src/services/lyrics/wordTimingRun.ts`：首次对齐拿到人声样本后（`envelope` 已建好），若窗口来自
歌词本身（`!needsWindows`）且判出整首偏移，就把所有窗口整体挪一次、**重跑一次对齐**，并把写回的
行时间挪到同一个坐标上（否则词会落在行外）：

```
估计 → shiftLineWindows(lines, seconds) → attempt(false, shifted)
     → timedTargets = scoped.map(line.startTime/endTime + seconds)
```

只在重跑拿到答案时才算数；否则保持原样。结果多一个 `sheetOffset: { seconds, lines } | null`，
第三步状态行显示「整首歌的时间轴整体偏了 +1.20 秒（24 行都错得差不多），已按这个量重新对齐」。

### 26.4 为什么不做「逐行偏移」

逐行偏移等价于逐行手调，代价高、还容易把对的行调坏。这一版只做「整首一个数」；局部抖动
另由行尾收尾（§二十五）、行首/行尾徽章（P3）与人工校对（B 线）分担。

### 26.5 门禁

- `test/unit/lyrics/vocalActivity.test.ts` 新增 4 条：整首晚 1.2 s 被读出、0.15 s 内不动、
  散着错拒绝、行数不够拒绝（共 16 条过）。
- `vitest run test/unit/lyrics test/unit/services/lyrics test/unit/i18n` → 89 文件 / 1094 用例，
  唯一红是别人正在写的 `ManualTimingSection.tsx` 缺 i18n 键（不是本轮改动）。

## 二十七、这首歌在唱什么语言，由用户说了算

### 27.1 问题

《Wolven Storm 狼之风暴》（戴韩安妮翻唱）的歌词表是「英文原词 + 中文译文」交替，但这版实际唱的是中文。旧的判定只看脚本投票：汉字 246 字 vs 拉丁 188 词 ×2 = 376 —— 判成英文，于是 24 行中文全被当成译文剔除，只剩 24 行英文去对齐一首中文歌。素材本身没错，是我们把「表里写什么」当成了「唱什么」。

### 27.2 做法

第一步左栏标题行新增三档「演唱语言」：自动 / 中文 / 英文（`data-singing-language`）。选择按歌记住（`lyrics_singing_language_v1`，歌曲 id 为键），自动即不做任何覆盖。

- `planLyricAlignment(lines, hint, override)`：`language = override ?? 投票`；
- `unsupported` 只在 `override === null` 时判——用户点名一种语言后，不再说「没有模型」，因为那句话只属于自动判定的结论；
- `generateWordTimingLyrics` 读 `options.languageOverride ?? getSingingLanguage(songId)`。

### 27.3 两个顺手的诚实修复

- **左栏逐字要问来源**：`active.wordByWord ? line.words : undefined`。纯文本内嵌（`untimedLyricText` 回落出来的 `words:[{text: 整行}]`）不会再被画成「逐字」。
- **右栏那块只读预览要自我说明**：标题从「逐字时间」改成「逐字时间 · 只读预览」（`sourceWordTimesReadonly`），避免被当成第二个输入框。

### 27.4 门禁

- `test/unit/lyrics/wordTiming.test.ts` 新增 2 条 override 用例（自动判 en、点名 zh 后英文行变译文；西里尔自动判 `unsupported`、点名 en 后为 null）。
- 新增 `test/unit/services/lyrics/singingLanguage.test.ts`（jsdom，4 条：默认自动、按歌记住、设回自动即删除、坏 JSON 当自动）。
- `tsc` 0；`lyrics` + `services/lyrics` + `lyrics-workspace` + `i18n` = 90 文件 / 1100 用例全过；dedicatus 新问题 0（基线 37）；offline 0。

### 27.5 还欠的一笔

翻译提示词仍未注入「标题 + 歌手」（用户已批准，尚未实现）：`electron/main.cjs:7334` 的 `translate-lyrics` 目前只有「逐行等长」，没有「优先采用公认译本」的指令。

## 二十八、歌词状态看得见，外挂可以变成正式来源（2026-12-08 下午）

### 28.1 「哪一份在播」和「库里存了什么」是两件事

三套歌词（数据库里的那一份、旁边的外挂、文件内嵌）本来只在播放时按设置排一次序，界面上一句话都不说。用户没法从任何地方知道「这首歌现在用的是哪一份、是行级还是逐字」。

这一轮加了两个字段（非索引，不需要 Dexie 迁移）：`localLyricsGranularity: line | word`、`localLyricsProvenance: app | external`。旧记录没有字段，读的时候推导：`.fia` 文档或 `localLyricsProvenance` 记过 app 就是本应用；外挂镜像与内嵌都是外部。粒度以解析结果的 `isWordByWord` 为准——没标的旧数据一律按行级，宁可丢逐字也不编。

### 28.2 角标的四态

- 形状：行级 = 三条横线；逐字 = 三条横线 + 一排小方块；没有歌词 = 灰底斜线。
- 深浅：本应用 = `#2f8f57`；外部 = `#79c08d`；没有 = `#8a8c93`。
- 挂载点：悬浮播放器展开/紧凑态的圆形封面右下角（`data-capsule-lyrics-badge`）。`rest` 不挂，`timeline` 的封面已经被串到竹签上（`coverUrl` 为空），一起排除。
- 状态来源：`src/stores/useLyricsStatusStore.ts`。播放核解析完这一首就 `publish`，切歌或没有本地歌就 `clear`；只写一次、很多地方读，胶囊不必自己解析。

### 28.3 用外挂替换曲库里的那份

用户找到一份更可靠的外挂逐字稿之后，以前只能靠「重新扫描」——而扫描只在 origin 不是 upload 时才让外挂顶进来，工作台写过的库就永远换不回外挂。现在有显式入口：

- 单曲：工作台第一步右栏「用外挂覆盖」。确认框先列两边事实（如「逐字 · 本应用 · 48 行 → 行级 · 外部 · 24 行」），再看看结论。
- 批量：元数据工作台工具条「用外挂更新歌词」。三类分桶：可以安全升级（外挂逐字 / 库里为空 / 同粒度换文本）、会降级（库里逐字、外挂行级）、没有变化。默认只勾第一类。
- 两边共用 `src/services/lyrics/sidecarIngest.ts`：`classifySidecarIngest` 做三种判断，`applySidecarToLibraryRecord` 负责写字段，`scanSidecarSync` 只扫有镜像的歌（镜像由扫描写入，不必再读盘）。

### 28.4 写入之后重扫不会把它顶回去

写入把 `localLyricsOrigin` 记成 `upload`（表示「应用写进来的」，不是「谁产出的」），来源另记 `localLyricsProvenance: external`。扫描的 `keepUploadedLyrics` 只保护 origin 为 upload 的记录，所以下次重扫会继续用外挂镜像做候选，但不会覆盖这份已确认的正文。外挂镜像本身也不清空——面板还要靠它判断「旁边有没有一份」。

### 28.5 门禁

`tsc` 0；`lyrics`+`services/lyrics`+`lyrics-workspace`+`i18n`+`stores`+`settings`+`components` 156 文件 / 1685 用例全过；dedicatus 新问题 0（基线 37）；offline 0。

## 二十九、重构歌词：一次扫描，逐条预览，整首替换（2026-12-09）

第 28 节的两个入口是「按外挂」，只解决了「有外挂」的一半；用户真正要的是**一次把内嵌与外挂都看一遍，能预览，再由他决定覆盖哪些**。这一节是那件事的落点，也取代 28.3 里的单曲 / 批量两个旧入口（旧对话框已删）。

### 29.1 判定矩阵（唯一真理源）

`src/services/lyrics/lyricsQuality.ts` 只回答「两份歌词谁更好」，不碰 I/O：

- 粒度四档：`none < plain < line < word`（`TIER_RANK`）；`word` 认的是解析器的 `isWordByWord`，不靠猜。
- 五个变差项：行数不足当前一半（当前 ≥4 行才算）、带时间的行不足一半、空行超一半、时间往回跳、粒度降级。阈值集中在 `REBUILD_QUALITY_THRESHOLDS`，**线数与时长的比例都是 50%**，本应用产出的逐字稿与外部逐字稿按同一把尺子量（不再按来源豁免）。
- 结论四档：`direct`（更好或至少不差）/ `decide`（可能变差或两份都像本应用产的逐字稿）/ `same`（规范化后同文）/ `unreadable`（没有可读的内嵌或外挂）。

`src/services/lyrics/lyricsRebuild.ts` 在它之上做扫描：候选**外挂优先、其次内嵌**，读盘失败回落到扫描时写下的镜像；同文改文案算 `same`；`decide` 再按变差项细分。写盘只走 `applySidecarToLibraryRecord`，因此与第 28 节共享同一套字段约定（`localLyricsGranularity` / `localLyricsProvenance` / `upload` 槽位 / 清旧译文）。

### 29.2 入口

- **设置 → 应用数据 → 重构歌词**（`src/components/modal/settings/pages/StoragePage.tsx`）：整库扫描，四组呈现，`direct` 默认勾选，`decide` 必须逐条勾；每条可展开两栏预览（左「库里现在」、右「将要写入」，行号对齐，不同行有底色）；写入完出结果行，并存一份 `data/artifacts/lyrics-rebuild-log.jsonl`（主进程 `append-lyrics-rebuild-log`，路径由主进程定）。
- **歌词工作台第一步「用外挂覆盖」**（`SourceSection.tsx`）：同一个对话框，只传当前这一首，判定与批量完全一致。
- 元数据工作台工具条的旧批量入口与两个旧对话框（`SidecarSyncDialog` / `SidecarIngestDialog`）已删除；它们专属的 i18n 键一并清掉。

### 29.3 数据结构与兼容

仍是第 28 节的字段，没有新表、没有迁移：旧库行缺 `localLyricsGranularity` / `localLyricsProvenance` 时按 `deriveLyricsProvenance` 现推（DNA 式读时推导），写入时才补齐。阈值与变差项都在纯函数里，未来调 50% 只改一个常量。

### 29.4 门禁

`tsc` 0；全量 `vitest` 926 文件 / 11564 用例（925 过、1 跳过）；新增 `lyricsQuality` 15 条、`lyricsRebuild` 8 条；dedicatus 新问题 0（基线 37）；offline 0。新增 IPC `append-lyrics-rebuild-log` 已按第一方登记。

### 29.5 还没做

写入完成后的播放角标依赖播放核下一次解析（切歌或重载），没有主动强制刷新；整库扫描是顺序的，一万首约几分钟，暂不做并发。
