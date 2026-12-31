# HiFi 原生效果链（部分效果）策划书

日期：2026-12-30
状态：Phase 1 与音频增益（ReplayGain）固定增益已实装（2026-12-30 / 2026-12-31）；Phase 2–3 只记方向，尚未实装
前置阅读：[hifi-equalizer.md](hifi-equalizer.md)、[hifi-equalizer-p0.md](hifi-equalizer-p0.md)、[hifi-scene-sound.md](hifi-scene-sound.md)、`docs/plans/hifi-baseline.md`、`src/services/hifi/README.md`、AGENTS.md 的音质冻结区。

本计划只写方案，不改代码。真开工前先冻结包含均衡器的基线、切 `feat/hifi-*` 分支，并按 AGENTS 跑探针；当前工作树里已有的 HiFi 均衡器未提交改动不要混进来。

## 0. 决策摘要

1. **对外名称**：`HiFi 原生效果链（部分效果）`。明确说明 Web 与 HiFi 的个别效果听感可能略有差异；不能接受差异的效果，宁可在 HiFi 里明确禁用、标成「仅 Web」，也不假装数值相同就是同一台处理器。
2. **分批**：
   - **Phase 1（本策划的需求）**：高/低通截止（`highpass` / `lowpass`）、宽度（`width`）、压缩（`punch`）进入 HiFi；每个效果有独立的支持状态；信号链、说明与提示如实显示。顺带把「处理」改名为「软件音量」。
   - **Phase 2（另立计划）**：比特降质类效果；重新讨论「空间混响」；场景声线与 HiFi 的统一方案（场景本身的现状与方案见 [hifi-scene-sound.md](hifi-scene-sound.md)）。
   - **Phase 3（另立计划）**：抖晃（`wow`）、黑胶噪声（`noise`）若仍想进 HiFi，再单独立项；第一批不承诺完整对齐。
3. **第一批不做**：`drive`、`crush`、`wow`、`noise`、`space` 不搬进 HiFi；不改淡入淡出、智能过渡、分轨/伴奏、频谱、歌词视频导出；ReplayGain 仅作为独立伴随项接入固定增益（见 §7.1），不改 `--replaygain=no` / `--volume` 语义；不新增第三方依赖、不新增存储键；不改音量模型。
4. **场景短期**：影厅等带扬声器的场景在 HiFi 下目前听不到房间声，必须先在界面与信号链里如实说明并给一键切 Web 的入口；这部分是低风险优先项，详见 [hifi-scene-sound.md](hifi-scene-sound.md)。

## 1. 现状与 Web 语义基线

### 1.1 已有均衡器链路（可直接复用的参照）

- 主进程：`electron/hifi/equalizerFilter.cjs` 生成 lavfi `af` 串；`electron/hifi/mpvSession.cjs` 的 `afFor` / `syncEqualizerAf` 在 idle、loadfile 前后与配置变更时维护 `af`；DoP 曲目清空 `af`。
- IPC/配置：`electron/hifi/hifiIpc.cjs` 校验 `HifiEngineConfig`；`src/types/hifi.ts` 定义 `HifiEngineConfig`、`HifiEqualizerConfig` 与信号链类型；`src/services/hifi/hifiEngineRules.ts` 做配置比较。
- 渲染端：`src/stores/useHifiSettingsStore.ts` 的 `selectHifiEngineConfig` 组装配置，`src/components/hifi/useHifiPlaybackBridge.ts` 与 `src/App.tsx` 两处下发；`src/services/hifi/signalPath.ts`、`src/components/hifi/useHifiSignalPath.ts`、`hifiSignalText.ts`、`HifiSignalPathPanel.tsx`、`HifiBypassNotice.tsx` 显示真实状态。
- 设置与 UI：`src/utils/audioEqualizer.ts`、`src/services/audioEffects/effectParams.ts`、`src/components/audio-workspace/useAudioEqualizerDraft.ts`、`src/components/panelTab/equalizer/AudioEffectGrid.tsx`、`src/components/audio-workspace/sections/ListeningSection.tsx`、`src/components/panelTab/AudioEqualizerDialog.tsx`。

### 1.2 效果链的 Web 实现（`src/services/audioEffects/`）

顺序固定为：**均衡器 → `highpass` → `lowpass` → `drive` → `crush` → `wow` → `width` → `punch` → 并联的 `space` / `noise`**。
主开关 `enabled` 与均衡器共用同一个 `audio_equalizer_settings`；`src/utils/audioEffects.ts` 定义范围与中性值；`effectParams.ts` 的 `EFFECT_RAMP_SECONDS=0.03`；`effectNodes.ts` 里 `stereoInput` 强制 2 声道。

### 1.3 Phase 1 的四个效果

| 控件 | 范围 / 默认 / 中性 | Web 实现 | HiFi Phase 1 方案 | 是否支持 |
|---|---|---|---|---|
| `highpass` | 20–2000 Hz（对数）；默认 20；≤20 视为中性 | `BiquadFilterNode` highpass，Q=0.7 | mpv lavfi `highpass`，2 极（Q≈0.707），频率与 Web 相同；精确参数写法以 P0 探针为准 | 候选支持；频响不达标就标「仅 Web」 |
| `lowpass` | 500–20000 Hz（对数）；默认 20000；≥20000 视为中性 | `BiquadFilterNode` lowpass，Q=0.7 | mpv lavfi `lowpass`，2 极；同上 | 候选支持；不达标就标「仅 Web」 |
| `width` | 0–2；默认 1；=1 中性 | 强制 2 声道矩阵：`L'=(1+w)/2·L+(1-w)/2·R`，`R'=(1-w)/2·L+(1+w)/2·R` | 双声道时用 lavfi `pan` 做同一线性矩阵；**非 2 声道（含 6 声道、未知声道数）不插入、不降混**，标为「当前曲目不适用」；信号链照实显示跳过原因 | 仅 2 声道支持；多声道不适用 |
| `punch` | 0–1；默认 0；=0 中性 | `DynamicsCompressorNode`：threshold `-6 - punch*26` dB、ratio `1 + punch*7`、knee `30 - punch*18`、attack `0.008` s、release `0.18` s、makeup `+punch*3` dB | `acompressor` 按同参数语义映射（精确选项名/单位待 P0 核对）；**算法不同，不承诺样本或压缩曲线逐点一致** | 候选支持；按 §4 门禁不通过则标「仅 Web」 |

不支持的效果（`drive`、`crush`、`wow`、`noise`、`space`）保持 Web 实现不变。UI 在 HiFi 下对这四个效果禁用并标「仅 Web」，不删除它们的值，切回 Web 后照旧生效。

**第一批对「同一效果」的承诺**：参数含义与听感目标一致，不是同一台处理器，不承诺逐个样本相同。`width` 是线性矩阵，可以与 Web 对齐到数值误差级别；`highpass/lowpass` 以频响门禁为准；`punch` 的压缩器算法天然有差异，必须在 P0 先给出差异表与门槛，达不到就禁用在 HiFi 之外，不允许「数值相同所以假装等价」。

## 2. 产品语义

### 2.1 一套设置、一个总开关

- 仍然只有一份 `audio_equalizer_settings`（`enabled` / `gains` / `preset` / `effects` / `customSlots`），听到的曲线仍由 `resolveHeardAudioEqualizerSettings` 决定；模组曲线只覆盖均衡器增益，不影响效果链。
- `enabled=false` 时均衡器和效果链都不应用；`af` 不挂任何滤镜。沿用现有草稿语义：推子/滑块的拖动在松手或确认时提交，不能每帧 `configure`。
- 新增的 HiFi 侧字段只扩展现有 `HifiEngineConfig`，不新增存储键；建议结构：
  ```ts
  type HifiEffectsConfig = {
      enabled: boolean; // 与 heard.enabled 同一个总开关
      highpass: number; // Hz
      lowpass: number;  // Hz
      width: number;    // 0–2
      punch: number;    // 0–1
  };
  // HifiEngineConfig 增加 effects?: HifiEffectsConfig | null
  ```
  渲染端每次下发时把 `heard.enabled` 同时放入均衡器与效果链配置；主进程只信自己校验后的字段，缺省/非法沿用上一份（与均衡器 `normalizeEqualizerConfig` 相同约定）。

### 2.2 生效、直通与逐位直通

- 主进程按每个中性条件分别省略滤镜段：
  - 高/低通中性值不挂；
  - `width === 1` 或当前曲目声道数不是 2 不挂；
  - `punch === 0` 不挂；
  - `enabled=false` 或四项都中性 → 效果链不挂任何滤镜。
- 只有**均衡器也为空且效果链也为空**时，`af` 才为空串，逐位直通结论才成立；均衡器或任一支持的 effect 实际生效，信号链结论都不能显示逐位直通。
- **多声道**：均衡器、高低通、压缩器是数字滤波，P0 要证明 6 声道输入时声道数保持不变；`width` 会强改 2 声道，与 Web 一致但会破坏 HiFi 多声道透传，所以 Phase 1 对非 2 声道直接跳过并告知；绝不静默降混。`width` 的声道判定由渲染端从已有源信息（本地 `audioFormat.channels`、Navidrome `channelCount`）带进 HiFi load 请求，主进程保存到当前曲目条目；拿不到声道数时按不适用处理。
- **DoP**：沿用均衡器定案——真正走 DoP 的曲目清空**整个** `af`（均衡器 + 效果链），避免 lavfi 失败日志，不自动切 `dsdMode`、不改 `--audio-spdif`；PCM 曲目在 `--audio-spdif=dsd` 下仍照常挂滤镜。DoP 曲目上信号链不宣称效果已处理。
- **削波**：`punch` 的 makeup 和 EQ 提升都可能削波。EQ 侧的静态 preamp 已于 2026-12-31 按 [equalizer-preamp-presets.md](equalizer-preamp-presets.md) 实装（自动或手动，见 [equalizer-preamp-p0.md](equalizer-preamp-p0.md)）；`punch` 的 makeup 不包含在 EQ preamp 内，与 Web 一样可能削波。P0 记录峰值与 Web 的差异，是否另加 punch headroom 以后另议。
- **状态标签**（UI 显示，不是第二份设置）：
  - `HiFi 支持`：可编辑；总开关打开且非中性时在 HiFi 生效；
  - `仅 Web`：在 Web 正常生效；HiFi 下控件禁用并带说明；值保留；
  - `当前曲目不适用`：如多声道曲目上的 `width`；值保留，但不挂滤镜、提示原因。

### 2.3 不支持的项与非中性值

- HiFi 下如果某个 Web-only 效果处于非中性（例如用户只开了 `drive=0.4`，四个支持项都是中性），音频链仍是干声（`af` 为空或仅 EQ）；UI 必须提示「驱动/失真/抖晃/噪声/空间混响仅在 Web 引擎生效」，并提供「切到 Web」按钮。
- 不自动切引擎（沿用均衡器已拍板的方案 A）；切换入口由用户主动点。
- 若只支持了一部分（例如 `highpass` 生效、`drive` 非中性），信号链效果级显示「已转换（部分）」并在说明里列出被绕过的项；不能被误读成所有效果都生效。
- 若 P0 判定某个候选效果在 HiFi 的音质/行为不达标，直接在支持表里标成「仅 Web」，不发布近似版本；支持表是唯一依据。

## 3. 信号链与界面改动

### 3.1 信号链

- `src/services/hifi/signalPath.ts`（冻结文件，改动需走 `feat/hifi-*` 与探针批准）新增一级 `effects`（位于 `equalizer` 之后、`output` 之前）；`HifiSignalStageId` 与 `HifiSignalConversion` 扩展相应值。`buildSignalPath` 的入参增加实际生效的效果摘要（至少：是否有支持项生效、被绕过的 Web-only 项列表、`width` 是否因多声道跳过）。
- 判定规则：有支持项实际生效时加入 `effects` 级并把结论计入 `converted`（有系统混音仍优先显示 shared-mixer；DoP 仍显示 dop）；都中性则不插入。不得因为「用户打开了设置」就显示已处理。
- 允许把展示层对 Web-only 绕过项的说明放在 `useHifiSignalPath.ts` / `HifiSignalPathPanel.tsx` / `hifiSignalText.ts`，但实际生效与结论计算必须以主进程真实 `af` 状态为准，渲染端不能自己猜一个「应该生效」的结果。
- 展示顺序：`源文件 → 传输 → 解码 → 软件音量 → 均衡器 → 效果链 →（场景声线）→ 输出`。场景声线那一级是信息行，方案见 [hifi-scene-sound.md](hifi-scene-sound.md)。

### 3.2 文案与视觉

- `src/i18n/locales/zh-CN.ts`、`en.ts`、`in.ts` 一并加/改 key；更新 `hifi.signal.stages/process` 显示名，把「处理」改成「软件音量」或「软件增益」（内部 id 仍为 `process`，避免碰坏现有映射）。
- `HifiBypassNotice.tsx` 按实际状态切换三档语义：
  1. 没有任何项生效（均衡器未生效、效果链全绕过）；
  2. 均衡器生效、效果链部分/全部绕过；
  3. 均衡器 + 部分效果生效。
  每档都单独提到 Web-only 效果与场景声线（后者见场景文档），并提供「切到 Web」按钮。
- `hifiSignalText.ts` 增加 effects 级名称、转换说明；`HifiSignalPathPanel.tsx` 脚注按状态换文案，不再用一句「音效全部绕过」覆盖所有情况。
- `ListeningSection.tsx` 与 `AudioEqualizerDialog.tsx` 上的 `HifiBypassNotice` 同步；`useElectronPlaybackBridge.ts` 的 `equalizerAvailable` / 远端状态按实际可用项更新（若远端有对应效果显示，一并同步；没有就保持字段兼容，不能谎称 HiFi 效果链全不可用）。
- 帮助文档 `docs/help/08-hifi.md` 去掉「HiFi 下所有音效都被绕过」的旧口径，写清支持子集、差异与 Web-only 项；如帮助有对应截图，实施时更新。

### 3.3 UI 改动

- `src/components/panelTab/equalizer/AudioEffectGrid.tsx`：从「整个网格一个 `readOnly`」改为每个控件独立状态（`HiFi 支持` / `仅 Web` / `当前曲目不适用`），并显示状态小标签或 tooltip；Web 下仍可编辑；external 路线仍全只读。
- `src/components/audio-workspace/useAudioEqualizerDraft.ts`：目前 `effectsReadOnly = isHifiRoute || isExternalRoute` 要拆成逐项支持判定；四个支持项在 HiFi 下可编辑并进入草稿提交流，五个 Web-only 项在 HiFi 下只读；`curveHeard` 只读规则不变；保持「拖动过程不每帧 configure」。
- 场景声线的提示与控件见 [hifi-scene-sound.md](hifi-scene-sound.md)。

## 4. Phase 0 探针与门禁（开工前完成）

以 `hifi-equalizer-p0.md` 的方法为模板，先做 P0 并写报告；P0 不通过的效果不进入 Phase 1 实现。

1. **滤镜存在与参数**：确认打包 mpv 支持 `highpass`、`lowpass`、`pan`、`acompressor`，用 `mpv` 帮助/空跑验证实际选项名、单位、声道布局；不要把 Lavfi 选项名猜进生产字符串。`equalizerFilter.cjs` 已有 `precision=f64` 经验，新滤镜是否支持同名选项必须逐个确认。
2. **高/低通频响**：44.1/48/96/192 kHz，多组截止频率与极端值，对比 Web `BiquadFilterNode` Q=0.7；沿用均衡器频响口径：通带最大误差 ≤0.5 dB、全频带最大误差 ≤1.0 dB。不达标 → `highpass`/`lowpass` 标「仅 Web」。
3. **宽度**：双声道下 `width=0/0.5/1/1.5/2` 对比 Web 矩阵，输出左右系数/增益误差 ≤0.1 dB；6 声道确认宽度不插入、声道数保持 6；确认 `pan` 或替代滤镜语法。
4. **压缩器**：`punch=0.25/0.5/0.75/1.0` 下对比 Web `DynamicsCompressorNode`：静态增益衰减曲线（多输入电平）、attack/release、整体响度与峰值；P0 需给出差异表并定门槛（建议：稳态增益差 ≤1 dB、时间常数差异 ≤20%、典型素材响度差 ≤1 dB；最终阈值由 P0 数据确认）。不达标就标「仅 Web」，不进入第一批。注意 Web 节点与 FFmpeg `acompressor` 不是同一算法，不能用「参数同名」当门禁。
5. **`af` 行为**：沿用均衡器 P0：idle/loadfile 前设置、播放中热更新、清空与恢复、暂停中修改、DoP 曲目清空、PCM 在 `--audio-spdif=dsd` 下正常挂滤镜、6 声道保持；先用 `--mute=yes` 测无 AO 重开/无 under-run，再做未静音真实探针。
6. **无缝预载**：检查 `mpvSession.cjs` 的预载前 `af` 比较条件在组合串（EQ + 效果）下仍成立，特别是 PCM↔DSD 的 DoP 清空差异。
7. **CPU/延迟**：测量四个效果全开时 44.1/48/96/192 kHz、2/6 声道的 CPU 与延迟；如明显超过可接受值，先缩小支持表并记录数据。

## 5. 代码落点清单（Phase 1）

实施顺序建议：P0 → 主进程纯函数/校验 → 会话与 IPC → 信号链与配置 → UI/文案 → 探针验收。

1. **新增纯模块**（建议 `electron/hifi/effectFilter.cjs`）：
   - 校验 `HifiEffectsConfig`（布尔、有限数字、范围与 Web `audioEffects.ts` 一致；非法返回 null）；
   - `isEffectsActive`：`enabled && (highpass>20 || lowpass<20000 || |width-1|>阈值 || punch>0)`（阈值/中性判定与 Web 的 `isNeutralAudioEffects`/`normalizeAudioEffects` 对齐，且不在极小浮点噪声上误挂滤镜）；
   - `buildEffectsAf`：输出一个 lavfi 段，顺序固定 `highpass → lowpass → width → punch/acompressor`；
   - 与均衡器组合：扩展 `equalizerFilter.cjs` 或新增组合函数，生成单一 `lavfi=[均衡器段...,效果链段...]`；两个都空时返回 `''`；禁止发出空 `lavfi=[]`。保留现有 `buildEqualizerAf` 行为与单测。
   - 单元测试：合法/非法配置、边界值、中性省略、多声道跳过 width、组合顺序、空串、数字格式化（不使用本地化小数点）、非法字符串注入。
2. **`electron/hifi/hifiIpc.cjs`**：白名单接收 `effects`，拒绝未知字段/非法值；不扩大攻击面。
3. **`electron/hifi/mpvSession.cjs`**：
   - `normalizeConfig` 带入 `effects`，沿用上一份的规则与均衡器一致；
   - `afFor` 改为组合构建；DoP 曲目仍返回 `''`；把当前曲目的声道数带入判定（在 load 请求/当前条目录入声道数，见 `src/types/hifi.ts`、`src/services/hifi/hifiTrackLoad.ts`、`src/services/hifi/sourceSpec.ts`）；
   - `syncEqualizerAf` 的调用点（idle、初始加载前、播放中配置变更、切歌/预载前比较）改为「组合 af 是否变化」去重；不改变 arm / `ao-reload` / `streamSilence` / 音量域逻辑。
4. **类型与配置**：`src/types/hifi.ts` 加 `HifiEffectsConfig`、`HifiEngineConfig.effects`、`HifiSignalStageId`/`HifiSignalConversion` 的 effects 值，以及 load 请求的声道数字段；`src/services/hifi/hifiEngineRules.ts` 比较逻辑覆盖新字段；`src/stores/useHifiSettingsStore.ts` 的 `selectHifiEngineConfig` 接 `heard` 的四个效果值与总开关；两处调用点（`src/App.tsx`、`src/components/hifi/useHifiPlaybackBridge.ts`）都传，避免漏一处；`src/services/audioEffects/effectNodes.ts` 等 Web 实现不改。
5. **信号链**：`signalPath.ts`、`useHifiSignalPath.ts`、`hifiSignalText.ts`、`HifiSignalPathPanel.tsx`、`HifiBypassNotice.tsx`、`src/components/audio-workspace/useAudioEqualizerDraft.ts`、`AudioEffectGrid.tsx`、`ListeningSection.tsx`、`AudioEqualizerDialog.tsx` 按 §2/§3 修改；`src/components/app/playback/bridges/useElectronPlaybackBridge.ts` 与远端状态同步检查。
6. **文案/帮助/测试**：三份 locale（`zh-CN.ts`、`en.ts`、`in.ts`）、`docs/help/08-hifi.md`；补/改 `test/unit/` 下 `hifi/`、`utils/audioEffects`、组件相关测试；不手改生成物。

## 6. 验收标准

### 6.1 功能与门禁

- `highpass`/`lowpass` 频响与 Web 达到 §4 口径；`width` 矩阵达标且不触碰多声道；`punch` 达到 P0 定下的差异门槛；任一不达标项在 HiFi 下为「仅 Web」。
- 仅打开 Web-only 效果时，HiFi 的 `af` 与未开任何效果时一致，且界面明确告知被绕过；支持项生效时信号链显示 effects 级并给出非逐位直通结论；全关/全中性时恢复原有直通与 `af=''`。
- 多声道文件：高/低通、压缩器保持 6 声道（P0 证据）；`width` 被跳过并显示原因，绝不静默降混；DoP 清空整个 `af`，无 lavfi 错误日志。
- 真机探针：按 `hifi-equalizer.md` §5.2 口径，在独占与共享模式下各做至少 50 次真实动作（每个新效果的开关/拖动/极值覆盖，且覆盖切预设、暂停/恢复、seek、切歌/无缝预载），满足 0 次 AO 重开、0 次掉独占、0 条 under-run 风暴、无可感断音/咔哒；`--mute=yes` 的前置数据不能替代未静音探针与人工听感。
- 首个音符经过正确滤镜（不能在未处理片段后才生效）；配置相同不重复发 `af`；`width`/场景等不干扰无缝预载判定。
- 不新增依赖/存储键；不改动已冻结的非目标 HiFi 逻辑（arm、`ao-reload` 时机、`streamSilence`、音量域）；如必须动冻结文件，先按 AGENTS 走 `feat/hifi-*`、说明范围并跑前后探针对照。

### 6.2 界面与文案

- Web、HiFi、External 三种路线的状态规则：Web 全部可用；HiFi 四项候选按支持表可编辑或标「仅 Web」；External 全部只读；总开关关闭时全禁用（与现有体验一致）。
- 信号链「处理」显示名已改为「软件音量/软件增益」；效果链级与 Web-only 绕过说明准确；场景声线状态由场景方案补齐。
- 手机遥控端在 HiFi 下均衡器/支持项的状态与实际一致；帮助文档不再写「HiFi 绕过所有音效」。
- `npm run typecheck`、`npm run dedicatus`、相关单测/组件测试通过；不要求无关的全量测试。

## 7. 工作量、风险与回退

- 预计 Phase 0（探针+报告）0.5–1 人日；主进程/IPC/会话 1–1.5 人日；信号链/UI/文案/测试 1.5–2 人日；真机验收 0.5–1 人日。压缩器与多声道宽度判定是主要不确定项。
- 风险：
  1. **压缩器语义不同**：最大的风险；若差异超出听感/测量门槛，直接禁用 `punch` 的 HiFi 支持，不影响其余三项。
  2. **`pan`/多声道判定**：需把声道数从渲染端带进主进程；缺信息时宁可判为「仅 Web」也不静默降混。
  3. **`af` 热更新副作用**：新增滤镜的 CPU 与尾音（尤其压缩器）可能影响 under-run/卡顿，必须做 P0 与真机探针；仍只改 `af` 属性，不允许改 arm/`ao-reload` 迁就。
  4. **冻结文件**：信号链与 `mpvSession.cjs` 属于音质冻结区，必须在 `feat/hifi-*` 分支、经用户确认范围并按 AGENTS 前后探针对照；做不到就不要合入。
  5. **两套听感差异沟通**：外部名称与界面都要写「部分效果」「个别效果听感可能略有差异」；如果用户要求完全一致，只保留 `width`（线性矩阵）等可证明一致的项或全部留 Web。
- **回退**：每一项通过主进程支持表独立关闭；回退某项时主进程不再构造该段滤镜、UI 标「仅 Web」，不改设置存储、不破坏已有 EQ；发生音质回归立即按冻结区规矩回退整个分支改动，保留原基线。

### 7.1 音频增益（ReplayGain）Phase 1 伴随项（2026-12-31 补录）

- 播放页的 ReplayGain 模式在 HiFi 下也必须生效：`track` / `album` 取当前曲目标签（缺失时按 Web 既有规则回退），`auto` 取响度分析记录（`getBalanceRecord`），`off` 不处理。旧曲库缺少 `audioFormat` 时仍应能从本地歌曲记录取到标签/记录。
- 主进程只接收结构化结果 `{ enabled, gainDb }`，不读取标签或曲库；`gainDb` 限幅 −60…+24 dB，线性值 `10^(gainDb/20)`，与 Web 的峰值防削波钳位规则一致。非法 IPC 配置省略字段并由会话沿用上一个有效增益，非法新曲列表加载请求直接拒绝（不能保留上一首增益）。
- 用现有 mpv `volume` 滤镜接到 `af` **最前**（先固定增益，再 EQ，再效果），不改 mpv 属性 `volume`、不改硬件/独占音量域、不读写 `--replaygain`；浮点精度策略与其余滤镜相同，非 DoP 生效。
- DoP/DSD 曲目继续清空整个 `af`（包括音频增益）；关闭 EQ/效果但增益非零时 `af` 仍只有增益滤镜；`af` 仅在字符串变化时热更新，不重开 AO、不 reload。
- 信号链增加「音频增益」处理级（均衡器之前）并显示固定 dB 值；HiFi 视为原生处理，verdict 仍按最高层级规则（DoP、系统混音器、格式转换优先）。
- 本批次只做固定增益：不做 Web 的实时 meter / 动态平衡微调，不写入整曲播放记录，不改变现有 ReplayGain 设置模型与 UI 控件。

## 8. 明确不在本批次（记入待办）

- Phase 2：`crush`（比特降质类；`drive` 是否同批到时评估）、`space` 与场景声线的统一方案（先读 [hifi-scene-sound.md](hifi-scene-sound.md) 的长期章节）；`space` 与场景声线不能叠加，见场景文档的拟定规则。
- Phase 3：`wow`、`noise` 的 HiFi 版本（若仍需要）。
- 不把 `automix`、动态 ReplayGain（实时 meter / 整曲播放记录）、淡入淡出、分轨/伴奏、频谱、歌词视频导出搬进 HiFi；固定增益版 ReplayGain 见 §7.1。
- 不提供多段参数式 EQ、动态 EQ、实时频谱显示等新功能。

## 9. 交付记录（2026-12-31）

- Phase 1 四项效果（`highpass` / `lowpass` / `width` / `punch`）与 §7.1 的固定音频增益已进入 HiFi 原生 `af` 链；P0 结论与门禁数据见 [hifi-effects-p0.md](hifi-effects-p0.md)。
- 复核修复：
  1. `mpvSession.cjs` 的 `applied.af` 只在 `set_property af` 成功后提交；失败保留旧值并上报，不再出现“设置已记成功、声音没处理”。`applyConfig` 的其余属性与独占 `spdif` 也按命令成功与否提交。
  2. 信号链页脚、Effects 提示与手机遥控提示改为依据主进程上报的 `nativeProcessing` 与当前曲目声道判断，不再由渲染端猜“应该生效”；区分均衡器、音频增益、效果链、部分效果、Web-only 绕过、DoP 清空与多声道跳过。
  3. 旧曲目缺少 `audioFormat.channels` 时，HiFi load 会按需回填后再判断宽度是否适用；回填期间若已被新播放顶替则返回 `superseded`，不污染当前曲。
  4. 听感探针的 `configure` 记录 `effects` / `channels`，`load` 记录 `channels`。
  5. 更新两处旧断言（HiFi 下支持项可编辑的滑块数从 10 变为 13）。
- 本地门禁（2026-12-31）：`tsc --noEmit` 通过；相关单测 8 个文件 287 通过 / 14 跳过；`npm run dedicatus` 新问题 0 条；`check-offline.mjs` 命中 0；`check-core-boundary.mjs` 通过。
- 尚未执行：§6.1 要求的未静音实机 ≥50 次真实动作探针与人工听感验收，需在有音频输出的机器上单独完成；`--mute=yes` 的 P0 数据不替代该项。
