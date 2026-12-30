# HiFi 均衡器 Phase 0 验证报告（mpv 原生滤镜）

- 日期：2026-12-30
- 分支：`feat/hifi-equalizer`；基线 tag：`hifi-eq-baseline-2026-12-30`（commit `1e1647351`）
- 范围：仅实验与验证。未改 `src/**`、`electron/**`、测试或其他产品文件；未提交、未暂存、未切换/回退分支；未启动或操作应用界面；未读写用户音乐目录或用户数据。
- 依赖：仅使用仓库现有 `.runtime/node`、系统已安装的 mpv 与本机 WASAPI 设备；未安装任何依赖。

## 0. 结论速览

1. **频响主门禁通过，且余量很大。** mpv 自带 libavfilter 的 `lowshelf` / `equalizer` / `highshelf`，架式滤波用 **`t=s:w=1`**（线性斜率 S=1，而不是 `t=q:w=1.4`），在 13 种增益配置、44.1 / 48 / 96 kHz 上（默认精度）频段中心最大误差 **0.0723 dB**（门禁 ≤0.5 dB），20 Hz–20 kHz 全频带最大误差 **0.0746 dB**（门禁 ≤1.0 dB）。2026-12-30 起 **192 kHz 也纳入硬门禁**；生产链每段带 `precision=f64` 后四率全配置误差均为 **0.0000 dB**（见第 4 条）。
2. **架式滤波绝不能写 `t=q:w=1.4`。** WebAudio `BiquadFilterNode` 对 lowshelf/highshelf **忽略 Q**、固定斜率 S=1；FFmpeg 若用 `t=q:w=1.4`，实测频段中心误差最高 **3.09 dB**、全频带 **4.34 dB**，直接不达标。
3. **推荐方案：走原生 lavfi，不需要 `biquad` 备选。** 推荐链：`lavfi=[lowshelf=f=31:g=<g0>:t=s:w=1:precision=f64,equalizer=f=62:t=q:w=1.4:g=<g1>:precision=f64,...,highshelf=f=16000:g=<g9>:t=s:w=1:precision=f64]`；增益为 0 的频段省略；全 0 或关闭 EQ 时把 `af` 设为空字符串 `""`（或 `[]`），不要留 `lavfi=[...]`，也绝不能传 `lavfi=[]`。
4. **192 kHz 超标原因已定位并修复（2026-12-30 追加）。** 默认 `precision=auto` 下 192 kHz 的 `radio` 62 Hz 频段中心误差 0.5227 dB（全频带 0.7144 dB）来自 FFmpeg biquad 按输入格式走 FLTP 单精度运算；给每段追加 `precision=f64` 后，44.1/48/96/192 kHz 的 13 种配置误差全部为 0.0000 dB。真实 WASAPI 独占/共享下用 f64 串重测热更新，同为 0 次 AO reopen、0 条 under-run（仍为 `--mute=yes`）。**2026-12-30 拍板：192 kHz 纳入必测硬门禁**（频响已达标；真实 192 kHz WASAPI 端点仍未覆盖）。
5. **设置时机：** idle 未 loadfile 时 `set_property af` 会被接受并保留到下一次 `loadfile`，且首音符即经过滤镜（脉冲测试无额外采样延迟）；`loadfile` 后暂停阶段设置也可行，`unpause` 后生效；**不要等开始出声后再设**（开始出声后设置会漏掉已经播出的音频）。无效滤镜串在 idle 设置会毒化下一次 `loadfile`（播不出声），必须保证发送的图合法。
6. **播放中热更新（真实 WASAPI 独占与共享都测了）：** 切换预设、单段 ±12 dB、清空/恢复、暂停中修改，`set_property af` 全部返回 `success`（0–3 ms），`current-ao` 保持 `wasapi`，`audio-exclusive` 保持 `true`，`audio-out-params` 格式/通道数/采样率不变，`time-pos` 连续前进，**0 条 under-run、0 次 AO reopen**。重复设置同一滤镜字符串被 mpv 识别为「值未变化」，**不重建滤镜图、不触发 resampler 重初始化**。清空 (`""` 或 `[]`) 与重新挂载会导致音频滤镜链/swresample 改格式重初始化（独占下日志有 `reinitializing resampler`），但**不重开 AO、不断流**。
7. **DoP 分支：** PCM 文件在 `--audio-spdif=dsd` 下仍走 PCM 解码并正常应用 EQ（不受 `--audio-spdif` 影响）。真正的 DoP 流（DSF 且解码器为 `dop`、输出格式 `dop`）下，mpv 的 lavfi 初始化失败后会**自动禁用 lavfi** 并继续以 DoP 直通播放；热更新 `af` 不会重开 AO、不产生 under-run。因此计划里的 DoP 分支结论是：**不需要 DoP 模式全局禁用 EQ；按「仅 DoP 曲目禁用 EQ」实现即可**（检测到 DoP 曲目/格式时把 `af` 置空以消除错误日志并让行为确定；即使不显式清空，mpv 也会自动旁路，但会在日志里报错）。
8. **其他：** 6 声道离线与 `ao=null` 下声道数保持 6；数字 IIR 滤镜无额外采样延迟（脉冲位置不变）；CPU 开销很小（离线整轨 30 s 吞吐 +27.6%，绝对约 0.5% 单核实时占用）；满幅输入 + 全段 +12 dB 时 mpv `s32` 输出出现硬削波（69.3% 采样顶满，float 中间峰值 +16.65 dBFS），未擅自加 preamp，preamp 决策留给产品设计。
9. **醒目限制：** 本机真实 WASAPI 独占/共享路径的测试**全程 `--mute=yes`**。设备确实按独占打开并输出 `s32 48 kHz stereo`，IPC 与 mpv 日志证明没有 AO reopen、没有 under-run、播放位置连续；但**没有经过人耳听测或 loopback 录音**，不能把「日志无异常」等同于「听感无任何刺啦/断音」。真正上线前仍需按 `AGENTS.md` 在 `dev/perf/app/` 跑 ≥50 次真实拖动探针并人工试听。

---

## 1. 环境与限制

| 项 | 值 |
|---|---|
| OS | Windows（本机，PowerShell） |
| mpv | `C:\Program Files\MPV Player\mpv.exe`，`mpv v0.42.0-3-g902818753`（built Nov 6 2026），内置 FFmpeg `N-128504-g9f690c6a4`，`libavfilter 12.12.100`，`libswresample 7.7.100` |
| 仓库自带 ffmpeg | `.runtime/pw-browsers/ffmpeg-1011/ffmpeg-win64.exe`（Playwright 最小构建，`--disable-everything`，只带 `pad/crop/scale` 等，**不含 lavfi 均衡器滤镜**），因此所有滤镜实测都在 mpv 内置 libavfilter 里做 |
| Node | `.runtime/node/node.exe` `v24.22.2` |
| WebAudio 基准浏览器 | Playwright Chromium（`.runtime/pw-browsers/chromium-1243/...`），`OfflineAudioContext` + `BiquadFilterNode.getFrequencyResponse` |
| 实际测试音频设备 | `wasapi/{864dda36-0772-4822-aeb8-bf377ebe75ee}` = `Speaker (Realtek(R) Audio)`；独占接受 `s32 (32/24 bits) @ 48000 Hz stereo`，共享输出 `float 48000 Hz stereo` |
| 测试输入 | 全部为合成音频（`.tmp/hifi-eq-p0/audio/`），未使用任何用户曲库 |
| 测试时静音 | 真实 WASAPI 用例全部 `--mute=yes`（只验证设备打开、格式、日志、IPC 状态与播放时钟，不做听感/录音） |

**边界声明：**

- 真实独占结论仅限本机这一块 Realtek 端点、在 mpv `--mute=yes` 条件下测得；不代表其它声卡/驱动/缓冲设置，也不代表有人耳听测背书。
- `ao=null` / `ao=pcm` 结果只用于离线频响、声道、DoP 格式与行为分析，不冒充真实硬件独占结论。
- 192 kHz 真实 WASAPI 输出（频响与离线/真实设备热更新已测）、6 声道真实 WASAPI 输出、真实 DSD DAC 解码、WebAudio 与 mpv 削波波形对比均未覆盖（见 §8）。

---

## 2. 实验设计

### 2.1 Web 端模型（基准）

来源：`src/utils/audioEqualizer.ts` + `src/services/audioEqualizerGraph.ts`。

- 10 段中心频率：31 / 62 / 125 / 250 / 500 / 1000 / 2000 / 4000 / 8000 / 16000 Hz。
- Q = 1.4（所有段）；第 0 段 `lowshelf`，第 9 段 `highshelf`，其余 8 段 `peaking`；增益范围 ±12 dB。
- WebAudio `BiquadFilterNode` 语义：shelf 滤波**不使用 Q**，斜率固定 S=1；peaking 使用 Q（alpha = sin(w0)/(2Q)）；shelf 使用 alpha = sin(w0)/2·√2（即 S=1）。频率按仓库代码夹到 `min(f, sampleRate * 0.475)`。
- 以上已由 Chromium 的 `getFrequencyResponse()` 实测验证：解析公式与 Chromium 输出差 ≤3.5e-6 dB（`verify-formula.mjs`）。

### 2.2 增益配置（13 种，按 31→16000 Hz）

| 配置 | g0 lowshelf | g1 62 | g2 125 | g3 250 | g4 500 | g5 1000 | g6 2000 | g7 4000 | g8 8000 | g9 highshelf |
|---|---|---|---|---|---|---|---|---|---|---|
| flat | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| quiet | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 |
| lofi | -4 | -2 | 0 | 2 | 3 | 2 | 0 | -3 | -7 | -10 |
| radio | -12 | -8 | -3 | 2 | 4 | 4 | 2 | -3 | -8 | -12 |
| hall | 1 | 1 | 0 | 0 | 0 | 0 | 1 | 1 | 1 | 0 |
| vocal | -2 | -1 | 0 | 2 | 4 | 4 | 3 | 1 | 0 | -1 |
| bass | 6 | 5 | 3 | 1 | 0 | -1 | -1 | 0 | 1 | 2 |
| single_low_boost | 6 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| single_high_cut | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | -6 |
| single_peak_boost | 0 | 0 | 0 | 0 | 0 | 6 | 0 | 0 | 0 | 0 |
| max_boost | 12 | 12 | 12 | 12 | 12 | 12 | 12 | 12 | 12 | 12 |
| max_cut | -12 | -12 | -12 | -12 | -12 | -12 | -12 | -12 | -12 | -12 |
| mixed_extreme | -12 | 6 | -6 | 12 | -4 | 8 | -8 | 4 | -2 | 12 |

### 2.3 频响测量方法

1. **WebAudio 真值**：`webaudio-probe.cjs` 用 Playwright Chromium 的 `OfflineAudioContext` 构建 10 个 `BiquadFilterNode` 串联，调用 `getFrequencyResponse()` 得到 52 个对数分布频点（20 Hz–20 kHz，含 10 个频段中心）的 dB 响应；每个采样率/配置分别输出到 `.tmp/hifi-eq-p0/results/webaudio-response.json`（单滤镜基准在 `webaudio-single.json`）。
2. **mpv 实测**：`mpv-measure.mjs` 为每个采样率生成单位脉冲 WAV（44.1/48/96 kHz 为 16384 帧，192 kHz 为 32768 帧，脉冲在第 512 帧、幅度 0.5），以
   `mpv --af=lavfi=[...] --ao=pcm --ao-pcm-file=out.wav --audio-format=float`
   离线渲染（仓库 `electron/hifi/mpvArgs.cjs` 的 `buildMpvArgs` 生成 BASE_ARGS 后再加离线参数）；用 `pcm-util.mjs` 读回浮点 WAV，围绕脉冲做 DFT 得到 52 个频点的相对参考（无滤镜）增益（dB），与 WebAudio 真值逐点相减，统计：
   - `maxBandErrDb`：10 个频段中心频点上的最大绝对误差；
   - `maxFullErrDb`：20 Hz–20 kHz 全部 52 个频点上的最大绝对误差。
3. **三个变体对比**：
   - `native-s`：原生 lavfi，shelf 用 `t=s:w=1`：`lowshelf=f=31:g=..:t=s:w=1`、`equalizer=f=..:t=q:w=1.4:g=..`、`highshelf=f=16000:g=..:t=s:w=1`；
   - `native-q`：原生 lavfi，shelf 错用 `t=q:w=1.4`（用于验证 WebAudio 的 Q 被忽略）；
   - `biquad`：FFmpeg `biquad` 滤镜，按 WebAudio 公式在源采样率算系数（备选方案评估）。
4. 全部 4 个采样率 × 13 配置 × 3 变体 = 156 条记录保存在 `results/mpv-response.json`；汇总脚本 `summarize-fr.mjs`。

### 2.4 mpv 行为实验方法

- `mpv-ipc.mjs`：用 Node 启动 mpv，参数先走仓库 `electron/hifi/mpvArgs.cjs` 的 `buildMpvArgs`（BASE_ARGS 含 `--no-config`、`--replaygain=no`、`--af=`、`--gapless-audio=weak`、`--audio-stream-silence=yes`、`--audio-exclusive=yes` 等），再附加 `--input-ipc-server=\\.\pipe\folia-p0-*`、`--log-file=...`；通过 JSON IPC 发 `loadfile` / `set_property af` / `get_property` / `observe_property`，并保存 mpv 完整日志与 IPC 记录。
- 真实设备用例：加 `--audio-device=wasapi/{864dda36-0772-4822-aeb8-bf377ebe75ee}`、`--mute=yes`；`exclusive=true` 时 BASE 自带 `--audio-exclusive=yes`，共享用例显式覆盖为 `--audio-exclusive=no`（经 `makeArgs` 实现）。
- 离线/协议用例：`ao=pcm`（渲染 WAV 校验）与 `ao=null`（观察属性/格式），均与真实设备结论分开标注。

### 2.5 复现命令

在仓库根目录（或 `.tmp/hifi-eq-p0/` 目录）用仓库自带 Node 执行；脚本互相用相对路径引用，故建议 `cd .tmp/hifi-eq-p0` 后运行：

```powershell
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\gen-audio.mjs
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\webaudio-probe.cjs
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\verify-formula.mjs
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\mpv-measure.mjs
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\summarize-fr.mjs

D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-hot-wasapi.mjs     # 真实 WASAPI 独占 + 共享热更新
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-timing.mjs         # 时机 A/B/C/D + passthrough
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-invalid-wasapi.mjs  # idle 预设 + 无效滤镜
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-paused-wasapi.mjs exclusive
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-dop-hot.mjs         # DoP 播放中热更新 af
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-misc.mjs 6ch       # 6 声道
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-misc.mjs dop       # DoP 分支
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-misc.mjs clip      # 削波
D:\Code\Env\Dev\folia-lite\.runtime\node\node.exe .tmp\hifi-eq-p0\test-misc.mjs cpu       # CPU
```

注：`test-timing.mjs` 的确切文件名/参数如与上述略异，以 `.tmp/hifi-eq-p0/` 下现有脚本为准（该目录下有 `test-timing.mjs` 及 `mpv-ipc.mjs` 等）。脚本均使用绝对路径 `C:\Program Files\MPV Player\mpv.exe`，不依赖 PATH。

---

## 3. 滤镜与频响对齐

### 3.1 结论：原生 lavfi 架式参数必须是 `t=s:w=1`

WebAudio 的 lowshelf/highshelf **忽略 Q**，固定斜率 S=1（等价 alpha = sin(w0)/2·√2）。FFmpeg `lowshelf` / `highshelf` 的 `t` 是宽度类型（`q` / `o` / `s` / `k`），不是 biquad 的 Q；令 `t=s:w=1` 即斜率 S=1，与 WebAudio 完全对应：

- 第 0 段：`lowshelf=f=31:g=<g0>:t=s:w=1`
- 中间 8 段：`equalizer=f=<f>:t=q:w=1.4:g=<g>`
- 第 9 段：`highshelf=f=16000:g=<g9>:t=s:w=1`

整条链：`lavfi=[lowshelf=f=31:g=6:t=s:w=1,equalizer=f=62:t=q:w=1.4:g=5,...,highshelf=f=16000:g=2:t=s:w=1]`（以 48 kHz 的 `bass` 为例）。

### 3.2 门禁结果（native-s vs Chromium WebAudio）

门禁：频段中心最大误差 ≤0.5 dB，全频带（20 Hz–20 kHz）最大误差 ≤1.0 dB。

| 采样率 | native-s 频段中心最大误差 | 位置（配置@频率） | native-s 全频带最大误差 | 位置 | 门禁 |
|---|---|---|---|---|---|
| 44100 Hz | 0.0233 dB | bass@31 Hz | 0.0238 dB | max_boost@46.439 Hz | 通过 |
| 48000 Hz | 0.0271 dB | max_cut@62 Hz | 0.0322 dB | max_cut@65.047 Hz | 通过 |
| 96000 Hz | 0.0723 dB | max_boost@31 Hz | 0.0746 dB | max_boost@33.154 Hz | 通过 |
| 192000 Hz（加分） | 0.5227 dB | radio@62 Hz | 0.7144 dB | radio@20 Hz | 频段中心单项略超 0.5 dB；全频带通过 1.0 dB |

#### 逐配置明细（native-s，单位 dB；格式「频段中心最大误差 / 全频带最大误差」）

| 配置 | 44.1k band | 44.1k full | 48k band | 48k full | 96k band | 96k full | 192k band | 192k full |
|---|---|---|---|---|---|---|---|---|
| bass | 0.0233 | 0.0237 | 0.0115 | 0.0161 | 0.0247 | 0.0691 | 0.0849 | 0.1155 |
| flat | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| hall | 0.0040 | 0.0102 | 0.0213 | 0.0227 | 0.0058 | 0.0113 | 0.1734 | 0.5191 |
| lofi | 0.0076 | 0.0080 | 0.0038 | 0.0159 | 0.0027 | 0.0076 | 0.1091 | 0.1094 |
| max_boost | 0.0182 | 0.0238 | 0.0260 | 0.0263 | 0.0723 | 0.0746 | 0.1659 | 0.3639 |
| max_cut | 0.0035 | 0.0097 | 0.0271 | 0.0322 | 0.0319 | 0.0464 | 0.3362 | 0.3434 |
| mixed_extreme | 0.0024 | 0.0042 | 0.0121 | 0.0283 | 0.0238 | 0.0399 | 0.2661 | 0.2695 |
| quiet | 0.0150 | 0.0177 | 0.0072 | 0.0080 | 0.0165 | 0.0721 | 0.1245 | 0.2079 |
| radio | 0.0065 | 0.0157 | 0.0235 | 0.0246 | 0.0300 | 0.0300 | 0.5227 | 0.7144 |
| single_high_cut | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| single_low_boost | 0.0079 | 0.0079 | 0.0069 | 0.0162 | 0.0456 | 0.0506 | 0.0465 | 0.0524 |
| single_peak_boost | 0 | 0 | 0 | 0 | 0 | 0.0001 | 0 | 0 |
| vocal | 0.0031 | 0.0092 | 0.0195 | 0.0208 | 0.0243 | 0.0702 | 0.1001 | 0.1003 |

### 3.3 变体对比与备选评估

| 变体 | 44.1k 最差（band/full） | 48k 最差 | 96k 最差 | 192k 最差 | 结论 |
|---|---|---|---|---|---|
| native-s（推荐） | 0.0233 / 0.0238 | 0.0271 / 0.0322 | 0.0723 / 0.0746 | 0.5227 / 0.7144 | 必测三率全达标，余量大 |
| native-q（错误 shelf 参数） | 3.0546 / 4.2113 | 3.0505 / 4.2167 | 3.0907 / 4.3444 | 2.9437 / 4.1451 | 不达标（最高 3.09 / 4.34 dB） |
| biquad（FFmpeg 备选） | 0.0233 / 0.0238 | 0.0271 / 0.0322 | 0.0613 / 0.0722 | 0.4995 / 0.5645 | 必测三率达标，与 native-s 同数量级；192k 仍在边界 |

- `native-q` 的大误差在 44.1/48/96/192 kHz 全部出现（1.4–3.09 dB band / 2.4–4.34 dB full），证明 shelf 的 Q 语义是唯一关键差异；不是测量误差。
- `biquad` 备选在 44.1/48/96 与 native-s 几乎同一精度（部分配置误差值完全相同），在 192 kHz 略低但仍接近 0.5 dB（radio@62 Hz 0.4995 dB）。由于 native-s 已满足必测门禁且链更简单、不需要在渲染侧按源采样率算系数与下传，**本轮推荐原生 lavfi**；192 kHz 问题已由下节的 `precision=f64` 解决，不再需要 biquad 备选。
- 192 kHz 误差偏大（连 `biquad` 也同步变大）已定位为浮点精度问题，见下节。
- 上表是**默认精度**下的历史对照；生产链固定加 `precision=f64`。2026-12-30 拍板后，192 kHz 与 44.1/48/96 kHz 同为必测硬门禁，f64 链在四率 × 13 配置下误差均为 0.0000 dB。

#### 192 kHz 根因与 `precision=f64` 修复（2026-12-30 追加）

- **根因**：FFmpeg `af_biquads.c` 的 `precision` 选项默认 `auto`；mpv 送入 lavfi 的是 FLTP（float planar），biquad 于是选用单精度 `float` 系数与状态做双二阶递归运算。192 kHz 下低频频段的归一化角频率很小（62 Hz 约 0.002 rad/sample），双二阶极点靠近单位圆，递推对系数/状态舍入的敏感度随采样率升高，10 段串联后累积成约 0.5–0.7 dB 偏差；`biquad` 滤镜即使系数按高精度计算，在输入端是 FLTP 时仍走单精度处理，所以同样在边界附近。
- **证据**：`debug-nofilter.mjs` 确认无滤镜路径完全一致；JS 侧 float32 系数仿真只有约 0.1–0.15 dB 偏差，说明单精度处理是整个链路的解释方向；`debug-precision-opt.mjs` 在 192 kHz 下对比 `precision=auto/f32/f64`，default/f32 仍为 0.5227/0.7144 dB，f64 降到 0.0000 dB。
- **修复**：在每段 lavfi 滤镜后追加 `:precision=f64`（`debug-precision-opt.mjs` 已验证 `lowshelf` / `equalizer` / `highshelf` 均接受）。`measure-192-f64.mjs` 对 44.1/48/96/192 kHz × 13 种配置做全量对比，所有 band/full 误差均为 0.0000 dB（4 位小数）。
- **热更新验证**：`test-hot-wasapi-f64.mjs` 用 f64 串重复真实 WASAPI 独占/共享热更新测试（切换预设、单段 ±12 dB、清空/恢复、暂停中修改、重复同串），两种模式均无 AO reopen、0 条 under-run、输出格式/声道不变、位置连续；与默认精度测试一样全程 `--mute=yes`。
- **代价/注意**：双精度滤波多出的浮点运算量未单独量化（数量级应仍远低于实时单核开销）；`precision` 是滤镜初始化选项，但生产路径本来就在 `af` 变化时重建滤镜串，不需要运行时修改参数。本机没有接受 192 kHz 的 WASAPI 端点，真实 192 kHz 独占仍未测。

### 3.4 关闭 / 平直 / 0 增益段

- **关闭或全平直**：不挂任何滤镜，把 `af` 置为 `""`（或 `[]`）。实测 `af=""` 与 `af=[]` 均被接受，用户滤镜列表为空；不能发 `lavfi=[]`（解析失败）。
- **0 增益段是否省略**：响应上等价，但非逐位相同。实测（48 kHz 合成噪声/信号，192000 采样点）：
  - 基线 `--af=` vs 不带 `--af` 参数：`maxAbsDiff = 0`，`diffCount = 0`，逐位相同；
  - 基线 vs 重复 `--af=`：`maxAbsDiff = 0`，`diffCount = 0`；
  - 基线 vs 只加一段 `equalizer=f=1000:t=q:w=1.4:g=0`：`maxAbsDiff = 1.341e-6`，`diffCount = 188,767`；
  - 基线 vs 全 10 段 `g=0`：`maxAbsDiff = 1.693e-4`，`diffCount = 191,987`（峰值 0.299996 → 0.300048）。
- 因此：**0 增益频段省略是推荐的（更省 CPU、行为等价）**；保留 `g=0` 的频段在数值上有 ~1e-4 量级浮点差异，理论上 biquad 的 0 dB 响应是恒等，但不应依赖其逐位透明。

---

## 4. mpv `af` 行为、设置时机与热更新

以下所有真实设备用例均使用仓库 `buildMpvArgs` 的 BASE_ARGS（`--no-config`、`--replaygain=no`、`--af=`、`--gapless-audio=weak`、`--audio-stream-silence=yes`、`--audio-exclusive=yes` 等），并显式指定 `--audio-device=wasapi/{864dda36-...}`、`--mute=yes`；保留原始日志与 IPC JSON 于 `.tmp/hifi-eq-p0/logs/`、`results/`。

### 4.1 设置时机与推荐调用顺序

| 场景 | 结果 | 证据 |
|---|---|---|
| **idle（未 loadfile）设置有效 `af`** | 接受，`error:success`；保留到 `loadfile`；加载时滤镜图在 AO 初始化前构建，播放从第一个样本起经过滤镜 | `test-invalid-wasapi.mjs`：idle `set_property af` success；之后 loadfile 日志中 filter graph 在 `AO: [wasapi]` 之前构建；`audio-out-params` 出现后播放正常 |
| **loadfile 后、暂停阶段设置**（`--pause=yes`） | 接受；`pause=true` 时 AO 已建（`core-idle=true`、`time-pos=0`），set af success，随后 `unpause` 后 `time-pos` 从 0 前进到 0.65→1.17 s；0 under-run、无 AO reopen | `test-paused-wasapi.mjs exclusive`（`results/paused-wasapi-exclusive.json`） |
| **开始播放后再设置**（脉冲测试 A/B/C/D） | A（load 前 set，IPC）：输出 16384 帧，脉冲/滤波后第一帧仍在第 512 帧，说明**从首样本即滤波、0 额外延迟**。C/D（不暂停，load 后等 `audio-out-params` 或 `file-loaded` 再 set）：脉冲（在 0.34 s 处）已经越过，`firstFilteredFrame = -1`，首段音频漏过 EQ。B（`--pause=yes` + `ao=pcm` 离线）输出 0 帧——这是 `ao=pcm` 离线不等待 unpause 的限制，不能据此否定暂停顺序；暂停顺序以真实 WASAPI 用例为准 | `results/timing-and-passthrough.json`、`logs/mpv-timing-*.log` |

**推荐顺序**：

1. 首选：会话处于 idle / 无文件（或启动参数）时先 `set_property af <合法的 lavfi 字符串或 "">`，再 `loadfile`。已验证幂等且首音符生效。
2. 若必须在 `loadfile` 后设置（例如切换曲目期间已 loadfile 但尚未 unpause）：保持 `pause=yes`，在 unpause 之前完成 `set_property af`。
3. 不要等 unpause/实际出声后再补设 EQ（首段会漏）；若用户是在播放中打开 EQ，则按热更新处理（从设置时刻起后续音频经过滤镜，开头已播部分不追溯）。

### 4.2 播放中热更新（真实 WASAPI 独占 + 共享）

测试脚本 `test-hot-wasapi.mjs`，10 s 合成音频，顺序执行 10 次 `af` 变更：挂 `bass` → **重复同串** → 切 `radio` → 单段 `+12` → 清空 `""` → 恢复 `bass` → 清空 `[]` → 恢复单段 `+12` → 暂停中设 `radio` → 恢复 `bass`。

| 指标 | 独占（`--audio-exclusive=yes`） | 共享（`--audio-exclusive=no`） |
|---|---|---|
| `set_property af` 响应 | 全部 `error:success`，IPC 往返 0–3 ms | 全部 success，0–2 ms |
| `current-ao` | 始终 `wasapi` | 始终 `wasapi` |
| `audio-exclusive` | 始终 `true` | 始终 `false` |
| `audio-out-params` | 始终 48000 / stereo / 2ch / **s32** | 始终 48000 / stereo / 2ch / **float** |
| `audio-params`（decoder 侧） | 始终 48000 / stereo / **float** | 始终 48000 / stereo / **float** |
| `audio-out-params` 属性变更次数 | 2（加载出现一次、EOF 清空一次；热更新期间不变化） | 同左（仅 2 次） |
| `time-pos` | 单调前进，约 0.86 → 5.18 s | 单调前进，约 0.89 → 5.20 s |
| under-run 日志 | **0** | **0** |
| AO reopen / `ao-reopen` | **0**（`Uninit wasapi` 仅出现在启动对齐重试与退出） | **0** |
| 结论 | 添加/切换/清空/恢复/暂停中修改均未重开 AO、未改变输出格式、未断流 | 同左 |

日志层面细节（`logs/mpv-hot-exclusive.log`）：

- 10 次 `Set property: af=...` 中，7 次触发 `Setting option 'graph'`（真正新建滤镜图）；**重复同一字符串**（第 2 次 `set-A-bass-dup`）只记录 `Set property: af=... -> 1`，没有 graph 构建、没有用户滤镜列表重建，也没有 resampler 重初始化 → **mpv 忽略相同值，不重建**。
- 清空 `af=""` 与 `af=[]` 都会把用户滤镜列表清空（不再出现 graph 重建），并在独占下触发一次 `swresample` 的 `format change, reinitializing resampler`（滤镜链变化导致内部格式变化）；重新挂载时也会重建滤镜图/重初始化 resampler。**全程没有 AO 层 init/uninit 重建，没有 `ao-reopen`，没有 under-run**（`reinitializing resampler` 6 次，均为滤镜/swresample 层，不是设备重开）。
- 全部 10 次设置返回后 `get_property af` 均立即反映新图或 `[]`。
- 暂停中设置（`while-paused-set-B`）在日志里出现 graph 设置 + 用户滤镜列表，但 resampler 重初始化推迟到 unpause；unpause 后时间继续前进、无 under-run、无 AO reopen。
- 共享模式同样 `current-ao=wasapi`、`audio-exclusive=false`、输出 `float` 不变、0 under-run、0 AO reopen；变化会触发 swresample 重初始化（日志同样有格式重初始化），不重开设备。

**关于 `--audio-stream-silence=yes`**：上述用例 BASE 自带该参数，所有 `af` 变更、暂停/恢复、清空/恢复均未出现 under-run 或 AO reopen；与 `docs/plans/hifi-stream-silence-report.md` 结论一致（静音由播放流内 silence 承担，不新增 AO 占用）。本轮测试规模是每个模式 10 次 `af` 变更，**不是**计划中要求的「≥50 次真实拖动」探针；上线前仍需按 `AGENTS.md` 跑 `dev/perf/app/` 探针并人工试听。

### 4.3 无效滤镜 / 重复设置 / 清空

- **重复设置同一字符串**：mpv 视为无变化，不重建（见 §4.2）；`af` 值读取仍正常。
- **无效滤镜串在 idle 设置**：`set_property af` 返回 success（延迟到 loadfile 才解析）；之后 `loadfile` 直接失败：日志有
  `Error parsing filterchain 'no_such_filter=1'`、`Creating filter 'lavfi' failed.`、`Audio filter initialized failed!`、`finished playback, no audio or video data played (reason 4)`，`core-idle=true`、`audio-out-params` 不可用。**即：idle 接受不等于合法，必须保证发出的图一定合法，否则会毒化下一次加载。**
- **播放中设置无效滤镜**（真实 WASAPI 独占/共享各测一次）：`set_property af` 仍返回 success（IPC 层不校验），日志报
  `AVFilterGraph: Error parsing filter chain`、`Creating filter 'lavfi' failed.`；但 `current-ao` 仍为 `wasapi`、`audio-out-params` 不变（独占 s32 / 共享 float）、`time-pos` 继续前进（独占 0.234 → 1.174 → 2.064 → 2.794 s；共享同样连续），**0 under-run、0 AO reopen**。这期间滤镜子链未成功初始化（`af` 属性显示新串但新滤镜未生效）；随后设置合法链会重新输出 `User filter list` 并生效。**产品实现应只发送由数值增益生成的合法串，并在本地做白名单/数值校验，避免把错误串送进 mpv；推荐关闭/失败时统一发送 `af=""`。**
- **清空行为**：`af=""` 与 `af=[]` 都等价于关闭用户滤镜（清除 lavfi）；关闭后独占输出仍为 s32、共享为 float，后续重新挂载正常。

### 4.4 6 声道

- 合成 6 声道 48 kHz WAV（96000 帧，6 个声道各 100/200/400/800/2000/5000 Hz 正弦，幅度 0.1）。
- `ao=pcm` 离线对比：无滤镜与挂 `bass` EQ 的输出均为 **6 声道 / 48000 Hz / 96000 帧**，声道数保持 6；逐声道独立滤波（峰值变化：ch0 0.100→0.168、ch1→0.142、ch2→0.121、ch3→0.105、ch4→0.097、ch5→0.104；`maxAbsDiff` 0.0153–0.0772）。
- `ao=null` IPC：loadfile 前/设置 EQ 后/清空后 `audio-out-params` 始终 `{samplerate:48000, channel-count:6, channels:"5.1", hr-channels:"5.1", format:"float"}`（`current-ao:"null"`）；日志显示滤镜前后仅内部 `floatp -> float` 转换，不改变声道数和采样率。真实 WASAPI 6 声道设备未在本机测试（见 §8）。

### 4.5 DoP 分支（`--audio-spdif=dsd`）

用仓库 BASE_ARGS 加 `--audio-spdif=dsd`，分别以 PCM 与合成 DSF（DSD64 2.8224 MHz，stereo，标准静音模式字节 0x69/0x96；离线解码验证 352.8 kHz 输出 655360 帧、status 0）测试：

| 输入 | 输出/设备 | 解码器与格式 | EQ (`af`) 行为 | 结果 |
|---|---|---|---|---|
| PCM 48k + `--audio-spdif=dsd` | `ao=null` | PCM decoder，输入 float 48k | lavfi 正常应用 | EQ 生效 |
| PCM 48k + `--audio-spdif=dsd` | WASAPI 独占 | PCM 解码，输出 s32 48k（`audio-spdif` 属性显示 `dsd` 但未做 DoP 直通） | `af` 正常生效；播放中后设 `af` 也 success，输出格式不变、无 reopen/无 underrun | **PCM 不受 DoP 开关影响，正常 EQ** |
| DSF + `--audio-spdif=dsd` | `ao=null` / 不支持 DoP | 回退 PCM（`dsd_lsbf_planar` → 352800 Hz，内部 dsd→s16p），lavfi 正常 | EQ 在 352.8 kHz 解码路径上生效 | 回退路径可滤波 |
| DSF + `--audio-spdif=dsd` | **WASAPI 独占** | 解码器 `dop`，`audio-out-params` / `audio-params` 均为 `176400 Hz stereo dop`；WASAPI 独占接受 `stereo dop @ 176400 -> s32 (32/24 bits) @ 176400 (exclusive)` | lavfi 在 `dop` 采样格式上初始化失败：`could not initialize filter pads` → `Disabling filter lavfi.00 because it has failed.`；播放继续，无 reopen/无 underrun | **DoP 流无法应用 lavfi EQ，mpv 自动禁用该滤镜** |
| DSF DoP 播放中 `set/clear/set af` | WASAPI 独占 | 始终 `current-ao=wasapi`、`176400 stereo dop` | 每次设合法 lavfi 仍因 `dop` 失败而被自动 Disabling；清空正常；`time-pos` 0→1.99 s 连续，0 underrun、0 AO reopen | 热更新不会破坏 DoP 播放，但 EQ 不会生效 |

**DoP 分支结论**：计划里「若 mpv 可以同时挂 `af` → 仅 DoP 曲目禁用 EQ；若拒绝/不可控 → DoP 模式全局不应用 EQ」。实测是：**mpv 不拒绝、也不破坏播放，但 lavfi 对 `dop` 格式无法初始化并自动禁用（可控、以错误日志为代价）**。因此推荐：

- **按「仅 DoP 曲目禁用 EQ」实现**（不需要全局禁用）。可在渲染/主进程根据曲目格式（`audio-params.format === 'dop'` 或已知 DSD+DoP 模式）把 `af` 清空；这样既保持 DoP 直通、又避免每次起播 DoP 都在日志里报 lavfi 失败。
- 如果实现上选择全局保留 EQ 链（不显式分支）：已实测 DoP 曲目仍可比特直通且不重开 AO/不断流，功能可用，但日志会出现 `Disabling filter lavfi.00 because it has failed.`，不建议作为正式方案（错误日志会掩盖真故障）。

**未验证**：本机 Realtek 端点接受了 DoP 格式协商，但测试全程 `--mute=yes`，且 DSF 是合成静音模式文件；无法确认真实 DSD DAC 能正确解码该 DoP 流并出声。需在带 DoP 能力的 DAC 上用真实 DSF 曲目试听/录音复核。

---

## 5. 其他检查

### 5.1 额外延迟 / 脉冲位置

数字 IIR 滤镜无预读；脉冲测试（48 kHz，脉冲在第 512 帧）在「load 前设 `af`」的情况下，输出脉冲/滤波后第一帧仍在第 512 帧（`firstFilteredFrame=512`，输出帧数 16384 不变），**无额外采样延迟**。播放路径整体缓冲延迟不属于滤镜引入，本轮未单独测量。

### 5.2 CPU 开销（粗略）

`test-misc.mjs cpu`：30 s 48 kHz stereo float32 合成噪声，`mpv --ao=pcm --ao-pcm-file=... --untimed --audio-format=float`，每次 4 轮（丢弃 1 轮预热，取 3 轮），记录整文件墙钟时间：

| 场景 | 3 轮耗时（ms） | 最小 / 中位（ms） | 相对无滤镜 |
|---|---|---|---|
| 无滤镜 | 123.3 / 125.0 / 125.9 | 123.3 / 124.6 | — |
| native 10 段（max_boost 全开） | 159.2 / 172.0 / 157.3 | 157.3 / 164.7 | +27.6%（最小） |
| biquad 10 段 | 157.3 / 142.2 / 156.4 | 142.2 / 149.7 | +15.3%（最小） |

绝对量级：10 段原生滤镜整轨 30 s 约 157 ms（≈5.2 ms/每秒音频），即实时单核约 0.5% 量级；这是离线共享机器墙钟测量，未做 CPU 绑核/功耗隔离，且不含滤镜图创建开销，仅作数量级参考。

### 5.3 满幅输入 + 高增益削波（记录事实，未做 preamp 决策）

`test-misc.mjs clip`：将 48 kHz 合成复合音归一化到峰值 1.0（144000 帧 stereo），挂 `max_boost`（10 段全 +12 dB）：

| 输出 | 峰值 | 峰值 dBFS | >1.0 采样 | 达到/超过满刻度采样 |
|---|---|---|---|---|
| 无滤镜 float | 1.000 | 0.00 dBFS | 0 | 120 / 288000（0.042%） |
| 挂 EQ float（`ao=pcm`） | 6.797 | +16.65 dBFS | 199,560 / 288000（69.29%） | 69.29% |
| 挂 EQ `s32`（与 WASAPI 独占输出格式一致） | 1.000（硬削） | 0.00 dBFS | 0（已被钳位） | 199,560 / 288000（69.29%） |

事实：相邻频段叠加使全 +12 dB 的加权峰值远高于 +12 dB（本信号达 +16.65 dBFS）；mpv 不会自动加 preamp/限幅，独占 `s32` 输出（以及 WebAudio destination 的 ±1 钳位）会硬削，本测试下 69.3% 采样顶满。本轮未做 WebAudio 同输入录波对比，也未决定 preamp/limiter 策略；是否需要自动 preamp 由产品决策。

---

## 6. 推荐方案（给后续实现）

1. **滤镜链**：使用原生 lavfi 10 段链，每段追加 `precision=f64`：
   - `lowshelf=f=31:g={g0}:t=s:w=1:precision=f64`
   - `equalizer=f={f}:t=q:w=1.4:g={gi}:precision=f64`（f = 62/125/250/500/1000/2000/4000/8000）
   - `highshelf=f=16000:g={g9}:t=s:w=1:precision=f64`
   - 拼成 `lavfi=[...]`；**增益为 0（按数值判等）的频段省略**；全部为 0 或 EQ 关闭时 `af=""`（不能用 `lavfi=[]`）。
   - 数值做合法性校验与范围钳位（±12 dB、Q=1.4、固定中心频率），不要拼接来自外部/未经校验的字符串。
   - 192 kHz 是硬门禁采样率之一；其 0.5227 dB 偏差已由 `precision=f64` 消除，所有采样率下全配置误差为 0.0000 dB，无需 `biquad` 备选链。
2. **设置时机**：
   - 起播/切歌：在 idle 或新 `loadfile` 之前设置 `af`（或至少在 `pause=yes` 期间、unpause 之前）；确保首音符经过滤镜。
   - 播放中调整：直接 `set_property af <新串>` 即可；相同串可跳过发送（省一次 IPC，但 mpv 自身也会忽略）；不需要 `ao-reload`、不需要动 `audio-exclusive`。
3. **DoP**：按曲目 DoP 分支将 `af` 置空（检测 `dop` 格式/DSD DoP 模式）；PCM 曲目保持正常 EQ。若暂时不做分支，保留链也不会破坏 DoP 播放，但会多出自动禁用日志。
4. **防护**：永远不要发送未验证的 lavfi 串；idle 时错误串会毒化下一次 loadfile。非法/异常配置统一回退到 `af=""`。
5. **仍需补做的验证（不在 Phase 0 环境能力内）**：
   - 在 `dev/perf/app/` 用 ≥50 次真实拖动 + 连切十首 + 播放中连续调 EQ，人工试听并在干净状态复测（本次仅做 10 次/模式的 `--mute=yes` 日志/状态验证）。
   - 真实 6 声道 / 192 kHz 端点（若有）的 WASAPI 独占验证。
   - f64 精度下的 CPU 开销测量（离线粗测）与真实 192 kHz WASAPI 端点验证（本机端点不支持）。
   - 真实 DoP DAC 上的 DSF 播放与滤波位深验证。
   - WebAudio 与 mpv 在满幅高增益下的削波波形/听感对比，决定 preamp 策略。

---

## 7. 未验证缺口（如实列出）

1. **无听感/loopback 证据**：真实 WASAPI 用例全程 `--mute=yes`；「0 under-run / 0 AO reopen / 位置连续」是 mpv 日志与 IPC 证据，不能证明人耳听不到任何瞬时异常；也未在播放中做 ≥50 次真实 seek 的探针。
2. **192 kHz**：已纳入硬门禁。默认 `precision=auto`（FLTP 单精度）下 native-s 在 `radio` 62 Hz 为 0.5227 dB（全频带 0.7144 dB）；根因已定位，生产链 `precision=f64` 后 44.1/48/96/192 kHz 全配置频响误差 0.0000 dB，真实 WASAPI 热更新（独占/共享、静音）也通过；尚缺真实 192 kHz WASAPI 端点验证。
3. **DoP**：仅用合成 DSF 静音模式文件，端点为本机 Realtek（协商接受 `dop 176400`）；未在真实 DSD DAC 上验证解码正确性/出声，未测真实 DSD 音乐的 EQ 分支切换瞬时行为（如 DoP↔PCM 切歌时清空/恢复 `af`）。
4. **6 声道**：仅在 `ao=pcm` 离线与 `ao=null` 下验证声道数保持；未在真实 6 声道 WASAPI 设备上验证。
5. **削波**：仅测 mpv 侧 float/s32；未做 WebAudio 同输入录波对比与 preamp 决策。
6. **CPU**：离线墙钟粗测，共享机器、未绑核、仅 30 s 样本；不是功耗/实时线程调度测量。
7. **范围**：未改任何产品代码；未运行全量测试/探针（按 Phase 0 约束）；未提交 git。

---

## 8. 附件：脚本与数据索引

以下均在 `D:\Code Env\Dev\folia-lite\.tmp\hifi-eq-p0\`（临时目录，未入库）：

- `gen-audio.mjs`：生成合成测试音频（`audio/`：复合热音、噪声、6 声道、44.1/48/96/192 kHz 脉冲与正弦等）。
- `eq-model.mjs`：10 段频率/Q/预设增益表、`nativeFilters(gains,'native-s'|'native-q')`、`biquadFilters(gains, rate)`、解析响应公式、频点网格。
- `pcm-util.mjs`：WAV 读写、`channel()`、`dftGainDb()`、`compare()`、`peak()`。
- `webaudio-probe.cjs`：Playwright Chromium `BiquadFilterNode.getFrequencyResponse` 真值（输出 `results/webaudio-response.json`、`webaudio-single.json`）。
- `mpv-measure.mjs`：mpv 脉冲渲染 + 52 频点对比（输出 `results/mpv-response.json`）。
- `summarize-fr.mjs`：频响汇总表。
- `verify-formula.mjs` / `analyze-single.mjs` / `debug-192k.mjs`：公式验证与单激励/192k 分析辅助脚本。
- `debug-precision.mjs` / `debug-nofilter.mjs` / `debug-single-192.mjs` / `debug-precision-opt.mjs`：192 kHz 根因定位（单精度仿真、无滤镜对照、native 与 biquad 对比、`precision=auto/f32/f64` 对比）。
- `measure-192-f64.mjs`：44.1/48/96/192 kHz × 13 配置的 f64 全量频响复测（可传采样率参数，默认 192000）。
- `test-hot-wasapi-f64.mjs`：f64 串的真实 WASAPI 独占/共享热更新测试（`results/hot-f64-exclusive.json`、`hot-f64-shared.json`，日志 `logs/mpv-hot-f64-*.log`）。
- `mpv-ipc.mjs`：mpv JSON IPC 与 BASE_ARGS 封装（调用仓库 `electron/hifi/mpvArgs.cjs`）。
- `test-hot-wasapi.mjs`：真实 WASAPI 独占/共享热更新（`results/hot-exclusive.json`、`hot-shared.json`，日志 `logs/mpv-hot-*.log`）。
- `test-timing.mjs`：脉冲时机 A/B/C/D + passthrough + 无效滤镜（`results/timing-and-passthrough.json`、`logs/mpv-timing-*.log`、`mpv-invalid-*.log`）。
- `test-invalid-wasapi.mjs`：idle 预设 + 播放中无效 `af`（`results/invalid-wasapi-exclusive.json`、`invalid-wasapi-shared.json`，日志 `logs/mpv-invalid-wasapi-*.log`）。
- `test-paused-wasapi.mjs`：暂停加载→设 `af`→unpause（`results/paused-wasapi-exclusive.json`，日志 `logs/mpv-paused-wasapi-exclusive.log`）。
- `test-dop-hot.mjs`：DoP 播放中设/清 `af`（`results/dop-hot.json`，日志 `logs/mpv-dop-hot.log`）。
- `test-misc.mjs`：`6ch` / `dop` / `clip` / `cpu` 分段测试（`results/misc.json`，日志 `logs/mpv-6ch-null.log`、`logs/mpv-dop-*.log`）。
- 原始 mpv 日志：`logs/*.log`；机器可读结果：`results/*.json`。
