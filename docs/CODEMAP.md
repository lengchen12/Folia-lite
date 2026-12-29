# 代码地图

<!-- 这份文件由 `npm run codemap` 生成，不要手改。CI 会重新生成并比对。 -->

全部内容由 TypeScript 编译器和模块图推导，不是人工维护的清单。
想知道某个具体符号在哪，用 `node dev/mcp/ts-code-map/cli.mjs search '{"query":"..."}'`。

文件里所有的量都只给**数量级**（向下取整到 2 的幂，写作 `512+`），排序也按量级。
这是有意的：精确计数会让每个新文件、每条 import 都产生一次同步提交，而那些提交
没有一条说明结构变了。要精确数字就问 `cli.mjs`，它是按需查询、不进版本库的。

## 区域分布

| 区域 | 文件数量级 |
| --- | --- |
| components | 1024+ |
| test/dev | 1024+ |
| library | 256+ |
| services | 256+ |
| backend/electron | 128+ |
| utils | 128+ |
| stores | 64+ |
| hooks | 32+ |
| src (其他) | 16+ |
| types | 16+ |
| 其他 | 16+ |
| i18n | 4+ |
| workers | 4+ |

## 枢纽模块

被 32 个以上模块依赖的文件。改动它们波及面最大，读代码时也最值得先看。

| 被依赖量级 | 模块 |
| --- | --- |
| 1024+ | `src/types.ts` |
| 128+ | `src/components/modal/settings/kit/index.ts` |
| 128+ | `src/stores/usePlaybackStore.ts` |
| 64+ | `src/components/command-palette/types.ts` |
| 64+ | `src/components/visualizer/definition.ts` |
| 64+ | `src/library/suites/bravais/bravaisLayer.ts` |
| 64+ | `src/services/db.ts` |
| 64+ | `src/stores/useStatusMessageStore.ts` |
| 64+ | `src/utils/appPlaybackGuards.ts` |
| 32+ | `dev/probes/definition.ts` |
| 32+ | `src/components/visualizer/colorMix.ts` |
| 32+ | `src/components/visualizer/hanabi/types.ts` |
| 32+ | `src/components/visualizer/machi/engine/materials.ts` |
| 32+ | `src/components/visualizer/tuningDefinition.ts` |
| 32+ | `src/components/visualizer/visualizerSeedHash.ts` |
| 32+ | `src/components/wall/layout.ts` |
| 32+ | `src/components/wall/wallSlots.ts` |
| 32+ | `src/i18n/config.ts` |
| 32+ | `src/library/core/collection/collection.contract.ts` |
| 32+ | `src/library/core/directory/directory.contract.ts` |
| 32+ | `src/library/core/home/homeModel.contract.ts` |
| 32+ | `src/library/core/suite/suite.contract.ts` |
| 32+ | `src/library/suites/bravais/bravaisConstants.ts` |
| 32+ | `src/services/appDatabase.ts` |
| 32+ | `src/services/beatFx/beatEffects.ts` |
| 32+ | `src/services/localPlaylistService.ts` |
| 32+ | `src/stores/motionSignals.ts` |
| 32+ | `src/stores/storagePrimitives.ts` |
| 32+ | `src/stores/useAppViewStore.ts` |
| 32+ | `src/stores/useAudioSettingsStore.ts` |
| 32+ | `src/stores/useHifiSettingsStore.ts` |
| 32+ | `src/stores/usePlayerChromeSettingsStore.ts` |
| 32+ | `src/stores/useVisualizerSettingsStore.ts` |
| 32+ | `src/types/hifi.ts` |
| 32+ | `src/types/localHistory.ts` |
| 32+ | `src/types/localLibrary.ts` |
| 32+ | `src/types/onlineMusic.ts` |
| 32+ | `src/utils/fontStacks.ts` |
| 32+ | `src/utils/lyricRenderQuality.ts` |
| 32+ | `src/utils/lyrics/foliaLyricDocument.ts` |
| 32+ | `src/utils/lyrics/graphemeTiming.ts` |
| 32+ | `src/utils/lyrics/parserCore.ts` |
| 32+ | `src/utils/lyrics/renderHints.ts` |

## 动态注册点

这些地方用 `import.meta.glob` 自动发现成员，**清单随目录变化，不要手写**。
以下是当前的完整展开：

### `dev/probes/registry.ts`

- `dev/probes/audioEffectGrid.probe.tsx`
- `dev/probes/automixTransitionSwitches.probe.tsx`
- `dev/probes/bravaisKinds.probe.tsx`
- `dev/probes/bravaisPerf.probe.tsx`
- `dev/probes/coverSizeAudit.probe.tsx`
- `dev/probes/fiaEditor.probe.tsx`
- `dev/probes/generativeArt.probe.tsx`
- `dev/probes/globalLyricOffsetRuler.probe.tsx`
- `dev/probes/hifiBadge.probe.tsx`
- `dev/probes/icuFoliaCompare.probe.tsx`
- `dev/probes/latticeTitle.probe.tsx`
- `dev/probes/lyricFilterModal.probe.tsx`
- `dev/probes/lyricStaffSection.probe.tsx`
- `dev/probes/metadataOverview.probe.tsx`
- `dev/probes/monetPortraitImage.probe.tsx`
- `dev/probes/monetSubtitleDualRow.probe.tsx`
- `dev/probes/nativeDragGuard.probe.tsx`
- `dev/probes/nowPlayingToastTransitionBorder.probe.tsx`
- `dev/probes/pendoloSubtitleDualRow.probe.tsx`
- `dev/probes/playbackLyricsSettings.probe.tsx`
- `dev/probes/playerBottomBar.probe.tsx`
- `dev/probes/playerSubtitleSafeArea.probe.tsx`
- `dev/probes/playlistPicker.probe.tsx`
- `dev/probes/sceneHost.probe.tsx`
- `dev/probes/settingsNavigation.probe.tsx`
- `dev/probes/subtitleOverlayRows.probe.tsx`
- `dev/probes/tesseraLyrics.probe.tsx`
- `dev/probes/themePark.probe.tsx`
- `dev/probes/trackTitleNavigator.probe.tsx`
- `dev/probes/visualizerMemory.probe.tsx`
- `dev/probes/wallpaperDisplayRow.probe.tsx`
- `dev/probes/wallpaperEntryConfirm.probe.tsx`

### `src/components/scenes/registry.ts`

- `src/components/scenes/cinema/entry.ts`

### `src/components/visualizer/backgrounds/registry.tsx`

- `src/components/visualizer/backgrounds/common/entry.tsx`
- `src/components/visualizer/backgrounds/latent/entry.tsx`
- `src/components/visualizer/backgrounds/monet/entry.tsx`
- `src/components/visualizer/backgrounds/nomand/entry.tsx`
- `src/components/visualizer/backgrounds/sora/entry.tsx`
- `src/components/visualizer/backgrounds/url/entry.tsx`

### `src/components/visualizer/registry.tsx`

- `src/components/visualizer/bit/entry.tsx`
- `src/components/visualizer/cadenza/entry.tsx`
- `src/components/visualizer/cappella/entry.tsx`
- `src/components/visualizer/claddagh/entry.tsx`
- `src/components/visualizer/classic/entry.tsx`
- `src/components/visualizer/diorama/entry.tsx`
- `src/components/visualizer/fume/entry.tsx`
- `src/components/visualizer/hanabi/entry.tsx`
- `src/components/visualizer/lumiere/entry.tsx`
- `src/components/visualizer/machi/entry.tsx`
- `src/components/visualizer/metaphor/entry.tsx`
- `src/components/visualizer/monet/entry.tsx`
- `src/components/visualizer/nebbia/entry.tsx`
- `src/components/visualizer/partita/entry.tsx`
- `src/components/visualizer/pendolo/entry.tsx`
- `src/components/visualizer/sonnet/entry.tsx`
- `src/components/visualizer/still/entry.tsx`
- `src/components/visualizer/tempera/entry.tsx`
- `src/components/visualizer/tessera/entry.tsx`
- `src/components/visualizer/tilt/entry.tsx`
- `src/components/visualizer/tune/entry.tsx`

### `src/components/visualizer/tuningRegistry.ts`

- `src/components/visualizer/backgrounds/latent/tuning.ts`
- `src/components/visualizer/backgrounds/monet/tuning.ts`
- `src/components/visualizer/backgrounds/nomand/tuning.ts`
- `src/components/visualizer/backgrounds/sora/tuning.ts`
- `src/components/visualizer/backgrounds/url/settings.ts`
- `src/components/visualizer/bit/tuning.ts`
- `src/components/visualizer/cadenza/tuning.ts`
- `src/components/visualizer/cappella/tuning.ts`
- `src/components/visualizer/claddagh/tuning.ts`
- `src/components/visualizer/classic/tuning.ts`
- `src/components/visualizer/diorama/tuning.ts`
- `src/components/visualizer/fume/tuning.ts`
- `src/components/visualizer/hanabi/tuning.ts`
- `src/components/visualizer/lumiere/tuning.ts`
- `src/components/visualizer/machi/tuning.ts`
- `src/components/visualizer/metaphor/tuning.ts`
- `src/components/visualizer/monet/tuning.ts`
- `src/components/visualizer/nebbia/tuning.ts`
- `src/components/visualizer/partita/tuning.ts`
- `src/components/visualizer/pendolo/tuning.ts`
- `src/components/visualizer/sonnet/tuning.ts`
- `src/components/visualizer/tempera/tuning.ts`
- `src/components/visualizer/tessera/tuning.ts`
- `src/components/visualizer/tilt/tuning.ts`
- `src/components/visualizer/tune/tuning.ts`

### `src/library/registry.ts`

- `src/library/suites/bravais/entry.ts`

## 分层边界违规

规则是人定的（见 `dev/dedicatus/rules.mjs`），拿真实的值导入图去比对；行首是 Dedicatus 的代码（`npm run dedicatus`）。
`import type` 不算——它在运行时不存在。

下面这些边的依赖方向本身就是错的：

- D101 `src/stores/useVisualizerSettingsStore.ts` → `src/components/visualizer/registry.tsx`  —— store 不应依赖组件

### 目录归属存疑

这些边命中了规则，但目标模块在运行时根本不含 UI（不传递依赖 react）。
依赖方向没问题，是文件住在了 UI 目录（`src/components/`、`src/library/` 的 suites / app）下面。修法是移动文件，不是改依赖。

- D190 `src/stores/usePlaybackStore.ts` → `src/components/app/playback/createCoverUrlResolver.ts`
- D190 `src/stores/useSettingsModalStore.ts` → `src/components/command-palette/pinnedCommandPreferences.ts`
- D190 `src/stores/useVisualizerSettingsStore.ts` → `src/components/visualizer/tuningRegistry.ts`
- D190 `src/utils/themeColorMath.ts` → `src/components/visualizer/colorMix.ts`

