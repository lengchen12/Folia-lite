# 评级（五颗心）与内置歌单

## 一句话

一首歌的「评级」就是它落在五颗心里的哪一档，而五档各自就是一个内置歌单：

| 档位 | 歌单 | 存储口径 |
|---|---|---|
| ♥♥♥♥♥ | 原来的「收藏」（Liked Songs） | `kind: 'favorite'`，`builtinStars: 5` |
| ♥♥♥♥ | 四心货架 | `builtin: true, builtinStars: 4` |
| ♥♥♥ | 三心货架 | `builtinStars: 3` |
| ♥♥ | 二心货架 | `builtinStars: 2` |
| ♥ | 一心货架 | `builtinStars: 1` |

没有第二套存储：评级 = 这首歌在哪个歌单里。歌单是用户能看见、能拖、能导出的东西，
把评级做成隐藏字段只会让「歌单内容」和「评级」两份数据互相漂移。

## 互斥

一首歌只能待在其中一档。写入走 `rateSong(songId, rating)`：「先摘后加」——
把它从其它四档摘掉，再放进目标档。因此「后加的覆盖先前的」是写入的自然结果。

启动时 `normalizeSongRatings()` 收一次旧状态：旧版本里这些只是普通歌单，同一首歌
可能同时落在 2 星和收藏里；归一规则是「取最高的一档」，其余的摘掉。

## 点击心 = 评级

`nextSongRating(current, lastRated)`：

- 从没评过级（空心、没有历史）：点一下给 ♥♥♥♥♥；
- 已是 ♥5：点一下变空心（取消评级，从所有评级歌单里移出）；
- 已是 1–4：升一档（1→2→3→4→5）。

「空心」有两种含义（从没评过 / 刚被取消），所以 `song_rating_last_v1` 记住每首歌上次的档位：
从 5 心点空之后再点，落到 1 心往上走，而不是又回到 5。

## 口味训练

- 落到 5 心：`recordManualEvidence(songId, 'favorite-on')`（原来的「收藏」大分）；
- 从 5 心离开：`'favorite-off'`；
- 1–4 心的权重留待后续按档位折算（先保证歌单互斥与界面正确）。

## 标题

五个歌单的标题就是不带颜色的心（U+2665，文本样式，不会按 emoji 配色渲染）：
`♥♥♥♥♥`、`♥♥♥♥`、`♥♥♥`、`♥♥`、`♥`。改名逻辑每次启动都把内置货架对齐到这个口径
（`ratingShelfName`），所以「用户自定义的收藏名」不再保留——名字本身是评级的一部分。

## 文件

- `src/services/ratingNames.ts`：档位类型与标题（无副作用，供建货架那层用）。
- `src/services/songRating.ts`：`ratingOfPlaylist` / `collectSongRatings` / `nextSongRating` /
  `getLastSongRating` / `rateSong` / `normalizeSongRatings`。
- `src/services/builtinPlaylists.ts`：建五个货架、对齐标题，首启播种（marker `builtin_playlists_seeded`）。
- `src/player/useLocalLibrary.ts`：播放器面板那颗心的 `handleLike` 改为评级循环。
- `src/bootstrap.tsx`：`ensureBuiltinPlaylists()` 之后跑一次 `normalizeSongRatings()`。

## 测试

`test/unit/services/songRating.test.ts`（10 条：档位映射、取最高、循环、互斥移动、取消、归一）
与 `test/unit/services/builtinPlaylists.test.ts`（7 条：播种一次、删了不复活、不重复、标题对齐）。

## 心的图标

`src/components/ui/RatingHeart.tsx` 是内联 SVG，不引图标包、不加图片资源：

- `rating === null` → 描边空心（`stroke-width 1.7`，与 lucide 的 Heart 同框，换图标时行高不变）。
- `rating === 1..5` → 实心心形 + **挖空数字**：`<mask>` 里白色心形保留填充、黑色 `<text>` 把数字挖成透明。
  数字是洞不是第二层颜色，所以心落在哪种按钮上都读得出来（按钮底色从洞里透出来）。
- 每个实例用 `React.useId()` 生成自己的 mask id（去掉冒号），一页里有许多颗心也不会抢 id。

接线：`SongLike.rating` 是可选字段——不传的调用方（只知道「收藏与否」的地方）继续画普通 Heart；
传了的地方（播放器面板）按评级画。链路是 `App.tsx` → `usePlayerPanelModel` → `buildPlayerPanelModel`
→ `UnifiedPanel` → `LikeButton`，`localSongRating(song)` 从 `useLocalLibrary` 出来，与 `isLocalSongLiked`
共用同一份 `collectSongRatings` 快照。

## 口味分权重

| 档位 | 权重 | 说明 |
| --- | --- | --- |
| 5 心 | 20 | 与老的「收藏」完全等价，`favorite-on` 的分数不变 |
| 4 心 | 16 | 20 × 0.8 |
| 3 心 | 12 | 20 × 0.6 |
| 2 心 | 8 | 20 × 0.4 |
| 1 心 | 4 | 20 × 0.2 |
| 空心 | 0 | 移出所有评级货架 |

写入走 `recordRatingChange(songId, previous, next)`：分数是**差量**（`weight(next) − weight(previous)`），
所以 5 → 3 心是 −8，3 → 5 心是 +8，而不是每次都 +20。实现上复用了 `applyEvidence` 的
`deltaOverride` 参数（这一笔自带大小），并把会话帽抬到 1000——评级是明确表态，不该被听歌噪声的帽子吃掉一半。
`delta === 0` 直接返回，不写库。

## 还没做

- 评级货架与「探索页 / 口味模型」的联动（1–4 心的分只进了 `song_affinity`，还没有反哺排序或推荐）。
- 一首歌在多个旧货架里的历史数据只在启动归一处理一次；之后如果用户手改歌单顺序不会重新评级。
