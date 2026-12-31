# 均衡器 Preamp 与权威数据场景预设策划书

日期：2026-12-31
状态：已实装（2026-12-31；离线 P0 与真机 WASAPI 预增益探针通过（未静音 1 轮、静音连续 5 轮，54/54 动作）；人工听感与真实 DSD DAC 待补）
前置阅读：[hifi-equalizer.md](hifi-equalizer.md)、[hifi-equalizer-p0.md](hifi-equalizer-p0.md)、[hifi-effects.md](hifi-effects.md)、`src/utils/audioPresets.ts`、`src/utils/audioEqualizer.ts`、`docs/plans/hifi-baseline.md` 与 AGENTS.md 的音质冻结区规则。

本计划对应 2026-12-31 的 `feat/hifi-preamp` 实装（基于 `c26114464`）。后续任何触及 `electron/hifi/**` 或信号链判定的改动仍按 AGENTS 的探针与冻结规矩执行，并先重定包含现有均衡器与效果链的基线。

## 0. 决策摘要

1. **只做静态 preamp。** 每个预设、每个自定义槽带一个由 EQ 增益曲线确定性算出的静态 dB 值；不分析歌曲、不读写曲库数据库、不做动态限幅/响度归一化。
2. **UI 只显示与微调。** 显示自动算出的值，允许以 0.1 dB 步进微调（只向衰减方向，范围 −24…0 dB）；手动微调后记住覆盖值，可一键「恢复自动」。不加「自动/手动」模式选择器。
3. **Web 与 HiFi 都应用同一 preamp 值。** Web 在 EQ 图前加 `GainNode`；HiFi 把它作为 mpv 的 `af` 中 EQ 滤镜前的一段固定 `volume` 衰减。不改变 ReplayGain、软件音量、`--volume` 语义或 `arm`/`ao-reload` 时机。
4. **只做数据溯源的场景预设，不做设备 EQ 预设。** 从 AutoEq 的目标曲线与 ISO 226:2003 等响数据推导 6 个十段纯 EQ 预设；不把任何耳机/音箱型号、`AutoEq` 单型号结果或 OPRA 设备预设引入产品；不新增预设 ID、不改模组契约。
5. **不新增运行时依赖、不联网、不打包原始第三方数据库。** 仓库只保存拟合后的 10 个增益、preamp 与来源说明；原始 CSV 和标准表格不进仓库/安装包。发布说明和帮助页写明数据来源、拟合方法与「十段近似，不等于设备校正」的限制。
6. **preamp 只保证 EQ 曲线本身的余量。** 效果链中 `punch` 的 makeup 与未来效果带来的峰值不在本次保证范围；在 `hifi-effects.md` 里的记录保持有效，后续若要把效果增益也纳入要另立项。

## 1. 语义与边界

### 1.1 术语

- **静态 preamp**：按当前 10 段 EQ 增益算出的恒定线性衰减（dB）。用途是给 EQ 提升留 headroom，避免满幅输入在 WebAudio destination 或 HiFi `s32` 输出硬削波。
- **静态**指「针对一条 EQ 曲线算一次」，不是对每首歌算一次，也不是实时信号峰值检测。它随曲线/预设/手动值变化，不随歌曲、音量、播放位置变化。
- **场景预设**：面向听歌场景的整条 10 段曲线（如等响补偿、舒缓、现场感、古典、电子、哈曼风格），不是某个硬件的频响校正方案。
- **逐位直通**：只有在均衡器（含 preamp）和效果链都未处理任何采样时才成立；preamp 与 EQ 同属均衡器一级，任一非中性都显示为「已处理」，不能显示「逐位直通」。

### 1.2 本次做 / 不做

| 本次做 | 本次不做 |
|---|---|
| 13 个内置预设全部带静态 preamp；5 个自定义槽自动计算 | 按歌曲分析峰值、扫描曲库、写数据库 |
| preamp 在 Web 与 HiFi 两端生效，信号链如实显示 | 改 ReplayGain / `--replaygain=no`、软件音量模型、`--volume` |
| 展示 preamp，0.1 dB 微调与「恢复自动」 | 动态范围压缩/限幅器作为防削波方案 |
| 6 个纯 EQ 预设改为权威数据推导的曲线 | 耳机/音箱型号预设、AutoEq 单型号结果、OPRA 设备库 |
| 旧设置自动迁移、导入导出、模组预设 ID 保持 | 新增存储键、运行时网络请求、新依赖、自动下载数据 |
| 不改预设 ID、不改 5 个自定义槽 ID | 改 `AudioSoundPresetId` / `FoliumEqualizerPresetId` 集合 |

### 1.3 与现有 preamp 讨论的关系

[hifi-equalizer.md](hifi-equalizer.md) §3.7、[hifi-effects.md](hifi-effects.md) §2.2 记录的「v1 不加 preamp，待产品拍板」以本文档为准：本次决定为**所有内置预设 + 自定义槽统一加自动静态 preamp**。实现时同步把上述两处的「待拍板」改为引用本文档，并删掉「保持与 Web 一致、不加 headroom」的旧状态说明。`punch` 等效果自身增益仍不在本 preamp 范围内。

## 2. 权威数据源与授权

「权威」在这里只表示**公开、可复核的测量/偏好数据或标准数值**，不声称存在权威的音乐场景预设标准；也不承诺拟合结果是原数据的等价还原。

| 来源 | 用到的数据 | 授权/风险 | 本计划怎么用 |
|---|---|---|---|
| [AutoEq](https://github.com/jaakkopasanen/AutoEq) 的 `targets/` | Harman over-ear 2018、Harman in-ear 2019、oratory1990 optimum hifi over-ear、Diffuse field GRAS KEMAR、Harman loudspeaker in-room flat 2013 等目标 CSV 的**差值** | 代码 MIT；README 列数据来源。维护者 2026-12-26 在 [issue #1107](https://github.com/jaakkopasanen/AutoEq/issues/1107) 表示不能给数据明确再分发许可 | 只在本地用 CSV 计算目标差值，把差值拟合进 10 段；**不把 CSV、完整测量表或文件名当数据文件打包**，只保留本计划的来源写法和拟合后的数字；文档/帮助注明来源与「派生拟合」 |
| ISO 226:2003 等响曲线 | 60 phon 与 80 phon 的等响关系，作差值 | ISO 标准正文/表格有版权，不能随包复制标准文本或整表 | 只在开发时用公开的数值关系计算 60−80 phon 差值并拟合；文档引用标准编号，不分发原表；16 kHz 超出标准频率范围的拟合值明确标注为外推 |
| oratory1990（经 AutoEq `targets/` 的 `oratory1990 optimum hifi over-ear.csv`） | 作为目标曲线参与「舒缓」的差值推导 | 数据许可同样受 AutoEq 数据说明约束；不引入 oratory1990 的**设备预设** | 只取目标差值，不在 UI 出现设备型号或「按 XX 耳机校准」 |
| OPRA / AutoEq 单型号 `results/` | 设备 EQ 预设与各设备 preamp | OPRA 数据为 CC BY-SA 4.0（且有商用注意事项）；AutoEq results 的数据许可同样不明确 | **不使用**。不做设备预设，不接入设备库 |

### 2.1 合规动作

- 原始目标 CSV 只在开发机/临时目录用于拟合，`.gitignore` 级不进入仓库，不随安装包分发。
- 在本计划与帮助页里保留：来源项目名、目标文件名、获取方式说明与「由 10 段 EQ 拟合得到的派生曲线」。
- `docs/plans/` 里的曲线数字视为由测量/标准数据推导出的工程参数；如果将来有人要求更强的再分发确定性，可改为只发布拟合后的数字并移除详细来源文件名，或取得数据作者许可后再随包发布原始数据。此项在实施评审时确认。
- 不新增自动拉取/更新数据的逻辑；预置曲线是编译进产品的只读常量。

## 3. 六个数据溯源场景预设

### 3.1 替换范围

替换现有 6 个「纯 EQ」预设的曲线与 preamp：

| 预设 ID | 现有中文名 | 数据来源（差值） | 设计含义 |
|---|---|---|---|
| `loudness` | 等响补偿 | ISO 226:2003 的 **60 phon − 80 phon** 等响曲线差 | 低音量听歌时补回低频与高频的相对损失 |
| `harman` | 哈曼曲线 | Harman over-ear 2018 **有低音目标 − 无低音目标** | 头戴式偏好曲线中低频增量的简化十段版 |
| `gentle` | 舒缓 | oratory1990 optimum hifi over-ear **−** Harman over-ear 2018 | 收敛低频下潜、轻微提亮空气感的温和曲线 |
| `live` | 现场演出 | Diffuse field GRAS KEMAR **−** Harman loudspeaker in-room flat 2013 | 扩散场与平坦房间目标的差异，强调中高频临场与空气感 |
| `classical` | 古典 | Harman over-ear 2018 **无低音目标 − 有低音目标** | 收敛低频、保持中高频自然的古典取向 |
| `electronic` | 电子 | Harman in-ear 2019 **有低音目标 − 无低音目标** | 比 `harman` 更强的低频增量 |

`flat`（中性默认）、`deharsh`（柔化齿音，仍是手工定义的纯 EQ 工具预设，不改曲线）保持；`lofi`、`radio`、`hall`、`vocal`、`bass` 的曲线与效果不变，只补上自动算出的 preamp。所有 13 个内置预设 ID 不变，`FoliumEqualizerPresetId` 的 1.x 承诺不受影响。

> 不把绝对目标曲线直接转换成三段 EQ：目标包含耳道增益等不适合通用功放的部分。本计划只使用目标之间的**差值**。

### 3.2 曲线与静态 preamp 数值（可直接写入代码）

频段顺序：`31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000` Hz；第一段 low shelf（S=1），中间 peaking（Q=1.4），最后一段 high shelf（S=1）。增益单位 dB，保留 1 位小数并在 ±12 dB 范围内。

| 预设 | gains（10 段，dB） | 自动峰值（dB） | preamp（dB） | 拟合误差（RMSE / max，dB） |
|---|---|---|---:|---|
| `loudness` | `[12.0, 7.6, 3.9, 2.4, 0.7, -0.2, -0.5, -0.9, 0.5, 12.0]` | 12.02 | **−12.6** | 0.71 / 2.20 |
| `harman` | `[8.3, 5.6, 1.1, -0.3, 0, 0, 0, 0, 0, 0]` | 8.32 | **−8.9** | 0.40 / 1.36 @ 20 Hz |
| `gentle` | `[-7.5, -4.8, -0.6, 0.7, 0, 0, 0.1, -0.1, -1.2, 0.9]` | 0.90 | **−1.4** | 0.35 / 1.14 @ 39 Hz |
| `live` | `[0.2, 0.4, -0.2, -0.6, 0.1, -0.3, 1.9, -1.2, 0.9, 12.0]` | 12.00 | **−12.6** | 0.66 / 2.88 @ 12.3 kHz |
| `classical` | `[-8.3, -5.6, -1.1, 0.3, 0, 0, 0, 0, 0, 0]` | ≤0 | **0** | 0.40 / 1.36 @ 20 Hz |
| `electronic` | `[12.0, 8.4, 1.7, -0.5, 0, 0, 0, 0, 0, 0]` | 12.03 | **−12.6** | 0.58 / 1.93 @ 38 Hz |

其余内置预设的 preamp（曲线不变）：

| 预设 | gains | 自动峰值（dB） | preamp（dB） |
|---|---|---:|---:|
| `flat` | 全 0 | 0 | **0** |
| `lofi` | `[-4, -2, 0, 2, 3, 2, 0, -3, -7, -10]` | 3.69 | **−4.2** |
| `radio` | `[-12, -8, -3, 2, 4, 4, 2, -3, -8, -12]` | 5.00 | **−5.6** |
| `hall` | `[1, 1, 0, 0, 0, 0, 1, 1, 1, 0]` | 1.37 | **−1.9** |
| `vocal` | `[-2, -1, 0, 2, 4, 4, 3, 1, 0, -1]` | 5.42 | **−6.0** |
| `bass` | `[6, 5, 3, 1, 0, -1, -1, 0, 1, 2]` | 6.02 | **−6.6** |
| `deharsh` | `[0, 0, 0, 0, 0, -0.5, -1.5, -3, -2.5, -1]` | ≤0 | **0** |

自检值：自定义槽拉到全段 +12 dB 时，18.49 dB 峰值对应自动 preamp **−19.0 dB**；这个值用于验证公式和防削波测试。

### 3.3 拟合方法与限制

- 拟合目标频率范围：AutoEq 目标差值取 **20 Hz–16 kHz**（用对数间隔的 240 个点；`loudness` 取 ISO 226 有定义的 **20 Hz–12.5 kHz**）。目标差值按频率对数插值。
- 优化：固定 48 kHz 采样率、固定 10 个频段与上述滤波器形状，最小化 dB 响应误差的平方和；使用有限差分 Gauss-Newton，增益限制在 ±12 dB，结果四舍五入到 0.1 dB 后再计算一次拟合误差与峰值。
- 峰值：遍历 44.1、48、88.2、96、176.4、192 kHz 六种采样率，在 `[5 Hz, 0.49 × fs]` 的对数网格上计算 10 段串联后的最大提升。第一版拟合用 240–2000 点网格，preamp 复算用 4096 点并核对 16384 点差异小于 0.02 dB。
- `loudness` 的 16 kHz 高架增益是标准频率范围之外的外推（ISO 226 只到 12.5 kHz），必须在帮助文案与代码注释中写明；若不想外推，可在实施评审时把 `loudness` 的 16k 段按 12.5k 附近目标重新约束，但那会改变本表的 preamp，属于版本内变更。
- `live` 的 12.3 kHz 附近最大误差 2.88 dB 是 10 段 + 16 kHz 高架能力的限制；场景名称表达的是取向，不承诺逐点还原目标曲线。所有 curves 是「十段近似」，不是设备校正方案，不按硬件型号命名或解释。
- 数据源码和拟合脚本不随产品发布；实施时若把脚本留档，只放在不进安装包的开发目录并在文件头写明需要自备原始 CSV。曲线表以此处数字为版本基线，任何重新拟合必须同时更新本表、preamp 与测试向量。

## 4. 自动 preamp 的公式与数据模型

### 4.1 公式

设十个增益为 `g[0..9]`（归一化后，范围 −12…+12 dB），滤波器与线上实现一致：

- `i = 0`: RBJ low shelf，f0=31 Hz，S=1；
- `i = 1..8`: RBJ peaking，f0 = 62…8000 Hz，Q=1.4；
- `i = 9`: RBJ high shelf，f0=16000 Hz，S=1。

对每个候选采样率 `fs ∈ {44100, 48000, 88200, 96000, 176400, 192000}` 和频率网格（每十倍频程 4096 个点，覆盖 5 Hz 到 0.49×fs），求 10 段串联的幅度响应（dB）：

```
peak = max over fs, f of |H_10bands(f; g, fs)|_dB
if peak <= 0: autoPreampDb = 0
else: autoPreampDb = clamp(-ceil((peak + 0.5) * 10 - 1e-9) / 10, -24, 0)
```

- `+0.5 dB` 是固定安全余量，覆盖数学模型与 WebAudio/FFmpeg 实现间的细微差异和舍入误差；它是全局常量 `AUTO_PREAMP_HEADROOM_DB = 0.5`，不得按预设改写。
- `clamp` 到 [−24, 0]；步进 0.1 dB。preamp 值表示「在 EQ 前乘上的线性增益」。
- 内置预设在模块加载时已有字面量 `preampDb`（本表列出）；单元测试用同一公式验证字面量。自定义槽和手动改变增益后的自动值在渲染进程运行时计算，绝不要求主进程重新拟合。
- 若预设有提升（peak > 0），其自动 preamp 一定 ≤ 0；全为衰减/全 0 时自动 preamp 为 0（不额外衰减）。

### 4.2 类型与字段

```ts
// 内置预设（src/utils/audioPresets.ts）
type AudioSoundPreset = {
    gains: readonly number[];
    effects: AudioEffectSettings;
    preampDb: number; // 自动推导的静态值，字面量写入
};

// 自定义槽与当前设置（src/utils/audioEqualizer.ts）
type AudioEqualizerCustomSlot = {
    gains: number[];
    effects: AudioEffectSettings;
    preampDb: number;
    preampAuto: boolean;
};

type AudioEqualizerSettings = {
    enabled: boolean;
    gains: number[];
    preset: AudioEqualizerModeId;
    effects: AudioEffectSettings;
    customSlots: AudioEqualizerCustomSlot[];
    preampDb: number;      // 当前生效值；自动模式下与 autoPreampDb(gains) 同步
    preampAuto: boolean;   // true=随增益自动重算；false=用户手动覆盖
};
```

- `preampAuto=true` 时，`preampDb` 始终等于 `autoPreampDb(当前生效的 gains)`；`false` 时使用存储的手动值（先 clamp/保留 1 位小数）。
- **模组曲线**（`resolveHeardAudioEqualizerSettings`）：先按现有逻辑用模组曲线覆盖 `heard.gains`，再计算 `heard.preampDb`：若 `preampAuto` 为 true，则用 heard gains 重新计算自动 preamp（防止模组提升削波）；若为 false，保持手动值。UI 在 `curveHeard` 为 true 时本来只读。
- 手动范围 `[-24, 0]` dB，步进 0.1；如果实现时产品希望允许正增益另议，但默认不允许，因为正 preamp 会与防削波目的相反。手动值高于当前自动值（即余量不足）时 UI 显示轻量警告，不阻止调整。

### 4.3 迁移与规范化

- `resolveAudioEqualizerSettings`（所有持久化/导入数据都必须经过）读取缺少 `preampDb`/`preampAuto` 的旧设置时：按该设置现有 `gains` 计算 `autoPreampDb`，置 `preampAuto=true`；每个旧自定义槽同样按槽的 `gains` 计算。非法或非有限数字回退到自动。
- 不新增存储键，沿用 `audio_equalizer_settings`；`DEFAULT_AUDIO_EQUALIZER_SETTINGS` 为 `preampDb: 0, preampAuto: true`。
- `areAudioEqualizerSettingsEqual`、`planAudioSoundPreset`、`resolveModeId` 的自定义匹配逻辑、`cloneSettings`（渲染草稿与测试）全部包含 `preampDb`/`preampAuto`；从槽/内置预设读取时带出这两个字段，内置预设计算出的 preamp 视为 `preampAuto=true`。
- 旧设置首次升级后行为变化：原来会因 EQ 提升削波的已选预设会被自动衰减约 0.5–12.6 dB（按表），这是有意修复；`flat` 为 0 dB 不变；未启用 EQ 的用户无感知。发布说明需写明。

## 5. Web 端实现

1. **纯函数模块**（新建 `src/utils/audioPreamp.ts`，由测试锁定）：
   - 导出 `AUTO_PREAMP_HEADROOM_DB`、`autoPreampDb(gains)`、`normalizePreampDb(value, fallback)` 等纯函数；
   - 内部复用与 `audioEqualizerBandShape` / 已有频率表一致的系数公式（不依赖 WebAudio/DOM/Node）；导出测试友好的响应计算辅助；
   - 不含 React、store、主进程依赖。
2. **图节点**（`src/services/audioEqualizerGraph.ts`）：
   - 在输入与 10 个 `BiquadFilterNode` 之间插入 `GainNode`（`gain = 10^(preampDb/20)`）；
   - `connectAudioEqualizerGraph` 保存/返回该节点；`applyAudioEqualizerSettings` 同时设置增益与 preamp，沿用现有平滑策略（音量/增益类变更用短时间常数，例如 `setTargetAtTime(..., 0.015)`；开关禁用时 preamp 回到 1.0，与现有 EQ 禁用旁路一致）；
   - `equalizerConfigured` / 应用规划必须把 `|preampDb| > 0.05` 视为有处理，即使所有 band gain 为 0，这样手动 preamp-only 也会生效；`enabled=false` 时仍完全不应用；
   - 注意 Web Audio 是 float32 通路，增益 dB→线性转换误差远小于 0.5 dB 余量；但必须在探针里验证实际峰值。
3. **草稿/设置**（`src/utils/audioEqualizer.ts`、`src/utils/audioEqualizerModCurve.ts`、`src/components/audio-workspace/useAudioEqualizerDraft.ts`）：
   - `choosePreset`：载入预设的 `gains/effects/preampDb`，`preampAuto=true`；自定义槽载入槽的 `preampDb/preampAuto`；
   - `writeCustomDraft`：写入自定义槽时同时写入当前 `preampDb` 与 `preampAuto`；在 `preampAuto=true` 时按新 gains 重算；内置预设在手动拖动 band/preamp 后按现有习惯转成当前自定义槽（与 band 编辑相同，不新增「修改过的内置预设」状态）；
   - 新增 `updatePreampDraft(dB)`（只改草稿，拖动结束 `commitDraft`；步进按钮可一次提交）与 `resetPreampAuto()`（重算并置 auto=true，仍写自定义槽）；`resetActiveCustomSlot` 同时把 preamp 重置为 0/auto；`equalizerConfigured` 包含 preamp；`cloneSettings` / `dirty` 比较包含两个字段；
   - `useAudioEqualizerDraft` 的返回类型、`presetIds`、`chosenPreset` 等对外接口只在需要处增加 preamp 字段，更新相应单测。
4. **模组宿主**：`src/mods/runtime/equalizer/hostEqualizer.ts` 若通过 `planAudioSoundPreset` 读预设，必须带出 preamp；`FoliumEqualizerPresetId` 集合不变；不要向模组新暴露一套 preamp API，除非另立契约。更新 `test/unit/mod-system/foliumEqualizer.test.ts` 的期望值（现有预设曲线会变）。
5. **主进程无新参数用于 Web**：Web 不经过主进程，无需 IPC 改动。

## 6. HiFi 端实现与契约

1. **类型与校验**：
   - `src/types/hifi.ts`：`HifiEqualizerConfig` 增加 `preampDb: number`（以及已有的 `enabled`/`gains`）；`HifiEngineConfig` 的深层校验/相等判断包含该字段。
   - `electron/hifi/equalizerFilter.cjs`：
     - `validateEqualizerConfig` 接受 `preampDb`（有限数，clamp 到 [−24, 0]，保留 1 位或允许 0.1 精度）；旧调用缺该字段按 0 处理，绝不抛给旧测试；
     - `isEqualizerActive`：`enabled && (任一 |gain|>0.05 或 |preampDb|>0.05)`；
     - `buildEqualizerAf`：`preampDb` 非 0 时在 lavfi 链最前加一段固定增益 `volume` 滤镜，再拼接现有的 10 段 biquad 串；preamp=0 时不加该段，保证与现有 `af` 字符串完全相同。具体写法（如 `volume=<...>dB` 及是否支持 `precision=double`）以 P0 实测为准，见 §9。
   - `electron/hifi/effectFilter.cjs`：`buildNativeAf` 已复用 `buildEqualizerAf`，不应再重复加 preamp；测试确认「preamp → EQ → 高/低通/宽度/压缩」顺序。
   - `electron/hifi/hifiIpc.cjs`：`validateEngineConfig` 对 `equalizer` 的字段白名单/嵌套校验接受 `preampDb`；其余配置字段不因本次扩展意外放行。
2. **渲染端下发**：
   - `src/stores/useHifiSettingsStore.ts` 的 `selectHifiEngineConfig` 从 heard 设置带入 `preampDb`（注意 `preampAuto=true` 时使用已重算的 heard preamp）；`isSameEngineConfig`/相关比较键包含 preamp；
   - `src/components/hifi/useHifiPlaybackBridge.ts` 与 `src/App.tsx` 的 `configure` 路径可以不改调用方式（配置对象自动携带），但必须检查是否有手写字段拷贝、模块曲线重算和 preview 音量逻辑需要同步；
   - `useHifiSignalPath` / `signalPath` / `hifiSignalText`：均衡器激活判据加入 preamp；preamp-only 时也产生 `native-processed`（非逐位直通），文案中可显示「均衡器（含预衰减 −x dB）已处理」；不改信号链级数和结论枚举；
   - `HifiBypassNotice` 仅在均衡器/效果都不生效时提示的老文案需要检查；有 preamp-only 时不能误报「均衡器无效」；
   - 冻结文件约束：`signalPath.ts`、`useHifiPlaybackBridge.ts`、`mpvSession.cjs` 若必须改，走 `feat/hifi-*` 分支、记录改动用意并跑真实探针；理想路径是只改 `equalizerFilter.cjs`/`hifiIpc.cjs`/`useHifiSettingsStore.ts` 等外围文件的字段透传。**不要把 preamp 实现成 mpv `--volume` 或软件音量变化**；必须是 `af` 滤镜链内的数字增益。
3. **DoP 与多声道**：
   - 沿用现有规则：真正 DoP 的曲目清空整个 `af`（因此 preamp 也不生效）；非 DoP PCM 曲目正常使用；
   - 数字 `volume` 滤镜在 6 声道下逐声道等量衰减，不改变声道数；P0 要验证；
   - 不新增延迟/不修改 arm / ao-reload / streamSilence / 音量域；热更新只修改 `af`，开关/预设变化沿用已有的 `syncEqualizerAf` 与 `configure` 去重路径。若 `mpvSession` 的配置归一化/相等判断需要认识 `preampDb`，按冻结流程做最小改动并补测试。

## 7. UI 与文案

1. **控件位置**：
   - 新增共享组件 `src/components/panelTab/equalizer/EqualizerPreampControl.tsx`（或并入现有 `EqualizerBandGrid.tsx` 的头部行），在 `ListeningSection`（音频工作台 → 听感）与 `AudioEqualizerDialog` 两处复用；
   - 行内容：标签「预增益（Preamp）」；数值（等宽数字，1 位小数，如 `−12.6 dB`）；`−` / `+` 步进按钮（0.1 dB）或拖动条；状态徽标「自动」/「手动」；手动时显示「恢复自动」按钮；只读时禁用（`readOnly`），HiFi 路由下允许编辑（均衡器可编辑，效果链只读的规则不变）；
   - 当手动值高于当前自动值（余量不足）时显示小警告图标与提示「可能削波」；当 `enabled=false` 时控件仍可预设/调整（与频段推子一致），但提示不生效。
   - 交互遵循现有草稿模型：拖动/连续点击中只修改 draft，松手/确认时 `commitDraft`；不要每个 pointermove 调 IPC `configure`。
2. **手工调整的行为**：
   - 选中内置预设后改 preamp → 沿用「任何手工 EQ 修改转为当前自定义槽」的现有行为（和推子一样），该槽记住 `preampDb` 与 `preampAuto=false`；
   - 内置预设本身不被修改；再次点选该预设会回到预设的静态 preamp；
   - 自定义槽中改 gain：`preampAuto=true` 时自动重算并同步槽的 preamp；`preampAuto=false` 时保持手动值；切槽/重启后保留手动值；
   - `resetActiveCustomSlot` 重置为 flat、中性效果、preamp 0/auto。
3. **i18n 与说明**：
   - 新增 key 同步进 `src/i18n/locales/` 所有语言文件（zh-CN、en、in；繁体由构建生成），遵循 `t()` 与文字规范；
   - 预设 description/tooltip 写清数据来源与「十段近似」；建议文案：
     - `loudness` 等响补偿：「参考 ISO 226 等响曲线：补偿小音量下低频与高频的听感损失（10 段近似）」
     - `harman` 哈曼曲线：「参考 Harman 2018 头戴式目标低频增量（10 段近似）」
     - `gentle` 舒缓：「参考 oratory1990 目标相对 Harman 2018 的差异：收敛低频、轻微提亮空气感（10 段近似）」
     - `live` 现场演出：「参考扩散场与平坦房间目标差异：提升临场与空气感（10 段近似）」
     - `classical` 古典：「参考 Harman 2018 无低音增强目标：收敛低频，保持中高频自然（10 段近似）」
     - `electronic` 电子：「参考 Harman 2019 入耳式目标低频增量，比哈曼更强（10 段近似）」
   - 帮助文档（音频工作台/均衡器相关文章）增加：preamp 是什么、为什么调预设会整体变小、自动公式（简化版）、哪类预设用了哪些数据来源、拟合限制、手动微调与恢复自动。
   - 帮助中明确：不提供设备型号预设，AutoEq/OPRA 的设备数据不随产品分发或联网使用。

## 8. 兼容、迁移与设置流转

- **预设 ID/模组契约**：`AudioSoundPresetId` 13 个值、`FoliumEqualizerPresetId` 的 6 个承诺 ID、自定义槽 ID 都不变；只改内置曲线数值与新增 preamp 字段；`hostEqualizer` 和契约测试同步。
- **已有设置**：不强制重写用户已存的 `gains`；首次加载按已有 gains 补算 auto preamp（见 §4.3）。用户重新点选内置预设后载入新曲线（并由新曲线给出新 preamp）；旧曲线可能保留在已保存设置中，直到用户重新选择，这是既有「不偷改用户声音」政策的延续。
- **存储键**：不改 `audio_equalizer_settings`；不新增键；`src/services/settingsTransfer/settingDestinations.ts` 不需新增行，但要确认序列化/反序列化、配置导入导出与迁移函数能保留新字段（补往返测试）。
- **回退**：旧版本读到带新字段的 JSON 时按未知字段忽略即可，回退不会崩；但旧版本没有 preamp 保护，可能出现升级前削波行为；发布说明中写明这是回退已知限制。若需要降级到本版前，不需清数据；重新升级后手动覆盖字段仍在（若无手动覆盖则重新自动计算）。
- **ReplayGain / 音量 / 效果链**：三者字段与计算不变；`AudioEqualizerSettings.enabled` 仍同时控制 EQ 与效果链；ReplayGain 独立于 `af` preamp，二者同时存在时是各自独立的增益阶段（后续 ReplayGain 计划按 `hifi-effects-next.md` 执行，不在本计划合并）。

## 9. 测试与探针门禁

### 9.1 单测

- `autoPreampDb`（新建 `test/unit/utils/audioPreamp.test.ts`）：
  - 表列 13 个内置预设的自动 preamp 与字面量相等（容差 0.05 dB；要求 1 位小数一致）；
  - `flat`/全 0/仅衰减 → 0；全段 +12 → −19.0；随机/边界 gains 不产生 NaN、超出 [−24,0] 或非 0.1 步进；
  - 网格细分（4096 vs 16384）、采样率覆盖检查；纯函数不引用 DOM。
- 设置模型（`test/unit/utils/audioEqualizer.test.ts`、`test/unit/utils/audioEqualizerModCurve.test.ts` 等）：
  - 旧 JSON 缺 `preampDb/preampAuto` 时按当前 gains 补算；槽位旧数据同理；非法/越界输入回退；
  - `planAudioSoundPreset` 选择内置/槽都带出正确 preamp 与 auto；`resolveModeId` 匹配逻辑、相等比较、自定义槽克隆/重置；
  - 模组曲线覆盖 gains 后，auto 模式重算 preamp；手动模式保留手动值；曲线只读状态下不会改写设置。
- 草稿 hook（`test/unit/player-panel/audioEqualizerDialog.test.ts`、`test/unit/audio-workspace/` 下现有 draft 测试）：
  - 选预设载入预置 preamp；拖 band 后 auto 重算；微调 preamp 转自定义槽并记住手动值；`resetPreampAuto`；切槽/切预设/重置；`commitDraft` 的频率/次数（拖动中不发 IPC）；`equalizerConfigured` 在 preamp-only 时为 true、禁用时为 false。
- Web 图（`test/unit/services/audioEqualizerGraph.test.ts` 或现有 mock graph 测试）：GainNode 值 = 10^(dB/20)、0 dB 为 1、禁用回 1、平滑调用；节点连接顺序 input→preamp→10 filters→output。
- HiFi：
  - `test/unit/electron/hifiMpvSession.test.ts` 及 equalizer/effectFilter 测试：`validateEqualizerConfig` 接受字段、范围限制、旧配置缺省 0；`isEqualizerActive` preamp-only；`buildEqualizerAf` 顺序与 preamp=0 字符串逐字不变；`buildNativeAf` 不重复加；`preamp → EQ → effects` 顺序；`configure` 变更触发 af 更新（通过现有 mock/真实 session 测试层，勿只测导出的纯函数）；`HifiEngineConfig` 相等判断包含 preamp。
  - 信号链/文案测试：preamp-only 得 `native-processed`/非直通；`hifiSignalText`、`HifiBadge`、`HifiBypassNotice` 文案快照按新规则更新；`hifiIpc` 校验测试。
- 契约与设置：`test/unit/mod-system/foliumEqualizer.test.ts` 更新新曲线与 preamp 透传；settingsTransfer 导入导出往返；docs/i18n 相关 Dedicatus 检查。

### 9.2 P0 探针（实施前/实施中，必须在报告里给原始数字）

复用并扩展现有 HiFi 均衡器 P0 探针资产；至少覆盖：

1. **HiFi `volume` 滤镜可行性（第一个风险门）**：确认打包 mpv 的 lavfi `volume` 滤镜可用、`dB` 参数语法、是否支持/需要 `precision=double`，并核对与 `biquad precision=f64` 串联后的实际精度/频响。若不满足，比较备选（同精度支持的增益滤镜/在滤波器链中实现线性增益），**禁止**退回 `--volume`/软件音量域；该结论写入 P0 记录后再继续 UI 部分。
2. **频响与衰减精度**：在 44.1/48/96/192 kHz 下，以含各预设曲线的信号/扫频验证：开启 preamp 后的输出比无 preamp 时在 1 kHz 等全频点整体下降等于设定 dB（误差目标 ≤0.1 dB）；与 WebAudio 的差值目标 ≤0.2 dB（仅限数学上可对齐部分）。
3. **削波**：满幅输入 + 全段 +12 dB，自动 preamp −19.0 dB 时，Web 与 HiFi 输出峰值均不超过约 −0.4 dBFS（留 0.5 dB 余量），无顶满采样；不使用 preamp 时记录原有削波百分比作为对照，不改旧行为（preamp=0 可复现旧削波）。
4. **配置与链路**：preamp 只在 `af` 内生效；preamp-only（gains=0、手动 −3 dB、enabled=true）在 Web/HiFi 都确实衰减；`enabled=false` 两端完全直通；`flat` + 0 时 `af` 为空；6 声道输入保持 6 声道；DoP 仍清空整个 `af`；开启/修改 preamp 不改变 `--volume`、不新开 AO、不新增 under-run/爆音；切歌、连续拖进度条与反复切预设按现有音质验收条目观察。
5. **拟合模型验证**：用实际 WebAudio/FFmpeg 响应抽样检查 10 段拟合模型与真实实现的偏差；若某个预设偏差 >0.5 dB，先记录并按统一余量或重新拟合处理，不改公式外的单点特判。

## 10. 实施拆分与工作量（估算）

| 阶段 | 内容 | 估算 |
|---|---|---:|
| A. 纯函数与预设表 | `audioPreamp.ts`、6 条曲线、13 个 preamp 字面量、拟合/验证脚本结果复核、单测 | 0.5–1 天 |
| B. 数据模型与迁移 | `audioEqualizer.ts`、`audioEqualizerModCurve.ts`、normalize/导入导出、模组宿主、数据测试 | 1 天 |
| C. Web 与草稿 | `audioEqualizerGraph.ts` GainNode、`useAudioEqualizerDraft` 动作/状态、Web 测试 | 0.5–1 天 |
| D. UI/文案/帮助 | 共享 preamp 控件、两处页面、i18n、预设说明、帮助文档、测试 | 0.75–1 天 |
| E. HiFi 链路 | 类型/校验、`equalizerFilter.cjs`/`hifiIpc.cjs`、`useHifiSettingsStore`/信号链、测试 | 1–1.5 天 |
| F. P0 与收尾 | 探针、前后对比、typecheck/相关测试/dedicatus、文档同步 | 0.75–1 天 |

合计约 4.5–6.5 人日；不包含另一条工作线的 ReplayGain/效果链改动，也不包含用户界面走查之外的手工试听。建议先做 A + HiFi `volume` 滤镜探针门（风险前置），再做 B–F；若门禁失败，只重审 HiFi 实现方式，不推翻预设与 Web 部分。

## 11. 风险、回退与验收

### 11.1 风险

- **可听响度下降**：升级后原有均衡器预设整体降低最多约 12.6 dB（相对 flat；只有启用 EQ 的用户、重新加载时）。必须写进发布说明与帮助；不做自动补偿，因为补偿会抵消防削波目的。建议提供「恢复自动」和合理说明，不把 preamp 正增益开放给普通用户。
- **数据/许可**：原始 CSV 不随包；本计划仅嵌入拟合数值并注明来源。发布前由维护者确认来源说明满足预期；若要求更严格，改为不含来源文件名的派生参数或在文档写许可确认结果。
- **10 段拟合误差**：`live` 最大 2.88 dB，`loudness` 高频为外推；UI 不宣称「精确复刻目标」。如果探测发现实际实现误差超出预期，保持 0.5 dB 余量并记录，不通过偷偷改表来掩盖。
- **精度/平台差异**：Web（float32）与 FFmpeg `volume`（可能 float）实现不同；P0 要验证峰值与差异，必要时使用更高精度选项；任何改动不得改变软件音量、ReplayGain、DoP 或 `ao-reload` 逻辑。
- **冻结区与并发工作线**：涉及 `electron/hifi/**`、`signalPath.ts`、`useHifiPlaybackBridge.ts` 时按 AGENTS 走 `feat/hifi-*` 分支与探针；与 `feat/hifi-effects-next` 改动隔离，合并前重定基线并跑相关单测。
- **UI 习惯**：微调 preamp 转自定义槽与拖 band 的现有语义一致，但用户可能预期只是临时调整；帮助与状态徽标要清楚说明，必要时在首次手动调整时给一句提示。

### 11.2 验收清单

- [x] 13 个内置预设的 `gains`/`preampDb` 与 §3.2 表一致；6 个数据溯源预设的来源/拟合/限制写入本文档与帮助。
- [x] `autoPreampDb` 单元向量、迁移、槽位、draft、Web GainNode、HiFi 校验/滤波/信号链/设置导入导出测试通过。
- [x] Web/HiFi 两端实际衰减与设定一致，全段 +12 无硬削波；preamp-only、禁用、flat、6 声道、DoP 行为符合 §9.2（离线 P0，见 [equalizer-preamp-p0.md](equalizer-preamp-p0.md)；真实 6 声道 WASAPI 与真实 DSD DAC 仍留待人工验收）。
- [x] 无新依赖、无新存储键、无联网、无设备型号预设；原始 CSV/标准表未进仓库/安装包；数据来源在文档/帮助可见。
- [ ] `npm run typecheck`、相关单测、`npm run dedicatus`、必要的 `npm run lint` 通过；HiFi 改动按 AGENTS 跑探针并给出前后原始结果与人工验收记录（门禁已跑；真机自动探针未静音 1 轮、静音连续 5 轮通过；人工听感与真实 DSD DAC 待补）。
- [x] [hifi-equalizer.md](hifi-equalizer.md)、[hifi-effects.md](hifi-effects.md) 中 preamp「待拍板」状态在实装时同步更新，本文档与 `docs/README.md` 索引同步。

## 12. 修订记录与后续状态

- 2026-12-31：初稿。确定静态 preamp 范围/公式/手动微调规则、6 个数据溯源场景预设曲线与 preamp 数值、Web/HiFi 实施点、P0 门禁与验收清单；未改代码。
- 2026-12-31：实装 Web GainNode、HiFi `volume` preamp、五槽/预设/草稿/UI/三语文案与单测；离线 P0 结果见 [equalizer-preamp-p0.md](equalizer-preamp-p0.md)（所有采样率 1 kHz 衰减误差 0.0000 dB，与 Web 最大差 0.118 dB，满幅 + 全段 +12 自动 −19 dB 时峰值 −2.35 dBFS）；真机自动探针（`dev/perf/app/hifi-preamp-probe.mjs`）未静音 1 轮、静音连续 5 轮通过；已修复验证期定时器提前触发竞态；人工听感与真实 DSD DAC 仍待验收。
