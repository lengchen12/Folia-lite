# 资产存储（封面 / 歌词 / 伴奏）

> 2026-11-13 定稿。三类产物共用一套内容寻址仓库；**伴奏是单文件纯伴奏**，不是四轨。

## 一、三类资产

| 资产 | 与歌曲的关系 | 是否共享 | 怎么来 | 单份体积 |
|---|---|---|---|---|
| 封面 | 多对一（同专辑共享） | **是**，内容寻址天然去重 | 扫描时提取内嵌图 / 文件夹图 | 30 KB–1.3 MB |
| 逐字歌词 | 一对一 | 否 | 优先侧车文件；没有则由对齐引擎生成（M3-04） | 20–60 KB |
| 伴奏 | 一对一 | 否 | 用户按需生成（「生成伴奏」按钮），生成后固化、可单曲清除 | Opus 约 4–5 MB |

实测密度：1,573 首歌只对应 775 张封面（0.5 张/首），所以封面文件数不随曲库线性增长。

## 二、磁盘布局

```
<程序目录>/data/
  IndexedDB/  Local Storage/  GPUCache/   Chromium userData（就是 data/ 根；2026-11-14 决定不设 profile 层）
  artifacts/
    cover/<aa>/<sha256>.bin        原图。文件名给 id、stat 给大小、前 16 字节给 MIME
    cover/<aa>/<sha256>.<size>.jpg 缩略图（512 / 1024）。暂留；改内存缓存后这一层可删
    lyrics/<aa>/<sha256>.<ext>     侧车原件的归档副本（可选，不做也不影响播放）
    stems/<aa>/<sha256>.flac       纯伴奏，单文件
  logs/  crash-dumps/  session/
```

- `<aa>` 是 hex 的前两位，用来把百万级文件摊到 256 个目录。
- 文件名就是 hex，**没有伴生 json**：`id` 在文件名里，`size` 用 `fs.stat`，`mimeType` 用魔数嗅探（主进程已实现 JPEG/PNG/GIF/WebP/AVIF/HEIF/BMP）。
- 扩展名只用来「让别的工具认得出」：`.bin` 是自描述二进制，`.opus` 是为了双击能用播放器打开，`.lrc/.fia` 保留原扩展名。

## 三、为什么单文件纯伴奏

htdemucs 的模型输出是四份等长独立音轨（vocals / drums / bass / other），但**产品只需要两份素材**：

- 原曲（用户本来就有的文件）；
- 纯伴奏 = `drums + bass + other` 三轨离线相加，生成时算一次，落盘一个文件。

播放时 `原曲 × g + 伴奏 × (1 − g)`：人声电平正好是 `g`，伴奏电平是 `g + (1 − g) = 1`（恒定）。所以 `g = 1` 是原曲、`g = 0` 是纯伴奏、中间是「人声变小、伴奏不变」——正是滑杆要的行为，四条音轨是多余的。

| | 四轨 stem | 单伴奏（采用） |
|---|---|---|
| 存储（4 分钟 FLAC） | 80–100 MB | 约 25 MB（Opus 约 4–5 MB） |
| 滑杆 | 人声/鼓/贝斯各自可调 | 只有人声一个 |
| 播放 | 四条同步 | 两条同步 |

**代价（必须知道）**：

1. 只能调人声总量，不能单独调鼓或贝斯——需求里不需要。
2. 必须样本级同相启动，否则出梳状滤波（听感「空心」）。两条路线：`AudioBufferSourceNode` 同时 start（精确，4 分钟立体声解码后约 85 MB 内存）或两个 `<audio>` 元素 + 定期纠偏（省内存，可能漂移几十毫秒）。先按后者做，听感不行再换。
3. mpv 独占的 HiFi 路径混不了两路——滑杆只在 Web 引擎上生效；走 mpv 的歌要么退回 Web，要么禁用滑杆。

automix 的 stem 是另一套用法（只要切歌那 30 秒窗口、要 vocals 单独），继续保留，两者共用同一个分离器，互不影响。

## 四、索引（schema 1.0）

```ts
local_music:     'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId'
local_artifacts: 'id, kind'   // id = 'sha256:<hex>'，kind = 'cover' | 'lyrics' | 'stems'
```

- 一行 = 一份**物理**资产；删歌只清引用，不动资产。
- 回收 = `artifactRepository.findOrphans()`：扫 `local_music` 三列，没人引用的行先删，再把 id 交给主进程删字节（**先删行、后删文件**：文件残留是垃圾，行残留是坏播放）。
- `producer` 记生成引擎版本，换分离模型后能识别「旧模型产物」。

## 五、缩略图尺寸的消费方

| 尺寸 | 谁在用 |
|---|---|
| 512（`LIST_ROW_COVER_SIZE`） | `buildLocalQueue(..., 512)`：`gridViewCollectionAdapters.ts:204`、`GridViewOverlayHost.tsx:142`、`artistResourceDeps.service.ts:18`（歌手页曲目列表） |
| 1024（`QUEUE_COVER_SIZE`，`buildLocalQueue` 默认） | 队列与播放器封面：`createLibraryDirectoryBatchPort.ts:21`、`useSessionRestoreController.ts:131`、`usePlayerCore.ts:176`、`useLocalLibrary.ts:70`；`getPreferredLocalSongCoverUrl`（播放页、搜索结果、恢复播放） |

即：**列表行 512、队列与播放页 1024**，卡片墙混用（磁贴 512、大卡 1024），一屏约 52 个 URL。

## 六、生成流程（伴奏）

1. 取原曲字节（本地文件，不下载）。
2. htdemucs 整曲分离（GPU 优先，CPU 兜底；`analysis/scheduler`）。
3. `drums + bass + other` 三轨相加 → 单条立体声。
4. 编码 Opus（`MediaRecorder` 的 `audio/webm;codecs=opus`，不需要新依赖；FLAC 编码要先引 WASM 编码器，暂不做）。
5. 算内容哈希 → 写入 `stems/<aa>/<hex>.flac` → `local_artifacts` 插一行 → `local_music.localStemsAssetId` 指向它。

## 七、完整目录规划（含未实现的 kind）

原则：**目录只为已经会写的东西建**；没实现的 kind 在表里占位、不建空目录，实现时按同一套 `artifacts/<kind>/<aa>/<hex>.<ext>` 落位，索引里加一个 `kind` 值即可，不改布局。

| kind | 目录 | 扩展名 | 内容 | 状态 |
|---|---|---|---|---|
| `cover` | `artifacts/cover/<aa>/` | `.bin` + `.<size>.jpg` | 原图（内容寻址、多首共享）+ 512/1024 缩略图 | **已实现**（`local_artifacts`, schema 1.0） |
| `lyrics` | `artifacts/lyrics/<aa>/` | `.fia` / `.lrc` / `.ttml` … | 侧车原件的归档副本；将来「对齐引擎生成」的逐字歌词也落这里 | 表已建，写入未接（现读侧车原文件） |
| `stems` | `artifacts/stems/by-song/<songId>/`（旧版 `artifacts/stems/<aa>/` 自动清理） | `.wav` | 单曲/批量导出伴奏（原曲 − 人声 × (1 − 人声保留比例)）；44.1 kHz 立体声 16-bit；每首歌只保留一份 `歌名 - 歌手 - instrumental.wav`，再次导出/重新生成覆盖 | **已实现**（2026-12-01 单曲导出；2026-12-21 改可读命名、按歌曲目录幂等并单文件覆盖） |
| `karaoke-take` | `artifacts/karaoke/<aa>/` | `.opus` | K 歌模式录下的**人声干声**（若做「录制并回放」） | **仅占位**，K 歌不是当前目标 |
| `karaoke-mix` | `artifacts/karaoke/<aa>/` | `.opus` | 人声 + 伴奏混好的成品（导出用） | **仅占位**，可由前两者现算，默认不落盘 |
| `export` | `artifacts/export/` | 任意 | 用户主动导出的东西（歌词包、主题包、备份 zip） | **仅占位**，导出默认让用户选目录，不落这里 |

配套约定：

- **K 歌相关的一切都不进歌曲目录**：录音、混音都在 `data/artifacts/karaoke/` 下，删曲库不会连带删用户的录音，删录音也不会碰曲库。真做的时候，`karaoke-take` 与歌曲是「一对一但可多版本」，所以索引里用 `kind + songId` 查，不用 `local_music` 上的单列外键。
- **`export` 不参与孤儿回收**：它是用户可见产物，`findOrphans()` 只扫 `cover`/`lyrics`/`stems`/`karaoke-*` 这些「由应用生成、可重建」的 kind。
- 缩略图层（`cover/<aa>/<hex>.<size>.jpg`）是唯一允许「删除后自动重建」的资产；其余都当作用户数据对待。
- 备份（O4b）只打包 `local_artifacts` 的**索引行**与可选的 cover 字节；伴奏与录音体积大，默认不进备份包，导入后按需重生成。

## 八、歌词的两种来源

- **侧车文件**（现行）：`.lrc/.vtt/.ttml/.qrc/.yrc/.krc/.fia` 与歌曲同目录同名；格式优先级可排序（`LOCAL_LYRIC_FILE_FORMATS`），`.fia` 永远最高。逐字能力已完整（enhanced LRC、TTML、VTT、`[awlrc:...]` 容器）。
- **内嵌**（读已支持，写待做）：`EmbeddedLyricAdapter` 会 `detectTimedLyricFormat()`，所以文件里存 enhanced LRC 就有逐字。写回内嵌需要新写一个标签写入器（FLAC 的 `VORBIS_COMMENT.LYRICS`、MP3 的 ID3v2 `USLT`），属于 C 段的独立任务，不改变本文件的索引结构。
