# HiFi 原生效果链 · Phase 0 实验报告

日期：2026-12-30
对应策划：[hifi-effects.md](hifi-effects.md)

## 1. 结论

Phase 1 的四项效果都达到 P0 门槛，进入 HiFi 原生 `af` 链，不需要把任何一项标成「仅 Web」：

| 效果 | 门槛 | 实测 | 结论 |
|---|---|---|---|
| `highpass` / `lowpass` | 通带 ≤0.5 dB、全频带 ≤1.0 dB（对 Web `BiquadFilterNode` Q=0.7） | 44.1/48/96/192 kHz 共 24 组，最大误差 0.028 dB（48 kHz / 5 kHz 高通） | 通过 |
| `width` | 双声道矩阵系数误差 ≤0.1 dB；6 声道不插入、声道数保持 | `w=0/0.5/1/1.5/2` 与公式 `direct=(1+w)/2, cross=(1-w)/2` 一致；6 声道输入下 `pan` 不生成、输出仍为 6 声道 | 通过 |
| `punch` 静态曲线 | 稳态增益差 ≤1.0 dB | 四档最大差 0.20 / 0.99 / 0.37 / 0.35 dB | 通过 |
| `punch` 时间常数 | 90% 建立/恢复时间差 ≤20% | attack 差 ≤1 ms；release 差 2–8 ms（2%–9%） | 通过 |
| `punch` 典型素材响度 | RMS 差 ≤1.0 dB | 0.179 / −0.094 / 0.071 / 0.359 dB（最大 0.359 dB） | 通过 |

峰值差只记录、不设门槛（见 §4）：punch=1.0 时典型素材峰值高出 2.54 dB。

## 2. 方法与环境

- Windows 11，mpv 0.41（`C:\Program Files\MPV Player\mpv.exe`），Chromium 无头（Theora/Web Audio）。
- 频响、静态曲线、动态曲线均由真实 mpv 经 `--ao=pcm` 导出浮点 WAV，再与 Chromium `OfflineAudioContext` / `BiquadFilterNode` / `DynamicsCompressorNode` 输出比对。
- 复现脚本与原始数据在 `.tmp/hifi-effects-p0/`（`filter-response.mjs`、`width-matrix.mjs`、`punch-static.mjs`、`punch-final-static.mjs`、`punch-dynamic.mjs`、`punch-release-fit.mjs`、`punch-attack-fit.mjs`、`six-channel.mjs`）。

## 3. 高/低通与宽度

### 3.1 高/低通

- Web 用 `BiquadFilterNode`，`Q=0.7`；mpv/FFmpeg 的 `highpass/lowpass` 用 `t=q:w=1.083926914`（`10^(0.7/20)`），`precision=f64`。
- 测试频率 20 Hz–20 kHz，截止 100/1000/5000 Hz（高通）与 500/2000/10000 Hz（低通），采样率 44.1/48/96/192 kHz。
- 最大误差 0.028 dB（48 kHz、高通 5 kHz）；其余 ≤0.021 dB。远低于通带 0.5 dB / 全频带 1.0 dB 门槛。
- 若误把 Web 的 `Q=0.7` 直接写成 `w=0.7`，过渡带附近会偏离约 3.8 dB，已避免。

### 3.2 宽度

- 滤镜形式：`pan=stereo|c0=direct*c0+cross*c1|c1=cross*c0+direct*c1`，`direct=(1+w)/2`，`cross=(1-w)/2`。
- 单声道/立体声标签输入 `w=0/0.5/1/1.5/2` 的左右输出与公式一致（误差在数值精度内，远小于 0.1 dB）。
- `channels !== 2` 时不生成 `pan`；6 声道下与高/低通、`punch` 一起运行时输出仍为 6 声道。`width` 的非双声道跳过由渲染端/主进程按 `channels` 判定，绝不静默降混。

## 4. 压缩器（`punch`）

Web 是 `DynamicsCompressorNode`，FFmpeg 是 `acompressor`，算法不同；P0 将映射拟合到相同静态曲线与 90% 时间常数。

### 4.1 最终映射

Web 侧（`p = punch`）：

- threshold `-6 - 26p` dB，ratio `1 + 7p`，knee `30 - 18p` dB，attack `0.008 s`，release `0.18 s`，隐含 makeup。

HiFi 侧（实测拟合）：

- `threshold`：`p <= 0.25` 时 0 dB，否则 `-35.2 * (p - 0.25)` dB（转线性）。
- `ratio = 1 + 7p`；`knee = min(8, 10^((30 - 18p)/20))`（FFmpeg 的线性 knee 宽度，上限 8）。
- `attack = 2 ms`（Web 名义 8 ms；FFmpeg 在 2 ms 时 90% 建立时间与 Web 对齐）。
- `release = 180 / 145 / 80 / 65 ms`（对应 `p = 0.25 / 0.5 / 0.75 / 1`，按 90% 恢复时间拟合）。
- `makeup`：先按 Chromium 源码的自动补偿公式求 `saturate(1, k)` 的反解，再乘上实测修正 `10^(-dynamicFit/20)`，`dynamicFit = 0.35p³ - 0.15 sin(πp)` dB。前半项修正高 punch 时 FFmpeg 比 Web 更早脱离压缩（整体偏响）；后半项修正中段 punch 在接近 0 dB 输入时压得更深。
- `detection=rms:link=maximum`。

### 4.2 静态曲线（多输入电平，RMS 增益差 dB）

| punch | 最大绝对差 | 超 0.8 dB 的点 |
|---|---|---|
| 0.25 | 0.20 | 无 |
| 0.5 | 0.99 | 仅 −1 dB 输入（−1.452 vs −2.443） |
| 0.75 | 0.37 | 无 |
| 1.0 | 0.35 | 无 |

全部 ≤1.0 dB 门槛。完整 9 个输入电平数据在 `.tmp/hifi-effects-p0/` 的探针输出中。

### 4.3 时间常数（90% 时间，ms）

| punch | Web attack | HiFi attack | Web release | HiFi release |
|---|---|---|---|---|
| 0.25 | 4 | 4 | 51 | 55 |
| 0.5 | 2 | 2 | 93 | 95 |
| 0.75 | 2 | 1 | 88 | 80 |
| 1.0 | 2 | 1 | 92 | 88 |

release 相对差分别为 7.8% / 2.2% / 9.1% / 4.3%，全部 ≤20%；attack 绝对差 ≤1 ms（Web 本身仅 2–4 ms，比值不具意义，P0 以绝对差定门槛）。

### 4.4 典型素材响度与峰值

测试素材：12 s 双声道粉噪 + 周期性冲击（48 kHz）。

| punch | Web RMS dBFS | HiFi RMS dBFS | RMS 差 | 峰值差（HiFi−Web） |
|---|---|---|---|---|
| 0.25 | −15.816 | −15.637 | +0.179 | +0.051 |
| 0.5 | −14.264 | −14.358 | −0.094 | −0.643 |
| 0.75 | −13.684 | −13.613 | +0.071 | −0.178 |
| 1.0 | −15.800 | −15.441 | +0.359 | +2.537 |

RMS 差全部 ≤1.0 dB。峰值只记录：punch=1.0 时峰值高出 2.54 dB（更快的 release 与 detector 差异），v1 不自动加 headroom / preamp，沿用与 Web 一致的不自动降增益策略。

## 5. 多声道与 DoP

- 6 声道输入（`highpass=100, lowpass=8000, punch=0.5, width=0.5`）下，`width` 被跳过，`pan` 不出现，输出仍为 6 声道；高/低通与压缩器均为逐声道数字滤波，不改声道数。
- DoP 曲目：mpv 不能对 DSD 直通码流挂 lavfi。P0 与均衡器一致：主进程在载入 DoP 曲目前把 `af` 清空（`''`），不发送 `lavfi=[]`，不产生 lavfi 错误日志；`dsdMode: pcm` 下 DSD 解码成 PCM 后效果链照常工作。

## 6. 对 P1 实现的约束

1. 所有效果只改 `af` 属性；运行期开关/调参只发一次 `set_property af`，不重开 `audio-exclusive` / `audio-spdif`、不 `ao-reload`、不改 `streamSilence`、不重播。
2. `af` 串固定顺序：均衡器 → `highpass` → `lowpass` → `width` → `punch`（`acompressor`）；中性段不生成。
3. 滤镜串白名单校验：`enabled` 布尔 + 四个数值字段有限且在范围内，缺字段/越界整包拒绝。
4. 非双声道 `width` 不生成且 UI 标明原因；仅 Web 的效果（`drive/crush/wow/space/noise`）在 HiFi 下只读并提示。

## 7. 音频增益（ReplayGain 固定增益）Phase 0 补测（2026-12-31）

本节为独立伴随项「音频增益」在进入产品代码前的验证证据；实现后复核了同一口径。复现脚本在 `.tmp/hifi-effects-p0/audio-gain-p0.mjs` 与 `audio-gain-hot.mjs`，原始结果 `audio-gain.json`、`audio-gain-hot-{exclusive,shared}.json`。

### 7.1 数值、采样率、声道与满刻度

- 输入为 997 Hz 浮点正弦；mpv 0.41/0.42 以 `--ao=pcm --audio-format=float --replaygain=no --volume=100 --volume-max=100 --audio-normalize-downmix=no` 导出后比较 RMS。`audioGain` 用独立 `lavfi=[volume=10^(dB/20)]`，不改 mpv `volume` 属性。
- 44.1 / 48 / 96 / 192 kHz × `-12 / -6 / 0 / +6 dB` 共 16 组，实测 dB 与目标 dB 误差全部为 `0.0000 dB`（12 位小数线性值）。
- 2 声道与 6 声道（48 kHz）均保持原声道数；6 声道每声道乘同一增益，输出仍为 6 声道，无降混。
- 满刻度 × `+6 dB` 在 float PCM 导出峰值为 `1.99526`（= `1 × 10^(6/20)`），lavfi `volume` 在滤镜内不削波；需要由最终 PCM/输出端削波。正常曲目路径与 Web 相同：`calculateReplayGain` / 智能平衡在标签或分析已知峰值时会先按峰值钳制正增益；`audioGain` 自身允许 −60…+24 dB 的固定读数（其他 Normalize 场景不走此路径）。

### 7.2 运行期 `af` 热更新（真机 WASAPI，`--mute=yes`）

- 脚本沿用仓库 `buildMpvArgs` 与真实 WASAPI；分别在 `exclusive` 与 `shared` 模式播放 48 kHz WAV，期间执行 13 个动作：`-12 / -6 / 0 / +6 dB` 热切换、重复下发同一增益、清空 `af`、再次恢复增益、暂停中修改 `+3 dB` 并恢复、切歌前设 `-6 dB`、载入 96 kHz 下一首、下一首改为 `0 dB` 并继续播放。
- 两种模式全部动作：`current-ao` 始终为 `wasapi`（0 次 AO 重开）；mpv 日志 under-run 提及 0 次、`ao-reload` 提及 0 次；动作后 `af` 属性与请求的 `volume=...` 逐项一致，播放位置连续前进（暂停中修改后恢复位置继续）。与 EQ 共用 `af` 热更新路径，不触发 `audio-exclusive` / `audio-spdif` / `ao-reload`。
- 证据等级：以上为**程序侧**静音探针，证明数值与输出链路稳定性；**未静音的真实听感（无点击/无断音）仍待人工听感验收**，不得把静音结果当作听感结论。

### 7.3 无缝预载与 DoP

- `preloadNext` 在最终 `af`（含当前/下一首音频增益）不同或下一首为 DoP 时仍按既有规则拒绝预载并走普通 `loadfile`；相同增益且非 DoP 时可预载。单测覆盖不同增益拒绝 / 相同增益接受 / DoP 强制清空 `af`。
- `audioGain` 排在 `af` 最前（音频增益 → 均衡器 → 效果链），增益为 0/关闭或 DoP 曲目不生成增益段；不改变 `--replaygain=no`、`--volume=100`、软件音量域与 `streamSilence`。
