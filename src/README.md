# `src/` 代码地图

只回答「这个功能该去哪个文件看」。先找入口，再沿一条调用链往下，不要因为 `src/App.tsx` 是主入口就通读它——它是历史编排文件，新行为一律放进相邻目录。

## 启动与入口

```text
src/index.tsx           安装 Buffer、帧率限制
  -> src/bootstrap.tsx  index.css / i18n / 选择入口
       -> App.tsx        普通窗口（主窗与小窗播放器共用）
```

`bootstrap.tsx` 按 URL 与 `window.electron` 判断入口：普通应用走 `App.tsx`；`?remote=1` 走 `components/remote/RemoteControlApp.tsx`（同一份 React 应用的第二窗口，与主窗通过主进程快照通信）。

普通应用的装配：

```text
App.tsx
  -> AppShell            窗口 chrome + <audio> 节点
  -> Home                首页（卡片墙）
  -> VisualizerRenderer  可视化（registry 选样式 + 背景 + 歌词层）
  -> AppOverlays         搜索、浮动控制、debug、toast
  -> PlayerPanel         播放面板（buildPlayerPanelModel）
  -> AppDialogs          设置、本地实体、封面、确认框
  -> CommandPalette      命令面板
```

## 播放（唯一一条路）

| 关注点 | 文件 |
|---|---|
| 组装与对外 API | `player/usePlayerCore.ts` |
| 顺序 / 随机 / 循环 | `player/sequencing.ts`（纯函数，有单测） |
| 磁盘文件 → blob URL → `<audio>` | `player/useLocalAudio.ts` |
| 队列（直接读写 `usePlaybackStore`） | `player/useQueue.ts` |
| 歌词装配 | `player/useSongLyrics.ts` |
| 曲库读取、歌单、收藏 | `player/useLocalLibrary.ts` |
| 逐帧时间/频谱 | `stores/motionSignals.ts`（不进 React state） |
| 音频图（EQ / 淡入淡出 / 双 deck） | `services/playbackGraph.ts`、`services/crossfadeGraph.ts` |
| WebAudio 输出设备 | `services/audioOutputSink.ts` |

## 外壳（`components/app/`）

| 功能 | 第一入口 | 旁边 |
|---|---|---|
| 应用壳、窗口行为 | `app/AppShell.tsx` | `WindowControls.tsx`、`backgroundThrottling/` |
| 首页 | `app/Home.tsx` | `home/buildHomeModel.ts`、`library/app/useLibraryHomeResources.ts` |
| 播放面板 | `app/PlayerPanel.tsx` | `player-panel/buildPlayerPanelModel.ts`、`createQueueMutations.ts` |
| 覆盖层 | `app/overlays/AppOverlays.tsx` | `buildAppOverlaysModel.ts`、`useAppOverlaysModel.ts` |
| 对话框 | `app/dialogs/AppDialogs.tsx` | `buildAppDialogsModel.ts`、`buildSettingsDialogModel.ts` |
| 播放页 / 恢复 | `app/playback/` | `restore/restorePlaybackSource.ts`、`bridges/useElectronPlaybackBridge.ts` |
| 播放历史 | `services/history/playTracker.ts`（写入）、`play_daily`/`local_music`（存储） | `usePlayHistoryRecorder.ts` |
| 拼贴墙 | `app/lattice/` | `latticeModel.ts`、`wallLocate.ts` |
| 搜索 | `library/search/` | `searchLocalLibrary.ts`、`searchRoute.ts`、`library/core/search/search.contract.ts` |
| 定位正在播放 | `app/playing-song-locator/` | `playingSongLocator.ts`、`stores/usePlayingSongLocatorStore.ts` |

## 库（`library/`）

- `library/core/`：契约与服务。`suite/suite.contract.ts` 定义库界面必须实现什么；`home/` 是首页的数据契约；`collection/` 是集合（专辑/歌手/歌单）的读取、封面与变更；`directory/` 是文件夹树；`artist/` 是歌手资源。
- `library/app/`：把 core 接到 React 上——`GridViewOverlayHost.tsx`（覆盖层宿主）、`createLibraryMutationPort.ts`、`createLibraryPlaybackPort.ts`、`useLibraryHomeResources.ts`。
- `library/suites/bravais/`：**唯一保留的库界面**（卡片墙）。倾斜、缝隙、首页投影都在这里。

## 服务（`services/`）

| 主题 | 文件 |
|---|---|
| 曲库扫描、侧车歌词识别 | `localMusicService.ts` |
| 歌曲展示事实（名称/封面/缓存键） | `songFacts/` |
| 封面缓存与缩略图 | `coverCache.ts`、`localCoverAssetService.ts`、`localCoverBinaryStore.ts` |
| 歌词解析 | `utils/lyrics/*`；导出在 `lyricExport/*` |
| 拍点 / 分离 / 分析 | `analysis/*`、`automix/*`（分离窗口目前只服务 automix） |
| 节奏视觉 | `beatFx/*` |
| 数据库 | `appDatabase.ts` + `repositories/*` |
| AI（保留，唯一允许出网） | `aiText.ts`、`lyricSegmentationAi.ts` |
| 备份（规划中） | 见 `docs/plans/asset-storage.md` |

## 状态（`stores/`）

`usePlaybackStore`（当前歌与队列）、`useLibraryStore`（曲库快照）、`useHomeViewTabStore`（首页页签）、`motionSignals`（逐帧值）、`usePonderStore`（思索胶囊）。

规则：store 只放离散状态；逐帧数值进 `motionSignals`。

## 样式与文案

- `src/index.css` 承载全局变量与卡片墙的 CSS 变量画法。
- `src/i18n/locales/{zh,en,vi,id}.ts` 四份必须同步；新增文案先加中文，再补三份。
- 视觉相关的固定名字：`entry.tsx`、`tuning.ts`、`*.surface.tsx`。

## 主进程（`electron/`）

| 主题 | 文件 |
|---|---|
| 入口与窗口 | `main.cjs` |
| 渲染进程可见的接口 | `preload.cjs`（通道登记在 `dev/dedicatus/ipcChannels.mjs`） |
| 封面协议 `folia-cover://` | `localCoverAssets.cjs` |
| 便携路径 | `portable.cjs` |
| HiFi（mpv） | `hifi/*`（`mpvRuntime.cjs`、`mpvArgs.cjs`、`hifiService.cjs`） |
| 缓存与清理 | `main.cjs` 的 audio/cover/browser cache 段 |
| GPU 偏好 | `gpuPreference.cjs` |
| 壁纸 / 桌面 | `wallpaper/*` |
