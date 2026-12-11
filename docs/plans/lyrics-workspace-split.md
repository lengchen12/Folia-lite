# 歌词工作台一分为二：逐字稿与翻译（只读盘点 + 规划）

状态：**规划（2026-12-10）**，只读盘点已完成，未动代码。盘点数据见 §4、§5 的表格。
目标：现在的「歌词工作台」在翻译上体验不错，但逐字歌词效果不佳。把它定义为 **歌词工作台 · 逐字稿**，另开一个 **歌词工作台 · 翻译**；两者共享草稿、存储、导出与测试播放，只是流水线与默认动作不同。

## 1. 结论

- 拆的是**入口与流水线**，不是数据：两个工作台写的是同一份 `.fia` 草稿、同一份曲库歌词（`localLyricsContent`）和同一份译文镜像（`localTranslationLyricsContent`）。
- 逐字稿保留 6 个分区（取词 / 草稿 / 时间轴 / 测试 / 样式 / 批量），翻译工作台只留 3 段：**取词 → 译文 → 校对与保存**，另有「需要翻译的歌」清单与「批量译文」。
- 翻译能力今天散在 `ContentSection`（逐行译文/注音 + 模型加译）和 `batchLyricsRun`（硬编码中文）。拆出来后，译文编辑成为翻译工作台的主界面，逐字稿只在草稿区保留一个只读的译文列。
- 「公认译本」首期**不新增出网**：由用户已配置的 AI 模型凭歌名/歌手/专辑给出它记得的通行译本；来源说明只显示在面板上，**不写库、不加字段**（2026-12-10 人定）。联网检索留给第二期单独立项（见 §7 的方案 B/C）。
- `localTranslationLyricsContent` 目前全库为空——说明**现有曲库没有任何一首带「结构化译文」**。但有 63 首的歌词里用「同时间戳两行」或「同一行大段空格/tab」的方式混着译文（见 §12.6），这些不是译文，是混排文本；翻译工作台的修复路径要先把它们拆开。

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
5. 「需要翻译」= 主导脚本 ≠ 目标语言的脚本；混合歌 = 第二脚本占比 ≥ **10%**（点击阈值见 4.1），或逐行出现与主导不同的脚本行 ≥ 2 行。
6. 先把「混排译文」（§12.6）按行拆开再统计：一行里同时有 Latin 与 Han 且 Han ≥4 字、Latin ≥20 字母的，按「译文粘在原文后面」处理，Han 部分不参与演唱语言投票。

显示语言 → 脚本映射：`zh-CN` / `zh-TW` → Han；`en` / `in` → Latin；其余显示语言先按「自动」，在翻译工作台标题行右侧下拉里选。

### 4.1 盘点结果（2026-12-10，只读 CDP，1,710 行）

| 项 | 数 |
|---|---|
| 曲库行 / 有歌词 | 1,710 / 1,672（38 首无词） |
| 正文格式 | `.fia` 7 份；纯文本/LRC 1,665 份；解析失败 0 |
| 主导脚本 | Han 1,448、Latin 212、Cyrillic 8、Kana 4、Hangul 0 |
| 字符量 | Han 473,085、Latin 156,312、Cyrillic 5,081、Kana 1,446、Hangul 861、Thai 73、其它 84 |
| 第二脚本占比 ≥5% / ≥10% / ≥20% | 389 / **279** / 164 |
| Han 主导且非 Han ≥5% | 290（其中 285 是 Latin） |

**阈值结论：用 10% 作为「混合语言」主判据，5% 只做软提示。** 5% 的增量（222 首）几乎都是中文歌里夹一句英文 hook 或英文歌名；10% 仍保留真正的双语演唱——《圣诞结》《HELL》《High歌》《天地一斗》《Let It Out》都在 46–54%，用户关心的《美丽的神话》Hangul 41.2%、《四面楚歌》12.5% 也在 10% 档内。20% 会漏掉「中文主歌 + 英文副歌 1/4 篇幅」。

**口径失真（要在实现里规避）**：约 40–50 首英文歌的中文译文直接粘在英文原文后面（见 §12.6），这部分 Han 字被算进脚本统计，会把「英语歌」误判成 Han 主导。实现时必须先拆混排再投票，否则阈值会漂。

## 5. 盘点 b：自带译文

判定：

- `.fia`：逐行 `translation` 非空的行数；
- 纯文本：`// 译文` 标记行；
- 字段：`localTranslationLyricsContent`、`embeddedTranslationLyricsContent` 是否非空。

### 5.1 盘点结果（2026-12-10，实测）

| 检查 | 结果 |
|---|---|
| `localTranslationLyricsContent` 非空 | **0** 首 |
| `embeddedTranslationLyricsContent` 非空 | **0** 首 |
| `.fia` 行级 `translation` 非空 | **0** 份（库里的 7 份 `.fia` 都没有译文） |
| 正文里 `// 译文` 标记行 | **0** 首 |

结论：**现有曲库没有任何一首带「结构化译文」**。但**有 101 首把译文混在歌词正文里**（62 首同时间戳两行、39 首英文+中文粘同一行、1 首大段空格/tab），见 §12.6——这些不是译文，是混排文本；翻译工作台的第一件事应当是把它们拆成「原文 + 译文」两列，而不是当作文本直接翻译。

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

## 11. 决策（2026-12-10 人定）

1. **翻译目标语言放面板上**（翻译工作台的标题行右侧一个下拉），默认跟应用显示语言，记住上次选择；不进设置页。
2. **不存译者/版本字段**：`.fia` 不加 doc-level 来源字段，译文就是行级 `translation`；「通行译本 / 机器」的说明只活在面板与草稿的临时状态里，写库时不落盘。
3. **双语 LRC 行序**：译文行独立（同时间戳两行，原文在上、译文在下），不合并成一行。
4. **逐字稿彻底移除译文编辑**：草稿区只留只读的译文列；译文的所有编辑与生成只属于翻译工作台。
5. **批量翻译以「一首歌」为单位，并发 3 首，中断恢复粒度 1 首**：已完成的歌不再重跑，未完成的歌整首重来；单首内部不拆分恢复。

## 12. 任务书（给实现的小弟）

> 禁止在应用界面里做任何点击/输入探测（AGENTS.md 2026-12-10 事故规则）；需要看界面就截图给人看，不要代点。

### 12.1 数据契约（不变）

- `.fia` 行级 `translation` 是唯一译文载体；`localTranslationLyricsContent` 是给播放层用的双语镜像（译文行独立，见决策 3）。
- 写库仍走草稿「接受」：先 `.fia`，再镜像，再 `refreshLyricsBadge`。不新增曲库字段，不改 `DATA_VERSION`。
- 已有非空 `translation` 的行，批量生成一律跳过；逐首生成时由用户在面板里显式勾「覆盖」。

### 12.2 拆分骨架（P0）

| 文件 | 改动 |
|---|---|
| `src/stores/useLyricsWorkspaceStore.ts` | `type LyricsWorkspaceMode = 'timing' \| 'translation'`；state 加 `mode`；`openLyricsWorkspace(mode?: LyricsWorkspaceMode, section?: LyricsWorkspaceSection)`；关闭时清空 mode |
| `.../LyricsWorkspacePanel.tsx` | 标题 `t('lyricsWorkspace.title')` 按 mode；其它不变 |
| `.../PipelineHeader.tsx` | `STEPS` 按 mode：`timing` = 取词/草稿/时间轴/逐字/测试；`translation` = 取词/译文/校对与保存；`stepOfSection` 按 mode 映射 |
| `.../LyricsSectionBody.tsx` | 允许分区按 mode：`translation` 只渲染 `source / content / test / batch` |
| `.../sections/ContentSection.tsx` | 加 `mode` 参数（从 store 读）：`timing` 下译文列只读、隐藏「加译文/注音」按钮；`translation` 下为主界面（见 12.4） |
| `src/components/command-palette/commands/lyricsWorkspaceCommands.ts` | 两个入口：`lyrics-open-timing`、`lyrics-open-translation`；分区深链只对 timing 保留 |
| `src/components/modal/settings/pages/LyricsPage.tsx` | 两行按钮：打开逐字稿 / 打开翻译 |
| i18n `zh-CN.ts` / `en.ts` / `in.ts` | 新键见 12.7 |

### 12.3 语言识别与盘点（P1）

新文件 `src/services/lyrics/lyricsLanguage.ts`（纯函数 + 一个扫描服务）：

```ts
type ScriptId = 'han' | 'hiragana' | 'katakana' | 'hangul' | 'latin' | 'cyrillic'
    | 'greek' | 'arabic' | 'thai' | 'devanagari' | 'other';

censusText(text: string): Record<ScriptId, number>;          // 去时间戳/词标签，跳过 `// 译文`、`~ 注音`
classifyLines(lines: readonly { text: string }[]): {
    dominant: ScriptId;
    dominantShare: number;
    second: ScriptId | null;
    secondShare: number;
    perLine: ScriptId[];
};
needsTranslation(census, targetLanguage): boolean;           // 主导脚本 ≠ 目标语言脚本，或 secondShare ≥ 0.05
scanLibraryLanguages(options?: { signal?: AbortSignal }): Promise<LanguageRow[]>; // 只读、可取消、结果进内存缓存
```

- 显示语言 → 脚本：`zh-CN/zh-TW → han`；`en/in → latin`；其它 → 面板上手动选目标语言。
- 混合判定：`secondShare ≥ 0.05`，或逐行出现 ≥2 行「非主导脚本」且这些行合计 ≥8 字。
- `scanLibraryLanguages` 读一次全表（正文不在 summaries 里），只在空闲任务里跑一次、缓存 30 分钟、可取消；不要每次打开面板都扫。
- UI：翻译工作台标题行右侧「需要翻译的歌」按钮 → 列表（曲名/歌手/主导语言/混合/有无译文），点击进入该首。

### 12.4 翻译工作台主流程（P2）

1. **目标语言**：面板标题行下拉（中文/English/日本語/한국어/Русский/…），默认显示语言；`localStorage` 记住最后一次。
2. **取词**：复用 `SourceSection` 三来源 + 「粘贴文本」；若当前没有草稿，先建 `import` 草稿。
3. **逐行语言**：`classifyLines` 给每行一个语言；默认只勾「与目标语言不同」的行，中文歌里的英文副歌默认不勾（可手动改）。
4. **生成**：`lyricsTranslate.translateLyricsDraft(draft, targetLanguage, { title, artist, album })`；只对勾选行发送，但**保持行数对齐**（未勾行的译文留空，回填时跳过）。
5. **校对**：双语列（原文 / 译文），逐行可改；来源说明只在面板显示，不写库。
6. **写库**：走 `saveLyricsDraft` 的接受路径；确认对话框写明「将写入 N 行译文，不改时间轴」。
7. **导出**：`LyricExportDialog`，`includeTranslation` 默认 true；四种格式沿用。

### 12.5 提示词与元数据（P2）

- `shared/lyricsTextPrompt.mjs`：
  - `buildTranslateSystemPrompt(targetLanguage, meta)` 增加歌名/歌手/专辑一行与规则：「若你知道这首歌通行出版的译本，优先采用其措辞；不确定就直译。不要编造译者。」
  - `buildTranslateSourcePrompt(lines, targetLanguage, meta)` 同步；
  - 保持行数契约与 JSON 契约不变。
- `electron/main.cjs` `translate-lyrics` handler：payload 增加 `meta`，只透传不校验业务；日志带上歌名。
- `src/services/aiText.ts` 的 `requestTranslateLyrics`：把 meta 塞进 IPC payload。
- 单测：有 meta 时系统提示含歌名；无 meta 时与今天逐字相同（防回归）。

### 12.6 双语混排译文的修复（P2，用户 2026-12-10 追加）

**现状（只读实测，2026-12-10）**：全库 1,710 行里，63 首的正文含 bilingual 混排——
- 62 首是「同一时间戳（或相差 ≤1s）两行」：原文一行、译文一行，中间常有空行（例：`Катюша`、`美丽的神话`）；
- 1 首是「同一行里用 ≥6 个空格/tab 分隔原文与译文」（例：`歌唱动荡的青春`，51 处）。

修复不改用户的文件，只产出干净的 `.fia`：

```ts
// src/services/lyrics/bilingualRepair.ts
type RepairConfidence = 'high' | 'medium' | 'low';
type RepairLine = { start: number; text: string; translation: string | null; confidence: RepairConfidence };
detectBilingual(text: string): { lines: RepairLine[]; plan: 'paired-lines' | 'inline-gap' | 'mixed' | null };
```

规则：
1. **同行分隔**：在最后一个「≥2 个空格或制表符、且两侧各 ≥2 个可见字符」处切；两侧脚本不同 → `high`；脚本相同 → `low`，默认不勾。
2. **同时间戳两行**：时间差 ≤800ms、两行脚本不同、其中一行与整首主导脚本一致 → 该行为原文，另一行为译文，`medium`；若两行脚本相同 → `low`。
3. 丢掉纯空的时间行（`[00:08.54]` 后面什么都没有）。
4. 元数据行（`词：`、`曲：`、歌名/歌手）不参与配对，原样保留。
5. `high` 默认勾选、`medium` 默认勾选但标黄、`low` 默认不勾；用户逐行确认后生成草稿并走接受路径。
6. 修复后 `translation` 行独立写进 `.fia`；`localTranslationLyricsContent` 镜像同步生成。

**验收样本**：`歌唱动荡的青春`（同行空格）、`Катюша`（同时间戳 + 空行）、`美丽的神话`（中韩同时间戳）三首必须还原出原文行 + 译文行且时间轴不变。

### 12.7 文案（P0 一起做）

| 键 | 新值 / 处理 |
|---|---|
| `lyricsWorkspace.title` | 歌词工作台 · 逐字稿 |
| `lyricsTranslation.title`（新） | 歌词工作台 · 翻译 |
| `lyricsWorkspace.pipelineStepText` | 草稿 |
| `lyricsTranslation.pipelineStepSource / Translate / Save`（新） | 取词 / 译文 / 校对与保存 |
| `options.openLyricsWorkspace` / `...Hint` | 拆成两个按钮 + 两句说明；删掉「搜歌词」「不再批量跑」的旧话 |
| `options.openLyricsTranslation`（新） | 打开翻译 |
| `lyricsWorkspace.sourceTakeSidecar` | 用外挂歌词覆盖曲库 |
| `lyricsWorkspace.lyricsStatusWord` 等 | 统一「逐字歌词」；不再与「逐字稿」混用 |
| 删掉孤儿键 | `sidecarIngestNoLyrics`、`sidecarIngestLines`（三个语言包 :355–356） |
| 新键（翻译面板） | `targetLanguage`、`needsTranslationList`、`generateTranslations`、`repairBilingual`、`lineNeedsTranslation`、`translationSourcesNote` 等 |

### 12.8 批量（P3）

- 入口：翻译工作台的「批量」分区，选一张歌单 → 只处理「有歌词且没有任何译文」的歌；
- 每首：生成 → 逐行写入草稿 → 直接接受（不逐首弹窗，但启动前确认一次）；
- 并发 3 首；每首完成即落库并记 `songId` 到运行状态，中断后跳过已完成、未完成的整首重来；
- 成本提示：「N 首 ≈ M 行，将调用模型 K 次」；可暂停/继续。

### 12.9 提交拆分与验收

- **P0** `feat(lyrics): split the workspace into word-timing and translation modes`（骨架 + 文案 + 入口）
- **P1** `feat(lyrics): classify lyric scripts and list songs needing translation`
- **P2** `feat(lyrics): translate with song context and repair bilingual lyric lines`
- **P3** `feat(lyrics): batch-translate a playlist, three songs at a time`

每题自带单测；每条提交前跑 `npm run typecheck`、相关 vitest、`npm run dedicatus`（不跑全量）。手动验收：一首英文歌生成中文译文并写库、播放页双语、导出 lrc 含译文；`歌唱动荡的青春` 修复后原/译分列；逐字稿打开同一首，时间轴不动。

## 13. 开放问题（仍未定）

1. 目标语言下拉要不要「自动（跟显示语言）」以外的「不翻译」选项？
2. `low` 置信度的同时间戳同脚本两行（如重复副歌）默认不勾，是否需要「按整首推断」的辅助？
3. 修复后的 `.fia` 要不要顺便把 `localLyricsOrigin` 从 `external` 改成 `app`？——建议不改，保留来源。

## 14. 实现进度（2026-12-10）

**P0 拆分（已完成，`2bd0a896c`）**：`useLyricsWorkspaceStore` 加 `mode: 'verbatim' | 'translation'` 与 `sectionsFor(mode)`——逐字稿 = 来源 / 文本 / 时间轴 / 测试 / 样式，翻译 = 来源 / 翻译 / 校对保存，批量是两个模式共用的第六区；面板标题按模式切换；流水线步骤条按模式给不同步骤；命令面板新增 `lyrics-open-translation`；设置 → 歌词页加第二个入口；译文编辑从逐字稿里移除，只留只读列（`data-translation-readonly`）。

**P1 脚本清点与列表（已完成）**：`src/services/lyrics/lyricsLanguage.ts` 做逐行脚本清点（Han / Kana / Hangul / Latin / Cyrillic / 其它），主导脚本 ≥60% 即判该语言，第二脚本 ≥10% 判「混合语言」、5–10% 只做软提示；翻译模式的列表给出「N 首有歌词 / M 首需要翻译」，未翻译的排前面，可单独点一首打开翻译工作台。

**P2 翻译带上下文与双语修复（已完成）**：`shared/lyricsTextPrompt.mjs` 的翻译提示词接受 `context {title, artist, album}`（只用于消歧人名地名，不写进译文），`electron/main.cjs` 与 `aiText.ts` 一路透传；翻译模式加「修复双语行」按钮（`src/services/lyrics/bilingualRepair.ts`）：外语行 + 紧邻目标语言行合并成「原文 + 译文」并删掉多出来的目标语言行，同一行 `英文 / 中文`、`英文（中文）` 也拆开；连续多行外语只配最后一行，其余记 ambiguous 不动。

**P3 批量翻译（已完成主体）**：`src/services/lyrics/batchLyricsTranslate.ts` + 批量面板顶部第二行入口——选歌单、选目标语言，并发 3 首，逐首「读现有歌词 → 跳过判断 → 翻译 → 接受写回」，可暂停 / 继续 / 停止，失败不中断并在汇总里逐条给原因；跳过判据 `translationSkipReason`：没有歌词 / 已有完整译文 / 目标语言本来就是它自己的文字。

**P4 第一步选歌 + 批量来源与上下文（2026-12-10 下午补）**：翻译工作台不再围着「当前播放的歌」转，第一步就是筛选（与元数据工作台同构）——`LyricsWorkspaceSection` 加 `select`，翻译模式的分区顺序变成「选歌 → 来源 → 翻译 → 校对保存 → 批量」，`translationSong` 取代播放曲，面板顶部目标块显示所选歌名（未选时显示「未选择歌曲」）。选歌器 = `TranslationLibraryList.tsx`：歌单 / 状态（需要翻译 / 全部 / 已有译文）/ 目标语言三联筛选 + 分页加载，点一行进入来源页。`lyricsDraftActions.loadLyricsFiaForSource(songId, 'auto'|'system'|'sidecar'|'embedded')` 用 `resolveLocalSongLyricVariants` 取指定那份（外挂与内嵌读盘），批量面板因此多一个「歌词来源」下拉；`translateLyricsDraft` 加 `context` 参数，批量把歌名 / 歌手 / 专辑透传给模型（只消歧，不进译文）。

**未做与偏差（诚实记录）**：①P3 的「人工确认优先」没做——批量直接接受写回，单人单曲仍是「翻译 → 校对 → 保存」三步；②批量里选中的来源只影响「读哪份原文」，写回仍落到应用的歌词槽位（与单曲翻译的落点一致）；③P0 记的模式名是 `verbatim`，实现里叫 `timing`。

**P4 修订（2026-12-10 傍晚，按用户口径重做选歌判据）**：用户否掉了「按目标语言判要不要翻译」——判据改为**外语字符占比**：歌词里不是用户当前 UI 语言文字（按 Unicode 脚本归并，Han / Kana / Hangul / Latin / Cyrillic / 其它）的字符占比，**严格大于阈值**才算「值得翻译」。阈值默认 20%（0.2），可在翻译工作台第一步的输入框里显式改（`MIN 5%` / `MAX 95%`，存储键 `lyrics_foreign_threshold`）；改阈值不自动重扫，点「清点曲库」才用新值。目标语言不再参与筛选，只作为「翻译成什么」的默认值，且默认跟 UI 语言走（`readTranslationTarget(userLanguageOfLocale(i18n.language))`，新增 `id` / 印尼文）。选歌步骤去掉目标语言与状态筛选，改为「当前语言（只读）+ 阈值 + 搜索框 + 歌单」，列表只显示超阈值的歌并给出外语字符占比。同时修了三处：清点 0/0（原因是摘要行被 `stripSongPayloads` 剥掉正文，改用新加的 `getLocalSongsWithLyrics()` 读含正文的表）、翻译模式顶部那块「像播放器」的目标卡（不渲染）、设置里打开工作台被设置窗压住（先 `closeSettings()` 再开）、⋯ 菜单拆成「歌词工作台-逐字 / 翻译」两条。
