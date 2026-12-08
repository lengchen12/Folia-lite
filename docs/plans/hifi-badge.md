# HiFi 小牌子：定宽改造与全形态盘点

状态：**§八 取代 §二 / §四 / §五 的形态**（2026-11-19，用户拍板：去掉「HiFi」二字、换成一枚专用图标、专用色表、金色只给独占直连，Web 引擎同样画一图标两槽位）。§一、§三 的数据口径与 §六、§七 的结论仍然有效。

相关代码：`src/components/hifi/HifiBadge.tsx`、`hifiSignalText.ts` 的 `formatBadgeToken`、`hifiBadgeIcons.ts`、`src/components/hifi/hifiBadgeGlyphs.tsx`。

## 一、为什么要改

原来牌子上写完整句子（`HiFi · 原生直通 · 48 kHz / 24 bit`），并且按所在那一行（`@container`）的宽度在三档文案之间切换。真实测过的宽度（10px 字号，dev 实例 9333，探针 `tmp-badge-width.cjs`）：

| 文案 | 宽度 |
|---|---|
| `HiFi` | 31.7 px |
| `HiFi · 原生直通` | 82.1 px |
| `HiFi · 原生直通 · 48 kHz / 24 bit` | 166.8 px |
| `HiFi · 原生直通 · 44.1 kHz / 24 bit` | 175.8 px |
| `HiFi · 原生直通 · 48 kHz / 32 bit 浮点` | 189.8 px |
| `HiFi · 原生直通 · 705.6 kHz / 32 bit 浮点` | **205 px** |
| `HiFi · 已转换 · 48 kHz / 32 bit 浮点` | 179.8 px |
| `HiFi · 原生 DSD · DSD256` | 137.6 px |

也就是说同一块牌子会在 **31.7–205 px** 之间变（排序 173 px）。它和进度条同一行、在进度条右边，所以每次状态变化（起播、切歌、共享↔独占、拖动跳转）都会把进度条挤一下——用户读成「卡顿」。

## 二、现在的形态

**一个结论图标 + 一段定长 token，宽度固定 104×20 px。**

- 尺寸：`h-5 w-[6.5rem]` = 高 20、宽 104；内部 icon 12 + 间距 4 + 文本槽 76 + 内边距 6×2。
- 完整句子（判决 + 格式）放在 `title` 与 `aria-label`（读屏软件听到的仍是全称，例如「HiFi · 原生直通 · 48 kHz / 24 bit。查看信号链路」）。
- 判决不再写成文字：靠图标 + 颜色表达（强调色 = 数值没变、次要色 = 改过或有疑点）。
- 不再有 `@container` 三档文案，也不再有「窄了就缩成 chip」的行为（`shrink-0` + 定宽）。
- 供测试与设计师定位的 DOM 契约（不要删）：
  - `[data-hifi-verdict]`：`bit-perfect` / `dop` / `rate-passthrough` / `converted` / `shared-mixer` / `unknown` / `pending`
  - `[data-hifi-tone]`：`accent` / `muted`
  - `[data-hifi-token]`：牌子上的那段文本本身
  - `[data-hifi-pending]`：仅在「已恢复、mpv 还没载入」时存在（空字符串）

## 三、token 规则

四语同一套字符（数字与 `k` 不随语言变），保证宽度可控：

| 情况 | token | 说明 |
|---|---|---|
| 96 kHz / 24 bit | `96k/24` | 速率取输出级，位深取源文件 |
| 44.1 kHz / 16 bit | `44.1k/16` | |
| 705.6 kHz 源 | `705.6k/24` | 最长的一档 |
| 输出为 32-bit 浮点且改过数据 | `48k/32f` | 只在判决是 `converted` 时取输出级位深 |
| DoP（DSD over PCM） | `DSD64` / `DSD256` | 44.1k 与 48k 两族都按倍数叫 |
| 已恢复、还没载入 | `—` | 配 pending 图标 |
| 什么都读不出 | `—` | 不猜 |

实现：`formatBadgeToken(path, { deferred })`。与 `formatBadgeFormat`（完整句子）共用同一套取数口径，只是去掉空格与单位。

## 四、全形态盘点（四种语言 × 判决 × 边缘情况）

牌子在**非 HiFi 路线**时不渲染；下面都是「HiFi 路线 + 有当前曲目」时可能出现的形态。

| # | 状态 | 图标 | 颜色 | token | 完整说法（title/aria） |
|---|---|---|---|---|---|
| 1 | 原生直通（逐位一致） | 对勾徽章 | 强调 | `96k/24` 等 | `HiFi · 原生直通 · 96 kHz / 24 bit` |
| 2 | 原生 DSD（DoP，win32/mac） | 对勾徽章 | 强调 | `DSD64` / `DSD256` | `HiFi · 原生 DSD · DSD64` |
| 3 | 采样率直通（Linux/PipeWire 报了一致速率） | 提示圈 | 强调；任一项检查没过转次要色 | 同 1 | `HiFi · 采样率直通 · …` |
| 4 | 已转换（重采样 / 声道 / 位深 / 音量…） | 警告三角 | 次要 | `48k/32f` 等 | `HiFi · 已转换 · 48 kHz / 32 bit 浮点` |
| 5 | 已转换但只做了数值不变的格式转换（float↔int） | 提示圈 | 次要 | 同 4 | `HiFi · 已转换 · …` |
| 6 | 系统混音（共享输出 / 虚拟设备） | 合并箭头 | 次要 | `44.1k/16` 等 | `HiFi · 系统混音 · 44.1 kHz / 16 bit` |
| 7 | 未确认（引擎状态与这首对不上、刚切歌） | 问号圈 | 次要 | 有源数据就写，没有就 `—` | `HiFi · 未确认` |
| 8 | 已恢复、未载入（`loadState: 'deferred'`） | 虚线空圈（pending） | 次要 | `—` | `HiFi`（不编造判决） |
| 9 | 控件被禁用（播放中禁止跳转等） | 同当前状态 | 半透明 45% | 同当前状态 | 同当前状态 |

边缘情况（都已覆盖）：

- **四种语言**：token 不本地化，所以切 en / zh-CN / vi / in 时牌子宽度不变；完整句子随语言变长，但只进 `title`/`aria-label`，不影响布局。
- **日间 / 夜间**：只换底色与文字色的浓度（`TONE_CLASS`），尺寸不变。
- **共享↔独占切换**（见 [hifi-exclusive-seek.md](hifi-exclusive-seek.md)）：切换瞬间会从 `bit-perfect`/`dop` 变成 `converted`/`shared-mixer`，现在牌子尺寸不动，只有图标与 token 变。
- **换歌**：换歌瞬间可能短暂进入「未确认」，随后落到新曲目的判决；尺寸同样不动。
- **超长 token**：`705.6k/32f` 这类会被文本槽裁切（`overflow-hidden` + `whitespace-nowrap`），不会换行、不会把牌子撑宽；当前实测最长的实际 token 未触发裁切。
- **没有 HiFi**（Web 路线）：不渲染，进度行里不占位。
- **暂停中跳转**：牌子照实显示（暂停不改变输出格式），不要另做「暂停态」形态。

## 五、给设计师

要做的是**八枚 16×16 图标**，替换现在临时用的 lucide 图标。规则：

1. 尺寸与网格：`viewBox="0 0 16 16"`，内容落在 1–15 px 内（留 1 px 光边），视觉重心居中。
2. 只描边：`fill="none"`、`stroke="currentColor"`、`stroke-width="1.5"`、`stroke-linecap="round"`、`stroke-linejoin="round"`；**不要写死颜色**，颜色由外层按钮的 `text-*` 决定。
3. 交付 8 个文件，命名即语义：

| 文件 | 语义 | 现在的临时图标 | 建议 |
|---|---|---|---|
| `bit-perfect.svg` | 逐位一致 | 对勾徽章 | 盾牌对勾 / 双环对勾，与「采样率直通」要一眼区分 |
| `dop.svg` | 原生 DSD（DoP） | 对勾徽章 | 在 `bit-perfect` 基础上加 DSD 记号（如叠一个 1-bit 方波） |
| `rate-passthrough.svg` | 采样率一致、未验证逐位 | 提示圈 | `i` 形或「＝」形，**不能**用对勾 |
| `converted.svg` | 有损转换（重采样/位深/音量） | 警告三角 | 保持可识别为「警告」 |
| `converted-value-preserving.svg` | 只换了数值表示，数值未丢 | 提示圈 | 与上一枚同族、少一点警示感 |
| `shared-mixer.svg` | 经系统混音器 | 合并箭头 | 三条线汇一条 |
| `unknown.svg` | 未确认 | 问号圈 | |
| `pending.svg` | 还没载入（占位） | 虚线空圈 | 更「空」、更弱，不要像「未知」 |

4. 单色、线性、无填充；不要内阴影、渐变、投影——牌子上只有 12×12 px 的显示尺寸。
5. 放置：`src/assets/hifi/badge/<name>.svg`。
6. 接线（我来做，设计师不用管）：把 `src/components/hifi/hifiBadgeIcons.ts` 里的 lucide 导入换成 SVG 导入即可，组件不用改：

```ts
import bitPerfect from '../../assets/hifi/badge/bit-perfect.svg';
export const HIFI_BADGE_ICONS: Record<HifiSignalVerdict, LucideIcon> = {
    'bit-perfect': bitPerfect,
    …
};
```

7. 验收（我会量）：八个状态在牌子上都不糊、不裁切；宽度恒定 104 px；强调/次要两种颜色下都够对比度；1× 与 1.5× DPR 下都清楚。

## 六、验收与复测

- 单测：`test/unit/hifi/hifiPlayerSurfaces.test.ts`（"keeps one fixed width…" 等）、`test/unit/hifi/hifiSignalText.test.ts`（"the badge token" 四条）。
- 实机：dev 实例起 `http://localhost:3000/badge-preview.html`（临时页面，已在提交前删除；需要时用 `git show` 取回或按本文档重建），跑 `D:\Code Env\Dev\folia-probes\tmp-badge-preview.cjs 9333`，五个状态实测 **全部 104×20 px、无 CLIPPED、token 正确**。
- 判定线：任何一个状态的宽度偏离 104 px、或出现换行/裁切、或 `title` 丢了完整句子，都算没通过。

## 七、试过但不采用

- 保留三档文案只调断点：宽度仍在 31.7–205 px 之间跳，问题没解。
- 用 `min-width` 撑开、内容居中：牌子的背景块仍会随内容变宽（视觉上照样跳），只是跳得少一点。
- 把判决写成短词（`直通` / `已转换`）：四种语言长度差异大（`Bit-perfect` / `Nguyên bản` / `Asli`），仍会跳。

## 八、统一方案：一图标 + 两定长槽（2026-11-19 拍板）

用户决定（原话要点）：去掉「HiFi」两个字符串；不同状态用**不同颜色**渲染，但**不沿用专辑封面的强调色逻辑**，另立一张专用色表；最优状态（独占直连）用金色，参考 Hi-Res Audio 那枚经典金标；**弱化**原生直通、原生 DSD 等状态之间的明显区别（不再出现警示三角）；Web 引擎同样改成「一图标 + 两槽位」。

### 8.1 形状

```
[ icon 14 ][ 速率槽 38 ][ 位深槽 22 ]     高 20，圆角 6，内边距 6，槽内右对齐
                 ← 94 px →
```

- 一块牌子恒为 **94 × 20 px**（比现在的 108 更窄，且算式对得上：6 + 14 + 4 + 38 + 3 + 22 + 6 = 93，余 1 px 给字距）。
- token 用等宽字体（`ui-monospace`）与 `tabular-nums`，两位槽各自右对齐，所以 `48k/24` → `705.6k/32f` 只在槽内变化，牌子本身不动。
- 字号 10px、行高 1；图标 14 × 14，画在 16×16 网格上（`stroke-width: 1.5`、`fill: none`、`stroke: currentColor`）。
- 全文判决（如「原生直通 · 48 kHz / 24 bit」）仍只进 `title` 与 `aria-label`，不上牌面。

### 8.2 专用色表（不读专辑封面的 `--text-accent`）

| 色阶 | 夜间 | 日间 | 底色（同色 alpha） | 用在哪 |
|---|---|---|---|---|
| `gold` | `#d9b95f` | `#8a6a12` | 13% / 24% | 独占直连这一族：`bit-perfect`、`dop` |
| `steel` | `#a3bccb` | `#4b6877` | 13% / 13% | `rate-passthrough`（采样率一致、未验证逐位） |
| `grey` | `#9a9ca4` | `#5f616a` | 12% / 11% | `converted`、`converted-value-preserving` |
| `slate` | `#97a6bc` | `#4d6078` | 12% / 11% | `shared-mixer`（系统混音） |
| `faint` | `#71737b` | `#8b8d95` | 9% / 10% | `unknown`、`pending`、`external` |
| `web` | `#8cb6d6` | `#3b6b8c` | 13% / 13% | Web 引擎两种形态 |

- 金色额外加一道 `inset 0 0 0 1px`（夜间 40% alpha / 日间 40%），这是「金标」的识别点；其他色阶只有底色、没有描边，所以一眼看过去只有「独占直连」是「被框起来的」。
- 实现落地为 `src/components/hifi/hifiBadgeTone.ts` 里的 `HIFI_BADGE_TONE_CLASS: Record<HifiBadgeTone, { day: string; night: string }>`（Tailwind 任意值写法，例如 `text-[#d9b95f] bg-[rgba(217,185,95,.13)]`），**不新增全局 CSS 变量**，避免主题层扩散。

### 8.3 状态矩阵（11 行 = 8 个 HiFi 判决 + Web + 外部）

| # | 状态 | 基形 | 记号 | 色阶 | 速率槽 | 位深槽 |
|---|---|---|---|---|---|---|
| 1 | 原生直连 `bit-perfect` | 盾牌 | 对勾 | **gold** | 输出速率 | 源位深 |
| 2 | 原生 DSD `dop` | 盾牌 | 1-bit 三点 | **gold** | `DSD64/128/256/512` | `1bit` |
| 3 | 采样率直通 `rate-passthrough` | 盾牌 | 双横线（＝） | steel | 输出速率 | 源位深 |
| 4 | 已转换 `converted` | 盾牌 | 单斜线 | grey | 输出速率 | 输出位深（`32f` 等） |
| 5 | 已转换但数值不变 `converted-value-preserving` | 盾牌 | 双横线 | grey | 输出速率 | 输出位深 |
| 6 | 系统混音 `shared-mixer` | 盾牌 | 三点一排 | slate | 输出速率 | 输出位深 |
| 7 | 未确认 `unknown` | 盾牌 | 单斜线 | faint | 有源数据就写 | 有就写，否则 `—` |
| 8 | 已恢复未载入 `pending` | 盾牌（虚线） | 无 | faint | `—` | `—` |
| 9 | Web 引擎 | 圆角播放窗 | 无 | web | `AudioContext.sampleRate` | `32f` |
| 10 | Web + 转码副本 | 圆角播放窗 | 双箭头 | web | 同上 | `32f` |
| 11 | 外部播放器接管 | 出框箭头 | 无 | faint | `—` | `—` |

要点：

- **只有 4 个记号**（对勾 / 三点 / 双横线 / 斜线）+ 1 个虚线态；不再有警示三角、问号圈、合并箭头三种「形状差别很大」的写法 —— 这是「弱化区别」的落法：形状只在同一枚盾牌里换笔画，差异交给颜色浓淡。
- 金色只有第 1、2 行。`converted` 与 `shared-mixer` 都是灰/蓝灰，不刺眼但一对比就知道「不是原生」。
- 第 4 与第 5 行**颜色相同**，只差记号（斜线 = 有损、双横线 = 数值不变），这样面板不会因为「只换了 float 表示」而亮起一块看起来像警告的牌子。

### 8.4 两个槽的数据口径

| 槽 | HiFi 路线 | Web 路线 | 外部播放器 |
|---|---|---|---|
| 速率 | 输出的实际采样率（`audioOutParams.sampleRate`，`formatRateToken`：`44.1k` / `48k` / `705.6k`） | `AudioContext.sampleRate`（Chromium 混音率，一般是 48k） | `—` |
| 位深 | `bit-perfect`/`dop`/`rate-passthrough` 取**源**位深；`converted`/`shared-mixer` 取**输出**位深（`16` / `24` / `32f`） | `32f`（Web Audio 一律 float32） | `—` |

- 修正现状的一个矛盾：现在 `shared-mixer` 的位深取**源**文件位深（`48k/16`），而实际送到声卡的是 32f 混音 —— 本次统一为「输出级」，与判决语义一致。
- DoP 的第二槽写 `1bit`（不是 `—`）：DSD 的信息量就在「1 bit 原始采样」这件事上，写出来比留白更有意义；牌子仍固定 94 px，因为 `1bit` 只占 4 字符。
- `pending` 与 `external` 两槽都写 `—`（不猜）。

### 8.5 Web 与外部播放器也要画

- 现状：`src/components/FloatingPlayerControls.tsx:1413` 只在 `isHifiRoute` 时套 `HifiProgressRow`，Web 路线直接是裸进度条。本次改成三种路线都画牌子（Web/外部用上面的色阶），进度条可用宽度相应减少 94 + 8 px，仍在 `min(90vw, 1440px)` 的胶囊里放得下。
- Web 路线不再需要新数据源：`AudioContext.sampleRate` 与 `32f` 常量都能从 `useWebAudioSignal`（或新建的 `useSignalBadgeView()`）拿到；转码副本判定沿用 `hifi.web.transcodeLabel` 的 `transcoded` 分支。
- 外部播放器（`playbackRoute === 'external'`，本机来电/其它播放器接管）用 `faint` + 出框箭头，槽位 `—`，title 说明「外部播放器接管，参数不在我们手里」。

### 8.6 无障碍与 DOM 契约（测试依赖，不要删）

- 保留：`[data-hifi-verdict]`（判决或 `web`/`web-transcoded`/`external`）、`[data-hifi-pending]`（仅 pending 时存在）、`[data-hifi-badge]`（牌子根）。
- 变化：`[data-hifi-tone]` 的值从 `accent`/`muted` 改为 `gold`/`steel`/`grey`/`slate`/`faint`/`web`；`[data-hifi-token]` 拆成 `[data-hifi-rate]` 与 `[data-hifi-depth]`（旧的 `data-hifi-token` 保留一版做兼容，值等于 `rate + '/' + depth`，下一轮删）。
- `title` / `aria-label` 继续用 `formatHifiBadge()` 的完整句（「HiFi · 原生直通 · 96 kHz / 24 bit。查看信号链路」）；Web 与外部各补一句（「Web 引擎 · 转码副本。Chromium 混音，48 kHz float32」）。读屏用户听到的仍比牌面多。

### 8.7 实现清单（给代码会话，约 1 天）

1. `src/components/hifi/hifiBadgeTone.ts`（新）：色阶 → Tailwind 类的表，`toneForVerdict(verdict, { deferred })` 把判决映射到 6 个色阶。
2. `src/components/hifi/hifiBadgeGlyphs.tsx`：按 §8.3 换成 4 个记号 + 3 个基形（盾牌 / 圆角窗 / 出框箭头），每枚仍是 16×16、`stroke-width: 1.5`、`currentColor`；保留 `hifiBadgeIcons.ts` 的判决 → 字形映射。
3. `src/components/hifi/HifiBadge.tsx`：删 `CHIP_LABEL_CLASS` 与「HiFi」文本；牌子改成 `h-[20px] w-[94px] px-[6px]`，两个槽 `w-[38px]` / `w-[22px]` 右对齐；`data-hifi-rate` / `data-hifi-depth`。
4. `src/components/hifi/hifiSignalText.ts`：`formatBadgeToken` 拆成 `formatBadgeRate(path)` 与 `formatBadgeDepth(path, verdict)`，按 §8.4 口径（`shared-mixer` 改取输出位深）；旧 `formatBadgeToken` 保留成 `rate + '/' + depth` 的薄包装，供现有调用点过渡。
5. 新增 `useSignalBadgeView()`（`src/components/hifi/useSignalBadgeView.ts`）：返回 `{ kind: 'hifi' | 'web' | 'web-transcoded' | 'external', rate, depth, titleKey }`，内部读 `useHifiSignalPath()` / `useWebAudioSignal()` / `useIsExternalPlayerRoute()`。
6. `src/components/FloatingPlayerControls.tsx`：把 `isHifiRoute ? <HifiProgressRow>{bar}</HifiProgressRow> : bar` 换成「三种路线都套 `<SignalProgressRow>`」；`HifiBadge.tsx` 更名为 `SignalBadge.tsx`（保留旧名 re-export 一版）。
7. 单测：`test/unit/hifi/hifiPlayerSurfaces.test.ts` 定宽断言改 94×20、两槽断言、`data-hifi-tone` 新值；`test/unit/hifi/hifiSignalText.test.ts` 补 `formatBadgeRate/Depth`（含 `shared-mixer` 取输出位深、DoP `1bit`）；新增 `test/unit/hifi/useSignalBadgeView.test.ts`（三种路线 + 转码副本）。
8. 文案：四语补 `hifi.badge.external` 与 `hifi.badge.webTranscoded` 的完整句（只进 title/aria）。

### 8.8 验收

- 一块牌子恒 94×20；11 种状态逐一切换时进度条宽度不变（`test/component` 里断言 `getBoundingClientRect().width === 94`）。
- 金色只出现在第 1、2 行；日间主题下 `gold` 与底色对比 ≥ 4.5:1（截图像素取样）。
- Web 路线也画牌子，且 `AudioContext.sampleRate` 变化时速率槽跟着变、牌子不动。
- `title` 在 11 种状态下都有完整句；`aria-label` 读得出「原生直连 / 已转换 / 系统混音 / Web 引擎」。

### 8.9 待用户确认（两处，都是口味问题）

1. **金色浓度**：夜间 `#d9b95f`（偏哑光金，接近 Hi-Res 贴纸）/ `#e8c96a`（更亮、更「奖章」）。日间都是 `#8a6a12`。
2. **Web 路线是否也显示两块参数槽**：按 §8.4 会显示 `48k / 32f`（真实但会让人觉得「怎么才 32f」）；另一选择是 Web 只显示图标 + `— —`，把格式留给信号链路面板。

预览：本地 `design/hifi-badge/badge-preview.html`（夜间/日间两块、11 行状态、末尾一条模拟胶囊条），截图 `design/hifi-badge/badge-preview.png`；六枚基形 SVG 在 `design/hifi-badge/glyphs/`。`design/` 不入库，实现时以本文档 §8.3 的路径为准。

## 九、第二轮：图标族与三槽全集（2026-11-19）

用户第二轮意见：第一槽不要金盾，改成 HiFi 徽标（没有就画一个），并按 HiFi 一族的情况做变体；Web 引擎用 Chrome 图标并做变体；外部播放器沿用现在的；第二、三槽分别只看到 `48k`/`DSD256` 与 `1bit`/`24`/`32f`，要求盘点全部可能值；并问「再加一个槽位显示音频格式有没有意义」。

### 9.1 第一槽：图标族

**HiFi：自绘 H 徽标。** 两根竖线恒不动（家族识别），只换中间那一段横杠 —— 这是「弱化状态区别」的结构性做法：七个状态的外轮廓完全一样，差异只在笔画与颜色。

| 状态 | 横杠画法 | 色阶 | 语义 |
|---|---|---|---|
| `bit-perfect` | 双峰波形 `q1.55 -2.5 3.1 0 t3.1 0` | gold | 每个采样原样通过 |
| `dop` | 三个 1-bit 点（`stroke-width 2.2`） | gold | DSD 原始比特流 |
| `rate-passthrough` | 两条短横线 | steel | 采样率一致、逐位未验证 |
| `converted` | 一条斜线 | grey | 有损转换（重采样/格式/声道/DSD→PCM/音量） |
| `converted-value-preserving` | 两条短横线 + 灰阶（与上一行同色，仅记号不同） | grey | 只换了数值表示 |
| `shared-mixer` | 人字汇入（两笔向下汇聚） | slate | 汇进系统混音 |
| `unknown` | 单个点 | faint | 未确认 |
| `pending` | 无横杠，整体虚线 | faint | 恢复出来、还没载入 |

**Web：Chromium 三轮辐徽标。** 三段圆弧用 Chromium 原色（红 `#ea4335` / 黄 `#fbbc05` / 绿 `#34a853` / 蓝 `#4285f4`）+ 蓝色中心圆与 0.9px 白环；这是牌面上**唯一允许出现彩色**的地方，因此「现在走的是 Chromium」一眼可辨，不靠文字。变体：

| 状态 | 画法 | 语义 |
|---|---|---|
| `web` | 全彩 | Chromium 自己解码，走系统混音 |
| `web-transcoded` | 三段弧降为 55% 不透明度（不加额外记号） | HiFi 回落后播的是 16 bit 转码副本 |
| `web-unreadable` | 同上 + 两槽 `—` | 还没拿到 `AudioContext.sampleRate` |

**外部播放器：沿用现有出框箭头**（`faint` 色阶），两槽 `—`。

### 9.2 第二槽：速率全集（20 种可见值）

- PCM（取输出级真实速率，`formatRateToken` 四舍五入到 0.1k）：`8k`、`11.025k`、`16k`、`22.05k`、`32k`、`44.1k`、`48k`、`88.2k`、`96k`、`176.4k`、`192k`、`352.8k`、`384k`、`705.6k`、`768k`。
- DSD（仅 `dop` 判决，按 44.1k/48k 两族倍数）：`DSD64`、`DSD128`、`DSD256`、`DSD512`、`DSD1024`。
- 最长两档：`DSD1024`（7 字符）与 `705.6k`（6 字符）⇒ 槽宽给 **40px**（10px 等宽字体下 7 字符约 42px，留 1px 光边靠 `letter-spacing: -0.02em` 收进 40）。
- `unknown`/`pending`/`external` 写 `—`。

### 9.3 第三槽：位深全集（8 种可见值）

| 值 | 来源 | 出现条件 |
|---|---|---|
| `16` / `24` / `32` | 源文件位深（music-metadata） | `bit-perfect`、`rate-passthrough`、`dop` 以外的直连家族 |
| `32f` | 输出采样格式 float（含 PipeWire `F32LE`） | `converted`（部分）、`shared-mixer`、Web 引擎 |
| `64f` | 输出采样格式 double / PipeWire `F64` | 同上，极少见 |
| `8` | 输出 s8/u8 | 极少见，保留解析 |
| `1bit` | DoP | `dop` |
| `—` | 读不出 | `unknown`、`pending`、`external`、`web-unreadable` |

规则：**直连家族取源文件位深，转换/混音取输出位深**；读不出就 `—`，绝不把 mpv 的 `s32` 解码容器当成 32 bit。槽宽 **26px**（`1bit` 四个字符约 24px）。

### 9.4 级别排序与分组

| 级别 | 组 | 成员 | 色阶 | 为什么在这个位置 |
|---|---|---|---|---|
| **L1** | 直连族 | `bit-perfect`、`dop` | gold + 1px 内描边 | 唯一满足「独占 + 源速率 + 整数直通 + 音量不介入」四条 |
| **L2** | 直通族 | `rate-passthrough` | steel | 拿得到独占、采样率也对，但滤波/音量/其它流未经确认 |
| **L3** | 转换族 | `converted`（重采样 / 采样格式 / 声道 / DSD→PCM / 软件音量，含「数值不变」） | grey | 数据已经改过，但仍在独占流里 |
| **L4** | 混音族 | `shared-mixer`（含蓝牙 A2DP、独占被占、端点降级） | slate | 出了独占，进入系统混音器 |
| **L5** | 未知族 | `unknown` | faint | 引擎状态与这首对不上 |
| **L6** | 占位族 | `pending` | faint + 虚线 | 恢复出来、还没载入 |
| **L7** | 其它引擎族 | `web`、`web-transcoded`、`web-unreadable` | web（Chromium 色） | 根本没走 mpv |
| **L8** | 外部族 | `external` | faint | 参数不在我们手里 |

### 9.5 每种情况的完整变体（真实可出现的组合）

| # | 状态 | 第二槽 | 第三槽 | 备注 |
|---|---|---|---|---|
| 1 | `bit-perfect` | 任一 PCM 速率 | `16`/`24`/`32` | 24/96 FLAC + 独占 USB DAC 是典型 |
| 2 | `dop` | `DSD64`…`DSD1024` | `1bit` | Windows + mpv ≥ 0.41 + 设备支持 DoP |
| 3 | `rate-passthrough` | 任一 PCM 速率 | `16`/`24`/`32` | 仅 Linux/PipeWire 有 `pipewire` 探测时出现 |
| 4 | `converted` · 重采样 | 输出速率（常 48k） | `32f` | 44.1k 源 → 48k 设备 |
| 5 | `converted` · 采样格式 | 输出速率 | `32f`/`16` | s32 → float，或 float → s16 |
| 6 | `converted` · 数值不变 | 输出速率 | `32f` | 只换了表示，数据未丢（记号与人字相同、色阶同灰） |
| 7 | `converted` · 声道映射 | 输出速率 | `24`/`32f` | 5.1 → 立体声 |
| 8 | `converted` · DSD→PCM | `176.4k`/`352.8k` 等 | `24`/`32f` | 设备不支持 DoP、或设置选了 `pcm` |
| 9 | `converted` · 软件音量 | 输出速率 | `32f` | 开了 `softwareVolume` ⇒ 独占也不再逐位 |
| 10 | `converted` · 滤波链 | 输出速率 | `24`/`32f` | 任何 DSP 滤镜生效 |
| 11 | `shared-mixer` · 独占被占 | `48k`（系统混音率） | `32f` | 别的程序拿着独占 |
| 12 | `shared-mixer` · 蓝牙 | `44.1k`/`48k` | `16`/`32f` | A2DP 永远不能直连，文案要说明 |
| 13 | `shared-mixer` · 端点降级 | `48k` | `32f` | under-run 风暴后退共享（见 hifi-exclusive-seek.md） |
| 14 | `unknown` | 已知就写，否则 `—` | 已知就写，否则 `—` | 刚切歌、或没有可比的两级格式 |
| 15 | `pending` | `—` | `—` | `loadState === 'deferred'` |
| 16 | `web` | `AudioContext.sampleRate`（常 `48k`） | `32f` | Chromium 解码 + 系统混音 |
| 17 | `web-transcoded` | `48k` | `16` | HiFi 回落时生成的副本 |
| 18 | `web-unreadable` | `—` | `—` | 还没拿到 AudioContext |
| 19 | `external` | `—` | `—` | 外部播放器接管 |

不会出现的组合（要守住，别让它长出来）：`dop` + 非 `1bit`；`bit-perfect` + `32f`/`64f`（浮点必然算转换）；`rate-passthrough` + `32f`；`shared-mixer` + 源位深（旧实现的矛盾，已修）。

### 9.6 第四槽（音频格式）值不值得

**结论：不值得占第四槽；建议只进 `title`/`aria-label`，最多在信号链路面板里常驻。**

理由：

1. **语义不同轴**：前三个槽都在回答「这一刻的链路发生了什么」（图标=结论、速率=输出级、位深=源或输出），格式（FLAC/ALAC/DSF/MP3）回答的是「这个文件是什么」——它是源侧属性，放进牌子会和「输出级」混读。
2. **和 Web 路线冲突**：Web 路线上真正在播的可能是 16 bit 转码副本，源格式写出来会误导（用户会问「我 FLAC 为什么标 MP3 味」）。
3. **宽度代价最大**：格式最短 `dsf`/`mp3`、最长 `alac`/`flac`（4 字符约 26px），牌子会从 102 涨到 ~132px；在 360px 窗口的紧凑胶囊里，进度行只剩一半。
4. **信息已经在别处**：歌曲信息、信号链路面板第二行（源）都有；牌子的价值是「一眼看结论」，不是「一眼看全部参数」。

如果确实想加，**唯一说得过去的做法**是「容器会影响 DoP 判断时」临时替换第二槽（例如 `dsf`/`dff` 在 `pending`/`unknown` 时显示），而不是新开一槽。

### 9.7 尺寸与槽宽（更新 §8.1）

```
[ icon 14 ][ 速率 40 ][ 位深 26 ]   高 20，圆角 6，内边距 6，槽内右对齐
                 ← 102 px →
```

6 + 14 + 4 + 40 + 3 + 26 + 6 = 99，实际给 102（多 3px 给字距与 DSD1024）。仍比现状 108 窄。

### 9.8 预览

`design/hifi-badge/badge-preview-2.html`（夜间：图标族 7+2+1 大图、14px 实机组合 19 行、速率/位深全集、L1–L8 排序；日间：同构对照），截图 `badge-preview-2.png`。`design/` 不入库。

## 十、第三轮：字标方案（HiFi 四个字母，靠笔重/虚实/附着物分级，2026-11-19）

用户第三轮意见：「HiFi 四个字母，用描边、填充、周边附着物等方式区分各个『高级到低级』场景」。据此把第一槽从「H 单字徽标」改成 **HiFi 字标**（四个字母，同一套笔画骨架）；Web 仍用 Chromium 三轮辐、外部播放器仍用出框箭头。

### 10.1 字标骨架

- 四个字母手工描边（不依赖字体，四语环境完全一致）：H 两竖 + 横杠；i = 竖 + 点；F = 竖 + 两横；i 同上。
- `viewBox="0 0 20 12"`，cap height 7.4（y 2.6 → 10），总宽约 15.4；`fill="none"`、`stroke="currentColor"`、`stroke-linejoin/linecap="round"`。
- 三档笔重：**实心 1.9**（最高级）/ **描边 1.05**（中间级）/ **虚线 1.05 + dasharray 1.9 1.5**（未知、未载入）。
- 附着物画在同一张 20×12 网格里：下缘导轨（y≈11.3）与右上角。

### 10.2 分级编码

| 级别 | 字标 | 附着物 | 色阶 | 读法 |
|---|---|---|---|---|
| L1 `bit-perfect` | **实心** | 无 | gold + 1px 金环 | 「金标贴纸」= 最高 |
| L1 `dop` | **实心** | 下缘三点 | gold + 1px 金环 | 三点 = 1-bit 原始流 |
| L2 `rate-passthrough` | 描边 | 下缘单短横 | steel | 一根横 = 只确认了速率 |
| L3 `converted` | 描边 | **斜线穿过字母** | grey | 划掉 = 数据被改过 |
| L3 `converted-value-preserving` | 描边 | 下缘双横 | grey | 双横 = 只换表示、数值没丢 |
| L4 `shared-mixer` | 描边 | 下缘人字 | slate | 人字 = 汇入混音 |
| L5 `unknown` | **虚线** | 无 | faint | 虚线 = 说不清 |
| L6 `pending` | **虚线** | 无 | faint | 更淡，再叠 `data-hifi-pending` |
| L7 `web` / `web-transcoded` | Chromium 三轮辐（全彩 / 50% 透明） | — | web | 牌面唯一彩色 |
| L8 `external` | 出框箭头 | — | faint | 参数不在我们手里 |

规则一句话：**实心 = 直连；描边 = 转过了但还在独占流；虚线 = 不确定；彩色 = 没走 mpv。**

### 10.3 尺寸（两版，待用户选）

| 版本 | 牌子 | 字标区 | 进度行高 | 1× 屏幕可读性 |
|---|---|---|---|---|
| **A** | 111 × 20 | 26 × 15 | 20（不变） | 字母当「图案」读，金标一眼可辨，字母本身偏糊 |
| **B** | 117 × 22 | 30 × 17 | 22（+2） | 字母清楚一档（`HıFı` 可辨），进度行高 +2 |

两版都比现状 108 宽，但仍是「定宽、永不跳」；B 多的 2px 落在胶囊进度行上，需要 `PlayerBottomBar` 的行高一起改。

### 10.4 与 §八/§九 的差异

- §八 的「盾牌轮廓 + 记号」作废，改成字标；色表、两槽口径、DOM 契约、Web/外部的处理全部沿用。
- §九 的「图标族 7 态」作废，改成 10.2 的「笔重 + 附着物」编码；速率/位深全集与 L1–L8 排序不变。
- 字标不再需要 6 枚独立图标文件，改成 1 个组件 + `mode`（solid/outline/dashed）与 `attachment` 两个参数，实现量更小。

### 10.5 预览

`design/hifi-badge/badge-preview-3.html`（大图 60×36 检查笔画、A 版 1× 实机 11 行、B 版 1× 实机 11 行、胶囊内两条），截图 `badge-preview-3.png`、`badge-real-1x.png`、`badge-ab-compare.png`。`design/` 不入库。

### 10.6 实现清单（更新 §8.7）

1. 新增 `src/components/hifi/HifiWordmark.tsx`：`viewBox="0 0 20 12"` 的四字母路径（`HIFI_LETTER_PATHS`）、`mode: 'solid' | 'outline' | 'dashed'`、`attachment?: 'dots' | 'dash' | 'slash' | 'equals' | 'merge'`，`stroke-width` 由 mode 决定。
2. `src/components/hifi/hifiBadgeTone.ts`：判决 → 色阶（沿用 §8.2），并补 `web` / `web-transcoded` / `external`。
3. `HifiBadge.tsx` → `SignalBadge.tsx`：字标区 26px（A）或 30px（B）、两槽 40/26、`data-hifi-tone` 新值、`data-hifi-rate` / `data-hifi-depth`。
4. 其余（Web/外部、槽位取数、单测、文案）同 §8.7 第 4–8 条。

## 十一、最终形态（2026-11-19 定稿）

上一版结论是「一枚印记 + 两格数字」；这一版按四轮意见把它们捏成更矮更窄的一枚牌子，并且**在悬浮播放器的所有形态里都画**（展开、快捷、收起一条、紧凑胶囊）。

### 11.1 结构

```
[ 26px 圆角方 ] Hi/Fi 两行等宽字标   +2px  96k    <- 上行：速率（10px / 字重 600）
                                        24     <- 下行：位深（9px / 字重 600 / 65% 不透明）
```

- 外边距左 3px、右 4px；总宽 **73px**（3 + 26 + 2 + 38 + 4），高 **30px**；右侧两行数字在剩余空间里居中。
- 宽度按最长文本定死（上行 DSD1024、下行 1bit），状态切换时整枚牌子不跳宽；短 token 不额外留白。
- 容器是**圆角方形**（边长 26、圆角约 0.3 边长）：字母块本身是方的，套方形容器才真正对得齐。
- 字标是一个**文本块**：两行等宽 Hi / Fi，各自以中线为基准（`textAnchor="middle"` + `dominantBaseline="central"`），行距与字距按大小成比例，所以容器换形状也能精确居中——不是用矩形去凑位置。实心时字母为挖孔，空心时为实心字母。

### 11.2 状态编码（只在形状 + 颜色 + 附着物三处变化，字号与布局不动）

| 状态 | 容器 | 颜色 | 附着物（压在右沿） |
|---|---|---|---|
| 直连 bit-perfect | 实心方 | gold | — |
| DoP | 实心方 | gold | 三点 |
| 速率直通 | 空心方 | green | 单横 |
| 有损转换 | 空心方 | steel | 斜线压过容器 |
| 数值不变转换 | 空心方 | steel | 双横 |
| 汇入系统混音 | 空心方 | slate | 双人字 |
| 未确认 / pending | 虚线方 | pale | 问号 / — |
| Web 引擎 | Chromium 三轮辐（全彩） | web | — |
| Web 转码副本 | 同上，整体 55% 不透明 | web | — |
| 外部播放器 | 方框 + 出框箭头 | purple | — |

色值走专用表 `src/components/hifi/hifiSignalTone.ts`，不跟随专辑封面的强调色：gold `#d9b95f`/`#8a6a12`、green `#79b98a`/`#3f7a4f`、steel `#9db6c9`/`#4a6473`、slate `#8f9fb5`/`#4b5c72`、pale `#8a8c93`/`#6b6d74`、web `#8ea6bb`/`#3b6b8c`、purple `#a98bc9`/`#6b4f8f`（夜/日）。底色是同 hue 的 10–12%，描边 20–22%。

### 11.3 代码

- `src/components/hifi/hifiSignalMark.tsx`：`SignalMark`（模式 + 附着物 + Chromium/外部两种专用字形）。
- `src/components/hifi/hifiSignalTone.ts`：色表与 `signalMarkForPath()` 映射。
- `src/components/hifi/hifiSignalText.ts`：`formatBadgeRate` / `formatBadgeDepth`（压缩值，最长 `DSD1024`、`768k`、`1bit`）。
- `src/components/hifi/HifiBadge.tsx`：`SignalBadge`（按路线选数据源：HiFi 走信号链、Web 走 `useWebAudioSignal`、外部走路线枚举）、`SignalProgressRow`（进度条 + 牌子，`HifiProgressRow` 为兼容别名）。
- 挂载点：展开态进度行、快捷态、收起态细条、紧凑胶囊进度行——四处都无条件渲染。

### 11.4 验收

1. 同一路线切歌，牌子宽度不变（73px），只有颜色/形状/数字变。
2. 直连是实心金；转码与混音不再用警示三角，靠颜色深浅与附着物区分。
3. Web 路线也有牌子（Chromium 三轮辐 + `—` + `32f`）。
4. 四种胶囊形态里位置一致：进度条右端、垂直居中、不与时间标签重叠。
5. `test/unit/hifi/hifiPlayerSurfaces.test.ts` 的定宽与状态断言全绿。