# 听觉档案 · 海报素材投放说明

这个目录是「历史看板」左侧海报的**唯一素材入口**。你只管往这里放文件，不用碰代码。

```
src/assets/history/poster/
├─ tokens.json      ← 必交。颜色 / 字号 / 间距 / 柱高，全部数值在这儿
├─ manifest.json    ← 交了图标或纹理才需要。素材清单
├─ icons/           ← 可选。icon-flame.svg、icon-headphone.svg …
└─ textures/        ← 可选。texture-grain.png、texture-glass.png …
```

## 三步

1. 打开 `tokens.json`，把里面的色值和字号改成你的设计（结构别动，`version` 别动）。
2. 有图标/纹理就丢进 `icons/` `textures/`，并在 `manifest.json` 里登记一行。
3. 跑一次自检，看到 `✓` 就算交付完成：

```bash
node tools/check-history-poster-assets.mjs
```

报错会直接说是哪个文件、哪一项不符合，照提示改就行。

## 三条硬规矩

- **图标只用 `currentColor`**：不写 `fill="#fff"`，描边 1.5–1.75，尺寸 24×24（火苗这类可 20×20 但必须正方形）。海报里颜色是跟着主题变的，写死就废了。
- **纹理会平铺**：512×512、可无缝拼接、≤120KB。不要给整张背景大图（极光和渐变是 CSS 画的，会随封面取色变）。
- **不要给字体**：正文衬线和中文字重已经在包里（Noto Serif SC 400/500），**没有 700**，设计别用超粗。

细节（每个字段的量纲、上下限、对应画面哪一层）在 `docs/plans/history-poster-asset-contract.md`。
