# 沉浸光感（折射玻璃）公共件设计：`GlassSurface`

> 2026-11-22。只读盘点了 `feat/capsule-liquid-glass` 上设计师已经做出来的东西，然后设计「把这套材质抽成公共件、其余浮层换皮接线」这件事。
> 结论先说：**胶囊那一套已经具备抽公共件的全部条件**（几何算法纯函数化、滤镜链独立、参数走全局 store、注册表已登记），缺的只是三件事：**位移图缓存、按面板的预设表、一个自带测量的容器组件**。

## 一、现状盘点（只读，分支 `feat/capsule-liquid-glass`）

已提交 5 笔：`76d380085`（四态同一块玻璃）、`afe43392a`（开关，默认开）、`222007393`（整块玻璃不是边框+磨砂）、`27d015412`（设置搬到「外观」页）、`7242eb928`（更厚的玻璃 + 独立的模糊控制）。工作区还有未提交的参数打磨（`CapsuleGlass.tsx`、`CapsuleRefraction.tsx`、`glassDisplacement.ts`、`AppearancePage.tsx`、三语、`useImmersiveGlassStore.ts`）。

| 件 | 位置 | 现状 |
|---|---|---|
| 几何/编码 | `src/components/floating-player/capsule/glassDisplacement.ts`（13.1 KB） | 纯函数：`roundedRectDistance`、`buildDisplacementField({width,height,radius,bevel,warp,scale})`、`encodeDisplacementField`、`buildDisplacementDataUrl`；canvas 通过 `CanvasLike` 注入 ⇒ **可在 node 里测**（已有 `test/unit/floating-player/glassDisplacement.test.ts`） |
| 滤镜实例 | `capsule/CapsuleRefraction.tsx`（6.8 KB） | 0×0 SVG；`feImage → feGaussianBlur(软图) → feDisplacementMap → feGaussianBlur(柔化)`；`useId` 生成 filterId；宽度靠 `ResizeObserver`（140 ms 去抖），**高度由 props 直接给**（四态是离散值，所以形变不必退 blur） |
| 容器接线 | `capsule/CapsuleGlass.tsx`（8.2 KB） | `CAPSULE_GLASS_PROFILES`（四态各自的 enabled/bevel/strength）+ `resolveCapsuleGlassProfile(settings)`；`CSS.supports('backdrop-filter','url(#probe)')` 门；`data-glass` 相位；`CAPSULE_GLASS_SATURATE = 1.14` |
| 参数/开关 | `src/stores/useImmersiveGlassStore.ts` | 一个 JSON 键 `immersive_glass_v1`：`enabled` + `strength`(0–100,50) + `bevel`(6–20,14) + `tint`(0–60,18) + `blur`(0–6,2) + `warp`(0–100,45)；**已按全局材质设计**（键名不带 capsule） |
| 设置入口 | `src/components/modal/settings/pages/AppearancePage.tsx` | 「外观」页一个 `immersiveGlass` 组 + 五个滑杆 |
| 登记表 | `dev/dedicatus/storageKeys.mjs:66`、`appearanceDestinations.mjs:51` | 已登记 `web:immersive_glass_v1`，`config: null`（OBS 用不到） |

**缺口（就是这次要做的）**：①没有位移图缓存——每块玻璃每次挂载/改尺寸都重新跑一遍场+编码；②参数只服务胶囊（`CAPSULE_GLASS_PROFILES` 写死在胶囊文件里）；③没有「自带测量、能直接被别的面板用」的容器组件，所以每接一块面板都得再写一遍 ResizeObserver + filter defs。

## 二、目标形态

```
src/components/glass/
  glassDisplacement.ts     ← 从 capsule/ 平移（git mv，内容不动；纯函数层）
  displacementCache.ts     ← 新：位移图 memo + 像素预算的 LRU + 统计
  glassMaterial.ts         ← 新：预设表 + 按全局 store 解析出最终材质
  glassSupport.ts          ← 新：useGlassSupport()（CSS.supports 结果缓存）+ makeGlassFilterId()
  GlassFilterDefs.tsx      ← 新：0×0 SVG，入参 map/strength/blur/soften；result 名按实例唯一
  GlassSurface.tsx         ← 新：容器（自己量宽高、自己挂 defs、自己写 backdrop-filter 或回退）
  index.ts                 ← 新：导出 GlassSurface / presets / 缓存统计（仅 dev）
```

### 2.1 `GlassSurface` 的 API

```tsx
<GlassSurface
  preset="palette-frame"        // 预设名，决定 bevel 比例/强度/面积上限/优先级
  className="cp-frame"
  style={{ borderRadius: 18 }}  // 圆角可覆盖；默认取预设
  paused={false}                // 形变/拖动期间强制回退（对应胶囊的 data-glass="morph"）
  as="div"
>
  {children}
</GlassSurface>
```

- **自己量自己**：内部 `ResizeObserver` 拿宽，`height` 优先取 props（离散态直接给，省一帧）；`paused`/不支持/被预算挤掉时 `data-glass="off"`。
- **玻璃样式由组件写内联**：`style.backdropFilter = url(#id) saturate(var(--glass-saturate))`，`backgroundColor` 取 `tint`；CSS 只负责 `data-glass="off"` 时的回退（`backdrop-filter: var(--glass-fallback, blur(18px) saturate(1.1))`），这样每块面板的兜底仍是它原本的观感。
- **defs 放在容器内部**（0×0 的 svg 不占布局），但**容器内其他子元素一律不得再开 `backdrop-filter`**——这是 Chrome 的硬限制，dev 下加一条运行时警告（扫一次子树里有没有 `backdropFilter` 内联样式/类名）。
- 组件不接管布局、不接管圆角内描边、不接管高光；那些留在各面板自己的 CSS（现在胶囊就是这么分的）。

### 2.2 预设表（`glassMaterial.ts`）

```ts
export interface GlassPreset {
  radius: number | 'half-height';
  bevelRatio: number;            // bevel = clamp(round(h * ratio), bevelRange[0], bevelRange[1])
  bevelRange: [number, number];
  strengthAtMaxBevel: number;    // 最外缘法向偏移 px
  mapScale?: number;             // 大面板降到 0.35
  soften?: number;
  maxWidth?: number;             // 超过就不做（面积上限）
  priority: number;              // 预算不够时先牺牲谁（数字小的先让）
}
```

初始预设（先按尺寸/内容密度估，接的时候再调）：

| preset | 用在哪 | height | bevel 范围 | 强度 | mapScale | 优先级 |
|---|---|---|---|---|---|---|
| `capsule-rest` / `-expanded` / `-quick` / `-timeline` | 胶囊四态 | 32/72/104/210 | 6–16（按 h×0.3） | 12 @16 | 0.5 | 0 |
| `palette-frame` | 命令面板框（672 宽） | 动态 | 8–14 | 10 | 0.5 | 1 |
| `toast` | 底部提示（约 300 宽） | 动态 | 6–10 | 8 | 0.5 | 2 |
| `overlay-panel` | 队列 760 / 那一天 380 / 特效 360 | 动态 | 8–14 | 10 | 0.5 | 2 |
| `round-button` | 墙圆钮 40–48 | 固定 | 6–8 | 6 | 1 | 3 |
| `seam-bar` | 二级信息条（宽随墙） | 动态 | 8–12 | 8 | 0.35 | 3 |
| `panel-header` | 右侧面板只做头部（可选） | 动态 | 6–10 | 8 | 0.5 | 4 |

`resolveGlassMaterial(preset, settings)`：`enabled=false` → off；`warp/tint/blur` 直接来自 store；`strength = strengthAtMaxBevel × bevel / bevelRange[1] × settings.strength/50`（沿用胶囊现在的公式，保证开关一调所有面板一起变）。

### 2.3 位移图缓存（`displacementCache.ts`）

- key：`` `${version}|${w}x${h}|r${radius}|b${bevel}|w${warp}|s${mapScale}` ``（**strength / blur / soften 不进 key**：它们只进滤镜，不影响位移图）。
- `version` 常量，几何算法一改就 +1（等于一次性作废旧图）。
- 存储：`Map<key, { dataUrl, px }>` + **像素预算 LRU**（`MAX_MAP_PIXELS = 4_000_000`，约等于 0.5× 的 640×104 存 120 张，实际用不到）；超预算按最久未用淘汰。选像素而不是张数，是因为时间轴那张比胶囊那张大一个量级。
- 同步构建（`OffscreenCanvas` 编码），**只允许在 `useLayoutEffect` 里调**；命中缓存时不计时。
- dev 导出 `__glassCacheStats()`（hits/misses/px），配合探针页看。

### 2.4 预算与并发

- 同一时刻建议 **≤2 块玻璃**（胶囊常驻，其他浮层最多一块）。`GlassSurface` 用模块级活跃计数 + `priority`：超过 2 时，优先级最低的那块自动 `off`（回退到它自己的 blur），并在 dev 打一行提示。
- 大面板（`maxWidth` 超出、或 `palette-frame` 在 1280 宽窗口下）自动降 `mapScale` 到 0.35–0.4；仍超就 `off`。
- 窗口缩放期间（140 ms 去抖窗口内）沿用旧图拉伸，不重建（观感可接受；胶囊已验证）。

## 三、迁移步骤（每一刀都能独立回滚）

**S0 抽件（0.5 天，零视觉变化）**
`git mv` 位移算法到 `src/components/glass/`；新增 `displacementCache` 并让胶囊接上；抽出 `GlassFilterDefs`（result 名用 `` `${id}-map` ``，不再写死 `capsule-map`）；新增 `GlassSurface`，把 `CapsuleGlass` 改成它的消费者（保留 `CAPSULE_GLASS_PROFILES` 作为预设来源，行为不变）。
验收：胶囊四态 + 开关 + 日夜截图与改前一致（像素差 <1%，形变路径不变）；`test/unit/floating-player/glassDisplacement.test.ts` 全过 + 新增缓存单测。

**S1 命令面板框（0.5 天）**
`src/components/command-palette/CommandPaletteCapsuleFrame.tsx` 的 `max-w-2xl` 面板容器换成 `GlassSurface preset="palette-frame"`；外层遮罩不动。注意面板里已经有 `backdrop` 相关样式，换成内联后删旧 CSS。

**S2 toast（0.25 天）**
`src/components/app/dialogs/StatusToast.tsx` 根节点；它现在有一套自带的玻璃变量，保留配色变量、只把 `backdrop-filter` 交给 GlassSurface。

**S3 三块浮层（0.75 天）**
`queuePanel.css`（`.qp`）、`historyDayPanel.css`（`.hdp`）、`effectsPanel.css`（`.effects-panel`）：把 `backdrop-filter` 行删掉，根节点换成 `GlassSurface preset="overlay-panel"`。

**S4 圆钮（0.5 天）**
`WallToolsButton`（48）、定位钮（40）、`WallBackButton`（40）：`radius: 'half-height'`，`mapScale 1`（小图不必降采样）。

**S5 二级信息条（0.5 天）**
`middleBar.css` 的 `.mb-seam-glass`：宽随窗口，所以走 `mapScale 0.35` + 去抖；它是 `pointer-events: none` 的纯装饰层，最安全。

**S6 右侧面板头部（0.5 天，可选）**
只给 `.panel` 的 header 上玻璃，整面不做。

合计 **3–3.5 天**（S0 必做，S1–S3 是主要收益，S4–S6 是点睛）。

## 四、验收

1. **回归**：S0 之后胶囊在四态、日夜、开关、形变上的截图与改前一致。
2. **缓存**：同一尺寸第二次挂载走缓存（探针读数 miss→hit）；窗口来回缩 20 次，缓存像素不超预算、不持续增长；切四态不重建不移除旧图（命中对应尺寸）。
3. **兜底**：DevTools 里把 `CSS.supports` 改成 false（或 mock `glassSupport`）后，所有面板回到各自原来的 blur，无报错、无空 filter。
4. **预算**：同时开胶囊 + 命令面板，第三块浮层出现时自动回退（dev 日志可见）。
5. **性能**：每块玻璃的帧时 p95 增量 ≤2 ms（1440×900，60 Hz 报数）；两块同时开 p95 仍 ≤ 20 ms 预算。
6. **纪律**：只动白名单文件（`src/components/glass/**`、`capsule/**`、`command-palette/CommandPaletteCapsuleFrame.tsx`、三块浮层的组件+CSS、`wall/**` 三个钮、`middleBar.css`、`appearanceDestinations.mjs` 如需新增登记）；不跑全量 e2e / gate --full。

## 五、风险

- **嵌套**：玻璃容器内不得再有 `backdrop-filter`（Chrome 直接不渲染）。胶囊里的徽标/槽位按钮已经遵守；S1–S3 里如果面板内部有 chip 类玻璃层，要先降级成半透明底。
- **`feImage` 的 data URL 内存**：所以用像素预算，不用张数。
- **滤镜 id 冲突**：`useId` 清洗后用 `` `glass-${id}` ``；服务端渲染不需要（Electron 无 SSR）。
- **多块玻璃同时重建**：换窗口尺寸时会连续触发重建；缓存 + 去抖 + off 兜底三层已经够，若仍有卡顿，把重建排进 `requestIdleCallback` 并在等待期间保持旧图。
- **`backdrop-filter` 与 `border-radius`**：Chromium 会按 border-radius 裁剪 backdrop 区域，但**不会**裁剪 CSS `box-shadow`；S4 圆钮要确认边框高光仍走自己的 CSS。
