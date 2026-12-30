# 上游第十四批「权衡后不取」记录

记录日期：2026-12-20　上游镜像：`D:\Code Env\Dev\folia-major` @ `908eaeec5`（main）
复核范围：`a6f58ae29..908eaeec5`（基于第十三批终点 `a6f58ae29`）
本地基线：`folia-lite` 分支 `feat/b14-docs` @ `fea4d7d4d`（基于 `dev`）

本文只记录**可以取、但权衡后决定不取**的上游改动，供以后查阅，不代表以后不能重新评估。用户已拍板：PR #1496（壁纸模式文本输入浮窗）不取；PR #1359（字体笔画手写 CJK 歌词）不取。另在文末列出本批明确「无本地对应 / 不适用 / 在线 / updater」而整笔未取的 PR。

所有上游事实取自本地镜像的 `git log/show`；本地现状取自 `feat/b14-docs` 工作树。

## 一、总览

| PR | 标题 | 上游提交 | 日期（+0800） | 作者 | 规模 | 决定 |
|---|---|---|---|---|---|---|
| #1496 | `fix(wallpaper): 壁纸模式下文本框可以输入（输入浮窗）` | `a3011ce93`，文档跟进 `84464a81d`，合并 `d254fac3e` | 2026-12-14 / 2026-12-20 | `maimai993`；合并 `冬霧`；文档 `chthollyphile` | 24 文件，+3245 / −20 | **不取** |
| #1359 | `字体笔画：雾笺 / 浮名 / 流光 / 云阶 / 心象按笔顺手写 CJK 歌词` | 分支 54 个非 merge 提交，合并 `9e05acfed`，最后提交 `9c95d22db` | 2026-11-26 起，2026-12-20 合并 | `lantudou`（主体）、`chthollyphile`（收尾）；合并 `冬霧` | 116 文件，+10519 / −208（65 个新文件） | **不取** |

---

## 二、PR #1496：壁纸模式文本输入浮窗

### 2.1 提交与身份

- PR：**#1496**，标题 `fix(wallpaper): 壁纸模式下文本框可以输入（输入浮窗）`，来源 `furry-maimai-fork/fix/wallpaper-text-input`。
- 功能提交：`a3011ce9393d77e0cd1c6ca71fddcc58b0295c92`
  - 作者：`maimai993 <hjm184563@gmail.com>`
  - 时间：`2026-12-14 14:46:56 +0800`
  - 标题：`fix(wallpaper): 壁纸模式下文本框可以输入（输入浮窗）`
- 分支内合并 main：`faf2f3210`（`Merge remote-tracking branch 'origin/main' into pr-1496`）。
- 后续文档提交：`84464a81d9d6b52b6aee3f2dffbb9f3be1a6cda7`
  - 作者：`chthollyphile <30263107+chthollyphile@users.noreply.github.com>`
  - 时间：`2026-12-20 15:15:30 +0800`
  - 标题：`docs(wallpaper): 输入浮窗重开的时机改成 pointerup/mouseup，写明值只单向写回页面`
  - 只改 `docs/wallpaper-mode.md` 1 行（`pointerdown`/`mousedown` → `pointerup`/`mouseup`，并写明值单向写回页面）。
- 合并提交：`d254fac3e97ad31454be769725a9279748f48adf`
  - 作者：`冬霧 <123xiatong@gmail.com>`，时间 `2026-12-20 15:26:08 +0800`
  - 父提交：`2bf12367a617e5cecd526090dd0bd2819ded0690`、`84464a81d9d6b52b6aee3f2dffbb9f3be1a6cda7`
  - 合并标题：`Merge pull request #1496 from furry-maimai-fork/fix/wallpaper-text-input`
  - 统计：**24 文件，+3245 / −20**

### 2.2 功能与机制

壁纸窗口被挂到桌面层后不是前台窗口，拿不到键盘和输入法。本 PR 的做法：**焦点进入文本框时，页面向主进程请求一个普通顶层透明小窗，精确盖在字段的内容框上**；这个浮窗拥有键盘和输入法，每次输入把整段值回写到页面里的真实 input。用户可感知的是：壁纸模式下点搜索框等文本框，可以正常打字、用输入法、按 Enter 提交表单、按 Escape 交还页面。

- 页面侧 `src/App.tsx` 只加 3 行：import `useWallpaperTextInput`，在根组件 `useMacWallpaperHitRegions(wallpaperMode)` 旁调用 `useWallpaperTextInput(wallpaperMode)`。
- 浮窗创建：主进程 `electron/main.cjs` 新增 `createWallpaperTextInputWindow(bounds)`（无边框、透明、不可缩放/移动/最小化/最大化/全屏、`skipTaskbar`、`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`backgroundThrottling: false`，加载 `wallpaper-input.html` / 开发服务器同名页面），`before-quit` 里 `wallpaperTextInput.dispose()`，避免浮窗让应用在主窗口退出后存活。
- 会话控制：`createTextInputOverlay`（`electron/wallpaper/textInputOverlay.cjs`，645 行）负责打开/关闭/移动浮窗、会话 id、ready 与焦点超时（字段 3 秒内不报到、显示后 1200ms 拿不到焦点则关闭并恢复字段）、结束动作 `submit | dismiss | blur | closed | failed`。
- 页面侧逻辑：`src/components/app/wallpaper-text-input/useWallpaperTextInput.ts`（232 行）聚焦检测、会话生命周期、监听 `wallpaper-text-input-event`；`wallpaperTextInputDom.ts`（321 行）采集字段内容框/计算样式/`::placeholder`/`@font-face`，注入 `.wallpaper-text-input-source` 隐藏原字段的文字、占位符和光标；每 100ms 采样字段内容框，位置变化就 `reposition`。
- 浮窗页面：`wallpaper-input.html`（44 行）与 `src/wallpaper-input/main.ts`（218 行），只有 `#wallpaper-input-host` 和一个透明 textarea，按字段样式重画文字，输入时发 `changed`，Enter/Escape/失焦发 `commit`。
- 键盘规则：单行 Enter 提交所在表单；Escape（输入法组合中除外）以合成 `keydown` 交还页面；失焦、字段移除、页面滚动/缩放、切窗口、主窗口隐藏或重建、关闭壁纸模式都会结束会话并销毁浮窗。
- 限制：字段值超过 **20000 字符**不开浮窗；**Wayland** 上无法给顶层窗口定位，不启用（文本字段保持旧行为）；值只从浮窗写回页面（页面 `onChange` 里的过滤/截断/补全不会回流到浮窗，下一次输入会整段覆盖）。
- 文档：`docs/wallpaper-mode.md` 把「键盘/IME 不可达」改为「控制键不可达，文本输入走输入浮窗」，并补第 4 条交互边界与已知局限（Wayland、>20000 字符）。

### 2.3 涉及文件清单

| 类别 | 文件 | 行数 |
|---|---|---|
| 主进程 | `electron/wallpaper/textInputOverlay.cjs`（新） | +645 |
| 主进程 | `electron/wallpaperTextInputPreload.cjs`（新，只暴露浮窗自己的 4 条消息） | +22 |
| 主进程 | `electron/main.cjs` | +63 |
| 预加载 | `electron/preload.cjs` | +12 |
| 页面逻辑 | `src/components/app/wallpaper-text-input/useWallpaperTextInput.ts`（新） | +232 |
| 页面逻辑 | `src/components/app/wallpaper-text-input/wallpaperTextInputDom.ts`（新） | +321 |
| 页面入口 | `src/App.tsx` | +3 |
| 浮窗页面 | `wallpaper-input.html`（新） | +44 |
| 浮窗页面 | `src/wallpaper-input/main.ts`（新） | +218 |
| 类型/声明 | `src/types/wallpaperTextInput.ts`（新） | +133 |
| 构建 | `vite.config.ts`（新增 `rollupOptions.input.wallpaperInput`）、`src/vite-env.d.ts` | +2 / +13 |
| 登记/模型 | `dev/dedicatus/ipcChannels.mjs`（4 个新通道）、`dev/dedicatus/formalModels.mjs`（登记 `textInputOverlay.cjs` 形式化模型） | +4 / +5 |
| 文案 | `src/i18n/locales/{en,in,vi,zh-CN}.ts`（各改 3 条已有文案，无新键） | 3 行/份 |
| 文档 | `docs/wallpaper-mode.md`（含 `84464a81d` 的 1 行跟进） | +11 / −8 |
| 测试 | `test/formal/wallpaperTextInputOverlay.model.test.ts`（新，369 行）、`test/unit/components/wallpaperInputPage.test.ts`（新，72 行）、`test/unit/components/wallpaperTextInput.test.ts`（新，372 行）、`test/unit/components/wallpaperTextInputDom.test.ts`（新，216 行）、`test/unit/electron/wallpaperTextInputOverlay.test.ts`（新，476 行） | 5 个新测试文件 |

### 2.4 IPC / 通道 / 预加载

`dev/dedicatus/ipcChannels.mjs` 新增 4 条（均 `level: 'first-party'`）：

```js
'wallpaper-text-input-close': { level: 'first-party', why: '关壁纸模式的输入浮窗，只给主窗口（守卫 + open 里再核对主窗口）' },
'wallpaper-text-input-open': { level: 'first-party', why: '开壁纸模式的输入浮窗，只给主窗口（守卫 + open 里再核对主窗口）' },
'wallpaper-text-input-overlay': { level: 'first-party', why: '输入浮窗自己的页面发来按键结果，按它的 webContents 校验' },
'wallpaper-text-input-reposition': { level: 'first-party', why: '输入浮窗跟随字段的位置变化，只认会话所属的主窗口' },
```

另有主进程 → 页面的 `wallpaper-text-input-event` 与主进程 → 浮窗的 `wallpaper-text-input-init`（不走 invoke 注册表项）。

`electron/preload.cjs` 向页面暴露：

```js
wallpaperTextInput: {
    open: (request) => ipcRenderer.invoke('wallpaper-text-input-open', request),
    close: (sessionId) => ipcRenderer.invoke('wallpaper-text-input-close', sessionId),
    reposition: (request) => ipcRenderer.send('wallpaper-text-input-reposition', request),
    onEvent: (callback) => { /* ipcRenderer.on('wallpaper-text-input-event', ...) */ },
}
```

`electron/wallpaperTextInputPreload.cjs` 向浮窗暴露 `window.wallpaperInput`，只有 `ready()`、`changed(message)`（附带 `kind: 'changed'`）、`commit(message)`（附带 `kind: 'commit'`）、`onInit(callback)` 四条；`kind` 放在展开之后，调用方不能通过 spread 改写。

**存储键**：本 PR 没有新增持久化存储键，未改 `dev/dedicatus/storageKeys.mjs` / storeContract 快照。`src/types/wallpaperTextInput.ts` 里的 `sessionId` 等是运行时协议类型，不是持久化键。

### 2.5 本地不取的理由

1. **用户决定**：用户明确拍板本 PR 不取（`feat/b14-docs` 只记录，不移植）。
2. **本地架构差异**：
   - 本仓壁纸模式**仅支持 Windows**（`docs/wallpaper-mode.md`：「Linux / macOS 路径已删除」），`electron/wallpaper/` 只有 5 个 Windows 相关文件：`wallpaperDisplay.cjs`、`wallpaperEntryRequest.cjs`、`windowsWallpaperController.cjs`、`windowsWallpaperMouse.cjs`、`windowsWallpaperTarget.cjs`。
   - 本地没有 `src/hooks/useMacWallpaperHitRegions.ts`、`electron/wallpaper/macWallpaperHitPanels.cjs` 等 macOS 路径；上游 PR 的跨平台说明、Wayland 禁用分支在本地没有落点。
   - 本仓只有 3 份语言文件（`en.ts` / `in.ts` / `zh-CN.ts`，没有 `vi.ts`）；上游文案改动涉及 4 份。
   - 本仓 `electron/main.cjs` 与 `electron/preload.cjs` 已因去掉在线/模组等能力分叉；`test/formal/` 与 explorer 已有，但 `dev/dedicatus/formalModels.mjs` 尚未迁入（新模型清单无处登记）。
   - 本仓 `docs/wallpaper-mode.md` 当前明确写着「键盘/IME 不可达」，取用本 PR 需要重写这段契约和交互边界，而不是单纯加一个 hook。
   - 本仓 `src/App.tsx`、IPC 登记表、`vite.config.ts`、i18n、d.ts 都要按本地现状手工解冲突/重挂。
3. **工作量与风险**：
   - 上游 24 文件约 3.2k 行（其中测试约 1.5k 行），核心是跨主进程/页面/浮窗三份文档的窗口生命周期协议；本地移植仍需适配 IPC 登记、正式测试、3 语种文案、Windows-only 壁纸路径与本地打包构建。
   - 风险集中在 WorkerW 壁纸窗口下的焦点/输入法、浮窗与主窗口抢焦点、`sessionId` 竞态、窗口在 `before-quit` 不泄露、多显示器/DPI 坐标与缩放、以及训练资料里已记录的「窗口看起有焦点却吞掉点击」类回归；需在真实 Windows 壁纸模式（含输入法、托盘退出、崩溃重载）下逐项验收，成本高且当前用户不要求此功能。
4. **以后重新考虑的前置条件 / 适配点**：
   - 明确本地 Windows 壁纸模式下需要文本输入的产品需求；确认不需要 macOS/Linux/Wayland 分支（可删掉相关分支与文档句）。
   - 在本地 `electron/main.cjs` 挂 `createTextInputOverlay` / `registerTextInputOverlayIpc` / `createWallpaperTextInputWindow` / `loadWallpaperTextInputPage` 与 `before-quit` 的 `dispose()`；核对本地 `isWallpaperModeEnabled`、窗口重建、壁纸 helper 的输入转发与本地 `ipcAccessGuard` 守卫。
   - 在本地 `dev/dedicatus/ipcChannels.mjs` 登记 4 个新通道，按本地 `electron/preload.cjs` 结构暴露 `wallpaperTextInput`，按本地 `src/vite-env.d.ts` 加声明，`vite.config.ts` 加 `wallpaper-input.html` 入口。
   - 仅补 `en` / `in` / `zh-CN` 三语文案；按本地规则更新 `docs/wallpaper-mode.md`，测试按本地结构放置（本地无 `test/formal` 则去掉形式化模型文件或先引入该基础设施）。
   - 验收至少覆盖：Windows 壁纸下点文本框弹浮窗、中文输入法组合、Enter 提交/Escape 返回、字段滚动/动画/变宽时跟随、失焦/切窗/隐藏主窗/退出壁纸均销毁浮窗、程序退出无孤儿窗、多屏与缩放、20000 字符阈值。

---

## 三、PR #1359：字体笔画（雾笺 / 浮名 / 流光 / 云阶 / 心象手写 CJK 歌词）

### 3.1 提交与身份

- PR：**#1359**，标题 `字体笔画：雾笺 / 浮名 / 流光 / 云阶 / 心象按笔顺手写 CJK 歌词`，来源 `chthollyphile/feat/nebbia-font-handwriting`。
- 合并提交：`9e05acfed7d7906458657252671d39cf02f06b22`
  - 作者：`冬霧 <123xiatong@gmail.com>`，时间 `2026-12-20 15:48:50 +0800`
  - 父提交：`d254fac3e97ad31454be769725a9279748f48adf`（#1496 合并）、`9c95d22db860d12ef48a61dab16cdc3c70420b32`（分支最后提交）
  - 标题：`Merge pull request #1359 from chthollyphile/feat/nebbia-font-handwriting`
- 分支提交数：**56 个提交**（含 2 个把 main 合入分支的 merge：`57fd855d0`「合并 main 到 feat/nebbia-font-handwriting」、`aab743b21`「Merge remote-tracking branch 'origin/main' into pr-1359」），其中**54 个非 merge 提交**。
- 作者：绝大多数功能提交作者为 `lantudou <lantudiy@MacBook-Pro-5.local>`（2026-11-26～27）；最后收尾与模型分发改动由 `chthollyphile` 完成（2026-12-12、2026-12-20）。
- 总统计：**116 文件，+10519 / −208；65 个新文件**。

#### 关键子提交

| 日期 | 提交 | 作者 | 内容 |
|---|---|---|---|
| 2026-11-26 | `7281d6022` | lantudou | `strokesWgsl: full6 WGSL runtime (encoder, batched decode step) and dev shell`：full6 权重 WGSL 运行时与 dev shell |
| 2026-11-26 | `f3663b3d5` | lantudou | `strokesWgsl: own1 forward, owners argmax and the nearest-vertex reveal projection` |
| 2026-11-26 | `fb92f7445` | lantudou | `strokesWgsl: own input raster (cv2.line port, bitwise), f64 time axis, pool, segment projection` |
| 2026-11-26 | `e5829ad05` | lantudou | `strokesWgsl: remove own1, own2 is the only ownership model`（own2 成为唯一归属模型） |
| 2026-11-26 | `567e97ec4` | lantudou | `雾笺: write CJK lyrics in the chosen font with the bihua stroke models` |
| 2026-11-26 | `386b6f9dd` | lantudou | `雾笺: hiragana also goes through the stroke models`（假名也走笔画模型） |
| 2026-11-26 | `96189b674` | lantudou | `字体笔画: 服务层起步（字体键、光栅挪入服务、轮廓、归属图透出）` |
| 2026-11-26 | `717bd4358` | lantudou | `字体笔画: 服务层（存储、内存工作集、需求、预备服务、公共入口）、清除命令、缓存管理占用` |
| 2026-11-26 | `e7267dbd4` | lantudou | `Download 雾笺 stroke weights from Hugging Face on demand.`（运行时下载；后被 `9c95d22db` 改成随包） |
| 2026-11-26 | `9ed689a2b` | lantudou | `字体笔画: canvas 写字（每笔裁到自己的轮廓里画笔刷、字 source-in）和通用书写时序` |
| 2026-11-26 | `6ca35e549` | lantudou | `字体笔画: 使用方可以把自己显示的文本报给服务，雾笺报本首的字` |
| 2026-11-27 | `205c58108` | lantudou | `字体笔画: DOM 写字（SVG 遮罩）` |
| 2026-11-27 | `937a2962a` | lantudou | `字体笔画: 流光 / 云阶 / 心象各加「手写笔画」开关` |
| 2026-11-27 | `7b98753c0` | lantudou | `流光 / 云阶: 手写笔画` |
| 2026-11-27 | `dfdfd81f4` | lantudou | `心象: 手写笔画` |
| 2026-11-26 | `1e5668b25` | lantudou | `浮名: 手写笔画开关，正在唱的汉字按笔顺写出来` |
| 2026-11-27 | `6b3a45b2d` | lantudou | `字体笔画: 按显示字重推理、每个字体 × 字重各存一份，删掉 400 推理再膨胀的规则` |
| 2026-12-12 | `1dd752eaf` | chthollyphile | `fix(字体笔画): 预备服务一步出错按临时失败退避，没有使用方时不排重试，并加形式化模型` |
| 2026-12-12 | `0f3e4428b` | chthollyphile | `fix(字体笔画): 笔顺权重通道只给第一方窗口，下载失败后十分钟内不再联网`（下载冷却随 `9c95d22db` 删除） |
| 2026-12-12 | `010c2e1b8` | chthollyphile | `fix(字体笔画): full6 交叉注意力的查询缓冲改名，模型版本单测改为执行代码取值` |
| 2026-12-20 | `9c95d22db` | chthollyphile | `feat(字体笔画): 笔顺模型随安装包分发，不再运行时下载`（最终分发方式） |

#### 最后的模型分发改动 `9c95d22db`（19 文件，+197 / −351）

- `shared/modelManifest.json` 加两条模型（见 3.4），每个模型可带自己的 `urls`。
- `build/fetchModels.mjs` 的下载地址改为 `model.urls ?? manifest.mirrors`。
- `package.json` 的 `extraResources` 带上两个模型文件和 `build/strokesModels.LICENSE.md`（落到安装包 `models/`，即 `models/strokes-LICENSE.md`）。
- `electron/analysis/host.cjs` 改成只从模型目录读，删除 `electron/analysis/strokesModelFetch.cjs` 运行时下载模块及对应单测（`test/unit/electron/strokesModelFetch.test.ts`，原 82 行删除）、下载失败冷却与 `dev/dedicatus/testFileReads.mjs` 一行。
- `electron/analysis/modelPaths.cjs` 增两个模型条目；`src/services/fontStrokes/fontStrokesKey.ts`、`fontStrokesPlanner.ts`、`index.ts` 去掉「首次使用时下载模型」的提示/注释；模型版本改与 manifest 钉住的上游提交核对。

### 3.2 涉及文件清单

#### 新增生产文件（除测试与 dev 工具外）

| 模块 | 文件 | 说明 |
|---|---|---|
| 许可 | `build/strokesModels.LICENSE.md`（+15） | CC BY-NC-ND 4.0 与权利人授权说明（原文见 3.4） |
| 推理运行时 | `src/services/analysis/strokesWgsl/full6.ts`（+337）、`full6Graph.ts`（+295）、`graph.ts`（+195）、`hostMath.ts`（+97）、`kernels.ts`（+566）、`kernelsOwn2.ts`（+303）、`kernelsSeq.ts`（+399）、`layers.ts`（+128）、`own2.ts`（+389）、`ownInput.ts`（+366）、`packed.ts`（+123）、`strokesJob.ts`（+92） | 12 个文件，WebGPU/WGSL 的 full6 + own2 推理与打包权重解析 |
| 笔画服务 | `src/services/fontStrokes/index.ts`（+86）、`fontStrokesKey.ts`（+100）、`fontStrokesCodec.ts`（+127）、`fontStrokesDemand.ts`（+108）、`fontStrokesMemory.ts`（+74）、`fontStrokesOutline.ts`（+317）、`fontStrokesPlanner.ts`（+273）、`fontStrokesRaster.ts`（+131）、`fontStrokesStore.ts`（+223） | 9 个文件，公共入口、字体键、编解码、需求、内存工作集、轮廓、调度规划、光栅化、IndexedDB 存储 |
| 通用写画渲染 | `src/components/visualizer/fontStrokes/strokeWriteCanvas.ts`（+236）、`strokeWriteSlot.ts`（+97）、`strokeWriteSource.ts`（+28）、`strokeWriteSvg.ts`（+302）、`strokeWriteTiming.ts`（+94）、`useStrokeWriteSource.ts`（+38） | 6 个文件，canvas/DOM SVG 两种写字方式、时序、槽位、开关登记 |
| 流光/云阶共用 | `src/components/visualizer/glowWordHandwriting.tsx`（+114） | `GlowWord` 的 SVG 遮罩写字 |
| 心象 | `src/components/visualizer/cadenza/cadenzaHandwriting.ts`（+107） | 心象的笔画接线 |
| 浮名 | `src/components/visualizer/fume/fumeHandwriting.ts`（+39）、`useFumeHandwriting.ts`（+58） | 浮名 canvas 写字接线 |
| 雾笺 | `src/components/visualizer/nebbia/nebbiaFontAlong.ts`（+141）、`nebbiaFontField.ts`（+88）、`nebbiaFontGlyph.ts`（+62）、`nebbiaFontLines.ts`（+142）、`nebbiaGlyphShape.ts`（+27）、`nebbiaSceneUpdate.ts`（+28） | 雾笺按笔画服务的轮廓/墨量重建字形并按句更新 |
| dev 原型 | `dev/strokes-wgsl/harness.ts`（+227）、`main.cjs`（+75）、`node.ts`（+24）、`outlineProbe.ts`（+238）、`own2Checks.ts`（+352）、`penWidthProbe.ts`（+217）、`refData.ts`（+79）、`workerCheck.html`（+4）、`workerCheck.ts`（+65） | 9 个文件，WGSL 原型/探针/基准（非应用运行时） |

#### 修改的共享面文件

- 模型/打包/IPC：`build/fetchModels.mjs`、`shared/modelManifest.json`（+40/−5）、`package.json`（+7/−1）、`electron/analysis/host.cjs`（+21）、`electron/analysis/modelPaths.cjs`（+7/−2）、`electron/preload.cjs`（+1）、`dev/dedicatus/ipcChannels.mjs`（+1）、`dev/dedicatus/formalModels.mjs`（+5）、`src/vite-env.d.ts`（+2）。
- 分析/服务：`src/services/analysis/beatThisGpu.ts`（+82/−4）、`src/services/analysis/htdemucsWgsl/kernels.ts`（+4/−4）、`src/workers/beatThisGpu.worker.ts`（+33/−2）、`src/services/db.ts`（+4）、`src/services/prefetchService.ts`（+8）、`src/types.ts`（+12）、`src/utils/appearanceCodec.ts`（+8）、`src/components/command-palette/commands/settingsCommands.ts`（+14）。
- 可视化：`GlowWord.tsx`（+9/−3）、`wordGlow.ts`（+9）、`settingsPanels.tsx`（+21）、`cadenza/CadenzaSettingsPanel.tsx`（+21/−9）、`cadenza/VisualizerCadenza.tsx`（+35/−3）、`cadenza/cadenzaOverlayNodes.ts`（+11/−2）、`cadenza/cadenzaTypes.ts`（+3）、`cadenza/tuning.ts`（+11/−3）、`classic/Visualizer.tsx`（+11）、`classic/tuning.ts`（+3）、`fume/VisualizerFume.tsx`（+7）、`fume/fumeCanvasText.ts`（+152/−7）、`fume/fumeStage.ts`（+3）、`fume/fumeTextMeasure.ts`（+6/−1）、`fume/tuning.ts`（+3）、`fume/useFumeCanvasStage.ts`（+11/−5）、`nebbia/createNebbiaRuntime.ts`（+26/−4）、`nebbia/nebbiaGlUtils.ts`（+6）、`nebbia/nebbiaGlyphs.ts`（+65/−18）、`nebbia/nebbiaInk.ts`（+18/−8）、`nebbia/nebbiaScene.ts`（+56/−20）、`nebbia/nebbiaShaders.ts`（+3/−1）、`nebbia/nebbiaSegments.ts`（+14）、`partita/PartitaChunk.tsx`（+5/−1）、`partita/VisualizerPartita.tsx`（+10）、`partita/partitaLayout.ts`（+1）、`partita/tuning.ts`（+2）。
- i18n：`src/i18n/locales/{en,in,vi,zh-CN}.ts` 各 +5。
- 既有测试更新：`test/unit/command-palette/__snapshots__/commandRegistryContract.test.ts.snap`（+1）、`test/unit/visualizer/__snapshots__/storedSettingsPins.test.ts.snap`（+104/−104）、`test/unit/visualizer/visualSettingsImportExport.test.ts`（+7）。

#### 新增测试（18 个文件）

- `test/formal/fontStrokesPlanner.model.test.ts`（+231）
- `test/unit/services/fontStrokes/`：`fontStrokesCodec.test.ts`（+43）、`fontStrokesDemand.test.ts`（+84）、`fontStrokesOutline.test.ts`（+178）、`fontStrokesPlanner.test.ts`（+309）、`fontStrokesStore.test.ts`（+100）
- `test/unit/strokesWgsl/`：`hostMath.test.ts`（+75）、`ownInput.test.ts`（+127）、`packed.test.ts`（+80）、`params.test.ts`（+50）
- `test/unit/visualizer/`：`fumeHandwriting.test.ts`（+27）、`glowWordHandwriting.test.ts`（+49）、`nebbiaFontAlong.test.ts`（+104）、`nebbiaFontField.test.ts`（+71）、`nebbiaSceneUpdate.test.ts`（+74）、`strokeWriteCanvas.test.ts`（+132）、`strokeWriteSvg.test.ts`（+140）、`strokeWriteTiming.test.ts`（+115）

### 3.3 IPC / 预加载 / 存储键

#### IPC 与权重读取

- 新通道（`dev/dedicatus/ipcChannels.mjs`）：
  ```js
  'nebbia-strokes-gpu-weights': { level: 'first-party', why: '一次读出约 24 MB 的笔顺模型（宿主注入的来源校验，不可信来源回 null）' },
  ```
- `electron/analysis/host.cjs` 的 handler（`createSenderGuardedHandler`，不可信来源 `onUntrusted: () => null`）：
  ```js
  ipcMain.handle('nebbia-strokes-gpu-weights', createSenderGuardedHandler({ channel: 'nebbia-strokes-gpu-weights', isTrusted, onUntrusted: () => null, handler: async () => {
      const dirs = modelsDirs();
      const full6 = resolveModelFile(dirs, 'strokes_full6');
      const own2 = resolveModelFile(dirs, 'strokes_own2');
      if (!full6 || !own2) return null;
      try {
          const [a, b] = await Promise.all([fs.promises.readFile(full6), fs.promises.readFile(own2)]);
          return { full6: new Uint8Array(a.buffer, a.byteOffset, a.byteLength), own2: new Uint8Array(b.buffer, b.byteOffset, b.byteLength) };
      } catch (error) {
          console.warn('[strokes-gpu] could not read the stroke models', error);
          return null;
      }
  } }));
  ```
  两个文件缺任一返回 `null`（开发 checkout 未跑 `npm run models:fetch` 时也走这条路）；每次读取约 24 MB，只给第一方窗口。
- `electron/preload.cjs`：`getStrokesGpuWeights: () => ipcRenderer.invoke('nebbia-strokes-gpu-weights')`。
- `src/vite-env.d.ts`：`getStrokesGpuWeights?: () => Promise<{ full6: Uint8Array<ArrayBuffer>; own2: Uint8Array<ArrayBuffer> } | null>`。
- `electron/analysis/modelPaths.cjs` 的 `MODEL_FILES` 增 `strokes_full6: 'strokes-full6-wgsl.bin'`、`strokes_own2: 'strokes-own2-wgsl.bin'`；注释说明它们不在 `MODEL_NAMES`（`modelsPresent` 仍只回答分析功能），由笔画服务通过自己的 IPC 得知是否可用。

#### 存储键与缓存

- **没有新增浏览器本地存储键**，未改 `dev/dedicatus/storageKeys.mjs`。四个样式的新开关存在既有 tuning 设置的 `handwriting` 字段里；外观配置导出码（`src/utils/appearanceCodec.ts`）在既有 `classic` / `cadenza` / `partita` / `fume` 压缩结构中加短字段 `hw`（解压时 `=== true` 才开，缺省 false）：
  ```ts
  // 例：classic / cadenza / partita / fume 各自
  hw: (t as { handwriting?: boolean }).handwriting,
  handwriting: (o as { hw?: unknown }).hw === true,
  ```
- **独立缓存库**：`src/services/fontStrokes/fontStrokesStore.ts` 新建 IndexedDB/Dexie 数据库，库名 `FONT_STROKES_DB_NAME = 'folia-font-strokes'`（不动主库 schema）：
  - `fonts` 表：主键 `key`，值 `{ key, label, count, bytes, lastUsed }`；
  - `glyphs` 表：主键 `[fontKey, ch]`，值 `{ fontKey, ch, data, lastUsed }`；
  - 总量上限 `FONT_STROKES_MAX_BYTES = 50 * 1024 * 1024`（50 MB），超限按 `lastUsed` 从旧到新淘汰到 `EVICT_TARGET = 0.9`；`lastUsed` 一小时（`TOUCH_INTERVAL_MS = 60 * 60 * 1000`）内不重复写。
- 缓存计入与清除：
  - `src/services/db.ts` 的 `getCacheUsageByCategory` 把笔画库占用加进 `usage.analysis`；`clearCacheByCategory('analysis')` 调 `getFontStrokesStore().clearAll()`。
  - 命令面板新增 `clear-handwriting-stroke-cache`（`src/components/command-palette/commands/settingsCommands.ts`，仅 `platform: ['electron']`），执行 `getFontStrokesStore().clearAll()`；有 `onFontStrokesCleared` 通知内存工作集与预备服务重置。
- **笔画缓存键**（`src/services/fontStrokes/fontStrokesKey.ts`，不是浏览器存储键）：
  - `STROKES_MODEL_REV = '59909ddd'`（与 manifest 上游 Hugging Face 提交前 8 位一致），`FONT_STROKES_FORMAT = 3`；
  - 键形如 `` `m<rev>|f<格式>|<字体>|w<字重>` ``，字重取整并夹到 `100..900`（`normalizeFontStrokesWeight`）；字体部分区分上传字体 `u:<id>`、自定义系统字体族 `c:<族名>`、内置样式兜底 `b:sans|serif|mono`；按「字体 × 显示字重」各存一份。
  - 公共 API（`src/services/fontStrokes/index.ts`）：`registerFontStrokesConsumer({ fontKey, chars })`、`getFontStrokes(fontKey, ch)`、`subscribeFontStrokes`、`getFontStrokesUsage`、`clearFontStrokesCache`、`fontStrokesKeyOf`、`isModelChar`。

### 3.4 模型 manifest 与许可文件

#### `shared/modelManifest.json` 新增两条

| 字段 | `strokes_full6` | `strokes_own2` |
|---|---|---|
| file | `strokes-full6-wgsl.bin` | `strokes-own2-wgsl.bin` |
| bytes | `19608698` | `4009690` |
| sha256 | `24361ecb2f048fe91a188018644090b2d39f09a239cd771c3ab89d87861c142c` | `0dff64ec6b9a51b1782b2acebf358476aaa025b1c06fea9df0de388908404825` |
| enables | `fontStrokes` | `fontStrokes` |
| license | `CC BY-NC-ND 4.0, licensed to Folia for distribution in the app by the rights holder` | 同左 |
| upstream | `https://huggingface.co/lantudou/bihua/tree/59909dddf12ba3aadffb73dd1ecf71c48e1168b5` | 同左 |
| urls[0] | `https://github.com/chthollyphile/folia-major/releases/download/models-v1/{file}` | 同左 |
| urls[1] | `https://hf-mirror.com/lantudou/bihua/resolve/59909dddf12ba3aadffb73dd1ecf71c48e1168b5/full6/full6-folia.bin` | `https://hf-mirror.com/lantudou/bihua/resolve/59909dddf12ba3aadffb73dd1ecf71c48e1168b5/own2/own2-folia.bin` |
| urls[2] | `https://huggingface.co/lantudou/bihua/resolve/59909dddf12ba3aadffb73dd1ecf71c48e1168b5/full6/full6-folia.bin` | `https://huggingface.co/lantudou/bihua/resolve/59909dddf12ba3aadffb73dd1ecf71c48e1168b5/own2/own2-folia.bin` |
| note | bihua full6（lantudou），上游自己的 fp16 导出 `full6-folia.bin`：字形位图 → 按书写顺序的笔轨迹；以整包文件供渲染端 `src/services/fontStrokes` 读取 | bihua own2（lantudou），上游自己的 fp16 导出 `own2-folia.bin`：把字形每个墨像素归属到 full6 的一条轨迹；与 full6 一起被同一运行时读取 |

- 两个文件合计 **23,618,388 字节（约 22.52 MiB）**。
- 自 `9c95d22db` 起，上游把两份权重和 `build/strokesModels.LICENSE.md` 打进安装包 `models/`（`package.json` 的 `extraResources` 包含两个 `.bin`，并把许可文件落到 `models/strokes-LICENSE.md`）；运行时不再下载，`build/fetchModels.mjs` 的 `urlsFor(model)` 支持每个模型自带 `urls`。
- manifest 的 `_comment` 从「两个模型都是 MIT……CC-BY-NC 模型在 Folia 是 AGPL-3.0 时不可能列在这里」改成：Beat This! 和 htdemucs 是 MIT；两个 bihua 笔画模型是 CC BY-NC-ND 4.0，单看这一条会被挡在 AGPL 应用外，列在这里是因为**权利人授权给 Folia 随应用内分发**；授权只覆盖这些原文件、未修改、不单独出售。

#### `build/strokesModels.LICENSE.md` 原文摘要

原文（英文）：

> # bihua stroke-order models
>
> `strokes-full6-wgsl.bin` and `strokes-own2-wgsl.bin` in this folder are the bihua full6 and own2 models
> by lantudou (https://huggingface.co/lantudou/bihua, revision 59909dddf12ba3aadffb73dd1ecf71c48e1168b5),
> the upstream's own `full6/full6-folia.bin` and `own2/own2-folia.bin`, unmodified.
>
> They are published under the Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International
> licence (https://creativecommons.org/licenses/by-nc-nd/4.0/). The rights holder licenses them to Folia for
> distribution as part of the app. They are not covered by Folia's AGPL-3.0 licence, and that permission
> does not extend to using, modifying or redistributing them apart from Folia.
>
> ---
>
> `strokes-full6-wgsl.bin` 和 `strokes-own2-wgsl.bin` 是 lantudou 的 bihua 笔顺模型 full6 和 own2（上游原文件，未改动）。
> 它们按 CC BY-NC-ND 4.0 发布，经权利人授权随 Folia 分发；不属于 Folia 的 AGPL-3.0 许可范围，授权也不延及脱离 Folia 单独使用、修改或再分发。

要点：
1. 模型上游为 lantudou 的 bihua（Hugging Face revision `59909dddf12ba3aadffb73dd1ecf71c48e1168b5`），两个文件是上游自己的 `full6-folia.bin` / `own2-folia.bin`，**未修改**。
2. 许可为 **CC BY-NC-ND 4.0**（署名-非商业性使用-禁止演绎 4.0 国际）：非商业、禁止演绎。
3. 权利人单独授权给 **Folia**（上游应用）随应用分发；**不在 Folia 的 AGPL-3.0 范围内**，且该授权不延及脱离 Folia 的使用、修改或再分发。

### 3.5 视觉样式接入点

- **公共渲染**：
  - `src/components/visualizer/fontStrokes/strokeWriteTiming.ts`：书写窗口夹在 `WRITE_MIN_SECONDS = 0.3` 与 `WRITE_MAX_SECONDS = 1.0` 秒之间；用缓出三次曲线，字未开始且已决定手写时状态为 `'hidden'`（不画），开写后返回 0..1 进度；一个字的「是否用笔画」在首次被看到时冻结（`decisions` Map），没有笔画就保持普通画法，已显示的字不会因笔画晚到而消失；`resolveStrokeProgress` 按各笔权重（通常长度）分配笔画进度。
  - `strokeWriteSvg.ts`（DOM/SVG 遮罩写字）与 `strokeWriteCanvas.ts`（canvas 每笔裁到自己的轮廓里画笔刷、`source-in`）分别服务不同样式的渲染方式。
  - `useStrokeWriteSource.ts`：开关打开时向服务登记 `registerFontStrokesConsumer({ fontKey, chars })`，`chars` 是整首歌词文本；关闭时返回 `null`、不登记。
- **雾笺 Nebbia**（`src/components/visualizer/nebbia/`）：`createNebbiaRuntime.ts` 构造时取 `fontStrokesKeyFor(theme)`（仅在 `theme.fontFamily?.trim()` 有自定义歌词字体时登记；默认字重常量 `NEBBIA_FONT_WEIGHT = 600`），持有 `NebbiaFontLines`，`beforeBuild`/`afterBuild` 登记与分批；字体/主题变化触发 `setFontStrokesKey`；`nebbiaFontGlyph.ts` 用笔画服务存下的中线轮廓 + 当前字重 `renderCanon` 的墨量重建雾笺字形，`nebbiaFontAlong.ts` 还原笔迹上的墨量，`nebbiaFontLines.ts` 按句更新，`nebbiaSceneUpdate.ts`/`nebbiaScene.ts`/`nebbiaGlyphs.ts`/`nebbiaInk.ts` 接入。
- **浮名 Fume**（`src/components/visualizer/fume/`）：`useFumeHandwriting.ts` + `fumeHandwriting.ts`；`VisualizerFume.tsx` 把 `handwriting` 传给 `FumeStageScene`（`fumeStage.ts`），`fumeCanvasText.ts`、`fumeTextMeasure.ts`、`useFumeCanvasStage.ts` 接 canvas 手写；`tuning.ts` 读写 `handwriting`（旧存档缺省 false，只认布尔）。
- **流光 Classic / 云阶 Partita**（共用 `GlowWord`）：`classic/Visualizer.tsx` 与 `partita/VisualizerPartita.tsx` 分别用 `useStrokeWriteSource(tuning.handwriting === true && showText && !staticMode, theme, resolveThemeFontWeight(theme, 700), lines)`；`GlowWord.tsx` 接 `handwriting?: StrokeWriteSource | null`，内部 `useGlowWordHandwriting`（`glowWordHandwriting.tsx`）把正文层和光晕层的汉字/假名包成 inline-block span，按字形遮罩写出来；`wordGlow.ts` 增加手写时的光晕滤镜处理。`classic/tuning.ts`、`partita/tuning.ts` 增加 `handwriting` 解析与合并；`settingsPanels.tsx` 给 Classic 加开关。
- **心象 Cadenza**：`cadenzaHandwriting.ts` + `cadenzaOverlayNodes.ts` + `VisualizerCadenza.tsx`；`CadenzaSettingsPanel.tsx` 新增「文本」设置组（`options.handwriting` / `options.handwritingHint` 开关）；`cadenza/tuning.ts` 的 `read`/`merge`/`reset` 同步 `handwriting`；`cadenzaTypes.ts` 补类型。
- **`src/types.ts`**：`ClassicTuning`、`CadenzaTuning`、`PartitaTuning`、`FumeTuning` 各加 `handwriting?: boolean`（Fume 为必填布尔），默认均为 `false`（`DEFAULT_*_TUNING`）。
- **i18n**：四份语言各加 5 行：命令面板 `clear-handwriting-stroke-cache` 的标题/描述；`options.handwriting`、`options.handwritingHint`；`options.fumeHandwriting`、`options.fumeHandwritingHint`。中文文案强调「按笔顺写出正在唱的汉字和假名，用笔顺模型生成」。
- **GPU 调度（`src/services/analysis/beatThisGpu.ts`）**：`GpuModel` 扩为 `'beat_this' | 'htdemucs' | 'strokes'`；`FIRST_GUESS_BYTES.strokes = 120 * 1024 * 1024`（120 MB 首估），`MODEL_IDLE_MS.strokes = 60_000`；新增 `runStrokesGpu(imgs, options)`（`STROKES_GPU_BATCH = 8`）与 `strokesGpuUnavailable()`；`startStrokes()` 通过 `window.electron.getStrokesGpuWeights()` 取两份整包权重，交给 worker `load`；`src/workers/beatThisGpu.worker.ts` 新增 `StrokesJob` 分支、`'strokes'` 的 load/run/unload；`src/services/analysis/htdemucsWgsl/kernels.ts` 小改。
- **歌词预取通知**：`src/services/prefetchService.ts` 新增 `subscribePrefetchedLyrics(listener)`，预取到 `data.lyrics` 时通知笔画预备服务提前算后两首。

### 3.6 本地不取的理由

1. **用户决定**：用户明确拍板本 PR 不取。
2. **许可与本地模型分发政策（核心）**：
   - 本仓 `package.json` 的 `"license"` 为 **AGPL-3.0**。两份笔画模型是 **CC BY-NC-ND 4.0**（非商业 + 禁止演绎）；上游说明明确写「not covered by Folia's AGPL-3.0 licence」，权利人的分发授权只针对 **Folia** 且限于「随应用分发、原文件、不修改、不单独出售」。
   - 本仓 `shared/modelManifest.json` 自己的规则是：「A CC-BY-NC model could never be listed here while Folia is AGPL-3.0 - see the licence field.」当前清单里的 beat_this / htdemucs 是 MIT，align_en 是 CC-BY-4.0。
   - 本仓是 `folia-lite`（独立 fork/productName `Folia`、AGPL-3.0），不是该授权文本里被点名的「Folia」主体；直接随包分发这两份 CC BY-NC-ND 权重需要向权利人确认授权是否覆盖 folia-lite，不能默认继承上游的授权。若沿用本地「用户自管模型」方案，用户自行提供权重虽然绕开「我们分发」，但 NC-ND 本身仍限制商业使用与修改，需单独评估且要由用户自备/导入，不能作为随包功能默认提供。
   - 本地模型分发政策（`docs/plans/optional-assets.md` 第六节结论、`docs/packaging.md`）：beat_this / htdemucs / align-en / align-zh 等全部**改为不随包**，权重放 `<data>/components/models`（用户自备、组件页下载或导入）；`packaging/portable/electron-builder.json` 的 `extraResources` 不带任何 `.bin`。而上游 #1359 最终提交 `9c95d22db` 恰恰把两份笔画模型和 LICENSE 打进安装包（新增约 23.6 MB），方向与本仓相反。若要跟，需重做模型分发路径，并先解决许可。
3. **本地架构差异**：
   - 本仓没有 `src/services/analysis/strokesWgsl/`、`src/services/fontStrokes/`、`src/components/visualizer/fontStrokes/`、`dev/strokes-wgsl/`；`test/formal/` 与 explorer 已有，但 `dev/dedicatus/formalModels.mjs` 尚未迁入；`src/services/analysis/beatThisGpu.ts` 当前只支持 `beat_this` 与 `htdemucs` 两个 GPU 模型；`src/workers/beatThisGpu.worker.ts` 没有 `StrokesJob` 分支。
   - 本地 `build/fetchModels.mjs` 的 `urlsFor(model)` 只处理 `kind === 'directory'` 与 `manifest.mirrors`（`build/fetchModels.mjs:60-62`），不支持上游新增的逐模型 `urls` 字段；本地 `shared/modelManifest.json` 的结构已加入 `kind: "directory"` 与 `files[]`，与上游版本分叉。
   - 本地 `electron/analysis/host.cjs`、`electron/analysis/modelPaths.cjs`、`electron/preload.cjs` 已按本地组件/模型方案分叉（`modelsDirs()`、`resolveModelFile`、`getModelsDirs` 等）；`src/services/db.ts`、`src/types.ts`、`src/utils/appearanceCodec.ts`、`src/components/command-palette/`、`src/components/visualizer/*` 均有本地改动。
   - 本地只有 3 份语言文件（无 `vi.ts`）；本地没有上游 `test/unit/visualizer/fumeHandwriting` 等对应测试骨架，形式化模型测试无登记处。
   - 本仓支持 5 个目标样式目录（`classic`、`cadenza`、`fume`、`nebbia`、`partita` 均存在，以及 `GlowWord.tsx`），但接入点仍要逐个手工合并（上游同批还改了 `partita`、`nebbia` 的多个共享文件）。
4. **工作量、风险与成本**：
   - 上游 116 文件约 10.5k 行、65 个新文件，包含一整套 WebGPU 推理运行时（`strokesWgsl/` 12 文件约 3.1k 行）、笔画服务（9 文件约 1.4k 行）、6 个渲染文件、5 个样式的接线、18 个新测试；即使本地去掉 `dev/strokes-wgsl` 原型（9 文件）与形式化测试（本仓无基础设施），仍是大规模跨层移植，估计需要数天到一周以上，且要按本地 3 语种、模型分发、IPC 登记表、打包配置逐项适配。
   - 风险：WebGPU 可用性与显卡差异、`FIRST_GUESS_BYTES.strokes = 120 MB` 与 512 MB GPU 预算、独立 IndexedDB 库 `folia-font-strokes` 的 50 MB 配额/淘汰/清除路径、显示字重与字形缓存一致性、5 个样式的逐帧时间同步、字体上传/自定义系统字体回退、打包体积增加 23.6 MB 以及许可合规；没有任何本地实机验收数据，回归面远大于实际功能收益。
5. **以后重新考虑的前置条件 / 适配点**：
   - **先解决许可**：向 lantudou（权利人）确认是否允许 `folia-lite` 随应用分发这两份 CC BY-NC-ND 4.0 权重，或改用许可兼容的替代模型（MIT/CC-BY 等），或明确只走「用户自管模型」并停止随包分发；在此之前不得把模型写入本地 manifest 的随包条目。
   - **按本地模型方案落地**：若保留本地「用户自备」路线，需要在本地 `shared/modelManifest.json` 增加 `kind`/`files` 适配或对应组件条目、扩展 `build/fetchModels.mjs` 的 `urlsFor`、在 `docs/plans/optional-assets.md`/组件页登记为可选组件，并把 `<data>/components/models` 的读取路径接入 `electron/analysis/host.cjs` / `modelPaths.cjs`；若决定随包，则修改 `packaging/portable/electron-builder.json` 的 `extraResources`、许可文件落点（`models/strokes-LICENSE.md`）与 `docs/packaging.md` 的体积账。
   - **GPU/服务适配**：扩本地 `src/workers/beatThisGpu.worker.ts` 与 `src/services/analysis/beatThisGpu.ts`（加 `'strokes'` 模型、`runStrokesGpu`、`strokesGpuUnavailable`、预算与空闲回收），移植 `strokesWgsl/` 与 `fontStrokes/`，在 `dev/dedicatus/ipcChannels.mjs` 登记 `nebbia-strokes-gpu-weights`，在 `electron/preload.cjs` 加 `getStrokesGpuWeights` 并在 `src/vite-env.d.ts` 补类型；确认本地 `createSenderGuardedHandler` / `isTrustedSender` 语义。
   - **界面适配**：5 个样式的 `tuning.ts`/设置面板/types 增加 `handwriting`，`appearanceCodec.ts` 增加 `hw`，补 `en`/`in`/`zh-CN` 三语文案（`options.handwriting*`、`options.fumeHandwriting*`、命令面板 `clear-handwriting-stroke-cache`），登记/更新命令面板快照与 `storeContract`/`storedSettingsPins` 快照，更新 `src/services/db.ts` 的缓存占用与清空分类。
   - **测试与验收**：补齐本地可运行的单测/组件测试（本地有 `test/formal` 基础但缺 `dev/dedicatus/formalModels.mjs` 登记表，可先补登记或按技术选型去掉形式化模型），实机验收至少覆盖：有无 WebGPU 设备、不同显存、中文字体/上传字体/系统字体/内置字体、100–900 字重、汉字与假名、5 个样式开关与字号/缩放、冷启动首次计算与预取、缓存命中/淘汰/清除、歌曲切换/拖动/暂停后的书写时序、GPU 占用与空闲回收、安装包/用户目录占用与清除缓存占用。

---

## 四、本批「无本地对应 / 不适用 / 在线 / updater」未取 PR

本仓是纯本地播放器：没有在线音源、在线元数据搜索/匹配、模组系统（`src/mods/`、`electron/modSystem/`）、在线登录、自动更新（`electron-updater`）与 Spotify 适配。本批下列 PR 整笔不取：

| PR | 上游提交 | 日期 | 作者 | 标题 | 上游统计 | 本地不取原因 |
|---|---|---|---|---|---|---|
| #1513 | `af50163bf` | 2026-12-19 | chthollyphile | `fix(本地元数据): 文件夹批量匹配把只差歌手的候选交给用户确认（#1505）` | 25 文件，+511 / −94 | 改的是在线元数据搜索/匹配：`onlineMetadataSearchService.ts`、`localSongMetadataMatchService.ts`、`localLibraryFieldPlanWrites.ts`、`FolderAutoMatchEditor.tsx` 等本仓均不存在（本地没有在线元数据候选/匹配链路），文件夹自动匹配确认 UI 也无在线候选可确认。 |
| #1516 | `a2b475ac2` | 2026-12-20 | chthollyphile | `feat(bravais): 加「首页宽信息条」开关，关掉后宽屏也用原来的窄缝` | 22 文件，+142 / −10 | 只对上游 0.8.4 起「视口 ≥1100px 首页缝换成 272px 书背 + 双栏」的宽缝形态有意义；本地 `BravaisSeamHomeWide.tsx` 不存在，本地 `bravaisSeamTarget.ts`/墙面 store 是另一套（只有 `library_wall_look` 等键、没有 `homeWideSeam`），且本地没有 `settingsTransfer/settingDestinations.ts` 外观目的地表。加开关没有对应宽缝可回退。 |
| #1494 | `91d391edd` | 2026-12-14 | Claude | `fix(updater): 镜像回 200–599 以外的状态码时不再让主进程崩溃` | 3 文件，+194 / −8 | 改 `electron/main.cjs` 的更新检查与新增 `electron/netRequestText.cjs`；本地没有自动更新子系统（无 `electron-updater`、无更新检查 IPC），不存在「镜像状态码越界导致主进程 uncaughtException」的路径。 |
| #1524 | `6d2960f9b` | 2026-12-20 | chthollyphile | `fix(updater): 差分下载前删掉和 installer.exe 对不上的缓存 blockmap，更新日志写进 logs/updater.log` | 7 文件，+404 / −3 | 面向 `electron-updater` 的 Windows 差分下载缓存与更新日志；本地无自动更新（`electron/updateCachedBlockmap.cjs`、`electron/updateLog.cjs` 及 updater 均不存在）。 |
| #1512 | `5118772cf` | 2026-12-19 | chthollyphile | `feat(folium): 登录方式可以自带表单（Folium 2.3）` | 32 文件，+366 / −98 | 改 Folium 模组契约与在线登录页面（`src/mods/folium/`、`electron/modSystem/foliumShared.json`、`src/components/login/`、`src/services/onlineMusic/`）；本地模组系统和在线登录均已删除，无落点。 |
| #1470 | `b642aeb79` | 2026-12-13 | maimai993 | `feat(folium): 给 FoliumSong 补封面 URL` | 8 文件，+16 / −7 | 只改 Folium 模组 DTO/契约/文档（`src/mods/folium/`、`mods/folium.d.ts`、`docs/folium/*`、`electron/modSystem/foliumShared.json`）；本地无模组系统。 |
| #1523 | `76de49248` | 2026-12-20 | chthollyphile | `fix(spotify): Soloist 在结尾前几秒换到自己的下一首也算播完，不再暂停` | 4 文件，+175 / −7 | 改 Spotify 的 `sources/spotify/main/soloist.cjs` 与在线外部播放桥 `src/services/onlineMusic/externalPlayback.ts`；本地没有在线音源/Spotify/Soloist 与外部播放桥。 |

> 备注：本表只列本批中分类为「无本地对应 / 不适用 / 在线 / updater」的未取 PR；同批其余提交按各自判定另行处理，不在本文重复。

---

## 五、2026-12-27 复核：0.8.5–0.8.6 的 Miro/Nebbia 直接手写与可替代数据

本节记录用户 2026-12-27 复核「Miro / Nebbia 直接手写、字体笔画」时的盘点结论；**尚未改动代码**，Miro/Nebbia 直接手写仍未移植。

### 5.1 为什么不取上游链路

- 上游 0.8.5–0.8.6 的 Miro 与 Nebbia direct-glass / 直接手写依赖 `strokes-full6-wgsl.bin`、`strokes-own2-wgsl.bin` 等 FontStroke 权重和整套 `src/services/analysis/strokesWgsl/`、`src/services/fontStrokes/`、`src/components/visualizer/fontStrokes/` 加载/推理链路。`build/strokesModels.LICENSE.md` 说明权重的 CC BY-NC-ND 4.0 授权只覆盖「随 Folia 官方应用、原文件、不修改、不单独出售」，明确不延及脱离 Folia 的使用、修改或再分发；本仓是独立 fork `folia-lite`（AGPL-3.0），没有该授权，且本地 `shared/modelManifest.json` 本就禁止 CC-BY-NC 模型随包分发（权重走用户自备/组件页可选资产）。相关修改前还要求核验权利人账号。
- 第十四批已由用户明确拍板 **#1359 字体笔画不取**（见本文 3.6）；这次复核没有推翻该决定。在没有明确授权确认前，不把两份权重、`fontStrokes` 服务、WGSL 推理链路或 `getStrokesGpuWeights` 一类 IPC 搬进 folia-lite，也不能从上游安装包提取。
- 本地现状：没有 `src/components/visualizer/miro/`、`src/components/fontStrokes/`、`src/services/fontStrokes/`、`src/services/analysis/strokesWgsl/`；本地有 `src/components/visualizer/nebbia/`（雪天/白天等既有样式），但没有 FontStroke 探测与直接手写接线。

### 5.2 上游 Miro 的依赖

- 上游 Miro 本体约 6 个文件、584 行；`VisualizerMiro.tsx` 依赖 `useStrokeWriteSource`、`resolveSourceGlyphState`、`drawStrokeWriteGlyph`、`placeLeftMiddleGlyph`，`miroTiming.ts` 依赖 `resolveWriteWindowEnd`，因此不能只复制 Miro 文件，还要有替代的笔画数据与渲染层。
- 上游字体笔画卖点是「按用户当前选择的主题字体生成手写笔画」；替代的静态笔顺数据只能是固定字形，不能任意换字体或覆盖生僻字，二者不是等价替换。

### 5.3 可选替代数据（许可与限制）

| 方案 | 能做什么 | 限制 / 许可 |
|---|---|---|
| Make Me a Hanzi / Hanzi Writer Data | 简繁汉字笔画 SVG 路径、笔画中线、笔顺，约 9,000 字，可做逐笔书写动画 | 字形来自 Arphic 字体，数据按 Arphic Public License（APL）；Hanzi Writer 库本身 MIT。数据不是用户当前选择的字体。 |
| KanjiVG | 日文汉字及假名矢量笔画与笔顺 | CC BY-SA 3.0，有署名与相同方式共享义务；适合日文歌词或假名补位。 |
| CNS11643 全字库 | 台湾官方全字库，属性资料含笔顺，覆盖字量大 | 可按政府资料开放授权或 OFL 1.1 使用；格式重，需自行转换并核对目标字笔顺字段质量。 |
| 教育部笔顺资料 | 笔顺数据 | CC BY-NC-ND，不适合本项目直接采用。 |

参考：

- Make Me a Hanzi / Hanzi Writer Data：<https://github.com/skishore/makemeahanzi>、<https://www.npmjs.com/package/hanzi-writer-data>
- KanjiVG 许可：<https://kanjivg.tagaini.net/license.html>
- CNS11643 资料集：<https://www.cns11643.gov.tw/>

### 5.4 本地许可证与 `hanzi-writer-data@2.0.1` 实测

- 本仓 `package.json` 的 `"license"` 为 `AGPL-3.0`；根目录 `LICENSE` 是 GNU AGPL-3.0。
- `hanzi-writer-data@2.0.1` 声明 `"license": "SEE LICENSE IN ARPHICPL.TXT"`，tarball 内带 `ARPHICPL.TXT`（6,900 字节）。APL 的主要限制：
  - 原样分发需附带 `ARPHICPL.TXT`；
  - 如只保留常用字、转紧凑格式或拆分文件等修改数据，需在每个被修改文件写明变更说明，修改后的数据仍按 APL 提供，并保留生成脚本；
  - 不能把该数据重新声明为 AGPL/GPL 许可，应作为独立数据文件与许可证一起分发并保留独立归属；
  - 代码只读取数据、不修改数据时，风险主要来自数据文件本身的许可与声明，而不是调用代码的许可。
- 以上不是正式法律意见，按项目现有做法最稳妥的处理是：数据放独立目录、原始许可证随包走；做子集时附变更说明。
- 实测（从 npm tarball 解包；未写入 `package.json`，未新增依赖）：

| 指标 | 数值 |
|---|---|
| tarball | 13,484,680 字节（约 12.9 MiB） |
| 字符 JSON 数量 | 9,531 个（另有 package.json） |
| JSON 原始总量 | 32,137,382 字节（约 30.6 MiB） |
| 单字平均 | 约 3.37 KB |
| 全部 JSON 拼接后 `gzip -9` | 12,375,282 字节（约 11.8 MiB） |
| 当前便携版 7z | 100,082,661 字节（约 95.5 MiB） |
| 全量 9,531 字估算 | 安装后约 +31 MB，压缩包约 +12 MB（7z 约 +12%） |
| 3,500 个常用字子集估算 | 原始约 11.8 MB，压缩后约 4.5 MB，7z 约 +4.5% |

单字 JSON 结构为 `{ "strokes": [...], "medians": [...] }`（如 `一.json` 有一组 SVG 路径和一组中心线）；按 `medians` 的进度逐笔绘制 `strokes` 即可做逐笔动画。

### 5.5 原型范围与偏差

如果用户要做，建议走「Make Me a Hanzi 数据 + 轻量 SVG 笔画渲染」路线，不引 npm 运行时依赖，数据离线随包并提供懒加载，缺字回退普通文本；预计 6–8 个源码文件加数据与许可证（约 0.5–1 天可验证视觉与门禁）：

1. 新增 `src/components/visualizer/miro/miroStrokes.ts`：读字符数据、按 `medians` 进度绘制 `strokes`、完成字符定位，缺字时回退普通文字。
2. 改造 `VisualizerMiro.tsx`：去掉 FontStroke 导入，改用上述模块；移植 `miroPaper.ts`；把 `miroTiming.ts` 的书写结束时间改为本地实现。
3. 注册新模式：新增 `miro/entry.tsx`；`src/types/visualizerModes.ts` 加 `'miro'`；补 `ui.visualizerMiro` 与命令面板文案（en / in / zh-CN；本地无 vi 源文件）；更新注册表、命令面板与内置模式清单测试/快照。
4. 数据资源：选全量或 3,500 字子集，本地静态资源动态分片/懒加载，附带 `ARPHICPL.TXT` 和来源/变更说明；不新增 npm 运行时依赖、不产生出网请求。
5. 测试：移植并调整上游三条 Miro 时间线测试；补数据查找与缺字回退单测；跑 typecheck、相关测试、dedicatus、check-offline。

**不纳入原型**：`fontStrokes/*`、笔画模型权重、`getStrokesGpuWeights` 与 Nebbia 直接手写/直接玻璃（它们绕不开上游 FontStroke 权重及许可）。

**已知偏差与风险**：

- Miro 原本用 FontStroke 配合主题字体，替代方案用 Make Me a Hanzi 固定字形，视觉与上游不同，也不能跟随任意系统/主题字体变化。
- 3,500 字子集是对 APL 数据的修改，需附变更说明与许可声明；使用全量数据会明显增大安装体积与首屏/资源体积。
- 缺字只回退普通文本，不从网络补字；原型不是 0.8.6 原样对齐。
- 是否开工、用全量还是子集尚待用户确认；截至 2026-12-27 未产生代码改动。

### 5.6 现成轮子调研（2026-12-30）：Tegaki / Hanzi Writer / AnimCJK

用户追问「有没有更接近上游原生的轮子」后补充查证；本节只记录结论，**未改动代码**。结论：没有许可干净、又能与上游 FontStroke 等价的现成轮子；最接近的是 Tegaki。

| 方案 | 能做什么 | 能否跟主题 / 任意字体 | 许可、依赖与限制 |
|---|---|---|---|
| 上游 FontStroke（Miro / Nebbia 直接手写） | 按用户当前主题字体生成手写笔画并播放书写动画 | 能，原生用法 | 权重受 CC BY-NC-ND 4.0 限制，只授权随 Folia 官方版本分发；#1359 已决定不取 |
| **Tegaki**（<https://tegaki.ink/guides/rendering/>） | 任意字体文本生成手写动画：轮廓→骨架/中线→笔画配对→动画 bundle；自带渲染器、可外部控制 `time`，`HarfBuzz` shaping 与插件 | 能，但需要**按字体生成 bundle**；内置 `lxgw-wenkai` 简体中文只有最常用约 1000 字 + 拉丁，其他字体要用 studio/CLI 生成 | 代码 MIT（另需遵守所生成字体 bundle 的字体许可）；需新增 npm 依赖 `tegaki`（本地目前没有，按项目规则须用户批准）；只提供几何/栅格骨架与参考笔顺，笔顺质量与上游神经模型不是同一回事；Vite 开发时需 `optimizeDeps.exclude: ['tegaki']` |
| Hanzi Writer（MIT）+ `hanzi-writer-data`（APL） | 成熟笔顺动画/测验，固定楷体 SVG 笔画；`charDataLoader` 可换数据源 | 不能跟主题字体 | 数据许可 APL（见 5.3/5.4）；库 MIT，直接 `npm` 或自写 Canvas 均可 |
| AnimCJK（<https://github.com/parsimonhi/animCJK>） | 固定楷体逐笔动画；`svgsZhHans` 8,556 字、`svgsZhHant` 2,185 字、日文 7,368 字 + 假名 187、韩文 576 | 不能跟主题字体 | 图形/SVG 为 Arphic Public License，其余 LGPL；不是 npm 渲染库，要下载数据并自行做逐字动画同步，且要处理日/韩/假名分支 |
| 5.5 的 Make Me a Hanzi + 自写 SVG 渲染 | 固定字形的轻量逐笔绘制 | 不能跟主题字体 | 无新增 npm 依赖；需要自己写 `miroStrokes` 与时间线，做不到上游「任意字体书写」卖点 |

Tegaki 的工作管线（geometry）是：读取字体轮廓 → Delaunay → chordal axis → 中线 → 笔画配对 → RDP 简化；另一条 raster 管线用 Zhang-Suen 细化。笔画顺序参考 KanjiVG、Make Me a Hanzi、Hershey、Letterpaths 或自制数据，缺参考时按上到下、左到右估。它输出的是字形 bundle（`advance`、`duration`、每笔的 `[x, y, width]` 点、`delay`、`duration`、nib stamps 等），渲染时可按时间控制进度。这省掉了自己提取轮廓的活，但没有省掉「每个字体要先有 bundle」这一步。

对本仓的含义：

- 本地排版已支持任意系统字体与上传字体（`src/stores/useTypographySettingsStore.ts` / `src/utils/fontStacks.ts`），如果要求「像上游那样跟着当前字体写」，Tegaki 仍要为每个系统/上传字体生成 bundle，不能像 FontStroke 一样在运行时直接消费字体；固定字形方案（Hanzi Writer / AnimCJK / 自写 SVG）则必然不跟字体。
- 如果用户接受「内置/选定字体」并批准新增 MIT 依赖 `tegaki`，可先做一个小原型验证 Miro 场景的字形、时序与主题色；若必须跟任意字体，现阶段没有免许可、免额外数据准备的原生替代。
- 如果只要求笔顺正确、不跟字体，Hanzi Writer 或自写 Canvas + Make Me a Hanzi 更轻；如果坚持上游原样，只能走 FontStroke 权重授权，当前不可用。
- 相关链接：Tegaki 渲染说明 <https://tegaki.ink/guides/rendering/>；Hanzi Writer npm <https://www.npmjs.com/package/hanzi-writer>；AnimCJK README <https://raw.githubusercontent.com/parsimonhi/animCJK/master/README.md>。
