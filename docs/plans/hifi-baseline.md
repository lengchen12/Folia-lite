# 音质基线（2026-11-19 收口）

这一页记录**当前**的 HiFi / 独占输出行为，以及为走到这里踩过的坑。改动这一块之前先读它和
[`hifi-exclusive-seek.md`](./hifi-exclusive-seek.md)、[`hifi-volume.md`](./hifi-volume.md)。

> **状态：2026-11-19 冻结。** 这一页就是当前的行为契约；改动 `electron/hifi/**` 前先读 AGENTS.md 的「禁改区」与 AI-CODE-CONTRACT 的 C-14。

## 一、现在是什么状态

### 1. 输出路线

- 引擎：`folia_hifi_enabled`（默认关）。开了且 mpv 可用、格式支持，本地文件走 mpv；否则走 Web `<audio>`。
- 独占：`folia_hifi_exclusive`（默认开）。独占时 mpv 直连 WASAPI，输出格式 = 源文件格式（44.1k/16bit FLAC →
  `wasapi 44100 Hz s16 stereo`），系统混音器被绕过。
- 软件音量：`software_volume`（默认关）。关时 mpv 音量恒 100，**响度完全交给系统音量（硬件衰减）/DAC**；
  开时下发 `∛(应用音量)×100`，把 mpv 的三次方曲线拉直成与 Web 引擎一致的线性手感，信号链标「已转换」。

### 2. 什么情况会掉到共享输出

1. **跳转（seek）**：`this device cannot seek while holding it exclusively; switching this session to shared output`。
   这是 2026-11-19 之前就有的策略——早期实测「独占下 seek 会连续 under-run」，于是跳转先切共享。
2. **under-run 风暴**：`the exclusive output keeps falling behind …; switching this session to shared output`。
   同一 episode 内（相邻间隔 ≤400 ms）首尾持续 ≥3 s 且最近 500 ms 内至少 4 条才算风暴，直接退共享并 `ao-reload`；任何阶段切换/停机都会结算或清空 episode（2026-12-24 起；此前为 1 s 间隔 + 4 条 + 3 s 跨度 / 更早 600 ms，曾把 ShareX 等系统提示音短板与链式短 burst 拼成风暴）。
3. **端点建不出来**：`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 是**无害的重试日志**（mpv 自己会重试成功），
   真正失败是 `There are no playback devices available` / `DEVICE_ENDPOINT_FAILED`，那时整会话落到 Web。

### 3. 什么时候回到独占（**当前实现，2026-11-19 17:00**）

| 时机 | 是否回独占 | 说明 |
| --- | --- | --- |
| **换歌**（`runLoad` 里 `loadfile` 之后） | ✅ | `the new song takes the exclusive output back`：arm audio-exclusive + `ao-reload` |
| **stop / 会话重启** | ✅ | 没有输出，改不动声音 |
| **暂停** | ❌ | 钩子已在 2026-11-19 删除：上一首按钮会先暂停，钩子插在切歌中间导致「只换标题、从头放」 |
| **播放中自动回** | ❌ | 刻意不做：回独占要重开 WASAPI，约 0.3–0.5 s 没有样本，听感就是「暂停一下」 |
| **跳转后同一首** | ❌ | 同上，宁可这一首留在共享 |

> 所以：**掉到共享后，只有「换歌」和「停止/重启」会回来**。这是设计选择，不是 bug；
> 但「暂停回独占」是可以安全补回来的（需要排除 seek / 换歌进行中的暂停，见教训 3）。

### 4. 已知残余问题

- ~~手动切歌时**偶发**轻微「呲呲」~~（2026-11-19 修：`defb9cbd8` 把 arm 推迟到新流 `audio-out-params` 到达之后）（约几十分之一概率）。日志特征：`the new song takes the exclusive output back`
  紧跟 `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED`。怀疑是 `loadfile` 之后**立刻**改 `audio-exclusive` + `ao-reload`，
  撞上 mpv 正在收尾旧流；修法候选：等新流报出 `audio-out-params` 再 arm，或延迟 200–300 ms，或给 arm 套淡出淡入。
- 主进程暂存常驻约 100 MB = 3 首 × 整首缓冲（`stagedSources.cjs` 的 `MAX_ENTRIES = 3` / 192 MB 上限），**不是泄漏**；
  早前涨到 271 MB 是淘汰逻辑被回滚掉了。
- **2026-12-24 已知未修观察**：独占播放时自动整首暂存可能与渲染端 Range 读取竞争，造成持续 ≥3 s 的 under-run 风暴并掉共享（开发日志里有 3 次掉共享紧跟在 `staged whole file` 后 1.2–3.1 s）。单首 >96 MB 不参与暂存；该现象尚未做隔离实测，按用户要求**暂不修，等后续有用户反馈再处理**。记录与复现/验证方案见 [`hifi-output-regression.md`](hifi-output-regression.md) 第十节。

## 二、经验教训（按代价排序）

1. **「回独占」本身会把流弄坏**。`set_property audio-exclusive true` 中途执行会让 mpv 重开 WASAPI：
   要么 0.36 s 无样本（听作暂停），要么把当前这首从头播。stock mpv 上 probe10/11/12/13 证明：re-arm 之后
   即使不 seek 也持续 under-run（159 条/0.394×），暂停中 re-arm 也一样（225 条/0.551×）。
   **结论：只在没有声音要保护的时刻换输出**（换歌间隙、stop）。
2. **中途「切走再要回」不能重置坏状态**。probe8：切共享→800 ms→要回→seek，仍 185 条。
   同进程只有 `ao-reload` 能重建干净流（probe15：0 条/1.003×，断口 64 ms）。
3. **暂停钩子会打断切歌**。上一首/下一首按钮会先暂停再换曲；任何「暂停就 arm」的钩子都会插进切歌中间，
   表现为「标题变了、声音停几秒、然后从头放」。要保留这个能力必须排除 `seekPending` 与换歌在途。
4. **测量必须在干净状态做**。用户重启后、纯扬声器、无 mpv 占用时，stock mpv 独占 seek 四档缓冲**全部 0 条
   under-run**；而设备被折腾过的会话里同一命令能刷出 240–283 条。拿脏状态的数据做决策会把整个方案带偏
   （2026-11-19 因此错误地删过、又加回「每次 seek 重建输出」）。
5. **对照实验必须同路径**。用本地 30 s WAV 直连 mpv 的 probe 不能代表应用里「35 MB FLAC 经主进程暂存 + HTTP
   bridge + 播放器状态机」的路径；结论只能当参考，最终以真机听感为准。
6. **端点音量是硬件的**。`IAudioEndpointVolume::QueryHardwareSupport = 0x7`（volume/mute/meter 都是硬件），
   独占下系统音量**仍然生效**。曾经把端点音量折进 mpv 音量（`volume × cbrt(端点/100)`），端点 10% 时变成
   10% × 10% ≈ −40 dB，就是「进度条在跑、但没有声音」的直接原因。已删，现由 `hifi-volume.md` 的模型接管。
7. **一次只改一件事，并且改完就提交**。11-19 上午同时动了「暂存 / seek / 回独占 / 音量 / 淡入淡出」，
   回滚一次带走了三个修复（包括 271 MB 的暂存泄漏），定位成本远大于分次提交。
8. **单测断言的是旧契约时，要一起改**。删掉/改写行为后仍有 20 条断言「回独占只发 audio-exclusive」的用例，
   它们是「改这个红那个」的主要来源；要么按新契约重写，要么 `it.skip` 并写明原因（不要留着误导人）。
9. **日志里的「无害错误」要标记**。`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 每次重建输出都会出现一次，
   它不是故障；不标出来，排查时会被当成主因。

## 三、下一步候选（未拍板）

1. 切歌呲呲：把 arm 从「loadfile 之后立刻」改成「新流 audio-out-params 到达后」。
2. 暂停回独占：加回钩子，但要求「暂停不是切歌/seek 引起」且位置稳定 ≥ 300 ms。
3. 硬件音量接管滑块：`hifi-volume.md` §四 的 `VolumeControl` 接口，M3-12 P1 落地。

### 2026-11-21 起播前的静默：清掉上一实例的 mpv、把重试说出来（`78e68f597`）

- 症状：独占模式下起播要 8–10 秒才出声，无刺啦、无降级，队列第一首尤其明显。
- 结论：时间不在读文件——一次完整 stream 只要 173–627 ms，`staged whole file` 只是「整首已在主进程内存里」的完成通知；时间在「mpv 打开独占输出」这一段。日志里出现过一次 `bridge registered` 之后 9.6 秒才发出第一个 Range 请求、随后整条加载被重试的痕迹。
- 两条改动：①主进程记下自己 spawn 的 mpv pid（`electron/hifi/mpvOrphan.cjs`），下次启动先 `tasklist` 确认镜像仍是 `mpv.exe` 再收掉（pid 会被复用，光凭数字不能 kill）；`idleExitMs` 由 300 s 降到 45 s。②渲染端第一次安静重试就提示 `hifi.notice.deviceBusyRetrying`，不再等 7 秒用尽才说话。
- 仍未解决：WASAPI 独占周期协商（`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED`）仍可能把一次起播拖住；退共享之后下一首「拿回独占」时会连出两次同样的告警，并伴随可听见的咔哒声。

### 2026-11-25 夜间：曲内拖动回独占落地，记为可回退基线

- 节点：`git tag hifi-ao-baseline-2026-11-25` 指向 `47dc27753`（2026-11-25 17:00，用户实测通过）。回退：`git reset --hard hifi-ao-baseline-2026-11-25`。
- 现在的行为（实测）：曲内拖动 → seek 直接发在独占流上 → 90 ms 后 `ao-reload` 重建 → 保持源采样率/位深的独占输出；第三轮矩阵 574 次真实定位全保持独占、0 次 sustained under-run。用户 16:54/16:57 两轮实测：拖动恢复正常，不再卡死、不再整首掉共享。
- 残余代价（如实声明）：**切换瞬间有一次约 250–430 ms 的短促刺啦/停顿**。机制是 WASAPI 独占流被拆掉再重开：拆除时端点缓冲里还有样本，重开时波形从中途接上，两头都没有淡入淡出。mpv 的 AO 层不提供跨重建的淡变。这不是 bug，是「一首歌之内拿回独占」的结构性代价；与 11-21 记录的「退共享后下一首拿回独占会咔哒」是同一件事。
- 日志里那几类「错误」都不是故障：① `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 是 mpv 打开独占设备时按对齐重试，每次重建出现一到多次，各花 200–300 ms；② `the rebuilt exclusive output looks slow in the short window 0.7` 是我们自己的短窗采样诊断（代码里已注明只记诊断、不据此降级），长窗实测 1.0×；③ `flac: invalid sync code / decode_frame() failed` 出现在曲末 gapless 边界，是 mpv 读到文件尾残留帧，噪声级，不改变输出通道。
- 还可以改进的空间（按风险排序，均未拍板，本轮不动）：
  1. **干净 seek 不重建**：seek 落地后先观察 250 ms 的 under-run 计数，为 0 就留在旧流上（省掉这次刺啦）。风险中：判定窗口太短会漏掉慢启动的雪崩，需要探针跑 50 次以上。
  2. **在暂停态重建**：pause → seek → ao-reload → unpause，用静音盖住拆除噪声。风险中低，但会把 250–430 ms 的断口变成一次明确停顿。
  3. 淡入淡出：mpv AO 层无此能力，除非上 `lavfi afade`（构建依赖未验证），不建议。
  4. 自持输出（M3-12 Rust sidecar）：唯一能从根上解决的一条——缓冲区在我们手里，才能做真正的 crossfade。
