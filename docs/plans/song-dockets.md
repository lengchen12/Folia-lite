# 曲目档案、稳定 UUID 与「匹配旧歌曲」

> 2026-12-09。口径见 [library-row-identity.md](library-row-identity.md)（机制与身份模型）：
> 主键属于「歌」不属于「文件」；文件变了靠证据链认回旧主键；认不回就给新主键并给手动匹配机会；
> 旧歌可以没有文件，但记录留着，等文件回来。
> 本文是执行任务书：数据层契约、设置里的入口与面板、验收。§4 的 API 是 A/B 两条并行线的分界。

## 1. 目标模型

| 概念 | 现在 | 改成 |
|---|---|---|
| 主键 | `local_music.id`，行删即亡 | 不变；**一行一首歌，id 永不复用**。`local_<ts>_<rand>` 就是稳定 UUID |
| 档案（无文件时） | `local_music_tombstones`，180 天过期、上限 2000 条自动裁 | **永久保留**：不再按时长过期、不再按条数裁；只有用户显式删除才算没了 |
| 认领证据 | `identityKey` → 指纹（size+时长）→ `filePath` 三级 | 不变（保证「文件变了尽力认回」） |
| 认不回 | 新行新 id，无提示 | 新行新 id；面板按元数据相似度给候选，用户确认后改成旧 id |

「UUID 吗？」——是，但 UUID 只解决「身份牌」，不解决「文件凭什么被认回」。两件事分开：身份牌是 `id`，认回靠证据链。这一页做的是把身份牌变成**永久**的，并给最后手段（手动匹配）。

## 2. 数据层改动

1. **档案不自动过期**：[songTombstones.ts](../../src/services/history/songTombstones.ts) 的 `pruneTombstones` 停止按时长/条数删除；改为只由用户动作调用（`deleteSongDocket`）。保留 `TOMBSTONE_RETENTION_DAYS`/`TOMBSTONE_LIMIT` 常量会被 lint 判死代码——一并删除，或改注释为「历史值」并删掉引用。
2. **删档案是显式动作**：面板左栏每条可删（确认后 `deleteSongDocket`）。
3. **匹配事务**：新增 [songDockets.ts](../../src/services/library/songDockets.ts)，`matchSongToDocket` 在一个 `appDatabase.transaction` 里完成：
   - 合并计数（每项取大，`firstPlayedAt` 取小、`lastPlayedAt` 取大），`addedAt` 取档案值；
   - 把当前行 `songId` 名下的一切引用改指旧 id：`play_events.songId`、`play_daily.songId`、`local_playlists.songIds`、`song_affinity.songId`、`local_library_assignments.songId`；
   - 删当前行（旧 id），`local_music.put` 合并后的行；删档案；
   - 旧 id 若已在 `local_music` 里（并发/重复认领）→ 失败 `id-conflict`，不写。
4. **候选评分**：`scoreSongDocket(song, docket): number` 纯函数，供面板排序。标题 0.5、艺人 0.2、时长接近度 0.3；两侧都有歌词时再加最多 0.1 的歌词相似度奖励（字符二元组 Dice）。**不参与评分**：专辑名（同一录音常被收进「XX 首经典」之类合辑）、码率、文件大小、文件格式（「升级音质」是常态，不是另一首歌）。两道闸：两侧都写了艺人且艺人相似度 < 0.5 → 0 分（同名的两首歌，如「如愿」两个版本）；标题相似度 < 0.5 且时长接近度 < 0.9 → 0 分（同专辑的无关歌）。不写库。

## 3. 设置入口与面板

- 位置：`src/components/modal/settings/pages/StoragePage.tsx` 的 `Group def={USER_DATA}`，「重构歌词」之后、「重置用户数据」之前：`Row` 文案「匹配旧歌曲」，note 一句话说明。按钮先开面板再 `closeSettings()`（照 `openLyricsRebuild()` 的挂法）。
- 面板：`SongMatchPanel`（沿用 `LyricsRebuildDialog` 的玻璃外壳与关闭习惯，挂 `AppOverlays`）。
  - 左栏「旧条目 34」：搜索 + 每行 标题 / 艺人·专辑 / 播放数 / 最后播放 / 删除日，右侧「删除档案」；点击行选中。
  - 右栏（选中一条后）：顶部是这条的详情（标题、艺人、专辑、时长、播放数、最后播放、到库时间、删除时间）。
  - 右栏中部「可能匹配的文件」：用 `scoreSongDocket` 给曲库全部行打分，取分数 ≥ 0.3 的前 6 条，显示标题、相对路径、到库日、播放数、相似度百分比；点击即选中候选并高亮。没有候选时给空态文案。
  - 右栏底部「选择文件…」：走 `song-docket-pick-file` 开系统文件对话框（音频扩展名过滤），拿到绝对路径后在曲库里按 `filePath` 精确匹配（Windows 大小写不敏感）；命中就选中它并显示「已选中该文件」，未命中提示「该文件不在曲库，请先导入」。**不自动导入文件。**
  - 选中候选后出预演（`previewSongMatch`），确认按钮才可用；确认调 `matchSongToDocket`（面板侧 `matchSongToDocketForSong`），成功后清空选择并刷新两栏，失败按 `missing-song` / `missing-docket` / `id-conflict` / `error` 逐条出文案。
  - 删除条目走现有 ConfirmDialog；删除失败要报错并重读，不在本地假装删掉。
  - 没有 Electron（纯浏览器）时「选择文件…」禁用并给提示。
  - 外观：实底深色（`rgba(22,20,28,0.95)`），不依赖 `.fpf` 的 0.82 玻璃；行内元信息一律换行排，日期与播放数不得压在标题/路径上。
- 空态：没有旧条目时提示「没有可匹配的旧条目」；未选中条目时右栏提示从左边选一条。

## 4. API 契约（A 线产出，B 线按此调用）

```ts
// src/services/library/songDockets.ts
export interface SongDocket = SongTombstone;                      // 复用类型，不新增表
export const listSongDockets: () => Promise<SongDocket[]>;         // deletedAt 倒序
export const deleteSongDocket: (id: string) => Promise<boolean>;
export const scoreSongDocket: (song: LocalSong, docket: SongDocket) => number;   // 0..1 纯函数
export type SongMatchResult =
    | { ok: true; mergedId: string }
    | { ok: false; reason: 'missing-song' | 'missing-docket' | 'id-conflict' };
export const matchSongToDocket: (songId: string, docketId: string, now?: number) => Promise<SongMatchResult>;
export interface SongMatchPreview { playCount: number; completedCount: number; skipCount: number; totalHeardMs: number; lastPlayedAt?: number; addedAt: number; historyEvents: number; playlistEntries: number; }
export const previewSongMatch: (songId: string, docketId: string) => Promise<SongMatchPreview | null>;
```

- `previewSongMatch` 只读；面板在选中时调用。
- 结果类型故意不带 `message`：面板自己出文案，服务层不碰 UI。

## 5. 并行分配

| 线 | 负责 | 文件边界 |
|---|---|---|
| A 数据层 | §2 + §4 + 单测 | `src/services/history/songTombstones.ts`、`src/services/library/songDockets.ts`（新）、`src/services/localMusicService.ts`（只删 `pruneTombstones` 调用与相关注释）、`test/unit/services/songTombstones.test.ts`、`test/unit/services/library/songDockets.test.ts`（新） |
| B 界面 | §3 + 组件测试 | `src/components/modal/settings/pages/StoragePage.tsx`、`src/components/app/**/SongMatchPanel.tsx`（新）、`AppOverlays` 注册、`src/i18n/locales/zh-CN.ts`、`src/storage/options.ts`、`test/unit/components/**`（新） |
| 根（我） | 文档、`docs/README.md`/ROADMAP 索引、最终全量门与提交说明 | 不碰上面两线的文件 |

A、B 同分支并行：A 先落 API 文件（B 的 typecheck 依赖它），B 先写组件骨架，A 落地后跑 `npm run typecheck`。

## 6. 验收

- `npm run typecheck` 0；`npm run dedicatus` 无新增；`npm run lint` 无新增。
- 单测：`songDockets.test.ts` 覆盖 合并计数取大 / `addedAt` 取档案 / 引用重指向（事件、日表、歌单、关联、指派）/ `id-conflict` / `missing-*` / 预演只读；`scoreSongDocket` 的排序样例。
- 面板：条目列表、搜索、候选、选择文件、预演、确认、删除档案、空态；`vitest` 组件测试至少覆盖「同一档案只能被认领一次」与「确认前不发请求」。
- 手测（给用户）：拿今天 143 行里任意几首与它们的旧档案匹配 → 入库列回到旧日期、播放数合并、歌单打开正常、再扫描不变。
- 回退：还原上述文件即可；档案表只增不减，回退无害。

## 7. 不做

- 不做批量匹配、不做自动猜测（相似度只建议，不自动写）。
- 不做音频内容指纹 / 声纹（另立方案：要解码音频、脱机运行、还要给出性能预算；当前证据链对「重编码」无解，靠时长 + 歌词 + 手动匹配）。
- 不写用户文件、不改标签（约束 5）。
