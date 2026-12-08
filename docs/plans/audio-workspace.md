# 音频处理工作台（M2-38）

> 2026-11-24 定稿。用户拍板：单工作台 + 分轨可独立成窗；分区按「使用意图」而不是「后端链路」；
> 「输出」作为第五个分区；分析并入工作台；8+2 槽位给两个动作（工作台、分轨）；旧音效窗口保留一版过渡并标注「将移除」。
> 分工：**平台/入口部分**与**音频语义部分**可以由两个人并行，界面文件按下面的边界切开。

## 一、要解决的问题

今天的音频处理散在五个地方：音效窗口（预设 + 10 段 EQ + 效果网格 + 分轨）、设置→音乐→播放页（过渡、
ReplayGain、淡入淡出、分轨行）、设置→界面→外观（场景音效）、右侧面板的声音磁贴（智能过渡/效果器/伴奏）、
命令面板的二十多条开关。同一件事有三个入口，而用户想「把这首歌的人声拿掉再调低音」要跨两个窗口。

目标：**一处入口、按意图分区、所有处理链都能进也能操作，灰的时候永远带原因。**

## 二、不能违反的约束

- 只允许一个临时浮层（`useFloatingLayerStore`）；工作台与分轨窗互相顶掉，这是设计而不是缺陷。
- HiFi 路线下所有 Web 处理链不参与出声；工作台里必须只读并说明，不允许假装可调。
- 外部播放器接管时同样只读。
- 不引新依赖、零出网；`electron/hifi/**` 与 `src/components/hifi/**` 的冻结规则不变——工作台只**读**现有 hook。
- 玻璃：`overlay-panel` 预设 `maxWidth: 900`，工作台宽 **860** 不会触发 `too-large`。
- 三语（zh-CN / en / in）；不跑全量 e2e，跑 `tsc` + 相关单测 + `check-glass`。

## 三、形态

```
┌──────────────────────────────────────────────────────────────┐
│ 快速条：音量 ─ 均衡[开] ─ 预设[Lo-Fi ▾] ─ 伴奏 ─ 人声 ─ 输出胶囊 │
├──────────┬───────────────────────────────────────────────────┤
│ 听感     │                                                   │
│ 改造这首 │                分区内容（滚动）                    │
│ 衔接     │                                                   │
│ 看这首   │                                                   │
│ 输出     │                                                   │
└──────────┴───────────────────────────────────────────────────┘
```

- 壳：`FloatingPanelFrame`（`id="audio-workspace"`，`scrim="none"`，`className="w-[860px] max-w-[94vw] h-[620px] max-h-[86vh]"`）。
- 状态：新建 `src/stores/useAudioWorkspaceStore.ts` —— `{ open, section, openAudioWorkspace(section?), closeAudioWorkspace, setSection }`；
  `section: 'listening' | 'remix' | 'flow' | 'inspect' | 'output'`，默认 `'listening'`。对外导出 `openAudioWorkspace(section?)`。
- 深链：`openAudioWorkspace('remix')` 从命令面板/槽位直达；已打开时只切分区。
- 快速条：`src/components/audio-workspace/AudioQuickStrip.tsx`，复用 `QuickTile` 的视觉，但只放五个控制；
  右侧「输出胶囊」点开切到 `output` 分区。
- 分区 rail：`AudioSectionRail.tsx`；内容区 `AudioSectionBody.tsx` 按 section 懒挂载（未激活分区不渲染，避免 5 个
  `useEffect` 同时在跑）。

## 四、五个分区（按意图）

### 1. 听感（默认）

「听起来怎么样」。内容顺序：音效预设 chips → 10 段 EQ → 效果网格 → 响度（ReplayGain 四档 + 音量平衡开关）。

- 复用：`PresetChips`、`EqualizerBandGrid`、`AudioEffectGrid`、`ModCurveNotice`、`HifiBypassNotice`、`ExternalPlayerNotice`。
- 草稿状态：把 `AudioEqualizerDialog` 里「draft + 松手提交」那段抽成 `src/components/audio-workspace/useAudioEqualizerDraft.ts`，
  旧窗口与新工作台共用，**不要复制第二份**。
- 只读条件：`isHifiRoute || isExternalRoute || curveHeard`（mod 曲线播放中）——沿用 `AudioEqualizerDialog:58` 的 `readOnly`。
- 响度：ReplayGain 从现在胶囊的 gain 行与设置页共用同一个 store 动作，工作台里给四档 segmented + 音量平衡 toggle。

### 2. 改造这首

「能不能换个样子听」。内容：`karaoke` / `vocals` 两个一键（亮起=当前就是该预设）、「打开分轨窗」按钮、
场景音效（当前场景的开关与强度）、节拍特效（开关 + 强度）。

- 复用：`STEM_MIXER_PRESETS`、`useStemMixerStore`、`stemMixerDeviceBlock()`、`openStemMixerPanel()`（已存在，M2-37）。
- 四轨推子**不在这里画**：这里只有预设与去分轨窗的入口（用户已同意分轨可独立成窗）。
- 场景音效与节拍特效的控件从设置页/外观区搬过来（搬完设置页只留一句「在工作台里调」+ 深链）。
- 只读/禁用：分轨在 HiFi/外部/automix 下禁用并显示 `stemMixerBlock` 的原因；场景与节拍只在 Web 生效。

### 3. 衔接

「歌与歌之间怎么接」。内容：淡入淡出开关与时长、交叉淡化、智能过渡（automix）开关与预设、
过渡动画预览（`transitionAnimation*` 三个选项）。

- 复用：`useAutomixSettingsStore`、设置页 `transitionSettings` 组里的控件逻辑；预览用现有 `AutomixTransitionAnimation` 的只读演示位。
- 从设置页搬走后，设置页「过渡」卡片只留说明 + 深链。

### 4. 看这首

「它长什么样」。只读观察，不改变声音：

- 波形 / 频谱：复用现有可视化数据源（`usePlaybackVisualizerBridge` 的频谱数据只在播放页挂载，这里需要一条轻量采样，
  先做「每秒 4 帧的降采样读数」，不进 React state）。
- 节拍网格：`beat_this` 的结果（现成分析产物）；没有结果时给「分析」按钮而不是空白。
- 逐字歌词对齐：显示当前歌词源与对齐状态（计划中能力，没有时如实说）。
- HiFi 影子频谱（M3-01 计划）：未开工前这一行显示「HiFi 下暂不可用」，不画假数据。

- 禁止：这里任何控件都不许改变播放状态（只允许「开始分析」这类明确按钮）。

### 5. 输出

「它到底怎么出的声」。内容：当前路由与原因、设备、独占、DoP、软件音量、格式兼容说明（哪些格式只有 HiFi 能解）。

- 复用：`useHifiSignalPath`、`useHifiEngineStore`、`HifiOutputGroup` 的行定义与文案（能复用行就复用，不要第二套措辞）。
- 语义：只读 + 可切设备/独占/DoP（写操作与设置页同一批 store 动作）。
- 顶部输出胶囊显示同一份状态的一句话摘要（如「HiFi · 独占 · 44.1k/16」）。

## 五、入口（三条链都要能进）

| 入口 | 行为 |
| --- | --- |
| 音量胶囊 | 现有按钮改名「音频处理」，`openAudioWorkspace()`（现在打开的是分轨窗，改指向） |
| 命令面板 | `audio-open`（总入口，进「音频」一级组）+ `audio-open-listening/remix/flow/inspect/output` 五条深链；保留已有 karaoke/vocals/reset |
| 8+2 槽位 | 新增两个动作：`audio-panel`（工作台）、`stem-mixer`（分轨直达，复用现有浮层） |
| 设置页「声音」卡片 | 改成打开工作台 + 一句说明 |
| 旧音效窗口 | 保留一版过渡：标题后加 `将移除` 徽标（`options.audioEqualizerLegacyBadge`），内部控件全部只读转发到工作台入口，下一版删除 |

## 六、分工与文件边界

**A. 平台/入口（程序员 A）**

- `src/stores/useAudioWorkspaceStore.ts`
- `src/components/audio-workspace/{AudioWorkspacePanel,AudioQuickStrip,AudioSectionRail,AudioSectionBody}.tsx`
- 浮层 id `'audio-workspace'`、入口接线（胶囊/命令/槽位/设置页）、旧窗口「将移除」徽标
- 命令与槽位：`PLAYER_CONTROL_SLOT_ACTION_IDS` 加 `audio-panel` / `stem-mixer`，补 icon/label/i18n，8 主槽可放
- 不碰：各分区的具体控件与语义（属 B）

**B. 音频语义（音频工程师 B）**

- `src/components/audio-workspace/sections/{ListeningSection,RemixSection,FlowSection,InspectSection,OutputSection}.tsx`
- `useAudioEqualizerDraft.ts` 的抽取（与旧窗口共用）
- 每个分区的禁用/只读原因、预设语义、响度与过渡的参数口径
- 观察区的数据采样（降采样、不进 React state）
- 单测：`test/unit/audio-workspace/*`（分区规则、只读判定、预设口径）

**交界契约（先定下来再各写）**

```ts
type AudioWorkspaceSection = 'listening' | 'remix' | 'flow' | 'inspect' | 'output';
type AudioSectionProps = { isDaylight: boolean; active: boolean };
// 每个 section 只从自己的 store 读状态，不接收父级状态；父级只负责挂载与滚动容器。
```

## 七、分期与估时

| 期 | 内容 | 人 | 天 |
| --- | --- | --- | --- |
| P0 | 壳 + 快速条 + 五分区骨架 + 深链 + 玻璃 | A | 1.5 |
| P1 | 听感（EQ/预设/效果/响度，抽 draft） | B | 1.5 |
| P2 | 改造（karaoke/vocals/场景/节拍 + 分轨窗入口） | B | 1.5 |
| P3 | 衔接（过渡与 automix 控件迁移） | A+B | 1 |
| P4 | 看这首（波形/频谱/节拍/对齐/影子频谱占位） | B | 2.5 |
| P5 | 输出（状态与设备/独占/DoP 行） | B | 1 |
| P6 | 入口收口 + 旧窗口「将移除」+ 设置页措辞 + 门禁 | A | 1 |

合计 10 天（P4 可后置）。合并顺序：P0 → (P1/P2 并行) → P3 → P5 → P4 → P6。

## 八、验收

1. 五个分区从 rail、命令面板深链、槽位都能进；已打开时只切分区不重复开。
2. 每一条处理链在对应分区可操作；HiFi/外部/automix/WebGPU 不满足时**只读 + 原因**，不出现可点但无声的控件。
3. 工作台与分轨窗互斥（开一个顶掉另一个），关闭后回到原来的播放页/所在视图。
4. 玻璃：860×620 不出 `too-large`，`check-glass` 0 new。
5. `tsc` 0；`test/unit/audio-workspace` 与相关 store/单测全过；三语无缺键。
6. 旧音效窗口仍能用，标题带「将移除」，内部操作与工作台等价（同一份 draft 与 store）。

## 九、落地记录（2026-11-24，一次做完）

六个分期全部落地，落在 main 上的一笔提交里（起点 `ca83beeec`）：

- 壳：`src/stores/useAudioWorkspaceStore.ts`（含非 React 的 `openAudioWorkspace/closeAudioWorkspace/setAudioWorkspaceSection`）、`FloatingLayerId` 加 `audio-workspace`、`src/components/audio-workspace/{AudioWorkspacePanel,AudioQuickStrip,AudioSectionRail,AudioSectionBody}.tsx`。
- 五分区：`sections/{Listening,Remix,Flow,Inspect,Output}Section.tsx`。改造分区直接复用 `StemMixerSection`（同一份 store 与推子），没有另抄一份；观察区的频谱从 `motionSignals.spectrum` 逐 rAF 画，不进 React state。
- 草稿：抽成 `useAudioEqualizerDraft.ts`，旧 `AudioEqualizerDialog` 与新分区共用；旧窗口保留一版，标题旁加「将移除」并给一个跳去工作台的按钮。
- 入口：音量胶囊的按钮改名「音频处理」并 `openAudioWorkspace()`；命令面板 6 条（`audio-open` 总入口 + 五条深链，`audio-` 前缀归 `audio` 菜单）；槽位 `audio-panel`（→ `audio-open`）与 `stem-mixer`（→ `stem-mixer-toggle`）；设置页「声音」组改成工作台入口。
- 三语：`audioWorkspace` 56 键 + `options` 8 键 + `commandPalette.commands` 6 条，`en / zh-CN / in` 同步。

门禁原始结果：`tsc --noEmit` 0；`vitest run` 813 文件 / 9708 用例通过（22 跳过，退出码 0）；`node dev/dedicatus/cli.mjs` 新问题 0、基线内 38；`node tools/check-glass.mjs` 0 new（6 个基线文件、1 条既有 warning）；开窗实测面板 860×620、`data-glass-too-large` 为空，五个分区逐张截图（`.tmp/shots/audio-workspace-*.png`）。

**没做/留到后面**：观察区的 HiFi 影子频谱仍是占位（M3-01 没开工，照实写「attached 之后才有」）；三个分区里的「只读原因」只覆盖 HiFi / 外部 / 模型缺失三档，低配机器的节拍特效原因沿用设置页原话。
