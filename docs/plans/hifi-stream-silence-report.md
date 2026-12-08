# 输出不中断（stream silence）：程序侧实验报告

日期：2026-11-25 深夜
基线：`main` = `3a8284a0c`（M3-14 生命周期 + M3-15 输出不中断已合并）
相关文档：`docs/plans/hifi-seek-pause-report.md`、`docs/plans/hifi-output-lifecycle.md`、`docs/plans/hifi-stream-silence.md`、`docs/plans/hifi-baseline.md`

---

## 一、一句话结论

**`--audio-stream-silence=yes` + 「拖动后不重建、保持同一个输出」两条同时成立时，曲内拖动不再拆掉 WASAPI 独占设备**：10 次拖动设备重开 0 次、掉共享 0 次、under-run 0 条、全程 `exclusive / 44100 Hz s16`。
单开参数没有用（D 臂仍 10/10 掉共享），单开重建则每次拖都刺啦（A 臂 10/10 重开）。**必须成对**。

---

## 二、这一轮改了什么

| 提交 | 内容 |
| --- | --- |
| M3-14 三笔（`420373179` / `f55e21091` / `918beb203`，合并 `2c4905c1b`） | 输出生命周期：四维状态（requested / available / mode / fallbackReason+scope）、`trackGeneration` 与阶段、`outputRecovery` 有限重试策略 |
| `2c40dac6d` / `2f1f285b1` / `81e5dd01e`（分支 `feat/hifi-stream-silence`） | `--audio-stream-silence=yes` 默认开；seek 后「输出还活着」就跳过重建；配置全链路贯通（IPC 校验、类型、store、桥接、存储键）；计划文档 |
| `8e7f2ee6a` | 审计出的 P1 真回归：同格式 gapless 切歌后阶段卡在 `TRACK_SWITCHING`，导致 under-run 安全网整首失效 |
| `3a8284a0c` | 路线图记录（M3-15 落地、P1 修复、审计四条入档） |

用户侧可见的变化只有两处：

1. 拖动进度条后，如果原来那条独占输出还活着，就不再「拆掉→重开」（过去那声刺啦的来源）。
2. 同格式自动连播（gapless）之后，under-run 风暴的判定恢复正常（过去从第二首起安全网是哑的）。

---

## 三、实验方法

- 探针直接驱动**生产代码** `electron/hifi/mpvSession.cjs`（不是另写一套实现），真机 mpv、真 WASAPI 独占、`muted: true`（不打扰）、`softwareVolume: false`。
- 新代码 checkout：`D:\Code Env\Dev\folia-lite`（`main`）；旧代码 checkout：`D:\Code Env\Dev\folia-lite-base`（`git worktree` 在 `2c4905c1b`，M3-14 之后、stream silence 之前）。
- 每臂场景：**10 次曲内拖动**（目标位置 8–20 s 轮换，每次拖后观察 1.4 s）→ **5 次暂停 5 s 再恢复** → **2 次暂停 60 s 再恢复**。
- 四个指标：
  - `deviceReinit`：拖动后出现 `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 的次数。这是 mpv 重新初始化 WASAPI 时的对齐重试，**出现即说明设备被关掉又打开了一次** —— 也就是那声刺啦。
  - `sharedSwitch`：日志出现 `switching this session to shared output` 的次数（掉共享）。
  - `underruns`：mpv 报 `Under-run` 的条数。
  - `keptAlive`：新代码「seek kept the output alive (stream silence)」的次数（表示这次拖动根本没动输出）。
  - 另有 `advanceMs`：拖动/恢复之后，位置再次开始前进的耗时（体感延迟的代理指标）。
- 原始数据：`.runtime/hifi-probe/silence-ab-{A,B,C,D,E}-*.json`、`soak-seeks-*.json`、`pause-hold-*.json`；脚本 `stream-silence-verify.cjs`、`soak-seeks.cjs`、`pause-hold-probe.cjs`。

四臂定义：

| 臂 | 代码 | 「定位时重建独占」 | stream silence |
| --- | --- | --- | --- |
| A | 旧（无 silence） | 开 | 不支持（等于关） |
| B | 旧 | 关（当时的默认） | 不支持（等于关） |
| C | 新 | 开 | 开 |
| D | 新 | 关 | 开 |

---

## 四、数据

### 4.1 曲内拖动（10 次）

| 臂 | 设备重开 | 掉共享 | under-run | keptAlive | 重建次数 | 拖动后恢复 | 结束后独占 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A 旧 + 重建开 | **10/10** | 0 | 0 | 0 | 10 | 461 ms | 10/10 |
| B 旧 + 默认（重建关） | 0 | **10/10** | 0 | 0 | 0 | 518 ms | 0/10 |
| C 新 + 重建开 + silence | **0** | **0** | **0** | 10 | 0 | 515 ms | **10/10** |
| D 新 + 只开 silence | 0 | **10/10** | 0 | 0 | 0 | 594 ms | 0/10 |

读法：A 是「过去的刺啦」的精确复刻（每次拖都重开设备，但独占保住）；B 是「当时默认」的精确复刻（安静，但每拖一次就永久掉共享）；**C 两项代价都没付**；D 证明参数本身救不了掉共享。

### 4.2 暂停与恢复

| 臂 | 暂停 5 s（5 次） | 暂停 60 s（2 次） |
| --- | --- | --- |
| A | 0 重开 / 0 掉共享 / 0 under-run，恢复 259 ms，5/5 独占 | 0 / 0 / 0，恢复 312 ms，2/2 独占 |
| B | 同上（259 ms，5/5） | 同上（306 ms，2/2） |
| C | **1/5 掉共享**（原因 `under-run-storm`），其余 0 重开 0 under-run，恢复 309 ms，4/5 独占 | 0 / 0 / 0，恢复 387 ms，2/2 独占 |
| D | 0 / 0 / 0，恢复 417 ms，5/5 独占 | 0 / 0 / 0，恢复 257 ms，2/2 独占 |

C 臂那 1 次掉共享，是**我们自己的 under-run 安全网**在「刚拖完马上暂停」这种连击下触发的（日志原因明确记为 `under-run-storm`，不是设备自己关的）。这是本轮方案没有覆盖的残余，见第五节。

### 4.3 长播与「边播边拖」

| 场景 | 时长 | 设备重开 | 掉共享 | under-run | 结束状态 |
| --- | --- | --- | --- | --- | --- |
| 纯连播 soak（循环同一文件） | 1,200 s | 0 | 0 | 0 | `exclusive / wasapi / NORMAL_PLAYBACK` |
| 边播边拖 soak（每 30 s 拖一次，共 10 次） | 300 s | 1（**只在首次初始化**，10 个拖动窗口内均为 0） | 0 | 0 | `exclusive / wasapi`，10 次拖动全部 `keptAlive` |

两条 soak 每 30 s 采样一次，采样点全部满足：`exclusive = true`、`outputMode = exclusive`、`currentAo = wasapi`、`hasOutParams = true`、`phase = NORMAL_PLAYBACK`、`fallbackReason = none`。

### 4.4 暂停期间设备占用

同一首歌播放中 → 暂停，在 0.8 s / 4.8 s / 14.8 s 采样：

| 配置 | 暂停中 `exclusive` | 暂停中 AO | 暂停中 `audio-out-params` |
| --- | --- | --- | --- |
| 旧（无 silence） | true | wasapi | 仍在（44100 / s16 / stereo） |
| 新（silence） | true | wasapi | 仍在（44100 / s16 / stereo） |

结论：**开着 stream silence 不会额外多占设备**——暂停时独占设备本来就被我们占着，行为一致。代价是「暂停时别的程序也用不了这块声卡」，这与本参数无关，是这个独占模式的固有属性。

---

## 五、残余问题（诚实清单）

1. **「刚拖完立刻暂停」偶发掉共享**：C 臂 1/5 触发 `under-run-storm` 降级。机制是拖动重建/暂停两个瞬态叠在一起，安全网判断「输出真的跟不上」。**这不是设备拆建，也不刺啦**，只是掉到共享（下一首回来）。要根治需要把「暂停态」纳入输出阶段模型（M3-14 审计里记的四条遗留之一），属于改时机，按 `AGENTS.md` 要先拍板。
2. **参数在 mpv 启动时固定**：`--audio-stream-silence=yes` 是命令行参数，运行期改「输出不中断」开关只影响「要不要跳过重建」这条判断，参数本身要重启 mpv（切歌不会重启，重启应用会）。已写进计划文档。
3. **只有同时开「定位时重建独占」才有意义**：那是本方案的另一半。关掉它，行为回到 B 臂（安静但掉共享）。
4. **测试素材单一**：44.1 kHz / 16 bit WAV，未覆盖 48 kHz、高码率 FLAC、DSD、USB DAC 热插拔、蓝牙。这些正是用户自行试播要覆盖的部分。
5. **曲末偶发 `flac: invalid sync code` 后紧跟 gapless 切歌**：这是曲末读尾帧的既有现象，与本次改动无关，也不产生刺啦。

---

## 六、用户自行试播的方法

设置 → 输出 →「定位时重建独占」（`folia_hifi_seek_rebuild`）：

- **开**：拖动进度条应该**不刺啦、徽标保持金色/直连**，且之后继续拖仍然直连（C 臂行为）。
- **关**：拖动应该**安静但掉共享**（徽标转灰/混音族），下一首才回直连（B 臂行为）。

建议顺序：先开着重放同一段 3–5 次拖动（听有没有刺啦、看徽标有没有掉），再关掉重复一次做对照。若开着时仍掉共享，请记下当时是否「刚拖完就暂停/切歌」，那是第 1 条残余。

---

## 七、复跑命令

```powershell
# 起探针（需要真机 mpv，会占用独占设备）
cd 'D:\Code Env\Dev\folia-lite'
$node = '.runtime\node\node.exe'

# A 臂：旧代码 + 重建开
$env:FOLIA_PROBE_ROOT='D:\Code Env\Dev\folia-lite-base'; $env:FOLIA_PROBE_SEEK_REBUILD='1'; $env:FOLIA_PROBE_STREAM_SILENCE='0'; $env:FOLIA_PROBE_LABEL='A-base-seek'
& $node .runtime/hifi-probe/stream-silence-verify.cjs

# C 臂：新代码 + 重建开 + silence
$env:FOLIA_PROBE_ROOT='D:\Code Env\Dev\folia-lite'; $env:FOLIA_PROBE_SEEK_REBUILD='1'; $env:FOLIA_PROBE_STREAM_SILENCE='1'; $env:FOLIA_PROBE_LABEL='C-new-seek-silence'
& $node .runtime/hifi-probe/stream-silence-verify.cjs

# 边播边拖 soak（300 s）
$env:FOLIA_PROBE_SOAK_SEC='300'; $env:FOLIA_PROBE_SEEK_EVERY_SEC='30'
& $node .runtime/hifi-probe/soak-seeks.cjs
```

旧代码 checkout 用 `git worktree add --detach D:\Code Env\Dev\folia-lite-base 2c4905c1b` 创建；用完删 worktree 前先 `rmdir` 掉它的 `node_modules`、`.runtime` 两条 junction（都指向主仓库）。
