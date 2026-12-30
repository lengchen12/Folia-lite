# 场景声线与 HiFi：现状、短期修复与长期方案

日期：2026-12-30
状态：计划（短期显示修复与长期接入都尚未实装；本文件只做策划与风险记录）
前置阅读：[hifi-effects.md](hifi-effects.md)、[hifi-equalizer.md](hifi-equalizer.md)、`docs/plans/hifi-baseline.md`、`src/components/scenes/README.md`、AGENTS.md 的音质冻结区。

## 0. 结论

1. **当前就是会静默失效**：影厅场景开启「声线追踪 + 影厅」后，HiFi（mpv）路线下音乐以干声播放，场景的房间声学完全没生效；开关仍显示开着，信号链也没有任何一级提示被绕过。这是当前最明显、优先级最高的体验问题。
2. **先做低风险显示修复，不碰冻结区**：在信号链里增加「场景声线」的如实显示，明确「已绕过/未接入（仅 Web 引擎生效）」并给「切到 Web 引擎」入口；把「处理」改名为「软件音量」；在场景设置和开关旁标出当前播放引擎不支持；补全绕过提示文案。这一档不需要把场景声学接进 mpv，也不应以任何方式改动 arm / `ao-reload` / `streamSilence` / 音量模型。
3. **真正把场景声线接进 HiFi 是更大工程，单独立项**：可以复用后台 Steam Audio 算出的 4 声道 true-stereo IR，在 mpv 滤镜链里做卷积，而不是移植整个 Steam Audio；要先 P0 探针（4 声道卷积、延迟、CPU、采样率、`af` 更新）再决定是否产品化。
4. **优先级**：先做「如实显示 + 引导切 Web」；再做效果链的 HiFi 子集（[hifi-effects.md](hifi-effects.md)）；最后评估场景声线的 HiFi 接入。场景声线的价值与风险都高于普通效果链，若 P0 不达标，就继续保持「仅 Web」的清晰状态。
5. **拟定规则（与场景统一方案一起落）**：开启场景声线时，禁用或自动归零「空间混响」`space`。场景本身已经按影厅几何生成房间 IR，再叠加一个约 2.2 秒的通用卷积混响只会把声音弄浑。保留用户存储的原值，关闭场景声线后恢复其作用；UI 要说明「空间混响已暂时禁用」，不要改非场景模式下的值。

## 1. 当前场景声线的真实链路

1. 影厅清单 `src/components/scenes/cinema/entry.ts` 声明 `sound: { acoustics: 'mesh', music: 'speakers' }`（只有带扬声器的场景才走房间声；不支持音乐或没有扬声器的场景拿 `silentSceneSound`）。
2. `src/components/scenes/engine/SceneHost.tsx` 只在 `manifest.sound.music === 'speakers'` 时创建 `createHostSceneSound` 并赋给 `ctx.sound`；`src/components/scenes/engine/sceneSound.ts` 订阅 `useSoundTracingStore`（键 `scene_room_sound` 默认关、`scene_room_output` 默认 `headphones`）和 `useSceneSettingsStore`（座位/视点）。
3. `src/services/sceneSound/sceneSound.ts` 组合房间请求（网格 `meshes` / 材质 / 两个虚拟扬声器 L、R 位置 / 当前听者座位 / 耳机或音箱输出 / 采样率）；调用后台 Steam Audio（`electron/acoustics` 离线 worker，4.8.1，缓存位于 `userData/scene-acoustics`）得到 4 声道 true-stereo IR（顺序 L→L、L→R、R→L、R→R），或复用缓存。
4. 播放依赖 Web Audio 的 `RoomSlot`：`src/components/app/playback/bridges/usePlaybackAudioBridge.ts:201` 在建立 Web 播放图时注册 `{ context, from: fadeNode, to: gainNode }`；`src/services/sceneSound/roomStage.ts` 在 `fade → room → volume` 之间插入双卷积器 / limiter，按 IR 长度和增益平滑切换；找不到 slot 或 IR 采样率与 AudioContext 不匹配时走 `goDry()`，`tier` 回 `off`，音乐以干声继续。
5. **HiFi 路线**走 mpv，不建立这条 Web 播放图（也没有 RoomSlot），因此 `sceneSound` 找不到 slot，直接 `goDry()`；`useSoundTracingStore` 里的开关仍然是开着的。`SceneHost`、场景视觉与设置都不受影响，缺的只是房间声学处理。

关键代码位置：`src/services/sceneSound/sceneSound.ts`、`roomStage.ts`、`acousticsTypes.ts`、`src/components/scenes/settings/SoundTracingGroup.tsx`、`SceneSettingsPanel.tsx`、`useSoundTracingStore.ts`、`src/services/playbackGraph.ts`。截图里的场景设置（画质、声线追踪、设备、开灯、幕布、座位图）来自这些组件；`SoundTracingGroup` 目前只判断场景清单是否支持扬声器，**不判断当前播放路线**。

## 2. 对当前截图的判断

合理的部分：

- 源文件是 192 kHz / 24 bit FLAC，共享输出被系统混音器重采样到 48 kHz / 32 bit float，信号链显示「经过系统混音器」正确。
- 「均衡器已转换」正确：10 段均衡器在 mpv 的 lavfi 里改变了每个采样，不能算逐位直通。
- 如果换成独占输出且端点支持 192 kHz，可以不再重采样，结论会变成「原生处理」；但开了均衡器仍不是逐位直通，这是预期语义。
- 截图里「声线追踪」开着、「影厅」场景存在，本身是合法的设置组合。

不合理 / 必须修的部分：

- 在这个 HiFi 输出下，影厅的房间声学实际完全没生效（干声），但信号链没有任何一级显示它被绕过。
- 「处理 已绕过」的文案只覆盖旧口径（「不经音效和 ReplayGain，也不调音量」），既没有区分效果链，也没有场景声线；底部绕过提示也没有列场景声线。用户看不出「你现在听不到影厅声线」。
- 场景设置与声线追踪开关旁没有「当前播放引擎不支持」的提示，开关打开会让人误以为房间声已生效。

## 3. 短期修复（优先、低风险，建议与效果链 Phase 1 的显示改动同批）

目标：不把场景声学接进 mpv，只把真相说出来，并给用户一个明确的去处。

1. **信号链增加场景声线信息行**：
   - 显示顺序：`源文件 → 传输 → 解码 → 软件音量 → 均衡器 → 效果链 → 场景声线 → 输出`。
   - 条件：当前播放路线是 HiFi，且当前场景有扬声器音乐（清单 `sound.music === 'speakers'`），且声线追踪开关打开。店铺显示「已绕过 / 未接入」，说明「场景声线仅在 Web 引擎生效；HiFi 下为干声。切到 Web 引擎可体验影厅声学」。
   - 为避免不必要地改冻结文件，优先在展示层实现（例如 `src/components/hifi/useHifiSignalPath.ts` / `HifiSignalPathPanel.tsx` 读取场景与路线状态，附加信息行），不把这条信息行算成音频转换、不改变 `signalPath.ts` 的 verdict 计算；`signalPath.ts` 是冻结文件，若确需改它，按 AGENTS 单独确认、走 `feat/hifi-*` 并跑探针。
   - 信息行附「切到 Web 引擎」按钮；不自动切路线。
2. **文案与提示**：
   - 把信号链的「处理」级显示名改为「软件音量」或「软件增益」（内部 id 仍为 `process`，见 `hifiSignalText.ts` / i18n；详细改动可在效果链计划统一做）。
   - `HifiBypassNotice`、`HifiSignalPathPanel` 脚注、`hifi.signal.bypassedNote` / `equalizerNote` 单独列出场景声线：例如「场景声线（影厅声学）仅在 Web 引擎生效；当前为干声」。不能再让用户从「音效」「均衡器」两个词去猜。
   - 同步 `zh-CN.ts` / `en.ts` / `in.ts`；更新 `docs/help/08-hifi.md` 及场景帮助/README 的「场景声学仅 Web」说明。
3. **场景设置与开关旁提示**：
   - `src/components/scenes/settings/SoundTracingGroup.tsx` / `SceneSettingsPanel.tsx` 读取当前播放路线；当路线是 HiFi 且场景支持扬声器时，显示内联提示「当前为 HiFi 引擎，场景声线不生效（仅 Web）；切到 Web 引擎可体验影厅声学」并提供「切到 Web 引擎」按钮。
   - 保留开关可编辑（因为它写在设置里、为 Web 路线保存），但打开/关闭时若在 HiFi 路线，要让用户看到「当前不生效」的状态，不要让它看起来像已生效；提示放在开关旁，不要只藏在悬浮 tooltip。
   - 切到 Web 或从 Web 切到 HiFi 时，若当前场景支持且声线追踪开着，给一次非阻塞提示（toast/内联）而不是静默生效或静默消失；不做阻塞式弹窗。
4. **不做的部分**：不改 `sceneSound.ts` / `roomStage.ts` 的音频行为，不改 `mpvSession.cjs` / `mpvArgs.cjs` / `signalPath.ts` 的滤波与判定逻辑（冻结文件），不自动切换播放引擎，不把场景声线伪装成「已转换」。

### 3.1 短期验收

- 单测/选择器：仅当「路线=HiFi + 场景有扬声器 + 声线追踪=开」时显示场景声线已绕过与切换入口；关掉声线追踪、换到无扬声器场景、或路线=Web 时，该提示不出现或状态正确。
- UI/快照：信号链面板出现「软件音量」而非「处理」；四档提示（均衡器/效果链/场景）与真实状态一致；手机遥控端若有对应状态显示也同步（无该字段则不扩展接口）。
- 文档：`docs/help/08-hifi.md`、`src/components/scenes/README.md` 的相关说明更新；`npm run typecheck`、`npm run dedicatus`、相关单测通过。短期修复不要求新增 ACE/探针，但不得改变现有 HiFi 输出日志。

## 4. 长期方案：把场景声线接进 HiFi（独立立项，先 P0）

### 4.1 思路：复用 IR 生产端，不在 mpv 里重写 Steam Audio

- 后台 `electron/acoustics` 仍按现有逻辑计算房间 IR（Steam Audio 4.8.1），但需要能按 HiFi 的实际工作采样率（或曲目采样率）生成；按「场景网格+材质+两个扬声器位置+听者座位+耳机/音箱模式+采样率」作为缓存键，缓存 4 声道 true-stereo IR。
- 把 IR 写成缓存 WAV（放在应用缓存目录，沿用 `userData/scene-acoustics` 或缓存层，**不碰用户曲库、不写用户文件目录**）；IR 的响度归一/增益要和现有 Web `roomStage` 的 loudness 补偿与 limiter 对齐。
- mpv 滤镜生成器在均衡器/效果链之后加载卷积滤镜：候选是 FFmpeg 的 `afir`（先 P0 确认打包 mpv 的 `afir` 可用且能接受 4 声道 true-stereo IR、支持所需采样率与格式；不可用就回到「仅 Web」，不要临时自写卷积）。`afir` 可能需要先把 IR 以文件方式提供、确认通道布局与参数；这些都由 P0 实证。
- HiFi 信号链增加「场景声线」级；启用并生效时状态为「已转换」，结论不能再显示逐位直通（与开启均衡器/效果同理）；把场景声线纳入 `af` 的组合与 DoP 清空规则。

### 4.2 链上顺序与产品规则

- 顺序与 Web 对齐：`均衡器 → 效果链（支持项）→ 场景声线卷积 → 输出`；响度补偿/安全限幅在卷积后。不得改变现有音量模型与软件音量语义。
- 多声道：场景 IR 是立体声 true-stereo。Phase 1 对非 2 声道建议同样不静默降混：6 声道曲目上跳过场景声线并告知，或经产品拍板后明确降混并在信号链标「声道转换」。不要在未拍板前悄悄压成立体声。
- DoP：真正 DoP 曲目没有 PCM 采样可做卷积，沿用清空整个 `af` 的规则，信号链明确「已绕过（DoP）」，不自动改变 DSD 模式或 `--audio-spdif`。
- 与「空间混响」的关系：按 §0 第 5 条的拟定规则，开启场景声线时禁用/自动归零 `space`（保留存储原值，关场景声线恢复）；两套混响不能同时叠加处理同一段音乐。Web 现有实现也应同步做到（目前 `src/components/scenes/README.md` 还写着「场景声线开着时空间混响还没由场景接管」，统一时一并改）。
- 暂停/seek/切歌：保持现有 HiFi 音质基线，不新增 `ao-reload` / arm 时机的改动；卷积尾音与暂停恢复的处理需另行探针，不能在普通实现里默认加回退逻辑。

### 4.3 状态更新与缓存

- 座位变化、场景切换、耳机/音箱模式切换、扬声器位置变化、采样率变化都要能更新 IR；更新 `af` 时沿用 `af` 属性热更新路径，但要实测是否会重开滤镜/引入点击声、延迟、CPU 峰值；不能在拖动座位时每帧重算 IR。
- 缓存失效：场景网格/材质或声学参数变化、Steam Audio 结果版本变化、采样率变化时重新生成；缓存文件大小与清理策略要可查（不违背零出网与用户文件约束）。
- 建议 P0 先测 44.1/48 kHz、再 96/192 kHz；测 CPU、首帧延迟、IR 长度对 `af` 更新耗时的影响，尤其是 192 kHz 4 声道卷积是否可接受。

### 4.4 P0 探针与验收门禁

1. **IR 一致性**：同一场景/座位/输出模式，Web 与 HiFi 的 4 声道 IR 幅度响应、总响度、声道顺序一致；比较两路播放同素材的响度差与主观听感（需人工验收）。
2. **卷积可用性**：打包 mpv 的 `afir`（或其他已确认滤镜）可加载 4 声道 true-stereo WAV IR，44.1/48/96/192 kHz、2/6 声道输入行为明确；确认延迟与预延迟。
3. **音质基线**：独占/共享下真实探针覆盖座位切换、场景切换、开关场景声线、开关 EQ/支持效果、切歌、seek、暂停恢复，至少 50 次真实动作，0 次 AO 重开、0 次掉独占、0 条 under-run 风暴、无可感咔哒；`--mute=yes` 前置证据不能替代未静音与人工听感验收。
4. **资源与竞态**：192 kHz 全开 CPU/内存、IR 生成并发与缓存竞态、多次快速切座位/切引擎不卡死、不泄漏缓存；缓存失败时回退干声并明确提示（比静默失败好）。
5. **DoP/多声道**：DoP 清空整个 `af` 且无 lavfi 错误日志；多声道按拍板后的规则执行并有测试。
6. 若 P0 不达标或 CPU/延迟不可接受，不进入产品实现，保留「仅 Web + 清晰提示」的终态即可。

### 4.5 预计改动面（仅供参考）

- 主进程：`electron/acoustics` 增加按目标采样率生成/读取 IR 与 WAV 缓存能力；`electron/hifi/equalizerFilter.cjs` 或新的 `af` 组合模块支持卷积段；`electron/hifi/mpvSession.cjs` 管理场景 IR `af` 更新与 DoP 清空；`electron/hifi/hifiIpc.cjs` 配置白名单新增场景声线/IR 路径字段（限制为应用缓存路径）；`src/services/hifi/hifiTrackLoad.ts` 等提供当前场景/座位/IR 标识与声道信息。
- 渲染端：场景状态与声线步骤生成 IR 请求（经 IPC）并通知主进程；`useHifiPlaybackBridge.ts`/`App.tsx` 下发配置；`signalPath.ts`/`useHifiSignalPath.ts`/文案/面板显示「已转换」；场景设置与信号链保持同一份真相。
- 测试：IR 缓存/IPC 校验/DoP/多声道/信号链单测；真机探针与人工验收；`npm run typecheck`、`npm run dedicatus`、相关单测/组件测试。
- 任何 `electron/hifi/**`、`mpvSession.cjs`、`signalPath.ts` 等冻结文件改动仍按 AGENTS 要求单独开 `feat/hifi-*` 分支、先确认范围、再跑改动前后探针对照；本计划不构成改动冻结区的批准。

## 5. 优先级与不做什么

1. **现在/下一批可做**：§3 短期显示修复，与 [hifi-effects.md](hifi-effects.md) 的 Phase 1 显示/提示一起做，先消除「开关开着但实际没生效且不说」的问题。
2. **之后**：效果链 Phase 1 子集（高/低通、宽度、压缩）与逐项支持状态。
3. **再后（单独立项）**：§4 场景声线进 HiFi 的 P0 探针；只有 P0 通过并经用户拍板才实现。场景声线的价值和风险都高于普通效果链，不与效果链 Phase 1 捆绑承诺。
4. **明确不做**：不把 Steam Audio 整个搬进 mpv；不为了接入场景声线改现有 arm/`ao-reload`/`streamSilence`/音量域；不把「只在 Web 生效」的场景声线显示成已处理；不在未实测的情况下承诺 192 kHz 4 声道卷积无成本/无延迟。
