# 歌词强制对齐（M3-26）——现状盘点与分阶段计划

2026-12-02。起因：外部专家给了一份「Qwen3-ForcedAligner 多语言歌词时间轴」计划书，本文先盘点我们自己的现状，再决定哪些照做、哪些改做、哪些不做。

一句话定位：**文本可以来自模型，时间必须来自音频。** ASR（Qwen3-ASR 0.6B / SenseVoice）保留但降级——它不再负责「给出正确歌词」，只负责两件事：①给强制对齐提供**行级搜索窗口**；②事后核对已确认文本与演唱是否大致一致。听写文本本身不作为歌词来源。

---

## 一、现状盘点（代码级，2026-12-02）

### 1.1 模型

| 组件 | 实际身份 | 体积 | 状态 |
|---|---|---|---|
| `align-en` | MFA English GMM-HMM（`meta.json`：v3.1.0、2,374,755 utts / 75,018 speakers、mfcc 16 kHz、6 部词典） | 49.5 MB | 已就绪，随包/自备视平台 |
| `align-zh` | MFA Chinese GMM-HMM（v3.1.1、562,790 s / 297 speakers、`d_pinyin_dictionary`） | 35.7 MB | 同上 |
| `asr-qwen3-0.6b` | Qwen3-ASR 0.6B | 953.8 MB | 已就绪；文本质量不足以当歌词来源 |
| SenseVoice | 计划书提到，**本仓库未安装** | — | 不装 |
| 拍点 `beat_this`、分轨 `htdemucs` | 已就绪 | 41 MB / 92 MB | 对齐用得到的是分轨（人声） |
| Qwen3-ForcedAligner-0.6B | **尚未接入** | ~1.2 GB（0.6B bf16） | 见 §三 |

### 1.2 对齐链路

`electron/analysis/align.cjs`（208 行）是 sherpa-onnx 的 Kaldi 强制对齐器：

- 只吃 MFA 系模型目录（用户自备，缺了就 `declined`，不下载、不崩溃）；**一次只加载一种语言**。
- 常量：`SAMPLE_RATE = 16000`、`PAD_SECONDS = 0.3`、`MIN_WINDOW_SECONDS = 0.05`、`BEAM = 40`、`RETRY_BEAM = 100`、`MAX_SAMPLES = 20 分钟`、`MAX_LINES = 5000`。
- **按行给窗口**：窗口错，整行就对不上。所以「窗口从哪来」才是这条链的核心。

`src/services/lyrics/textTimingRun.ts`：

- `alignTextToAudio(song, lines, { anchorLineIndex })` → 先 `estimateLineWindows`（按字数均分整首，仅兜底）→ `runLineAlignment` → 覆盖率 ≥ `MIN_SONG_COVERAGE = 0.5` 才写库。`anchorLineIndex` 是**非空行的序号**，只对它的后缀做对齐，结果里的 `firstLine` 告诉调用方从哪里开始。
- 有听写结果时 `deriveWindows` 用 `asrWindowsFor`（`src/services/lyrics/asrLineWindows.ts`）把窗口换成**实测的听写行时间**——这是 2026-12-02 的主修复（`9d7aa9adf`）。
- 覆盖率低于阈值且窗口来自听写时，直接采用听写的实测行时间（去掉 0.45 s 填充）。

`src/services/lyrics/wordTimingRun.ts`：文本没有时间轴时同样先听写拿窗口（`c104b8f52`），再把行拆到字。

### 1.3 缺口清单

| 计划书要求 | 我们的现状 | 本轮处置 |
|---|---|---|
| 可用正确文本 → 只算时间 | 已有：MFA 强制对齐，窗口来自听写 | 定位已对，文案待改 |
| 用户标注歌词起点 | 无 | ✅ 行级：选一行 → 「标记为起点」→ 该行描边（§四） |
| 起点自动加搜索余量 | 不需要：我们不裁音频，只对起点之后的行发请求 | 不做（比加余量更干净） |
| 裁剪偏移量不得污染全曲时间 | 无裁剪路径（整段解码后按窗口切） | 无需改 |
| 重复副歌保留独立行与 ID | 草稿是 FIA 行序列，无段落/行 ID | **不做**：用户在第 1 步编辑歌词时自行复制粘贴 |
| 段落结构（Verse/Chorus/Bridge） | 无 | **不做**（同上） |
| 时间戳质量检测 | **无** | ✅ 本轮落地（§四） |
| 低质量状态机 pending/aligned/review/failed/manual | 只有 `ok/failure` + 草稿 | 部分：本轮给出 review 提示 |
| 统一 aligner 接口（qwen3/mfa_en/mfa_zh 可切） | 只有 MFA 两种语言 | 不做（见 §三：没有可复用的 Qwen 对齐器接口） |
| 模型对照测试（同音频同歌词） | 无 | P1，但**先和人工标注比**，不与 Qwen 比 |
| 人工修正编辑器（波形/拖词） | 只有行级时间尺 + 逐行微调 | P3 |

### 1.4 已经成立的判断

1. **窗口来源比模型更重要**：2026-12-02 实测同一首歌，整首均分窗口平均误差 14.19 s（最大 28.57 s），听写实测窗口平均 1.74 s（≤1 s 的 18/26）。换对齐模型前先把窗口做实。
2. **前奏是结构性误差**：没有起点标注时，长前奏会把整条时间轴推晚；模型无法区分「前奏」与「安静的主歌」，只有听众能标。
3. **听写失败是正常结果**：6 首无歌词的歌里 5 首返回 `no-speech`（器乐），说明人声检测可用；不要把「听写没结果」当作 bug。

---

## 二、对计划书的裁剪

照做：起点标注、搜索余量、质量检测、行级/词级时间戳（已有）、模型对照测试、统一接口、日志溯源。

改做：

- **不建独立 Python 服务**（计划书 §8.1）。我们已有 Electron `utilityProcess` 分析进程，MFA 就在里面跑；再加一个长期驻留的 Python 进程会让打包、GPU 驱动、进程生命周期全部复杂化。若 Qwen 只能走 Python，再单独立项评估。
- **先不做波形编辑器和拖词**（计划书 §六）。成本最高、收益排在「时间轴正确率」之后；先把行级做到可用。
- **不做段落/行 ID 数据模型**（计划书 §2.3）。用户定（2026-12-02）：重复副歌在第一步编辑歌词时自己复制粘贴即可，不为此改数据模型、不做段落 UI、不做段落级分段请求。

不做：自动去重副歌、自动改歌词、词级吸附到拍点、翻译/罗马音、在线 API、训练或微调模型。

---

## 三、为什么没有「复用千问 ASR 的依赖路径」

用户问过（2026-12-02）：千问 3 ASR 0.6B 已经在跑，为什么接一个对齐器要 Python / torch / onnxruntime？

查证结论：**在 sherpa-onnx 上做不到复用，不是我们偷懒。**

- `package.json` 运行时依赖只有 7 个，其中 `sherpa-onnx-node ^2.0.3` 是唯一推理依赖，**没有 Python、没有 onnxruntime-node**。
- `electron/analysis/transcribe.cjs`：Qwen3-ASR 与 SenseVoice 都走同一个 `OfflineRecognizer`，只是配置块不同（模型由用户自备）。也就是说「千问 ASR 的依赖」就是 sherpa-onnx。
- `electron/analysis/align.cjs`：对齐走 `sherpa.ForcedAligner`。`node_modules/sherpa-onnx-node/types.js` 的 `ForcedAlignerConfig` 只接受 MFA/Kaldi 目录布局（`modelDir`「must contain meta.json, final.alimdl and tree」，另有 `lexicon`）。2.0.3 里**没有 Qwen3 对齐器的模型配置**（只有 `OfflineQwen3ASRModelConfig` 这类 ASR 配置）。
- 外部项目（如 xtalk）的 `Qwen3ForcedAligner` 是**独立 Python 服务**（`base_url` + http）。Qwen3-ASR 与 Qwen3-ForcedAligner 是两个模型架构，sherpa-onnx 没有后者对应的 C API，同一个 addon 也加载不了。

因此路线收敛为：

| 路线 | 结论 |
|---|---|
| 复用 sherpa-onnx 跑 Qwen3-ForcedAligner | **不可行**（无对应 C API / 模型配置） |
| Python + torch sidecar | 不采（打包 +2–3 GB，与绿色版冲突） |
| ONNX 重写前向 + `onnxruntime-node` | 只在 MFA 对照证明「确实不够用」时才评估（模型 400–600 MB、新依赖、5–8 天、歌唱效果未知） |
| **继续用 MFA + 把窗口/起点/质量做实** | **本轮与下一阶段的主线，零新依赖** |

判据写死：先做一次**人工标注对照**（挑 1–2 首中文歌，用它们自带的、人工制作的时间轴当参考，跑现有 MFA 链路），量出行级 MAE / P90。若行级误差已在 0.3 s 内，换模型没有意义；若明显更大，再拿 ONNX spike 的 30 分钟数据去比。**这项对照已于 2026-12-02 跑完，结论见 §五。**

---

## 四、本轮已落地（2026-12-02）

1. **起点标注是「行」不是「时间点」** `src/services/lyrics/lyricAnchor.ts`：存 `{ lineIndex, text }` 到缓存（`local_lyric_anchors_v2`，200 首 / 180 天），`readLyricAnchor` / `writeLyricAnchor` / `clearLyricAnchor`；纯函数 `resolveAnchorLine(anchor, lines)` 按文本找回那一行——上方插行、行号漂移都跟得上，副歌重复时取距旧行号最近的一次，行被删了返回 null（此时提示用户重标）。
2. **对齐只做起点之后** `textTimingRun.ts`：`TextTimingOptions.anchorLineIndex`（非空行序号）；内部 `firstLine` 截后缀 `target`，估算窗口、听写窗口、覆盖率、回填全部只针对后缀，结果带 `firstLine` 供调用方映射回草稿行号。`wordTimingRun.ts` 同理按 `anchorText` 截后缀。
3. **UI** `TimingSection.tsx` + `LineTimeline.tsx`：时间轴卡片可点选（`onSelect`），选中后「标记为起点」可用；已标记的行加内描边（`data-anchor`），按钮行显示「起点：第 N 行『文本』」与「清除起点」；未标记只显示「已选第 N 行」。
4. **质量检测** `src/utils/lyrics/lyricTimingQuality.ts`：`assessLineTimings` 检查负值、倒序、重叠、零时长/过短、超出歌曲长度，只报告不修改；时间轴下方提示「N 处需要检查（从第 X 行开始）」。
5. **既有修复**（上一笔）：`untimedLyricText.ts`——「有文本无时间轴」的歌现在能被逐字/对齐读取（`59f8e872d`）。

验收：`tsc` 0；`test/unit/services/lyrics/textTimingRun.test.ts` 含 2 条锚点用例；`test/unit/lyrics/lyricAnchor.test.ts` 6 条（含副歌重复与行被删）；`test/unit/services/lyrics` + `test/unit/lyrics` 共 **66 文件 / 860 用例全过**。

---

## 五、对照实验：MFA 是准的，窗口才是病（2026-12-02 完成）

**方法**：`dev/align/accuracy-cdp.mjs` 用 Playwright 接管 dev 窗口（CDP 9222），在页面里 `import` 真实模块跑整条链路，不重写、不模拟。参考真值只能取**内嵌的人工 LRC**（`resolveLocalSongLyrics(song, 'embedded')`）：`localLyricsAssetId` 分不清「用户上传的 .lrc」与「自家对齐器写的」，拿它当基准等于自我比较。候选先清洗：去掉制作名单（作词/编曲/出品…）、`【…】` 注释、`......` 占位，再去掉机器时间轴（相邻间隔几乎完全相等）与过密行，剩 **886 首可用**（dev 库 1,584 首，其中 1,543 首带时间内嵌歌词）。

同一段音频、同一批行文本，只换「每行的窗口从哪来」：

| 歌曲（行数 / 时长） | 听写窗口（出货链路） | 人工时间戳窗口（上界对照） | 整首一次 Viterbi | 人声段分摊 |
|---|---|---|---|---|
| 红色高跟鞋 25 / 207 s | 17.31 s | **0.27 s** | 3.29 s | 4.07 s |
| 你的答案 56 / 220 s | 2.06 s | **0.30 s** | — | — |
| 一直很安静 32 / 250 s | 3.29 s | **0.86 s** | — | — |

（单位：行级 |误差| 平均。红色高跟鞋人工窗口臂：p90 0.38 s、max 0.72 s、≤1 s 的 25/25 行；听写窗口臂 p90 52.4 s、max 59.8 s、≤1 s 的 9/25 行——第 17 行起把 134–178 s 的副歌压进 107–118 s。）

**结论**：

1. **对齐器无罪，换模型没有意义。** 窗口正确时行级误差 0.27–0.86 s；Qwen3-ForcedAligner 的 ONNX / Python 两条路线与「接新模型」整件事就此关闭。
2. **病在窗口来源。** 听写窗口的问题不是「不够准」而是「会成段压扁」——重复副歌里同一段文字被对齐到同一个位置，后半首整体错位十几秒。
3. **便宜的启发式都够不着 0.3 s**：整首一次 Viterbi 3.29 s（长音频 + 重复副歌时 Viterbi 自己会挑错重复段）；人声段分摊 4.07 s（首尾 0.1–0.4 s 很准，中段 5–9.5 s 漂移）；顺序推进 11.62 s（窗口太小，行被挤到窗口开头，误差累积）；用人声段结果再播种一遍只从 4.07 降到 3.97 s（窗口本来就围着错的位置，重对齐救不回来）。
4. **因此下一步只有一个零依赖方向还值得试**：把「歌词行 → 人声段」的分配做成序列对齐（DP），而不是按字数比例分摊时间。人声段是真实音频事件（红色高跟鞋 19 段 / 25 行），DP 能在「一段装两行」与「一行跨一段」之间取折中。若 DP 仍进不了 1 s，就诚实收手：以「人声段 + 用户标的起点行」为种子 + 可疑行人工改（现有质量检测已经标得出来）。

---

## 六、后续阶段

| 阶段 | 内容 | 估时 | 验收 |
|---|---|---|---|
| P1 | ~~人工标注对照~~（2026-12-02 已完成，见 §五：MFA 够用，不换模型） | — | — |
| P1.5 | 行 → 人声段的序列对齐（DP）：用分离轨能量分段，按「段时长 vs 行字数期望时长」做单调分配，替代按字数比例分摊；仍用本工装验收 | 1.5–2 天 | 红色高跟鞋行级 MAE ≤1 s |
| P2 | ~~重复副歌与段落~~（已砍：用户在第 1 步自己复制粘贴） | — | — |
| P3 | 人工修正：行级拖拽已有，补「重新对齐当前段」「逐词微调」 | 3–4 天 | 改完不需要手工改 FIA |
| P4 | 状态机与溯源：`pending/aligned/review/failed/manual`、模型版本、音频哈希、锚点、人工修改记录 | 2 天 | 每个时间戳能回答「谁给的」 |

---

## 七、逐字结果为什么看不见（2026-12-02 诊断 → 当日已修）

现象：第 3 步点「生成逐字草稿」→ 提示「草稿已保存（26/26 行对齐）」→ 第 4 步和第 3 步都还是原来的行级歌词。

三个缺陷，都已在代码里核实：

1. **第 4 步读的是曲库，不是草稿。** `TestSection.tsx:53` 调 `loadCurrentLyricsFia(songId)`，而它（`lyricsDraftActions.ts:73-93`）只从 `local_music` 读歌词，从不读 `lyrics_draft_v1_<songId>`。可 `lyricsWorkspace.testHint`（`src/i18n/locales/zh-CN.ts:428`）写着「这里验的是第 3 步刚写好的草稿，不必先接受」——文案与实现相反。
2. **第 3 步的「变化」看不见。** `run()` 存完草稿只把 `source` 换成新 fia（`TimingSection.tsx:148-161`）；而 `applyAnswersToLines`（`wordTimingRun.ts:101-107`）对**已有时间**的行故意保留原 `startTime/endTime`（只有原本没时间的行才用词时间），竖轴上的珠子位置一模一样。离开再回来，`loadTimeline()` 又重读曲库，连内存里的那份也没了。
3. **逐字数据从来没被画过。** `readDraftLines`（`lyricsDraftEdit.ts:34-45`）只取 `text/startMs/endMs/translation/romanization`，`words` 直接丢掉；`LineTimeline` 的一切都基于行起止。`words` 在 `.fia` 里、在曲库记录里都有，只是没有出口。

结论：不是模型没出结果，是「结果没有入口」——草稿 → 预览 → 采用 → 播放这条链在三处断了；用户看到的「成功」是真的（草稿确实写进了缓存）。

| 刀 | 内容 | 落点 | 估时 |
|---|---|---|---|
| V1 | 数据层带出 `words` | `EditableDraftLine` 加 `words?: { text; startMs; endMs }[]`，`readDraftLines` 填充 | 0.25 天 |
| V2 | 面板「草稿优先」 | 新 `loadWorkspaceLyricsFia(songId): Promise<{ fia; fromDraft }>` = 草稿优先、否则曲库；`TestSection`/`TimingSection` 改用它；顶部条显示「预览草稿（未采用）」+「采用」/「丢弃」（复用 `acceptLyricsDraft`/`deleteLyricsDraft`） | 0.5 天 |
| V3 | 逐字真的画出来 | `LineTimeline` 行内逐字条：每个词按字数占宽，测试态按 `currentTime` 高亮当前词；行首「逐字 N 词」徽标 | 1–1.5 天 |
| V4 | 验收与文案 | 生成 → 第 4 步立刻见逐字高亮 → 采用 → 播放页生效 → 重开面板仍在；`testHint` 改成与实现一致；i18n 三语 | 0.5 天 |

而 `.fia` 里的 `words` 已由 `wordTimingRun.ts:178-194` 写好，这四刀纯是「取出来、显示、采用」，不动对齐链路。

**落地记录（2026-12-02，`bc94e5332`，10 文件 +310/−21）**

- V1 ✅ `EditableDraftLine` 加 `words?: EditableDraftWord[]`（`{ text; startMs; endMs }`），`readDraftLines` 把 `Word` 的秒转成毫秒；没有词的行走 `undefined`，界面按「整行一个时间」画。
- V2 ✅ 新增 `loadWorkspaceLyrics(songId): Promise<{ fia: string; fromDraft: boolean; draft: LyricsDraft | null } | null>`（`lyricsDraftActions.ts`）：草稿优先、否则回落到 `loadCurrentLyricsFia`。`TestSection` 与 `TimingSection` 都改走它；两页顶部出现「正在预览草稿：这些内容还没写进曲库。」+「接受并写进曲库」/「丢弃草稿」。第 3 步在生成/对齐/拖动之后改为**重读一次**（`loadTimeline()`），这样草稿对象本身也拿得到，顶部条不会漏。
- V3 ✅ `LineTimeline` 每行文本下方渲染逐字条（`data-line-words` / `data-word`），每词一个小块；测试态只对**当前行**的词做高亮（`data-live`），判定走 `useMotionValueEvent(currentTime, 'change')`，**只在词下标变化时 `setState`**（逐帧值不进 React state）。编辑态显示但不高亮，用来确认「这一行确实有逐字了」。
- V4 ⏳ 文案与 i18n 已改（`draftPreview` / `timelineWordCount`，三语）；实机听感验收留给用户。
- 门禁：tsc 0、`test/unit/lyrics` + `test/unit/i18n` **72 文件 / 903 用例**、dedicatus 新问题 0、offline 0。
- 已知代价：`writeLineStarts` / `writeLineTimings` / `reviseDraftFia` 会把逐字退化成「整行一个词」（防止字形时间随行边界漂移），所以「生成逐字」之后再拖动时间轴，逐字条会变粗；重新生成一次即可。这条在代码注释里，暂不修。

---

## 八、未决

1. 人声分离轨 vs 原始混音：MFA 在分离轨上更干净，但分离可能吃掉气声；§五 的人声段分摊已经在分离轨上做，混音轨未对照。
2. 5 分钟上限只在 Qwen；MFA 一次 20 分钟。若将来走 Qwen，分段粒度再定。
3. 语言判定现在按文本字符集（`alignLanguageFor`），中英混唱会整首归一类；是否需要按行判定，等 P1.5 的 DP 落地后一起看。
4. 「标记为起点」目前只影响本次对齐请求；是否把它作为时间轴的持久语义（例如后续「从这里重对齐」），等 P3 一起看。
5. §五 只测了 3 首中文歌；P1.5 的 DP 方案应以工装的 `--songs 6` 起测，并把「≤1 s 的行占比」当主指标（平均误差会被个别灾难行带偏）。
6. **词级精度还没有基准**：dev 库 `localLyricsAssetId` 为 0，内嵌 LRC 只有行级；要量化词级 MAE 需要带词时间的基准（增强 LRC / qrc / yrc）。现在逐字能显示了（§七 落地），先由用户人耳判 2–3 首：词块跟着唱的始终对得上，则 MFA 词级可用；明显提前/滞后，再谈 P1.5 的 DP 或换模型。

