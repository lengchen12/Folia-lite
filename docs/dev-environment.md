# 开发环境（便携、不写 C 盘）

本仓不依赖机器上的全局 Node。运行时全部放在仓库内的 `.runtime/` 里，作用相当于 Python 的 `.venv`：
装上就是一套自洽的环境，`git status` 永远看不到它，删掉就等于什么都没装过。

> Electron 没有官方的"项目内环境"机制，但它的每一样下载物（Node、npm 缓存、Electron 二进制、electron-builder 缓存、Playwright 浏览器、模型权重）都可以用环境变量指到任意目录。本仓就是这么做的。

## 目录

| 路径 | 内容 | 大小（首次装完） |
|---|---|---|
| `.runtime/node/` | Node v24.22.2 便携版（node.exe + npm 11.19.1） | 约 90 MB |
| `.runtime/npm-cache/` | npm 包缓存 | 约 300 MB |
| `.runtime/electron-cache/` | Electron 43.7.5 安装包缓存 | 约 110 MB |
| `.runtime/electron-builder-cache/` | 打包工具缓存（做安装包时才用） | 按需 |
| `.runtime/playwright/` | UI 测试用的浏览器（跑 `npm run test:ui` 时才有） | 按需 |
| `.runtime/npm-global/` | `npm i -g` 的落点 | 按需 |
| `node_modules/` | 项目依赖（非全局，跟着仓库走） | 约 1.1 GB / 5 万文件 |

总占用约 1.5 GB，全部在 `D:\Code Env\Dev\folia-lite\` 下。C 盘只有一处例外，见下面的"已知事项"。

## 三条命令

```bat
tools\install.cmd      :: 首次安装（或依赖变过之后重装）：npm ci
tools\start-dev.cmd    :: 一键启动：vite(3000) + Electron 桌面版
```

PowerShell 里想在当前会话直接用 `node` / `npm`：

```powershell
. .\tools\env.ps1      # 注意开头的点
```

`env.ps1` 会做四件事：把 `.runtime\node` 加到 PATH 前面、把所有缓存目录指进 `.runtime`、清掉会把 Electron 变成纯 Node 的 `ELECTRON_RUN_AS_NODE`、建好缺的缓存目录。

VS Code 里：`F5` → "Folia 桌面版（终端）"，或 `Ctrl+Shift+B` 直接跑默认任务，效果等同 `tools\start-dev.cmd`。

## 换一台机器怎么复现

1. 从 <https://nodejs.org/dist/v24.22.2/node-v24.22.2-win-x64.zip> 下载，解压成 `.runtime\node\`（保证 `.runtime\node\node.exe` 存在）；
2. `tools\install.cmd`；
3. `tools\start-dev.cmd`。

`install.cmd` 里设了 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`，国内网络下 Electron 二进制从镜像拉，比 GitHub 快得多；不需要时删掉那一行即可。

## 首次安装时踩到的两个坑（已处理）

**1. npm 11 默认不执行依赖的 install 脚本。**
npm 11.19 起对 install script 做了白名单管理，`npm ci` 结束后会提示：

```
5 packages have install scripts not yet covered by allowScripts:
  @google/genai@2.24.0 (preinstall)
  @lox-audioserver/node-librespot@0.5.1 (postinstall)
  electron-winstaller@5.4.0 (install)
  koffi@3.3.1 (install: cnoke --prebuild)
  protobufjs@7.6.6 (postinstall)
```

`electron` 包本身的下载脚本也要跑，否则 `node_modules\electron\dist\electron.exe` 不存在。
当前仓库里 Electron 二进制已经就位；换机器重装时如果发现 `dist` 缺失，补一条：

```bat
node node_modules\electron\install.js
```

`koffi` 的原生模块（MNN 推理、Steam Audio、macOS 壁纸用到）目前没有编译产物，属于"可选能力缺失"，不影响启动与播放。需要时再单独处理（`npm install-scripts approve koffi` 后 `npm rebuild koffi`）。

**2. `ELECTRON_RUN_AS_NODE=1` 会让 Electron 一启动就崩。**
有些宿主环境（编辑器扩展、agent 运行时）会设这个变量，此时 `electron.exe` 只当 Node 用，`require('electron')` 返回的是路径字符串，于是主进程第一行就炸在
`TypeError: Cannot read properties of undefined (reading 'registerSchemesAsPrivileged')`。
三个启动脚本都已经把它清空，手工启动时也要注意。

## 数据目录

程序只有绿色版：打包后 exe 旁边可写就写 `data\`（Chromium 的 userData、会话、日志、封面资产都在里面），
写不进去就报错退出，不再静默回落到 `%APPDATA%`。

`npm run dev:electron` 跑的是 `node_modules` 里的 `electron.exe`，未打包，所以不进绿色模式；主进程显式把 dev 的 userData 指到仓库的 `data/`（`electron/portable.cjs` 的 `applyDevDataPaths`；旧的 `%APPDATA%\Folia-dev` 会在首次启动时并进来），与已安装的上游 Folia（`%APPDATA%\Folia`）完全分开。
想再换一个目录就和打包版走同一条代码路径（`electron/portable.cjs`）：

```powershell
$env:FOLIA_PORTABLE_DIR = "D:\Code Env\Dev\folia-lite\.runtime\user-data"
npm run dev:electron
```

这和打包版走的是同一条代码路径（`electron/portable.cjs`），设置、日志、会话都会落到 `.runtime\user-data\data`。

**注意**：换目录等于换一份曲库——把旧 userData 里的 `IndexedDB/`、`Local Storage/` 与 `config.json` 一起带过去即可，不必重新导入。`Cache`、`Code Cache`、`GPUCache` 三个目录是纯缓存，删掉不影响曲库。

## 已知事项

- **开发中改文件可能把 vite 弄挂**：Windows 上编辑器/工具写文件会短暂锁住临时文件，vite 的文件监听撞上 `EBUSY: resource busy or locked, watch ...` 会直接退出（`concurrently -k` 于是连 Electron 一起关掉）。重新跑一次 `tools\start-dev.cmd` 即可，不是环境问题。
- **dev 的应用数据在仓库的 `data/`**：IndexedDB 曲库、封面资产、Chromium 缓存在这里；2026-12-05 之前的旧 `%APPDATA%\Folia-dev` 会在首次启动时自动并进来。它已与已装上游的 `%APPDATA%\Folia` 隔离；想让 dev 落到别处，按上面设 `FOLIA_PORTABLE_DIR`。
- **模型**：两个权重（`beat_this-wgsl.bin` 41 MB，automix 拍点、Beat FX；`htdemucs-wgsl.bin` 92 MB，K 歌/伴奏分离、分轨调音台）**自 2026-11-27 起不再随安装包**，改由用户自备（`设置 → 高级 → 外部组件` 里下载/导入，或自行放进 `<userData>/components/models`）。开发机第一次开窗前跑一次 `node build/fetchModels.mjs`（默认两个都拉并校验，`--only beat_this` 只拉拍点）放到仓库 `models/`；少哪个，对应功能会自报「缺少模型」，播放、歌词与可视化不受影响。
- **ffmpeg 运行时未下载**：便携版不打包 ffmpeg；`ffmpeg-audio/` 缺失时，转码兜底路径不可用（本地常见格式不受影响）。需要时自行准备 ffmpeg 并设 `FOLIA_FFMPEG_PATH`。
- **壁纸**：Windows helper 用 `npm run build:wallpaper-helper` 真编译（需要 Rust 工具链），产物在 `build/folia-wallpaper-helper.exe` 并随包；Linux `windowtolayer` 与 Linux 壁纸模式已按 M1-02 决定移除（只出 Windows 绿色版）；macOS 不涉及 helper。helper 缺失时壁纸模式自动禁用，不影响主窗口。
