# 窄信息条（书脊）底部：禁改区

> 2026-11-18 立。用户原话：「窄信息条底部的割裂！……写进路线图或者其他行为文档，今后禁止改这里」。
>
> 这块被反复改坏过至少三次，每次症状都是同一条：**书脊底部出现一条横向硬边，上面是冻玻璃，下面是一块平光**。记在这里，是为了下一次不必再靠截图猜。

## 一、症状

窄信息条（`.mb-root.mb-spine`，64px 宽）最下面一截：

- 内容区底部有一条**笔直的水平分界**；
- 分界以上：封面 + 50% 遮罩 + `blur(20px)` 的冻玻璃，正常；
- 分界以下：一整块**没有底图、没有模糊的平色**，直到窗口底。

也就是「上面是玻璃、下面是灰板」。

## 二、那条渐变是哪个提交加的

**`34e1053d8 feat(seam): 中间控制栏收尾 —— 窄条冻玻璃、tooltip 出缝、圆盘等比`（2026-11-15）**

它加的是这一段，注释就在源码里（现在是 `middleBar.css` 的 `MB_SPINE_BOTTOM_FADE`）：

```css
/* MB_SPINE_BOTTOM_FADE: 悬浮播放条是居中 319px 的胶囊，必然横切过居中的缝。
   让书脊在最后 96px 淡出，交界处是一条渐变而不是一刀切。 */
.mb-root.mb-spine {
    -webkit-mask-image: linear-gradient(180deg, #000 0 calc(100% - 96px), transparent 100%);
    mask-image: linear-gradient(180deg, #000 0 calc(100% - 96px), transparent 100%);
}
```

同一个提交里还有三条**绑在一起的**前件，缺一条就复发：

```css
/* 缝自己那层 50% 底不要再叠一层暗色，否则「过渡到透明」看不到壁纸 */
.bravais-seam:has(.mb-spine) { background-color: transparent; }

/* 真正的裁切者是 .bravais-seam-home-nav（overflow:hidden auto） */
.bravais-seam-home-nav:has(.mb-spine) { overflow: visible; }

/* 封面与遮罩比内容盒多铺 140px，把「给播放条留的那 120px」也盖住 */
.mb-root.mb-spine { height: calc(100% + 120px); padding-bottom: 120px; }
.mb-root.mb-spine .mb-spine__cover { height: calc(100% + 140px); }
```

那次之后，割裂是**真的消掉了**——渐变挂在 `.mb-root.mb-spine` 上，被淡出的是「底图 + 遮罩 + 它自己的底色」一整叠。

## 三、是谁把它改回来了

**`69ee9d3cf feat(bravais): three artist views, album poster head, folder seam cleanup`（2026-11-17）**

它把 mask 从 `.mb-root.mb-spine` 搬到两层底图上，并把 96px 改成 140px：

```css
.mb-root.mb-spine .mb-spine__cover,
.mb-root.mb-spine .mb-spine__scrim {
    mask-image: linear-gradient(180deg, #000 0 calc(100% - 140px), transparent 100%);
}
```

起因是一个**真 bug**（提交信息里写了）：等高的 mask 挂在 `.mb-root` 上时，最后 96px 里的图标会被一起淡掉，而「展开」正好是竖排最后一个按钮 —— 等于永远看不见。把一个像素都对的东西换了个挂法，图标回来了，割裂也回来了。

## 四、为什么换挂法就出硬边（机制，实测）

`.mb-root` 不是透明的：

- `middleBar.css:1792` `.mb-root[data-mb-clear='true'] { background: color-mix(in srgb, var(--mb-scrim) var(--bravais-seam-opacity, 58%), transparent) }`，真机读到 `color(srgb 0.1176 0.0745 0.1137 / 0.82)`；
- `.mb-root` 同时是 `overflow: hidden` 的（基类给的），**它按自己的盒子裁子元素**。

2026-11-18 在 640×1000 视口（书脊档）量到：

| 元素 | rect | 备注 |
|---|---|---|
| `.mb-root.mb-spine` | `y=8 h=872` | `overflow: hidden`；盒子底边 = 880 |
| `.mb-spine__cover` / `__scrim` | `y=8 h=1012` | 多出来的 140px apron 落在 880 以下 |
| 硬边位置 | `y≈880` | 正好是 root 的盒底 |

于是：

1. cover/scrim 的 apron（880–1020）被 root 裁掉，**画不出来**；
2. mask 的淡出区间（`100% - 140px` → 100%）也落在这段被裁掉的部分里，**等于没有渐变**；
3. 880 以下只剩缝自己那条 50% 的底（`color-mix(... 50%, transparent)`），看起来就是「一块平光」。

一句话：**渐变和被裁的背景不在同一层**。

## 五、禁改清单

以下任何一条，改之前必须先跟用户确认；改完必须按第六节验收。

1. `MB_SPINE_BOTTOM_FADE` 这条 mask **只能挂在「拥有最底层背景的那一层」上**。背景（root 的 82%）和 mask 拆到两层，必出硬边。
2. 被 mask 的那一层**不能被 `.mb-root` 的 `overflow: hidden` 裁在盒子底边**。要么 mask 与背景同层（在 root 上），要么让 apron 落在裁剪盒内。
3. mask 的**起淡点必须在内容底边之下**。`padding-bottom` 是 120px，所以起淡点写 `calc(100% - 120px)`；写成 `96px` 会把「展开」按钮一起淡掉（这是 `69ee9d3cf` 想修的那件事，别修回原样）。
4. `.bravais-seam:has(.mb-spine) { background-color: transparent }` 与 `.bravais-seam-home-nav:has(.mb-spine) { overflow: visible }` 两条**必须同时在**；删任一条都会回到「上面黑下面灰」。
5. 四个窄条（横/竖 × 亮/暗）共用 `.mb-spine__scrim, .mb-slim__scrim { 50% + blur(20px) saturate(1.05) }` 这一条；**不要在某一支上单独覆盖底色**，否则只有一支对。
6. 竖排最后一个按钮（`.mb-toggle`／「展开」）落在内容底边附近；任何「按盒子比例淡出」的写法都要先确认它没被吃进淡出区。

## 六、改法（2026-11-18 已实施，`224183fb0`）

把 mask 搬回 `.mb-root.mb-spine`，并把起淡点对齐 `padding-bottom`：

```css
.mb-root.mb-spine {
    -webkit-mask-image: linear-gradient(180deg, #000 0 calc(100% - 120px), transparent 100%);
    mask-image: linear-gradient(180deg, #000 0 calc(100% - 120px), transparent 100%);
}
/* 底图两层不再各自 mask：让 root 这一层统一淡，底图和底色一起走 */
.mb-root.mb-spine .mb-spine__cover,
.mb-root.mb-spine .mb-spine__scrim { -webkit-mask-image: none; mask-image: none; }
```

理由：内容底边在 `h - 120`，mask 从那里开始淡，**图标一个都不碰**；被淡的是 root 自己的底色 + cover + scrim，三层同时走，天然没有硬边；root 可以继续 `overflow: hidden`（mask 就在裁剪它自己的那一层上）。

### 实施结果（640×1000 书脊档）

- `.mb-root.mb-spine` 的 mask：`linear-gradient(#000 0, #000 calc(100% - 120px), transparent 100%)`，盒高 872 → 起淡点落在 760，正好是内容底边。
- `.mb-spine__cover` / `__scrim` 的 mask：`none`（由 root 统一淡）。
- 沿书脊中线每 8px 取样：720→920 连续（相邻步差 ≤ 8.8/255，没有台阶）；928 与 984 两处跳变是居中播放胶囊的上下沿，与缝无关。
- 竖排最后一个「展开」按钮仍在起淡点之上，正常显示。

## 七、验收（三条，都不用猜）

1. **量**：书脊档取 `.mb-root` 与 `.mb-spine__cover` 的 `getBoundingClientRect()` 与 `overflow`；若 cover 的高度 > root 高度且 root 是 `hidden`，说明 apron 又被裁了。
2. **点**：在内容底边往下 1px 处 `document.elementFromPoint(x, y)`，命中的应当是墙的封面（`.lattice-poster` / `.bravais-tile-face` 之类），而不是一条 `color-mix` 平色。
3. **看**：内容底边到窗口底之间是连续渐隐，没有横向直线；同时确认「展开」按钮可见、可点。

## 八、这件事的教训

- 这个仓库的历史里，同一处「底部断层」被修过三次（`34e1053d8` 之前还有 `2651602c2` 的整版渐变），**每次都是把 mask 换个挂法**。换挂法前先算清楚「谁有背景、谁被裁」。
- 症状相同不等于原因相同：`34e1053d8` 记的真因是 `.bravais-seam-home-nav` 的 `overflow: hidden auto`；`69ee9d3cf` 改动后新的真因是 `.mb-root` 自己的 `overflow: hidden` + 自带底色。**先量 rect 和 overflow，再动 CSS。**
- 别用「把底色搬到另一层」来躲；那只是把硬边往下挪几十像素。
