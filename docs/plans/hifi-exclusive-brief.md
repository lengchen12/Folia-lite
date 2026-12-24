# HiFi 独占输出：踩过的坑、当前局限、以及为什么要「影子频谱」

> 2026-11-25 整理，给外部专家看的背景材料。
> 本文只描述事实与测量；结论按「已测」「推断」「未验证」标注。相关代码全部在仓库里，末尾有文件索引与复现方法。

## 一页摘要

- 产品是 Windows 桌面音乐播放器，目标之一是在 **WASAPI 独占** 下做到 bit-perfect 播放。
- 播放内核用 **mpv 子进程**（主进程 spawn、JSON IPC 驱动），渲染层是 Electron + React。
- **核心问题**：独占输出时，只要执行一次 `seek`（拖进度条），这条 WASAPI 流就会掉进持续 under-run（实测 4–6 秒内 260 条上下、位置推进只剩 0.40–0.52×），听感是连续爆卡/呲呲。
- 试过并排除的路子很多（调缓冲、换 mpv 版本、`loadfile … start=`、按端点猜、进程级重建……），细节见第四节。
- 现在的产品策略是**跳转时把这次会话切到共享输出**，代价是本会话不再直连；**同一首歌里不会自动切回独占**，只有换歌 / 停止 / 重启会话才回来。
- 「影子频谱」是为了让独占出声时可视化仍有节拍：mpv 占着设备，Web Audio 拿不到数据，于是**另起一条静音解码通路**只喂分析器。实验已验证它不会把 mpv 从独占里踢出去（第五节）。
- 想请专家重点看第八节的七个问题。

---

## 二、项目与技术栈

| 层 | 用什么 |
| --- | --- |
| 桌面壳 | Electron `^43.7.5`（Chromium 140 级），Node `>=24` |
| 渲染层 | React + TypeScript `~7.0.2` + Vite `^8.3.1` + Tailwind `^4.3.3` + Zustand（状态）+ framer-motion（动效） |
| 数据 | Dexie / IndexedDB（曲库、播放事件、喜爱度）；`music-metadata` 读标签；`fflate` 做备份 zip |
| 可视化 | pixi.js（WebGL/WebGPU）、three、自绘 shader；GPU 上跑 htdemucs 分轨（WASM/worklet） |
| 音频（Web 路线） | `<audio>` + Web Audio（AnalyserNode / GainNode / Worklet） |
| 音频（HiFi 路线） | **外部 mpv 进程**（用户机器上 `C:\Program Files\MPV Player\mpv.exe`，实测 `v0.42.0-3-g902818753`），主进程 spawn + JSON IPC（命名管道），`--ao=wasapi`，独占由 `--audio-exclusive=yes` 打开 |
| 原生能力 | `koffi`（FFI）等；Windows 上另有 Rust 写的壁纸 helper（与本问题无关） |
| 测试 | Vitest（单测/组件）、Playwright（e2e）；自研 dedicatus 扫描（IPC/存储键/契约）、性能探针 |
| 硬约束 | 纯本地、**零出网**（唯一例外是用户显式配置的 AI 助手，走主进程）；不引新依赖；播放器 UI 有性能预算（p95 ≤ 20 ms） |

本机环境（所有测量都在这台机器上）：

- Windows `10.0.26300`，板载 Realtek 音频，`Device period: default 10000 us`；
- 测试源：44.1 kHz / 16 bit FLAC（35 MB，约 4 分钟）；另用 48 kHz / 24 bit FLAC 与本地 30 s WAV 做过对照。

## 三、HiFi 输出链路（为什么和「直接跑 mpv」不完全一样）

```
渲染层                        主进程                          mpv 子进程
音频字节 ──IPC 分块──▶ stagedSources（整首进内存，最多 3 首 / 192 MB）
                              └─ 本地 HTTP 桥（127.0.0.1，带 Range）
                                   └──loadfile──▶ mpv --ao=wasapi [--audio-exclusive=yes]
                                                      └── WASAPI 独占 ──▶ 端点/DAC
渲染层不经过 Web Audio（`<audio>` 在 HiFi 路由下是替身元素）
```

要点：

1. **字节供给不是瓶颈**：整首早就 buffer 在主进程，日志里 `stream open` / `stream done` 都在 0–22 ms 内完成。
2. **我们比 stock mpv 多两件事**：`--ao=wasapi` 是显式钉的；参数集里没有任何 `--audio-samplerate` / `--audio-format`（让 mpv 按源的格式开输出，这是 bit-perfect 的前提）。
3. **状态机很重**：一首歌要经过 `loadfile → start-file → audio-out-params → file-loaded → playback-restart` 才算成功，快照里 `audio-out-params` 是判断「真开起来了」的唯一依据。

## 四、问题清单（症状 + 数据）

### 4.1 独占下 seek → 持续 under-run（主问题）

- 触发：独占正在播，拖/点进度条，或「下一首」后落在同一会话里 seek。
- 现象：1 秒内几十条 `Under-run: Device delay: -N ns`，位置推进 0.40–0.52×，设备约 60% 时间饿着；听感连续爆卡。
- 不触发：共享输出下 seek 完全干净（0 条，0.995–1.004×）；独占下不 seek 也干净。
- 数据（6 s 窗口，数 `log-message` 里的 `Under-run`）：

| 场景 | under-run | 位置推进 |
| --- | --- | --- |
| 共享 + seek | 0 | 0.995× |
| 独占 + seek | 158–283 | 0.40–0.52× |
| 独占 + seek（mpv 0.41 / 0.42 / 0.42.0-3） | 267 / 315 / 260 | 一致 |
| 独占 + seek（耳机端点 / 扬声器端点） | 292 / 与耳机同量级 | 一致 |
| 独占 + seek（http 来源 / 本地 file） | 282 | 一致 |
| 独占 + seek + `--audio-buffer=0.5/1.0` | 256 / 260 | 无改善 |
| 独占 + seek + `--wasapi-exclusive-buffer=500/10000` | 389 / 261 | 更差/无改善 |
| 独占 + seek + `--wasapi-exclusive-buffer=min` | 224–237 | 0.16–0.17× |
| 独占 + `loadfile … replace start=` | ≈324（内部仍走 seek） | 一致 |

- 时钟侧证据：跳转后 `audio-pts` 6.7 s 墙钟只走 2.71 s；`Device delay` 先报 `-72 s` 这种不可能值，再线性追回——像是**时钟基准在跳转后被弄乱**，不是单纯供数不足。
- **重要观察**：同一份 exe、同一套参数，在 standalone 里「看起来干净」过几次；但同机会话被别的占用者折腾过之后，同样的命令能刷出 240–283 条。⇒ 任何「干净」结论都必须同时给出 `audio-pts` 推进速率，否则可能只是没真跳过去、或设备状态不同。

### 4.2 「回独占」本身会把流弄坏（2026-11-19 的关键发现）

6 s 窗口、同一首 44.1k/16 FLAC：

| 场景 | under-run | 推进 |
| --- | --- | --- |
| 独占 → 切共享 → seek | 0 | 0.995× |
| 上面之后再 `set_property audio-exclusive true`（re-arm）→ seek | 158 | 0.403× |
| **re-arm 后什么都不做，只是继续播** | **159** | **0.394×** |
| re-arm 后 `loadfile` 换歌 | 203 | 0.414× |
| 暂停中 re-arm，再恢复 | 225 | 0.551× |
| 同进程 `ao-reload`（保持独占）后继续播 | **0** | **1.003×** |
| 新进程 `--start=12` | 0 | 1.00×（但到出声 1.23–1.24 s） |

⇒ 元凶是**会话中途切 `audio-exclusive`**，不是 seek 命令本身；同进程 `ao-reload` 能重建一条干净流（断口 64 ms，比独占 seek 自身的 188 ms 还小），但冷启动重建要 1.2 s，不可接受。

### 4.3 其他真实故障（都已修，但会干扰判断）

1. **端点音量被折进 mpv**：曾是 `mpv volume = 应用音量 × ∛(端点/100)`，而端点音量在独占下**仍然生效**（`IAudioEndpointVolume::QueryHardwareSupport = 0x7`，volume/mute/meter 都是硬件）。端点 10% 时两层叠加 ≈ −40 dB，表现为「进度条在走、听不到声音」。已删，现在音量只有一条路。
2. **under-run 风暴误判**：换歌时旧流收尾会连报几条 `Device delay: -1.2e9 ns`，跨过 600 ms 就被判成风暴、把好会话降级。现在重建/换歌后加 1.5 s 安静窗，且第一次风暴只重建一次、第二次才降级。（该 600 ms / 先重建后降级为 2026-11-18 历史口径；此后阈值已调整，现行见 [hifi-baseline.md](hifi-baseline.md) 与 [hifi-output-regression.md](hifi-output-regression.md)）
3. **起播要 8–10 秒**：不是读文件慢，是 mpv 打开独占输出；另一个原因是上一实例遗留的 mpv 会继续占着设备（`idleExitMs` 曾 300 s）。已改为启动时收孤儿进程（校验镜像名）+ idle 45 s 退出 + 第一次重试就提示「设备忙，正在重试」。
4. **端点建不出来**：`AUDCLNT_E_ENDPOINT_CREATE_FAILED` / `SERVICE_NOT_RUNNING` 时整会话落到 Web；曾用提权重启 Audiosrv 修复，但会每首弹 UAC，已改成只标记端点坏、由用户点一次修复。
5. **`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 是无害日志**：每次重建输出会出现一次，mpv 自己换周期重试成功（8 ms 后就 `loaded`）。

## 五、试过并排除的路子

| 做法 | 结果 | 结论 |
| --- | --- | --- |
| 调 `--audio-buffer` | 256–260 条不变 | 无效 |
| 调 `--wasapi-exclusive-buffer`（含 `=min`） | 261–389 条，`=min` 更差 | 无效甚至更差 |
| 换 mpv 版本（0.41 / 0.42 / 系统 0.42.0-3） | 267 / 315 / 260 | 与版本无关 |
| 换端点（耳机 / 扬声器） | 同量级 | 与端点无关 |
| 换来源（本地 file / 本地 HTTP 桥） | 同量级 | 与字节供给无关 |
| `loadfile … replace start=` 代替 seek | 内部仍 seek，≈324 | 无效 |
| 按端点猜着降级（耳机不行、扬声器行） | 同一状态下扬声器一样崩 | 无效 |
| 独占 → 共享 → 再 re-arm 回独占 | re-arm 后即使不 seek 也 159 条 | **有害** |
| 暂停钩子里 re-arm | 225 条；且插进切歌中间会造成「只换标题、从头放」 | 有害 |
| 跳转时先切共享、安静 2.5 s 后回独占（A+B 方案） | 每次回切 0.22–0.36 s 无样本；连续拖动抖动 | 听感不可接受 |
| 每次 seek 后 `ao-reload`（保持独占） | **0 条 / 1.003×，断口 64 ms** | 探针里成立，但见下 |
| 跳转后新建 mpv 进程 | 0 条，但到出声 1.2 s | 太慢 |
| 回独占时用 mpv 音量做淡出/淡入遮断口 | 只掩盖 140 ms，底层仍是重开 WASAPI | 不解决根因 |
| 调 `ao-volume` 控硬件音量 | 写进去不改端点音量 | 不可行（端点音量只能自己调 COM） |

> 关于「每次 seek 后 `ao-reload`」：探针（直接驱动生产会话类）里三步全绿——起播 `exclusive true / 44100 s16`、seek 0 条 1.062×、换歌 1 条后 seek 0 条 1.058×，格式全程不掉。**但它后来没有留在当前代码里**：期间用户在真机上继续报呲呲，我们又在「回独占 / 换歌时机 / 风暴误判」上连改数轮，出现过一次回滚带走三个修复的事故（见 `hifi-baseline.md` 教训 7）。当前代码是「seek 切共享、不自动回」，`rearmExclusiveOutput` / `scheduleExclusiveRearm` 变成了**没有调用者的死代码**。⇒ 这正是想请专家判断的点：`ao-reload` 方案在探针里干净，为什么真机上仍会偶发呲呲？是探针覆盖不到的状态（设备被污染、多会话、`audio-out-params` 时序）还是方案本身不够？

## 六、当前局限（事实，不是待办）

以 `electron/hifi/mpvSession.cjs` 当前实现为准：

1. **拖一次进度条，这次会话就掉到共享**：`seekTo` 在 `applied.exclusive` 为真时先 `switchOutputToShared()`（`set_property audio-exclusive false` + `ao-reload`，等 `audio-reconfig`，最多 2 s），再发 `seek`。之后的输出是 48 kHz float（源若是 44.1k），系统混音器参与。
2. **同一首歌里不会自己回到独占**：`seekTo` 明确 `cancelExclusiveRearm()`；回独占只在**换歌**（`runLoad` 之后 arm）与 **stop / 会话重启**。暂停不回（钩子已删：曾导致切歌插队）。
   - 也就是说：一首 6 分钟的歌，用户在第 1 分钟拖了一下，剩下 5 分钟都在共享输出。徽标会变，但「为什么不是金标」只有 tooltip 与设置页的一行说明。
3. **代价是实测过的**：切共享约 0.22 s 断口，回独占约 0.36 s 断口——这是「不自动回」的直接理由：回切一瞬间没有样本，听感就是「暂停一下」，比损失一点精度更烦人。
4. **DSD/DoP 与独占强耦合，且退共享后不会自动收尾**：`audio-spdif=dsd` 只在 spawn / 配置变更时下发（`spdifFor(config)`），切共享时**不会**清掉——也就是说会话中途退共享后，配置仍是 DoP，DSD 码流会落到共享混音器上。设置页只在「关独占」时禁用 DoP 选项，管不到「运行中退共享」这条路径。（2026-11-19 曾加过「退共享即清 `audio-spdif`」的一次性修补，随那一轮回滚丢了；这是当前代码里的真实不一致，请专家一并判断风险。）
5. **退共享后没有「一键恢复直连」**：只有换歌或停止。用户想恢复直连，得切歌（我们考虑过在「本次会话」行放一个「重新直连」按钮，未做）。
6. **多一层不确定性**：设备/会话被别的程序或上一实例折腾过之后，同一条流可能从建流起就不干净；`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED`、旧 mpv 未退、UAC 修复失败都会让现象看起来「随机」。
7. **测量本身的坑**：mpv 以 `--terminal=no` 跑，不写 stdout；早期按 stdout 数 under-run 得「0 条」全是假阴性。现在一律走第二个 IPC 客户端订阅 `log-message`，并且同时看 `audio-pts` 的推进速率。

## 七、为什么要「影子频谱」

**问题**：HiFi 路由下声音从 mpv 直接进 WASAPI 独占，不经过渲染进程的 Web Audio，于是 `AnalyserNode` 拿不到数据——`audioBands` / `audioPower` 是静止值。可视化还在跑，但节拍、低频、鼓点全没了；「音质最好」与「动画最好」不能同时成立。

**已验证的出路（影子解码）**：mpv 独占出声的同时，在渲染进程里再建一条**不接物理设备**的静音通路，只喂分析器：

```js
source → analyser → gain(0) → MediaStreamAudioDestinationNode   // 不连 AudioDestinationNode
```

2026-11-13 实机验证（`.tmp/shadow.cjs`）：

| 观测 | 值 |
| --- | --- |
| 建图前 | `playing`、`exclusive: true`、`ao: wasapi`、pos 6.99 s |
| 建图并跑 2 s | `ctx.state: running`、`sampleRate: 44100`、`peak: 255`、stream 有 1 条音轨 |
| 建图后 | 仍 `playing`、仍 `exclusive: true`、pos 9.71 s（**mpv 没被打断、独占没丢**） |

两个踩出来的要点：

1. **tap 必须在静音之前**：`osc → gain(0) → analyser` 时 `peak` 恒为 0（analyser 看到的是乘零后的信号）；正确顺序是 `source → analyser → gain(0) → sink`。
2. **`MediaStreamAudioDestinationNode` 只在内存渲染**，不连 `AudioDestinationNode` 就不碰声卡——这就是独占没被抢的原因；也是整个方案唯一的技术赌注。

**为什么不用别的办法**：

| 方案 | 为什么不选 |
| --- | --- |
| 直接用 Web 引擎（放弃独占） | 等于放弃 bit-perfect 的产品前提 |
| WASAPI loopback 抓独占流 | 独占流绕过 Windows 音频引擎，环回抓不到（推断，未逐条验证）；且可能与设备互斥 |
| 让 mpv 同时输出到文件/管道再读 | 需要第二个解码实例 + 解析 PCM 流，且不能碰当前这条输出；比影子解码重，但不吃「整轨进内存」 |
| Rust sidecar 自持输出（已规划的 M3-12） | 方向对但工期 4–6 周；PCM 在手后频谱天然就有，是影子方案的长期替代品 |

**成本与护栏（设计稿）**：

- `decodeAudioData` 是**全量解码**：30 分钟的歌约 300 MB float32 → 首版护栏「时长 > 20 分钟不做影子」；
- 24/192 的整轨 CPU 明显 → 与上一条同一护栏；
- 同步：每 1–2 s 用 `hifi.getSnapshot().positionSec` 校准，偏差 > 150 ms 就重起 source，否则 `playbackRate` 微调（±0.1%）；
- 生命周期跟随播放器：暂停 / seek / 切歌 / 退出播放页都要停，seek 后 200 ms 内频谱要跟上；
- 验收口径：mpv 仍 `exclusive: true` 且 `audioOutParams` 与源一致；rAF 不掉（p99 < 8.3 ms @240 Hz）；CPU 增幅 < 5%。

**当前的空白**：APE / WV / TTA / WMA / DSD 这些「只有 mpv 能解」的格式，Chromium 的 `decodeAudioData` 解不了 ⇒ 影子解码对它们无效。可能的方向是「第二个 mpv 实例 `--ao=pcm` 把裸 PCM 通过管道喂回来」（CPU 低、不吃整轨内存），但还没做也没验证。

## 八、想请专家看的七个问题

1. **独占 seek 雪崩的机制**：为什么同一条 WASAPI 独占流收到 seek 后会持续 under-run、且 `Device delay` 出现 `-72 s` 这类不可能值？是 mpv 的 AO 时钟/缓冲重置问题、WASAPI 独占流的 `IAudioClock` 基准问题，还是 Realtek 驱动在 `IAudioClient::Reset`/stream reset 上的行为？有没有「官方正确姿势」？
2. **「中途切回独占」为什么会把流弄坏**（即使之后不再 seek 也持续 159 条 / 0.394×）？这是 mpv 的 `audio-exclusive` 实现问题，还是 WASAPI 独占的固有代价？有没有办法让 re-arm 只重开 AO 而不弄坏时钟？
3. **`ao-reload` 方案为什么在探针里干净、真机仍偶发呲呲**？我们漏了哪些状态维度（多会话、设备被占用过、`audio-out-params` 与 `playback-restart` 的时序、`--keep-open=yes` / `--gapless-audio=weak` 的影响）？如果要让它稳，正确的验证矩阵应该是什么？
4. **有没有可能做到「同一首歌内 seek 后仍保持 bit-perfect」**？例如：跳转时先 drain、再 `IAudioClient::Reset` + 重新 `Initialize`（而不是 mpv 的黑盒 `ao-reload`）；或者换成「解码器 + 自持 WASAPI」的最小实现（我们已规划 Rust sidecar，但想确认这是唯一可行路径）。
5. **独占下的可视化还有别的取数方式吗**？WASAPI loopback 对独占流到底能不能抓（我们推断不能）？有没有官方支持的「exclusive + meter」组合（`IAudioMeterInformation` 在独占流上读到的值与音量/电平的关系，实测是音量之前的电平）。
6. **影子解码 vs 第二个 mpv 管道**：对 APE/DSD 这类 Chromium 解不了的格式，`mpv --ao=pcm` 输出裸 PCM 经管道回渲染层，成本与风险如何？有没有更好的「旁路解码」做法？
7. **端点音量与 bit-perfect 的边界**：`QueryHardwareSupport = 0x7` 时独占下系统音量仍生效（硬件衰减），我们现在的口径是「直连时响度交给系统/DAC，软件音量关时 mpv 恒 100」。这个口径在 WASAPI 独占语义下是否站得住？如果用户要「软件滑块也能控音量但不破坏 bit-perfect」，除了自持输出还有别的做法吗（例如只对 16 bit 做无损耗衰减）？

## 九、复现与测量方法

- 环境：Windows，Realtek 板载，mpv `v0.42.0-3-g902818753`；建议先重启、确认没有别的程序占用端点，再测。
- 判定：**不要数 stdout**（我们跑 `--terminal=no`）。用第二个 mpv IPC 客户端 `request_log_messages v`，订阅 `log-message`，数 `Under-run`；同时读 `time-pos` / `audio-pts` 算推进速率。
- 关键日志特征：
  - `[HiFi] this device cannot seek while holding it exclusively; switching this session to shared output`
  - `[HiFi] the exclusive output keeps falling behind …; switching this session to shared output`
  - `[HiFi] the seek has landed: rebuilding the exclusive output`（ao-reload 方案）
  - `[HiFi] the new song takes the exclusive output back`
  - `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED (0x88890019)`（无害，重建时出现一次）
  - `AUDCLNT_E_ENDPOINT_CREATE_FAILED (0x8889000f)` / `SERVICE_NOT_RUNNING`（端点层故障）
- 期望的正常指标：跳转后 6–10 s 内 under-run 0 条、`audio-pts` 推进 ≈1.0×、`current-ao` 仍是 wasapi、`audio-out-params` 仍是源格式。

## 十、文件索引

| 内容 | 文件 |
| --- | --- |
| 独占 seek 完整证据与失败矩阵 | `docs/plans/hifi-exclusive-seek.md` |
| 音质基线（当前行为契约 + 九条教训） | `docs/plans/hifi-baseline.md` |
| 音量归属（端点音量 / 软件音量 / 硬件音量接口） | `docs/plans/hifi-volume.md` |
| 影子频谱实验与方案 | `docs/plans/hifi-spectrum.md` |
| Rust sidecar 路线（P0–P4） | `docs/plans/hifi-transport.md` |
| 会话状态机 / seek 切共享 / 风暴判定 / 回独占死代码 | `electron/hifi/mpvSession.cjs` |
| mpv 参数（`--ao=wasapi`、`--audio-exclusive`、无 samplerate/format） | `electron/hifi/mpvArgs.cjs` |
| 整首暂存 + 本地 HTTP 桥 | `electron/hifi/stagedSources.cjs`、`electron/hifi/hifiIpc.cjs` |
| 渲染端回退阶梯（设备忙 / 端点坏 / 熔断 / 退共享通知） | `src/components/hifi/useHifiPlaybackBridge.ts` |
| 信号链判定与徽标 | `src/services/hifi/signalPath.ts`、`src/components/hifi/HifiBadge.tsx` |
| 禁改区与音质冻结（改之前必须读） | `AGENTS.md`「音质 / 独占输出链路」、`AI-CODE-CONTRACT.md` C-14 |


## 十一、2026-11-25 外部评审之后：采纳、纠正与本次改动

外部评审（按「Audio Output Lifecycle」定性）给出的判断里，我们采纳三条、纠正两条、待验证四条。

**采纳**
1. `audio-out-params` 出现 ≠ 声音正常。这条与我们「起播要等 8–10 s」的现场完全对上：参数行早就有了，真正出声更晚。探针从此把「位置推进比例」「首个连续跟上 0.95× 的时间」作为一等指标。
2. WASAPI loopback 官方不支持独占流 ⇒ 影子频谱放弃 loopback 候选，只保留「Web Audio 静音分析」与「第二个 `mpv --ao=pcm` 进程」两条。
3. HiFi 下不做任何数字衰减：硬件音量在 DAC / 端点侧，不破坏数字传输；只要动样本（含 16 bit 整数无损耗衰减）就不再 bit-perfect。现状「独占恒 100%，响度交系统 / DAC」是对的。

**纠正**
- 我们曾把「16 bit 无损耗衰减」当成可接受的折中：不成立。
- 整轨 `AudioBuffer` 的影子方案不可行（192 kHz / 30 min / float32 ≈ 5.5 GB）：只能流式解码 + 按源参数动态算预算。

**待验证**
- mpv 没有「销毁 AO 再新建」的命令，所以评审建议的 D 组只能近似（切设备 / 关开 `audio-exclusive` / 重启进程）。`ao-reload` 到底算不算「重建」仍是未知，必须实测。
- 影子解码与第二个 mpv 进程的背压、seek 同步、DSD→PCM 的处理。
- 徽标的 verified 层：不能只看 `exclusive=true`，要输出状态 + 格式 + 时钟三项都通过。
- 手动「重新建立独占连接」按钮：等实验确定哪种重建方式干净之后再暴露给用户。

**本次改动（分支 `feat/hifi-ao-lifecycle`）**
- DoP 只在独占直通上存在：`spdifFor(config, exclusive)` 成为唯一出口，spawn 参数与运行时下发都看独占；`switchOutputToShared()` 重写成事务（先关 DoP，再退共享，再 `ao-reload`，最后要求 AO 真的报了参数；任何一步失败都记 warn 并返回 false，不再假装成功）；回独占时（换歌 / stop）先开独占流、再把 `audio-spdif=dsd` 补上。
- 顺手删掉整套已经失效的「自动回独占」死代码（`rearmExclusiveOutput` / `scheduleExclusiveRearm` / `REARM_*` 等），它与现状矛盾、只会误导后来的人。
- 新增 `dev/perf/app/probe-ao-lifecycle.mjs`：A 冷启动 / B seek / C seek 后换歌回独占 / D 切设备近似重建 / E 重启进程，每组默认 30 次，记录位置推进比例、恢复时间、under-run 条数、`Device delay` 极值、输出参数与 spdif 状态，产物 `data/artifacts/hifi-ao-lifecycle.json`。

**怎么用探针**
```
node dev/perf/app/probe-ao-lifecycle.mjs --rounds=30 --groups=all --file="D:\\\\音乐\\\\歌曲\\\\某首未压缩.flac"
```
注意：仓库里的 `tone.wav` 太短、太干净，复现不出真机掉落（本次只用作流水线自检：A 组 1.018×、B 组 0.989×、C 组 0.976×，均 0 条 under-run）。要回答「seek 之后为什么掉」，必须用真实曲库里能复现的那几首、每组至少 30 次，并记录跑之前的设备占用历史。


## 十二、实测：seek 时独占为什么崩、ao-reload 到底重建不重建（2026-11-25）

这轮用三种手段取数：①生产会话探针（`dev/perf/app/probe-ao-lifecycle.mjs`，30 次 × 多种参数）；②裸 mpv + AO debug 日志（`dev/perf/app/probe-ao-reload.cjs`）；③把 seek 和 `ao-reload` 贴着发（`dev/perf/app/run-seek-reload-matrix.cjs`，每种参数 3 次）。

### 12.1 结论一：`ao-reload` 是真重建，不是空操作

裸 mpv（独占 wasapi、192 kHz/24 FLAC）的 AO 日志，以 `ao-reload` 为界：

```
+5.115s  Run command: ao-reload
+5.115s  Uninit wasapi
+5.133s  Uninit wasapi done
+5.251s  Accepted as stereo s32 @ 192000hz -> stereo s32 (32/24 bits) @ 192000hz (exclusive)
+5.251s  IAudioClient::Initialize
+5.330s  Entering dispatch loop
```

⇒ `ao-reload` 会 `Uninit wasapi` 再 `IAudioClient::Initialize`，是完整的「销毁 + 新建 AO」，不是重配参数。外部评审担心的「`ao-reload` 可能只是软重配」这个疑点可以划掉（至少在 mpv 0.42 + 这台 Realtek 端点上是如此）。代价：AO 静默 180–340 ms（见 12.3），且会丢当前缓冲。

### 12.2 结论二：seek「在独占流上」才是雪崩的原因

同一首 192 kHz/24，独占状态下 seek 12 s：

| 观察窗口 | under-run 条数 | `Device delay` 最差 |
| --- | --- | --- |
| seek 之后 2.5 s 内（什么都不做） | **210** | **−337.9 ms** |
| seek 之后 80 ms 立刻 `ao-reload` | 3（都在重建前） | −10.2 ms |
| `ao-reload` 之后 | **0** | 0 |

⇒ 雪崩不是「重建」造成的，是「独占流上直接 seek」造成的；只要在 seek 落地后立刻重建输出，雪崩就被掐掉。这与 2026-11-19「re-arm 把流弄坏」的老结论不矛盾：老结论说的是「把 `audio-exclusive` 中途改回 true」，而这里是「整块 AO 关掉再开」，两件事。

### 12.3 结论三：三种处理方式的代价（每种参数 3 次，取中位数）

| 参数 | 现状：seek → 退共享 | seek → 立刻 `ao-reload`（留独占） |
| --- | --- | --- |
| flac 44.1/16 | 不掉音、`exclusive=false`、速度 1.00× | AO 停 **319 ms** / seek→就绪 **413 ms**，under-run 3→0 |
| flac 44.1/24 | 同上 | 320 ms / 413 ms，3→0 |
| flac 48/16 | 同上 | **165 ms** / **259 ms**，2→0 |
| flac 48/24 | 同上 | 171 ms / 265 ms，3→0 |
| flac 96/24 | 同上 | 179 ms / 270 ms，0→0 |
| flac 192/24 | 同上 | 178 ms / 272 ms，2→1 |
| ape 44.1/16 | 同上 | 316 ms / 410 ms，3→1 |

- 「现状」这一列来自生产会话探针：44.1/16 那首跑满 **30 次**，每次 seek 后 `exclusive` 都是 false，位置推进 p50 = 0.992×、p95 = 1.001×、**0 条 under-run**。也就是说现在不会「没声音」，代价是**这一首剩下的时间都不再是直连**。
- 「seek → 立刻重建」样本每次都是「先 seek，80–95 ms 后 `ao-reload`」；AO 停 165–320 ms，seek→就绪 **259–413 ms**。**44.1 kHz 系最贵（约 410 ms）**，因为要过一次 `Trying buffer duration 10068 us` 的二次 `IAudioClient::Initialize`；48/96/192 kHz 约 260–272 ms。
- 三次重复之间有 ±35 ms 抖动，量级稳定，不改变结论。
- 断口与「拖动进度条」不冲突：拖动过程中本来就不该每个像素重建，仍然按现有 150 ms 去抖，只在松手后重建一次。

### 12.4 这两条数据意味着什么

- 「seek 掉共享」不是唯一解：现在有了第三种做法——**保留独占，seek 落地后立即重建 AO**。代价是一次 0.25–0.43 s 的断口，收益是整首保持 bit-perfect。
- 这是个产品取舍，不是技术取舍：喜欢连续拖动的人会讨厌断口；HiFi 用户会讨厌「拖一下就整首掉直连」。建议先做成隐藏开关（默认保持现状），拿真机听感决定默认值，而不是现在就改默认行为。
- 重建方式必须固定为「`ao-reload` 整块重建」，绝不能退回 11-19 那种中途改 `audio-exclusive` 的做法——后者会把流弄坏到不 seek 也只有 0.39×。

### 12.5 复现命令

```
node dev/perf/app/probe-ao-lifecycle.mjs --rounds=30 --groups=B --file="D:\音乐\歌曲\...\某首.flac"
node dev/perf/app/probe-ao-reload.cjs "D:\音乐\歌曲\...\某首.flac"            # 裸 mpv + AO 日志
node dev/perf/app/probe-ao-reload.cjs "D:\音乐\歌曲\...\某首.flac" reload-after-seek
node dev/perf/app/run-seek-reload-matrix.cjs                                      # 跨参数一次跑完
```
