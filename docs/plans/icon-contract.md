# 图标契约（icon contract）

这份文档配 `src/components/shared/iconTokens.ts` 一起看。目标只有一个：**同一个概念，全站只有一个字形、一个尺寸档、一个描边。**

## 1. 规矩

| 项目 | 规定 | 备注 |
| --- | --- | --- |
| 尺寸 | 只有四档 `14 / 16 / 19 / 24`（`ICON_SIZE.xs/sm/md/lg`） | 想要 13、15、17、20，说明该改设计，不是加成第五档 |
| 描边 | 默认 `1.7`（`ICON_STROKE_WIDTH`） | lucide 默认是 2；只有 24 栅格的大号装饰图才允许另写 |
| 填充 | `fill` 只表达「选中 / 正在播放」 | 其它场合一律线性（lucide 默认 `fill="none"`） |
| 命名 | 用「动作/对象」，不用图标名 | `more` 而不是 `ellipsis`，以后换字形不用改调用点 |

新代码要图标，从 `ICON` 取，不要再 `import { X } from 'lucide-react'`。

```tsx
import { ICON, ICON_SIZE } from '../../components/shared/iconTokens';

<ICON.search size={ICON_SIZE.sm} strokeWidth={ICON_STROKE_WIDTH} aria-hidden />
```

## 2. 概念表

文件视图、歌手、专辑、歌单、队列、加入队列、移到队列末尾、搜索、设置、更多、喜欢、收藏、随机、熟悉模式、陌生模式。
完整映射见 `iconTokens.ts` 的 `ICON`；键名是契约的一部分，改键名等于全站改。

几个容易混的边界，写死在这里：

- `like`（赞当前歌，Heart）≠ `favorite`（收藏夹/订阅，Star）。这是上游 `bravaisSpecialIcons.ts` 的既有分工，不要合并。
- `addToQueue`（ListPlus，把歌放进队列）≠ `queueMoveToEnd`（ListEnd，把队列里已有的移到末尾）。两者在队列行上并排出现，字形一样就等于没有图标。
- `album` 一律 `DiscAlbum`。`Disc` 只允许出现在「无封面占位」这种非专辑语义里，`pendolo` 可视化里的 `Disc3` 属于风格元素，不动。
- `settings` 一律 `Settings`（`Settings2` 已全部替换）；`more` 一律 `Ellipsis`（`MoreHorizontal` 已全部替换）。

## 3. 例外（有意保留，不算漂移）

1. **圆盘三个模式字形**：`middleBar/art.tsx` 的 `CarvedGlyph`——实心圆盘 + 挖掉 lucide 字形。孔的形状仍来自 lucide `__iconData`，所以「同一个概念同一个字形」这条仍然成立；但它的直径由 `--mb-dial` 缩放（45/38px），不进四档。
2. **可视化模块** `modeGlyphs.tsx` / `LoadingBars.tsx`：内容示意图，不是 UI 图标。
3. **插画 / 装饰 SVG**：问候下划线、海报、等化器、`GenerativeArt` 等，属于画面内容。

## 4. 本轮改动（2026-11-16）

- 归并三组：`Settings2 → Settings`（3 处）、`MoreHorizontal → Ellipsis`（7 处）、`Disc → DiscAlbum`（2 处）。
- 尺寸归一：竖窄条 15 → 16；书脊 15 → 16；圆盘跳过键 13 → 14；圆心播放键 20 → 19、描边 1.6 → 1.7；面板/横条的书脊折叠键 14 → 16。
- 播放/暂停统一成「实心 + `strokeWidth={0}`」，之前暂停 0、播放 1.2，同排一粗一细。
- 中间栏五个组件（`MiddleBarNav` / `MiddleBarPanel` / `MiddleBarRow` / `MiddleBarSlim` / `MiddleBarSpine`）改为全部走 `ICON`，不再单独 import lucide 图标。
- 删掉 `RadialDial.tsx` 里三个从未使用的 lucide 导入。

## 5. 怎么查漏

```powershell
node tools/check-icon-contract.mjs                      # 默认扫中间栏 + 播放胶囊
node tools/check-icon-contract.mjs src/components/wall  # 也可以指定目录
```

判据：`size={N}` 的 N 必须属于 `{14,16,19,24}`；数值型 `strokeWidth={N}` 只允许 `0`（实心）或 `1.7`。
写成 `size={ICON_SIZE.sm}` / `strokeWidth={ICON_STROKE_WIDTH}` 的不会被误报。
巡检退出码非 0 即表示有偏差，可以直接挂进 CI。
