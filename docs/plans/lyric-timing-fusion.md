# 歌词时间的三层证据：MFA、人声起音、Beat This

> 2026-12-03 起草。目标：把「逐字时间不准、跟不上拍」这件事拆成可测量的三层证据，先用已有资源
> （MFA 字级对齐、Demucs 人声轨、Beat This 节拍网格、现有分词）把效果做上去，**不引入新的
> 运行时、不换大模型**。外部专家的意见与本地实测合并成这一份执行方案。

## 0. 结论先说

1. **MFA 的粒度是字，改不了。** 实测：中文 MFA 对齐器对「不要问你的国家能为你做什么」返回 26 个
   字符 token（26 个字），对词典里 65.6% 的词组条目视而不见；把文本写成 `不要 问 你的 国家`
   返回的 token 与连写**完全一致**。所以「让对齐器输出词」不成立，词的粒度只能是**呈现层**的事。
2. **Beat This 不决定歌词在哪。** 节拍是音乐脉冲，不是发音事件。它的用途是给「MFA 这个时间
   值不值得信」提供旁证、并提供整首的相位/置信度体检，**不参与逐字吸附**。
3. **最先做、收益最确定的两件事**：①窗口右边界放宽（现在的行窗口常常比真实演唱短，最后两三个
   字被压扁）；②按词组呈现与编辑（用现有分词，零新依赖）。起音检测排第三，节拍排第四。
4. **词级精度的基准我们现在没有。** 之前量的是行级（0.27–0.86 s）。方案里明确「先补仪器、再改
   算法」，不允许用「看起来顺」代替测量。

## 1. 现状盘点（都在代码里核实过）

| 组件 | 事实 | 落点 |
| --- | --- | --- |
| MFA 对齐 | sherpa-onnx `ForcedAligner` + MFA GMM-HMM（zh 35.7 MB / en 49.5 MB），逐行窗口内 Viterbi，输出 **字符级** token | `electron/analysis/align.cjs`（`windowFor` / `alignLine` / `wordsFrom`） |
| 行窗口 | `[行起点 − 0.3 s, 行终点 + 0.3 s]`，`PAD_SECONDS = 0.3` | 同上 |
| 覆盖率 | 单行 = 最后一个词的结束位置 ÷ 窗口长度；整首 = 对上行数 ÷ 应上行数；`MIN_LINE_COVERAGE = 0.5`、`MIN_SONG_COVERAGE = 0.5` | `src/utils/lyrics/wordTiming.ts` |
| 窗口来源 | 有时间轴时用歌词自己的时间；没有时用听写实测（`asrWindowsFor`）或按字数均分（`estimateLineWindows`） | `src/services/lyrics/textTimingRun.ts`、`src/services/lyrics/asrLineWindows.ts` |
| 人声轨 | `separateVocalSamples` 出整轨人声 44.1 kHz mono，`resampleToModelRate` 到 16 kHz；两条歌词流水线已共用 | `src/services/lyrics/vocalSamples.ts` |
| Beat This | 22.05 kHz、hop 441（**20 ms 一帧**）；输出 beats / downbeats；**逐帧 beat logits 已经在内存里**（`BeatGrid.beatLogits`，GPU 路线才有），并已用于逐拍置信度与重音 | `src/services/analysis/beatThis.ts`、`beatGrid.ts`、`beatAccents.ts` |
| 节拍缓存 | `StoredBeatGrid { version, beats, downbeats, accents? }` 存在 `beat_this_grid_<key>`；**logits 没落盘** | `src/services/analysis/beatGrid.ts` |
| 分词 | 默认 `segmentLyricWords`（icu-folia = `Intl.Segmenter` 词边界），用户/AI 的分词存在 `LyricSegmentationRecord`，按 `起点毫秒|行文本` 匹配 | `src/utils/lyrics/wordSegmentation.ts`、`src/services/lyricSegmentation.ts` |
| 消费方 | automix 只用 `{offset, period}`；智能动感模式的视觉特效读拍点/重音 | `src/services/analysis/beatGrid.ts` 注释 |

**一个重要的简化**：分词不需要调用 AI。`segmentLyricWords(text)` 就是内置的词边界切分，
已存的分词记录是「用户觉得默认切得不对」时的覆盖。所以「逐词呈现」这条**零调用、零成本**。

## 2. 三层证据，各自独立

```
音频 ──┬─ Demucs 人声轨 ──► ① MFA 字符时间（逐行窗口内对齐）
       │                  └─► ② 人声起音候选（RMS + spectral flux + 高频变化）
       └─ 原始混音 ──────► ③ Beat This 拍点 / 重拍 / 逐帧 logits

        三份证据各自落盘，融合只在最后一步做，原始值永不覆盖。
```

三层的职责写死：

- ① MFA：**歌词大概在哪**（唯一的时间来源，除非下面两条给出足够强的反证）。
- ② 起音：**这个位置附近是否真的出现了一个新的发音事件**（唯一的修改依据）。
- ③ 节拍：**这个位置在音乐结构里是否合理**（只提高/降低置信度，不单独构成修改理由）。

## 3. 融合规则

对每个**词组起点**（不是每个字，不是行尾）：

```
mfa   = MFA 给出的时间
onset = 在 [mfa − W, mfa + W] 内检出的最强起音（W = min(120 ms, 0.2 × 局部拍间隔)）
beat  = 附近节拍网格（1、1/2、1/4 拍）上的最近位置 + 该位置的 logit 置信度
```

| MFA 与起音 | 起音显著性 | 节拍证据 | 处理 |
| --- | --- | --- | --- |
| 差 ≤ 40 ms | 任意 | 任意 | 保留 MFA（两者互相印证） |
| 差 > 40 ms | 强（≥ 本曲 p90） | 任意 | **修正到起音**，记 `adjusted` |
| 差 > 40 ms | 弱 | 节拍位置合理 | 不自动改，标 `review` |
| 差 > 40 ms | 弱 | 节拍位置也不合理 | 不自动改，标 `low_confidence` |
| 窗口内有多个强起音 | — | — | 不选，标 `ambiguous` |

硬规则：

1. **只修词组起点**；词组终点继承 MFA；词组内部字符**不**再逐字制造边界。
2. 修正是「整词平移」，保证单调；越界（与相邻词/行重叠）就不修。
3. 原始 MFA 值、起音候选、节拍参考、决策理由全部保留（旁路证据文件），可撤销、可重算。
4. 自动修正的错误率（改完比原来差）**必须 < 5%**，否则默认全关。

## 4. Beat This 的四个用途（按价值排序）

1. **逐帧 logits 落盘**：`StoredBeatGrid` 加可选 `beatLogits`（int8 量化，50 fps ≈ 60 KB/分钟）。
   它回答「这个位置附近到底有没有节拍峰值、峰值清不清晰」，比「离最近拍多少毫秒」有用得多。
2. **局部拍间隔与细分网格**：用 `beats[i+1] − beats[i]` 算局部 BPM（中位数平滑），建 1/2、1/4 拍
   网格。**不建 1/8**，先看数据。
3. **相位直方图**：每个词组起点在所属拍内的归一化相位 `p = (t − bᵢ)/(bᵢ₊₁ − bᵢ)`，按段落
   （主歌/副歌）分别统计。分布集中（例如 60% 落在 0.25 附近）才认为这首歌有稳定的节奏相位；
   集中则可用中位相位做**体检**，并在 UI 上提示「整首疑似统一晚 80 ms」——**由用户点一下才应用**，
   不自动改。
4. **重拍辅助段落判断**：两次副歌是否落在相同小节位置、段落是否在小节边界结束。用于人工分段与
   锚点提示，不参与时间修正。

明确不做：把字吸到最近拍、把词组吸到重拍、用全曲平均 BPM 建网格、用固定 120 ms 窗口。

## 5. 起音检测（不引模型，纯信号）

在 Demucs 人声轨（44.1 kHz 或 16 kHz 均可）上：

- 帧长 10–20 ms、hop 5–10 ms；三个特征：**RMS**、**spectral flux**（正半波差分求和）、
  **2–6 kHz 频带能量变化**（擦音/辅音起始）。
- 显著性按局部自适应：`(x − 局部中位数) / (局部 p95 − 局部中位数)`，不做全曲固定阈值。
- 峰值挑选：在 ±W 窗口内取显著性最大者；若次大值 ≥ 最大值的 0.85 且距离 > 60 ms → 判 `ambiguous`。
- 输出统一到 16 kHz 的样本级时间，再转回秒。

已知失败模式（写进代码注释与 UI 提示）：颤音/转音的周期性起伏、呼吸声、和声/伴唱、拉长音
（没有新起音）、擦音能量低。所以起音只是**候选**，没有强证据不动 MFA。

## 6. 呈现层：词块

- 词边界来源优先级：用户/AI 保存的 `LyricSegmentationRecord` → `segmentLyricWords`（icu-folia）。
- 词块时间 = 首字起点 → 末字终点（末字终点由下一字/行末派生）。
- 词内不再显示逐字边界；编辑时拖词块整体平移，落盘时均分到字（`writeWordTimings` 已有）。
- 行窗口放宽：请求给对齐器的窗口右边界改为 `min(下一行起点, 行终点 + 0.8 s)`，让唱过行尾的字有位置。

## 7. 数据落盘

不污染 `.fia`（导出格式要保持干净）。旁路一份证据缓存：

```ts
// 缓存键 lyricTimingEvidence_<playbackSongKey>
interface LyricTimingEvidence {
    version: 1;
    songKey: string;
    updatedAt: number;
    aligner: 'mfa-zh' | 'mfa-en';
    phrase: Array<{
        line: number;       // 行下标
        word: number;       // 词组下标
        text: string;
        mfa: { start: number; end: number };
        onset?: { candidate: number; salience: number };
        beat?: { nearest: number; subdivision: 'beat' | 'half' | 'quarter'; phase: number; logit: number };
        decision: 'keep' | 'adjusted' | 'review' | 'low_confidence' | 'ambiguous';
        applied?: number;   // 实际写入的时间（adjusted 时才有）
    }>;
}
```

重跑任意一层不需要重跑另外两层；用户手改之后，证据里的 `applied` 与成品不一致时以成品为准。

## 8. 阶段与估时

| 阶段 | 内容 | 估时 | 验收 |
| --- | --- | --- | --- |
| P0 仪器 | `dev/align/accuracy-cdp.mjs` 加 4 臂（A 现状 / B 窗口放宽 / C +起音 / D +节拍），统计行首误差、词组起点误差、≤100 ms 命中率、**错误修正率**；5 首不同风格 | 1–1.5 天 | 出对照表，能回答「哪一层真的有用」 |
| P1 窗口 + 词块 | 窗口右边界放宽；行内按词呈现与编辑；行/词的邻居约束沿用 0.1 s | 1.5 天 | 不改时间戳也能肉眼看出「字不再挤在行尾」 |
| P2 起音 | `vocalOnsets.ts` 纯函数 + 融合规则 + 证据落盘 + UI 三态标记 | 2 天 | 自动修正的错误率 < 5%；带 `review` 的行可一键定位 |
| P3 节拍 | logits 落盘（int8）、细分网格、相位直方图、整首偏移提示（手动应用） | 1–1.5 天 | 至少能回答「这首歌是否存在系统偏移」 |
| P4 反馈闭环 | 波形/时间轴上叠三种参考线（MFA 实线、起音虚线、拍点刻度）、记录人工修正差值 | 2 天 | 人工改动量随时间下降 |

只做 P0+P1+P2 约 **4.5–5 天**，这也是建议先批的范围；P3/P4 看测量结果再定。

## 9. 评估指标

- 词组起点 **MAE**、**P90**、**≤100 ms 命中率**（对照人工标注）。
- **错误修正率** = 自动修正后比 MFA 原始值更差的比例（目标 < 5%）。
- **人工调整次数/首**（P4 之后）。
- 覆盖率不能作为准确率指标（见 §1：它量「填满窗口」，不量「准」）。

## 10. 明确不做

- 不把字/词吸到最近节拍或重拍。
- 不换 MFA 模型，也不为 Qwen3-ForcedAligner 引入 onnxruntime / Python。
- 不在词内制造逐字边界精度（逐词已经够用，继续细分是虚假精度）。
- 不用覆盖率作为「对齐质量」的唯一门禁；它只决定「写不写库」。

## 11. P0 结果：窗口粒度是真的，起音与节拍不是（2026-12-03 凌晨）

仪器：`dev/align/p0-cdp.mjs` 连真实链路（CDP 里跑 `runLineAlignment` + `asrWindowsFor`），四臂共用同一份
人声样本（A 现状 / B 右边界放宽 0.9 s / C 词首吸附到 ±0.12 s 内最强起音 / D 再加节拍细分 60 ms 过滤），
`--chunk N` 把听写窗口从默认 25 s 改成 5 s；`dev/align/analyze-p0.cjs` 按「参考跨度是否吻合音频时长」
与「误差是否随播放时间增长」分档统计。20 首中文歌，参考是文件内嵌的带时间 LRC，先清掉制作名单、
舞台指示（男：/女：）、标题卡与「机器批量生成」标记。

| 配置 / 档位 | 去偏移 MAE | ≤100 ms | ≤300 ms |
| --- | --- | --- | --- |
| 25 s，全部 20 首 | 7.78 s | 9.3% | 14.1% |
| 25 s，参考可信（跨度 0.93–1.03 且漂移 <5%） | 3.97 s | 13.0% | 19.6% |
| 25 s，最严（漂移 <2%，3 首） | 3.38 s | 18.1% | 28.3% |
| 5 s，全部 20 首 | 6.45 s | 12.5% | 18.6% |
| 5 s，参考可信（8 首） | 3.35 s | 19.6% | 30.2% |
| 5 s，最严（漂移 <2%，5 首） | 2.54 s | 19.7% | 28.0% |

（「去偏移 MAE」= 先减掉每首自己的误差中位数再算 MAE。整首平移 2 s 只需一次全局平移就能救，
词内抖动才需要更好的对齐，所以主判据用它。）

三个结论：

1. **窗口粒度是真的，值得做。** 25 s → 5 s 在可信子集上把去偏移 MAE 从 3.97 s 降到 3.35 s，
   ≤100 ms 命中率 13.0% → 19.6%（相对 +51%）。代价是听写调用次数 ×5（qwen3-asr 上一首歌从
   25–30 s 变成约 2 分钟），所以只做「单曲更准」的可选项，批量默认不加时。
2. **起音与节拍在这批数据上没有收益，据实砍掉。** 四臂 MAE 差 <0.3%：B 与 A 只差 0.001 s；
   C / D 把词首吸附之后 MAE 几乎不动，却把「相邻词间距 <45 ms」的挤字比例从 2.0% 推到 9.7%
   ——吸附会把本来均匀的字挤进人声起音那一侧。**P2（纯信号起音）与 P3（节拍 logits / 细分网格）
   不做**，Beat This 只保留现状的拍点用途。
3. **最大的噪声源是参考，不是对齐器。** 20 首里只有 11 首的 LRC 跨度与音频时长吻合，只有 3–5 首
   误差不随播放时间增长：最坏的一首参考与音频差 52 s（LRC 属于另一版剪辑），另一首漂移 0.15
   （参考比音频短 10%）。因此内嵌 LRC 只能做「同参考下的相对比较」，不能当绝对精度的金标准；
   绝对精度要等人工标注（P0.5：3 首、每首 20–30 个词组起点，约 30 分钟）。

顺带修掉的一个真问题：首段未匹配的行原来被摊进整个前奏（珊瑚海首行因此早 9.6 s），现在改为
从下一条已匹配行**往前推**，用实测的「每字秒数」估这一段，不再假设前奏里有人在唱。

产物：`data/artifacts/align-p0/`（`report-5s.md/json`、`report-25s.md/json`、`word-timings.json`、
`backup.json`、`lyrics/*.lrc` 20 首）；5 s 档的结果已写进曲库（20/20），
`node dev/align/p0-cdp.mjs --restore --out data/artifacts/align-p0` 可回滚。回滚是逐首的：
`backup.json` 存着全部 20 首在实验前的状态，实验前就没有库内歌词的歌会恢复成「没有」，而不是继续留着生成稿。

## 12. P1 落地（2026-12-03 上午）

P0 的聚合数字（可信子集 ≤100 ms 13.0% → 19.6%）在逐曲复核时露出了另一面：20 首里 **8 首变好、8 首变差、
4 首基本持平**。聚合改善主要来自少数大幅修正（例如某首 37.2 s → 2.8 s），但也有歌真的被 5 s 窗口弄坏
（例如 2.71 s → 8.14 s、4.63 s → 19.13 s）。所以 P1 的落地不是「默认更准」，而是「**更慢的那一档交给用户按歌决定**」。

### 12.1 听写窗口偏好

| 存储键 | 作用域 | 默认值 |
| --- | --- | --- |
| `lyrics_transcript_window_v1` | 单曲「校对时间轴 → 生成逐字时间」 | `fine` |
| `lyrics_transcript_window_batch_v1` | 批量歌词处理 | `fine` |

**2026-12-28 起两边默认 `fine`（5 s）**：2026-12-03 初版因 P0 20 首内嵌 LRC 逐曲复核 8 好 8 差 4 平、
且按听写调用次数估算成本 ×5，把默认留成 `standard`。2026-12-28 用 7 首带逐字时间的外挂歌词重建
真值基准（见 [`word-timing-sidecar-benchmark.md`](word-timing-sidecar-benchmark.md)）：25 s → 5 s + 边界去重后
行首 MAE 1.366→0.552 s、行尾 1.459→0.659 s、词首 MAE 1.174→0.605 s，端到端耗时实测约 1.0–1.7×（不是 ×5）。
因此单曲与批量默认都改为 `fine`；显式选择 `standard` 时仍按 25 s 运行，已存过的偏好值继续按用户选择读取。
两个偏好键仍分开存，坏值 / 隐私模式 / 无 `localStorage` 回落到 `fine`。

`standard` = 不传 `chunkSeconds`（主进程默认 25 s）；`fine` = 传 `{ chunkSeconds: 5 }`。透传链路：
`WordTimingOptions.transcript` / `BatchLyricsOptions.transcript` → `generateWordTimingLyrics` 的
`deriveWindows` 闭包 → `asrWindowsFor(..., { chunkSeconds })` → `transcribeLyricAudio` → `electron/analysis/transcribe.cjs`
（2..25 s 钳位）。首次对齐与覆盖率不足时的重测走同一个闭包，所以两处都带上窗口选项；
`standard` 不带任何 `chunkSeconds`，主进程行为与 P1 之前逐字节一致。

文案（三语）：`timingTranscriptWindow` / `timingTranscriptStandard` / `timingTranscriptFine` /
`timingTranscriptFineHint`（说明 5 s 更准、整条链路约慢 1.5 倍、可切回标准 25 s）/ `batchTranscriptWindow`。运行中点它不生效
（`disabled`），避免跑到一半换窗口让结果没法解释。

### 12.2 词组规则与呈现

- 纯函数 `src/utils/lyrics/wordGroups.ts`：`groupLineWords(line)` 只读**已经烘进结构的词边界**——
  连续两个 `line.words` 里 `endTime` 与下一个 `startTime` 间隔 **< 40 ms** 视为同一个词，否则每个字自成一组；
  `groupIndexAt(groups, wordIndex)` / `groupWordRange(groups, groupIndex)` 负责下标与组号互查。
- **不做分词**：不调 AI、不引依赖、不用 `Intl.Segmenter`。分词是 `applyLyricWordSegmentation` 的职责，
  在呈现层再切一次只会让「界面上的词」和「写盘时的词」两套语义打架。分组是纯结构分组，与时间数据的
  编辑完全解耦：拖动 / 微调只改时间，不改分组。
- 渲染在 `src/components/lyrics-workspace/WordGroupStrip.tsx`：每个词组一个外框
  （`data-lyrics-word-group="{lineIndex}:{groupIndex}"`），圆角、`:hover` 淡底、选中时 `inset` 描边；
  框内仍是原来的「字 + `mm:ss.xx`」小块；组内 `gap-[2px]`、组间 `gap-[6px]`，所以「同一个词」与
  「相邻的词」一眼能分开。长词允许框内折行，不会把卡片撑出边界。

### 12.3 快捷键与推箱子

| 操作 | 键 | 效果 |
| --- | --- | --- |
| 选整组 | 点组内任意字 | 选中该组，组外框描边；同时保留单字选择 |
| 移整组 | `Ctrl+↑ / Ctrl+↓` | 组内每个字的 start/end 一起走 ±`stepMs`（默认 50 ms），组内相对间距不变 |
| 移单字 | `← / →` | 只挪当前字 |
| 移整行 | `↑ / ↓`（不按 Ctrl） | 保持原来的行级位移语义，不被 Ctrl 分支顺手改掉 |
| 取消组选择 | 点空白处 / 点卡片 | 清组选择；点空白**不跳播**（原有行为保留） |

推箱子逻辑只有一份：`src/utils/lyrics/wordNudge.ts` 的 `nudgeWordBlock({ starts, from, to, deltaMs, gapMs,
headLimit, tailLimit })`。单字微调传 `from === to`，整组位移传组的词区间；两条硬规则不变：同一行相邻块
至少隔 `WORD_GAP_MS`（100 ms）、行尾到下一行首至少隔 `LINE_GAP_MS`（100 ms）。碰壁时把挡路的邻居推走，
被推的字沿用原来的 `data-pushed` 高亮；真的贴边时整串位移自动缩到刚好贴边。`writeWordTimings` 的 40 ms
最小时长仍然生效，所以极短的字（<40 ms）落盘后会被撑到 40 ms——这是既有写盘规则，不是本页新增的限制。

### 12.4 门禁与文件

- `tsc --noEmit`：0。
- `vitest run test/unit/lyrics test/unit/services/lyrics test/unit/i18n test/unit/lyrics-workspace`：
  **80 文件 / 984 用例全过**（新增 `wordGroups` 11 条、`wordNudge` 8 条、`lineTimelineWordGroups` 组件测试 4 条、
  窗口偏好 5 条、窗口透传 4 条）。
- `node dev/dedicatus/cli.mjs`：新问题 0（基线 37）；`node tools/check-offline.mjs`：出网 0。
- 提交：`cf9671fa2`（窗口选项 + 偏好 + i18n）、`8e1d55d15`（词组纯函数 + 单测）、
  `5992bf043`（词组渲染 + Ctrl+↑↓ 整组位移 + 推箱子纯函数）、本轮文档提交。
- 主要文件：`src/services/lyrics/transcriptWindowPreference.ts`、`src/services/lyrics/wordTimingRun.ts`、
  `src/services/lyrics/batchLyricsRun.ts`、`src/components/lyrics-workspace/ui.tsx`、
  `src/components/lyrics-workspace/WordGroupStrip.tsx`、`src/components/lyrics-workspace/LineTimeline.tsx`、
  `src/components/lyrics-workspace/sections/{TimingSection,BatchSection}.tsx`、
  `src/utils/lyrics/{wordGroups,wordNudge}.ts`、`src/i18n/locales/{zh-CN,en,in}.ts`、
  `dev/dedicatus/storageKeys.mjs`。

### 12.5 已知限制 / 留待实机验收

- `fine` 已是 2026-12-28 起的默认（见 §12.6）；初版 P0 的内嵌 LRC 复核是旧结论，仍保留在 §12.1 上文供追溯。
- 分组用 40 ms 阈值是结构规则，不做语言分词：英文按空格切出来的词若被 ASR 打断（间隔 ≥40 ms）会显示成
  多组，属于预期行为；要重切请走既有的「重新分词」链路。
- `Ctrl+↑/↓` 在部分输入法 / 窗口管理器或系统级快捷键下可能被占用，需要实机确认；即使被占用，
  `←/→` 单字微调与 `↑/↓` 行级位移不受影响。
- 需人工看手感：组间距（2 px vs 6 px）、组外框 hover/选中的对比度、窄卡片下长词折行后的可读性。

### 12.6 真值基准与默认窗口变更（2026-12-28）

- 新增 `docs/plans/word-timing-sidecar-benchmark.md` 与 `dev/align/sidecar-bench.mjs`：以曲库 7 首可信外挂逐字歌词为真值，先评行首/行尾，再评词首/词尾；难念的经因参照与音频不符被排除。
- 修复：`asrLineWindows.ts` 去掉相邻 ASR chunk 重叠边界上的重复字符；`wordTiming.ts` 的 `findTokenInLine` 在大小写折叠后取最早匹配，避免 `You ... you` 这类重复词导致整行被弃。
- 结果：行首 MAE 1.366→0.552 s、行尾 1.459→0.659 s、词首 1.174→0.605 s（5 s + 去重；详表与逐曲数字见新文档）。端到端耗时 25 s→5 s 为 1.0–1.7×。
- 产品默认 `lyrics_transcript_window_v1` / `lyrics_transcript_window_batch_v1` 都改为 `fine`；`WordTimingOptions.transcript` 未传时也走 5 s，只有显式 `standard` 仍用 25 s。三语文案与界面注释同步改为「5 s 更准、约慢 1.5×」。
- 门禁：相关 lyrics/i18n 10 文件 133 测试全过；`tsc --noEmit` 0；`dedicatus` 新问题 0。
