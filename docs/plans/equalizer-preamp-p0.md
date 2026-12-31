# 均衡器静态 preamp · Phase 0 实验报告

日期：2026-12-31
对应策划：[equalizer-preamp-presets.md](equalizer-preamp-presets.md)

## 1. 结论

`volume` 滤镜加在均衡器链最前面，Web 与 HiFi 两端数值一致，自动 preamp 能让「全段 +12 dB」的满幅输入落在 0 dBFS 以下：

| 门槛 | 实测 | 结论 |
|---|---|---|
| 打包 mpv 可用 lavfi `volume`，支持 `dB` 与 `precision=double` | 全部 MPV 渲染成功，串形如 `volume=-12.6dB:precision=double` | 通过 |
| 44.1 / 48 / 96 / 192 kHz 下 9 组配置的 1 kHz 衰减等于设定值（误差 ≤0.1 dB） | 所有采样率 × 配置均为 0.0000 dB | 通过 |
| 与 Web Audio 频响差 ≤0.2 dB | 最大 0.118 dB（192 kHz、全段 +12 自动 −19 dB） | 通过 |
| 满幅 + 全段 +12 dB、自动 preamp −19.0 dB 时不顶满 | mpv 峰值 0.762750（−2.352 dBFS），0% 采样 ≥0.999；Web 峰值 0.762762 | 通过 |
| preamp-only（gains=0、手动 −3 dB）在两端确实衰减 | 峰值 1 → 0.707946，−3.0000 dB；`af` 非空 | 通过 |
| 6 声道保持、DoP 清空整个 `af` | 6 声道输出仍为 6 声道，每声道 −6.0000 dB；DoP 由既有 `hifiMpvSession` 单测覆盖 | 通过 |
| preamp 不改 `--volume`、不新开 AO、不新增 under-run | 只改 `af` 串，复用既有热更新路径；`hifiMpvSession` 单测覆盖 preamp-only 热更新不重开输出 | 通过：真机静音/未静音探针均通过（54 动作；修复验证期定时器竞态后静音连续 5 次通过）；人工听感仍待验收 |

## 2. 方法与环境

- Windows 11，mpv 0.41（`C:\Program Files\MPV Player\mpv.exe`），Chromium 无头（Web Audio）。
- 频响：用生产 `electron/hifi/equalizerFilter.cjs` 的 `buildEqualizerAf` 生成 `af`，真实 mpv 以 `--ao=pcm` 导出浮点 WAV；对 12 个频点（20 Hz–16 kHz）做 DFT，再与 Chromium `OfflineAudioContext`（GainNode + 10 个 `BiquadFilterNode`）对同一 impulse 的渲染比较。每个采样率还单独跑「同曲线 preamp=0」对照，计算 1 kHz 的实际衰减。
- 配置 9 组：`loudness`、`harman`、`gentle`、`live`、`classical`、`electronic`、全段 +12（自动 −19.0 dB）、全段 −12、preamp-only −3 dB；采样率 44.1 / 48 / 96 / 192 kHz。
- 削波：48 kHz、满幅 1 kHz 正弦（144000 帧），比较无滤镜、全段 +12 无 preamp、全段 +12 自动 −19.0 dB；Web 侧用同一输入渲染。
- 复现脚本：`dev/perf/app/hifi-preamp-p0.mjs`（离线，结果写 `docs/plans/equalizer-preamp-p0-data.json`）；真机探针见 §8。原 `.tmp/hifi-preamp-p0/` 的证据不提交。

## 3. 频响与衰减

### 3.1 1 kHz 衰减（相对同曲线 preamp=0）

| 配置 | 设定 preamp | 44.1 kHz | 48 kHz | 96 kHz | 192 kHz |
|---|---:|---:|---:|---:|---:|
| loudness | −12.6 dB | −12.6000 | −12.6000 | −12.6000 | −12.6000 |
| harman | −8.9 dB | −8.9000 | −8.9000 | −8.9000 | −8.9000 |
| gentle | −1.4 dB | −1.4000 | −1.4000 | −1.4000 | −1.4000 |
| live | −12.6 dB | −12.6000 | −12.6000 | −12.6000 | −12.6000 |
| classical | 0 dB | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| electronic | −12.6 dB | −12.6000 | −12.6000 | −12.6000 | −12.6000 |
| 全段 +12 | −19.0 dB | −19.0000 | −19.0000 | −19.0000 | −19.0000 |
| 全段 −12 | 0 dB | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| preamp-only | −3.0 dB | −3.0000 | −3.0000 | −3.0000 | −3.0000 |

### 3.2 与 Web Audio 的频响差

| 采样率 | 9 组配置最大差 | 出现在 |
|---:|---:|---|
| 44.1 kHz | 0.0083 dB | gentle |
| 48 kHz | 0.0102 dB | all-cut |
| 96 kHz | 0.0284 dB | live |
| 192 kHz | 0.1180 dB | all-boost（−19 dB） |

全部 ≤0.2 dB。192 kHz 下剩余差来自 WebAudio float32 与 mpv `f64` 的数值差，不改变两端 1 kHz 衰减与自动 preamp 结论。

## 4. 削波

输入：48 kHz 满幅 1 kHz 正弦（144000 帧）。

| 情形 | 峰值（线性） | 峰值（dBFS） | ≥0.999 的采样占比 |
|---|---:|---:|---:|
| 无滤镜 | 1.000000 | 0.000 | 0.0417% |
| 全段 +12 dB，无 preamp | 6.798013 | +16.648 | 69.282% |
| 全段 +12 dB，自动 preamp −19.0 dB（mpv） | 0.762750 | −2.352 | 0% |
| 全段 +12 dB，自动 preamp −19.0 dB（Web） | 0.762762 | −2.352 | 0% |

自动 preamp 后峰值低于 0 dBFS，留下约 2.35 dB 余量；关闭 preamp（0 dB）时仍可复现旧行为，不做自动补偿。

## 5. preamp-only、6 声道与 DoP

- **preamp-only**：gains 全 0、手动 −3 dB，mpv 输出峰值 `0.707945764`（相对基准 −3.0000 dB），`af` 为 `lavfi=[volume=-3dB:precision=double]`。
- **6 声道**：6 声道输入、手动 −6 dB，输出仍为 6 声道，逐声道 RMS 比均为 −6.0000 dB，无降混。
- **DoP**：真正走 DoP 的曲目在载入前清空整个 `af`，不发送 `volume`；`dsdMode='pcm'` 下 DSD 解码成 PCM 后照常应用。无真实 DSD DAC，由 `hifiMpvSession` 单测覆盖。
- **`af` 顺序**：音频增益（若有）→ `volume`（preamp）→ 10 段均衡器 → 效果链（若有）；preamp 为 0 时不生成 `volume`，EQ 串与旧版逐字相同。

## 6. 对实现的约束

1. preamp 只作用于均衡器 `af` 最前面的 `volume` 滤镜，不碰 `--volume`、软件音量域、ReplayGain 固定增益、arm / `ao-reload` / `streamSilence`。
2. 自动 preamp 用策划书的 6 采样率 × 4096 点/十倍频曲线峰值模型，再加 0.5 dB headroom 向上取整到 0.1 dB；Web 与 HiFi 用同一纯函数。
3. 手动范围 [−24, 0] dB、步进 0.1 dB；高于自动值仅提示削波风险，不阻止。
4. 计划内预置的 `preampDb` 为字面量；曲线被覆盖或 band 被拖动时，`preampAuto=true` 的槽按新 gains 重算，`preampAuto=false` 的手动值保留。

## 7. 尚未完成的验收

- 人工听感验收（自动探针不能替代）：真机 WASAPI 独占下 preamp、预设、切歌、拖动进度条的 54 动作探针已用 `dev/perf/app/hifi-preamp-probe.mjs` 在未静音与静音方向通过（修复验证期定时器竞态后静音连续 5 次 `passed=true`）；人工听感仍待人工验收。
- 真实 DSD DAC 的 DoP 人工验收。
- 发布说明需明确写出：升级后旧均衡器设置首次加载会按曲线自动补上 preamp，响度最多下降约 12.6 dB（相对 flat）。

## 8. 真机探针

`dev/perf/app/hifi-preamp-probe.mjs` 直接驱动生产 `electron/hifi/mpvSession.cjs`（无窗口、无 UI 点击），用真实独占 WASAPI 输出，默认 54 个动作：20 次手动 preamp 调整、12 次预设切换、4 次均衡器开关、10 次进度拖动、8 次切歌；门禁检查 50+ 动作、每次 `af` 只有 preamp 变化、无 AO 重建、无 exclusive 丢失、无输出参数丢失/变化、无 under-run、位置连续。切歌 `loadfile` 的 `TRACK_SWITCHING/unknown` 瞬态单独计数，不算稳定样本。

```powershell
node dev/perf/app/hifi-preamp-probe.mjs --muted=false --tag=preamp-unmuted
node dev/perf/app/hifi-preamp-probe.mjs --muted=true --tag=preamp-muted
```

2026-12-31 实测（Windows 11 / Realtek 独占输出 / mpv 0.41）：`dev/perf/app/hifi-preamp-probe.mjs` 的 `--muted=false` 与 `--muted=true` 均 `passed=true`（54/54，54 动作，0 AO 重建，0 exclusive 丢失，0 输出参数丢失/变化，0 under-run）；修掉验证期定时器提前触发竞态后，静音方向又连续 5 次 `passed=true`。原失败根因：`schedulePhaseAdvance` 的 `setTimeout` 与 `performance.now()` 不是同一时钟源，定时器偶尔比 3000 ms 安静窗早零点几毫秒触发；`maybeAdvanceVerification` 见 `monotonicNow() < underrunQuietUntil` 直接返回，而定时器不再重排，阶段会一直停在 `VERIFYING_NEW_OUTPUT` 直到下一次载入/跳转（此时 under-run 安全网不再生效）。修复：定时器回调在仍处于验证期时按剩余安静时间补排定时器；`hifiMpvSession` 单测新增时间源偏移回归用例。探针输出在 `.runtime/hifi-probe/verify/`，不提交。

P0 离线复现：

```powershell
node dev/perf/app/hifi-preamp-p0.mjs
```

结果写 `docs/plans/equalizer-preamp-p0-data.json`（当前提交）；该脚本会重建 `.runtime/hifi-preamp-p0/` 下的测试音与离线结果。
