# 重构歌词（Rebuild Lyrics）任务书

> 2026-12-08 起草。来源：用户对「批量分类把『行级 + 行级』一律判 same」的疑问，以及对「设置 → 重构元数据 → 重构歌词」新入口的规格。
> 本文只做**规格与任务拆解**，不含实现。实现前先把第 11 节的「未决问题」拍板。

## 1. 目标

在「设置 → 重构元数据」下面新增一行「重构歌词」。点开弹一个面板：

1. 对全库每首歌，把**外部候选**（歌曲内嵌标签、同名侧车文件）与**内部槽位**（数据库里正在播的那份 `localLyricsContent`）各解析一次；
2. 按第 4 节的矩阵分成「直接可覆盖」「需要用户决定」「没有变化」「读不到」四组；
3. 用户勾选后点确定，**勾中的每一首都无条件写入**，不再二次判类、不再被「same」吞掉；
4. 每首写入都补记粒度/来源/时间，并在播放中刷新角标。

一句话：把「谁能覆盖谁」变成一张用户看得懂的表，而不是四个状态字符串。

## 2. 对现有实现的评审（「same 看不懂」的答案）

`src/services/lyrics/sidecarIngest.ts:82-88`：

```ts
export const classifySidecarIngest = (library: LyricsFacts, sidecar: LyricsFacts): SidecarIngestVerdict => {
    if (sidecar.granularity === null) return 'no-sidecar';
    if (library.granularity === null) return 'safe';
    if (sidecar.granularity === 'word' && library.granularity === 'line') return 'safe';
    if (sidecar.granularity === 'line' && library.granularity === 'word') return 'downgrade';
    return 'same';
};
```

`same` 是**兜底标签**，合并了两件不同的事：

- 两边都是行级（无论内容相同还是完全不同）——因为没比文本，所以一律 `same`；
- 两边都是逐字（侧车 `.fia` 对库里逐字）——同样一律 `same`。

它只比较 `granularity` 与 `null`，不读正文，也不看时间戳。批量面板（`src/components/metadata-workspace/SidecarSyncDialog.tsx:73`）默认只勾 `safe`，所以「行级换行级」在面板上**根本选不到**——这才是体感上的「一律判 same」。

写入侧其实已经符合「勾了就无条件写」：`applySidecarSyncRows` → `ingestSidecarLyrics`（`sidecarIngest.ts:117-130`）写入前**不再复核 verdict**。真正的问题有三层：

1. 候选只有侧车（`scanSidecarSync` 先 `filter(localSidecarLyricsContent)`），**内嵌标签从不进候选**；
2. 分类不看内容、不看时间戳，所以「安全」与「降级」的判断是粒度级的粗判；
3. `applySidecarToLibraryRecord`（`sidecarIngest.ts:90-106`）不清 `localTranslationLyricsContent`，换正文后旧译文会挂在新的行级文本上（`describeLibraryCopy` 的 `tLrcContent` 仍读它）。

## 3. 术语

| 词 | 定义 |
|---|---|
| **外部** | 歌曲音频文件内嵌的歌词标签（ID3 USLT/SYLT、FLAC LYRICS、Vorbis LYRIC 等），或与音频同名同目录的侧车文件（`.lrc`、`.fia`、`.txt` 等，由现有侧车读取器认领） |
| **内部** | `local_music` 表里的播放槽位 `localLyricsContent`（不是 `localSidecarLyricsContent`，后者是「旁边那份」的镜像，只作证据） |
| **逐字（word）** | 每词有起止时间（`.fia` 或应用生成后写回） |
| **行级（line）** | 每行有起点时间（`.lrc` 带 `[mm:ss.xx]`、`.fia` 的行级回退） |
| **纯文本（plain）** | 能分行、但没有行时间（`[00:00]` 全零、LRC 无时间戳、内嵌纯文本 USLT） |
| **来源 app** | 应用内生成（AI/对齐/人工在歌词工作台编辑后写回） |
| **来源 external** | 从外部文件导入，或用户用外挂覆盖进来的 |
| **候选** | 一首歌最多三个外部候选：内嵌、同名侧车；两者同时存在时按第 4.4 节取一个 |

## 4. 决策矩阵

### 4.1 输入

- 内部状态 ∈ `{ none, plain, line, word(app), word(external) }`；
- 外部候选 ∈ `{ none, plain, line, word }`；
- 「更差」由第 4.3 节的指标判定，只有「行级 ↔ 行级」这一格需要它。

### 4.2 矩阵

| 外部候选 ↓ / 内部 → | none | plain | line | word(app) | word(external) |
|---|---|---|---|---|---|
| **none**（没有外挂/内嵌） | 跳过 | 跳过 | 跳过 | 跳过 | 跳过 |
| **plain**（无时间戳行级） | 直接 | 比较，不差→直接，明显更差→**用户** | 比较，不差→直接，明显更差→**用户** | **用户**（降级） | **用户**（降级） |
| **line**（有行时间） | 直接 | 直接 | 比较，不差→直接，明显更差→**用户** | **用户**（降级） | **用户**（降级） |
| **word**（逐字） | 直接 | 直接 | 直接 | **用户** | 直接（幂等跳过相同文本） |

与用户口述的四条完全对齐：

1. 外部逐字 > 外部行级 > 内部行级：word → line/plain/none 直接通过；
2. 外部行级覆盖内部逐字：**用户确定**（降级，红色）；
3. 外部行级覆盖内部行级：明显更差才交给用户，否则直接；
4. 外部逐字覆盖应用内部逐字：**用户确定**。

### 4.3 「明显更差」的判定（`src/services/lyrics/lyricsQuality.ts`，新文件）

两侧都解析成功后才比较，任一解析失败不判「更差」，只归「读不到」。命中**任意一条**即为「明显更差」：

| 编号 | 指标 | 阈值（首版，可调） |
|---|---|---|
| Q1 | 行数 | 新 ≤ 旧 × 0.7 且 旧 ≥ 10 行 |
| Q2 | 有行时间的行占比 | 新 − 旧 ≤ −0.3（30 个百分点） |
| Q3 | 时间戳质量 | 新有 ≥20% 的行时间缺失、倒序，或单行时长 <0.5 s / >30 s |
| Q4 | 解析健康 | 新有空行率 >20%、控制字符/乱码行 >0 行 |
| Q5 | 译文/注音丢失 | 旧有译文行、新一行译文都没有，且旧译文行占比 ≥50% |

Q5 只在旧内容带 `localTranslationLyricsContent` 或逐行 `translation` 时算；提示文案要写清「覆盖后不再有译文」。

### 4.4 内嵌 vs 侧车

- 两者都可用时，**侧车优先**（沿用 `DEFAULT_LYRICS_SOURCE_ORDER = ['app','sidecar','embedded']` 的既有约定）；
- 面板每行显示「候选：侧车 / 内嵌（也有）」；若侧车解析失败，退回内嵌，并标「侧车读不到，用了内嵌」；
- 两者都不存在 → 不进面板（只进「没有外部候选」计数）。

### 4.5 幂等

写入前对 `localLyricsContent` 与新文本做规范化（去 BOM、统一换行、去末尾空行、去时间戳格式差异）后比较 SHA-256：

- 相同 → 跳过，不写 `updatedAt`（避免 1687 首全表抖动、触发墙重建）；
- 不同 → 写。用户手动勾了「相同」的行也照样写（尊重用户），但面板默认不显示为可勾。

## 5. 入口与面板

### 5.1 入口

`src/components/modal/settings/pages/StoragePage.tsx`：

- 现有「重构元数据」行在 359–371；在它**下面**加一行 `Row option={O.rebuildLyrics}`，`note` 说明「把歌曲内嵌或侧车的歌词重新整理进库；会先列出来给你勾」；
- 点按钮 → `setLyricsRebuildOpen(true)` → 渲染 `<LyricsRebuildDialog onClose=... />`；
- i18n：`src/i18n/locales/zh-CN.ts` 加 `options.rebuildLyrics` / `options.rebuildLyricsNote`（位置紧挨 `rebuildMetadata`，`zh-CN.ts:3622`），其余语种同步（类型检查会逼出来）；
- 与现有「重构元数据」互不依赖：重构元数据（`rebuildLocalLibraryMetadata`，`localMusicService.ts:2233`）只负责重扫填空白，**不覆盖已有歌词**（扫描写入只在 `localLyricsContent === undefined` 时填充，见 `localMusicService.ts:938-1000`）；重构歌词负责覆盖。

### 5.2 面板结构（`src/components/lyrics-workspace/LyricsRebuildDialog.tsx`，新文件）

```
标题：重构歌词
副标题：扫描 N 首，读到外部候选 M 首
[扫描中：进度条 已解析/总数，可取消]

四组折叠列表（默认全展开，读不到组折叠）：
  ① 直接覆盖（K 首）        [全选]  勾选框
  ② 需要你决定（K 首）      [全选]  勾选框（默认不勾）
  ③ 没有变化（K 首）        —      不可勾（显示「内容相同」）
  ④ 读不到（K 首）          —      原因：侧车解析失败 / 音频读不到 / 没有外挂

底部：已选 K 首（其中降级 J 首）  [取消] [开始覆盖]
开始覆盖 → 二次确认弹窗：列出第一首的旧→新摘要 + 降级 J 首的红色提示
       → 写入，进度条，完成后给「成功 K / 失败 J / 跳过 M」
```

每行显示：

- 左：`标题 — 歌手`；
- 中：`旧：逐字 42 行 → 新：行级 40 行`（带图标），降级行加红底；
- 右：候选来源徽章 `侧车` / `内嵌` / `纯文本`；「明显更差」的原因（如「行数 −35%」「丢时间戳 38 行」）显示为 tooltip 或次行小字。

### 5.3 交互契约

- 扫描只读，不改库；取消立即停（每首检查 `cancelled`）；
- 「需要你决定」组默认不勾，但提供「全部勾选」；勾了之后再点「开始覆盖」仍要有一次总确认（列降级数）；
- 已选 = 直接组勾选 ∪ 决定组勾选；③④ 不参与；
- 关闭面板不写任何东西。

## 6. 写入契约

`applyLyricsRebuildRow(songId, candidate: 'sidecar' | 'embedded')`（新，`sidecarIngest.ts` 旁或新文件）：

```
localLyricsContent        = 候选正文
localLyricsFormat         = 候选格式（.lrc 等文本 → undefined；vtt/ttml → 'vtt' / 'ttml'）
localLyricsGranularity    = 'word' | 'line'   // plain 也记 'line' + 无时间戳（读时按行时间推导）
localLyricsProvenance     = 'external'
localLyricsIngestedAt     = Date.now()
localLyricsOrigin         = 'upload'
hasLocalLyrics            = true
lyricsSource              = 'local'
hasManualLyricSelection   = true
localTranslationLyricsContent = undefined   // 正文换了，旧译文必须清（现存缺陷，见 §9-G1）
localSidecarLyricsContent 不动                  // 镜像仍是「旁边那份」的证据
```

- 候选是内嵌时，镜像也不动（镜像只记侧车）；
- 不写音乐文件、不改标签、不删侧车；
- 写入后用 `notifyLocalMusicUpdated()` + 若正在播这首歌，刷新 `useLyricsStatusStore` 的角标；
- 回滚：一期只写 `data/artifacts/lyrics-rebuild-log.jsonl`（`{songId, before, after, at}`），不新增 schema 字段；真要回滚靠备份 zip。

## 7. 与既有功能的关系

| 既有 | 关系 | 处理 |
|---|---|---|
| 元数据工作台「用外挂更新歌词」（`SidecarSyncDialog.tsx`） | 只认侧车、只列有镜像的歌 | 二期把它改成打开同一个 `LyricsRebuildDialog`（预先筛「有侧车」），或保留并共用内核；一期不动它 |
| 单曲歌词工作台「用外挂覆盖」（`SidecarIngestDialog.tsx`） | 单首、带降级红按钮 | 分类改用新矩阵（同一 `classifyRebuild`），行为不变 |
| 设置 → 重构元数据 | 重扫填空白 | 保持现状；面板说明里讲清区别 |
| 歌词状态角标（`useLyricsStatusStore`） | 覆盖后应立刻变 | 写入后发通知；不依赖重扫 |
| `dev/audit/lyrics-coverage.mjs` | 只读审计盘上 vs 备份 | 面板的「先看统计」可复用其口径，一期不做 |
| 备份/导出 | 新增的是既有字段的值 | 无需迁移；BACKUP 结构不变 |

## 8. 性能与边界

- **扫描成本**：全库 1687 首。侧车候选读镜像（内存，`localSidecarLyricsContent`），内嵌候选必须读盘（`music-metadata` 每首一次）。预计 1–3 分钟（参考 `dev/audit/lyrics-coverage.mjs` 的量级），所以：分批 + 进度 + 可取消 + 只读一次盘（扫描阶段把内嵌结果缓存到内存 Map，写入阶段复用，不二次读）；
- **并发**：扫描/写入期间不阻塞播放；写入只改 Dexie 行，不碰正在播的 mpv/`<audio>`；写完当前歌要触发一次重新选源；
- **失败隔离**：单首失败不中断，计入失败数并给原因；
- **空库/无外部候选**：面板显示「没有可重构的歌」，不报错；
- **侧车编码**：沿用现有读取器的 UTF-8/GBK 探测；探测失败归「读不到」；
- **`.fia` 解析失败**：归「读不到」，错误详情折叠显示。

## 9. 对照用户规格的缺口清单（评审结论）

用户给了四条覆盖规则，代码与规则之间的缺口如下，逐条给出建议默认值：

| 编号 | 缺口 | 现状 | 建议 |
|---|---|---|---|
| G1 | 正文换了、旧译文不清 | `applySidecarToLibraryRecord`（`sidecarIngest.ts:90-106`）保留 `localTranslationLyricsContent` | 写入时必须清；这是真 bug，先单独修 |
| G2 | 内嵌从不进候选 | `scanSidecarSync` 只扫侧车镜像 | 新扫描同时读内嵌；侧车优先 |
| G3 | 行级 ↔ 行级不比内容/时间 | `same` 兜底 | 按 Q1–Q5 判「明显更差」 |
| G4 | 逐字 ↔ 逐字（外部对 app） | 一律 `same` | 矩阵：对 app 逐字→用户；对 external 逐字→直接+幂等 |
| G5 | 纯文本（无时间戳）行级没被区分 | 也记 `line` | 新增 `plain` 档；plain 覆盖带时间行一律算更差或用户 |
| G6 | 内嵌与侧车同时存在 | 未定义 | 侧车优先，面板标注；侧车坏则用内嵌 |
| G7 | 「明显更差」无定义 | 无 | Q1–Q5，集中在 `lyricsQuality.ts`，面板显示命中原因 |
| G8 | 用户勾了就无条件写 | 已满足（写入不复核） | 保持；但 ③「没有变化」默认不可勾，用户手动勾也照写 |
| G9 | 面板没有四组分类 | 旧面板三组（safe/downgrade/same） | 新面板四组 + 降级红标 + 总确认 |
| G10 | 全库扫描性能 | 旧面板只扫有镜像的 | 分批/进度/取消/缓存 |
| G11 | 覆盖后角标不透支 | 写入后仅 `notifyLocalMusicUpdated` | 播放中同步刷 `useLyricsStatusStore` |
| G12 | 回滚与证据 | 无 | 写 `lyrics-rebuild-log.jsonl`，不新增 schema |

**结论**：用户四条规则覆盖了「外部对内部」的主干，但没覆盖 ①内嵌/侧车双候选、②纯文本行级、③内外同粒度逐字、④「明显更差」的量化、⑤译文丢失。这五处在本任务书里补上默认值（上表 G5/G6/G4/G7/G1），其中 G7 的阈值需要人拍板。

## 10. 分期任务

| 期 | 内容 | 交付 |
|---|---|---|
| P0 | 修 G1（清旧译文）+ 新增 `lyricsQuality.ts`（Q1–Q5 纯函数）+ 单测 | `tsc` 0、单测覆盖每档阈值 |
| P1 | 新扫描：内嵌 + 侧车双候选、`plain` 档、`classifyRebuild` 矩阵、缓存、进度回调 | `scanLyricsRebuild(songs, { onProgress, signal })` |
| P2 | 面板 `LyricsRebuildDialog`：四组、勾选、降级红标、总确认、写入 | 组件 + i18n（zh/en/ja/ko） |
| P3 | 设置入口（StoragePage 新行）、写入后角标刷新、日志 | 可手工验收 |
| P4 | 单曲入口改用新矩阵；二期再把工作台工具条并过来 | 一致行为 |
| P5 | 验收：真实库 dry-run 统计 + 三类覆盖各 3 首 + 全库跑一遍 | 见 §11 |

**文件数预估**：P0–P3 约 10 个文件（新 3：`lyricsQuality.ts`、`LyricsRebuildDialog.tsx`、`lyricsRebuild.ts`；改 7），符合「一次改动一个主题」。

## 11. 测试与验收

**单测（必须）**

- 矩阵 5×4 全表（含 `none`、`plain`、双逐字、解析失败）；
- Q1–Q5 每条阈值上下边界各一例；
- 幂等：规范化后相同不写、不同要写；
- 写入契约：字段齐全、旧译文被清、镜像不动；
- 取消：扫描中途 cancel 不再回调；
- 面板：默认只勾「直接」、降级红标、总数一致。

**手工验收（真实库）**

1. 先 dry-run（只扫描），把四组计数贴出来，与 `dev/audit/lyrics-coverage.mjs` 的抽样口径对得上；
2. 各挑 3 首：升级（行→逐字）、降级（逐字→行）、同粒度不同文本；确认写入后 `localLyricsContent`/粒度/来源/时间正确、旧译文被清、侧车镜像未变；
3. 播放中覆盖当前歌，角标应从灰/浅绿变深绿（或按实际来源），播放不断；
4. 全库跑一遍，记录耗时、失败数、失败原因分布。

**门禁**

`npm run typecheck` 0；`npm run test`（`lyrics` + `services/lyrics` + `lyrics-workspace` + `settings` + `i18n` 套件全过）；`npm run dedicatus` 新问题 0；`node tools/check-offline.mjs` 0。

## 12. 未决问题（实现前拍板）

1. **「应用生成」的边界**：人工在歌词工作台编辑后写回的，算 `app` 还是 `external`？建议算 `app`（否则每次人工修完都会被外挂重新顶掉）。
2. **Q1–Q5 阈值**：`0.7` / `30 个百分点` / `20%` 是首版建议，需要人确认「明显」的尺度。
3. **内嵌 vs 侧车**：确认「侧车优先」是否适用于所有情况（例如侧车是纯文本、内嵌是带时间 LRC 时，是否该反过来）。
4. **旧入口去留**：工作台「用外挂更新歌词」二期是合并还是保留两个入口。
5. **是否要「预览两栏」**：面板每行要不要展开显示新旧正文（只显示行数与粒度差可能不够判断）。
6. **译文保留**：覆盖后旧译文一律清（建议），还是尝试按行文本匹配把能对上的译文搬过去（更贵、易错，建议不搬）。


## 13. 实现评审（2026-12-09，架构师）

兄弟提交 `b7bb06165` / `780b015dc` 把第 1–10 节落成了代码。评审结论：矩阵本身成立，但有 1 个会伤库的缺陷和 5 处与矩阵不一致的地方，已直接修；剩下的属于成本与产品口径，先记在这里。

### 13.1 已修（改动见 `lyricsRebuild.ts` 与对应单测）

1. **拿列表摘要行当正文分类（P0，会误勾整库）**：`getLocalSongs()` 返回的是 `stripSongPayloads` 之后的摘要，正文被剥掉。原实现用它算「库里那份」，于是每首有外挂/内嵌的歌都读成「库里没有歌词」→ 一律 `direct` → 默认勾选，一键覆盖等于盲写。现在 `buildRow` 先 `getLocalSong(id)` 取完整记录再分类；新增单测锁住「摘要行也要按完整记录判」。
2. **纯文本 → 纯文本跳过比较**：原 `classifyRow` 对 `current.tier === 'plain'` 直接返回 `direct`，与第 4 节「比较，更差才问你」相悖。已改为只对 `none` 直接放行，plain→plain 也过行数/空行/倒序检查。
3. **侧车解析为空不回落内嵌**：原实现只要侧车有文本就认定候选，侧车是空壳时把能读的内嵌也挡掉了。现在侧车解析出 `tier === 'none'` 时回落内嵌，与第 5 节一致。
4. **侧车候选错配库译文**：原 `translation: disk?.sidecarTranslation ?? song.localTranslationLyricsContent` 把库正文的译文挂到侧车候选上，`translatedLines` 失真。已删回落，只认磁盘上属于侧车的译文。
5. **没有外部副本的歌被列成「外部不可读」**：原实现把每首都 push 进 `rows`，`candidate === null` 记 `unreadable`；整库大部分歌会刷满这一组。现在这类行不进列表，单独计入 `counts.noCandidate`（界面暂未展示，见 13.2）。
6. **旧记录的「本应用逐字稿」不受保护**：`classifyRow` 只看 `localLyricsProvenance === 'app'`，而这个字段是新代码才写的；旧的手工逐字稿（`origin: 'upload'` + folia 文档签名）会被当成外部稿静默覆盖。改走 `deriveLyricsProvenance()`（`src/utils/lyrics/lyricsStatus.ts`），老数据也能认出 `app`。

### 13.2 已知未修 / 留待（大问题，先记文档）

- **整库扫描的成本**：逐首 `readSongLyricsFromDisk` + 逐首解析，1687 首的库要串行跑完；同时 `LyricsRebuildRow.preview` 把新旧两份正文都留在内存里。面板首屏建议改成「先扫元数据、预览按需解析」，或把扫描放进 worker；当前实现没有分页。这是本次评审建议优先立项的一项。
- **`unreadable` 组的语义收窄**：现在它只表示「有外挂/内嵌，但都解析不出」。`noCandidate`（整库没有外部副本）只计数、界面没说；要不要在面板上写一行「另有 N 首没有外部副本」，由产品定。
- **`localLyricsPriority` 成了隐藏旋钮**：`e6a074cdd` 把设置里的「内嵌/外挂优先」切换删了，但 `localLyricsPriority` 仍被 `lyricsSourceOrderForPriority` 当作默认顺序的种子（导出/恢复也读它）。旧值继续生效、用户改不了；要么恢复一个入口，要么在文档里明确「默认侧车优先」。
- **取消即保留**：扫描中途取消会返回已扫的行（设计如此），面板停在 `done` 而不是回到起始态；换库/重开面板会重新扫。
- **写入后角标不主动刷新**：覆盖后要等下一次解析/重进工作台，角标才变；和 `hasManualLyricSelection` 的既有行为一致，先接受。

### 13.3 旧入口

第 11 节表里两行（`SidecarSyncDialog` / `SidecarIngestDialog`）已在 `780b015dc` 删除：批量入口并入本面板，单曲入口在歌词工作台第一步打开同一个对话框。二期「合并还是保留两个入口」的选项作废。

### 13.4 2026-12-09 下午：先处理 13.2 的前三条

1. **预览按需解析**：`LyricsRebuildRow` 不再带 `preview`，也不再保留两份正文——只留 `LyricsRebuildFacts`（`Omit<LyricsSheetFacts, 'text'>`）。面板展开某一行时才调 `loadLyricsRebuildPreview(songId)` 重读盘，整库扫描的内存占用从「每首两份正文」降到「每首几十字节事实」。写入同理：`applyLyricsRebuild` 不再用扫描时的正文，而是写每一首前重读两侧（`collectSides`）——扫描之后被换掉或删掉的歌词不会被按旧事实硬写，写入契约里的「空稿拒绝」也因此有了真实的落点（单测改成「扫描后外挂消失」）。
2. **「没有外部副本」上界面**：面板标题在四组计数后追加「· 另有 N 首没有外部副本」（`options.rebuildLyricsNoCandidate`），`counts.noCandidate` 不再只是一个没人看见的字段。
3. **退役 `localLyricsPriority` 对播放选源的影响**：`localSongLyrics.ts` 在没有显式来源顺序时改用固定默认（`DEFAULT_LYRICS_SOURCE_ORDER`，本应用/外挂优先），不再从 `lyricsSourceOrderForPriority` 推导，那个函数一并删除。导出路径（`collectLocalLyrics`）也改成显式钉到 `embedded` 再解析——它的目标本来就是「标签那一份」，不该被优先档换成库里的外挂正文。于是这个旧字段在渲染层彻底不再改变「选哪一份」，只作为历史数据留在备份里。对应的三条单测已按新规则改写。
4. **欠账（未变）**：整库扫描仍是逐首读盘串行（1687 首 1–3 分钟），面板没有分页，写入后角标仍等下一次解析。「先扫元数据、预览按需解析」的前半段（预览）已落地，后半段是下一次成本专项。

### 13.5 2026-12-09 傍晚：扫描成本与角标刷新一起结清

1. **没有外部副本的歌不再开文件**：`hasExternalLyricsHint` 现在把 `hasEmbeddedLyrics` / `hasLocalSidecarLyrics` 也算作线索；`buildRow` 见不到任何线索就直接给出 `candidate: null`，不读盘、不解析。`collectSides` 新增 `readDisk: false` 快路径——侧车候选读库里已有的镜像，只有「标签声称有歌词、但库里没缓存正文」才开一次文件（`needsDisk`）。整库绝大多数歌的成本降到一次 Dexie 读。
2. **并发读盘**：`scanLyricsRebuild` 新增 `concurrency`（1–8，默认 4），按块 `Promise.all`，结果仍按曲库顺序落进 `rows`，进度按块回调；取消的粒度从「每首」变成「每块（≤8 首）」。
3. **面板分页**：每组一次只铺 200 行（`PAGE_SIZE`），底部「还有 N 首，显示更多」按页追加；四组各自计数，选中集不受影响。
4. **写入后角标立刻改口**：新文件 `src/services/lyrics/lyricsStatusRefresh.ts` 的 `refreshLyricsStatusIfPlaying(songId)` 只在「写入的正是当前在播那首」时重新解析并发布；`applyLyricsRebuild` 每写成功一首就调一次（不是当前歌就直接返回，不会触发整库重算）。
5. **单测**：`lyricsRebuild.test.ts` 新增三条（无外部副本不读盘、只有标签缺正文才读盘、并发读仍保持曲库顺序），`lyricsStatusRefresh.test.ts` 两条（非当前歌不动、当前歌重发布）。门禁见路线图同名条目。
6. **仍然欠**：扫描没有搬进 worker（主线程仍要解析，但只对真有外部副本的歌）；「重扫元数据」之后镜像未更新时，侧车候选读到的是上一次扫描的镜像。

### 13.6 2026-12-09 架构师复评（`f4c5fc6ec` / `b16bc9c4e`）

矩阵与实现一致，§13.5 的四条都落地了。补了三处小账：

1. **快路径其实还在解析**：`buildRow` 的 `!hasExternalLyricsHint` 分支仍对每首无外部副本的歌调 `describeSheet` 解析库正文（`current` 只写进一个永远不会进 `rows` 的行），与「不读盘、不解析」的注释和 §13.5 第 1 条相反。改为直接返回 `current: NO_SHEET_FACTS`。
2. **两处未用导入**：`src/services/lyrics/lyricsSelectionSettings.ts` 的 `DEFAULT_LYRICS_SOURCE_ORDER`、`src/components/metadata-workspace/MetadataWorkspacePanel.tsx` 的 `ArrowDownToLine`（都是本轮改动之后才失效的），删掉后 lint 回到 0。
3. **面板分页计数不重置**：`LyricsRebuildDialog` 重开时补 `setVisible({})`，否则上一次「显示更多」的页数会带进这次扫描。

### 13.7 2026-12-09 夜：逐字对逐字的说明，与面板改版

1. **「会变粗（逐字 → 行级）」是错的**：`classifyRow` 里「两边都是逐字、库里是 app 稿」这条分支在没有质量问题时会伪造一个 `downgrade`，面板于是显示一条根本不成立的原因（用户截图里「浮夸」两侧都是逐字 32 行）。质量问题的枚举新增 `inAppWordSheet`（`lyricsQuality.ts`），这条分支改用它；`QUALITY_ISSUE_KEYS` 补 `options.lyricsRebuildIssueInAppWordSheet`（三语：「会覆盖工作台做出来的逐字稿」/「Would replace a word sheet made in the lyrics workspace」/「Akan menimpa lirik per kata buatan ruang kerja lirik」）。裁决本身不变（仍是 `decide`，仍要用户确认）——变的是原因说对了。单测 `explains a word-for-word overwrite of an app sheet as that, not as a coarsening` 锁住。
2. **面板改版（`0855b7a6f`）**：`LyricsRebuildDialog` 改成骑 `FloatingPanelFrame`（液态玻璃、幕布、Esc、同一时刻只留一张临时浮层，从设置打开会先关设置）；每类一张五列表（复选框 / 歌曲 / 将要写入 / 库内 / 详情），需要确认的不分页、其余按 10 首翻页；写入跑在 `useLyricsRebuildJobStore` 里，关面板不中断，重开还看得到进度，完成后自动重扫。
3. **仍然欠**：§13.2 的「整库扫描进 worker」「重扫后镜像更新」两条不变；单曲入口从歌词工作台打开时会顶掉工作台那张浮层（同一时刻一张临时浮层的代价），要不要改成不 claim 的轻量确认框看用户口径。
