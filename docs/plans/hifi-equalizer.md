# 均衡器进 HiFi（mpv 原生滤镜）策划书

日期：2026-12-30
状态：已实现（Phase 1–2；产品边界、DoP 规则与 192 kHz 硬门禁已拍板；Phase 0 报告见 [hifi-equalizer-p0.md](hifi-equalizer-p0.md)；Phase 3 未静音自动探针已通过，人工听感验收待做；基线已冻结，分支 `feat/hifi-equalizer`）
前置阅读：`src/services/hifi/README.md`、`docs/plans/hifi-baseline.md`、`docs/plans/hifi-volume.md`、AGENTS.md 的音质冻结区

## 0.1 基线冻结（2026-12-30）

- 当前 `main` / `origin/main` / `HEAD` 是 `1e1647351`（Release 0.8.6-261230）；仓库内最新的 HiFi 提交是 `96a7974b2`（2026-12-24，短暂提示音 under-run 修复），包含在基线里。
- `dev` 上的 HiFi 文件树与 `main` 相同（`git diff main..dev -- <HiFi 文件>` 为空）；冻结相关文件没有未提交改动。上游 `folia-major` 的同名 HiFi 文件更旧，本仓已包含后续修复。
- 已创建基线注释标签 `hifi-eq-baseline-2026-12-30`，并从它切出新分支 `feat/hifi-equalizer`。后续所有涉及 HiFi 的改动只在这个分支上进行；工作区里原有的非 HiFi 未提交改动（metadata 等）仍保留，不要混进 HiFi 提交。

## 0. 结论

**可行，而且是值得做的增量**：把现有的 10 段均衡器从 Web Audio 的 Biquad 链平移到 mpv 的音频滤镜链（lavfi 的 EQ 滤镜），只在 HiFi 路线上生效。均衡器关闭或全段增益为 0 时完全不挂滤镜，保持原来 `--af=` 的逐位直通；启用后 UI 与信号链路如实标记为「原生处理」而非直通。

**上游没有这个特性**：上游 `folia-major` 的 HiFi 路线把 `--af=` 写死在 mpv 启动参数里，并明确说明 mpv 下绕过均衡器、音效、ReplayGain、淡入淡出等；`AudioEqualizerDialog` 在 HiFi 下只读并显示绕过说明。也就是说这不是「上游有、folia-lite 没同步」，而是两边一致的既有边界。把均衡器做进 mpv 属于本仓的增量改造，不是上游移植。

## 0.2 Phase 0 结论（2026-12-30 已完成）

完整数据与复现见 [hifi-equalizer-p0.md](hifi-equalizer-p0.md)，关键结论：

- 频响主门禁（44.1/48/96 kHz，13 种增益配置）通过：原生 lavfi 架式滤波**必须用 `t=s:w=1`**；频段中心最大误差 0.0723 dB、全频带最大误差 0.0746 dB，余量很大。误用 `t=q:w=1.4` 会到 3–4 dB，不可用。
- 192 kHz 原有一处边际超标：`radio` 预设 62 Hz 频段中心 0.5227 dB（全频带 0.7144 dB）。根因已定位为 FFmpeg biquad 默认 `precision=auto` 走 FLTP 单精度运算；每段追加 `precision=f64` 后，44.1/48/96/192 kHz 全部配置误差 0.0000 dB，真实 WASAPI 独占/共享 f64 热更新同为 0 AO reopen / 0 under-run（仍静音）。**2026-12-30 已拍板：192 kHz 纳入频响硬门禁**（真实 192 kHz WASAPI 端点仍属未覆盖缺口，见 P0 报告 §7）。
- 首选原生 lavfi，无需 `biquad` 备选。链路每段追加 `:precision=f64`：`lowshelf=f=31:g=..:t=s:w=1:precision=f64`、中间 8 段 `equalizer=f=..:t=q:w=1.4:g=..:precision=f64`、`highshelf=f=16000:g=..:t=s:w=1:precision=f64`；0 增益段省略；关闭/全平直时 `af=""`（或 `[]`），绝不发 `lavfi=[]`。
- `af` 可在 idle（loadfile 前）设置并保留到下一次 loadfile；也可在 loadfile 后暂停阶段设置；**开始出声后再设会漏音**。idle 收到无效滤镜串会毒化下一次 loadfile 播不出声，必须由主进程校验并构造合法串。
- 真实 WASAPI 独占与共享（BASE_ARGS 含 `--audio-stream-silence=yes`）下热更新：切预设、改增益、清空/恢复、暂停中改，均无 AO reopen、无 under-run、独占保持、输出格式/声道不变、位置连续；重复同串 mpv 直接忽略；清空/重挂只触发 swresample 重初始化，不重开 AO。**但全部在 `--mute=yes` 下测得，没有听感/loopback 证据，Phase 3 仍须按 AGENTS 跑 ≥50 次拖动探针并人工试听。**
- DoP：PCM 在 `--audio-spdif=dsd` 下正常 EQ；真正的 DoP 流（解码器 dop）下 lavfi 会失败并被 mpv 自动禁用，播放继续、无 reopen/underrun。结论：**按「仅 DoP 曲目禁用 EQ」实现**，检测到 DoP 曲目时清空 `af` 以消除错误日志；不需要 DoP 模式全局禁用。真实 DSD DAC 未验证。
- 6 声道离线与 `ao=null` 保持不变（真实 6 声道 WASAPI 未测）；数字滤镜无额外采样延迟；CPU 开销很小。满幅 + 全段 +12 dB 在 `s32` 输出硬削波（float 峰值 +16.65 dBFS），暂不自动加 preamp，待产品拍板。

## 1. 目标与非目标

### 要做

- HiFi（mpv）路线上可以正常使用现有的 10 段均衡器：总开关、频段推子、内置/自定义预设、自定义槽保存与重置、正在发声的模组曲线。
- 听感与 Web 引擎尽量一致：频段、增益、Q 值与 Web Audio 相同；无法做到逐样本一致，但频响差异要在可测、可接受的范围内。
- 均衡器关闭或全平直（所有增益 ≈ 0）时，不添加任何滤镜，保持现有 `--af=` 逐位直通与信号链结论。
- 信号链路、播放页徽标/说明、音频工作台、设置页和手机遥控端都如实表达「均衡器在 mpv 内处理」。
- 不破坏已有 HiFi 基线：独占输出不因为调 EQ 而重开设备，不引入咔哒、断音、under-run 风暴。

### 不做（本次范围外）

- 效果链 9 项（highpass / lowpass / drive / crush / wow / noise / width / space / punch）不搬进 HiFi，仍在 Web 引擎生效。
- 不把 ReplayGain、淡入淡出、智能过渡（automix）、分轨/伴奏、频谱、歌词视频导出等搬进 HiFi。
- 不新增第三方依赖，不新增存储键，不改音量模型与 `--volume` / `--volume-max` 语义。
- 不做多段参数式 EQ、动态 EQ、实时频谱显示等新功能。
- 不改 DSD/DoP 链路的既有行为（见 §3.6）。

## 2. 产品语义

### 2.1 「均衡器在 HiFi 生效」的定义

一个全局设置，不是两套设置。均衡器的开关、增益、预设、自定义槽和模组曲线仍只有一份，存在原键 `audio_equalizer_settings`。当前听到的曲线由 `resolveHeardAudioEqualizerSettings` 决定；这条「听到的曲线」就是下发给 HiFi 的曲线。

- 「生效」条件：均衡器总开关打开，且 10 段增益中存在绝对值超过阈值的段（阈值取 0.05 dB 即可，P0 可调）。
- 总开关打开但 10 段全为 0：UI 显示均衡器是开着的，但音频链不挂滤镜，信号链路仍显示直通，避免为了一个平坦曲线破坏直通。
- 模组曲线正在响（`curveHeard`）时：Web / HiFi 都使用模组给出的曲线；与今天一样，此时推子和预设只读，总开关仍可关闭。
- 拖动推子/预设时，仍然只在松手或选择时提交（与 `useAudioEqualizerDraft` 的草稿语义一致），不要每帧下发配置。

### 2.2 效果链是什么，为什么本次不搬进 HiFi

效果链是均衡器之后、在 Web Audio 里串联的另一组 9 个控件（`src/services/audioEffects/effectChain.ts`、`effectNodes.ts`），和 10 段均衡器共用同一个总开关，但属于更重的音色/创意处理：

| 控件 | 作用 | Web 实现 |
|---|---|---|
| `highpass` 20–2000 Hz | 切除 20 Hz 到 2 kHz 以下的低频（可用于去掉低频隆隆声） | `BiquadFilterNode` highpass，Q=0.7 |
| `lowpass` 500–20000 Hz | 切掉高频 | `BiquadFilterNode` lowpass，Q=0.7 |
| `drive` 0–1 | 软削波饱和，增加谐波/驱动感 | `WaveShaperNode`，4x 过采样，自定义曲线 |
| `crush` 0–1 | 失真/位深压缩（bit crush） | `WaveShaperNode`，自定义阶梯曲线 |
| `wow` 0–1 | 磁带抖晃（音高/延迟调制） | `DelayNode` + 延迟调制分支 |
| `noise` 0–1 | 唱片底噪（嘶声、爆豆） | 独立噪声源 + 滤波/增益支路 |
| `width` 0–2 | 立体声宽度（1 为原样） | `ChannelSplitter/Merger` 做 M/S 交叉混合，强制 2 声道 |
| `space` 0–1 | 空间混响 | `ConvolverNode` + 生成的立体声脉冲响应 |
| `punch` 0–1 | 压缩冲击感 | `DynamicsCompressorNode` + makeup 增益 |

本次不搬进 HiFi 的理由：

1. 只有高/低通是普通线性滤波；其余依赖 Web Audio 节点、自定义 JS 曲线、生成的噪声和 IR。逐项在 mpv 里复刻相当于重新实现 9 个 DSP，还要和 Web 版本听感/参数对齐，测试成本远大于均衡器。
2. 效果链的 width/space 会强制 2 声道，HiFi 目前保留多声道透传；直接套用会把 6 声道等压成 2 声道。
3. mpv/FFmpeg 有部分近似滤镜（高低通、压缩等），但非线性曲线、卷积 IR、噪声生成没有一对一等价，且 `af` 重建/动态控制会碰到与均衡器同样的音质门禁，复杂度叠加。
4. 本次目标是先让 HiFi 获得最常用、最线性的 10 段均衡器；效果链默认全部中性，可作为下一阶段单独立项（需要先定义逐项对齐标准与多声道策略）。

结论：不是永远不做，而是本轮范围只做均衡器；HiFi 下效果链保持只读并明确提示「效果链等仍在 Web 引擎生效」。（2026-12-30 用户确认）

后续已另立计划：[hifi-effects.md](hifi-effects.md) 记录效果链分 Phase 进入 HiFi 的范围、门禁与逐项支持状态；[hifi-scene-sound.md](hifi-scene-sound.md) 记录场景声线在 HiFi 下的现状、先补如实显示，以及后续接入方案。

### 2.3 HiFi 下遇到非中性效果链：两个选项的比较

总开关同时管均衡器和效果链，因此会出现「均衡器在 HiFi 生效、但效果链非中性」的组合。

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| A（建议）留在 HiFi，只应用均衡器 | 继续用 mpv；均衡器按曲线挂 `af`；效果链旁/顶部明确提示「效果链在 HiFi 下不生效」；保留一键切到 Web 的按钮 | 不打断播放、不重开输出设备；保持 HiFi 路线（独占、格式直通、DSD 等）；行为可预测；实现简单；切歌/无缝预载不受影响 | 用户开了效果却只听到均衡器，必须靠提示说清楚；效果链 UI 在 HiFi 下只读，不能拖 |
| B 自动切回 Web | 只要效果链非中性就强制 Web 引擎播放 | 效果链能听到，所见即所得 | 播放中途切换引擎要从原位置停 mpv、启 `<audio>`，可能断音/重开设备，丢掉独占；DSD 或多声道等 Web 可能不支持，导致无法播放；用户选择 HiFi 却被静默改路线；调效果/清空效果来回切会造成抖动；实现与测试成本高 |

**建议选 A**，并补两点产品化细节：

- 在 HiFi 下效果链区域显示不可用说明；如果效果链非中性，在顶部 notice/卡片中明确列出「效果链被绕过」，并提供显眼的「切到 Web 引擎」入口，让想要效果链的人一键切。
- 不自动改用户的效果链，不因为存在效果链就强行切路线；用户主动点了切到 Web 才切。
- 预设会同时写均衡器和效果链，HiFi 下选预设时二者都会存进设置，但只有均衡器部分在 HiFi 生效；说明文字要讲清楚，避免以为效果链也生效了。
- 外部播放器路线（external）保持今天的行为：全部只读。

**决定：采用方案 A**（2026-12-30 用户确认）。

### 2.4 文案与信号链路

- `HifiBypassNotice` 不再写「均衡器和音效都被绕过」，而是按状态说明：
  - 均衡器在 HiFi 生效时：「HiFi 路线：均衡器已在 mpv 内处理；效果链、频谱等仍在 Web 引擎。」
  - 均衡器关闭/平直时：「均衡器未在处理；切到 Web 引擎可使用效果链等其余功能。」
  - 仍保留「切到 Web 引擎」按钮。
- 信号链路：
  - 均衡器实际生效时，在解码之后、输出之前增加「均衡器（10 段）」处理级；结论从「原生直通」改为「原生处理」一类明确状态，不能仍自称逐位直通。
  - 均衡器关闭或平直时，链路完全回到当前的直通形态。
  - 信号链路面板脚注、播放页徽标说明同步修改；`HifiSignalPathPanel` 的固定 `bypassedNote` 要按是否应用了均衡器切换。
- 设置页「播放引擎」的 HiFi 说明文案里不再笼统写「均衡器被停用」，改为区分均衡器（可原生处理）和其余 Web 功能（被绕过）。
- 手机遥控端：`useElectronPlaybackBridge` 报给手机的 `equalizerAvailable` 在 HiFi 上也应为 true（外部播放器路线仍为 false），否则手机端会误以为 HiFi 下不能调均衡器。
- 所有新增/修改的文案走 i18n，所有语言文件一起改（`zh-CN`、`en`、`in` 等；繁中由构建转换）。

## 3. 技术方案

### 3.1 数据流

```text
useAudioSettingsStore（均衡器设置 / 模组曲线）
  -> resolveHeardAudioEqualizerSettings（已听到的增益）
  -> useHifiPlaybackBridge / App 组装 HifiEngineConfig
  -> window.electron.hifi.configure（hifi:configure）
  -> electron/hifi/hifiIpc.cjs 校验
  -> mpvSession.applyConfig：需要时设置 mpv 属性 af
  -> mpv 音频滤镜链 lavfi（均衡器）
  -> 音频输出设备
```

Web 路线的 `audioEqualizerGraph.ts` 保持不变。

### 3.2 跨进程契约

在 `HifiEngineConfig` 增加一个可选字段（名字 P0 可定，建议如下）：

```ts
equalizer?: {
    enabled: boolean;
    gains: number[]; // 固定 10 段，[-12, 12] dB
} | null;
```

- 缺省/null = 未启用或不可用（外部路线、DoP 曲目等）；渲染端总是发送解析后的「听到的曲线」。
- 只能通过现有 `hifi:configure` 下发，不新开 IPC 通道（不新增 `ipcChannels.mjs` 条目）。配置继续由 `hifiEngine.configure` 统一去重与下发，避免出现第二条状态通道。
- `electron/hifi/hifiIpc.cjs` 必须校验：10 个有限数值、范围 [-12, 12]；非法配置整包拒绝（与现有校验风格一致），不把任意字符串放进 lavfi 图。滤镜字符串只在主进程由纯函数生成。
- `src/services/hifi/hifiEngineRules.ts` 的 `isSameEngineConfig` 需要按值比较 `gains`（数组浅比较当前会误判变化），并且归一化（例如把 -0 / 0 统一成 0），否则每次 configure 都会重设滤镜。
- 两个调用点（`src/App.tsx` 的音量配置推送与 `useHifiPlaybackBridge`）必须走同一个组装函数，避免一边只改了音量、另一边没带均衡器。

备选：单独的 `hifi:set-equalizer` 通道。优点是和引擎启动配置解耦，缺点是主进程要另存一份状态并处理重启恢复；本次选「配置字段」方案。

### 3.3 mpv 滤镜实现

#### 首选：lavfi 原生滤镜

- 用 `--af=lavfi=[...]` 同等的 mpv `af` 属性，在 mpv 内部构建 10 段链，每段追加 `precision=f64`（避免 FFmpeg 默认单精度递归在 192 kHz 低频累积误差）：
  - 第 1 段（31 Hz）：低架 `lowshelf=f=31:g=<g0>:t=s:w=1:precision=f64`（Web Audio 的 shelf 忽略 Q、固定 S=1，**不能**写成 `t=q:w=1.4`）；
  - 中间 8 段：FFmpeg `equalizer=f=<f>:t=q:w=1.4:g=<gi>:precision=f64` 峰值滤波，中心频率 62/125/250/500/1000/2000/4000/8000 Hz；
  - 第 10 段（16 kHz）：高架 `highshelf=f=16000:g=<g9>:t=s:w=1:precision=f64`。
- 增益为 0 的段可以不进链；全平直/关闭时不发滤镜，保持 `--af=` 空值。
- 由 FFmpeg 自己按输入采样率计算系数，不需要在切歌/无缝预载时重建图。
- 基底参数仍保留 `--af=`（启动时为空），运行中只通过 `set_property af` 设置；不要在 `mpvArgs.cjs` 里把具体滤镜写进启动参数。

**P0 结论**：44.1/48/96 kHz 下原生 lavfi 频响误差远低于门禁，推荐直接采用；`t=s:w=1` 是关键。192 kHz 默认 `precision=auto` 下 `radio` 62 Hz 中心误差 0.5227 dB（全频带 0.7144 dB），根因是 FLTP 单精度递归；每段加 `precision=f64` 后 44.1/48/96/192 kHz 全配置误差 0.0000 dB，真实 WASAPI 独占/共享 f64 热更新 0 AO reopen / 0 under-run。详见 [hifi-equalizer-p0.md](hifi-equalizer-p0.md)。P0 还发现：不传 `--af` 与传 `--af=` 逐位相同；清空/重挂会触发 swresample 重初始化但不重开 AO；重复同串 mpv 直接忽略。

#### 备选：按源采样率计算 RBJ `biquad` 系数

192 kHz 偏差已由 `precision=f64` 消除，不再需要 `biquad` 备选。P0 曾测得 192 kHz `radio` 62 Hz 场景 biquad 在默认精度下为 0.4995 dB，根因同样是 FLTP 单精度处理；f64 下无需在渲染侧算系数与下传。

### 3.4 何时设置与更新 `af`

`mpvSession.cjs` 的 `applyConfig` 目前只对变化项发 `set_property`（device / exclusive / spdif / volume / mute），并且注释明确 audio-device、audio-exclusive、audio-spdif 的变化会重开输出。均衡器要走独立分支：

- 只有归一化后的均衡器状态变化时才设置 `af`；相同状态不重复设，避免无谓重建滤镜图。
- 第一次设置要保证在音频开始播放前完成。P0 已确认两种可行方式：idle（未 loadfile）时 `set_property af` 会被接受并保留到下一次 `loadfile`，首音符即生效且无额外采样延迟；或在 `loadfile` 后、unpause 前的暂停阶段设置。**开始出声后再设会漏掉已播音频**。idle 收到无效滤镜串会毒化下一次 loadfile（播不出声），因此主进程必须保证串合法。
- 热更新（拖动推子松手、切预设、开关、模组曲线变化）：P0 在真实 WASAPI 独占 + 共享、BASE_ARGS 含 `--audio-stream-silence=yes`、10 次/模式下验证，切预设、单段 ±12 dB、清空/恢复、暂停中改均返回 success（0–3 ms），`current-ao` 保持 wasapi，`audio-exclusive` 保持，`audio-out-params` 不变，time-pos 连续，0 under-run、0 AO reopen。**但这些测试全程 `--mute=yes`，没有听感/loopback 证据**；Phase 3 仍须按 AGENTS 跑 ≥50 次真实拖动探针并人工试听。若最终探针发现实际听感有断音/刺啦，再按本计划原则处理：不做静默延迟生效；必要时只允许在不造成设备重开的前提下改为换曲/暂停时应用并明确提示；不接受则暂停功能。
- 关闭/平直时清空 `af`（设为 `""` 或 `[]`；**绝不发 `lavfi=[]`**，它会导致 lavfi 初始化失败）；关闭瞬间也不得引发 under-run 风暴或掉独占。
- mpv 重启、会话熔断后恢复、无缝预载下一首：配置仍保存在主进程的 engine config 中，新的会话应恢复均衡器；无缝下一首沿用当前滤镜，不产生缝隙。

### 3.5 与既有约束的关系

- **冻结文件**：`mpvSession.cjs`、`mpvArgs.cjs`、`signalPath.ts`、`useHifiPlaybackBridge.ts` 等都在 AGENTS 的冻结清单里。已在用户要求下冻结最新基线 `hifi-eq-baseline-2026-12-30` 并创建 `feat/hifi-equalizer` 分支；冻结文件改动只在该分支做，改动前后跑 `dev/perf/app/` 探针并给前后对比；任何 arm / `ao-reload` 时机、`streamSilence`、音量域的改动都不在本计划内。
- **默认直通**：不开启或全平直时必须与当前基线行为逐项一致；探针既测「开 EQ」，也要测「关 EQ」无回归。
- **音量模型**：软件音量与静音仍按原路径；不改 `--volume`、不把均衡器收益折进音量。均衡器滤镜在 mpv 滤镜链里，不触碰音量域。P0 要确认开 EQ 后音量行为与无声压抖动不引入新问题。
- **独占与 Ao**：P0 中的核心否决项是设备重开/掉独占/under-run；不能因为调均衡器改变 `arm` 或 `ao-reload` 逻辑来迁就它。
- **DSP 后输出格式**：滤镜可能会改变 mpv 交给输出的音频格式/采样格式，信号链路要如实反映；如引起额外转换，也属于「已处理」预期，但不得反过来谎称直通。

### 3.6 多声道、DSD / DoP、文件格式

- 多声道：P0 用合成 6 声道文件在离线 pcm 输出与 `ao=null` 下验证声道数保持 6（各声道独立滤波）；真实 6 声道 WASAPI 设备未测，留到 Phase 3。Web 路线仍受 `stereoInput` 固定 2 声道影响，不在本次改动范围。
- **先澄清术语**：DoP（DSD over PCM）是 DSD 数据送往 DAC 的一种传输封装：把 DSD 比特打包在 PCM 帧里，并不是「比特完美」的同义词。**比特完美（bit-perfect）**指的是从源文件解码出的采样值在到达 DAC 前没有被修改：没有音量缩放、重采样、位深转换、噪声整形或任何 DSP。DoP 只是传输方式；如果整条链路对 DSD 比特没有做 PCM 解码/处理，它可以保持 DSD 的比特完整，但仍要满足设备、驱动、系统混音等条件。本项目的「逐位直通 / 原生直通」指的就是逐级检查后确认没有做这些修改。
- **均衡器与比特完美**：均衡器本身会改采样值，因此无论 PCM 还是 DSD，一旦均衡器实际生效，HiFi 路线就不再是比特完美/逐位直通；信号链路必须标成「原生处理」。只有关闭或全平直（不挂滤镜）时才回到直通结论。
- **DoP 与均衡器的冲突**：`--audio-spdif=dsd` 输出的是 DSD 比特流，均衡器滤镜不能修改比特流；要用均衡器只能把 DSD 解码为 PCM（`dsdMode='pcm'`）再处理。因此 DoP 与均衡器在同一路 DSD 输出上互斥。
- **v1 规则（P0 后定案）**：P0 证实 PCM 文件在 `--audio-spdif=dsd` 下仍正常解码并可用 EQ；真正的 DoP 流（DSF、解码器 `dop`）下 lavfi 会初始化失败并由 mpv 自动禁用，播放继续，无 reopen/underrun。因此**按「仅 DoP 曲目禁用 EQ」实现**：检测到实际走 DoP/DSD 的曲目时把 `af` 清空（避免错误日志并让行为确定），其他 PCM 曲目照常应用 EQ；不需要 DoP 模式全局禁用。真实 DSD DAC 未验证，留待后续人工验收。无论哪种，都不自动切 `dsdMode`、不中途改 `--audio-spdif`（那会重开输出，违反音质冻结区）。`dsdMode === 'pcm'` 时 DSD 解码为 PCM，均衡器正常生效。
- 无损/有损格式都走同一滤镜；不区分文件扩展名。

### 3.7 响度、削波与 preamp

- 均衡器增益上限 ±12 dB，提升段在满幅素材上可能削波。最初 v1 不自动加 preamp；**2026-12-31 已按 [equalizer-preamp-presets.md](equalizer-preamp-presets.md) 实装静态 preamp**（Web GainNode 与 HiFi `af` 最前面的 `volume=<dB>:precision=double`），自动值按曲线峰值加 0.5 dB headroom 计算，手动范围 −24…0 dB；旧设置首次加载按 gains 自动补算。
- 原 P0 对照（无 preamp）：满幅输入 + 全段 +12 dB 时，mpv float 峰值 +16.65 dBFS（69.3% 采样超过 1），`s32` 输出硬削波。实装 preamp 后同一输入自动 −19.0 dB，mpv 峰值 0.762750（−2.352 dBFS / 0% 采样顶满），Web 峰值 0.762758；两端 44.1/48/96/192 kHz 频响差最大 0.118 dB。完整读数见 [equalizer-preamp-p0.md](equalizer-preamp-p0.md)。
- 发布说明必须说明响度变化：升级后旧均衡器设置首次加载会按曲线自动补上 preamp，相对 flat 最多约 −12.6 dB；不做自动补偿，保留「恢复自动」与手动微调。

### 3.8 UI 与状态具体改动

- `src/components/audio-workspace/useAudioEqualizerDraft.ts`：
  - `routeReadOnly` 不再因 `isHifiRoute` 为真（只留 external）。
  - 均衡器相关控件在 HiFi 下可编辑；`readOnly` 对推子/预设只保留曲线正在响（`curveHeard`）与 external。
  - 效果链单独计算 `effectsReadOnly`（HiFi 下为 true），不要混用整体 `readOnly`。
  - 新增/修改注释说明 HiFi 下「听到的曲线」由实际路由决定。
- `src/components/audio-workspace/sections/ListeningSection.tsx` 与旧 `src/components/panelTab/AudioEqualizerDialog.tsx`（若仍保留）同步调整：总开关、预设、推子可用；效果链禁用并提示；`HifiBypassNotice` 接收或内部读取当前 EQ 是否在 HiFi 生效，动态换文案。
- `src/components/hifi/useHifiSignalPath.ts` 订阅已听到的均衡器设置与 `dsdMode`，把实际生效状态传给 `buildSignalPath`；`signalPath.ts` 增加处理级和对应结论（改动冻结文件需批准）。
- `HifiSignalPathPanel.tsx` 脚注与链路行按状态显示；`HifiBadge` 相关文案检查是否仍含「绕过均衡器」。
- `useElectronPlaybackBridge.ts` 的 `equalizerAvailable` 在 HiFi 下返回 true，并同步手机端状态。
- 文案：更新 `zh-CN.ts` / `en.ts` / `in.ts` 等语言中的 `hifi.player.bypassNotice*`、`hifi.signal.bypassedNote`、播放引擎设置说明，以及帮助文档里「HiFi 绕过均衡器」的段落。全部 key 与 i18n 规则一致。

## 4. 分阶段实施

### Phase 0：验证与定案（已完成，报告见 [hifi-equalizer-p0.md](hifi-equalizer-p0.md)）

1. 生成/复用测试音频（已知扫频、满幅音乐、6 声道 FLAC、DSD 文件），在独立分支做不改主线的实验脚本。
2. 验证 mpv lavfi 滤镜参数和频响（§5.1）。
3. 验证 `af` 属性的设置时机、热更新行为、独占/共享输出下的副作用（§5.2）。
4. 验证 DoP 边界：在 `--audio-spdif=dsd` 下 PCM 文件能否挂 `af`、DSD/DoP 曲目是否会被 mpv 拒绝滤镜；据此确定是「仅 DoP 曲目禁用」还是「DoP 模式下全局禁用」，并记录到本文档 §5 结果里。
5. 把读数写进本文档附录或新增 P0 结论文档，供用户拍板是否继续。

### Phase 1：契约与主进程

1. 新建纯模块（建议 `electron/hifi/equalizerFilter.cjs`）：输入 10 段增益，输出 lavfi 滤镜图字符串；全 0/关闭返回空。纯函数，单测覆盖边界（±12、-0、NaN 拒绝等）。
2. `hifiIpc.cjs` 校验字段、拒绝非法配置。
3. `mpvSession.cjs` 的 `applyConfig` 增加去重的 `af` 设置分支；保证初始加载前生效、关闭清空。
4. `types/hifi.ts` 与 `hifiEngineRules.ts` 扩展配置类型与深比较。
5. 单测：配置校验、比较函数、滤镜字符串、mpvSession 的增量属性发送（不实际启动 mpv 的纯逻辑部分）。

### Phase 2：渲染端接线与 UI

1. 组装函数统一把「听到的均衡器曲线」放进 `HifiEngineConfig`；App 与 `useHifiPlaybackBridge` 两个 configure 调用点一起接；确保模组曲线变化也会触发；拖动时不做每帧 configure。
2. 修改 `useAudioEqualizerDraft` 的 HiFi 可编辑/效果链只读逻辑。
3. 修改 UI 提示、信号链路、手机端可用性、i18n 与帮助文档。
4. 单测/组件测试：HiFi 下均衡器可操作、效果链只读、external 仍全只读；信号链路生效/关闭两种状态；`equalizerAvailable` 在 HiFi 为 true；配置组装包含正确曲线。

### Phase 3：真实探针与验收

1. 按 AGENTS 音质区要求在 `feat/hifi-*` 分支跑既有 `dev/perf/app/` 探针，给出改动前后读数。
2. 手动/自动化检查：独占下切 EQ、拖增益、切预设、关开开关、拖动进度条、暂停恢复、切歌、无缝下一首、6 声道、DSD、DoP 提示。
3. 通过 §5.3 验收后交用户验收；失败按门禁回退（不保留半成品行为）。

## 5. 验收与门禁

### 5.1 频响对齐

- 与 Web Audio `BiquadFilterNode`（Q=1.4，相同 10 段）在 20 Hz–20 kHz 对比：频段中心误差不超过 0.5 dB，全频带最大误差不超过 1.0 dB；**硬门禁采样率为 44.1 / 48 / 96 / 192 kHz**（2026-12-30 拍板，覆盖若干内置预设与增减组合）。
- P0 已在 44.1/48/96 kHz 通过（频段中心最大 0.0723 dB，全频带最大 0.0746 dB；默认单精度下）；生产链每段带 `precision=f64`，P0 复测 44.1/48/96/192 kHz 全配置最大误差均为 0.0000 dB，192 kHz 已纳入必测硬门禁。真实 192 kHz WASAPI 端点仍缺验证。
- 原生方案已够用；若未来采用 `biquad` 备选，需重新验收频响与重建时机；不要用「听不出」放行超出阈值的偏差。
- 关闭/全平直时不得挂任何滤镜，和当前 `--af=` 路径逐项一致。

### 5.2 播放与音质门禁

- 独占输出下至少 50 次真实拖动/切预设/开关（按 `dev/perf/app/` 口径），满足：0 次 AO 重开、0 次掉独占、0 条 under-run 风暴、无可感断音/咔哒；不与现有 `streamSilence`、seek 基线冲突。P0 的 `--mute=yes` 10 次/模式热更新结果只作为前置证据，不能替代本条未静音探针与人工试听。
- 2026-12-30 未静音自动探针（`dev/perf/app/hifi-equalizer-probe.mjs`，`exclusive:true`、`muted:false`、`softwareVolume:false`、`audioDevice:auto`、系统端点音量 0.08、Realtek WASAPI 独占）：90 次动作（70 次单频段拖动 + 10 次预设 + 10 次开关），af 下发 90 次且相邻不重复（36 个不同值）；0 次 `ao-reload` / HiFi rebuild 日志、0 次掉独占、0 次 `audio-out-params` 丢失、0 条 under-run、0 个 error；位置采样 185 个，平均速率 1.0011，0 倒退 / 0 停顿；首个非空 `af` 在 `loadfile` 之前下发（af index 2 < loadfile index 5）且与初始配置一致；动作耗时 p50/p95/max = 2.07/2.39/5.33 ms。日志见 `.runtime/hifi-probe/verify/eq-unmuted-20261230-150640-report.md`。人工听感仍是独立门禁。
- 2026-12-30 预埋探针（人工听感验收用）：启动时设 `FOLIA_HIFI_EQ_PROBE=<jsonl 路径>`，主进程安装只读 `electron/hifi/equalizerListenProbe.cjs`，记录方法调用与 100 ms `getSnapshot()` 采样（不改变会话、不写设置、不走网络；`=1` 时自动落到 userData）。退出后用 `node dev/perf/app/hifi-equalizer-listen-report.mjs <jsonl>` 汇总非独占采样、AO 变化、输出参数丢失/变化、新 under-run burst、错误、播放位置停顿/倒退/未由 seek 解释的跳变，并写 `<name>-report.json`。这只自动检查日志；是否有可感断音/咔哒仍由人工听感判断。
- 暂停/恢复、seek、切歌、无缝预载、设备忙等待路径都不出现新增异常；配置更新不会重复重设未变化的 `af`。无缝预载只在预载曲目会改变 `af` 时（DoP 下 PCM↔DSD）退回普通 load，以便在 `loadfile` 前换好滤镜；均衡器关闭/全平直或同类型曲目仍沿用原有无缝预载。
- 首个音符就必须经过滤镜（不能有未处理的片段先出声）。
- 多声道文件开 EQ 后声道数保持不变（P0 已离线验证 6ch）；DSD→PCM 可正常用 EQ；实际经 DoP 输出的曲目不挂滤镜（检测到 DoP 曲目时清空 `af`、不产生错误日志）、不误称生效、不改 `--audio-spdif`；PCM 文件在 `--audio-spdif=dsd` 下仍正常 EQ。
- 音频输出格式变化（若滤镜导致）在信号链路中如实显示。

### 5.3 产品验收

- Web 与 HiFi 之间切换后，均衡器的开关、增益、预设、自定义槽、模组曲线保持一致；HiFi 下调节能听到效果。
- HiFi 下均衡器可编辑，效果链只读且提示清楚；外部播放器路线仍全只读。
- 信号链路在 EQ 生效时显示原生处理与均衡器级，不显示逐位直通/直通；关闭后恢复原直通显示。
- 手机遥控端在 HiFi 路线下能显示并使用均衡器；播放引擎设置与帮助文档不再说「HiFi 不能用均衡器」。
- `typecheck`、`dedicatus`、相关单测/组件测试通过；没有新增依赖、没有新增存储键。

## 6. 决策记录与剩余门禁

已拍板（2026-12-30）：

1. 最新 HiFi 文件冻结为 tag `hifi-eq-baseline-2026-12-30`（`1e1647351`），并已创建分支 `feat/hifi-equalizer`。后续冻结文件改动只在该分支做，按规矩跑探针后合入。
2. 手机遥控端同步支持 HiFi 均衡器。
3. 本轮只移植 10 段均衡器；效果链保持 Web-only，HiFi 下只读并明确提示，后续可单独立项。
4. 非中性效果链遇到 HiFi 时采用方案 A：留在 HiFi、只应用均衡器并提示效果链被绕过，提供一键切到 Web 的入口，不自动切换路线。
5. DoP/DSD 规则：DoP 与均衡器互斥，不自动切 DSD 模式、不中途改 `--audio-spdif`；P0 验证后若 `--audio-spdif=dsd` 下 PCM 可挂滤镜则仅禁用 DoP 曲目的均衡器，否则 `dsdMode='dop'` 时全局禁用并在 UI 说明。

剩余门禁（Phase 0 已通过；以下为后续产品/验收确认）：

1. **192 kHz 频响口径（已拍板）**：192 kHz 纳入 0.5 dB 频段中心 / 1.0 dB 全频带硬门禁。链上每段 `precision=f64` 后 44.1/48/96/192 kHz 全部配置误差 0.0000 dB，真实 WASAPI 独占/共享 f64 热更新通过（静音）；f64 的 CPU 开销继续在 Phase 3 探针中观察。
2. **削波/preamp（已落地）**：按「[equalizer-preamp-presets.md](equalizer-preamp-presets.md)」实装两端统一的静态 preamp 与自动 preamp；P0 读数在 [equalizer-preamp-p0.md](equalizer-preamp-p0.md)。剩余仅真机未静音探针/人工听感与真实 DSD DAC 验收，不再保留「是否加 preamp」的待定项。
3. **Phase 3 未静音验收**：P0 真实 WASAPI 测试全程 `--mute=yes`，尚未有人耳听感与 loopback 证据；必须按 AGENTS 在 `dev/perf/app/` 跑 ≥50 次真实拖动探针并人工试听，失败时按 §3.4 原则暂停/降级，不能用 P0 的日志结论代替。

## 7. 工作量估算（仅供排期参考）

- Phase 0（滤镜选型、频响、mpv 行为与探针）：约 0.5–1 人日
- Phase 1（主进程滤镜/校验/会话）：约 1 人日
- Phase 2（渲染端、UI、信号链路、手机端、文案与测试）：约 1–1.5 人日
- Phase 3（真实探针与验收）：约 0.5–1 人日

合计约 3–4 人日；若原生架式滤波不达标需要走 `biquad` 备选，主进程与采样率处理部分再加约 1–2 人日。

## 8. 风险

- **冻结区纪律**：任何为了 EQ 去改 arm/ao-reload/音量域/streamSilence 的冲动都要拒绝；只能用滤镜与既有配置路径。
- **热更新副作用**：mpv `af` 变更是最大不确定项，必须先测再写 UI。
- **信号链自洽**：绝不能出现实际在滤波但 UI 仍称直通的情况；以「实际下发的有效配置」为唯一真源。
- **两层语义起冲突**：总开关同时管 EQ 与效果链，HiFi 下效果链不生效但预设仍会一起改；必须用文案和只读态讲清楚，并在测试里固定这种预期。
- **DoP/DSD**：不要把「DoP 传输」与「比特完美」混为一谈，也不要把「无损文件」与「DoP」混为一谈；一旦开启均衡器本来就不再是比特完美，DoP 下均衡器不可用；范围按 P0 验证结果定。
