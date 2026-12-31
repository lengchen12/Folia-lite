# HiFi 效果链 · 下一步任务书（Phase 1 收尾 + 音频增益伴随项）

日期：2026-12-31
状态：程序侧实现与验证完成（2026-12-31）；人工听感验收待做
前置阅读：[hifi-effects.md](hifi-effects.md)、[hifi-effects-p0.md](hifi-effects-p0.md)、[hifi-scene-sound.md](hifi-scene-sound.md)、[hifi-equalizer.md](hifi-equalizer.md)、AGENTS.md 的音质冻结区。

## 0. 背景与范围

`feat/hifi-equalizer` 已合入 `dev`；10 段 EQ、Phase 1 的四项原生效果、逐项可编辑状态、IPC 校验、`af` 组合、DoP 清空、声道传递和界面旧断言（`56a78fa4d`）已经落地。Phase 2/3（比特降质、空间混响、抖晃、黑胶噪声、场景声线进 mpv）不在本任务书内，继续只记方向。

本批要做完四件事：

1. 补齐 Phase 1 的验证证据与真机验收（P0 残留 + 效果链听感探针）。
2. 修正已知正确性问题：信号链误报、`applied.af` 提交时机、旧曲目声道缺失、探针字段缺口。
3. 补齐任务书要求的展示：主进程真实 `af` 状态、部分生效/被绕过项、三档绕过提示、场景声线短期显示修复、远端状态与帮助文案。
4. 实施 Phase 1 的独立伴随项「音频增益（ReplayGain）」。[hifi-effects.md](hifi-effects.md) 当前正文没有这一章；以下第 4 节按先前已拍板口径补录，若产品决定不做，整节删除后再开工。

不做：新依赖、新存储键、修改 `--replaygain=no` / `--volume` 语义 / 软件音量与端点音量模型；不做 Phase 2/3；不做场景声线长期卷积接入；不碰歌词工作区。

## 1. 优先级 0：补齐验证证据

### 1.1 P0 剩余测量

- **CPU / 延迟**：在 44.1/48/96/192 kHz、2/6 声道下，分别测 EQ-only 与 EQ+四项全开的 mpv CPU、实时系数与可感知延迟。把矩阵、原始读数补进 [hifi-effects-p0.md](hifi-effects-p0.md)。超预算时先缩小支持表并把效果标「仅 Web」，不改门槛来凑通过。
- **运行期 `af` 行为**：补 idle、loadfile 前设置、热更新、清空与恢复、暂停中修改、DoP 清空、`--audio-spdif=dsd` 下 PCM 正常挂滤镜、gapless 预载下相同/不同 `af` 的实测记录；不要只引用静态导出结果。
- **真机验收**：独占与共享各至少 50 次真实动作，覆盖每个新效果的开关/拖动/极值、切预设、暂停/恢复、seek、切歌与无缝预载。要求 0 次 AO 重开、0 次掉独占、0 条 under-run 风暴、无可感断音/咔哒；`--mute=yes` 数据不能替代未静音测试与人工听感。保存原始 JSONL 与汇总结果，报告写清哪些是程序侧证据、哪些是人工结论。

### 1.2 听感探针与自动化测试补洞

- [equalizerListenProbe.cjs](../../electron/hifi/equalizerListenProbe.cjs) 的 `configure` 补记 `effects`、`channels`，`load` 补记 `channels`；同步 [hifi-equalizer-probe.mjs](../../dev/perf/app/hifi-equalizer-probe.mjs) 与 [hifi-equalizer-listen-report.mjs](../../dev/perf/app/hifi-equalizer-listen-report.mjs)，让报告能核对「当时开了哪些效果、几声道」。
- 为上面的探针字段补单测，并沿用现有探针测试的只读约定：探针绝不能改变会话行为。

## 2. 优先级 1：正确性与真实状态

### 2.1 主进程真实 `af` 状态

任务书 [hifi-effects.md](hifi-effects.md) §3.1 明确要求：实际生效与结论必须以主进程真实 `af` 状态为准，渲染端不能自己猜「应该生效」。

- 在主进程会话/引擎状态中暴露只读的有效 `af` 或等价的已应用效果摘要；渲染端 [useHifiSignalPath.ts](../../src/components/hifi/useHifiSignalPath.ts) 与相关 UI 以它为准。
- 不改变 arm / `ao-reload` / `streamSilence` / 音量时机；只暴露状态，不增加新的输出控制路径。`mpvSession.cjs`、`signalPath.ts` 属于冻结文件，按 AGENTS 在 `feat/hifi-*` 分支做并跑前后探针。
- 该状态下再判定「均衡器/效果链是否实际生效」，避免 `set_property af` 被拒、滤镜不支持或尚未载入时 UI 谎报已处理。

### 2.2 `applied.af` 提交时机

[mpvSession.cjs](../../electron/hifi/mpvSession.cjs) 的 `applyConfig` 与 `syncEqualizerAf` 现在在命令成功前就更新 `applied` / `applied.af`；失败后不会重试且状态失真。

- 改成命令成功后再提交对应 `af`；失败时保留旧值并让上层可见。
- 补测试覆盖命令被拒、重试、并发配置更新；不得改动 arm / `ao-reload` / `streamSilence`。

### 2.3 信号链真实文案与三档提示

- 修 [HifiSignalPathPanel.tsx](../../src/components/hifi/HifiSignalPathPanel.tsx) 的页脚选择：不能再用 `verdict === 'native-processed'` 代表「均衡器/效果已处理」。共享输出、其他转换、只有效果无均衡器等情况要显示相符的文案，不再出现「阶段显示已转换、页脚却显示已绕过」。
- 实现部分生效：按 [hifi-effects.md](hifi-effects.md) §2.3/§3.2，仅部分支持项生效时信号链显示「已转换（部分）」，说明里列出仍为 Web-only 的非中性项（`drive` / `crush` / `wow` / `noise` / `space`）及 `width` 因非双声道/声道未知而跳过的原因。
- [HifiBypassNotice.tsx](../../src/components/hifi/HifiBypassNotice.tsx) 改成三档语义（没有任何项生效 / 仅均衡器或有项但部分绕过 / 均衡器加部分或全部支持效果生效），每档明确提 Web-only 效果与场景声线，并提供「切到 Web」按钮；同步 [ListeningSection.tsx](../../src/components/audio-workspace/sections/ListeningSection.tsx)、[AudioEqualizerDialog.tsx](../../src/components/panelTab/AudioEqualizerDialog.tsx)。
- 同步三份 locale（`zh-CN.ts` / `en.ts` / `in.ts`）、[hifiSignalText.ts](../../src/components/hifi/hifiSignalText.ts)、帮助文档 [08-hifi.md](../../docs/help/08-hifi.md) 与 [hifiSignalText 测试](../../test/unit/hifi/hifiSignalText.test.ts)；远端状态 [useElectronPlaybackBridge.ts](../../src/components/app/playback/bridges/useElectronPlaybackBridge.ts) 与 [lan-remote app.js](../../electron/lan-remote/app.js) 按实际支持项更新，不谎报全不可用或全可用。

### 2.4 旧曲目声道回填

[hifiTrackLoad.ts](../../src/services/hifi/hifiTrackLoad.ts) 从 `audioFormat.channels` 取声道数，但 [ensureLocalSongAudioFormat](../../src/services/localMusicService.ts) 当前只被 [ParamsTab.tsx](../../src/components/panelTab/ParamsTab.tsx) 调用。旧曲库中缺少 `audioFormat` 的歌曲会得到未知声道，使 `width` 无法使用并被显示为「当前曲目不适用」。

- 在扫描/曲库刷新时补齐声道信息，或至少在进入 HiFi 判定前按需回填；不得猜声道，拿不到时仍标不适用、不静默降混。
- 增加缺失 `audioFormat` 的记录迁移/懒回填测试。

### 2.5 场景声线短期修复

按 [hifi-scene-sound.md](hifi-scene-sound.md) §3 实施，不碰冻结区和音频行为：

- 信号链在「路线=HiFi + 场景支持扬声器 + 声线追踪开」时显示「场景声线：已绕过/未接入（仅 Web）」，附「切到 Web 引擎」按钮；不计入转换、不改 verdict 计算。优先在展示层实现。
- [SoundTracingGroup.tsx](../../src/components/scenes/settings/SoundTracingGroup.tsx)、[SceneSettingsPanel.tsx](../../src/components/scenes/settings/SceneSettingsPanel.tsx) 显示当前引擎不支持的内联提示与切换按钮；开关仍可编辑；切换 Web/HiFi 时给非阻塞提示。
- 三份 locale、[08-hifi.md](../../docs/help/08-hifi.md)、[src/components/scenes/README.md](../../src/components/scenes/README.md) 与对应界面测试一并更新。

## 3. 优先级 2：音频增益（ReplayGain）Phase 1 伴随项

与均衡器/效果链**独立开关、独立状态、独立信号链级**，不与效果链共用 `enabled`、预设或存储状态。

### 3.1 产品语义

- 单曲、专辑模式完整支持；只能输出固定增益，「智能平衡」使用整曲读数的固定增益版本。明确告知与 Web 动态版的差异：HiFi 不采集实时 meter、不在播放中微调、不写入整曲播放记录。
- 独立的 `audioGain` 信号链级；增益生效时不能显示逐位直通。`af` 顺序固定为：音频增益 → 均衡器 → 效果链。
- 保持 `--replaygain=no`、`--volume=100`、软件音量与音量模型不变；因此增益必须走独立的 lavfi 增益滤镜，不借用 mpv ReplayGain 或软件音量域。
- DoP 曲目清空整个 `af`；多声道文件逐声道施加同一增益，不改变声道数。

### 3.2 门禁与实现

- 先做 Phase 0：核对现有 ReplayGain 读数/设置来源（单曲/专辑/智能平衡）；验证增益滤镜的数值准确度、削波与峰值行为、44.1/48/96/192 kHz 与 2/6 声道；测不同增益在切歌、连续播放、暂停中改增益时无点击、无 AO 重开、无 under-run。P0 报告补进 [hifi-effects-p0.md](hifi-effects-p0.md) 或独立报告，先过门禁再写产品代码。
- 主进程兼容字段：`HifiEngineConfig` 增加独立 `audioGain`（或明确的等价结构），在 [hifiIpc.cjs](../../electron/hifi/hifiIpc.cjs) 校验白名单与有限数值范围；缺失/非法沿用上一份；`af` 组合在 `effects`/`equalizer` 之前插入增益段。
- 无缝预载：不同增益会令 `preloadNext` 的目标 `af` 不同。禁止让预载曲目在增益尚未生效时先唱第一个音符；先用探针确定可接受的方案（拒绝预载并走普通载入，或预载前确认能先应用 `af`），并按探针结果和现有 gapless/arm 规则实现；不得改动 arm / `ao-reload` / `streamSilence`。
- 配置下发：在 [useHifiSettingsStore.ts](../../src/stores/useHifiSettingsStore.ts)、[App.tsx](../../src/App.tsx)、[useHifiPlaybackBridge.ts](../../src/components/hifi/useHifiPlaybackBridge.ts) 两处都传；扩展 [signalPath.ts](../../src/services/hifi/signalPath.ts) 的 `audioGain` 级及静态文本、信号链面板、绕过提示、远端状态与三份 locale。
- 测试：数值映射、非法配置、组合 `af` 顺序、DoP 清空、多声道、预载拒绝/切换、不同增益切换无重启探针；`delivery` 前补报告与文档。

## 4. 交付顺序与门禁

1. 从 `dev` 切新的 `feat/hifi-*` 分支；不要混入歌词或其他主题的改动。
2. 先跑第 1 节的 P0/探针证据；未拿到数据前不把对应效果标成“已验收”。
3. 按 2.2 → 2.1 → 2.3/2.4/2.5 收敛正确性与展示；涉及冻结文件先确认范围并跑前后探针。
4. 音频增益先过第 3.2 节门禁，再实现；若滤镜数值/削波/热更新不达标，按任务书原则标为未支持或回退，不发布近似版本。
5. 交付前运行 `npm run typecheck`、`npm run dedicatus`、相关单测/界面测试；不要求无关全量测试。当前 `dev` 已通过此前修复的两条 UI 测试（`56a78fa4d`），不允许重新变红。
6. 更新 [hifi-effects.md](hifi-effects.md)（补上 ReplayGain 章节与准确状态）、[hifi-effects-p0.md](hifi-effects-p0.md)、帮助文档 [08-hifi.md](../../docs/help/08-hifi.md)、[src/services/hifi/README.md](../../src/services/hifi/README.md) 与 [docs/README.md](../README.md) 索引。

## 5. 验收清单

- [ ] P0 有 CPU/延迟、运行期 `af`、真机 ≥50 动作/模式与人工听感证据；原始数据可复查。
- [ ] 听感探针记录 `effects` 与 `channels`；报告能核对配置。
- [ ] 信号链以主进程真实 `af` 为准；不再出现「阶段已转换、页脚已绕过」。
- [ ] 部分生效显示「已转换（部分）」并列出被绕过的 Web-only 项与 `width` 跳过原因。
- [ ] `HifiBypassNotice` 三档语义、Web-only 与场景声线说明、切 Web 入口齐全。
- [ ] `applied.af` 仅在命令成功后提交，失败可重试且状态不谎报。
- [ ] 旧曲目声道回填后 `width` 判定正确；声道未知时明确不适用。
- [ ] 场景声线短期显示修复完成，不改冻结音频逻辑。
- [ ] 音频增益独立开关/信号链级、固定增益语义、`af` 顺序、DoP/多声道/预载/热更新探针与测试全部通过，文案明确与 Web 动态版的差异。
- [ ] `typecheck`、`dedicatus`、相关单测/界面测试通过；文档与三份 locale 同步。

## 6. 风险与回退

- **冻结区**：`mpvSession.cjs`、`signalPath.ts`、`useHifiPlaybackBridge.ts` 等改动必须在 `feat/hifi-*` 分支并跑前后探针对照；显露真实 `af` 状态优先做只读快照，避免改变 arm / `ao-reload` / `streamSilence` / 音量模型。
- **CPU/延迟**：四项全开或增益滤镜在 96/192 kHz、6 声道下可能超预算；实测超限就缩小支持表、标「仅 Web」，并同步 UI/测试/文档，不改门槛。
- **音频增益范围**：只做固定增益版智能平衡，不把 Web 动态处理或整曲播放记录带进 HiFi；若产品要求动态版，另立任务书。
- **文档漂移**：当前 [hifi-effects.md](hifi-effects.md) 尚未包含音频增益章节；实施前先把第 3 节内容补进主任务书或明确本文件为现行依据。
