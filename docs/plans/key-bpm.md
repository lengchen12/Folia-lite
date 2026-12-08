# 每首曲的 BPM 与调性（Camelot）—— 第一版

> 2026-12-03。目标：元数据工作台里能显示每首歌的 **BPM** 与 **调性（Camelot 记法，如 8A / 8B）**。约束来自 `AGENTS.md`：纯本地、零出网、不引新依赖。本机没有 BASS、没有 tensorflow，也不允许引入——所以这条链路全部用仓库里已有的自写信号处理能力实现：16 kHz 单声道 PCM → 短时能量/自相关出 BPM；FFT → 12 音级 chroma → Krumhansl-Schmuckler 出调性。

## 一、文件与接口

| 文件 | 作用 |
|---|---|
| `src/utils/analysis/tempoDetect.ts` | `detectTempo(samples: Float32Array, sampleRate = 16000, options?: { minSeconds?: number }): { bpm: number; confidence: number } \| null` |
| `src/utils/analysis/keyDetect.ts` | `detectKey(samples: Float32Array, sampleRate = 16000, options?: { minSeconds?: number }): { key: string; camelot: string; confidence: number } \| null` |
| `src/services/analysis/keyBpmAnalysis.ts` | 每首歌的结果缓存 + 取 PCM + 批量入口（`readKeyBpmCache` / `analyzeSongKeyBpm` / `analyzeMissingKeyBpm`） |
| `test/unit/analysis/tempoDetect.test.ts` | 合成音频单测：120 BPM kick、90 BPM kick、太短返回 null、静音返回 null、持续长音返回 null |
| `test/unit/analysis/keyDetect.test.ts` | 合成音频单测：C 大调三和弦进行 → `C major` / `8B`、太短 null、静音 null |
| `dev/align/key-bpm-probe.mjs` | 离线探针：对指定文件夹里的一批真实歌跑两个检测器，打印表格并写 JSON |

两个检测器都是**纯函数**（无 import、不碰 UI/状态/文件），输入 16 kHz 单声道 `Float32Array`，样本短于 30 s（调性 20 s）直接返回 `null`。它们**不做**音频解码：解码与重采样交给现有链路（见第四节）。

## 二、BPM：算法与参数（`tempoDetect.ts`）

1. **40 ms 帧 / 10 ms hop 的短时 RMS**，同时算整段 RMS 与帧 RMS 相对动态范围。
2. 三道「不猜」门：
   - 整段 RMS < `1e-4` → 静音，`null`；
   - 动态范围 `(max−min)/max` < `0.005` → 平稳长音（drone / test tone / 持续弦乐），`null`；
   - 起音对数跳变（正向差分）均值 < `0.004` → 没有可辨识的起音，`null`。
3. **起音包络**：`log(rms+1e-7)` 的**正向**差分（一次起音是电平跳上去，衰减是慢慢掉），再做半径 25 帧（0.25 s）的滑窗去趋势，压掉整首歌的响度起伏。
4. **自相关**：在 lag 区间 `[60/200/0.01, 60/60/0.01]` = `[30, 100]` 帧（对应 200–60 BPM）上算归一化自相关（`ac[lag]/ac[0]`，重叠长度校正）。
5. **候选与半拍/双拍裁决**：最强 lag 记 `L`，候选取 `{L, 2L, L/2}`（落在区间内才取）；抛物线插值细化峰值与 lag；候选里 bpm 越界的（区间端点插值会推出 200/60）先剔除，避免「正好 200 BPM 处被推成 200.9 而返回 null」。强候选 ≥ 最强 × `0.9` 视为并列；并列里有 110–130 BPM 的取最接近 120 的，否则取最强的。
6. **置信度**：`confidence = clamp01(peak) × (0.35 + 0.65 × contrast)`，其中 `peak` 是选中归一化自相关峰，`contrast = (peak − runnerUp) / peak`，`runnerUp` 是与选中峰**非八度关系**的最强峰（±12% 视为同一个峰的两肩）。`peak < 0.005` 返回 `null`。
7. 输出 BPM 保留 1 位小数，落在 `[60, 200]`（端点 ±1 的宽容只在内部插值时用）。

参数都在文件头常量区：`FRAME_SECONDS=0.04`、`HOP_SECONDS=0.01`、`MIN_BPM=60`、`MAX_BPM=200`、`PREFERRED_BPM=120`、`PREFERRED_LOW=110`、`PREFERRED_HIGH=130`、`OCTAVE_TIE_RATIO=0.9`、`DETREND_RADIUS=25`、`MIN_RMS=1e-4`、`MIN_DYNAMIC_RANGE=0.005`、`MIN_ONSET_CONTRAST=0.004`、`MIN_PEAK=0.005`。

## 三、调性：算法与参数（`keyDetect.ts`）

1. **分帧 FFT**：16384 点（16 kHz 下 1.02 s）/ hop 8192（0.512 s），Hann 窗，原地基 2 radix-2 FFT（twiddle/位反转表懒建，帧间复用）。
2. **频谱峰 → 音级**：取 55–2000 Hz 内的**局部极大**（幅度 > 本帧最强峰的 2%），按 `f = 440·2^((n−69)/12)` 反查 MIDI，四舍五入到最近音级；每个峰用三角权重 `mag² × max(0, 1 − 2|deviation|)` 累加进 12 音级 chroma（离音级越远权重越小）。
3. **逐帧归一化与加权**：每帧 chroma 做 L2 归一化后按帧 RMS 加权累加；帧 RMS 低于 `max(1e-4, 中位数 × 0.3)` 的帧丢掉（安静段/前奏不参与）。
4. **Krumhansl-Schmuckler**：总 chroma L2 归一化后，对 24 个「根音 × 大/小调」旋转轮廓算 Pearson 相关，取最高者。轮廓：
   - 大调 `[6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]`
   - 小调 `[6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]`
5. **置信度** = 最高相关 − 次高相关（round 3 位）。两个调性接近时（关系大小调、同主音、五度邻居）会自然变小。
6. **等音归一**：全部用降号拼写做名字（C#/Db 同一调），Camelot 表只按音级 + 大/小调查。

### Camelot 表（手写完整，等音归一后）

| 大调 | Camelot | 小调 | Camelot |
|---|---|---|---|
| C | 8B | A | 8A |
| Db | 3B | Bb | 3A |
| D | 10B | B | 10A |
| Eb | 5B | C | 5A |
| E | 12B | C# | 12A |
| F | 7B | D | 7A |
| F# | 2B | Eb | 2A |
| G | 9B | E | 9A |
| Ab | 4B | F | 4A |
| A | 11B | F# | 11A |
| Bb | 6B | G | 6A |
| B | 1B | G# | 1A |

Camelot 规律（供核对）：大调在同字母的 B 列，小调在 A 列；相邻数字（含 12↔1）表示五度关系，同数字的大/小调是关系大小调。

## 四、每首曲的缓存与取 PCM 的路径（`keyBpmAnalysis.ts`）

**存储**：`localStorage` 键 `key_bpm_cache_v1`（经 `src/stores/storagePrimitives.ts` 的 `getStoredJson`/`setStoredJson`，不直接碰 `localStorage`）；已在 `dev/dedicatus/storageKeys.mjs` 登记 `'web:key_bpm_cache_v1'`。形状：

```ts
type KeyBpmRecord = {
  bpm: number | null;
  key: string | null;          // 例如 'C major'
  camelot: string | null;      // 例如 '8B'
  bpmConfidence: number | null;
  keyConfidence: number | null;
  analyzedAt: number;          // epoch ms
};
type KeyBpmCache = Record<string, KeyBpmRecord>; // 键：本地歌 local:<id>；SongResult 用播放分析键 <songKey>[@<representationId>]
```

**语义**：

- 解码成功但两个检测器都返回 null → **也写一条全 null 的记录**（`analyzedAt` 有值），避免每次打开都重算；
- 取不到字节 / 解码失败 → 返回 `null` 且**不写缓存**，下次重试；
- `analyzeSongKeyBpm(song, { force: true })` 强制重算；`force` 默认 false，缓存命中直接返回。

**取 PCM**：沿用现有链路，不新增解码器：

- `LocalSong` → `getLocalSongArrayBuffer(song)`（`src/services/localMusicService.ts`）→ `decodeAtRate(bytes, 16000)`；
- `SongResult` → `getPlaybackAnalysisTarget(song)` 拿 `{ key, representation }` → `readLocalTrackBytes(song, { representation })` → `loadTrackBytes`/`decodeTrackAtRate`（`src/services/analysis/trackBytes.ts`）；
- 最终 `toMidSide(buffer).mid` 得到 16 kHz 单声道 `Float32Array`。

**批量入口**（供 UI 调，不要做成自动全库扫描）：

```ts
readKeyBpmCache(): KeyBpmCache
clearKeyBpmCache(): void
findSongsMissingKeyBpm(): Promise<LocalSong[]>
analyzeSongKeyBpm(song: LocalSong | SongResult, options?: { force?: boolean }): Promise<KeyBpmRecord | null>
analyzeMissingKeyBpm(limit = 20, onProgress?: (done: number, total: number) => void): Promise<{ song: LocalSong; record: KeyBpmRecord }[]>
```

- `analyzeMissingKeyBpm` 只处理**还没有缓存记录**的本地歌，最多 `limit` 首；内部每个检测器同步跑在渲染层，歌与歌之间 `setTimeout(0)` 让出主线程。
- 建议 UI：按钮触发一次 `analyzeMissingKeyBpm(20, …)`，进度条听 `onProgress`；不要一次全库跑（4 分钟的歌解码 + 分析约 0.7–1 s/首，全库上千首会是几分钟的主线程占用）。
- 展示门槛（经验值，可按产品口味调）：`bpmConfidence ≥ 0.3` 正常显示；`0.1–0.3` 灰显/加「估」；`< 0.1` 只显示数字并明确标「不可信」。调性同理：`keyConfidence ≥ 0.2` 正常，`< 0.05` 标不可信。

## 五、实测读数

### 合成用例（单测断言）

| 输入 | 期望 | 实测 |
|---|---|---|
| 32 s、120 BPM kick（每拍 60 Hz 衰减正弦）+ 噪声 | 118–122 | 通过（`tempoDetect.test.ts`） |
| 32 s、90 BPM kick + 噪声 | 88–92 | 通过 |
| 32 s 全零 / 10 s 样本 | `null` | 通过 |
| 32 s 440 Hz 稳态正弦 | `null`（不当作节拍） | 通过 |
| 30 s C-E-G / F-A-C / G-B-D 正弦进行 | `C major` / `8B` | 通过 |
| 10 s 样本 / 30 s 全零 | `null` | 通过 |

`--from-json` 合成样张（`.tmp/make-pcm-json.mjs` 生成）实测：`120.0 BPM`（conf 1.00）、`89.8 BPM`（conf 0.75）、C 大调进行 `C major / 8B`（conf 0.20）；10 s 与 30 s 静音都返回 null。纯 kick 的音级能量分布没有调性含义，会得到 `Bb minor`（conf 0.04）——这是**预期**的「不可信」，不是 bug。

### 真实歌曲（`dev/align/key-bpm-probe.mjs`，`D:\音乐\歌曲` 前 20 首，2026-12-03）

| # | 文件 | BPM | bpmConf | 调性 | Camelot | keyConf |
|---|---|---|---|---|---|---|
| 1 | 阿冗 - 你的答案 | 88.1 | 0.20 | Eb major | 5B | 0.19 |
| 2 | 阿桑 - 一直很安静 | 73.6 | 0.07 | Bb major | 6B | 0.31 |
| 3 | 安琥 - 天使的翅膀 | 74.0 | 0.18 | D major | 10B | 0.10 |
| 4 | 柏松 - 世间美好与你环环相扣 | 69.3 | 0.09 | E major | 12B | 0.07 |
| 5 | 蔡健雅 - 红色高跟鞋 | 176.9 | 0.23 | D major | 10B | 0.04 |
| 6 | 蔡琴 - 渡口 | 63.9 | 0.10 | G# minor | 1A | 0.02 |
| 7 | 蔡依林 - 倒带 | 129.9 | 0.31 | C major | 8B | 0.03 |
| 8 | 蔡依林 - 日不落 | 127.9 | 0.31 | Bb minor | 3A | 0.13 |
| 9 | 曹丁 - 保卫黄河 | 75.9 | 0.19 | G major | 9B | 0.03 |
| 10 | 岑宁儿 - 追光者 | 143.5 | 0.07 | B major | 1B | 0.28 |
| 11 | 陈冠蒲 - 太多 | 100.8 | 0.04 | Bb major | 6B | 0.00 |
| 12 | 陈慧娴 - 孤单背影 | 98.1 | 0.15 | D minor | 7A | 0.08 |
| 13 | 陈慧娴 - 千千阙歌 | 67.9 | 0.15 | G# minor | 1A | 0.03 |
| 14 | 陈慧娴 - 人生何处不相逢 | 60.0 | 0.02 | Bb major | 6B | 0.07 |
| 15 | 陈淑桦 - 梦醒时分 | 137.3 | 0.14 | Ab major | 4B | 0.09 |
| 16 | 陈一发儿 - 童话镇 | 70.6 | 0.06 | A minor | 8A | 0.20 |
| 17 | 陈奕迅 - 今天等我来 | 166.4 | 0.11 | E major | 12B | 0.12 |
| 18 | 陈奕迅 - 与我常在 | 81.2 | 0.14 | E major | 12B | 0.06 |
| 19 | 陈奕迅 - 八里公路 | 62.5 | 0.10 | A major | 11B | 0.08 |
| 20 | 陈奕迅 - 开不了心 | 129.0 | 0.09 | Bb major | 6B | 0.07 |

耗时 0.7–2.2 s/首（含整轨解码到 16 kHz），20/20 都出了结果。完整 JSON 在 `data/artifacts/key-bpm/report.json`（已忽略，不入库）。

读数解读：**BPM 大多落在 60–130，慢歌（红心高跟鞋、追光者、梦醒时分）有双倍嫌疑**——八分音符/切分的自相关峰可能比拍点更强，这是自相关法+「110–130 优先」规则的固有歧义。真实调性没有人工标注可对照，只能从听感抽检；`keyConf` 普遍 < 0.31，说明混音里根音/五度饱和、转位与离调音会稀释相关性，**置信度本身就是最重要的输出**。

## 六、已知不准的场景（写进代码注释，也写在这里）

- **强节奏电子乐**：四拍底鼓 + 八分音符 hi-hat 会让自相关在 lag 的一半处同样强，BPM 容易判成 2×；drop 段落与半速段落混在一首里时更明显。
- **慢歌 / 抒情歌**：同上反向——八分音符伴奏比拍点更规整时，可能判成双倍（本批 5、10、15、17 号疑似）。
- **自由速度（rubato）、现场版、无节拍 intro 很长的歌**：整曲一个 BPM 不成立，置信度会低，数值仅作参考。
- **无调性 / 吟唱 / 纯节奏 / 纯打击乐**：chroma 没有调性含义，会给出低置信度的随机调（合成 kick 实例：`Bb minor` conf 0.04）。
- **强混响、失真吉他、bass 很重的混音**：chroma 被根音/五度拉平，调性容易判成关系大小调或五度邻居；置信度会掉。
- **变调歌 / 转调**：全曲只算一个调，转调后会落在占比更大的那一段。
- **采样率/解码**：统一解码到 16 kHz 单声道，丢掉高频泛音与立体声信息；对调性有轻微影响（低频基音保留，泛音折叠减少）。`decodeAudioData` 对损坏文件会失败，此时不写缓存、重试。
- **时长**：BPM 至少 30 s、调性至少 20 s 才出结果；短样本 / 静音返回 `null` 而不是 0。

## 七、离线探针

```bash
# 默认：D:\音乐\歌曲 前 20 首，结果写 data/artifacts/key-bpm/report.json
node dev/align/key-bpm-probe.mjs
node dev/align/key-bpm-probe.mjs --dir "D:\音乐\歌曲\蔡琴" --limit 3
node dev/align/key-bpm-probe.mjs --limit 1 --debug   # 打印第一首的包络/自相关诊断值
node dev/align/key-bpm-probe.mjs --from-json data/artifacts/key-bpm/from-json-sample.json
```

- 真跑版会**先探测** `127.0.0.1:9222` 与 `data/dev`（开发实例的 userData，config.json / session 在两分钟内被写过就认为可能在跑）：被占用就打印提示退出，不抢用户实例；`--force` 可以强行用探针自己的独立 profile 继续。
- 真跑版自己起 vite dev（3301 起找空闲端口）与一个 Electron（`--remote-debugging-port=<--cdp>`，默认 9222；userData 在 `data/artifacts/key-bpm/app/profile`），用 Playwright CDP 在渲染层 `import('/src/utils/analysis/*.ts')`，音频字节由探针自己的只读 HTTP 服务（随机端口，只服务本次选中的歌）喂进去，再用 `OfflineAudioContext.decodeAudioData` 解码到 16 kHz。
- 产物：`data/artifacts/key-bpm/report.json`（`--from-json` 时默认 `report-from-json.json`），字段 `file/relativePath/durationSeconds/bpm/bpmConfidence/key/camelot/keyConfidence/error`，另有 `count/failed/source/dir/sampleRate`。
- `--from-json` 用 `tsc` 把两个检测器编成 ESM 到 `data/artifacts/key-bpm/compiled`，在 Node 里直接 import，**不需要 Electron**。JSON 形状：`{ "version": 1, "sampleRate": 16000, "songs": [{ "name": "...", "pcmFloat32Base64": "<16 kHz 单声道 Float32 小端 base64>" }] }`。
- 探针的 Electron/`tsc`/vite 都来自已装的 devDependencies，**没有新增依赖**；`data/**` 已由 `.gitignore` 忽略。

## 八、不做 / 后续

- 不写音乐文件标签（`AGENTS.md` 硬约束），结果只进应用内缓存；将来要导出成文件另开计划。
- 不做自动全库扫描：批量入口只在用户触发时跑，`limit` 默认 20。
- 不引依赖、不下载模型：BASS / tensorflow / Beat This 一律不用；`vocalActivity` 的 RMS 包络只在 BPM 这条线上借了同一种帧/跳概念，没被改动。
- 半拍/双拍与调性歧义没有「标准答案」：后续若要更准，方向是**多假设打分**（把 1/2×、2/3×、3/2× 的梳状能量一起评）与**和声感知的 chroma 加权**（bass 单独一路、抑制五度饱和），不是加模型。
- 元数据工作台的 UI 由人接：接口在第四节，先只做「按钮 + 进度 + 三档置信度显示」即可。

## 九、门禁（2026-12-03 实测）

- `node node_modules/typescript/bin/tsc --noEmit` → exit 0
- `node node_modules/vitest/vitest.mjs run test/unit/analysis` → 22 files / 221 tests passed
- `node dev/dedicatus/cli.mjs` → 新问题 0 条（error 0），基线内 37 条
- `node tools/check-offline.mjs` → 合计 0 处，0 个文件

## 十、UI 接线（2026-12-03 深夜）

元数据工作台 → 总览：

| 位置 | 元素 | 行为 |
|---|---|---|
| 工具行 | `data-metadata-workspace-button="analyze-key-bpm"`（Gauge 图标） | 点一次补算缓存里没有的 20 首；运行中变成「分析中 {{done}}/{{total}}」并禁用 |
| 表头 | 备注之后「BPM / 调」 | 说明这一列是什么；悬停给出算法口径与「置信度低不等于错」 |
| 行 | `data-metadata-key-bpm="<songId>"`，上下两行 | 上行 BPM（一位小数），下行 Camelot；缓存里没有就显示「—」；悬停显示调名 + 置信度 |

要点：

- **不自动跑**。全库解码代价太大，必须用户点；缓存键 `key_bpm_cache_v1`，键名 `local:<songId>`，换曲库/删歌后旧键自然失效。
- **失败返回 null 不写缓存**：短于 20 s、没有鼓点、纯静音的歌下次还会再试，不会被永久标成「没有」。
- **两列共享一次解码**：`analyzeSongKeyBpm` 只取一次 16 kHz PCM，先后交给 `detectTempo` 与 `detectKey`。

已知口径（实测 20 首，见 `data/artifacts/key-bpm/report.json`）：BPM 存在半/双拍歧义（红色高跟鞋 176.9 vs 实际 ~88、追光者 143.5 vs ~71.8、千千阙歌 67.9 vs ~135.8），调性置信度普遍偏低（只有 3/20 ≥0.2）。UI 因此只显示数值与置信度，不做任何「自动纠正」。
