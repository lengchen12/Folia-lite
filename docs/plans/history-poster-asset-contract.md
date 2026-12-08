# 听觉档案海报 · 素材契约

> 版本 1（2026-11-20）。视觉意图见 `docs/plans/history-board-poster-design.md`，本文件只管**素材怎么交**。
> 读的人：美工（按第 3–5 节交东西）、我（按第 7–10 节接线）。

---

## 一、这份契约解决什么

海报的内容全部由程序算、由 CSS 画：数字、柱高、环形刻度、排名都来自播放历史；颜色、字号、间距、圆角、动效时长来自**你给的一份 JSON**。

所以交付物只有三类：

| # | 交付物 | 谁改 | 必交 |
|---|---|---|---|
| 1 | `tokens.json`（数值层） | 美工 | 是 |
| 2 | `manifest.json` + 素材文件（图标/纹理） | 美工 | 否，没有就不交 |
| 3 | `historyPosterTokens.css`（CSS 变量） | **我生成**，不要手改 | — |

只要 `tokens.json` 合法，海报就能按你的设计长出来；不合法，生成器会当场说第几个字段错了。

---

## 二、目录与命名

```
src/assets/history/poster/          ← 你唯一要碰的目录
├─ tokens.json                      数值层（必交）
├─ manifest.json                    素材清单（有素材才交）
├─ README.md                        三步速查（已存在，别删）
├─ icons/                           可选
│   ├─ icon-headphone.svg           耳机（大数字右侧）
│   ├─ icon-flame.svg               火苗（连续收听）
│   ├─ icon-clock.svg               时钟（24 小时区块）
│   └─ icon-calendar.svg            日历（月份区块）
├─ textures/                        可选
│   ├─ texture-grain.png            噪点，整张海报叠加
│   └─ texture-glass.png            玻璃反光，顶部
└─ decorations/                     可选
    └─ decoration-aurora.webp       极光雾贴图（不用 CSS 渐变时才需要）
```

命名规则，四条：

1. 全小写、连字符分段、**不带版本号与日期**（`icon-flame-v2.svg` ✗ → 直接覆盖 `icon-flame.svg`）。
2. 前缀就是类别：`icon-` / `texture-` / `decoration-`。
3. 只用这三种后缀：`.svg`（图标）、`.png`（平铺纹理）、`.webp`（装饰图）。
4. 路径写进 `manifest.json` 时**相对 `poster/`**，例如 `"icons/icon-flame.svg"`，不要写 `src/assets/...`，不要绝对路径。

---

## 三、交付物一：`tokens.json`

### 3.1 骨架

仓库里已经有一份**可用的基线**（`version: 1`）。直接在它上面改数值，别改结构、别改字段名、别删字段。

```json
{
  "version": 1,
  "ground": { "top": "#141020", "mid": "#1b1430", "bottom": "#120f1c", "vignette": 0.28, "reflection": 0.06 },
  "aurora": [
    { "color": "#7b6cf6", "x": "16%", "y": "10%", "radius": "58%", "opacity": 0.24, "blur": 120, "drift": 46 }
  ],
  "ink": { "primary": "#F6F2FF", "secondary": "rgba(246, 242, 255, 0.66)", "faint": "rgba(246, 242, 255, 0.42)", "ghost": "rgba(246, 242, 255, 0.10)" },
  "accent": { "from": "#8B7CF8", "via": "#D06BD8", "to": "#F2A6C6" },
  "stroke": { "card": "rgba(255,255,255,0.08)", "divider": "rgba(255,255,255,0.10)", "baseline": "rgba(255,255,255,0.12)", "topLight": "rgba(255,255,255,0.06)" },
  "radius": { "card": 20, "panel": 16, "thumb": 6, "bar": 3, "ring": 5 },
  "space": { "pageX": 32, "pageY": 40, "block": 32, "inner": 14 },
  "type": {
    "title": { "size": 48, "weight": 500, "tracking": "0.02em", "lineHeight": 1.08 },
    "eyebrow": { "size": 11, "tracking": "0.3em" },
    "hero": { "size": 88, "weight": 500, "lineHeight": 1 },
    "heroUnit": { "size": 30 },
    "sectionTitle": { "size": 14, "tracking": "0.01em" },
    "body": { "size": 13 },
    "small": { "size": 11 },
    "rank": { "size": 14 },
    "streakHero": { "size": 44, "weight": 500 },
    "stamp": { "size": 18 }
  },
  "bar": { "height": 104, "width": 8, "gap": 6, "radius": 3, "minStub": 2, "growMs": 450 },
  "ring": { "diameter": 132, "tickWidth": 3, "tickGapDeg": 3, "minTickPx": 2 },
  "motion": { "enterMs": 600, "enterStepMs": 60, "enterRisePx": 8, "reduceMs": 200 },
  "breakpoints": { "twoColumn": 420, "stack": 944, "wide": 1200 }
}
```

### 3.2 字段表

**地面与雾**（海报最底层，从上到下）

| 字段 | 类型 | 范围 | 管什么 |
|---|---|---|---|
| `ground.top` / `mid` / `bottom` | 色值 | — | 纵向渐变三段，`top` 是画布顶端 |
| `ground.vignette` | 0–1 | 0.15–0.4 | 四角压暗强度；超过 0.4 会吃掉右侧文字 |
| `ground.reflection` | 0–1 | 0–0.15 | 顶部一道玻璃反光 |

**极光雾**（0–4 团，数组；少了就写一句 `"aurora": []`）

| 字段 | 类型 | 范围 | 管什么 |
|---|---|---|---|
| `color` | 色值 | — | 一团雾的颜色 |
| `x` / `y` | 百分比字符串 | `"0%"`–`"100%"` | 圆心位置，相对画布 |
| `radius` | 百分比字符串 | 30%–80% | 雾的半径，到边缘就开始透明 |
| `opacity` | 0–1 | 0.1–0.35 | 中心不透明度；三团叠起来别超过 0.6 |
| `blur` | 数字(px) | 60–200 | 柔化，越大越像雾 |
| `drift` | 数字(px) | 20–80 | 呼吸式漂移幅度（尊重「减少动态」时会自动关掉） |

**文字与描边**

| 字段 | 说明 |
|---|---|
| `ink.primary` | 大数字、标题、TOP5 歌名 |
| `ink.secondary` | 区块小标题、艺人名 |
| `ink.faint` | 单位、轴标签、排名数字 |
| `ink.ghost` | 分隔虚线与未填充的柱底 |
| `accent.from/via/to` | 三段渐变：进度条、趋势柱高光、环上的「当前时段」 |
| `stroke.card` | 卡片描边；`stroke.divider` 块间细线；`stroke.baseline` 柱状图基线；`stroke.topLight` 卡片顶部一道高光 |

**几何**

| 字段 | 范围 | 说明 |
|---|---|---|
| `radius.card` | 16–24 | 统计卡片圆角 |
| `radius.panel` | 12–20 | 内层小面板 |
| `radius.thumb` | 2–8 | TOP5 封面缩略图 |
| `radius.bar` | 0–4 | 柱条端部 |
| `radius.ring` | 2–8 | 环形刻度端部 |
| `space.pageX` / `pageY` | 24–48 | 海报左右 / 上下内边距 |
| `space.block` | 20–40 | 八块之间的垂直间距 |
| `space.inner` | 10–20 | 卡片内部padding |

**字阶**（`title` 之外都可写成 `{ "size": 数字 }` 形式）

| 字段 | 范围 | 用在哪儿 |
|---|---|---|
| `type.title` | 40–56 | 衬线大标题「听觉档案」 |
| `type.eyebrow` | 10–12 | 抬头小字「LISTENING HISTORY」，字距 0.3em 左右 |
| `type.hero` | 72–96 | `128` 这个大数字 |
| `type.heroUnit` | 24–34 | 大数字后的 `h` |
| `type.sectionTitle` | 12–16 | 每块的小标题（月度趋势、星期分布…） |
| `type.body` | 12–15 | 正文、TOP5 歌名 |
| `type.small` | 10–12 | 轴标签、注释 |
| `type.rank` | 12–16 | TOP5 的 `01`–`05` |
| `type.streakHero` | 36–52 | 连续收听的天数 |
| `type.stamp` | 16–22 | 右上角的 `2026.11` |

**图表与动效**

| 字段 | 范围 | 说明 |
|---|---|---|
| `bar.height` | 72–140 | 趋势柱、小时柱的最大高度 |
| `bar.width` | 6–12 | 单柱宽度 |
| `bar.gap` | 4–10 | 柱间距 |
| `bar.minStub` | 2–4 | 值为 0 时留的极短桩（不隐藏，保留节奏） |
| `bar.growMs` | 300–600 | 柱条入场生长时长 |
| `ring.diameter` | 120–150 | 24 小时环形表盘直径 |
| `ring.tickWidth` | 2–4 | 刻度线宽 |
| `ring.tickGapDeg` | 2–5 | 刻度线之间的角度留白 |
| `ring.minTickPx` | 1–3 | 无播放的小时刻度最小长度 |
| `motion.enterMs` | 400–800 | 整块入场淡入时长 |
| `motion.enterStepMs` | 40–90 | 八块依次入场的错开间隔 |
| `motion.enterRisePx` | 4–14 | 入场时向上浮动的距离 |
| `motion.reduceMs` | 150–250 | 「减少动态」打开后统一压到的时长 |

**断点**（三档，组件按此换列；数值别小于 320）

| 字段 | 含义 |
|---|---|
| `breakpoints.twoColumn` | 低于它：总计三数改 2+1 换行 |
| `breakpoints.stack` | 低于它：海报与右墙上下堆叠（海报满宽，**任何内容都不隐藏**） |
| `breakpoints.wide` | 高于它：海报可到最宽 560px，字距与留白放大一档 |

### 3.3 硬性约束

- 颜色只收两种写法：`#rgb` / `#rrggbb` / `#rrggbbaa`，或 `rgba(...)`。不要 `hsl()`、不要 CSS 变量、不要 `currentColor`。
- 数字就是数字，不要带单位字符串（`"104px"` ✗ → `104` ✓）。唯一例外是 `type.*.tracking`（`"0.02em"`）与 `type.*.lineHeight`（`1.08`）。
- `aurora` 最多 4 团，`x`/`y`/`radius` 必须是百分比字符串。
- 不要把 `version` 改成 2（我还认 1；真要改结构先跟我说）。

---

## 四、交付物二：`manifest.json`

只有交了图标/纹理才需要。格式：

```json
{
  "version": 1,
  "files": [
    { "path": "icons/icon-flame.svg", "kind": "icon", "width": 24, "height": 24 },
    { "path": "textures/texture-grain.png", "kind": "texture", "width": 512, "height": 512 }
  ]
}
```

`kind` 三选一：`icon`（图标）、`texture`（平铺纹理）、`decoration`（装饰图）。`width`/`height` 可选，但写了就必须和实际一致（校验器会读文件头核对）。

---

## 五、素材文件规格

| 类别 | 格式 | 尺寸 | 体积上限 | 要求 |
|---|---|---|---|---|
| 图标 | SVG | 24×24（正方形，必须带 `viewBox="0 0 24 24"`） | 8 KB | 只描边：`fill="none"` + `stroke="currentColor"`，线宽 1.5–1.75；不嵌位图、不带外链、不带 `<style>` 里写死的颜色 |
| 纹理 | PNG | 512×512 或 256×256，可无缝平铺 | 120 KB | 灰度噪点优先；叠加不透明度在 CSS 里控制，别把透明度烤进图里 |
| 装饰 | WebP | 短边 ≥64、长边 ≤2048 | 200 KB | 只在「不用 CSS 渐变画极光」时才需要 |

**不要交**：字体文件（包里已有 Noto Serif SC 400/500，**没有 700**）、整张背景大图、封面图（程序从音频文件里取）、GIF、`@2x`/`@3x` 切片（图标是矢量，纹理按 CSS 平铺）。

图标不是必需的：火苗、时钟、日历、耳机这些 `lucide-react` 里都有现成的，你不交我就用默认图标，交了就换成你的。

---

## 六、校验怎么跑

```bash
node tools/check-history-poster-assets.mjs          # 校验 tokens + manifest + 文件
node tools/gen-history-poster-tokens.mjs            # 把 tokens.json 编译成 CSS 变量
node tools/gen-history-poster-tokens.mjs --check    # 只对比产物是否一致（CI 用）
```

三条规矩：

- **没有 `manifest.json` 时校验器会直接放行**（素材尚未交付是正常状态），但 `tokens.json` 必须先合法。
- 校验失败会逐条列出问题，例如：
  ```
  ✗ 素材不符合契约：
    · icons/icon-flame.svg 没有用 currentColor —— 图标要跟着文字颜色走，不能写死颜色
    · textures/texture-grain.png 186.4 KB，超过 120.0 KB 上限
  ```
- 改完 `tokens.json` **必须重跑生成器**，否则界面用的还是旧变量（`--check` 会报不一致）。

---

## 七、我拿到素材后做什么

1. 跑生成器 → `src/library/suites/bravais/history/historyPosterTokens.css`（71 个 `--hb-*` 变量，挂在 `:root`）。
2. 把 `BoardPoster` 换成 `.bravais-poster` 骨架（修「位置不对」），八块内容全部读 `--hb-*`，组件里不再出现字面色值。
3. 图标走内联（照 `src/assets/hifi/badge/*.svg` 的既有做法），这样才吃得到 `currentColor`。
4. 开窗对比设计图，逐块截图给你确认。

---

## 八、验收清单（交付前自查）

- [ ] `tokens.json` 是**在基线文件上改数值**，字段名/层级/`version` 未变
- [ ] `node tools/check-history-poster-assets.mjs` 输出 `✓`
- [ ] 三团极光叠起来不糊住文字（把 `opacity` 加起来看，超过 0.6 会发白）
- [ ] `ink.primary` 在 `ground.top` 上的对比度 ≥ 7:1（大数字要一眼看清）
- [ ] 图标全部 `currentColor`、正方形 `viewBox`、`fill="none"`
- [ ] 纹理 ≤120KB 且平铺看不出接缝
- [ ] 没有交字体、没有交封面、没有交整张背景大图
- [ ] 断点三档的数值单调递增（`twoColumn < stack < wide`）
- [ ] `bar.height ≥ 3 × bar.width`（低了柱状图会像色块）

---

## 九、变更协议

- **加字段**：不行（生成器不认，会当成未知字段忽略，你的设计意图就白写了）。需要新字段先提。
- **删字段**：报错（`缺少 ground.top` 这类），因为每个字段都对应画面上的一层。
- **调数值**：随便调，只要在范围表内。
- **换图标/纹理**：直接覆盖同名文件，改 `manifest.json` 里对应行（尺寸变了才需要改）。
