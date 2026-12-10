# 歌词工作台一分为二：逐字稿与翻译（只读盘点 + 规划）

状态：**规划（2026-12-10）**，只读盘点已完成，未动代码。盘点数据见 §4、§5 的表格。
目标：现在的「歌词工作台」在翻译上体验不错，但逐字歌词效果不佳。把它定义为 **歌词工作台 · 逐字稿**，另开一个 **歌词工作台 · 翻译**；两者共享草稿、存储、导出与测试播放，只是流水线与默认动作不同。

## 1. 结论

- 拆的是**入口与流水线**，不是数据：两个工作台写的是同一份 `.fia` 草稿、同一份曲库歌词（`localLyricsContent`）和同一份译文镜像（`localTranslationLyricsContent`）。
- 逐字稿保留 6 个分区（取词 / 草稿 / 时间轴 / 测试 / 样式 / 批量），翻译工作台只留 3 段：**取词 → 译文 → 校对与保存**，另有「需要翻译的歌」清单与「批量译文」。
- 翻译能力今天散在 `ContentSection`（逐行译文/注音 + 模型加译）和 `batchLyricsRun`（硬编码中文）。拆出来后，译文编辑成为翻译工作台的主界面，逐字稿只在草稿区保留一个只读的译文列。
- 「公认译本」首期**不新增出网**：由用户已配置的 AI 模型凭歌名/歌手/专辑给出它记得的通行译本，并标注 `published / machine / user` 三种来源；用户可粘贴自己的译本。联网检索留给第二期单独立项（见 §7 的方案 B/C）。
- `localTranslationLyricsContent` 目前全库为空——说明**现有曲库没有任何一首带译文**，翻译工作台是译文的唯一来源，不用担心「覆盖已有译文」。

## 2. 现状盘点

### 2.1 一个面板，六块，四步

| 分区 | 文件 | 作用 | 翻译工作台需要吗 |
|---|---|---|---|
| 取词 source | `sections/SourceSection.tsx` | 现有歌词三来源（内嵌/外挂/曲库）、听写、导入文本、演唱语言覆盖（自动/中文/英文） | 要；但「听写」只属于逐字稿 |
| 草稿 content | `sections/ContentSection.tsx` | 候选草稿的接受/丢弃；逐行译文、注音编辑；「加译文/注音」调模型 | 要，且是主界面 |
| 时间轴 timing | `sections/TimingSection.tsx` | 行/词对齐、偏移、手动打点 | 不要 |
| 测试 test | `sections/TestSection.tsx` | 播放校验、写库 | 要（轻量版） |
| 样式 style | `sections/StyleSection.tsx` | 跳到播放特效面板 | 不要 |
| 批量 batch | `sections/BatchSection.tsx` | 整张歌单跑「找词→对齐→翻译→写库」 | 要，但只跑「翻译→写库」 |

流水线（`PipelineHeader.tsx` 的 `STEPS`）：获取歌词文本 → 翻译 → 时间轴 → 测试和保存。名字就冲突了：**第二步叫「翻译」，但翻译只是草稿区里的一个附属动作**，逐字稿用户每次都路过它。

### 2.2 存储与格式（共享，不动）

- 草稿 = 一整份 `.fia` JSON（`lyricsDraftModel.ts`）：`lines[]` 每行有 `text / start / end / translation / romanization`（逐行字段见 `lyricsDraftEdit.ts` 的 `writeLineTranslations`）。
- 曲库 = `local_music` 的 `localLyricsContent`（应用写回的那份，通常是 `.fia` 文本）+ `localTranslationLyricsContent`（译文镜像，供播放层当双语 LRC 用）。
- 播放读法 = `localSongLyrics.ts` 的 `candidatePayloads`：app / sidecar / embedded 三份候选，译文分别走 `tLrcContent` / `translationContent`。
- 导出 = `LyricExportDialog` + `services/lyricExport/`：格式 `fia | lrc | vtt | ttml`，选项 `includeTranslation`、`includeRomanization` 已存在。`fia` 是无损格式，其余三种按行导出。

## 3. 两个工作台的用户任务

**逐字稿**：让标题/歌词跟着唱到的字亮起来。主界面是时间轴与逐字对齐；译文只是草稿里顺带保留的字段。
**翻译**：把一首非母语歌的歌词变成可读的译文，校对后写回曲库、必要时导出成通用格式给别的播放器用。不需要时间轴，不需要逐字，只需要**原文—译文对照**和「这一行翻得对不对」。

## 4. 盘点 a：非显示语言的歌曲

判定方法（只读，逐行脚本投票）：

1. 取非空正文：`localLyricsContent` → `embeddedLyricsContent` → `localSidecarLyricsContent`。
2. `.fia` 取每行 `text`；纯文本去掉时间戳/词标签，跳过 `// 译文`、`~ 注音` 行。
3. 按 Unicode 脚本统计字符：Han / Hiragana / Katakana / Hangul / Latin / Cyrillic / Greek / Arabic / Thai / Devanagari / 其它。
4. `dominant` = 最多脚本；`secondShare` = 第二脚本占比。
5. 「需要翻译」= 主导脚本 ≠ 目标语言的脚本；混合歌 = 第二脚本占比 ≥ 阈值（首期 5%），或逐行出现与主导不同的脚本行 ≥ 2 行。

显示语言 → 脚本映射：`zh-CN` / `zh-TW` → Han；`en` / `in` → Latin；其余显示语言先按「自动」，在设置里给「翻译目标语言」下拉。

### 4.1 盘点结果

（待 `lyrics-inventory` 子代理回报后填入：总行数 / 有词曲目 / 各脚本计数 / 混合三档 / 中韩、中日对照样本。）

## 5. 盘点 b：自带译文

判定：

- `.fia`：逐行 `translation` 非空的行数；
- 纯文本：`// 译文` 标记行；
- 字段：`localTranslationLyricsContent`、`embeddedTranslationLyricsContent` 是否非空。

### 5.1 盘点结果

（待回报。已知：`localTranslationLyricsContent` 与 `embeddedTranslationLyricsContent` 在现有 1,710 行里全部为空，0 字节；即**没有任何一首歌自带译文**。）

## 6. 翻译工作台（c）

### 6.1 流程

```
取词（曲库/内嵌/外挂/粘贴） → 检测歌的语言与逐行语言 → 生成译文 → 逐行校对 → 写回曲库 → 导出
```

- **取词**：复用 `SourceSection` 的三来源读取与导入；新增「只粘贴文本」入口（翻译用户往往只有文本）。
- **语言**：`lyricsLanguage` 新服务给出「整首主导语言 + 每行语言」；顶部显示「中文演唱 / 韩文演唱 / 中韩混合」，可像 `singingLanguage.ts` 那样手动覆盖（按歌存在 localStorage）。
- **生成**：复用 `lyricsTranslate.translateLyricsDraft`（分段、行数校验、失败语义都在），补两件事：
  1. 目标语言从设置/显示语言来，不再硬编码 `中文`（`batchLyricsRun.ts:242` 现在就是硬编码）；
  2. 提示词加**歌名 / 歌手 / 专辑**上下文（`shared/lyricsTextPrompt.mjs` 的 `buildTranslateSystemPrompt` 目前只有目标语言，`main.cjs:8068` 也不传元数据），并加一条「如你知道这首歌通行出版的译本，优先采用其措辞并自报来源；不确定就直译」。
- **校对**：正文区即 `ContentSection` 的双语列（原文 / 译文），逐行可改；改动写草稿，不直接写库。
- **写库**：沿用草稿「接受」语义——`.fia` 行级 `translation` 写进 `localLyricsContent`，同时生成/更新 `localTranslationLyricsContent` 镜像；写库前弹确认（和逐字稿一样）。
- **导出**：复用 `LyricExportDialog`，翻译工作台把 `includeTranslation` 默认勾上；格式仍是 fia / lrc / vtt / ttml。

### 6.2 译文来源与「公认译本」

首期三种来源，写进草稿/曲库的一个可选字段：

| 来源 | 怎么来 | 标注 |
|---|---|---|
| `user` | 用户手改或粘贴 | 「手动」 |
| `published` | 模型回答里声明采用了通行译本，并给出译者/版本 | 「通行译本 · 模型转写」 |
| `machine` | 模型直译 | 「机器翻译」 |

- **首期不新增出网**：不调用搜索 API，不抓网页。模型只知道训练数据里的通行译本，`published` 只是「模型声称」，界面上写清「来源由模型自述，请自行核对」。
- **第二期再立项**（见 §7）才考虑真正的联网核对。

### 6.3 写库与回退

- 写库前把旧值保存在草稿的 `before` 里（逐字稿已这么做）；译文的回退 = 走同一份草稿的「丢弃」。
- 机器译文不得覆盖 `user` 来源的译文：整首生成时跳过已有 user 译文的行；确要覆盖必须逐行确认。
- 行数/顺序发生变化（用户改了原文）时，译文按行索引失效——提示「原文改过 N 行，译文需重跑」。

## 7. 「联网搜索公认译本」的三种做法

| 方案 | 做法 | 代价 | 结论 |
|---|---|---|---|
| A | 只用模型知识（提示词加歌名/歌手），不新增请求 | 几乎为零 | **首期采用** |
| B | 用户 AI 提供商若支持联网工具，由模型侧检索 | 无新依赖，但结果不可控，无法验证 | 二期可选，需 provider 能力探测 |
| C | 新增搜索 API（Bing/DDG/维基）由主进程发起 | 违反「默认零出网」三条例外，要新增白名单 + 密钥管理 | 不采用，除非人类另批 |

B 若要做，必须先在 `docs/plans/offline-boundary.md`（或现行例外清单）登记「翻译核对」这一例外，并复用 `electronNet.fetch` 与 `safeStorage`。

## 8. 盘点 e：还没被想到的

1. **目标语言 ≠ 显示语言**：英文界面听中文歌的人，要能把译文设成英文；需要独立的「翻译目标语言」设置（默认跟显示语言）。
2. **逐字稿与翻译共享草稿的冲突**：翻译工作台写的译文不能被逐字稿的时间轴步骤覆盖；时间轴只动 `start/end`，译文只动 `translation`，两边都要守住「另一侧字段原样保留」。
3. **人工译文保护**：`user` 来源的译文默认锁住，批量跑不过它。
4. **术语一致**：歌名、人名、专有名词需要一个可编辑的「对照表」（至少每首歌一份），否则同一首歌里前后译名会飘。
5. **版权与署名**：`published` 译文要保留译者/版本字段，并明确「只存本地、不分发」。
6. **混合语言的行级开关**：中文歌里的英文副歌（§24.6 的开放问题）默认不翻，允许逐行勾「要翻 / 不翻」。
7. **繁简跟随**：目标中文时，简体界面出简体、繁体界面出繁体；`zh-TW` 需要单独 target。
8. **纯音乐 / 无词**：盘点时要能识别并排除（`pureMusic` 语义已有）。
9. **性能**：打开「需要翻译的歌」是一次全库扫描；必须只读 summaries、分批、可取消，不能像上次那样整表读 1,710 行正文。
10. **LRC 双语的写法**：导出时同一时间戳两行（原文 + 译文）还是译文行独立时间？需要定规范并写进导出文档；VTT/TTML 同理。
11. **批量成本**：整库翻译要显示「将调用模型 N 次 / 约 X 行」，默认只跑没有译文的歌，可暂停。
12. **失败重试**：模型返回行数不符时，`translateLyricsDraft` 已有 `count-changed`；翻译工作台要把失败行标出来单独重跑，而不是整首丢弃。

## 9. 盘点 f：现有文案要改的地方

| 位置 | 现在 | 问题 | 改成 |
|---|---|---|---|
| `lyricsWorkspace.title` | 歌词工作台 | 拆分后有两个 | 歌词工作台 · 逐字稿 |
| 新增 `lyricsTranslation.title` | — | — | 歌词工作台 · 翻译 |
| `pipelineStepText` | 翻译 | 逐字稿里这步其实是草稿 | 草稿 |
| 翻译工作台步骤 | — | — | 取词 → 译文 → 校对与保存 |
| `options.openLyricsWorkspaceHint` | 「听写、搜歌词、翻译、对时间轴、做逐字，都在这块浮层里按一首歌走完；不再批量跑。」 | 「搜歌词」已删除（§15）；「不再批量跑」与批量分区矛盾（§19–20） | 重写为两句话，分别指向两个工作台 |
| `options.openLyricsWorkspace` | 打开歌词工作台 | 需要两个按钮 | 打开逐字稿 / 打开翻译 |
| `pipelineTargetNoneHint` | 「工作台只处理当前这一首。」 | 翻译工作台也成立 | 保留 |
| `sourceTakeSidecar` | 「用外挂覆盖」 | 指的是外挂歌词写进曲库，不是译文 | 「用外挂歌词覆盖曲库」 |
| `lyricsStatusWord` / `sourceMetaWordTimed` | 「逐字」 | 与「逐字稿」混用 | 统一为「逐字歌词」或「逐字」二选一 |
| 批量分区 | 「找词→对齐→翻译→写库」 | 翻译工作台的批量只该跑翻译 | 按模式隐藏「找词/对齐」 |
| `lyricsWorkspace.sourceOriginSystem` | 「曲库里的歌词（工作台写回的）」 | 两个工作台都写回 | 「曲库里的歌词（工作台写回的）」可保留，但提示里说明是哪个 |

同时清掉账本里已知的孤儿键：`sidecarIngestNoLyrics` / `sidecarIngestLines`（`SidecarSyncDialog` 已删除，三个语言包 :355–356 仍留着）。

## 10. 实施拆分

**P0 · 拆分骨架（0.5–1 天）**
- `useLyricsWorkspaceStore` 加 `mode: 'timing' | 'translation'`，`openLyricsWorkspace(mode?, section?)`；
- `LyricsWorkspacePanel` 标题按 mode；`PipelineHeader` 的 `STEPS` 按 mode；`LyricsSectionBody` 的允许分区按 mode（translation 只留 source/content/test/batch）；
- 命令面板两个入口 + 设置页两个按钮；i18n 三语言；
- 单测：store 的 mode 切换、步骤映射。

**P1 · 语言盘点（1–1.5 天）**
- 新服务 `src/services/lyrics/lyricsLanguage.ts`：`scriptCensus(text)`、`classifyLine`、`needsTranslation(song)`、`scanLibraryLanguages()`（分批 + 只读 summaries + 可取消）；
- 设置页「需要翻译的歌」只读列表（曲名/歌手/主导语言/混合标记/是否有译文），点一首进翻译工作台；
- 单测：中/英/中韩混排/日文/俄文/纯音乐样本。

**P2 · 翻译工作台主流程（2–3 天）**
- `translateLyricsDraft` 接 `{ targetLanguage, title, artist, album }`；`shared/lyricsTextPrompt.mjs` 系统提示加歌名/歌手与「通行译本优先」规则；`main.cjs` 的 `translate-lyrics` 透传元数据；
- 正文区双语列 + 逐行「要翻/不翻」+ 来源标注；
- 写库：`.fia` translation + `localTranslationLyricsContent` 镜像；确认对话框；回退；
- 单测：提示词拼接、行数不匹配、user 译文保护。

**P3 · 导出 / 批量 / 盘点视图（2–3 天）**
- 导出默认 `includeTranslation`；LRC/VTT/TTML 双语行规范 + 测试；
- 批量只跑「生成译文→写库」，跳过已有译文；成本提示；
- 「需要翻译的歌」列表与批量联动。

**验收**
- `npm run typecheck` 0、相关 vitest 全过、`npm run dedicatus` 0；
- 手动：一首英文歌生成中文译文→逐行改一行→写库→播放页显示双语→导出 lrc 含译文；
- 一首中韩混排（美丽的神话）→ 韩文行需翻、中文行不翻；写库后逐字稿打开，时间轴与译文都在。

## 11. 开放问题

1. 翻译目标语言放设置还是每首可选默认？
2. `published` 来源要不要存「译者/版本」字段（`.fia` schema 加字段 = 兼容，但要定名字）？
3. 双语 LRC 的行序规范（同时间戳两行 vs 译文行独立）？
4. 逐字稿的「草稿」步骤是否彻底移除译文编辑，只留只读列？
5. 批量翻译的并发上限（模型速率）与中断恢复粒度？
