# 发布后审计：0.8.2-0.1 以来（2026-12-11）

范围：`dev` 上 2026-12-10 12:00 之后（快照 `30bfe0c32` 之后）的 28 个提交，`git diff --stat` 为 75 文件、+4614/−763。分两类审计：歌词工作台 19 个、曲库/探索墙 4 个、打包 4 个、文档 1 个。

## 1. 直接修掉的小问题（本仓 `c00ab7896`）

| 位置 | 问题 | 修法 |
|---|---|---|
| `dev/dedicatus/storageKeys.mjs:174,188` | `lyrics_foreign_threshold`、`lyrics_translation_target_language` 未登记，**存储键契约测试是红的** | 两枚键补登记 |
| `src/components/lyrics-workspace/sections/ContentSection.tsx:206,226` | `saveLyricsDraft` 整体重建草稿时漏 `restored`，改一行译文/暂存后「还原」记录被清空，下次识别会再拆一遍 | 补 `restored` |
| `src/services/lyrics/lyricsTranslate.ts:105` | 批量翻译回写草稿同样丢 `restored` | 补 `restored` |
| `src/services/lyrics/lyricsDraftActions.ts:237` | 一行两个语句的排版问题 | 拆开 |
| `docs/packaging.md:40-43` | 原文「运行时只 require `.js` 与 `.node`」会被读成 `.json/.dll` 也不进包；实际 asar 有 82 个 `.json`，koffi/sherpa 的 `.node/.dll` 在 unpacked | 改写口径并加未来依赖提醒 |

门槛：`tsc` 0；`dedicatus` 新问题 0；`lint` 新问题 0；`storageKeys.test.ts` 9/9、`bilingualRepair.test.ts` 26/26。

## 2. 大问题（记录，未改，等复核）

### P1 每首歌只有一个草稿槽位：按「第 3 步有没有额外翻译」决定用哪份草稿（设计意图，非 bug）

`LyricsDraft` 的存储键只按 `songId` 区分，没有任何一层校验 `draft.kind`：

- **P1-1 译文草稿会被当歌词写进曲库**：`TestSection.tsx:79` 用 `loadWorkspaceLyrics(songId)` 读草稿，不查 `kind`；`:144-151` 直接使用，`:156` `acceptLyricsDraft(saved)` 把 `draft.fia` 原样写进 `localLyricsContent` 并删草稿。复现：翻译模式做完第 2/3 步 → 切逐字稿模式（步骤条可自由跳转）→ 第 4 步显示「原文/译文」成对行 → 点「写入曲库」，曲库歌词变成双语对，译文槽位为空。
- **P1-2 生成逐字稿会覆盖待写的译文草稿**：`TimingSection.tsx:219-222` 用 `kind:'wordTiming'` + 新 `fia` 整份覆盖，同曲翻译草稿静默丢失。
- **P1-3 写库入口不校验 kind**：`acceptLyricsDraft`（`lyricsDraftActions.ts:178-193`）与 `acceptTranslationDraft`（`:234-259`）都不看 `kind`。

用户 2026-12-11 澄清这是有意设计：第 3 步没有额外执行翻译时，用第 2 步的草稿保存没问题；若第 3 步做过 AI 翻译、人工校正 AI 译文或人工输入，则必须采用第 3 步的稿件。验收口径按此检查，不再按「按 kind 分槽」处理。

### P2 竞态与语义不一致

- **P2-1 换源时页签已切、列表还是旧源**：`TranslationSourceSection.tsx:172-191` 先 `setSource` 再 `await reimportTranslationDraft`，同时 `:80-169` 的 effect 可能用换源前的草稿 `setRows`，后落地即错位。复现：第 2 步在两个源之间来回点。
- **P2-2 `openTranslationDraft` 不认 `source`**：`lyricsDraftActions.ts:292-310` 有干净草稿就直接返回，不比对来源；换源后页签新、内容是旧的。
- **P2-3 「还原」按钮对非拆分行也出现**：`TranslationSourceSection.tsx:334-349` 只判译文非空；`:218-219` 注释却说「只有拆出来的行才给入口」。`77f200e1a` 是为「译文只在翻译表里时也能还原」故意放开的，两者至少一边要改；`PairRow.split` 目前全仓无人读。
- **P2-4 行↔译文对齐靠「两边都丢空行」**：`loadCurrentTranslationLines` 与 `buildBilingualPairs` 都 `filter(Boolean)`；本仓自写数据对齐，但外部 `.tlrc` 段落空行不同就会整体错位一行。

### P3 死代码

- `src/services/lyrics/batchLyricsTranslate.ts`（约 300 行）已无入口，UI 改走 `batchLyricsRun`；`loadDraftRows`、`saveTranslationTarget` 零调用（后者一死，`lyrics_translation_target_language` 只有读没有写）。
- `applyDraftEditsPreservingWords` 保留行内 `words` 却把文档级 `isWordByWord` 写成 `false`；下游若按该字段判断逐字会误判。

## 3. 合并进 main 的执行记录（2026-12-11）

`main` 只有发布快照、与 `dev` 无共同祖先，所以按主题重写提交，每组内按原提交顺序 squash。**2026-12-11 已执行三组**：曲库/探索墙（`06d678c85`）、打包（`a853c6769`）、文档（`1b5f19f46`），`main` 从 `30bfe0c32` 前进到 `1b5f19f46`；歌词工作台组暂缓，等 P2/P3 处理完再合。

| 组 | 提交（按原顺序） | 数量 |
|---|---|---|
| 1 曲库 / 探索墙 | `3af6bfe27` `0fe13861c` `9f24dfe4f` `214ac0a5f` | 4 |
| 2 歌词工作台 | `2bd0a896c` `e7c9cec45` `2c2da7acc` `bc6c96063` `00b6fdc8f` `6bbc61779` `896fd51bd` `376a29d9f` `7e1cc2640` `375854010` `c6fce711a` `7a4e79db4` `36b9f5e9f` `7b4001cc4` `0ee77575f` `4586afdee` `d61039f60` `57681fc36` `77f200e1a` + `c00ab7896`（审计修复） | 20 |
| 3 打包 / 构建 / 清理 | `b57f0704d` `0bec4cde9` `5af5c5d8b` `fdf609bc0` | 4 |
| 4 文档 | `cc9a87828` | 1 |

做法（在 worktree 里做，不动当前工作区与别人未提交的改动）：

```bash
git worktree add ../folia-main-merge refs/heads/main
cd ../folia-main-merge
git cherry-pick -n <组内提交…>      # 逐组，冲突时取 refs/heads/dev 的最终内容
git commit -F .tmp/group-1-msg.txt  # 每组一条中文说明
# …重复 4 组
git diff --stat refs/heads/dev       # 必须为空（WIP 除外）
git update-ref refs/heads/main $(git rev-parse HEAD)
git worktree remove ../folia-main-merge
```

验收：`git diff --stat refs/heads/dev refs/heads/main` 为空；`main` 历史 4 条新提交 + 上一条发布快照；合并说明只写对外变更，不写 dev 机制。若 P1 修复落在 `dev` 上，合并时把 `c00ab7896` 换成新的修复提交即可。
