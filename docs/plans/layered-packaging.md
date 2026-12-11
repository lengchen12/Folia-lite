# 分层打包（拆包发布）计划

2026-12-11 起草。目标：把绿色版拆成「runtime 层」与「app 层」两个归档，让每次发版需要下载的体积从 ~100 MB 降到 ~19 MB，同时保证包内文件干净、版本不会错配。

## 1. 结论

- 拆分在技术上成立，且**不亏压缩率**：实测 runtime 84.8 MB + app 18.6 MB = 103.4 MB，单包 103.5 MB（7za 16.04，仓库 vendor 自带，未安装任何压缩工具）。
- 真正的成本不在分包，而在**版本错配保护**：Electron 升级时 `Folia.exe`、DLL、`resources.pak`、`locales/` 全换，而 `app.asar.unpacked` 里的 koffi / sherpa 原生模块按 Electron 的 Node ABI 编译，物理上属于 app 层、语义上绑死 runtime。
- 推荐形态：**完整包 + app-only 补丁包**。新用户仍只下一次完整包；老用户升级只下 19 MB 的 app 包；runtime 只在 Electron 大版本升级时随完整包更换。

## 2. 现状与账目

单包（`folia-v0.8.2-0.1-win-x64`）：zip 158.6 MB，7z 99.8 MB；解压后 353.6 MB / 47 个文件（另有 3 个冒烟日志需在打包时排除）。

| 层 | 文件数 | 原始体积 | 7z 体积 | 变更频率 |
|---|---|---|---|---|
| runtime | 30 | 296.9 MB | 84.8 MB | 仅 Electron 升级时 |
| app | 17 | 56.7 MB | 18.6 MB | 每次发版 |

## 3. 分层边界（唯一事实源：`dev/packaging/layers.mjs`）

**runtime 层**（随完整包装卸）：`Folia.exe`、`dxcompiler.dll`、`dxil.dll`、`ffmpeg.dll`、`EGL.dll`、`GLESv2.dll`、`libEGL.dll`、`libGLESv2.dll`、`vk_swiftshader.dll`、`vk_swiftshader_icd.json`、`vulkan-1.dll`、`v8_context_snapshot.bin`、`snapshot_blob.bin`、`icudtl.dat`、`resources.pak`、`locales/*`（4 个）、`version`、`LICENSE.electron.txt`、`LICENSES.chromium.html`（当前已改为链接）、`data/README.txt`、`data/components/models/README.txt`。

**app 层**（每次发版替换）：`resources/app.asar`、`resources/app.asar.unpacked/**`（sherpa 23.4 MB + koffi）、`resources/folia-wallpaper-helper.exe`、`resources/thumbar/`（4 张）、`resources/icon.png`、`resources/miao.png`、`resources/trayTemplate.png`、`resources/trayTemplate@2x.png`、`README.txt`、`README-upgrade.txt`。

`classifyPackagedFile(relPath)` 返回 `'runtime' | 'app'`，单测要求：47 个已知文件每个恰好归一层；app 必须含 asar / unpacked / helper / thumbar / pngs；runtime 必须含 exe / version / locales / dll / pak / data 占位。

## 4. 版本闸门（拆包的前提）

1. 打包时写 `resources/build-info.json`：`{ appVersion, electronVersion, builtAt }`（app 层文件，随 app 包走）。
2. `electron/main.cjs` 在 require 任何原生模块之前读 `build-info.json`，与安装根目录的 `version` 文件（Electron 版本）比对；还要与 `app.getVersion()` 比对。
3. 不一致：弹窗写明「app 与 runtime 版本不匹配，请下载完整包（或更新 runtime）」，然后退出。
4. 两个方向都拦：旧 app 配新 runtime、新 app 配旧 runtime。`FOLIA_SMOKE=1` 时打一行 `[smoke] layer-app=… runtime=…`，让 `verify:release` 可断言。
5. 该检查必须在 `require('koffi')` / `require('sherpa-onnx-node')` 之前执行，否则 ABI 不匹配会先崩在原生模块里。

## 5. 发布形态

- 每个 release 两个资产：`folia-v<ver>-win-x64-full.zip`（或 7z）与 `folia-v<ver>-win-x64-app.zip`（7z 可选），各带 `.sha256`。
- 完整包 = runtime + app 两个目录树合并，与今天的单包内容一致（新用户零学习成本）。
- app 包只含 app 层；README 写清「先装完整包，之后升级只覆盖 app 包」。
- runtime 单独发布仅在 Electron 升级时提供（或随完整包内置），避免用户手拼两层。
- 覆盖安装：app 包解压前先删 `resources/app.asar`、`resources/app.asar.unpacked`，避免旧版已移除文件残留。

## 6. 任务分解（后续慢慢做）

| 编号 | 内容 | 落点 |
|---|---|---|
| P0 | 本文档 + 决策（形态、闸门、命名） | `docs/plans/layered-packaging.md` |
| P1 | `classifyPackagedFile` + 单测；47 文件清单 | `dev/packaging/layers.mjs`、`test/unit/tools/layers.test.ts` |
| P2 | `--layered` 出两个 zip、可选 7z；排除 `logs/**`；写 `build-info.json` | `dev/packaging/buildPortable.mjs` |
| P3 | 启动闸门（含冒烟日志） | `electron/main.cjs` |
| P4 | `verifyRelease` 分产物校验 + 并集断言 + 双 sha256；`verify:upgrade` 增 app-only 用例 | `dev/packaging/verifyRelease.mjs`、`upgradeSmoke.mjs` |
| P5 | 文档：packaging.md、release-contract D5、README-upgrade 两步升级、ROADMAP | 文档 |
| P6 | 发版彩排：干净目录装完整包 → app-only 覆盖 → 错配必拦 | 人工 + 冒烟 |

## 7. 验收清单

- 干净目录只解 runtime：启动即被闸门拦下并给出明确指引，不崩在原生模块。
- 完整包：干净目录可启动，`[smoke]` 行 origin 正确。
- app-only 覆盖上一版完整包：可启动，数据目录 `data/` 不被碰。
- 旧 app 配新 runtime：必拦。
- 两个产物 sha256 与发布记录一致；并集覆盖全部 47 个文件，无缺无重。
- 回退：删掉 build-info 与闸门即可回到单包，无数据迁移。

## 8. 风险与不做的事

- 版本错配是最大风险，靠 §4 闸门 + 每版 `verify:upgrade` 兜住。
- app 包覆盖会留旧文件：用「先删 app.asar 与 unpacked 再解压」的说明兜住；后续可做清单式增量更新。
- 不在本轮做：BCJ2 参数实验（本轮 7z 结论与兄弟上一轮不同，是 7z 版本/字典差异）、sherpa 改组件下载（首次使用多一次下载，需单独拍板）、图片 AVIF、字体去字重、locales 5→2。
- `release/` 清理：只保留最新一版产物，`--clean` 时不留历史包。
