# 技术说明

folia-lite 的技术栈、进程模型与数据流向。上游 folia 的在线音乐、模组、Web 部署、更新通道都已删除，本文件只描述现在的形态。

## 一、技术栈

| 层 | 选型 |
|---|---|
| 外壳 | Electron 43（Chromium + Node），`contextIsolation: true`、`nodeIntegration: false` |
| 前端 | React 19 + TypeScript（strict）+ Vite（Rolldown）+ Tailwind 4 |
| 状态 | zustand 5；逐帧数值走 `motionSignals` 的 `motionValue`，不进 React state |
| 图形 | PixiJS 8 / three + R3F / 手写 WGSL / Canvas 2D，按可视化的样式分派 |
| 本地库 | IndexedDB（Dexie 4，库名 `KineticPlayerDB`，schema 1.0） |
| 音频 | `<audio>` + WebAudio 图（EQ / 淡入淡出 / 分析器）；无损走 mpv（HiFi） |
| 打包 | electron-builder，`win.target: dir` + zip（绿色版） |

## 二、进程与边界

```
渲染进程 (React)                主进程 (electron/main.cjs)
  src/player/ 播放核              窗口 / 托盘 / 媒体键
  <audio> + WebAudio 图           协议：folia-cover://、音频缓存
  IndexedDB（曲库、资产索引）       文件系统：扫描、封面字节、缓存
  motionSignals（逐帧）            HiFi：mpv 子进程（WASAPI 独占）
        │                               │
        └──── preload.cjs 白名单 ────────┘
```

- 渲染进程只能通过 `electron/preload.cjs` 暴露的接口找主进程；通道登记在 `dev/dedicatus/ipcChannels.mjs`。
- 主进程不碰音频数据（HiFi 例外：mpv 自己读文件），渲染进程不碰用户目录（除了用户选的曲库句柄）。
- 打包版页面另有 `<meta>` CSP（`dev/csp/buildCspPlugin.mjs`，只在 build 注入）：放行内联脚本与样式、
  `folia-cover:` 封面协议、`blob:` 音频与字体、`http/ws://127.0.0.1:*` 回环。dev 不注入——Vite 的 HMR
  与 React refresh preamble 需要 inline/eval。放行项逐条理由见 `docs/packaging.md`。

## 三、一次播放的数据流

1. 曲库记录（`local_music`）→ `filePath` → 目录句柄读 `File` → blob URL。
2. `player/useLocalAudio.ts` 把 URL 交给 `<audio>`；`playbackGraph.ts` 的 `createMediaElementSource`（只调一次）接进 EQ/增益/淡入淡出。
3. `AnalyserNode` 算 bass/lowMid/mid/vocal/treble/spectrum，写进 `motionSignals`。
4. 可视化只读 `motionSignals` + 歌词 + 主题，不 import 播放器。
5. 无损格式（`.ape/.wma/.dsf/...`）走 HiFi：主进程起 mpv，位精确输出；此时 Web 侧只做影子解码供频谱（见 `plans/hifi-spectrum.md`）。

## 四、数据

| 数据 | 位置 |
|---|---|
| 曲库、实体、资产索引、设置缓存 | IndexedDB（直接位于 `data/` 下） |
| 封面字节、歌词归档、伴奏 | `data/artifacts/<kind>/<aa>/<hex>[.ext]`（见 `plans/asset-storage.md`） |
| 设置（非曲库项） | `electron-store` 的 `config.json`（便携版在 `data/`） |
| 日志 | `data/logs/`；崩溃转储 `data/crash-dumps/` |

## 五、构建

```bash
npm run dev:electron      # 开发（vite + electron）
npm run typecheck         # tsc --noEmit
npm run test              # vitest
npm run build:electron    # 绿色版（vite build + electron-builder，见 docs/packaging.md）
```

**`vite build` 必须带 `ELECTRON=true`**：只有那时 `base` 才是 `./`，否则打包后所有资源 404。

## 六、上游遗产

- 可视化核（`src/components/visualizer/`，约 12 万行）沿用上游设计，按第三方代码对待。
- `src/App.tsx` 是历史编排文件；新行为放进 `components/app/*`。
- 运行时依赖 7 个包：`electron-store`、`koffi`、`fflate`、`file-type`、`music-metadata`、`sherpa-onnx-node`，以及 2026-12-21 用户批准的二维码例外 `uqr@0.1.3`（MIT、零传递依赖）。
