# 任务书：歌曲音质徽标（元数据工作台一列 + 悬浮播放器标题徽标）（2026-12-19）

> 范围：仅渲染端（`src/`）＋测试与文档；`dev` 开发，`main` 只在人明确说发版快照时动。
> 状态（2026-12-19）：已完成。实现、单测、组件探针、i18n 与各门禁均已跑过；详见 §8。
> 可行性结论：**可行、低风险**。不需要改 Electron / IPC / preload / 数据库结构 / 冻结的音质链路（`electron/hifi/**`）；不引新依赖；不加设置项。

## 0. 需求对照

| # | 原始要求（2026-12-19） | 本任务落点 |
|---|---|---|
| a | 元数据工作台加一列（音质徽标） | §5：`OverviewSection` 总览表新增「音质」列 |
| b | 悬浮播放器：歌曲主标题右侧追加一个徽标 | §6：`TrackTitleNavigator` 与两处 plain title 分支 |
| c | 档次：CD++ / CD+ / CD / 有损+ / 有损 / 有损- | §2：判定规则与 `AudioQualityTier` |
| d | icon：三个核心 icon（CD 系 / 磁带系 / 未知），加 `+`/`-` 符号分档 | §4：`iconTokens` 三个概念与 `QualityBadge` |
| e | 「未知或者其他」有必要吗、六档能否包含所有情况？ | §2.4：**有必要**，六档覆盖不了；设为第 7 档 `unknown`（工作台显示、胶囊隐藏） |

---

## 1. 可行性评估：现状与数据面

数据都已经在渲染端，不需要新增扫描、IPC 或存储：

- **规格数据**：`LocalSong.audioFormat` 有 `codec / container / sampleRate / bitsPerSample / channels / lossless`（`src/types/localLibrary.ts:38-51`）。老记录没有 `audioFormat`，扫描/回填时会用 `ensureLocalSongAudioFormat` 补（`src/services/library/localMusicService.ts:1480,1587,2522-2534`）。
- **码率**：`song.bitrate`（bps）可能缺，已有 `bitrateBpsOf` 用 `fileSize × 8 / duration` 折算（`src/services/metadata/metadataWorkspace.ts`）。无损档不用码率判定，只做 tooltip 规格串。
- **无损/DSD 判定已有雏形**：`metadataWorkspace.ts` 有 `LOSSLESS_EXTENSIONS`（`:253`，含 `DSF`/`DFF`）、`LOSSLESS_CODECS`（`:254`，含 `DSD`/`DSF`/`DFF`）、`DSD_SAMPLE_RATE_FLOOR = 1_000_000`（`:257`）、`losslessOf`、`looksFakeLossless`（`:288-307`）。本任务把它们抽成**一个共享纯模块**，让工作台和胶囊用同一口径（现在这些判定只在工作台服务的私有函数里）。
- **元数据工作台**：`MetadataRow`（`metadataWorkspace.ts:131-164`）目前没有采样率/位深字段，只有 `lossless` 与 `bitrateKbps`。在 `rowOf`（`:391-418`）里直接算好 `qualityTier` / `qualitySpec` 塞进行里，比往行里加整坨 `audioFormat` 更小。
- **悬浮播放器**：`FloatingPlayerControlsProps.currentSong` 的类型很窄（`FloatingPlayerControls.tsx:138-143`，只有 `name/artists/album/comment`），拿不到规格。但 `useAppOverlaysModel` 拿到的 `displaySong` 是带 `localRef.songId` 的本地播放歌曲（`buildAppOverlaysModel.ts:52-60, 173-249`），而 `App.tsx` 里已有 `localSongs`（`App.tsx:1739` 已传给别的 hook）。把它加进 `AppOverlaysDeps`，在 `useAppOverlaysModel` 里按 `songId` 查一次即可；不动 `SongResult` / `UnifiedSong` 类型与播放链。
- **图标**：已有依赖 `lucide-react 1.48.0` 里就有 `disc-3`、`cassette-tape`、`circle-help`（`node_modules/lucide-react/dist/esm/icons/` 已确认），不需要新依赖，也不需要自绘 SVG。图标走 `src/components/shared/iconTokens.ts`，满足图标契约（四档尺寸 14/16/19/24、描边 1.7）。
- **数据盘点（用户曲库实测，1764 首）**：按本任务规则会落到 CD++ 43（42 首 192/24 + 1 首 96/24）、CD+ 215（48/24×162、44.1/24×53）、CD 1286（FLAC/APE 16bit 44.1/48k）、有损+ 73（MP3 320）、有损 108（192 CBR 36 + VBR 176–208 72）、有损- 39（MP3 128）、未知 0。无 WAV/AAC/Ogg/DSD 样本，所以规则里的那些分支只能用单测夹具覆盖，不能靠扫库验证。

---

## 2. 档次定义与判定规则（`src/utils/audioQuality.ts`，纯函数）

### 2.1 七档（含新增的 `unknown`）

| id | 展示名（zh-CN） | 判定（`lossless === true` 时） | 核心 icon | 角标符号 |
|---|---|---|---|---|
| `cd-plus-plus` | CD++ | DSD（DSF/DFF，`sampleRate >= 1_000_000` 且 `bitsPerSample === 1`，或 codec/container/后缀为 DSD/DSF/DFF）**或** 无损且 `bitsPerSample >= 24 && sampleRate >= 88_200` | `Disc3` | `++` |
| `cd-plus` | CD+ | 无损、非 DSD、非 Hi-Res，且 `bitsPerSample >= 24`（≤48kHz）**或** `bitsPerSample === 16 && sampleRate > 48_000`（16/88.2、16/96） | `Disc3` | `+` |
| `cd` | CD | 无损且 `bitsPerSample === 16 && (sampleRate === 44_100 || sampleRate === 48_000)` | `Disc3` | 无 |
| `lossy-plus` | 有损+ | 有损且码率达到该编码的高档阈值（见 §2.3） | `CassetteTape` | `+` |
| `lossy` | 有损 | 有损且码率在中档 | `CassetteTape` | 无 |
| `lossy-minus` | 有损- | 有损且码率低于中档下限 | `CassetteTape` | `−`（U+2212） |
| `unknown` | 未知 | 不可判定：缺 `audioFormat` / 缺位深或采样率 / 有损缺码率且无法折算 / 未识别编码 / 无损但低于 CD 规格（如 8bit 22.05kHz、16bit 32kHz） | `CircleHelp` | 无 |

### 2.2 需拍板但已给默认值的边界（实现按默认值）

1. **Hi-Res 的 88.2kHz**：用户写「≥96kHz（192/176.4/96/88.2）」，但 88.2 < 96。默认按 `bits >= 24 && sampleRate >= 88_200` 归 CD++，与用户列出的四个采样率一致。
2. **16bit/88.2、16bit/96**：不属于 CD（CD 是 16/44.1-48），也不是 24bit Hi-Res；默认按「高于 CD、非 Hi-Res」归 **CD+**。
3. **24bit/44.1、24bit/48**：就是 CD+。
4. **无损但低于 CD 规格**（8bit/22.05k、16bit/32k、缺位深）：不硬塞进 CD/有损档，归 **未知**（tooltip 写清原因：规格低于 CD / 缺少位深信息，重扫后显示）。
5. **DSD 归 CD++**：用户把 DSD 与无损 Hi-Res 合并在 CD++ 定义下。

### 2.3 有损三档的连续阈值（按编码族，码率单位 kbps）

用户给的是示例点，不是连续区间；必须补连续边界，否则 160、112、Opus 96 等会出现空档。默认阈值如下（已在 §1 的曲库实测上验证：73 / 108 / 39 不含空档）：

| 编码族（按 codec / container / 后缀识别） | 有损+ | 有损 | 有损- |
|---|---|---|---|
| MP3（MPEG Layer III / `.mp3`） | ≥ 224（320 CBR、VBR V0 ≈245、256） | 160–223（192 CBR、VBR V2 ≈190、160） | < 160（128 及以下） |
| AAC / M4A / MP4 音频 | ≥ 224（256+） | 128–223（192、128） | < 128（≤96 及以下） |
| Ogg Vorbis / Opus | ≥ 192 | 96–191 | < 96 |
| 其它已知有损（WMA、MPC、AC3…） | ≥ 224 | 128–223 | < 128 |

- 码率 `b = song.bitrate`，缺失时 `b = fileSize × 8 / (duration / 1000)`，折不出或为 0 → `unknown`。
- 说明：VBR V0 的平均码率约 245，256 CBR 也 ≥224，所以 256 CBR 会显示「有损+」（用户示例里 256 写在有损 192–256 区间）。这是只看平均码率的必然折中；若要严格区分 V0 与 256 CBR 得读 VBR 头，本任务不做。Opus 96–128 实际听感不差，但本任务按用户给的「Ogg/Opus 192+」规格口径，不做听感修正；阈值全部是 `audioQuality.ts` 里的常量表，以后可单点改。

### 2.4 「未知 / 其他」有必要吗？—— 有必要，且只设一档

六档覆盖不了所有情况，必须留第 7 档（合并「未知」与「其他/异常」为 `unknown`）：

1. 老曲库记录没有 `audioFormat`（未重扫/未回填），无法判档；
2. 无损但规格低于 CD（8bit/22.05k、16bit/32k）或位深/采样率字段缺失；
3. 有损编码缺码率且不能由体积/时长折算；
4. 未识别编码（新/罕见扩展名，例如部分 MPC/AC3 或其他容器）。

`unknown` 在工作台列里显示 `CircleHelp` 图标（tooltip 说明「未知」与原因）；**胶囊里隐藏**（标题区空间宝贵，未知不提供信息）。不新增「其他」与「未知」两档，避免图标再造第四个。

### 2.5 规格串（tooltip 用）

`audioQualityInfoOf(song)` 返回 `{ tier, spec }`。`spec` 用固定英文/数字拼接，例：

- `FLAC · 24bit · 192kHz · 4.8Mbps`（有码率时）
- `FLAC · 16bit · 44.1kHz`
- `DSD · 1bit · 2.8MHz`
- `MP3 · 320kbps`
- 未知：`未知` 的原因不塞进 spec，另给 `reason` 可选字段（或 tooltip 只显示档位名）。

---

## 3. 公共模块与 API

新文件 `src/utils/audioQuality.ts`（纯函数，无 React / 无 Dexie / 无 i18n）：

```ts
export type AudioQualityTier =
    | 'cd-plus-plus' | 'cd-plus' | 'cd'
    | 'lossy-plus' | 'lossy' | 'lossy-minus'
    | 'unknown';

export type AudioQualitySource = Pick<
    LocalSong,
    'audioFormat' | 'bitrate' | 'duration' | 'fileSize' | 'fileName' | 'mimeType'
>;

export type AudioQualityInfo = {
    tier: AudioQualityTier;
    spec: string;
    /** 可选：未知原因（i18n key），或将 reason 留在 call site 讲 */
};

export const audioQualityInfoOf = (song: AudioQualitySource): AudioQualityInfo => { /* 规则见 §2 */ };
export const audioQualityTierOf = (song: AudioQualitySource): AudioQualityTier => audioQualityInfoOf(song).tier;
```

- 把 `metadataWorkspace.ts` 的 `LOSSLESS_EXTENSIONS`、`LOSSLESS_CODECS`、`DSD_SAMPLE_RATE_FLOOR`、`losslessOf`、`bitrateBpsOf` 的口径迁入这里（可导出复用），`metadataWorkspace.ts` 改为 import，不留两份判定。`looksFakeLossless` 留在工作台服务（它用假无损启发式，不进本模块）。
- 单测：`test/unit/utils/audioQuality.test.ts`，表驱动覆盖七档与边界（DSD、192/96/88.2、24/48、16/44.1/48、16/96、MP3 320/256/192/160/128/V0≈245、AAC 256/192/128/96、Ogg 192/96、Opus 192/64、码率折算、缺 audioFormat→unknown、8bit/22.05k→unknown、无损缺位深→unknown、有损缺码率且时长为 0→unknown）。

---

## 4. 图标与徽标组件

### 4.1 三个核心图标 + 角标符号

- `src/components/shared/iconTokens.ts`：在 `ICON` 里新增三个概念（ import `Disc3`、`CassetteTape`；`CircleHelp` 已有）：
  - `qualityCd: Disc3` —— 注释：音质 CD 系（CD++/CD+/CD）；**不是「专辑」概念**（专辑固定用 `ICON.album` = `DiscAlbum`，两者不同）。
  - `qualityLossy: CassetteTape` —— 有损系（有损+/有损/有损-）。
  - `qualityUnknown: CircleHelp` —— 未知/缺规格。`ICON` 里 `modeStranger` 已用同一个 lucide 字形（圆盘「陌生」模式），按图标契约仍为新概念单设 key，注释写明「与 modeStranger 同字形、语义不同，不得互相顶替」。
- 分档符号直接叠在核心图标右上角，**不另做图标**：
  - `cd-plus-plus` → `++`；`cd-plus` → `+`；`lossy-plus` → `+`；`lossy-minus` → `−`（U+2212，不是连字符 `-`）；其余无符号。
  - 符号是文本节点（8px、font-bold、leading-none、tracking 收紧），`aria-hidden`，位置 `absolute -right-[5px] -top-[3px]`（相对图标容器）；`++` 时两字符相邻不换行。
- 不走颜色强调：徽标 `color: currentColor`、`opacity-70` 左右，保持与标题/表格文字同色；未知也不使用红色（不是错误）。

### 4.2 `QualityBadge` 组件

新文件 `src/components/shared/QualityBadge.tsx`：

```tsx
type QualityBadgeProps = {
    tier: AudioQualityTier;
    spec?: string | null;
    size?: 'xs' | 'sm';        // 默认 'xs'（14px）；两处都用 xs
    hideUnknown?: boolean;     // 胶囊传 true；工作台不传
    className?: string;
};
```

- 根元素 `<span data-quality-tier={tier} data-quality-marker={marker} role="img" aria-label={label} title={`${label}${spec ? ' · ' + spec : ''}`} className="inline-flex shrink-0 items-center align-middle leading-none text-current ...">`。
- 图标用 `ICON.qualityCd / qualityLossy / qualityUnknown`，尺寸取 `ICON_SIZE[size]`、描边 `ICON_STROKE_WIDTH`（不能写字面量尺寸，否则图标契约巡检报错）。
- 档位文案走 i18n（§7 的 `qualityBadge.*`），不写死在组件里；`title` 同时给鼠标悬停与可访问名。`hideUnknown && tier === 'unknown'` 返回 `null`。
- 样式/交互：无动画、无点击、无焦点态（不是按钮）；固定 `shrink-0` 防止被标题文字挤扁；不要包裹 Tooltip 库（不引依赖，用原生 `title`）。
- 未知的 tooltip 文案：`t('qualityBadge.tierUnknown')`，可带 `qualityBadge.unknownHint`（「缺少规格信息，重扫曲库后显示」）作为第二行（`title` 中用 ` · ` 连接）。

---

## 5. 元数据工作台：加一列「音质」

### 5.1 数据

- `MetadataRow`（`metadataWorkspace.ts:131-164`）新增：
  ```ts
  qualityTier: AudioQualityTier;
  qualitySpec: string;
  ```
- `rowOf`（`:391-418`）里调用 `const quality = audioQualityInfoOf(song);` 填这两个字段；`buildMetadataWorkspace` / `applyCoverSizes` 原样传递（它们只是复制/更新行，不需要改逻辑，但类型上要跑得通）。
- `MetadataRow` 的构造/断言类测试（`test/unit/services/metadata/metadataWorkspace.test.ts`）必要时补字段断言。

### 5.2 UI（`src/components/metadata-workspace/OverviewSection.tsx`）

- **列位置**：插在「标题」列与「专辑」列之间（最靠前、一眼能按行扫音质）。新列宽 `56px`。
- `ROW_GRID` 是表头与数据行共用的具名常量（8 列 → 9 列），只改这一处常量，例如：
  `grid-cols-[32px_minmax(0,1.9fr)_56px_minmax(0,1.6fr)_minmax(0,1.6fr)_76px_90px_64px_86px]`
  （宽度数值可按 1120px 面板内宽微调，但表头与数据行必须共用同一常量，不能各写一份。）
- 表头（`data-metadata-header`，`:217-246`）：标题列后加一格 `<span>{t('metadataWorkspace.columnQuality')}</span>`（列名「音质」）。
- 数据行（`data-metadata-row`，`:261-340`）：标题列后加一格，外层带 `data-metadata-quality={row.qualityTier}`，里面渲染 `<QualityBadge tier={row.qualityTier} spec={row.qualitySpec} />`（`unknown` 也渲染图标）。不改变其它列的 DOM 顺序与 `data-*` 属性。
- 不在本任务做按音质排序/筛选（后续可作为 `METADATA_SORTS` 扩展，但用户这次只要求「加一列」）。

### 5.3 测试

- 纯函数表驱动（§3）。
- `test/unit/services/metadata/metadataWorkspace.test.ts`：补一首带 `audioFormat`（例：FLAC 24bit 192k）的夹具，断言行上的 `qualityTier`/`qualitySpec`；无 `audioFormat` 的旧记录断言 `unknown`。
- 组件级：现有 `test/unit/components/metadata-workspace/IssuesSection.test.tsx` 只测 issues 区；总览区组件没有既有测试。如组件测试设施（test/component fixtures 或 react-test-renderer）可挂 `OverviewSection`（mock 最小 rows），则新增一条断言表头有 9 格且数据行有 `[data-metadata-quality]`；若成本高，至少用探针/开窗看一眼替代，并在 PR 里说明。
- 1110px 面板宽度下列宽不能溢出/换行：开窗目视 + `getBoundingClientRect()` 确认 9 列都在同一行。

---

## 6. 悬浮播放器：歌曲主标题右侧徽标

### 6.1 数据通路

- `AppOverlaysDeps`（`src/components/app/overlays/buildAppOverlaysModel.ts:68`）新增 `localSongs: LocalSong[]`；`App.tsx:1743` 调 `useAppOverlaysModel` 时把已有 `localSongs` 传进去（不改其来源）。
- `useAppOverlaysModel.ts` 内（拿到 `displaySong`、`localSongs` 后）：
  ```ts
  const currentQuality = useMemo(() => {
      if (!displaySong || !isLocalPlaybackSong(displaySong)) return null;
      const local = localSongs.find(song => song.id === displaySong.localRef.songId);
      return local ? audioQualityInfoOf(local) : null;
  }, [displaySong, localSongs]);
  ```
  （按 `songId` 查表 O(n) 但只在曲库数组/当前曲变化时算一次；不改 `SongResult`/`UnifiedSong`、不写 store、不新增 IPC。）
- 把 `currentQuality` 经 `buildAppOverlaysModel` 的 `floatingControls`（`:173-249`）传给 `FloatingPlayerControls`（新增 prop），再下发给标题区。类型建议：
  ```ts
  currentQuality?: AudioQualityInfo | null; // { tier: AudioQualityTier; spec: string }
  ```
  放在 `FloatingPlayerControlsProps`（`:138-143` 附近）。

### 6.2 渲染位置与行为

- **只有两处**：①宽屏/紧凑档的 `TrackTitleNavigator`（`src/components/floating-player/capsule/TrackTitleNavigator.tsx`）的主标题行；②没有 `trackNavigation` 时的 plain title 分支：宽屏 `FloatingPlayerControls.tsx:1368` 的 `.capsule__title`，紧凑档 `CompactCapsuleContent.tsx:168` 的 plain `<div>`。
- 结构：把标题所在的行改成 `flex min-w-0 items-center justify-center gap-1`：标题文字保持 `truncate`（`min-w-0 flex-1` 或等效），徽标 `shrink-0` 紧跟其**右**。不要改变 TrackTitleNavigator 标题区定宽盒（`min(340px, max(150px, 40%))`），徽标在盒内占宽，箭头位置不因徽标出现而跳动；长标题照常截断。
- `TrackTitleNavigator` 新增可选 prop `titleBadge?: ReactNode`（或 `qualityBadge`），只渲染在当前层（非预览层）标题文字的右侧；默认 `undefined` 时 DOM 与旧版完全一致（`dev/probes/trackTitleNavigator.probe.tsx`、既有测试不坏）。
- **显示规则**：
  - 且仅当 `currentQuality && currentQuality.tier !== 'unknown'` 时显示（胶囊内未知隐藏——`QualityBadge` 传 `hideUnknown`）。
  - `isPreview`（hover 上一首/下一首箭头，标题层显示预览曲）时**隐藏**徽标，避免「显示的是另一首歌的标题、徽标却是当前曲」的误导；`isNextUp`（曲末「接下来播放」把标题换成下一首）同样隐藏。等回到当前曲标题时再显示。
  - 切歌/混音保持态：徽标跟随 `displaySong`（与标题同源），切歌后随 `displaySong` 变化一起更新。
- 样式：`QualityBadge size="xs"`；在标题行里与标题同色、`opacity` 稍低（约 0.7），不抢字重；不显示 text label，只显示 icon + 角标符号，tooltip（title）给出 `CD++ · FLAC · 24bit · 192kHz · 4.8Mbps` 这类信息。

### 6.3 测试

- `test/component/trackTitleNavigator.spec.ts`（Playwright 组件探针）：新增「有徽标时主标题右侧出现 `[data-quality-tier="cd-plus"]` 且箭头布局不变」「预览另一首（hover next 区）时徽标隐藏」「长标题时徽标仍可见、标题截断正常」；不破坏现有 `CURRENT_LAYER`/`PREVIEW_LAYER` 选择器。
- `dev/probes/trackTitleNavigator.probe.tsx` 相应给组件传 `titleBadge`（例如固定一个 `QualityBadge`）用于测试。
- 悬浮条细档/宽档各目视一次（含收起→展开、紧凑档 960 以下、`titleSlots` 右侧按钮共存、daylight/dark 两主题）。

---

## 7. i18n 与文档

- 三份语言文件 `src/i18n/locales/{zh-CN,en,in}.ts` 同步新增（键名固定）：
  - `metadataWorkspace.columnQuality`：zh-CN「音质」、en「Quality」、in「Kualitas」。
  - `qualityBadge` 对象：`tierCdPlusPlus`（CD++）、`tierCdPlus`（CD+）、`tierCd`（CD）、`tierLossyPlus`（zh「有损+」/ en "Lossy+" / in "Lossy+"）、`tierLossy`（有损 / Lossy）、`tierLossyMinus`（有损- / Lossy-）、`tierUnknown`（未知 / Unknown / Tidak diketahui）、`unknownHint`（zh「缺少规格信息，重扫曲库后显示」/ en / in）。
  - 档位名里的 `++`/`+`/`-` 在 UI 上由图标角标表达，tooltip 里 `tierCdPlusPlus` 等只给文字名（CD++ 等）；不要在三语里翻译 CD。
- 跑 `test/unit/i18n/missingTranslation.test.ts` 等相关 i18n 检查，确认三语键齐全。
- `docs/README.md` 索引表加本任务书一行（状态：计划）。`docs/plans/metadata-workspace.md` 的字段表可补一句「音质徽标（质量档位来自 audioQuality.ts，见任务书）」。

---

## 8. 验收清单

- [x] `src/utils/audioQuality.ts` 完成，单测表驱动通过（§3）。
- [x] `QualityBadge.tsx` 完成；`iconTokens.ts` 三个新 icon 概念；`node tools/check-icon-contract.mjs`（默认扫胶囊）无违规。
- [x] 元数据工作台总览：表头 9 列、「音质」列位于标题列后，单元格显示图标徽标（含 `unknown`），tooltip 显示档位＋规格；1120px 宽度不溢出。
- [x] 悬浮播放器：宽/紧凑两档主标题右侧显示徽标；预览另一首、`isNextUp` 时隐藏；`unknown`/非本地曲不显示；长标题截断且箭头/按钮位置不跳；无 `trackNavigation` 的两处 plain title 也能显示。
- [x] 三语补齐，相关 i18n 检查通过。
- [x] `npm run typecheck` 0；相关测试文件通过（`test/unit/utils/audioQuality.test.ts`、`test/unit/services/metadata/metadataWorkspace.test.ts`、`test/component/trackTitleNavigator.spec.ts` 等）；`npm run dedicatus` 无新增基线项。
- [x] 开窗目视：元数据工作台一列、胶囊宽/紧凑、hover 箭头预览、日夜主题、长标题、有/无 spec 曲目（以真实浏览器组件探针验收，未对运行中的应用窗口做交互点击）。

## 9. 不做清单

- 不引入新依赖；不新建设置项/开关（徽标始终存在，未知在胶囊隐藏）。
- 不改 `electron/**`、`preload`、IPC、数据库结构、曲库扫描与 `local_music` 写入；不碰冻结的 `electron/hifi/**` 与 `hifiEngine*`。
- 不按文件体积判档；不把「假无损/升频」塞进档次（现有 `lossy-audio`/`fake-lossless` 问题标签与口径保持不变：MP3 仍会在「元数据问题」里显示为有损，与档次是两回事）。
- 不在播放页、歌词面板、队列等其它位置加徽标（本次只做两处）。
- 不做严格 VBR 头解析来区分 V0 与 256 CBR（见 §2.3 说明）；不做按音质排序/筛选（后续可扩展）。
- 不迁移/不重写老记录：缺 `audioFormat` 时就显示 `unknown`，等重扫回填。

## 10. 实施顺序建议

1. `src/utils/audioQuality.ts` + 单测（先把规则钉死）。
2. `iconTokens.ts` 三概念 + `QualityBadge.tsx` + 胶囊图标契约巡检。
3. 元数据工作台：`MetadataRow`/`rowOf` → `OverviewSection` 列 → 测试。
4. 悬浮播放器：`AppOverlaysDeps.localSongs` → `useAppOverlaysModel` 的 `currentQuality` → `FloatingPlayerControls`/`TrackTitleNavigator` → 组件探针测试。
5. i18n、README 索引、开窗验收。
