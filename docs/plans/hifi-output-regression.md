# HiFi 输出连续性：回归、指标与下一阶段计划

日期：2026-11-25 深夜
起因：专家对 M3-15 实验报告的逐项评估（用户转述，2026-11-25）
当前基线：tag `hifi-ao-baseline-2026-11-25-night` → `bee56b853`
相关：[hifi-stream-silence-report.md](hifi-stream-silence-report.md)、[hifi-output-lifecycle.md](hifi-output-lifecycle.md)、[hifi-baseline.md](hifi-baseline.md)、hifi-seek-pause-report.md

---

## 一、专家评估的结论与我们的定位

专家把现状分成三层，我们接受这个分法，并把它作为下一阶段的工作边界：

| 层次 | 结论 | 我们的状态 |
| --- | --- | --- |
| 已经较强验证 | 特定配置（stream silence + 不重建）下，曲内 seek 不触发输出重建、不掉共享 | 已完成，10 次拖动 + 20 分钟连播 + 5 分钟边播边拖 |
| 需要验证 | 不同格式、不同 DAC、真实未静音播放时是否同样成立 | **未开始**，M3-17 / M3-18 |
| 尚未解决 | Seek 后紧接 Pause 的状态竞争；under-run 安全网对正常瞬态的误判 | 已知，单独立项 M3-21 |

并采纳一条设计原则，写进 HiFi 输出层的判断依据：

> **输出生命周期优先保持连续性，而不是在每次定位时主动重建。**
> 只有输出确实不可用时才做恢复；恢复动作必须是有限、可归因、可回退的。

这条原则替代旧的「seek → 破坏输出 → 恢复输出」心智模型。本轮数据也说明它不是参数巧合：A/D 臂证明了缺任一半都会退回旧行为。

## 二、指标口径（先改名字，再谈结论）

专家指出我们把 `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 叫成 `deviceReinit` 过强。我们接受，并定为下表。**新代码、日志、报告、脚本一律用右列名字**；历史报告里的旧名字不改，但引用时注明。

| 新指标 | 含义 | 现状数据来源 |
| --- | --- | --- |
| `audioClientInit` | mpv 向 WASAPI 发起 `Initialize` 的次数（含首建） | 探针从 mpv 日志的 `ao/wasapi: initialize` 系列行计数 |
| `bufferAlignmentRetry` | `Initialize` 返回 `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 后重算对齐再试 | 直接数该错误行（旧报告里的 `deviceReinit` 就是这个） |
| `aoRecreate` | mpv 的 audio output 对象被销毁重建（`ao-reload`、切歌、设备变化） | 我们自己的 `[HiFi]` 重建日志 + mpv `AO: [wasapi]` 新实例 |
| `outputParamsLost` | `audio-out-params` 曾经为空（输出确实断过） | 快照/事件采样 |
| `exclusiveLost` | 确实从独占退到共享（`exclusiveFallback` 或共享输出） | 状态机 `outputMode` |
| `audibleGlitch` | 人耳或专门探针判定可听到的异常 | 人工盲听表 / 未来回环录音 |

注意：`bufferAlignmentRetry` **不等于** `aoRecreate`，`aoRecreate` **不等于** `exclusiveLost`，三者也都不等于 `audibleGlitch`。以后 USB DAC、不同驱动上做对比时，先看是哪一栏变了。

落地：`stream-silence-verify.cjs` 与 `soak-seeks.cjs` 的字段改名（保留旧字段别名一版），`docs/plans/hifi-stream-silence-report.md` 不动，新报告用新名字。

## 三、阶段模型与 under-run 安全网

现在的阶段（M3-14）是 `TRACK_LOADING / TRACK_SWITCHING / VERIFYING_NEW_OUTPUT / NORMAL_PLAYBACK / OUTPUT_RECOVERY / SHARED_FALLBACK`。专家建议补两个语义：`SEEK_SETTLING`、`PAUSED`，并且**不要**用「暂停后 1 秒不判」这种粗暴屏蔽。

我们同意的判定表（安全网只在「该报警的阶段 + 持续证据」下才降级）：

| 阶段 | 输出 | 供给 | under-run 短瞬态 | 处置 |
| --- | --- | --- | --- | --- |
| `NORMAL_PLAYBACK` | 有效 | 正常 | 不预期 | 计数，达到风暴阈值 → 先重建一次、再降级（现状） |
| `SEEK_SETTLING` | 有效 | 正在重排 | 预期 | 不计数；超过 settle 上限仍持续 → 记 `seek-stuck` 并进入 `OUTPUT_RECOVERY` |
| `PAUSED` | 有效（独占仍占） | 用户静音，非故障 | 预期 | 不触发风暴降级；但出现 `outputParamsLost` / `exclusiveLost` 仍要记录并允许恢复 |
| `TRACK_SWITCHING` | 可能变化 | 可能变化 | 预期 | 不计数；只在换歌后 `VERIFYING_NEW_OUTPUT` 超时仍无输出时降级 |
| `OUTPUT_RECOVERY` | 重试中 | 重试中 | 预期 | 不计数；靠 `outputRecovery` 的次数与冷却裁决 |
| 真正供数失败 | 有效 | 持续不足 | 持续 | 该降级——这条是安全网存在的理由，不能被上面任何一条遮住 |

**关键约束**：禁止用「暂停/换歌后 N 毫秒内不判」这种时间窗屏蔽替代阶段判断。时间窗只能作为阶段内的 settle 上限，不能作为「不报警」的理由。此规则与 `AGENTS.md` 音质冻结节一致。

## 四、工作项与顺序

先冻结代码（本轮不动 `electron/hifi/**` 核心判断），再从「可测量」走到「可验收」。

### M3-16 输出连续性回归矩阵（2 天，最高优先级）

把专家给的七类场景固化成可复跑的套件（扩展 `soak-seeks.cjs`，新增 `dev/perf/app/hifi-output-matrix.mjs`），输出一张矩阵表：

| 场景 | 内容 | 建议次数 |
| --- | --- | --- |
| 曲内随机 seek | 正/反/首尾/随机位置 | 100 |
| 连续快速 seek | 1 s 内连续拖 3–5 次 | 50 |
| seek → pause | 拖动后立刻暂停 | 30 |
| pause → seek → resume | 暂停中定位再恢复 | 30 |
| seek → pause → resume | 定位后短暂停再恢复 | 30 |
| gapless 切歌 → seek | 同格式无缝换曲后立刻拖 | 30 |
| 跨格式切歌 → seek | 44.1 ↔ 96/192 kHz 往返后拖 | 30 |

每格记录第二节六个指标 + 结束时 `outputMode` / `fallbackReason`。**判据**：`aoRecreate` 与 `exclusiveLost` 为 0 的格子占绝大多数；任何非 0 必须带阶段与日志解释。这套套件同时是 M3-21 的复现工具。

### M3-17 多格式 PCM 回归（1.5 天，第二优先级）

素材（用 mpv 的编码模式生成，不新增依赖）：44.1/16、44.1/24、48/24、88.2/24、96/24、192/24 的 FLAC，同一段 60 s 正弦+静音混合（避免纯静音掩盖瞬态）。每格式 20 次随机 seek + 5 次暂停恢复 + 2 次长暂停恢复 + 5 次跨格式切换。重点看跨采样率切歌：**允许格式变化时重建 AudioClient，但不能把切歌瞬态判成故障**。

### M3-18 真实 DAC 与未静音听感（1 天，人工为主）

`muted: false`、正常音量、短时播放；设备至少两种：Realtek 板载、USB DAC。盲听表：seek 有无刺啦 / seek 后第一个瞬态 / 暂停恢复有无爆音 / 采样率切换 DAC 是否重锁 / 长播有无随机杂音。蓝牙**不列入** bit-perfect 验收（编码+传输+设备处理，不可与 WASAPI PCM 直通同类比较）。

### M3-19 DSD / DoP 独立验证（1–1.5 天）

不能把 PCM 结论外推到 DSD。验证：DoP 是否仍走旧路径、是否会把 DoP 数据送进共享 PCM 混音、PCM↔DoP 切歌时 `audio-exclusive` 与 `audio-spdif` 是否正确切换、`--audio-stream-silence` 在 DoP 下是否改变数据流。（会话级 `audio-spdif` 已被改成只对 DSD 曲目生效，需在此验收。）

### M3-20 bit-perfect 数值验证（1 天）

现在的证据只有「徽标金色 + 44100/s16」，不足以证明样本未被处理。三步：
1. **参数审计**：断言独占路径下没有 `--af`/`--audio-filter`、`--volume` 恒 100（软件音量关）、无重采样/声道混合、`softwareVolume=false`。
2. **路径对比**：同一文件分别用 `--audio-stream-silence=no/yes` + `--ao=pcm --ao-pcm-file=…` 导出正常播放段，逐字节比对 PCM（证明该参数不改变正常播放样本；同时给出「解码→输出」没有额外处理的基线）。
3. **可选回环**：WASAPI loopback 录一段已知 −1 dBFS 1 kHz 正弦，量电平与频率（需要虚拟声卡或第二设备，标为可选，不阻塞验收）。

### M3-21 Seek → Pause 状态竞争（1.5–2 天，需人类拍板）

按第三节的阶段表改安全网判定：新增 `SEEK_SETTLING` / `PAUSED` 语义，风暴判定同时要求「阶段属于正常播放」+「持续证据」，且 `outputParamsLost` / `exclusiveLost` 在任何阶段都不得被屏蔽。**这是行为变更**（会改变降级时机），按 `AGENTS.md` 先在 `feat/hifi-*` 分支做、用 M3-16 套件跑前后对比、人工听感复核后再合。

## 五、顺序、预算与回退

| 项 | 预算 | 依赖 |
| --- | --- | --- |
| M3-16 回归矩阵 | 2 天 | 无（先冻结） |
| M3-17 多格式 | 1.5 天 | 素材生成 |
| M3-18 真实 DAC 听感 | 1 天 | 用户/人耳，可与 17 穿插 |
| M3-19 DSD/DoP | 1–1.5 天 | 17 完成 |
| M3-20 bit-perfect | 1 天 | 无 |
| M3-21 Seek→Pause | 1.5–2 天 | 16 的套件 + 人类拍板 |

合计约 **8.5–10 天**（其中自动化约 6 天）。顺序建议 **16 → 17 → 20 → 18 → 19 → 21**：先证明「边界在哪」，再证明「样本没被动」，最后才动状态机。

回退：任何一步出问题都回到 `hifi-ao-baseline-2026-11-25-night`；旧基线 `hifi-ao-baseline-2026-11-25` 只在前者也被推翻时使用。

## 六、明确不做

- **不启动 Rust sidecar / 不迁 BASS / 不重写输出层**：mpv 原生能力已解决当前主要问题；sidecar 只在出现明确需求缺口（例如需要自持 AudioClient 且 mpv 无法满足）后再评估。
- 不改 `--wasapi-exclusive-buffer`、不加软件淡变、不在播放中 re-arm。
- 不把 DSD 结论建立在 PCM 数据上。
- 不为「消掉刺啦」再动 seek 重建时机——那个问题已经由 M3-15 解决。

## 七、验收判据（一句话版）

1. 回归矩阵里 `aoRecreate` / `exclusiveLost` 只在「跨格式」与「已解释的恢复」格子出现，且每处都有阶段日志。
2. 多格式下 `outputParamsLost` 不出现在非切歌格子。
3. 未静音盲听：seek 无刺啦、暂停恢复无爆音、DAC 无声异常。
4. `--audio-stream-silence` 开关在 PCM 正常播放段导出比对**逐字节一致**。
5. Seek→Pause 的 1/5 降级被复现、被解释、被修掉，且真正供数失败仍能降级（用人为断流验证）。

## 八、实盘记录（2026-11-26 通宵）

M3-16 / 17 / 19 / 20 / 21 的程序侧已全部完成，数据与结论见 [hifi-night-verify-report.md](hifi-night-verify-report.md)。要点：七场景 300 次迭代 `exclusiveLost=0` / `aoRecreate=0` / `outputParamsLost=0`；M3-21 的 `SEEK_SETTLING` / `PAUSED` 在真实运行时出现、新旧指标逐项持平（但未复现那条偶发残余，记为「已实现、未实盘证伪」，不写成已修复）；六种 PCM 规格素材可确定性复现；DSD/DoP 五项判据 PASS；bit-perfect 参数审计 30/30、PCM 35 段逐字节一致（回环录音本机不可用）。

剩余：M3-18 人工听感（未静音、Realtek + USB DAC）、设备热切换与长播 > 20 分钟，均等用户验收（清单见报告第九节）。

## 九、2026-12-05 清 lint 触碰的三个文件（结论：不改变输出时机）

`chore(lint)`（`13e7645f6`）为了过 ESLint 动了三个 `electron/hifi/` 文件，按 AGENTS.md 属于「必须先问人」的范围，2026-12-08 复核如下：

| 文件 | 改动 | 是否影响 arm / ao-reload / 音量域 |
| --- | --- | --- |
| `hifiIpc.cjs` | 补 `require('./localPathSource.cjs')` | 否。`local-path` 分支此前因缺 require 必抛 `ReferenceError`，从未生效；补上后它只在渲染端主动给出绝对路径时走「mpv 自己读盘」，不改任何输出时机 |
| `mpvOrphan.cjs` | `let image = ''` → `let image;` | 否。随后在 try 里立即赋值，分支语义不变 |
| `mpvRuntime.cjs` | `let entries = []` → `let entries;` | 否。同上 |

回归覆盖：`test/unit/electron/hifiIpc.test.ts` 新增「accepts a local-path source so mpv can read the file itself」，直接调 `validateLoadRequest`；缺 require 的版本会在该用例抛 `ReferenceError`。

为什么没重跑拖拽探针：三条改动都不落在 `ao-reload` / `audio-exclusive` / 音量域上，探针比的是「拖 50 次后设备是否重开」，对这三行没有观测力；重跑只会得到同样的全绿，反而把「探针覆盖了这次改动」说成假的。真要重验，等下一次碰到 arm/ao-reload 时按老规矩开 `feat/hifi-*` 分支跑。
