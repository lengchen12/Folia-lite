# HiFi 影子频谱（M3-25）实现方案

> 2026-11-28。本文件采纳外部专家给出的 B2 方案（辅助 mpv 旁路解码 → 预计算频谱 → 按主播放位置读取），
> 并把「探针已实测」的部分、本仓落点、三处修正写清楚。原专家的完整论述见交给他的
> [`shadow-spectrum-brief.md`](./shadow-spectrum-brief.md) 与 [`hifi-exclusive-brief.md`](./hifi-exclusive-brief.md)。
>
> 一句话：**主 mpv 负责声音，辅助 mpv 负责解码，FFT 负责分析，缓存负责保存，主播放时钟负责同步。**

## 一、为什么不是「边播边流式生成」

用户在 m22308 的判断是对的：频谱只服务可视化，不参与出声，因此不需要与主 mpv 保持实时同步。
一首歌的整曲频谱预计算成本已经在 P0 里量过（见第二节），完全可以在开始播放后的一两秒内补上；
歌曲普遍有前奏，视觉上感受不到「延迟出频谱」。

流式方案（把 mpv 的 PCM 通过管道实时喂给分析器）反而要求两个进程保持时钟同步，Seek 时要重新对齐，
任何抖动都会变成画面抖动 —— 复杂度全在「同步」上，收益为零。**不做。**

## 二、P0 实测（2026-11-28，已通过，不需要再探）

mpv `v0.42.0-3`，`--ao=pcm --ao-pcm-waveheader=no`，`--audio-samplerate=16000 --audio-channels=stereo --audio-format=s16`：

| 素材 | 时长 | PCM 产物 | 墙钟 | 倍速 |
|---|---|---|---|---|
| FLAC（Bertie Higgins - Casablanca） | 274.1 s | 17,541,804 B（= 274.09 × 64,000 B/s，逐字节吻合） | **0.51 s** | **≈537×** |
| APE（许冠杰 - 沧海一声笑） | 178.7 s | 11,438,976 B（= 178.7 × 64,000） | **1.23 s** | **≈145×** |
| 两首 FLAC 并行 | 274 s + 253 s | 两个文件都完整 | 0.47 s（两进程） | ≈1,100× 合计 |

- `--ao=pcm` **不打开任何音频设备**（日志只有 `AO: [pcm] 16000Hz stereo 2ch s16`，无 WASAPI 行），
  因此不可能抢主 mpv 的独占设备，也不可能触发采样率重协商。
- PCM AO 是 untimed 的：解码完就退出，不等实时。
- 结论：**P0 通过**；4 分钟歌的整曲频谱在 1–2 s 内可算完，不必为速度做任何取舍。

## 三、三处修正（相对专家原方案）

1. **分析用 44.1 kHz 单声道，不用 16 kHz。**
   Web 路由的频段取到 `treble = 3500–12000 Hz`（`usePlaybackVisualizerBridge.ts:217-221`，bin 宽 21.5 Hz ⇒
   44.1 kHz / 2048 FFT）。16 kHz 采样率的 Nyquist 只有 8 kHz，`treble` 上半段会变成 0，两条路由的画面会不一样。
   44.1 kHz 单声道 s16 = 88.2 KB/s，4 分钟约 21 MB 临时文件（比 stereo 又省一半），而 `AnalyserNode` 本身就是
   单声道分析，所以单声道不损失信息。
2. **缓存存 64 段 uint8 + 5 个聚合量，不存 float32 全频谱。**
   全频谱 1024 bin × 60 fps × 274 s ≈ 8.4 MB/曲，存下来太肥；而消费侧要的是
   `audioBands.spectrum`（1024 字节）与 `bass/lowMid/mid/vocal/treble`。存 64 段 uint8
   （60 fps）约 1.05 MB/曲，聚合量由 64 段按频段边界求和即可，1024 字节数组在对数频段上插值还原 ——
   视觉上与 Web 路由的差别看不出来。
3. **PCM 临时文件阅后即焚，缓存进 `userData`，LRU 控总量。**
   本仓不写用户文件目录；缓存放 `<userData>/cache/spectrum/`，`.part` → 校验帧数 → 原子重命名，
   与既有分析缓存（`local_artifacts`）同一套纪律。默认上限 2 GB（约 1,900 首），超了按最近使用淘汰。

## 四、架构与落点

```
主进程
├── hifi/（既有）            主 mpv，WASAPI Exclusive，唯一时间基准（time-pos）
└── spectrum/（新增）
    ├── sidecar.cjs          启动辅助 mpv（--ao=pcm），监控、超时、取消、清理
    ├── analysis.cjs         读 PCM → 2048 FFT → 64 段 uint8 + 5 聚合量 → 写缓存
    ├── cache.cjs            键 = fileSignature + 算法版本；.part 原子写；LRU
    └── host.cjs             IPC：request/status/cancel，以及按位置取帧
渲染层
└── bridges/useShadowSpectrum.ts
                            playbackRoute === 'hifi' 时，按 time-pos 从主进程取 2 帧插值，
                            写入既有 motionSignals（bass/lowMid/mid/vocal/treble/spectrum/audioPower）
```

- **不新增第三个出网面**，不引新依赖（FFT 手写，2048 点足够，约 120 行；或复用 `dev/` 里已有的探针实现）。
- 辅助 mpv 以 `BELOW_NORMAL_PRIORITY_CLASS` 启动；同一时间只跑一个分析任务；切歌即取消。
- 渲染层只按 `currentTime` 取样，**不参与解码与 FFT**；频谱未就绪时沿用现有的
  「呼吸」占位（`usePlaybackVisualizerBridge.ts:234-242`），不阻塞、不报错、不改变播放。
- 缓存键复用既有 `fileSignature = relativePath::size::mtime`（`localMusicService.ts:455`）思路，
  外加算法版本；换算法即失效，换标签导致字节变化也会失效。

## 五、切片（合计 3.5–5 天）

| 片 | 内容 | 估时 | 验收 |
|---|---|---|---|
| S0 | 可行性探针（本文第二节） | 0（已完成） | 537× / 145×，PCM 逐字节吻合，不碰设备 |
| S1 | `spectrum/sidecar.cjs` + `analysis.cjs` + 一个 CLI（`dev/spectrum/shadow-cli.mjs`） | 1–1.5 天 | 一首歌从命令行生成 `.frames`，帧数与时长吻合，数据肉眼可比对 |
| S2 | 缓存（原子写 / LRU / 版本）+ `host.cjs` 的四个 IPC + dedicatus 登记 | 1–1.5 天 | 二次播放命中缓存；损坏缓存被重建；切歌取消 |
| S3 | 渲染层桥接 + 占位降级 + 真机（HiFi 路由下频谱随音乐变化，Seek 立刻对上） | 1–1.5 天 | 见第七节 |
| S4 | 多格式（APE/WV/DSD 抽验）、并发稳定性、缓存清理 | 0.5–1 天 | 辅助解码期间主播放无可听异常 |

## 六、明确不做

- 不做实时 PCM 管道 / Named Pipe / stdout 流式。
- 不改主 mpv 的任何参数，不让辅助 mpv 参与播放控制、Seek、音量、EQ。
- 不在渲染线程做 FFT；不把 PCM 当音频副本长期保存。
- 不在 S1 之前碰 UI —— 先有数据，再谈画面。
- 不追求「一眼看去与 Web 路由逐帧一致」：频段边界与归一化对齐即可。

## 七、验收（真机）

1. HiFi 路由播放 FLAC：1–2 s 内频谱从占位过渡到真实数据，随后随音乐变化。
2. Seek 到任意位置：不重新解码、不延迟，画面立刻对应。
3. 边播边拖 10 次：无爆音、无 under-run、独占状态不变（判据同 `hifi-exclusive-brief.md`）。
4. 切歌：旧任务取消，新歌重新分析；缓存命中时零延迟。
5. 拔掉网络、塞满磁盘、杀掉辅助进程：播放继续，频谱退化为呼吸占位。
6. APE / 高采样率 FLAC 各一首：分析成功；DSD 单独记录（可能要走 DSD→PCM 转换，允许慢）。

## 九、落地记录

### S1（2026-11-28，已落）

三件东西：`electron/spectrum/sidecar.cjs`（辅助 mpv 解码、超时/取消/清理）、
`electron/spectrum/analysis.cjs`（2048 点 FFT、60 fps 帧、64 段 + 5 聚合量、`.frames` 文件）、
`dev/spectrum/shadow-cli.mjs`（一首歌 → 一份 `.frames`，打印 JSON 读数）。

实测（44.1 kHz 单声道 s16，mpv `v0.42.0`）：

| 素材 | 时长 | PCM | 解码 | FFT | 帧数 | `.frames` |
|---|---|---|---|---|---|---|
| FLAC《Casablanca》 | 274.1 s | 24,174,798 B | 0.48 s（568×） | 1.77 s | 16,443（59.99 fps） | 1.08 MB |
| APE《沧海一声笑》 | 178.7 s | 15,764,338 B | 0.96 s（186×） | 1.23 s | 10,722（59.99 fps） | 0.74 MB |

- PCM 字节数与 `duration × 88,200` 逐字节吻合，帧率稳定在 59.99 fps。
- 文件格式：26 字节头（magic `FSP1`、算法版本、采样率、FFT、hop、段数、帧率、帧数、时长）+ 69 字节/帧
  （64 段 uint8 + 5 个聚合量）。约 **14.2 MB/小时**、**1.05 MB/4.5 分钟**，与设计一致。
- FFT 成本约 **0.11 ms/帧**（4.5 分钟 1.8 s），S2 里若和缓存写入叠在一起仍可接受；真要更快再换实数 FFT。
- `test/unit/electron/spectrumAnalysis.test.ts` 10 条（常量与频段表、dBFS→byte 映射、正弦峰落段、
  低频/静音、帧数公式、文件头往返、坏 magic/截断拒绝、读回顺序）。

**一条环境坑（不是产品问题）**：本机的 `D:\Code Env\Dev\folia-probes\mpv-*` 两个副本在这个会话里
无法创建任何文件（`--ao-pcm-file` 与 `--log-file` 都报 Failed to open），换成复制到 `C:\folia-mpv`
的同一版本就正常。产品运行时用的是 HiFi 运行时解析出的 mpv 路径与用户临时目录，与这个开发目录无关；
写盘失败在 `sidecar.cjs` 里会以明确错误返回，不会静默出半份数据。

## 八、风险

- **CPU 争用**：并行解码实测 0.47 s 两首，代价可忽略；但仍按低优先级 + 单任务串行兜底。
- **磁盘写入**：21 MB/曲临时文件，SSD 上 <0.3 s；机械盘上可能到 1 s 级，仍可接受（前奏里完成）。
- **缓存一致性**：靠 `fileSignature + 算法版本`；用户改标签导致字节变化即失效，属预期。
- **视觉一致性**：64 段对数带对 Monet 的 72 条轮廓不够（§10.3，mean 24.8/255）；靠升到 128/256 段也解决不了，
  S2 建议加一条 72 条 bar 通道（格式 v2）。
- **DSD**：mpv 解码 DSD 到 PCM 可能比 FLAC 慢一个量级，允许慢，不阻塞播放。

## 十、消费者、密度与基准（2026-11-28）

### 10.1 谁在读频谱

| 消费者 | 读什么 | 需要的密度 |
|---|---|---|
| Monet 覆盖层 `src/components/visualizer/monet/AudioOverlay.tsx:235` | `spectrum` 原始 1024 桶 → 72 条对数 bar（`expm1` 映射、2–5 桶加权、噪声底扣除） | 72 点对数轮廓，60 fps |
| 音频工作台「看这首」`src/components/audio-workspace/sections/InspectSection.tsx:50` | 同样的 1024 桶 → 64 条**线性** bar（近邻抽样，无平滑） | 64 点线性轮廓，60 fps；HiFi 路由下本来显示「影子频谱」占位 |
| 其余 8 个可视化（latent / claddagh / diorama ×2 / fume / lumiere / nebbia / pendolo） | 5 个聚合量 + `audioPower` | 5 个标量，60 fps |
| 预览链路 `visualizer/preview/{livePreviewFeed,usePreviewClock}.ts` | 复用同一个 `MotionValue` | 跟随上面的 consumer |

结论：**5 个标量 + 一条 72 点对数轮廓**就是全部密度需求；没有第二个消费者需要 1024 桶。

### 10.2 第一轮：时间花在哪、能省多少

测量在 2026-11-28 上午，机器同时被另一个会话占用（Load ≈ 36%），绝对值会有 ±30% 的抖动；
下表是同一轮内**交错跑 3 次取最优**，相对比较可信。

| 变体 | 最优耗时 | 每帧 | 与现状的字节差异 |
|---|---|---|---|
| 现状：2048 点 FFT + `Math.hypot` + `Math.log10` | 1,538 ms | 0.094 ms | — |
| 2048 点 FFT + `sqrt` + 位运算 log2 | 1,295 ms（1.19×） | 0.079 ms | 0.97% 的字节差 1 |
| packed 实数 FFT + `sqrt` + `log10` | 1,140 ms（1.35×） | 0.069 ms | 0.001% 的字节差 1 |
| packed 实数 FFT + `sqrt` + 位运算 log2 | **931 ms（1.65×）** | 0.057 ms | 0.97% 的字节差 1 |

- **FFT 是主成本**（2048 点一次约 0.79–0.91 s 全曲），把实信号折成 1024 点复数再做实数 FFT 能省近一半变换量；
  剩下的成本在 1024 次/帧的 magnitude + dB 上，`hypot`/`log10` 换成 `sqrt` + 位运算 log2 能再省 15–25%。
- **1024 点 FFT 不可取**：单帧 43 Hz 的分辨率会把 20–150 Hz 压成 3 个桶，Monet 轮廓平均偏差 **45.85/255**（18%）。
- **30 fps 不可取**：即便渲染端做线性插值，Monet 轮廓平均仍差 **6.96/255**、最大 78.5；条带最大差 185。
- **worker 池本轮没有收益**（2.0–5.2 s）：每个 worker 都要重读 23 MB PCM 并各自冷启动 JIT；要用得共享 `SharedArrayBuffer` 且池子常驻。
  分析本来就在 utilityProcess 里，不挡主进程，所以不值得为它加复杂度。

### 10.3 第二轮：64 段对数带够不够

| 缓存内容 | Monet 72 条轮廓误差 | 偏差 >16 的 bar | 结论 |
|---|---|---|---|
| 64 段对数带 → 72 bar | 24.79/255 | 54.6% | 不够 |
| 128 段对数带 → 72 bar | 19.64/255 | 47.5% | 仍不够 |
| 256 段对数带 → 72 bar | 14.81/255 | 36.2% | 仍不够 |
| **直接存 72 条 bar，回放** | **1.94/255** | **0.1%** | 够 |
| 5 个聚合量（64 段 vs 1024 桶） | 0.25/255 | — | 够 |

原因：Monet 的 72 条 bar 在对数轴上取样**均匀 bin 窗口**（±2–5 个 21.5 Hz 桶），高频处窗口只有 86 Hz 宽，
而对数带在高频一段就是 1 kHz 以上。**对数带是聚合量的好货币，不是 Monet 的好货币。**

### 10.4 建议（待拍板）

| 方案 | 每帧 | 4.5 分钟 | 1,000 首 | Monet 保真 |
|---|---|---|---|---|
| A 维持现状（64 段 + 5 聚合量） | 69 B | 1.08 MiB | ≈1.05 GB | 钝（mean 24.8） |
| **B 64 段 + 5 聚合量 + 72 条 bar（格式 v2）** | 141 B | 2.21 MiB | ≈2.15 GB | **够（mean 1.94）** |
| C 256 段 + 5 聚合量 | 261 B | 4.10 MiB | ≈4.0 GB | 仍不够（mean 14.8） |

推荐 **B**：在 S2 把帧格式升到 v2（`ALGORITHM_VERSION` +1，旧缓存自然失效），同时把 S2 的 FFT 换成
packed 实数 FFT + `sqrt` + 位运算 log2（1.65×，逐字节差 ≤1）。缓存 LRU 2 GB 仍能放约 900 首。

两个已知边界：①频段封顶 16 kHz，Monet 最上面几条（16–22 kHz）回放时保持平坦——那里几乎只有噪声底；
②「看这首」的 64 条线性 bar 与 64 段对数带的排布不同，S3 由桥接层合成一份线性数组给它，避免画面从对数排布突变。

## 十一、S2 落地记录（2026-11-30）

S2 只做一件事：**把「这首歌需要一份频谱」变成缓存里的一份文件，并且命中时不解码**。
播放时怎么取帧是 S3 的事，所以 S2 之后功能上仍然看不出来——看的是缓存与文件。

两笔提交：`ce257ea9c`（analysis v2 + cache + host）、`b33ecf4a5`（main / preload / 类型 / 客户端 / dedicatus / CLI）。

| 项 | 读数 |
|---|---|
| 帧格式 | v2 = 64 段 + 5 聚合量 + 72 条 bar = **141 B/帧**（v1 是 69 B） |
| 4:34 FLAC | 16,443 帧、**2,318,463 B**（= 26 + 16,443×141，逐字节吻合） |
| 每 1,000 首 | ≈2.16 GB；LRU 2 GB 约装 900 首 |
| 分析速度 | 274 s 音频：旧 1,538 ms → 新 **931 ms（1.65×）** |
| 与旧实现差 | 64 段 **mean 0.002 / max 1**；5 个聚合量 **max 1**；Monet 72 bar 与渲染层公式逐条一致（≤1） |
| 缓存键 | sha1(fileSignature + algo=2 + rate=44100 + fft=2048 + hop=735 + bands=64 + bars=72) |
| 写盘 | 先写 <key>.frames.incoming-<pid>-<ts>，校验后 rename；坏文件读到就删、下次自愈 |
| 清理 | mtime 从旧到新删到 2 GiB；1 小时以上的残 temp 先清 |

行为约定：一次只跑一首，**新请求顶掉旧请求**；分析在主进程里每 8 ms 让出一次事件循环，
所以解码/分析期间播放控制不被卡住；解码走辅助 mpv（--ao=pcm，不打开设备），
PCM 阅后即焚；缓存命中直接回 cached:true，完全不碰 mpv。

渲染层的门面是 `src/services/spectrum/spectrumClient.ts`：ensureSpectrum / loadSpectrum /
getSpectrumStatus / cancelSpectrum / getSpectrumCacheStats / onSpectrumProgress。
渲染层永远不知道文件是缓存来的还是刚算的——它只拿到头与字节。

**S2 不包含**：播放时的取样与插值、占位与降级、Monet 的接入（都是 S3）；多格式稳定性与
并发压力（S4）。验收这一片只能是：设定一个文件，第一次运行出现 cached:false 与进度，
第二次（或换进程）出现 cached:true，.frames 的大小与 frameCount×141+26 相等。

## 十二、S3 落地记录（2026-11-30）

S3 让 HiFi 路由重新有频谱可画，并且把这份缓存交给用户在设置里管理。

两笔提交：`70ccbe5cb`（渲染层桥接）、`44c964348`（设置里的缓存行 + 「看这首」两条路由都画）。

| 项 | 落点 |
|---|---|
| 取样 | `shadowSpectrumSource`：模块级 ref 持有整份帧，按播放位置取相邻两帧线性插值；60 Hz 下不抽动 |
| 拉取 | `useShadowSpectrumSync`：切歌时清空，再 ensure + load；迟到的旧歌结果被丢弃 |
| 帧循环 | `usePlaybackVisualizerBridge` 第三条分支：HiFi 用插值后的 5 个聚合量走与 Web 相同的 `process(value, boost)`，并填新的 `bars` 信号 |
| Monet | `AudioOverlay` 有 72 条预计算 bar 时直接用，没有才回落到自己的 1024 桶采样——Web 路由行为不变 |
| 看这首 | 两条路由都画 canvas；HiFi 读由 64 段对数带合成的 1024 桶线性数组 |
| 缓存管理 | 设置 → 存储 → 应用缓存 新增「影子频谱」行：首数 + 占用 + 清理；「清掉全部缓存」也包含它 |

行为约定：影子频谱只在 HiFi 路由启用（Web 路由有真 AnalyserNode）；没有 mpv 或没有缓存时
静默回到呼吸占位，播放与音频链路完全不受影响；渲染层拿到的是「头 + 字节」，不知道文件怎么来的。

**S3 不包含**：多格式稳定性与长曲压力（S4）；跨会话的视觉一致性验收需要开窗/真机。
---

## 2026-12-21 注记：FFT 提到 4096 点（算法 v5）

音频工作台「看这首」升级（[audio-inspect-spectrum.md](audio-inspect-spectrum.md) C1）把算法 v5 的 FFT 从 2048 点提到 4096 点：BIN_COUNT 1024→2048、BIN_HZ 21.53→10.77、ALGORITHM_VERSION 4→5。上文关于「2048 点足够 / 1024 点不可取」的结论写于 v4 时期，已过时。

- 缓存 key 自带 lgo=5/ft=4096，旧 v4 缓存由 2GB LRU 自然淘汰，无迁移；
- 64 段、72 bar、5 段聚合（Hz 区间不变）、141 B/帧、60 fps 与帧头 26 B 全部不变；低音段聚合值因均值摊到更多 bin 会低约 20–35%，Web 与 HiFi 用同一公式，两条路由仍然对得上；
- Web 路由 AnalyserNode.fftSize = 4096（2048 bin），shadowSpectrumLinear 也返回 2048 桶；Monet 与「看这首」的取样按数组长度自适应，无需另改。
