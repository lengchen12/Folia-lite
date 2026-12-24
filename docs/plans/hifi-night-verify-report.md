# HiFi 输出连续性：通宵程序侧验证报告（M3-16 / 17 / 19 / 20 / 21）

> 2026-11-25 夜 → 2026-11-26 凌晨。全部为**程序侧**实验：真机 Realtek 板载 + mpv 0.42.0-3，未开应用窗口、未跑 e2e/build，独占设备由 `.runtime/hifi-probe/verify/audio.lock` 串行。
> 人工听感（刺啦、顿挫、首个瞬态）**不在本报告范围内**，留给用户试播，见第九节清单。

## 一、结论

1. **新基线（stream silence + seek 不重建）在 300 次矩阵迭代里没有一次丢失独占输出**：7 类状态竞争场景合计 `exclusiveLost = 0`、`aoRecreate = 0`、`outputParamsLost = 0`，唯一非零是「跨采样率切歌」必须新开 AudioClient 的正常代价（30 次初始化 + 15 次无害对齐重试）与 6 条换格式瞬态 under-run（无降级）。
2. **M3-21（`SEEK_SETTLING` / `PAUSED` 阶段）按计划落地**：190 次对照复跑里，新阶段在真实运行时出现（checkpoint 抓到 `SEEK_SETTLING`×30、`PAUSED`×90），seek 主路径（100 次随机拖动）指标与旧代码逐项持平、零新噪声；但**旧代码在这四组场景也没有复现「刚拖完立刻暂停偶发掉共享」**，因此只能说「已实现、未实盘证伪残余」，不能写成「已修复」。
3. **多格式素材是真的**：6 种 PCM 规格（44.1/16、44.1/24、48/24、88.2/24、96/24、192/24）+ gapless 两对 + 跨格式对，mpv 实测参数与声明一致、无编码器尾垫、可确定性复现。
4. **DSD/DoP 边界清楚**：DoP 曲目 seek 仍走旧路径（先退共享、`fallbackReason=seek-misjudged`），PCM 轨不再被会话级 DoP 设置连坐；本机 DoP 真落地（`dop @ 176400 Hz` 独占）。
5. **bit-perfect 数值层可证的部分已证**：产线独占 argv 无软件增益/滤波/重采样；`--audio-stream-silence` 开/关的解码样本块逐字节一致；WAV 源导出 PCM 与源逐位相同，FLAC 全曲导出还原源位深后与 STREAMINFO MD5 一致。设备侧（端点音量、驱动、DAC）仍未证，见第七节。

## 二、环境与方法

| 项 | 值 |
| --- | --- |
| 设备 | `Speaker (Realtek(R) Audio)` `{864dda36-0772-4822-aeb8-bf377ebe75ee}` |
| mpv | `C:\Program Files\MPV Player\mpv.exe`，v0.42.0-3-g902818753 |
| Node | v24.22.2（win32） |
| 会话 | 生产 `createMpvSession`，win32、独占、`muted:true`、`softwareVolume:false`、`dsdMode:pcm`、`keepExclusiveOnSeek:true`、`streamSilence:true` |
| 串行 | `.runtime/hifi-probe/verify/audio.lock`（`wx` 原子写，跑完释放；跨 agent 共享） |
| 产物 | `.runtime/hifi-probe/verify/`（JSON + 报告，均不入库） |

五个探针脚本已入库（`dev/perf/app/`）：`hifi-output-matrix.mjs`（M3-16）、`hifi-material.mjs`（M3-17）、`hifi-dsd-material.mjs` / `hifi-dsd-probe.mjs`（M3-19）、`hifi-bitperfect.mjs`（M3-20）。

## 三、M3-16 输出连续性回归矩阵（300 次迭代，635 s）

```bash
node dev/perf/app/hifi-output-matrix.mjs            # 全量七场景
node dev/perf/app/hifi-output-matrix.mjs --quick    # 冒烟
```

| 场景 | 次数 | audioClientInit | bufferAlignmentRetry | aoRecreate | outputParamsLost | exclusiveLost | underruns | 结束输出 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| random-seek | 100 | 0 | 0 | 0 | 0 | **0** | 0 | exclusive×100 |
| rapid-seek | 50（150 seek） | 0 | 0 | 0 | 0 | **0** | 0 | exclusive×50 |
| seek-then-pause | 30 | 0 | 0 | 0 | 0 | **0** | 0 | exclusive×30 |
| pause-then-seek | 30 | 0 | 0 | 0 | 0 | **0** | 0 | exclusive×30 |
| seek-then-pause-then-resume | 30 | 0 | 0 | 0 | 0 | **0** | 0 | exclusive×30 |
| gapless-then-seek | 30 | 0 | 0 | 0 | 0 | **0** | 0 | exclusive×30 |
| cross-format-then-seek | 30 | 30 | 15 | 0 | 0 | **0** | 6 | exclusive×30 |

- 每轮 seek 0.1–0.4 ms（max 1 ms），全程 `keptAlive` 共 **400 条**（100+150+30×5），**一次 `ao-reload` 都没有**。
- `cross-format` 的 30 次 `audioClientInit` 是 44.1k↔96k 换格式必须新开 AudioClient；15 次 `bufferAlignmentRetry` 是 Realtek 新开设备的无害对齐重试（**不等于设备重开、不等于听感故障**，见 `AGENTS.md` 指标口径）。6 条 under-run 紧跟在 `AO: [wasapi] 96000Hz …` 新 AO 报告之后，属换格式瞬态，无 fallback。
- gapless 反向证据：同格式 gapless 30/30 `preloaded && switched`，`audioClientInit = 0`、`aoInstances = 0` ⇒ 不重建 AO。

## 四、M3-21 Seek→Pause 阶段建模（实现在 `269dc3094` / 测试 `f9ab1ed9f`）

**改动**（特性提交 `269dc3094`：`electron/hifi/mpvSession.cjs` + `src/types/hifi.ts` +167/−5；测试提交 `f9ab1ed9f` +153）：

- `OUTPUT_PHASE` 增加 `SEEK_SETTLING` / `PAUSED`；`SEEK_SETTLE_CAP_MS = 1200`、`SEEK_SETTLE_ADVANCE_SEC = 0.05`（注释明确：cap 只限定 settle 阶段最长时长，不是「跳转后 N 毫秒内不判」的时间窗）。
- `seekTo` 成功发出 seek 后进入 `SEEK_SETTLING`，三个出口先到者离开：位置 > 目标+0.05 s / `audio-out-params` 刷新 / cap 到期；`pause()` 进入 `PAUSED`，`play()` 先恢复阶段再走原有 seek(0)/unpause；**没有新增任何 arm / ao-reload**。
- `noteUnderrun`：在这两个阶段**仍计数、仍打日志**（`[HiFi] under-run while <phase> …; holding the under-run net down`，首次 + 每 5 条），但**不触发**重建/降级；`NORMAL_PLAYBACK` 的「4 条 / 600 ms」逻辑一字未改。（该行为 2026-11-25 的历史快照；此后 PAUSED/SEEK_SETTLING 日志改为 1 s 滑窗 + 30 s 限流，阈值现行口径见 [hifi-baseline.md](hifi-baseline.md) 与 [hifi-output-regression.md](hifi-output-regression.md)）
- 新增 `noteOutputParamsLost()`：输出参数由非空变空时记 `outputParamsLost`、`fallbackReason='output-params-lost'`、`fallbackScope='track'`（暂停中也不被掩盖）。

**前后对比**（190 次，旧代码 `b83a2a694` → 新代码 `d29f9b8fd`）：

| 场景 | underruns | exclusiveLost | aoRecreate | outputParamsLost | 结束 phase（旧 → 新） |
| --- | --- | --- | --- | --- | --- |
| seek-then-pause 30 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | NORMAL×30 → NORMAL×30（checkpoint: afterSeek `SEEK_SETTLING`×30、afterPause/afterHold `PAUSED`×30） |
| pause-then-seek 30 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | VERIFYING×30 → NORMAL×30（afterPause/afterSeek/afterHold 均 `PAUSED`） |
| seek-then-pause-then-resume 30 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 同上 |
| random-seek 100（对照） | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | VERIFYING×100（序列 `VERIFYING → SEEK_SETTLING → VERIFYING`，全程 exclusive） |

**已知风险**（已在 `docs/plans/hifi-output-lifecycle.md` 记录，本轮不扩）：

1. cap 到期不转 `OUTPUT_RECOVERY`、不记 `seek-stuck`——真卡死由 seek 后 1500 ms 安静窗过后的常规风暴兜住（原因会记成 `under-run-storm`）。
2. settle 窗内真故障最长被延迟 1.2 s 归因。
3. 旧路径 seek（独占关 / DSD 退共享）也会短暂出现 `SEEK_SETTLING` 阶段日志，行为不变。
4. 配置变更 / `reopenOutput` 造成的参数瞬断若恰在 NORMAL，会记一次 `output-params-lost`（噪声）。
5. `load({paused:true})` 等非 `session.pause()` 的暂停不进 `PAUSED`。

## 五、M3-17 多格式素材（`hifi-material.mjs`，提交 `7ff54653d`）

生成链：Node 合成 60 s 32f 母带（0.5 s 数字静音 → 5 s 循环：1 kHz 正弦 1 s / 静音 0.5 s / 40→18 kHz 对数扫频 2 s / 静音 0.5 s / 1 k+3 k 双音 1 s，归一到 −1.000 dBFS）→ `mpv --of=flac --audio-format=s16|s32` 编码 → 回读 STREAMINFO + `mpv --ao=null` 交叉核验。

| 文件 | 声明 | mpv 实测 | 帧数 |
| --- | --- | --- | ---: |
| format-44100-16.flac | 44100/16 | 44100 Hz s16 | 2,644,992 |
| format-44100-24.flac | 44100/24 | 44100 Hz s32 | 2,644,992 |
| format-48000-24.flac | 48000/24 | 48000 Hz s32 | 2,880,000 |
| format-88200-24.flac | 88200/24 | 88200 Hz s32 | 5,292,032 |
| format-96000-24.flac | 96000/24 | 96000 Hz s32 | 5,758,976 |
| format-192000-24.flac | 192000/24 | 192000 Hz s32 | 11,517,952 |
| gapless-a-1/-2.flac | 44100/24 | 44100 Hz s32 | 各 354,816 |
| gapless-b-1/-2.flac | 96000/24 | 96000 Hz s32 | 各 770,048 |
| cross-44100-24 / cross-96000-24 | 44.1k / 96k, 24 | s32 | 354,816 / 770,048 |
| master-*.wav（五个采样率） | 对应 /32f | float | 2.64M–11.52M 帧 |

- **无尾垫**：所有 FLAC 的 STREAMINFO 总样本数 == 源帧数（gapless 文件同样 0 帧尾垫）。
- gapless 内容衔接：a-1 尾 20 ms RMS 0.3509，a-2 头 50 ms RMS 0.3536（无静音头）。
- 确定性：两次完整重跑，同名 FLAC 的 sha256 一致。

## 六、M3-19 DSD / DoP（`hifi-dsd-material.mjs` `b83a2a694`、`hifi-dsd-probe.mjs` `d29f9b8fd`）

素材：手写最小 DSF（DSD64、2ch、2822400 Hz、blockSize 4096、0x69 idle），`dsd64-8s.dsf` 与 `dsd64-8s-b.dsf` 各 5,644,380 B；mpv 实测 `Detected file format: dsf` + `dsd_lsbf_planar` + `AO: [null] 352800Hz stereo 2ch dsd`（mpv 按字节率显示 2822400/8）。

DoP 探针三臂（DoP / PCM 对照 / 无 silence 补充），三次运行结果一致，**5/5 判据 PASS**：

| # | 判据 | 结论 |
| --- | --- | --- |
| ① | DoP 的 DSD 曲目 seek 是否走旧路径 | **是**：`seek keeps the old path (… spdif=dsd, dsdTrack=true)` → 清 `audio-spdif` → 整会话退共享，`fallbackReason=seek-misjudged`(session)，该轨落到 48000/float |
| ② | PCM 轨是否被会话级 DoP 连坐 | **否**：PCM seek 命中 `kept the output alive (stream silence)`，保持独占 |
| ③ | PCM↔DSD 切换时 exclusive/spdif 是否按曲目 | **是**：DoP 臂 DSD → `dop @ 176400` 独占；同臂 PCM 仍 44100/s16；pcm 臂 DSD → `192000/s32`、spdif 空；切回 PCM 时重新下发 `audio-spdif=dsd` |
| ④ | `--audio-stream-silence` 在 DoP 下是否生效 | 被旧路径挡在前面，DoP 的 DSD seek 轮不到 kept-alive；同一 DSD 在 `dsdMode=pcm` 下 seek 命中 kept-alive |
| ⑤ | 设备不支持 DoP 的降级 | 本机支持 DoP，硬件分支未触发；补充臂实测降级路径：先 `a DSD track keeps the old seek behaviour`（`dop-unsupported`/track），随后风暴把会话判到共享（`under-run-storm`/session，后写覆盖先写，两条日志都在），**不会静音** |

限制：只覆盖 DSD64 / 2ch / 8 s；DSD128/256、多声道、DFF 未覆盖；`muted:true` 只看输出路径。

## 七、M3-20 bit-perfect 数值验证（`hifi-bitperfect.mjs` `e95a5cad9`，202.5 s，`allGreen=true`）

**第 1 层 参数审计：30/30 全绿** —— 直接调 `buildMpvArgs` 造独占 argv：`--ao=wasapi` 唯一、`--audio-exclusive=yes`、无非空 `--af`、`--volume=100` 且无其它音量项、无 `--audio-samplerate` / `--audio-format`、`--audio-channels=auto` + `--audio-normalize-downmix=no`、silence 开关只影响 `--audio-stream-silence`；并核对 `mpvSession.cjs` 四处守卫（软件音量默认关、布尔归一、`volumeFor` 恒 100、`exclusiveVolumeFor` 不折端点音量）。

**第 2 层 PCM 一致性：22 素材 / 35 段全绿**

- `silence=yes` 与 `silence=no` 同一段解码块**逐字节一致**（35 段，0 不一致字节）。
- WAV 源 10/10 与源逐样本 match（16/32f 原样；24bit 为 s32 容器左对齐移位、低 8 位全 0）。
- FLAC 12/12 全曲导出还原源位深后与 STREAMINFO MD5 一致。
- 确定性：35 段 `silence=no` 重复导出 sha256 相同。

**方法学偏差（重要）**：`--ao=pcm` 是 untimed AO，`--audio-stream-silence=yes` 时欠载静音填充会以磁盘速度**无界写入**（同一 6 s 音频实测写出 0.8–11.6 GB，位置/大小随机；`--audio-buffer`、`--cache=no`、`--demuxer-thread=no`、`--ao-pcm-waveheader=no` 都约束不住）。因此「两份 raw 整文件逐字节相等」在这个 AO 上不可满足；改为在 `silence=yes` 导出里流式搜出同一解码块再逐字节比对（共写/扫 173.7 GB 填充，真实块全部 byte-exact）。

**第 3 层 WASAPI 回环：本机不可用**（`mpv --audio-device=help` 只有 auto / Realtek / openal，无 loopback；ffmpeg 不在 PATH）。

## 八、这套验证证明了什么、没证明什么

**证明了**：产线独占参数集里没有软件增益/滤波/重采样/混音；`--audio-stream-silence` 不改变解码样本；PCM 源导出逐位一致；7 类场景 300 次迭代没有一次把输出判定为共享、没有一次主动拆 AO；同一格式 gapless 不重建 AO；M3-21 的新阶段真实存在且没有破坏主路径。

**没证明**：真实 WASAPI 独占设备侧（端点音量、驱动重采样、DAC 内部）没动样本；人工听感（刺啦、爆音、首个瞬态）；USB DAC / 蓝牙 / 音频设备热切换；长播 > 20 分钟；DSD128/256 与多声道。

## 九、明天人工验收清单（用户）

1. **正常播放（未静音）**：拖进度条 20 次以上——还有没有那声刺啦？与 11-25 夜间基线相比如何。
2. **24/96 与 24/192 FLAC**：拖进度条、切歌、跨采样率切歌，确认徽标显示与听感。
3. **暂停 / 恢复**：播放中暂停 5 s、30 s、2 分钟后恢复；暂停状态下拖进度条再恢复。
4. **连续快速拖动**：一次拖 10 下松手，确认从头放、无卡死、无掉共享（任务栏徽标 / 设置页「本次会话」状态）。
5. **USB DAC（若有）**：插拔、切换默认设备、独占占用被别的程序抢走时是否诚实降级。
6. **DSD 曲目（若有）**：DSD 在 DoP 与 PCM 两种设置下的 seek 行为（预期 DoP 会退共享、不静音）。
7. **长播 30 分钟以上**：确认内存/句柄无异常增长（设置 → 存储页）。

发现问题请记下：时间点、歌、操作、日志里 `[HiFi]` 行，以及设置里「定位时重建独占」与 DSD 两项的开/关状态。

## 十、复跑命令

```bash
# 全部需要独占声卡；脚本自己会拿 .runtime/hifi-probe/verify/audio.lock
node dev/perf/app/hifi-output-matrix.mjs                       # M3-16 全量
node dev/perf/app/hifi-output-matrix.mjs --only=random-seek    # 单场景
node dev/perf/app/hifi-material.mjs                            # M3-17 素材
node dev/perf/app/hifi-dsd-material.mjs                        # M3-19 素材
node dev/perf/app/hifi-dsd-probe.mjs                           # M3-19 探针
node dev/perf/app/hifi-bitperfect.mjs --audit-only             # M3-20 只跑参数审计
node dev/perf/app/hifi-bitperfect.mjs                          # M3-20 全量（会写/扫大量临时数据）
```

## 十一、本轮提交

| hash | 内容 |
| --- | --- |
| `35427da71` | 根 `README.md` 面向 GitHub 重写（HiFi 专章 + 数据出处） |
| `269dc3094` / `f9ab1ed9f` | M3-21 `SEEK_SETTLING` / `PAUSED` 阶段与 4 条单测 |
| `7deb560e2` / `0a39ed09e` | M3-16 矩阵探针 + `--tag` 与阶段序列观测 |
| `7ff54653d` | M3-17 多格式素材生成器 |
| `b83a2a694` / `d29f9b8fd` | M3-19 DSF 素材 + DoP 探针 |
| `e95a5cad9` | M3-20 bit-perfect 数值验证 |
| `3cbf3b01d` | 合并 `feat/hifi-output-verify` 到 `main` |

门禁（本报告合并后、上游第九批合入前）：`tsc --noEmit` exit 0；`vitest run test/unit/electron test/unit/hifi`（**子集门**）→ 91 文件通过 / 1 跳过、**1,389 通过 / 20 跳过（1,409）**；`dedicatus` 新问题 0（基线 38）。

## 十二、合并后只读审查（2026-11-26 早晨，审查 HEAD `dd98ec3e4`）

结论：**P1 0 处，代码可放行**；两处 P2 均为文档口径（已在本次提交订正），八处 P3 如下，保留待下次 `feat/hifi-*` 一并处理：

| # | 位置 | 问题 | 处理 |
| --- | --- | --- | --- |
| 1 | `electron/hifi/mpvSession.cjs:2325`/`:2328` | `stop()` 先 `armExclusiveOutput` 再 `setOutputPhase(NORMAL)`，重开设备的参数瞬断可能被记一次 `output-params-lost`（纯诊断口径，不动音频） | 记入 risk4 同族，下次加阶段门 |
| 2 | `mpvSession.cjs:926`/`:967`、`:1109`/`:934`/`:1406` | `phaseGeneration` 恒等于 `trackGeneration`，代次检查恒真（真正生效的是阶段门与 `restartGeneration`） | 下次删除死代次或重新定义 |
| 3 | `mpvSession.cjs:2178` | `pause()` 在 `!hasOutput()` 时早退，不进 `PAUSED`（与 `load({paused:true})` 同族，报告 risk5 未列此处） | 下次评估是否需要 `PAUSED` 只作为诊断标记 |
| 4 | `mpvSession.cjs` settle/phaseAdvance 定时器 | 未 `unref()`（其它定时器有） | 下次顺手补 |
| 5 | `mpvSession.cjs:2156-2166` | `play()` 先 `resumeFromPaused()` 再判 stale，本次 play 作废时相位已恢复（无害） | 下次理顺顺序 |
| 6 | `test/unit/electron/hifiMpvSession.test.ts` | M3-21 未覆盖 stop/configure/reopenOutput 误记、pause 无输出、rebuild–pause 竞态 | 下次补用例 |
| 7 | `src/stores/useLibraryWallLookStore.ts:136-138`、`hifiMpvSession.test.ts:3018` | 格式化残留 | 下次 lint 顺手 |
| 8 | `test/unit/i18n/literalKeys.test.ts` | 只认单引号、不剥注释、`defaultValue` 检测遇首个 `)` 截止、只查 zh-CN | 下次扩展扫描 |

已确认安全：五个探针脚本只写 `repo/.runtime/hifi-probe`（无用户目录写、无仓外删除）；五笔上游移植未发现 P1/P2 缺陷；工作区干净。
