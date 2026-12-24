# HiFi 独占输出里的跳转

**症状**：HiFi 引擎开「独占」（原生直连）时，拖进度条 / 点进度条 / 按「下一首」之后，声音会持续爆卡、呲呲啦啦，进度条还会无规则蹦跳一次；不跳转就一切正常。共享模式下没有这个现象。

**结论**：在这类机器上，mpv 的 WASAPI 独占流**只要收到 seek 就会持续 under-run**，与 mpv 版本、端点、缓冲参数、字节来源都无关。产品侧的修法是：独占会话**第一次**跳转时把这次会话切到共享输出（徽标随之变成「已转换」），之后同会话的跳转都是干净的。

## 证据（2026-11-18，本机：Realtek 板载，`Device period: default 10000 us`）

测量方法：第二个 mpv IPC 客户端 + `request_log_messages v`，数 `log-message` 里 `Under-run` 的条数。**不要数 stdout**：我们把 mpv 跑成 `--terminal=no`，它根本不写 stdout，早前按 stdout 计数的「0 条」全是假阴性。

| 场景 | 跳转后 4 s 的 under-run |
|---|---|
| 独占 + `seek`（系统 mpv 0.42.0-3） | ≈ 260（≈65 条/秒，持续） |
| 独占 + `seek`（官方 0.42.0 / 0.41.0） | ≈ 267 / ≈ 315 |
| 独占 + `loadfile … replace start=<t>` | app 内同样 ≈ 324（见下） |
| 共享 + `seek` | 0 |
| 独占 + `seek` + `--audio-buffer=0.5/1.0` | ≈ 256 / ≈ 260 |
| 独占 + `seek` + `--wasapi-exclusive-buffer=500/10000` | ≈ 389 / ≈ 261 |
| 独占 + `seek`（Speaker 端点、耳机拔掉后） | ≈ 292（与耳机端点无关） |
| 独占 + `seek`（http 来源） | ≈ 282（与来源无关） |

**「重载式跳转」不是解**：standalone 里 `loadfile … replace start=100` 看起来是 0 条，但那是它**没真跳过去**（`time-pos` 只到 10.58）；app 里同一条命令是真跳，mpv 日志里能看到 `Setting option 'start' = '100'` 之后紧跟 `queuing seek to 100.000000` / `execute seek (to 100.000000 flags 32)` —— 内部仍然走 seek，所以照样雪崩。

**听感与时钟**：跳转后 mpv 只以约 **0.41×** 喂数据（6.7 s 墙钟只前进 2.71 s，`audio-pts` 对拍），设备 60% 时间饿着；`Device delay` 先给出 -72 s 这种不可能的数值，再线性「追回」，这就是爆卡与呲呲啦啦的来源。字节供给不是瓶颈：日志里 `stream open` / `stream done` 全在 0–22 ms 内完成，`staged whole file` 也正常工作。

**为什么 standalone 看起来干净过几次**：设备状态会被上一位占用者污染。同一台机器、同一份 exe、同一套参数，前一次干净、后一次从建流起就持续 under-run。所以任何「standalone 干净」的结论都必须同时给出 `audio-pts` 的推进速率，否则可能只是没跳过去或设备状态不同。

## 修法（`electron/hifi/mpvSession.cjs`）

> **已被 2026-11-19 的更正替代**（见文末「2026-11-19 更正」）：不再切共享、不再回独占，改为跳转后 `ao-reload` 重建输出。下面 1–7 保留作历史记录。

1. **按下进度条就先切共享（B）**：进度条 / 圆盘的时间轴按下时，渲染端发 `hifi:prepare-seek`（`prepareHifiSeek` → `hifiTransport.prepareSeek` → `session.prepareSeek()`），主进程把这次会话切到共享——第一次断口藏进「按下」这个动作里。
   没走这条的入口（点按式跳转、IPC 直调）由 `seekTo` 自己兜底：`switchOutputToShared()` 发 `set_property audio-exclusive false` + `ao-reload`，等 mpv 的 `audio-reconfig` 事件（最多 2 s 兜底）**之后**才发 `seek`。
2. 同一会话只切一次：`exclusiveFallback` 记住状态，之后的 seek 直接走普通 shared seek（1 ms 级）。
3. **拖动仍然合并**：`src/services/hifi/hifiTransport.ts` 里「正在飞的一次 + 最后一个目标」，一次拖动只发一次跳转。
4. **兜底**：`noteUnderrun` 仍然保留——若切完共享还出现持续 under-run（600 ms 内至少 4 条），再退一次共享 / 提示；`seek` 之后 1.5 s 内的瞬时 warn 不计入判定。（600 ms 口径为 2026-11-19 历史；现行见 [hifi-baseline.md](hifi-baseline.md) 与 [hifi-output-regression.md](hifi-output-regression.md)）
5. 徽标照实显示：切共享后输出是 48 kHz float，进度条上会写「已转换」；这是真实的，不要藏。
6. **安静期自动回原生（A）**：切共享之后不再锁死整个会话。最后一次跳转安静 2.5 s 就发 `set_property audio-exclusive true`（**不需要 `ao-reload`**，mpv 自己重开输出，格式回到源的 44.1 kHz s32）；**暂停**时立刻回原生（恢复播放就是直连）；**换歌**时在 `loadfile` 之前回原生（新歌开输出本来就要重建）；`stop` 之后忘记 fallback，下次起播照配置来。`dispose` / `killSync` 会撤掉等着的定时器。
7. **退避**：刚回过原生又立刻拖，这一次的安静期翻倍（2.5 s → 5 s → 10 s → 15 s，上限 15 s）；暂停、换歌、`stop` 把它重置回 2.5 s。这样「偶尔拖一下」很快就回到直连，「连续拖」不会每 2.5 s 抖一次。

实测（dev，同一首 44.1 kHz FLAC）：独占起播 `44100 Hz s16 stereo` → 跳 100 s：`seekMs 1`、**under-run 0**、`afterSeek { exclusive:false, out:{48000,float}, pos:101.5 }`、5 s 速率 **1.004×**；共享起播直接跳也是 0 条、1.004×。

### A+B 实测（2026-11-18，dev 9333，48 kHz FLAC）

|`t`|动作|结果|
|---|---|---|
|0|起播|`exclusive true`、`48000 Hz s32`（源就是 48k）|
|≈0.1 s|`prepareSeek`（按下）|`exclusive false`（转成 `48 kHz float`）|
|≈0.5 s|`seek 60`（共享）|`seekMs 1`、**under-run 0**|
|≈3.0 s|安静 2.5 s|`exclusive true`、格式回到 `s32`|
|≈4.2 s|再按一次 + 跳|`exclusive false`（退避生效）|
|≈9.3 s|安静 5 s|`exclusive true`|
|≈10.0 s|暂停中按一次|`exclusive false`|
|≈10.2 s|暂停|立即 `exclusive true`|

切换本身的断口：切共享约 0.22 s、回独占约 0.36 s（standalone 实测 `audio-pts` 最大间隔，基线 90 ms）。两次切换都只在「跳转」这一个动作附近，不动就没断口。

## 不要做（试过，无效或更差）

- 用 `loadfile … replace start=` 代替 seek：内部仍是 seek，见上。
- 调 `--audio-buffer` / `--wasapi-exclusive-buffer`：under-run 数几乎不变。
- 按端点猜着降级（「耳机不行、扬声器行」）：同一状态下扬声器端点一样崩。
- 按 mpv 版本升级/降级：0.41 / 0.42 一样崩。
- ~~跳转后无条件 `ao-reload`~~：2026-11-19 实测断口只有 64 ms（比独占 seek 本身 188 ms 小），现在正是这么做。

## 怎么复测

探针在 `D:\Code Env\Dev\folia-probes\`（仓库外）：`tmp-rearm-verify.cjs <cdp端口>`（A+B 全流程：起播录格式 → `prepareSeek` → seek → 等回原生 → 再拖看退避 → 暂停看立即回原生，输出时间线与格式切换）、`tmp-real-seek.cjs <cdp端口> <目标秒>`（走 app 自己的 `seekHifiRoute`，量 seek 耗时 / under-run 数 / 前后快照 / 5 s 速率）、`tmp-inapp-watch.cjs`（第二路 IPC 订阅日志）、`tmp-mpv-matrix2.cjs`（standalone 矩阵）。判定标准：**跳转后 10 s 内 under-run 0 条、5 s 内位置推进 ≈ 5×rate；安静 2.5 s 后 `audio-exclusive` 回到 true，输出格式回到源格式**。

## 另一种失败：端点根本建不出来（2026-11-18）

同一天的另一种症状：**独占输出在 `IAudioClient::Initialize` 阶段就失败**，mpv 报
`AUDCLNT_E_ENDPOINT_CREATE_FAILED (0x8889000f)`（或 `AUDCLNT_E_SERVICE_NOT_RUNNING`），随后
`Failed to initialize audio driver 'wasapi'` → `Could not open/initialize audio device -> no sound.`，
载入以 `DEVICE_UNAVAILABLE` 失败；信号链路面板显示「尚未确认 / mpv 还没报告输出格式」，徽标 token 是 `—`。
这不是 FLAC 解析问题（解码级已有 `flac` / `s16`），也不是「设备被别的程序占着」（那是 `AUDCLNT_E_DEVICE_IN_USE` / `DEVICE_BUSY`）。

确认是设备层：用同一个 mpv、同一套参数**脱离 Folia** 直接播文件，同样失败；`Get-PnpDevice -Class AudioEndpoint`
里对应端点是 `Unknown`（耳机拔出后连 Headphone 端点都消失），只剩 Speaker 端点也照样建不出来。

**修法（`feat/hifi-audio-recovery`）**：

1. 错误码分出 `DEVICE_ENDPOINT_FAILED`（`electron/hifi/hifiErrors.cjs`）：日志行的端点错误优先归类；
   end-file 的 `audio output initialization failed` 按 busy → endpoint → unavailable 顺序判定。
2. 主进程新增 `electron/hifi/audioServiceRecovery.cjs`：`restartAudioServices()` 用 PowerShell 以管理员身份
   重启 `Audiosrv` 与 `AudioEndpointBuilder`（`Start-Process -Verb RunAs`，会弹一次 UAC；90 s 超时；
   取消 / 失败 / 超时如实分类）。IPC 通道 `hifi:restart-audio-service`（已登记进 `INVOKE_CHANNELS`）。
3. 渲染端（`useHifiPlaybackBridge.ts` 的 `fail()`）：遇到端点故障**不静默降级、也不改用户保存的「独占」设置**，
   先提示「系统音频服务状态异常，正在重启音频服务…」，调服务重启，等待 2 s 让端点挂回来，再经
   `retryEndpointHifiTrack()`（仿 `retryBusyHifiTrack`）把这一首从当前时钟位置重新载入。
   服务起不来、用户取消、或重载仍失败时，给一条可读引导（去 播放引擎设置 里手动重启）再把这首交给 Web 引擎。
   每首歌只自动重启一次，避免 UAC 反复弹。
4. 设置页「播放引擎 → 输出」在 Windows 上多一行「重启系统音频服务」，显示结果提示；
   四语文案：`hifi.settings.restartAudio*`、`hifi.notice.restartingAudioService` / `endpointRecoveryFailed`、
   `hifi.errors.DEVICE_ENDPOINT_FAILED`。

**为什么不用「静默把独占关掉」**：那是用户自己的音质选择；悄悄改掉会让「原生直连」的承诺失真，且下次启动又变回来，
用户会以为是自己弄坏的。设备层的问题就修设备层。

复测：在端点坏掉的机器上（或手动停掉 `Audiosrv` 复现）点播放 → 应看到「正在重启音频服务」提示 + 一次 UAC 确认 →
确认后约 2 s 重载并起播；在 UAC 上点取消 → 应看到「没能恢复…改由共享输出播放」并正常出声。

## 2026-11-19 更正：害我们的是「回独占」，不是 seek

2026-11-18 的 A+B 方案（跳转前切共享、安静 2.5 s 后 `set_property audio-exclusive true` 回原生）方向错了。
同一天晚上用户报「独占下拖动进度条持续呲呲啦啦」，我把 stock mpv（`C:\Program Files\MPV Player\mpv.exe`，
v0.42.0-3-g902818753）+ 上游 BASE_ARGS 单独拉起来做对照（`D:\Code Env\Dev\folia-lite\.runtime\hifi-probe\`，
`probe9.cjs`…`probe16.cjs`，不入 git），结论逐条如下：

| 场景 | 6 s 内 under-run | 位置推进速率 |
|---|---|---|
| 共享输出 + seek | 0 | 0.995× |
| 独占 + seek | 158–283 | 0.40–0.52× |
| 独占 + `--wasapi-exclusive-buffer=min` + seek | 224–237 | 0.16–0.17×（更差） |
| 独占 → 切共享 → seek | 0 | 0.995× |
| 上面之后再 re-arm 回独占 → seek | 158 | 0.403× |
| **re-arm 之后什么都不做，只是继续播** | **159** | **0.394×** |
| re-arm 之后 `loadfile` 换歌 | 203 | 0.414× |
| 暂停中 re-arm，再恢复播放 | 225 | 0.551× |
| 同进程 `ao-reload` 之后继续播 | 0 | 1.003× |
| 新进程 `--start=12` | 0 | 1.00×（但到出声 1.23–1.24 s） |

即：**seek 本身不是元凶，`set_property audio-exclusive false → true` 才是**——它会在会话中途把 WASAPI 流换成
一条坏流，之后无论等多久、换歌还是暂停恢复都一路 under-run。`ao-reload` 能在同一进程里重建一条干净流，
断口 64 ms（独占 seek 本身 188 ms），所以「每次跳转重建输出」比「切共享再要回来」快且不丢 bit-perfect；
冷启动进程虽然也干净，但 1.24 s 太慢，不可取。

### 落地（`7c5194e67`）

1. 删掉 `rearmExclusiveOutput` / `canRearmExclusive` / `switchOutputToShared` 与 `prepareSeek` 的降级逻辑，
   以及 `REARM_*`、`EXCLUSIVE_SWITCH_TIMEOUT_MS` 一组常量。
2. `seekTo`：保持独占，`seek` 落定 150 ms 后 `ao-reload`（`OUTPUT_RELOAD_AFTER_SEEK_MS`，连续拖只做最后一次）。
3. 换歌：`armExclusiveOutput` 之后紧跟 `rebuildExclusiveOutput`（新歌本来就要重开输出）。
4. 暂停不再碰 `audio-exclusive`。
5. under-run 风暴的诚实降级保留：真撑不住就退到共享并保持到下次换歌。

复测口径：跳转后 6 s 内 under-run 0 条、位置推进 ≈1.0×、`current-ao` 仍是 wasapi 且格式仍是源格式；
换歌后同样；用共享/独占两条设置各跑一遍。
### 补丁：第一次风暴只重建，不降级（2026-11-19）

落地之后再跑真机会话（`.runtime/hifi-probe/app-session.cjs`，直接驱动生产 `createMpvSession`）暴露出一个误判：

- 换歌时旧流收尾会连着报几条 `Under-run: Device delay: -1.2e9 ns`，跨过 600 ms 就被判成风暴，于是那次会话被降级到共享（`48000 float`）——明明独占是好的。（2026-11-19 历史记录；现行阈值见 [hifi-baseline.md](hifi-baseline.md) 与 [hifi-output-regression.md](hifi-output-regression.md)）
- 三条修改：
  1. `rebuildExclusiveOutput` 与 `runLoad` 之后设 `underrunQuietUntil = now + 1500`（`UNDERRUN_QUIET_AFTER_RESTART_MS`），把「重开输出的代价」排出风暴判定；
  2. 风暴第一次命中只 `ao-reload` 重建一次（`stormRebuilds`），第二次才真降级；
  3. 换歌与重建都重置 `stormRebuilds`，新的会话从零开始计数。

复测（同一 harness，44.1 kHz / 16 bit 源、独占）：起播 0 条；跳转 0 条、1.062×；换歌载入期 1 条、之后 seek 0 条、1.058×；三步全程 `exclusive: true` 且 `audio-out-params` 一直是 `44100 / s16`。日志里能看到 `the seek has landed: rebuilding the exclusive output` 与 `the under-runs: rebuilding the output once…`。

对应单测（`test/unit/electron/hifiMpvSession.test.ts`，98 条全过）：跳转不发 `audio-exclusive`、150 ms 后只 `ao-reload` 一次、连续拖动只重建一次、暂停/换歌不碰 `audio-exclusive`、第一次风暴只重建、安静窗内的 under-run 不计。

### 让「独占失败」这件事被看见（2026-11-19，只读盘点的六项修补）

盘点结论：回退阶梯本身是完整的（路由门 → 单曲失败停住或交 Web → 端点坏整会话走 Web → 独占被拖垮退共享 → 熔断），
但**退共享这一层此前完全静默**：主进程只 `logWarn`，渲染端只能从徽标变色反推；设置页也没有「本会话实际输出」这一行。
六项修补（对应盘点的 P0/P1/P2）：

1. **快照带上退共享标记**：`getSnapshot()` 在退过时多一个 `exclusiveFallback: 'under-runs'`（没退过的会话保持原形状，老测试逐字段对照不受影响）。
2. **退共享通知**：渲染端监听到该标记第一次出现时，给一次状态消息 `hifi.notice.exclusiveFallback`（「设备跟不上独占，本次会话改用共享输出」），每会话一次。
3. **DoP 联动**：关掉独占时 DoP 选项禁用（`HifiDsdRows`）；运行中退共享会同时清 `audio-spdif` 并 `set_property audio-spdif ''`，
   不再把 DSD 码流送进共享混音器；`spdifTarget` 成为唯一出口，避免「配置还写着 dop、实际已共享」。
4. **设备占用自动重试**：`DEVICE_BUSY` 先按 1 s / 2 s / 4 s 安静重试三次（`BUSY_RETRY_DELAYS_MS`），用尽才停住等用户按播放。
5. **设置页「本次会话」行**：设备 →（独占）→（软件音量）→（重启音频服务）→ DSD 之前插一行，显示
   引擎/输出模式/状态（直连、已重采样、共享、端点异常、熔断、DoP、空闲），数据全部来自现有快照与 store，不新增探测。
6. **文案与徽标**：`exclusiveDesc` 补「设备跟不上独占时会自动退回共享输出，徽标也会同时变成共享样式」；
   退共享时徽标的 tooltip 追加「独占已自动退回共享输出」。

验收：设置页在开/关 HiFi、独占被拖垮、端点坏掉、熔断四种情况下各显示对应状态；退共享时出现一次提示；
关独占后 DoP 不可选；设备被占用 3 秒内自动恢复且不弹提示；徽标 tooltip 能解释「为什么不是金标」。
