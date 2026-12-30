# 年度盘点：永久留档、可选旧年与「生涯汇总」策划

> 2026-12-29 只读探索后的策划，同日实施完成。基于 `0.8.6-261229` 的现状。
> 一句话：年度盘点的「冻结快照」已经成立，但**可达性**与**保存期限**不成立；补上永久留档、阅读态年份切换、独立的 AI 文案刷新，并按同一套版式新增跨度为整个生涯的「生涯汇总」。
>
> 本策划**取代** [year-in-review.md](year-in-review.md) 中「保存的年度记录只留最近三年 + 当前年」的保留规则；其余冻结模型与页面风格继续沿用。

## 一、现状盘点

### 1.1 现有结构

| 文件 | 作用 |
| --- | --- |
| `src/types/yearReview.ts` | 冻结模型：`YearReviewRecord`（`id`、`year`、`generatedAt`、`throughDay`、`signature`、`pages`、`stats`、`prose`）与九种 page、`YearReviewStats` |
| `src/services/yearReview/buildYearReview.ts` | 纯函数：年份边界、门槛（`dailyRows > 50`）、页面拼装、签名、年度记录构造 |
| `src/services/yearReview/yearReviewStore.ts` | 日行/明细/曲库读取、记录读写、三年清理 |
| `src/stores/useYearReviewStore.ts` | 浮层状态机与生成、AI 文案后台补写 |
| `src/components/year-review/YearReviewPanel.tsx` | 开场页（只有这里有年份按钮）与阅读页（冻结页面渲染） |
| `src/services/yearReview/yearReviewAi.ts` | 四路 AI 文案请求（每页短句、信、年度之歌、遗珠） |
| `electron/main.cjs`、`electron/preload.cjs` | `ai-year-review` IPC 与提示词、schema |

数据层的事实：

- `play_daily`：永久保留，只有「天」粒度（播放次数、完成/跳过、时长）；**「生涯汇总」的主数据。**
- `play_events`：`historyMaintenance.ts` 里按 `startedAt < now - 3 年` 清理；只有最近三年有 24 小时/周几/单次最长/深夜次数等**明细**。
- `year_reviews`：每次生成写入一份完整快照；页面里歌名、艺人、专辑、时长、封面 `assetId` 都抄进 `pages`，渲染不再回查曲库。备份 `backupExport.ts` 导出、`backupImport.ts` 按 `id` 合并。

### 1.2 固化机制：哪些成立、哪些不成立

**成立的部分**：

- 生成后页面是冻结的。`pages` 是自带快照的产物，打开时只读 `year_reviews`；旧记录遇到未知 page kind 也有渲染兜底。
- 关闭再开会读回已存记录；备份携带 `year_reviews`。
- AI 文案也写进 `prose` 一起保存。

**不成立/有缺口的**：

1. **保存期限不是永久**：`pruneYearReviews(currentYear)` 会在每次 `startReview` 之后删除 `row.year < currentYear - 3`（以及 `row.year > currentYear`，例如系统时钟回拨或恢复备份里的未来记录）的记录（`yearReviewStore.ts:65-71`、`useYearReviewStore.ts:177`）。三年以上的「照片」被主动删除，且删除前没有提示。
2. **旧年记录在界面上不可达**：年份按钮只在 `OpeningView`（`YearReviewPanel.tsx:602-618`），`ReadingView` 的头部只有 `record.year`、stale 提示、`更新`、关闭（`:674-691`）。一旦当前默认年有已生成记录，阅读页无法切到其他年份；跨年后生成了新一年的记录，上一年记录即使还在库里也没有入口。
3. **年份列表只由 `play_daily` 推导**：`openYearReview` 的 `years = reviewYearsFromDaily(daily)`（`useYearReviewStore.ts:105-110`）。如果播放历史被清理、歌曲被移除导致 `play_daily` 行消失，`year_reviews` 里仍存在的记录不会出现在年份列表，也打不开。
4. **封面仍是运行时资产引用**：快照只存 `coverAssetId`，封面文件被清理后封面会空；这是现有边界（不是本次重点，但「照片」并非完全自包含）。
5. **AI 文案刷新没有独立入口**：现在的 `更新` 会重新统计并覆盖整份记录；`startReview` 先把模板空文案的记录写盘，再后台请求 AI（`useYearReviewStore.ts:175-186`）。AI 关闭、失败或部分失败时，原来的 AI 小作文会被模板/空串覆盖。`requestYearReviewProse` 在某一路失败时返回空字符串（`yearReviewAi.ts:344-353`），`enrichWithAi` 直接整份替换（`:68-84`）。因此「旧年记录还能刷新 AI 文案」目前事实上是**拿更新当刷新，且可能把旧文案洗掉**。

### 1.3 跨年虫清单

| 编号 | 现象 | 根因（证据） | 严重度 |
| --- | --- | --- | --- |
| Y1 | 跨年后、或生成了最新一年后，看不到前一年的记录 | 年份选择只在 `OpeningView`；`ReadingView` 无选择控件（`YearReviewPanel.tsx:602-691`） | 高（功能缺失，直接违背「仍可选某一年的记录」） |
| Y2 | 三年后旧年记录被自动删除 | `REVIEW_RETENTION_YEARS = 3`，`pruneYearReviews` 在每次生成后执行（`buildYearReview.ts:37-38`、`yearReviewStore.ts:65-71`、`useYearReviewStore.ts:177`） | 高（违背「留档可回看」） |
| Y3 | 清掉播放历史/移除歌曲后，已存年度记录点不开 | `years` 只来自 `play_daily`；`openYearReview` 只尝试 `years` 里的目标（`useYearReviewStore.ts:105-111`） | 中高 |
| Y4 | 非北京时区设备在跨年边界上「日期」和「年份」不一致 | `dayOf` 按设备本地时区 + 04:00（`historyDay.ts:13-15`），`reviewYearOf` 按固定北京偏移 + 04:00（`buildYearReview.ts:75-87`）。北京设备一致；UTC+7 设备在本地 1 月 1 日 03:00-04:00 期间 `dayOf` 仍属 12 月 31 日，而 `reviewYearOf` 已进入新年；离北京越远错位越大 | 中（跨年边缘虫） |
| Y5 | 旧年记录点「更新」后，AI 文案被清空/部分清空 | `startReview` 先保存模板记录，AI 失败不回滚；部分失败时 `requestYearReviewProse` 用空字符串拼出 `prose` 覆盖 | 中高（数据被覆盖） |
| Y6 | 误点「更新」会覆盖冻结记录 | 按钮总是显示且无二次确认（`YearReviewPanel.tsx:678-680`）；旧策划里写了二次确认，代码未落实 | 中 |
| Y7 | 生涯/未来记录可能被时钟或备份误删 | prune 同时删除 `year > currentYear` 的记录（`yearReviewStore.ts:68`） | 中低（随 Y2 一起修） |

### 1.4 年界与数据口径的现状细节

- `buildYearStats` 统计某一年：`dailyRowsOfYear` 按 `yearBounds(year)` 取 `play_daily` 行；`throughDay = min(年末, today)`；`encounterDay` 取全库最早播放；`daysListened`、`longestStreak`、`songs` 均由 `play_daily` 算。
- `rhythm`、`anthem` 的 `firstPlayedAt/lastPlayedAt`、`span.longestSessionMs` 依赖 `play_events`，所以三年之外自然缺席或为 null。
- `span.months` 固定输出 1-12 月；`ratings.newPlaylists` 按该年新建的非内置歌单数；`unheard` 使用「这一年播放过的歌集合」找熟悉歌手的未播歌曲。
- AI：`yearReviewAi.ts` 所有请求都带 `{ year: record.year }`；`factsOfPage` 文案写死 `this year`；`electron/main.cjs:6516` 校验 `payload.year`，提示词全部按 `Year: <year>` / yearly review 组织。**没有任何生涯 scope 概念。**

## 二、需求与设计决策

### 2.1 跨年后仍可看某一年的记录（需求 2a 前半）

1. **保存永久化**：取消 `pruneYearReviews` 的定时删除（不再调用，函数删除或永不删除记录）；`year_reviews` 只随用户主动清除应用数据/删除 data 而消失。更新 `docs/plans/year-in-review.md` 与帮助 `docs/help/11-year-review.md` 里「只留最近三年」的说法。
2. **年份列表取并集**：可选年份 = `play_daily` 中有播放的年份 ∪ `year_reviews` 中已有的年度记录。默认目标取并集降序第一个（若最新年只有播放而没有记录，仍按现有逻辑进入开场页/quiet，用户可以改选旧年）。`readSavedReviewYears` 只返回 `scope !== 'career'` 的年度记录。
3. **阅读态也能切年**：在 `ReadingView` 头部加年份/目标选择器（下拉或横向可滚年份列表，含「生涯汇总」入口）；选到某年时：
   - 有记录 → 直接读冻结记录；
   - 无记录且有足够日行 → 进入该年开场页；
   - 无记录且数据不足 → quiet 开场页；
   - 有记录但原始 `play_daily` 已被清理 → **仍显示冻结记录**，标记 `canRebuild: false`，禁用「更新」并提示「原始记录已不在，仅可查看快照」。
   - 切换期间：AI 请求若有在途，旧请求结果按记录 id + 请求 generation token 丢弃，绝不写入另一年份。
4. **年界统一**：建议统一以「听众日」为准：`reviewYearOf(at)` / 当前年一律用 `yearOfDay(dayOf(at))`（设备本地时区 + 04:00），与 `play_daily.day` 写入规则完全一致；这样北京设备行为不变，非北京设备不再错位。若产品坚持固定北京年界，则必须同时改 `dayOf` 的口径（会改历史日行定义，不推荐）。实现时同步更新帮助页里的时间说明与测试。

### 2.2 仍可刷新 AI 小作文（需求 2a 后半）

把「重新统计」和「刷新文案」拆开：

| 动作 | 重算 pages/stats | 改 prose | 失败时 |
| --- | --- | --- | --- |
| 更新（重新统计） | 是 | 新模板 + 可选 AI | 先提示确认；AI 失败不抹掉旧文案（保留旧 AI prose 或提示可点刷新） |
| 刷新文案 | 否，完整保留冻结数字 | 只改 `prose` | 全部失败 → 旧文案原样保留；部分成功 → 只合并成功段，其余保留旧值 |

具体规则：

- 新增 store action `refreshReviewProse()`：只接受当前已保存记录；`pages`/`stats`/`signature`/`generatedAt` 不动，只保存 `prose`。
- `requestYearReviewProse` 返回部分结构，合并时采用「非空才覆盖」：`opening`、`essay`、`pages` key、`anthem-essay`、`unheard-essay` 分段合并；任何一段为空保留旧值。`source` 仅在有 AI 文本时置 `ai`。
- 刷新期间可以在头部显示小 spinner（不要盖住整页阅读）；允许切换年份，旧请求按记录 id/令牌丢弃。
- AI 关闭或没有桥时，按钮可见但禁用并提示「在设置里开启 AI 文案」；不要静默调用。
- AI 数据来源使用**冻结记录**里的 `pages/stats/prose`，不重新查当前曲库的统计；歌词摘录仍会查 `local_music` 当前歌词（歌已删/无歌词就跳过该段，不失败整次）。旧年/生涯都能刷新。

### 2.3 AI 通道增加年度/生涯作用域

- 渲染层 payload 增加 `scope: 'year' | 'career'`（年度继续带 `year`；生涯不需要统计年，可带 `fromYear` 或省略）。
- `electron/main.cjs` 的 `ai-year-review` 读取 `scope`，默认按 `'year'` 兼容旧渲染层。所有 `buildYearReview*SystemPrompt` 与 `buildYearReviewSourcePrompt` 参数化：
  - 年度：维持现有 `Year: YYYY`、yearly / this year 措辞；
  - 生涯：`Scope: career (all time through <date>)`，措辞改成全部生涯/至今，不出现「这一年」；
  - schema 与输出 token 不变。
- `yearReviewAi.ts`：`factsOfPage`、`requestYearReviewLines/Letter/Anthem/Unheard` 的 payload 全部带 `scope`；`factsOfPage`/`unheardFactsOf` 按 scope 生成 `this year` 或 `over the whole career so far` 的的事实句；四年分段请求都传 `scope`。
- 更新 `electron/preload.cjs` 与渲染层 `generateYearReview` 的 TypeScript 声明；更新 `test/unit/services/yearReviewAi.test.ts` 与主进程相关单测。
- 对旧记录：`readYearReview` 归一化缺失的 `scope` 为 `'year'`，旧 `year` 字段照旧。

### 2.4 「生涯汇总」数据模型与页面口径（需求 2b）

**数据模型**：

```ts
export type YearReviewScope = 'year' | 'career';

// 持久字段 year 保持 number，避免动 Dexie 索引：
// 年度记录 year = 统计年；生涯记录 year = 首个播放年份（仅兼容/排序，渲染与 AI 不用它当统计年份）。
// 兼容旧记录：记录缺 scope 时读取归一化为 'year'。
export interface YearReviewRecord {
    id: string;             // 年度：'2026'；生涯：'career'
    scope: YearReviewScope;
    year: number;
    // generatedAt / throughDay / signature / pages / stats / prose 不变
}
```

- 不改 `year_reviews` 表结构（只写值字段 `scope`，Dexie schema 版本不变）；备份/恢复自动携带。生涯记录 `id='career'`，与年度主键不冲突。
- 生涯记录永久保存，不参与任何 prune；`readSavedReviewYears` 排除 `scope==='career'`。
- 签名：年度沿用现有；生涯用 `[SIGNATURE_VERSION, 'career', throughDay, dailyRows, plays, songs]`；`stale` 判断按目标 scope 进行。
- 生涯统计由独立纯函数 `buildCareerStats(daily, today)`、`buildCareerPages(...)`、`buildCareerReviewRecord(...)` 完成，复用年度的小工具（长连续天数、canonical 映射、快照结构）；不再用 `year` 窗口切片。沿用 `MIN_REVIEW_DAILY_ROWS=50`（以全部 `play_daily` 行数计）或按产品拍板调整，低于门槛进入 quiet 开场页。
- 生涯 `play_events` 需要读取全部保留明细（最近三年），新增读取函数（例如 `loadRetainedReviewEvents()`），不要按年过滤。

**页面口径（九页沿用同款版式、同款 page 类型和 `PageView`，仅数据/文案按 scope 变化）**：

| 页面 | 年度既有口径 | 生涯口径 | 限制/说明 |
| --- | --- | --- | --- |
| encounter | 首次播放日、至今、当年听歌天数 | 全库首次播放日、至今、全历史听歌天数 | 直接复用 |
| span | 当年播放/时长/歌曲/天数/最长连续；`months` 12 格 | 全部 `play_daily` 汇总同样指标；`yearBuckets` 按年（首播年到当前年，含 0 年）展示「每一年的声音」 | `longestSessionMs` 来自 `play_events`，仅覆最近三年，页内标注「最近保留明细」或该数字按此口径显示 |
| rhythm | 当年 `play_events` 的 24h/周几/深夜 | 全部保留 `play_events`（最近三年） | 页内注明「据保留的最近三年明细」；无 events 时按现有规则缺席 |
| anthem | 当年最高播放；首末次来自 events | 全历史最高播放；首末次来自 `play_daily` 最早/最晚日 | 新增 `firstPlayedDay`/`lastPlayedDay`（或统一按听众日显示），避免 `day*86400000` 本地时区显示偏一天；歌曲仍在曲库才会出现在榜单 |
| top-songs | 当年 Top 10 | 全历史 Top 10 | 同上：已从曲库删除的歌只有历史计数，无法进榜单 |
| credits | 当年艺人/专辑/年代 | 全历史聚合 | `releaseYear` 缺失仍归 unknown |
| ratings | 当前歌单评级分布 + 当年新建歌单数 | 当前评级分布 + **全部非内置歌单数**（「这些年建了 N 张歌单」） | 评级分布本来就是「现在」的，不是历史快照；文案按生涯改 |
| unheard | 当年熟悉歌手 + 当年未播歌曲 | 全历史熟悉歌手 + **全历史从未播放**歌曲 | 与 annual 同样受曲库现状影响 |
| letter | 模板 + AI 信 | 模板 + AI 信（scope 生涯文案） | 模板文案 i18n 新增生涯版本 |

**生涯页面的两个设计决定**：

1. `span` 的柱子按「年」而不是 12 个月：年度页的「每个月的声音」对生涯改叫「每一年的声音」，仍是同一柱状图样式；`YearReviewSpanPage` 增加可选 `yearBuckets` 字段（旧年度记录没有该字段不受影响；新年度记录继续写 `months`，生涯记录写 `yearBuckets` 且 `months: []`）。这样既复用样式，又不会把「生涯各年」误显示成「12 个月」。代价是超过约 10 年时柱子变密，可沿用现有柱宽自适应或横向滚动，不改视觉语言。
2. 只读「永久日行」做总览，不伪造不存在的明细：作息/单次最长只覆盖保留的最近三年，页面明示；不新建历史明细表，也不把 `play_events` 的 3 年保留改成永久（那是另一个数据量决策）。

**入口与交互**：

- 开场页：年份按钮列表增加「生涯汇总」入口（固定排在年份列表旁/下方；没有任何数据时也可点，进入 quiet 说明）；年份列表含所有已存记录年份 + 有播放的年份。
- 阅读页头部：把 `record.year` 改为可选目标（年度年份或「生涯汇总」）的选择器；同一处放 `刷新文案` 与 `更新`（更新前二次确认；`canRebuild=false` 时禁用更新）。
- AI pending 不限制切年/切生涯；请求回来的结果必须校验 `record.id`/`scope` 和 job token 才写回。
- 页面渲染 `PageView` 增加 scope 参数（或从 record 传 `scope`），i18n 给生涯加一套文案键（标题、每页 kicker、图表标题、信等），不复制页面组件。

## 三、实施切片（下一版本）

### P1：留档与可达性（先修 2a 的硬伤）

- [x] 删除 `pruneYearReviews` 的调用与清理逻辑；`REVIEW_RETENTION_YEARS` 及相关注释/测试更新。
- [x] `readSavedReviewYears` 纳入打开列表；`openYearReview` 年份取并集；历史被清但记录还在时可打开，并标记不可重算。
- [x] `YearReviewPanel` 阅读页加目标选择器（年份 + 生涯入口）；`useYearReviewStore` 增加 `scope` / `chooseTarget` / saved-only 状态。
- [x] 合并/保留旧记录缺少 `scope` 的归一化（读时默认年度）；旧记录 ID 不变。
- [x] 年界口径统一（`yearOfDay(dayOf(at))`）及测试；更新帮助页时间说明。
- [x] 新增/更新单测与 UI 测试：年份并集、无 daily 仍可读、跨年选择、删除 prune 后旧记录不丢。

### P2：AI 刷新与生涯 scope

- [x] `useYearReviewStore.refreshReviewProse`：只改 `prose`，非空合并、全失败保留旧值、请求令牌防串写。
- [x] `更新` 加确认；更新 AI 失败不抹掉旧文案。
- [x] AI payload / 提示词 / facts / preload 类型加 `scope`，新增生涯提示词版本；旧年度调用兼容。
- [x] 单测：部分成功合并、全失败保留、scope 传参、生涯 prompt、旧记录兼容。

### P3：生涯汇总

- [x] `buildCareerStats/Pages/Record` 与新签名，`YearReviewSpanPage.yearBuckets`、`anthem` 日期字段类型扩展；事件读取函数。
- [x] `useYearReviewStore` 生涯目标；保存/读取 `id='career'`；备份往返验证。
- [x] `PageView`/`YearReviewPanel` 生涯文案与版式适配（span 按年、rhythm 注记、unheard/ratings 文案）。
- [x] i18n 全语言文件补生涯键；帮助页写「生涯汇总、保存永久、AI 刷新」；README 索引本策划。
- [x] 单测：跨多年 fixture（含事件只有最近三年）校验九页口径、首末次日期、签名、门槛、生涯存档 + 旧记录混合切换。
- [x] UI 测试：开场页生涯入口、阅读页年份/生涯切换、刷新文案按钮与失败保留。

## 四、测试与验收口径

1. **固定记录不丢**：在任意时区（至少 UTC+7 / UTC+0 / UTC+8）跨 1 月 1 日，`dayOf` 对应的年份与 `reviewYearOf` 一致；`year_reviews` 中超过三年的记录仍可打开（模拟时钟推进 5 年）。
2. **可选任意已有年份**：年度记录 A、B 都存在时可从阅读页双向切换；仅有记录但 `play_daily` 已空时仍显示命中记录、`更新` 禁用。
3. **AI 刷新**：年度旧记录在 AI 成功时只改文案、不动 pages/stats/signature；全失败后原 AI 文案逐字保留；部分失败只替换成功段；刷新中切换年份不会把结果写进新目标。
4. **生涯聚合**：构造 3 个年份的 `play_daily` 与只覆盖近年的 `play_events`，核对 encounter/span/top/credits/ratings/unheard 的全历史数字与 rhythm/`longestSessionMs` 的「近三年」口径；榜单/艺人与现有年度共用 canonical 去重规则；`yearBuckets` 包含首播年→当前年（含空年）。
5. **冻结边界**：生成生涯记录后修改曲库/数据，读取仍显示生成时的页面；更新是显式动作，刷新文案只动 prose；生涯记录不参与任何自动清理。
6. **备份**：导出导入包含年度与生涯记录；旧备份（没有 scope）恢复后正常打开。

## 五、风险与不做

- **不做**：改变 `play_events` 的三年保留；不引入服务端存储；不重写年度页面样式；不把「生涯」做成第二个页面体系（复用 `PageView` 和记录表）。
- **已知边界（写进帮助页）**：生涯的作息/单次最长只覆盖保留的最近三年明细；已从曲库删除的歌曲不能出现在生涯榜单/封面里（历史计数仍在 span 等汇总里）；封面依赖本地封面资产；旧 `year_reviews` 被 2026-12-29 之前版本 prune 删除的记录无法找回。
- **风险**：
  - 修改 AI 提示词与 payload 需同步主进程、preload、渲染层类型与测试，否则旧渲染层/新主进程组合会出现 career 被当 year 处理；按 scope 默认回退保护。
  - `year_reviews` 永久保存会让指数级增长有限（每年一份 + 一份生涯；单份体积随曲库 Top 10/每页列表封顶，可控），但仍需在帮助页/数据页说明不会自动删。
  - 年界口径改动会影响非北京时区的展示日期；测试必须覆盖，且这是一次性行为变更，旧记录不可重算以新口径显示（记录里已冻结页面）。
