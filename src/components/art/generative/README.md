# 程序化封面（Generative Art）

给「没有封面」的卡片一张稳定、可复现、零成本的图：同一首歌永远是同一张，换机器、重装、离线都一样。

```
src/components/art/generative/
├── types.ts          契约：seed / 画幅 / 色板 / 节点 / 配方
├── random.ts         seed → 数（FNV-1a + mulberry32），禁 Math.random
├── aspect.ts         画幅 → viewBox 尺寸、seed → 色板
├── registry.ts       唯一入口 buildGenerativeArt({ seed, ratio, tone })
├── GenerativeArt.tsx <svg> 渲染器（React）
├── background.ts     同一张图 → CSS data URI
├── recipes/          配方：strata / streams / dots，新配方加在这里
└── generativeArt.css 宿主与缩略图容器的两条类
```

## 三条铁律

1. **纯函数**：`buildGenerativeArt` 不读时钟、不读 store、不碰 DOM、不发请求。同一个 seed 必须画出同样的字节。
2. **只画 SVG 节点**：没有 canvas、没有 canvas 依赖，缩到 64px 也不糊，导出成 data URI 也一致。单图节点上限 160。
3. **短边恒为 100 个单位**：所有配方在 `100 × f` 的坐标系里画，缩放交给 `viewBox`，不要自己算像素。

## 画幅

| ratio | viewBox | 典型用途 |
|---|---|---|
| `1:1` | 100×100 | 方块卡、专辑卡 |
| `1:2` | 100×200 | 竖版长卡（列表缩略图、海报） |
| `2:1` | 200×100 | 横版宽卡（信息条左侧图） |
| `1:3` | 100×300 | 竖条（侧栏、播放页背景条） |
| `3:1` | 300×100 | 横幅（首页顶部、缝的横条） |

宿主自己负责「有没有空间」；组件只按 `preserveAspectRatio="xMidYMid slice"` 铺满并裁切，`fit="contain"` 时才完整显示。

## 怎么调（React）

```tsx
import GenerativeArt from '../../art/generative/GenerativeArt';

<GenerativeArt seed={`song:${song.id}`} ratio="1:1" tone="ink" />
```

- `seed`：稳定 key，沿用播放键那套约定（`song:` / `album:` / `artist:` / `playlist:` / `folder:`）。
- `tone`：`'ink'` 给暗界面（深底浅线），`'paper'` 给亮界面。**组件不读主题**，谁用谁传。
- `recipeId`：只在预览/调试时指定，正常情况别传——按 seed 稳定挑配方。
- 需要自己控制尺寸时套一层 `.generative-art-frame`（`position: relative; overflow: hidden`），svg 会绝对定位铺满。

## 色板

`resolveGenerativeArtPalette(seed, tone)` 从 seed 的哈希取色相（0–360），tone 决定明度：
暗界面「纸」是 12% 明度、亮界面「纸」是 93%。点缀色固定偏移 +140° 左右，保证和底有色相差。
**不要**在这里读主题变量——主题是运行时状态，seed 才是身份。

## 新增一张图

1. 在 `recipes/` 加一个文件，导出 `{ id, ratios?, maxNodes?, build(ctx) }`。
2. 在 `recipes/index.ts` 的数组**末尾**追加。
3. `build(ctx)` 只能读 `ctx.rand()`、`ctx.width/height`、`ctx.palette`，返回节点数组；坐标用单位系（短边 100）。
   给 `opacity` 时乘上 `ctx.alphaScale`（暗底 1、亮底 1.7）——同一档淡色在纸白上会直接消失。

追加在末尾是硬要求：配方数组的顺序决定 seed 落到哪张图，插到中间会让已有封面全变。

## 接线清单（给下一个动手的人）

- **无封面的卡片**：`src/library/suites/bravais/BravaisTile.tsx` 里 `no-cover` / `broken-cover` 两种形态目前走强调色回退；把回退块换成 `<GenerativeArt seed={`song:${item.playbackKey}`} ratio={ratioFor(form)} />`，`form` 与画幅的对应见下表。
- **专辑/艺术家卡**：种子用 `album:<entityId>` / `artist:<entityId>`，没有实体时用已有的派生 key（`album-name:<slug>` 那一套），不要退回歌曲 id。
- **列表缩略图**：`BRAVAIS_LIST_ROW_HEIGHT = 44` 的行里用 `1:1`，套 `.generative-art-frame` 并给容器 32×32。
- **缝的横条/竖条**：`2:1` 与 `1:3`，直接铺在背景层，`opacity` 交给宿主控制。
- **禁止**：在 `<GenerativeArt>` 外面再包 `useMemo` 缓存节点；组件内部已经 memo 过，外面缓存只会把内存留在墙上。

## 验收

- 同一 seed + 同一画幅，两次渲染的 DOM 完全一致（可用 `toMatchSnapshot`）。
- 1:1 / 1:2 / 2:1 / 1:3 / 3:1 五种画幅各看一遍，不能出现空白、越界、糊成一坨。
- 一张图节点数 ≤ 160，1:3 的 `dots` 不要超过 120。
- 暗/亮两种 tone 都要能看（`paper` 下不能出现浅色底 + 浅色线）。
