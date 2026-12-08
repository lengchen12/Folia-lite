# HiFi 输出生命周期管理（M3-14）

> 2026-11-25 定稿。第三轮 AO 实验的后续：seek 重建本身已经够用，真正欠着的是「谁有权改输出状态、失败该记在谁头上、下一首还能不能重试」。这份文档是第四轮的唯一依据。
>
> 状态：**待拍板**（用户已同意方向，S0 起开工）。分支 `feat/hifi-ao-lifecycle`（已并入 `main`）；回滚点 tag `hifi-ao-checkpoint-2026-11-25`。

---

## 一、为什么需要这一层

第三轮实测已经把 seek 路径从「实验性」推进到「可验证」：

| 场景 | 结果 |
|---|---|
| 中段向前 / 向后随机定位 | 50/50、50/50，全保持独占 |
| 曲首 / 曲尾 | 30/30 |
| 250 ms 间隔连续点击（每组 4 次真重建） | 30/30 |
| 同一位置重复定位 | 20/20 |
| 换采样率后首次定位 | 100/100 |
| 单会话连续 200 次重建（443 s） | 200/200，无累积退化 |

同时暴露了两个结构问题：

1. **换歌窗口的 under-run 误判**：新流已经 loaded、旧流还在收尾，旧流的 under-run 被当成「持续风暴」，整会话降级到共享输出，本曲不再尝试独占。症状级热修（安静窗 3 s）已经让 4 歌轮换 12 轮从 6/12 提升到 12/12，但安静窗本质是「放宽阈值」，没有代次、没有阶段分类。
2. **状态口径不一致**：设备被别的程序占住时，快照仍然报 `exclusive: true`（那是配置意图，不是事实）。为此加的 `exclusiveEstablished` 仍是从 `audioOutParams !== null && !errorCode` 推导出来的，比原来好，但依然不是「WASAPI 真的以独占模式跑起来了」的证据。

结论：**不再继续打磨 seek 重建，把工作重心转到输出生命周期。** mpv 负责解码 / seek / 输出；我们负责生命周期、状态一致性与故障恢复。

---

## 二、四维状态模型

快照不再只有一个 `exclusive`。拆成四个维度：

| 字段 | 含义 | 例子 |
|---|---|---|
| `exclusiveRequested` | 用户 / 配置要求独占 | `true` |
| `outputAvailable` | 当前是否存在有效音频输出 | `true` |
| `outputMode` | 实际输出模式 | `exclusive` / `shared` / `none` / `unknown` |
| `fallbackReason` | 降级原因（无降级为 `null`） | `DEVICE_BUSY` / `UNDER_RUN_STORM` / `AO_RELOAD_FAILED` |
| `fallbackScope` | 降级作用域 | `none` / `track` / `session` / `device` |
| `trackGeneration` | 当前曲目代次 | `12` |

不变量：

- `outputMode: 'exclusive'` **必须**有实际证据（见第三节），不能用 `applied.exclusive` 推。
- `outputMode !== 'exclusive'` 而 `exclusiveRequested === true` 时，`fallbackReason` 不得为空。
- 旧代次的事件不得修改新代次的任何状态。
- 每代次最多重建一次（见第四节）。
- 设备级失败降级后进入冷却，不得每换一首就重试。

兼容：`exclusiveEstablished` 保留一版，作为 `outputMode === 'exclusive'` 的别名；徽标、设置页「本次会话」行、信号链面板先读新字段，读不到再回退旧字段。

### 实际输出的证据规则（按可信度排序）

1. mpv 的 `current-ao` 属性为 `wasapi`，且 mpv 日志出现 `Accepted as … (exclusive)`（这一行已经从实测确认是真证据；代价是把 `--msg-level` 对 `ao=v` 放开并过滤）。
2. `audio-exclusive` 属性为 `true`（配置已生效，比 `applied` 强，但仍不等于流建立成功）。
3. `audio-out-params` 非空（只证明「有输出格式」，不能单独证明独占）。
4. 以上都不满足：`outputMode: 'unknown'`，**不要为了界面好看硬判成独占**。

---

## 三、代次与阶段

```
NORMAL_PLAYBACK
      │  loadfile / 换歌 / 停止
      ▼
TRACK_SWITCHING          ← 旧流收尾的 under-run 不计入风暴
      │  新流 audio-out-params 到达
      ▼
VERIFYING_NEW_OUTPUT     ← 等 playback-restart + 安静窗，统计重新开始
      │
      ▼
NORMAL_PLAYBACK
      │  真的持续 under-run / 重建失败 / 设备丢失
      ▼
OUTPUT_RECOVERY          ← 每次代次最多一次受控重建
      │ 成功                    │ 失败
      ▼                        ▼
NORMAL_PLAYBACK          SHARED_FALLBACK（记录 reason + scope）
```

规则：

- 切歌、停止、重建各自 `trackGeneration += 1`，并清空 under-run 统计。
- 事件到达时按代次过滤：旧代次的 under-run / error 不参与判定。
- 风暴判定只在 `NORMAL_PLAYBACK` 且「新参数已到 + `playback-restart` 已到 + 安静窗结束」之后允许触发。
- 现有的 3 s 安静窗保留，降级为「兜底」而非唯一手段。
- 新输出建立后仍持续 under-run，必须正常触发降级，不能无限期屏蔽。

---

## 四、恢复策略表（唯一协调者 `outputRecovery`）

| 情况 | 动作 | 作用域 |
|---|---|---|
| seek 正常完成、输出仍在独占 | 不处理 | — |
| seek 后输出状态未知 | 有限等待确认（≤1.5 s） | — |
| seek 后独占确实丢失 | 尝试一次重建 | `track` |
| 切歌期间旧流 under-run | 不触发风暴降级 | — |
| 新曲目加载后没有独占 | 建立一次独占 | `track` |
| 设备被其他程序占用 | 记为设备级失败，冷却 ≥60 s，不循环重试 | `device` |
| 本会话建立不了独占（熔断） | 本会话不再尝试，直到重启 | `session` |
| 重建再次失败 | 降级共享，原因写进快照与日志 | `track` |

实现要求：

- `src/services/hifi/outputRecovery.ts` 是纯策略函数（输入：代次、阶段、state 快照、失败码；输出：动作），配全组合单测。
- seek 重建、新歌建立独占、风暴降级、切歌恢复四处都只问它，不各写一套。
- 失败原因落到 `data/dev/logs/folia.log` 与快照，便于事后归因。

---

## 五、切片与验收

| 片 | 内容 | 估时 | 验收 |
|---|---|---|---|
| S0 | 本文档 + 路线图登记 | 0.5 天 | 文档入库，ROADMAP 有 M3-14 |
| S1 | `trackGeneration` + 阶段分类 + 旧代次事件过滤 | 1–1.5 天 | 单测全组合；100 次跨采样率切歌 0 次无故降级 |
| S2 | 四维状态模型 + 实际输出证据（含 `ao=v` 日志解析） | 1 天 | 设备被占用时必须是 `outputMode: 'none'｜'shared'` + `DEVICE_BUSY`，绝不出现 `exclusive` |
| S3 | `outputRecovery` 有限重试协调者 | 1 天 | 策略表单测；100 次 seek + 100 次切歌无双重重建；device 冷却生效 |
| S4 | 真机验证：100 次跨采样率切歌、2 小时长播、设备占用手工用例 | 0.5 天 | 无资源增长、无时钟退化；报告更新；打新节点 tag |

合计 4–4.5 天。S1 完成后可以先 F5 验一次「连续切歌不掉独占」，再继续 S2/S3。

---

## 六、明确不做

- 不改 90 ms 去抖与 seek 重建核心流程。
- 不动 DoP / DSD 路径（单独验收）。
- 不调 `--wasapi-exclusive-buffer`（缓冲实验没有跑 seek，证明不了）。
- 不迁 BASS、不改音频内核、不做手动重连按钮。
- 不重写 mpv 状态机（`electron/hifi/**` 属 AGENTS 禁改区 + 契约 C-14）。

---

## 七、风险与回滚

- 音频链仍属禁改区：每片都遵守「单测（fake mpv）+ 真机矩阵 + 不改变默认开关行为」。
- 默认行为不变：`keepExclusiveOnSeek` 开关仍默认关；本轮的 S1/S2 只改判定与状态，不打开实验路径。
- 出问题回滚：`git reset --hard hifi-ao-checkpoint-2026-11-25`（574 次样本、0 失败的验收节点）。
- 已知未解释项保留在统计里：32 分钟长播中 644 ms 的离群断口（不因前后正常就删掉）。

---

## 八、与专家的对应关系

| 专家建议 | 采纳情况 |
|---|---|
| 先修换歌生命周期（D 组），再做长播 | 采纳；安静窗是症状级热修，S1 做结构收口 |
| 四维状态模型 | 采纳；`exclusiveEstablished` 保留一版兼容 |
| 降级要有作用域 | 采纳；S3 只做 `track` / `session` / `device` 三种 |
| 有限重试 + 单一协调者 | 采纳；`outputRecovery` 纯策略 |
| Seek 核心、DoP 冻结 | 采纳 |
| 完整五态机重写 mpv 链路 | **不采纳**：成本高、落在禁改区；用代次 + 阶段替代 |
| 状态机之外再拆 `generationId` 贯穿异步回调 | 采纳其意，落在 `trackGeneration` 与事件过滤 |

## 十、合并后的审计与收尾（2026-11-25 深夜）

M3-14 合并（`2c4905c1b`）后做了一轮只读审计，结论与处置：

### 已修

- **P1：同格式无缝换曲后阶段卡在 `TRACK_SWITCHING`**。mpv 对「值不变」的属性不推 change 事件，同格式 gapless 换曲不会再来一条
  `audio-out-params`，而阶段只靠这条事件推进 ⇒ 整首歌停在换歌窗口，`noteUnderrun` 的阶段门把 under-run 风暴全部屏蔽，
  安全网失效（正是本文 §三 禁止的「无限期屏蔽」）。修法：`startEntry` 记下「这一代由 gapless 起」（`gaplessGeneration`），
  `playback-restart` 到达且阶段仍是 `TRACK_SWITCHING` 时推进到验证期；正常换歌仍等格式事件，不抢在载入落定之前改阶段。
  用例：`test/unit/electron/hifiMpvSession.test.ts` 的「a same-format gapless switch still leaves the switching phase」。
- **P2：设置页把 `unknown` 说成「共享输出」**。加载窗口（换歌中、格式未到）与 `DEVICE_BUSY` 失败窗口都只有 unknown 证据，
  界面却断言共享。改成单独文案「正在确认实际输出」（`hifi.settings.sessionUnknown`，中/英/印尼三份），unknown 不再借 shared 的措辞。

### 记下但本轮不做（都涉及行为变更或合同重定义，等 S4 真机验证之后再开）

1. **S3 协调者只接了一半**：`decideOutputRecovery` 的返回值目前在 `useHifiPlaybackBridge` 里被丢弃，四处恢复动作仍各写一套；
   `TRACK_REBUILD_LIMIT` 未被使用；设备冷却 30 s（计划要求 ≥60 s）；`noteRebuild` 只在成功时记账、初始建立也被当成一次重建。
   接线会改变「什么时候允许重建」，属于输出时机变更，按 `AGENTS.md` 要先拍板。
2. **四维取值域与本文合同不符**：`outputMode` 没有 `'none'`、`fallbackReason` 用 `'none'` 而合同要 `null`、`fallbackScope` 用 `null`
   而合同要 `none/track/session/device`；`DEVICE_BUSY` 载入失败报的是 `unknown`。二选一收口（补 `'none'` 或改合同），不要两边都留着。
3. **代次语义不足**：`trackGeneration` 只在 `startEntry` 递增，stop / reopen / seek 重建不递增；`noteUnderrun` 的
   `phaseGeneration !== trackGeneration` 守卫因两处都写当前代次而几乎恒假，不是真正的「旧代次事件过滤」。
4. **归因丢失**：arm / `ao-reload` 失败时快照只留 `'unknown'`，没把手上 error 映射成 `fallbackReason`；成功载入后清理也不完整。
5. **测试证明力**：缺少「同格式 gapless」以外的命令级反向断言（窗口内不得新增 `set_property audio-exclusive` / `ao-reload`）、
   缺少「同代次只重建一次 / 设备冷却」集成用例；`expect(TRACK_REBUILD_LIMIT).toBe(1)` 是常量自证。

以上 1–4 都在「不动 arm / ao-reload 时机」的边界之外，先记在这里，等用户决定是否开 `feat/hifi-*` 分支做。
