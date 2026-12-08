# 词起点起音细化（实验臂 F）

> 2026-12-03。逐字歌词准确度实验的第二条路：用人声轨的**起音（onset）**做「词起点候选」，
> 只吸起点、不动词序/行时间/词尾。模块 `src/utils/lyrics/wordOnsets.ts`，产品接线在
> `src/services/lyrics/wordTimingRun.ts`（`refineOnsets`，默认 **false**），实验臂 F 在
> `dev/align/wordref-cdp.mjs`。

## 0. 结论先说

1. **不进默认路径。** 离线参照集 8 首、4560 个匹配词：A（产品现路径）总 MAE **0.392 s**，
   F **0.391 s**——总误差持平；行内 MAE 0.445 → **0.439 s**（−6 ms，−1.3%）。
2. **行首反而被弄坏。** A 的行首 MAE 0.010 s（行首词被 `spreadStarts` 钉在行起点，是结构性零误差），
   F 把它放到 **0.042 s**，行首「≤50 ms」从 88.1% 掉到 61.4%。≈45% 的行首词被起音移离了行起点。
3. **原因不是阈值没调好，是误差不在 ±120 ms 内。** 匹配词里只有 44.6% 落在 ±200 ms 内，
   而吸附窗口是 ±120 ms；57% 的起点确实被移动（平均 |位移| 73 ms），但其中「变近」1436 个、
   「变远」1400 个，接近抛硬币。配对行内平均只赚 **+6.0 ms**（95% bootstrap CI 4.1–7.9 ms）——
   真实、可复现，但相对 0.44 s 的量级没有产品意义。
4. 真要继续，唯一值得试的变体是**跳过每行第一个词**（保住行首结构精度），预计行内同样只赚 6 ms
   左右；不解决「误差来自参照与产品分词边界不一致、且幅度常 >200 ms」这个根因。

## 1. 算法与阈值

`detectOnsets(samples, sampleRate, options)`，无依赖、纯函数：

| 项 | 取值 |
| --- | --- |
| 帧长 / 跳距 | `frameMs = 20` / `hopMs = 5`（可传 `OnsetOptions` 覆盖） |
| 窗 / FFT | Hann 窗，自实现 radix-2 迭代 FFT，**1024 点**（44.1 kHz 下 23 ms，零填充到帧长以上） |
| 逐帧特征 | 幅度谱；**spectral flux** 只累加正向差分 `max(0, mag[bin] − prevMag[bin])`；另算帧 RMS |
| 归一化 | flux ÷（±0.25 s 局部中位数 × 1.5 + eps），即 `strength = flux / (median * 1.5 + eps)` |
| 候选 | 局部极大 且 `strength >= 1` 且 `rms > 0.2 × 全曲帧 RMS 中位数`（噪声底） |
| 时间 | 帧中心秒数；`hopMs = 5` 保证 100 ms 内两个相邻起音都留得住 |

`refineWordStarts(words, onsets, lineStart, lineEnd, options)`，默认 `searchMs = 120`、
`minShiftMs = 20`、`minGapMs = 30`：

- 只改 `startTime`，**`endTime` 一律不动，文本/顺序一律不动**；
- 每个词（含行首词）在 `[旧起点 −120 ms, 旧起点 +120 ms]` 内取 `strength` 最大的起音；
  `|新 − 旧| < 20 ms` 不动；
- 新值必须 `>= 已修正的前一词起点 + 30 ms`、`<= 该词 endTime − 30 ms`、且在 `[lineStart, lineEnd]` 内，
  否则退回原值；顺序处理保证单调、绝不交叉；
- 无起音时返回逐项相等的副本（`moved = 0`）。

单测：`test/unit/lyrics/wordOnsets.test.ts` 共 10 条（合成 44.1 kHz click、噪声不产起音、
100 ms 内双起音、吸附、`minShiftMs`、顺序约束、行边界/词尾约束、空输入、无起音零改动）。

## 2. 产品接线（默认关闭）

- `WordTimingOptions.refineOnsets?: boolean`，默认 `false`；注释写明「实验臂，未经对照前不进默认路径」。
- 只有为真时才留人声 PCM：`runLineAlignment` 的 `LineAlignmentOptions.onVocals` 在重采样到 16 kHz
  之前把 44.1 kHz 人声整轨交出来，**复用本次分离结果，不二次跑 Demucs**。
- 细化发生在覆盖率检查通过之后、写 `.fia` 之前：逐行调 `refineWordStarts`，任何异常/无起音
  都静默退回未细化结果，不让整首失败。
- 不开时行为与之前逐位一致（不分配 PCM、不导入起音路径），无 UI、无偏好键、无 i18n。

## 3. 实验臂 F

### 3.1 口径

与 A/B/C/D/E 完全同一套：`data/artifacts/wordref/reference/*.json` 为独立参照（LDDC v0.9.2），
按行配对（文本相似度 ≥0.5 且行起点 ≤20 s）后行内字符 LCS，词块起点 − 参照 token 起点为误差；
`head` = 每行首词，`inner` = 其余。F = A + `refineOnsets: true`，其余参数逐位相同。

产物：`data/artifacts/wordref/report.json` / `report.md`（逐曲逐臂）、`word-timings/<key>.json`
（`arms.A` / `arms.F` 的逐词时间）、`offline-A.json` / `offline-F.json`（`wordref-offline.mjs --arm`
用同一参照与指标离线重算，与 report.json 的 pooled 逐位一致，已核对）。

> 口径变化说明：本轮把 `my-heart` 的 A 重跑成功（此前一次 coverage-low 是环境态抖动），
> 因此下面 A/F 都是 8 首；旧基线（7 首）A inner 0.412 s 与这里 A 0.445 s 的差别只来自
> `my-heart`（inner 1.279 s，参照末 token 距曲尾 68.6 s，参照本身弱）。

### 3.2 汇总（8 首 / 4560 匹配词）

| 指标 | A（现路径） | F（+起音细化） | F − A |
| --- | --- | --- | --- |
| 总 MAE | 0.392 s | 0.391 s | −1 ms |
| 行首 MAE | **0.010 s** | 0.042 s | **+32 ms** |
| 行内 MAE | 0.445 s | **0.439 s** | −6 ms（−1.3%） |
| 总 ≤50 ms | 19.9% | 15.4% | −4.5 pp |
| 总 ≤100 ms | 29.7% | 29.4% | −0.3 pp |
| 行内 ≤100 ms | 20.0% | **22.1%** | +2.1 pp |
| 带符号中位（总） | +0.218 s | +0.201 s | −17 ms（词仍偏晚） |

### 3.3 逐曲行内 MAE（A → F）

| 歌 | A | F | 差 |
| --- | --- | --- | --- |
| My Heart Will Go on | 1.279 | 1.274 | −5 ms |
| 情歌王 | 0.449 | 0.439 | −10 ms |
| 难念的经 | 0.470 | 0.470 | 0 |
| 快乐崇拜 | 0.194 | 0.196 | +2 ms |
| 山丘 | 0.355 | 0.346 | −9 ms |
| 如愿 | 0.511 | 0.503 | −8 ms |
| 浮夸 | 0.421 | 0.410 | −11 ms |
| 葡萄成熟时 | 0.575 | 0.569 | −6 ms |

8 首里 6 首略好、1 首持平、1 首略差，幅度都在 10 ms 内。

### 3.4 配对分析（同一批词，逐词比较 |误差|）

- 4560 个配对词：**变近 1436（31.5%）/ 变远 1400（30.7%）/ 不变 1724**，平均收益 +1.4 ms。
- 行内 4006 个配对词：变近 1427 / 变远 1158，平均收益 **+6.0 ms，95% CI [4.1, 7.9] ms**。
- 实际被移动的词起点：2843 / 4950（**57%**），平均 |位移| ≈73 ms，最大 120 ms（= `searchMs`）；
  行首词也被移了 251 / 554（45%）。
- 也就是说：起音确实找到了发音事件、也确实把一部分词拉近了，但拉动方向在「参照的分词边界」
  这层噪声下只有微弱优势，同时把行首的结构性零误差换掉了。

## 4. 何时再考虑

- 若做，先**跳过每行第一个词**（或给行首词更高门槛），保住 0.010 s 的行首精度；
- 起音证据要和 MFA 字符边界 / 分词组边界一起做融合（见 `docs/plans/lyric-timing-fusion.md`），
  单独吸附上限由 `searchMs` 和误差分布共同锁死，靠调阈值救不回来；
- 评估门槛建议：行内 MAE 至少 −50 ms（相对 0.44 s 的 10% 以上）才值得默认开启，本次是 −6 ms。

## 5. 复跑

```powershell
# 起 app（调试端口 + dev server），详见 report.md 末尾
$env:ELECTRON_RUN_AS_NODE=$null; $env:ELECTRON_DEV='true'
Start-Process node.exe node_modules\vite\bin\vite.js --port 3000 --strictPort
Start-Process node_modules\electron\dist\electron.exe . --remote-debugging-port=9222
# 只跑 F（A 有缓存会被复用；my-heart 的 A 若旧结果是失败，需 --force --songs my-heart --arms A 重跑）
node dev\align\wordref-cdp.mjs --arms F --songs all --out data/artifacts/wordref
# 同口径离线复核（写 offline-F.json）
node dev\align\wordref-offline.mjs --arm F --out data/artifacts/wordref
```
