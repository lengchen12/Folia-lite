# 外部组件与权重：盘点、全部改为用户自备、以及「组件」设置页

> 2026-11-26 立档。范围：本项目依赖的所有**外部二进制、模型权重与运行库**（不含 npm 依赖、不含 Electron 本体）。
> 目标：默认不随包、缺失即诚实降级；用户可以在设置里**下载**或**自行导入**，与 mpv 现在的「自己装、我们探测」形成同一套机制。
> 相关文档：[packaging.md](../packaging.md)、[dev-environment.md](../dev-environment.md)、[plans/m3-04-lyrics.md](m3-04-lyrics.md)、plans/m3-04-align-probe.md、[plans/hifi-baseline.md](hifi-baseline.md)。

## 一、盘点：今天代码里一共依赖哪些外部件

口径：`resources/` 里随包的东西 + 运行时从系统/环境变量找到的东西 + 运行时可能去下载的东西。体积是磁盘字节数。

| # | 组件 | 用途（缺了会怎样） | 体积 | 许可 | 现在怎么来 | 现在放哪 |
|---|---|---|---|---|---|---|
| 1 | `beat_this-wgsl.bin` | 拍点/强拍网格 → automix 混音、Beat FX、智能动感模式。缺失：这些功能退化，播放本身不受影响 | 41,102,271 B | MIT | 构建期 `build/fetchModels.mjs` 按 `shared/modelManifest.json` 下载并校验，随包 | `resources/models/`（开发期 `models/`） |
| 2 | `htdemucs-wgsl.bin` | 四轨分离 → K 歌/伴奏、分轨调音台、智能动感鼓声。缺失：全部分离相关功能不可用 | 91,838,176 B | MIT | 同上，随包 | 同上（两个合计 132,941,417 B） |
| 3 | `align-en`（MFA english-mfa-v3.1.0，目录形） | 英文逐字歌词对齐（M3-04）。缺失：英文逐字生成不可用 | 49.5 MiB | 模型 CC BY 4.0 / 上游 MIT | 计划随包或用户自备（M3-04 探针） | 计划 `models/align-en` |
| 4 | `align-zh`（zh-large-pinyin，目录形） | 中文逐字歌词对齐。缺失：中文逐字生成不可用 | 35.7 MiB | MIT（上游 `lars76/forced-alignment-chinese`） | 同上 | 计划 `models/align-zh` |
| 5 | `sherpa-onnx-node` 壳（npm，~50 KB，随包） + `sherpa-onnx-win-x64` 平台包（~22 MB，组件页下载/自备） | 对齐运行时（utilityProcess）。缺失：逐字生成整体不可用 | 22.4 MiB | Apache-2.0 + onnxruntime MIT | 壳随包；平台包走组件页 | `<userData>/components/sherpa/node_modules/` 下壳与平台包互为兄弟目录 |
| 6 | `mpv`（外部可执行） | HiFi/独占输出主通道。缺失：HiFi 模式不可用，回落 Web 引擎 | 平台构建，几十 MB | GPLv2+ / 部分 LGPL | **用户自己装**：手动路径 → 旧下载目录 → `FOLIA_MPV_PATH` → PATH → 常见安装位置（scoop/choco/`Program Files\MPV Player`…）；版本门槛 `MIN_MPV_VERSION = 0.39.0`，DoP 需 >0.41.0 | 用户系统里，我们只记路径 |
| 7 | `ffmpeg`（可选） | 转码兜底（浏览器解不了的格式，如 APE）。缺失：这些格式提示不可播，其他格式不受影响 | 平台构建 | GPL/LGPL（取决于构建） | 便携版**不打包**；用户设 `FOLIA_FFMPEG_PATH` | 用户自己的目录 |
| 8 | Steam Audio 4.8.1 的桌面库（`phonon`） | 场景引擎的房间声（`electron/acoustics/`）。缺失：房间声不可用，其余正常 | 只有桌面库 + 许可，zip 原包 181 MB 不落盘 | 见 `build/steamAudio.LICENSE.md` | `build/fetchSteamAudio.mjs`（`npm run steam-audio:fetch`）拉官方 SDK，按 sha256 校验，随包 | `build/steam-audio/<os>-<arch>` → `resources/steam-audio` |
| 9 | MNN 运行时（`build/mnn/<os>-<arch>`，`*folia_mnn.*`） | 分析 worker 的 CPU 推理（拍点/分离的 CPU 回退）。缺失：GPU 路径不受影响，CPU 回退没有 | 原生库，几 MB | 随 MNN（MIT 风格） | `build/buildMnnRuntime.mjs` 构建 | 便携版**不带**（`portable/electron-builder.json` 不含 mnn） |
| 10 | 壁纸 helper（`folia-wallpaper-helper.exe`） | Windows 壁纸模式 | 小 | 本项目 | `npm run build:wallpaper-helper` 本地构建，随包 | `resources/` |
| 11 | 内置字体（2 个 woff2，约 3.0 MB） | 离线字体（CSP 只允许 `self`） | 1,507,260 + 1,526,308 B | 各自 | 随包 | `dist/assets/` |
| 12 | Electron / Chromium / Node 运行时 | 应用本体，不可自备 | 大 | Chromium BSD 系 | electron-builder 提供 | 安装包 |

不在清单里的：npm 依赖（`fflate`、`music-metadata`、`koffi` 等，属构建期依赖，用户不需要管）、`data/artifacts/` 里的用户产物、`models/README.txt`（说明文件）。

## 二、目标：默认全部「用户自备」

原则：
1. **默认不随包**：安装包里不再有 1–4（模型权重）、7–9（可选运行库）。应用在缺少它们时**必须诚实降级**：功能入口可见但标「未安装」，点了给原因与下一步，而不是假装能用或直接崩。
2. **三种获取方式**，同一个组件可以有多种：
   - **应用内下载**（新增的唯一出网面）：主进程发起、sha256 校验、镜像按 manifest 顺序、进度与取消、失败可重试。用户不点，不发任何请求。
   - **自行导入**：文件形组件选文件，目录形组件选目录；逐文件 sha256 校验，不合格明确拒绝并说明期望。
   - **沿用系统安装**：mpv/ffmpeg 保持「自动探测 + 手动路径」。
3. **存放位置**：`<userData>/components/`（应用自己的数据目录，不写用户音乐目录）。读取顺序：`<userData>/components/` → `resources/`（兼容已经随包装过的用户）→ 开发期 `models/`。写盘只在用户点「下载/导入」时发生。
4. **校验是核心**：复用 `shared/modelManifest.json`。文件形用 `bytes + sha256`；目录形用 `files: [{ name, bytes, sha256 }]`（新增 `kind: "directory"`）。校验不通过 = 当作不存在，并保留失败原因给 UI。
5. **许可与来源随包**：每行显示许可、来源链接、我们内置的说明文件；下载页同时写清楚体积。
6. **可回退**：记录安装来源（downloaded / imported / bundled）与版本；「移除」只删我们写进去的那一份（`<userData>/components/`），不碰 `resources/`。

## 三、设置页设计：高级 → 组件

新页：`设置 → 高级 → 组件`（`SettingsSectionId` 新增 `assets`，放在 `ai` 之前，`electronOnly` 不需要）。

每一行一个组件，行内字段：

```
[图标] 拍点模型 beat_this            已就绪 · MIT · 41.1 MB
       用途：automix 拍点、Beat FX、智能动感模式
       来源：随包 / 下载（2026-11-26）/ 导入 · 校验通过
       [下载]  [导入文件]  [打开所在文件夹]  [移除]   （随包的只读行不显示移除）
```

- **状态枚举**：`ready`（校验通过）/ `missing`（未安装）/ `outdated`（版本不符或校验失败）/ `checking` / `downloading(percent)` / `failed(reason)`。
- **按钮可用性**：`missing` → 下载 + 导入；`ready` → 打开目录 + （非随包）移除；下载中 → 取消。
- **目录形组件**（align-en/align-zh）：导入按钮变「选择目录」，逐文件校验后整目录复制进来。
- **mpv 行**：显示探测结果（路径 · 版本 · 来源：手动/系统/旧运行时），操作为「指定路径…」（迁移现有设置项的路径选择）、「重新探测」、「打开下载页」（外链，不自动下载）、「清除手动路径」。版本过旧时直接标 `MPV_TOO_OLD` 的说明。
- **ffmpeg 行**：显示 `FOLIA_FFMPEG_PATH` / 探测结果，操作为「指定路径…」「重新探测」。
- **页面顶部**：「这些组件不会自动下载。点下载是唯一会联网的动作，且只向清单里的镜像发请求。」+ 「已随包」的组件折叠在「内置」一节。
- **不做**：组件市场/自动更新/后台静默拉取。

### 数据层与实现切片

| 切片 | 内容 | 预算 |
|---|---|---|
| A1 | `modelManifest.json` 支持 `kind:"directory"` + 逐文件 sha256；`build/fetchModels.mjs` 支持目录形（校验/放置/`--only`）；`modelPaths.cjs` 目录形解析 + `componentsAvailable()` | 1–1.5 天 |
| A2 | 组件注册表（`src/services/components/registry.ts`：每个组件的 id、用途、manifest 键、文件/目录、随包标记）+ 状态探测（磁盘 + 校验 + 版本） | 0.5–1 天 |
| A3 | 设置页 `assets`：列表 + 状态 + 只读操作（打开目录、查看许可/来源） | 1 天 |
| A4 | 导入：文件选择器 / 目录选择器 → 校验 → 复制到 `<userData>/components/` → 状态刷新；坏文件给具体原因 | 0.5–1 天 |
| A5 | 下载：主进程 `electron/components/download.cjs`（镜像顺序、进度事件、取消、sha256、临时文件原子落盘）+ `check-offline` 白名单 + IPC + UI 进度 | 1–1.5 天 |
| A6 | 打包改为不随包 + 首次启动引导（缺组件时在相关功能入口给「去安装」）+ 已装用户兼容（继续读 `resources/`，提示可移除） | 0.5–1 天 |
| A7 | mpv / ffmpeg 两行接进页面（探测已有逻辑，不新增下载） | 0.5 天 |

合计约 **5–7.5 天**。M3-04 的 align 任务只依赖 A1 的一部分（目录形解析），可以并行：A1 先做，M3-04 的其余切片用开发期 `models/align-*` 跑通，等 A3/A4 上线后再变成「设置里可见」。

## 四、mpv 能不能做成「绿色版」（第 4 问）

先分清三种「绿色」：

1. **我们整个应用已经是绿色版**：`electron/portable.cjs` 把数据放在程序目录，解压即用。
2. **mpv 由用户自备（现状）**：用户装 `winget install shinchiro.mpv` / scoop / choco，或者把便携包解压到任意目录，在设置里指定 `mpv.exe`。我们只负责探测与使用。
3. **mpv 随应用一起打包（真正的「绿色解压即用」）**：把某个固定的 mpv 构建放进 `resources/mpv/`，应用优先用它，找不到再回落系统。

第 3 种技术上完全可行，但要付四笔账：

- **合规**：mpv 是 GPLv2+（部分部件 LGPL）。分发二进制就要履行 GPL：附许可文本、提供对应源码的获取方式。本项目是 AGPL-3.0，与 GPLv3 兼容，但「随包一个 GPL 程序」需要在 `docs/packaging.md` 与发行说明里写清，并保证源码可取。这不是不可做，是必须做完整。
- **体积与平台**：Windows 官方构建（shinchiro）解压后是几十 MB；mac/Linux 还要各一份。安装包会从 ~300 MB 再涨一截。
- **版本钉死**：我们的 HiFi 行为已经被矩阵钉在具体版本上（当前基线环境是 `mpv 0.42.0-3`，`MIN_MPV_VERSION = 0.39.0`、DoP 需 >0.41.0）。随包意味着**我们**要为这个版本的独占/seek/DoP 行为负责，升级一次就要重跑 HiFi 回归（≥50 次真实拖动 + 七场景矩阵）。这部分成本比打包本身高。
- **行为差异**：用户系统里的 mpv 可能是 0.39；随包版本则统一。统一是优点，但一旦出问题，我们没法让用户「换个版本试试」。

**建议**：先做「用户自备 + 设置里下载/导入」（第 2 种 + A5/A7），它和模型的机制是同一套，边际成本低；**把「随包 mpv」单独立项**（1.5–2 天打包 + 合规文本 + 每平台产物 + 一次完整 HiFi 回归），只在确认「用户不愿自己装 mpv」是真实阻塞后再做。若做，形态应当是「随包但可替换」：先 `resources/mpv/`，再系统路径，设置里可切换。

## 五、风险与待拍板

- **出网面**：下载是新的联网动作，与「默认零出网」冲突。必须：只在主进程（`electronNet.fetch`）、`tools/check-offline.mjs` 白名单写明理由、只接受 manifest 里的镜像、用户显式点击、校验失败不留文件。这条要在 A5 的验收里逐条对。
- **首次启动体验**：模型全自备后，新用户第一次打开会看到若干功能标「未安装」。需要引导（相关功能入口就地「去安装」+ 设置页红点），不能只留一个孤零零的设置页。
- **已装用户升级**：现在随包的 133 MB 在 `resources/`，下一版不再带。继续读它（兼容），并在组件页显示「内置（已弃用，可移除）」。
- **许可**：align 中文模型上游 MIT、英文 CC BY 4.0（需署名）；MMS 权重 CC-BY-NC 已被否决（见 M3-04 探针）。
- **体积**：用户自备把安装包压回约 160–180 MB，但每个用户要单独下 133–240 MB（取决于装哪些功能）。

待拍板（实现前需要一句话）：

1. 应用内「下载」做不做？只做「导入 + 系统探测」也能满足「自备」，但 mpv 那套体验里没有下载按钮。（我的建议：做，A5 单独一刀，白名单写清理由。）
2. mpv 是否随包（第四节）。建议先不随包。
3. 现在随包的两个模型，下一版是否真的移出安装包（老用户继续兼容读取）？还是保留 beat_this 41 MB、只移 htdemucs 与 align？
4. 组件页放在「高级」组，还是单开一个「组件」一级组（`设置 → 组件`）？我倾向高级组内，因为一周只看一次。


## 六、拍板结果（2026-11-26，第二轮）

| 件 | 结论 |
| --- | --- |
| `mpv` | **保留现状**：系统探测 + 手动路径 + 版本门槛提示，不随包、不加下载。 |
| 四个模型（`beat_this` / `htdemucs` / `align-en` / `align-zh`） | **改为不随包**，但把目录准备好，给用户三条路：a 设置页一键下载（应用自己从 GitHub Releases 取，带镜像顺序）；b 设置页选文件/目录导入；c 用户自行放进 `<userData>/components/models/<id>/`，页面只给「打开目录」和「重新检测」。磁盘上没有就等于「功能可见、标未安装」。 |
| `ffmpeg` | **同 mpv**：探测 + 手动路径。但设置里现在**没有入口**——仓库里只有 `folia-mods:ffmpeg-status` IPC（`electron/preload.cjs:327`）与 `ModFfmpegStatus` 类型，没有任何设置行；本轮补一行（状态 / 选择 / 版本 / 去向说明）。 |
| `sherpa-onnx-node` | 用户问「能不能也自备」——见 §七，建议半自备。 |
| Steam Audio / MNN | 维持现状：不随包，按需 fetch / 开发期构建，不接组件页。 |

## 七、`sherpa-onnx-node` 能不能像模型一样自备（可行性）

### 7.1 它到底是什么

`sherpa-onnx-node` 的 npm 包**只有 JS 壳**（约 50 KB：`sherpa-onnx.js`、`addon.js`、`forced-alignment.js`、类型声明），真正的原生二进制在它的 optionalDependencies 里——Windows 上是 `sherpa-onnx-win-x64@2.0.3`：

| 文件 | 大小 | 作用 |
| --- | --- | --- |
| `sherpa-onnx.node` | 748 KB | N-API 原生插件（`node-addon-api`） |
| `sherpa-onnx-c-api.dll` | 4.8 MB | sherpa-onnx C API |
| `onnxruntime.dll` | 17.8 MB | ORT 推理运行时 |
| `onnxruntime_providers_shared.dll` | 100 KB | ORT 提供者公共库 |

合计约 22.4 MB。`addon.js` 里写死了五条相对路径去找 `.node`，其中一条是 `../sherpa-onnx-win-x64/sherpa-onnx.node`——**壳与平台包必须是兄弟目录**，这就是「为什么它现在必须是一个 npm 依赖」。

### 7.2 三种做法

| 方案 | 随包体积 | 用户负担 | 主要风险 |
| --- | --- | --- | --- |
| **A 现状：全部随包** | +22.4 MB | 无 | 体积；ORT 升级跟着 sherpa 走 |
| **B 半自备（建议）** | +约 50 KB（JS 壳) | 首次要下/导入 22 MB | 壳与平台包版本必须严格配对（manifest 写 `requires`）；下载失败要有退路 |
| **C 全自备** | 0 | 首次要下/导入 22 MB | 还要自己维护 N-API/Electron 兼容、DLL 搜索、完整性校验；出问题表现为「原生模块加载失败」而不是「功能不可用」 |

- **B 的落法**：JS 壳随包（保留 npm 依赖或 vendor 进 `electron/`），运行时把兄弟目录指到组件：`<userData>/components/sherpa/node_modules/{sherpa-onnx-node,sherpa-onnx-win-x64}/`，用绝对路径 `require` 壳。Windows 的 `.node` 由 Node 以 `LOAD_WITH_ALTERED_SEARCH_PATH` 加载，同目录 DLL 能被找到，所以不需要改 PATH。manifest 里加一条 `requires: { sherpa-onnx-node: '2.0.3' }`，版本不对就标「不匹配」而不是硬加载。
- **C 只在一种情况下才值得**：用户明确接受「组件页里也能装 JS 壳」，并且我们愿意把 N-API 兼容测试纳入每次 Electron 升级的门禁。否则它换来的是「省 50 KB、多一类只能靠日志诊断的崩溃」。
- 结论：**按 B 做**（2026-11-26 用户拍板：「B 半自备，就这样」）。模型（数据）自备、运行时壳（代码）随包、原生二进制（数据+平台代码）自备——这条线的判据是「失败时会不会崩」。模型缺了只是功能不可用；原生模块缺了/版本错了会抛加载异常，必须由我们控版本。

### 7.3 一键下载的可行性

- 主进程 `net.fetch`（Electron 自带）直连 GitHub Releases 资产，redirect 跟随，写 `.part` 再原子 rename；`sha256` 来自 manifest，不匹配就删文件；支持取消与断点（记录已下载字节）。
- 体积：`beat_this` 41.1 MB、`htdemucs` 91.8 MB、`align-en` 49.5 MB、`align-zh` 35.7 MB、`sherpa` 22.4 MB——单个都不大，但合计约 240 MB，组件页要按件下载。
- 网络：GitHub 在国内常被限速/阻断，manifest 给镜像顺序（GitHub → `hf-mirror` / 代理镜像 → 用户导入），每一跳都校验 sha256；全部失败就落到「导入 / 自行放入目录」。
- 门禁：这是应用里**第一处主动出网**，必须在 `tools/check-offline.mjs` 的白名单里登记「仅组件下载」，且**只在用户点击时发请求**，不做任何自动检查/遥测。
- 打包：`packaging/portable/electron-builder.json` 的 `extraResources` 去掉两个模型（省 132.9 MB）；`sherpa-onnx-node` 仍在 `dependencies`，平台包从 optionalDependencies 移除或改为运行时组件（B 方案）。

### 7.4 预算

- 原 A1–A7 仍是 5–7.5 天；B 方案额外 +0.5–1 天（壳与平台包的配对、绝对路径加载、失败回退文案）；ffmpeg 行已含在 A7。合计 **5.5–8.5 天**。

## 八、落地记录

| 片 | 状态 | 落点 |
| --- | --- | --- |
| A1 | 已落（M3-04 那刀） | `shared/modelManifest.json` 支持 `kind: "directory"` 与逐文件 sha256；`build/modelFiles.mjs` 是唯一校验处；`electron/analysis/modelPaths.cjs` 的 `resolveModelDir` 按目录读 |
| A2 | 已落 `056793f35` | `electron/components/{verify,catalog,paths,host}.cjs`；`main.cjs` 先建组件宿主，分析进程改吃 `componentsHost.modelsDirs()`（用户目录优先，安装包 `resources/models` 兜底） |
| A3 | 已落 `5385c2902` | `src/services/components/componentsClient.ts` + 设置「高级 → 外部组件」页（`AssetsPage.tsx`）+ 导航/锚点/三份 locale；页面只说状态、不猜 |
| A4 | 已落 `44e8f6fd0` | `electron/components/install.cjs`（`.incoming-` 临时名 → 校验 → 原子替换）+ `components-import` 通道；**对话框在主进程弹，渲染层只传组件 id，不传路径** |
| A5 | 已落 | `electron/components/download.cjs`：按 manifest 的镜像顺序试、进度事件、下到临时目录、校验通过才经 A4 的 install 落地；`components-download` + `components-download-progress` 两个通道；页面「下载」按钮与百分比 |
| A6 | 已落 `d0ee5ae9b` | `packaging/portable/electron-builder.json` 不再随包两个权重；`models/README.txt` 改写；页面加「已就绪 N / 共 M」概览；`docs/packaging.md`、`docs/dev-environment.md`、`docs/help/07-advanced.md` 同步成「自备」。**不做启动弹窗**：缺组件时静默降级（拍点/分离不可用会自己禁用入口），只在设置页与帮助里说明——开机就弹一次「去下载模型」属于打扰 |
| A7 | 已落（本刀） | 页面顶部加 mpv 一行：真实状态（版本 / 来源 / 路径 / 版本太旧）、「重新探测」「指定路径…」两个按钮，全部复用既有 `window.electron.hifi.{getRuntimeStatus,detectRuntime,pickRuntimePath}`；**ffmpeg 不接**，理由见下 |

### A7：为什么只有 mpv 一行（2026-11-27）

- mpv 是**用户装在自己系统里的可执行文件**，我们没有分发它，所以它没有「下载 / 导入」，只能探测 + 让用户指定路径。这一行直接复用 HiFi 设置页那套 IPC 与 `HifiRuntimeStatus`，不另写一份判断逻辑（两份判断迟早会不一致）。
- ffmpeg **在本仓没有消费者**：`electron/preload.cjs:354` 的 `getFfmpegStatus` 调 `folia-mods:ffmpeg-status`，但整个 `electron/` 里没有这个通道的 handler；`src` 侧只有 locale 文案（「透明视频导出需要 ffmpeg」）与 `vite-env.d.ts` 的类型。也就是说「透明视频导出」属于上游 mods 侧能力，这个 build 里没有任何代码会去 spawn ffmpeg。给一个没有消费者的功能加一行「未找到 ffmpeg」，只会让用户去装一个用不上的东西。
- 等哪天真有转码功能（M3-09 的导出若需要、或视频导出回来），再按 mpv 这行的格式补：探测（`FOLIA_FFMPEG_PATH` → 应用旁 `ffmpeg-8.1.2` → PATH）+ 「指定路径…」，只报状态、不自动下载。

### 已做：`sherpa-onnx-node` 的半自备（B 方案，2026-12-16）

- 组件 id `sherpa_runtime`，`place: 'node_modules'`，`requires: { 'sherpa-onnx-node': '2.0.3' }`，安装根 `<userData>/components/sherpa/node_modules/`（`electron/components/paths.cjs` 的 `componentsRuntimeDir` / `installRootFor`）；`download.cjs` 按包名后缀选 tar 旗标（`.tgz` → `-xzf`，`.tar.bz2` → `-xjf`）。
- 壳（`sherpa-onnx-node@2.0.3`）仍是 npm 依赖随包；平台包 `sherpa-onnx-win-x64` 从 `electron-builder.json` 的 `files` 排除。装好平台包后 `electron/components/host.cjs` 把随包壳复制到它旁边的 `sherpa-onnx-node/`（版本变了就刷新）。
- 加载：`electron/analysis/sherpaNode.cjs` 先看组长传进来的 `FOLIA_SHERPA_RUNTIME_DIR`（`<userData>/components/sherpa/node_modules`），平台包在且与壳版本一致就用绝对路径 `require` 壳；版本不一致直接报 `sherpa runtime version mismatch` 而不是硬加载；平台包不在就退回随包 npm 依赖（开发期仓库里那条路）。分析进程由 `electron/analysis/host.cjs` 注入 `FOLIA_SHERPA_RUNTIME_DIR` / `FOLIA_SHERPA_SHELL_DIR`，`main.cjs` 从 `componentsHost.sherpaRuntimeDir()` / `sherpaShellDir()` 取。
- 组件页：`catalog.cjs` 加了 `sherpa_runtime`（状态 `mismatch` 表示壳与平台包版本不匹配），`componentsClient.ts` 的 `ComponentStatus` 增加 `'mismatch'`，`AssetsPage.tsx` 映射 error 色调；三份 locale 加 `status_mismatch` 与 `item_sherpa_runtime_name/_desc`。壳不在组件页里出现（它随包）。



### 出网面的边界（A5 定稿）

- 这是应用里**第二处**主动出网（第一处是用户填了 key 的 AI 助手）。地址**只来自** `shared/modelManifest.json`：目录形条目用自己的 `urls`，文件形条目用顶层 `mirrors` 的 `{file}` 模板。
- 只在用户点「下载」时发请求；没有自动检查、没有遥测、没有「用户自己填 URL」。
- 下载到的字节必须与 manifest 的 `bytes` + `sha256` 完全一致才落地；不一致即删，已安装的旧文件不动。
- 白名单：`tools/check-offline.mjs` 里 `electron/main.cjs` 的 `fetch(` 配额从 3 提到 4 并改了理由；`AGENTS.md` 约束一同时记上这个例外。
