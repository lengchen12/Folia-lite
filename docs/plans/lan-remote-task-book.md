# 任务书：局域网手机遥控页（扫码打开网页遥控切歌/暂停/音量无关控制）（2026-12-21）

> 范围：主进程（`electron/`）＋桌面设置页与二维码（`src/`）＋自带轻量手机网页＋离线/契约门禁与测试；`dev` 开发，`main` 只在明确说发版时动。
> 状态（2026-12-22）：已实现并提交 `dev`；二维码采用任务书备选库 `uqr@0.1.3`（唯一新增依赖，AGENTS 已登记）。后续 KTV 场景改进见 [`docs/plans/ktv-remote-plan.md`](ktv-remote-plan.md)（2026-12-22 已实现）。2026-12-23 的多人控制/PIN 登录/会话回收等改进见同文件 §10（10.4b/10.4c）。
> 可行性结论：**可行**。不碰播放链与冻结的 `electron/hifi/**`；核心成本在主进程新增一个**默认关闭、只做入站监听**的独立 HTTP 服务（独立端口，不监听 3000、不服务 `dist/`）＋一个纯前端手机页，以及一次必须**显式登记**的「纯本地零出网」契约例外。安全性按「二维码 URL 里的 token = bearer 凭据」设计。依赖方面：**只新增 1 个极轻量、零传递依赖的二维码生成库**（用户 2026-12-21 明确同意「如果是很轻量的依赖，可以引入」），其余不引新依赖。

## 0. 原始要求与确认口径（2026-12-21）

| # | 用户原话/要求 | 本任务落点 |
|---|---|---|
| a | 同局域网设备访问一个 Web 页面即可切歌等（手机遥控器） | §3 主进程独立 LAN hub＋§5 自带手机页；§5.2 手机页操作 |
| b | 二维码扫码后**直接打开网页**，不是弹出一段 URL 文本；**兼容常见移动设备** | §6 二维码 URL 用 `http://<LAN-IP>:<端口>/#t=<token>`；§5.4 移动兼容清单（`viewport`、安全区、触摸目标、回退轮询、无外部资源） |
| c | 做个**简单教程**（防火墙/AP 隔离不内建检测） | §4.6 「使用说明」折叠教程文案，三条：同 Wi-Fi / 防火墙允许 / 连不上时如何排查（含 AP 隔离） |
| d | 重新生成二维码 = 轮换 token、踢掉旧设备；不需要设备管理列表 | §3.3 token 生命周期与 §4.5 `重新生成二维码` 按钮 |
| e | 登记「默认关闭、只做入站监听的局域网 hub 例外」，同步更新离线检查器 / 发布契约 / 布局检查器的 127.0.0.1 断言 | §8 门禁与登记清单 |
| f | 不引新依赖（后改为：如果是很轻量的依赖可以引入） | §8.4 二维码用现成轮子 `qrcode-generator`（MIT、零传递依赖、自带类型）；手机页仍为原生 HTML/CSS/JS、无第三方库/CDN；同步 `docs/packaging.md` 依赖清单与 AGENTS 约束 4 的例外登记 |

---

## 1. 现状与约束（只读探索结论）

- 现有页面服务 `electron/localAppServer.cjs` 只绑 `127.0.0.1:3000`（`electron/appOrigin.cjs:15-17`，`APP_HOST='localhost'`、`APP_BIND_HOST='127.0.0.1'`、`APP_PORT=3000`）；`docs/plans/release-contract.md` 的 I2 / T4 与 `tools/check-release-layout.mjs:34-47` 钉死「只回环、不许 loadFile、入口只有一个 origin」。**不能改它来暴露手机页**：`dist/` 是 reacted 桌面 SPA，需要 preload/IPC 才能读曲库和播放，手机浏览器没有 `window.electron`，打开也只是一个空壳；而且暴露 `dist/` 等于把主界面与全部源码映射暴露给局域网。
- 现有回环服务模板 `electron/lyricApi.cjs`（端口 32109，绑 127.0.0.1）：`createLyricApi({store,getMainWindow,enabledSettingKey,port})` + `buildStatus/broadcastStatus` + `sendJson`。LAN hub 可借鉴生命周期与状态广播，但**不能**照抄 `Access-Control-Allow-Origin:*` 与 127.0.0.1 绑定。
- 现有状态源与命令通道已经具备，且**不依赖副窗（妙控窗）是否打开**：
  - 渲染层 `useElectronPlaybackBridge.ts:350-370` 每 500ms 调用 `publishRemoteControlSnapshot(buildRemoteSnapshot(...))`，主进程 `electron/main.cjs:5565-5591` 把它存进 `latestRemoteControlSnapshot`（并且会把 `mainWindowClickThroughEnabled/mainWindowAlwaysOnTop` 并进去）。
  - 远程命令：`main.cjs:5601-5651`（`remote-control-send-command`）当前只接受副窗来源、只对窗口类命令特判，其余通过 `mainWindow.webContents.send('remote-control-command', command)` 交给主窗口；主窗口在 `useElectronPlaybackBridge.ts:393-496` 的 `runCommand` 处理（play-pause / play / pause / previous / next / seek / cycle-loop-mode / toggle-like / add-to-playlist / 队列类 `useRemoteQueueCommands.ts:31-35`）。
  - 快照类型 `src/types/remoteControl.ts:69-118`（`hasTrack/trackKey/title/artist/coverUrl/currentTime/duration/playerState/playMode/canGoPrevious/canGoNext/prevTrackTitle/nextTrack*/isDayliked?/canLike/lyrics?/lyricOffsetMs/subtitleContentMode/queue?/queuePlayingKey/updatedAt/clockRevision` 等）。
- 现有自定义协议封面 `folia-cover://` 手机浏览器读不到，快照里的 `coverUrl` 不能直接发给手机；需要经 LAN hub 代理成同源 `/api/cover`（§3.6）。
- 约束：默认零出网（`node tools/check-offline.mjs` 必须 0）——LAN hub 只入站监听，不发起任何出网请求；`electron/hifi/**` 冻结不碰；`productName` 不改；不写用户文件（仅 electron-store 配置）；默认不引新依赖；**2026-12-21 用户同意「如果是很轻量的依赖，可以引入」**，本任务只允许新增 `qrcode-generator@2.0.4`（MIT、零传递依赖、自带 `dist/qrcode.d.ts` 类型；解包约 0.56 MB 的包内容、构建时 tree-shake 后进入设置页 chunk 的代码约 20–30 KB；备选 `uqr@0.1.3`，MIT、零依赖、解包约 79 KB，若更在意体积可改选它，但只选一个）。`package-lock.json` 与 `docs/packaging.md` 的依赖清单同步更新。

---

## 2. 总体方案

```
手机浏览器（同 Wi-Fi）
   │  http://<LAN-IP>:32110/#t=<token>       （二维码/手工输入）
   ▼
主进程 electron/lanRemoteServer.cjs  ←── 入站监听 0.0.0.0:32110（默认关闭；独立端口）
   │  内存中的 latestRemoteControlSnapshot（主窗口每 500ms publish，不依赖妙控窗）
   │  命令：仅白名单，转交 mainWindow.webContents.send('remote-control-command', …)
   │  封面：/api/cover → 向主窗口发 IPC 询问并缓存小图
   ▼
主窗口渲染层（已有）：useElectronPlaybackBridge（状态发布 + 命令执行 + 封面应答）
```

- **手机页完全独立于桌面 `dist/`**：随 Electron 打包的 3 个静态文件（`electron/lan-remote/index.html|app.js|app.css`），由 LAN hub 直接读盘返回，不经过 Vite/React；打包配置 `files` 已包含 `electron/**/*`，无需改 `packaging/portable/electron-builder.json`。
- **默认关闭**；只在设置页打开开关时启动监听。关闭应用/关开关即停服务。
- **固定端口**：`LAN_REMOTE_PORT = 32110`（避开 3000 的页面服务与 32109 歌词接口；不监听 3000）。端口被占用时**不换端口**，状态里显示「端口被占用」。
- **绑定**：`0.0.0.0`（IPv4 所有网卡）。状态里用 `os.networkInterfaces()` 列出所有非内部 IPv4 地址；二维码默认用第一个非虚拟网卡地址，多网卡时设置页提供地址选择（选择只影响二维码与 URL 展示，不影响服务）。
- **公网/外网不可达**：只能被同局域网设备访问；不做 UPnP、不做端口转发、不做账号体系。

---

## 3. 主进程 LAN hub（新文件 `electron/lanRemoteServer.cjs`）

### 3.1 模块接口（CJS）

```js
const hub = createLanRemoteHub({
  store,                  // electron-store 实例（主进程独占键）
  getMainWindow,          // () => BrowserWindow | null
  enabledSettingKey,      // 'lan_remote_enabled'
  tokenSettingKey,        // 'lan_remote_token'（主进程独占，绝不接受渲染层 save-settings 写入）
  port,                   // 默认 32110（测试可传 0 / rand 端口）
  host,                   // 默认 '0.0.0.0'（测试可传 '127.0.0.1' 与 port 0）
  snapshotProvider,       // () => currentSnapshot | null（main.cjs 提供 latestRemoteControlSnapshot）
  sendCoverRequest,       // (key) => Promise<{ mime, bytes } | null>（main.cjs 发起 IPC 并等回复）
  staticDir,              // path.join(__dirname, 'lan-remote')
});
// hub.start() / hub.stop() / hub.setEnabled(bool) / hub.getStatus() / hub.regenerateToken()
// hub.notifySnapshot(snapshot)  // 主进程每次 publish 后调用，SSE 推送
```

- 启动：`main.cjs` 在 `createWindow()` 完成后按 `store.get('lan_remote_enabled') === true` 调 `hub.start()`；不放在 `whenReady` 早段（避免抢本地页面服务/端口）。
- 退出：`main.cjs` 在 `will-quit`/`before-quit` 调 `hub.stop()`（关闭 SSE/HTTP 连接、清定时器）；参考 `lyricApi.cjs` 的 `app.on('will-quit')`。
- 监听错误：捕获 `server.on('error')`（`EADDRINUSE` → `{ code: 'port-in-use' }`；`EACCES`/其他 → `{ code: 'bind-failed', detail }`），**不崩主进程**，状态保留开关为开但 `running:false` + 错误原因；恢复需用户关闭再打开或换端口（本任务不做自动重试）。

### 3.2 状态对象（IPC 返回；渲染层仅主窗口可读）

```ts
type LanRemoteStatus = {
  enabled: boolean;
  running: boolean;
  port: number;
  urls: string[];            // 如 ['http://192.168.1.23:32110/#t=<token>']，含 token（仅主窗口可拿）
  addresses: Array<{ address: string; iface: string }>; // 二维码/展示用
  token: string | null;      // 当前 token；关闭时可 null
  error: null | { code: 'port-in-use' | 'bind-failed' | 'no-network'; detail?: string };
  clients: number;           // 当前 SSE 连接数（展示用，可选）
};
```

- token 由 `crypto.randomBytes(32).toString('base64url')`（43 字符）。启用时若已有 token 且开关持续为开（应用重启恢复）则复用；**每次从关→开都轮换**（`regenerateToken()` 同）；关闭时保留 `lan_remote_token` 但 `running:false`，再启用时换新。`regenerateToken()` 关闭所有 SSE 连接并立即让旧 token 请求返回 401，然后返回新状态（新二维码）。
- `urls` 的每个地址都带同一个 token，格式固定为 `http://<ip>:<port>/#t=<token>`（hash 不进服务器日志/Referer，JS 读取后放请求头）。

### 3.3 IPC 通道（全部 first-party，登记进 `dev/dedicatus/ipcChannels.mjs`）

| 通道 | 方向 | 说明 |
|---|---|---|
| `lan-remote-get-status` | 渲染层 invoke → 主进程 | 仅主窗口（`isTrustedMainWindowContents`）；返回 `LanRemoteStatus` |
| `lan-remote-set-enabled` | 渲染层 invoke(enabled:boolean) → 主进程 | 仅主窗口；写 `store`、启停服务；返回新状态 |
| `lan-remote-regenerate-token` | 渲染层 invoke → 主进程 | 仅主窗口；轮换 token；返回新状态 |
| `lan-remote-cover-request` | 主进程 → 渲染层（`webContents.send`） | 询问某 `trackKey` 的封面字节；载荷 `{ requestId, trackKey }` |
| `lan-remote-cover-reply` | 渲染层 `ipcRenderer.send` → 主进程 | `{ requestId, mime, bytes: ArrayBuffer }`（≤512 KB，主进程校验） |

- 三个 invoke 入口在 `main.cjs` 用既有 `firstParty(...)`/`isTrustedMainWindowContents(event.sender)` 守卫（不要省略 `event` 参数，见 AGENTS 提醒）。
- `electron/preload.cjs` 暴露：
  - `getLanRemoteStatus()`、`setLanRemoteEnabled(enabled)`、`regenerateLanRemoteToken()`
  - `onLanRemoteCoverRequest(cb)`（返回取消订阅函数）、`replyLanRemoteCover(payload)`（`ipcRenderer.send`，不 await）
- `src/vite-env.d.ts` 的 `ElectronAPI` 增补对应类型（放 remote 相关类型旁）。
- 渲染层应答：在 `useElectronPlaybackBridge.ts` 或其旁新 hook `useLanRemoteCoverResponder.ts` 里订阅 `lan-remote-cover-request`：用当前歌曲/播放队列/缓存资源找 `coverUrl`（`songFacts.getSongCoverUrl` 等已有解析），若为非空 `folia-cover://`/http 本机地址则 `fetch` 成 `arrayBuffer`，超 512KB 丢弃，`replyLanRemoteCover({ requestId, mime, bytes })`；失败/无封面不回或回空（hub 超时 1.5s 后 404）。只处理当前曲目或队列里能找到的 key，不按任意 URL 拉取。
- **保存设置守卫**：`lan_remote_enabled`、`lan_remote_token` 加入 `save-settings` 的拒绝清单（`isReservedHifiSettingKey` 类似机制或新增 `isReservedLanRemoteSettingKey`）；渲染层只能通过上面的专用 IPC 改开关，不能写 token。`get-settings` 不返回 token。

### 3.4 存储键与登记

| 位置 | 键/前缀 | 值 | 说明 |
|---|---|---|---|
| electron-store `config.json` | `lan_remote_enabled` | boolean（默认 `false`） | 专用 IPC 写；`save-settings` 拒写 |
| electron-store `config.json` | `lan_remote_token` | string（43 字符 base64url） | 主进程独占；`save-settings` 拒写；不写日志、不写渲染层存储 |
| 既有 `remote-control-*` 快照 | 内存，不落盘 | `latestRemoteControlSnapshot` | 复用，不新增持久化 |

> 无需登记新的 IndexedDB 缓存前缀（手机页与二维码均不写渲染端库）；electron-store 键为新增，按仓库「存储键登记/`dedicatus`」规则补登记位置（若该检查器有 electron-store 键清单则一并加）。

### 3.5 HTTP 接口（全部同源；无 CORS 头）

| 方法/路径 | 鉴权 | 说明 |
|---|---|---|
| `GET /`、`/app.js`、`/app.css` | 否（静态） | 从 `staticDir` 读取；只允许这三个固定文件名，绝不读 `dist/`、不列目录、不做路径拼接。CSP/安全头见 §3.7 |
| `GET /api/health` | 否 | `{ ok: true }`（仅用于页面探测网络） |
| `GET /api/snapshot` | token | 返回**白名单子集**快照（§3.8）；`Cache-Control: no-store` |
| `GET /api/events`（SSE） | token（`?t=`，EventSource 不能设头） | `text/event-stream`；连接建立立刻发 `event: snapshot`；之后快照变化时推送（节流 ≥250ms）；每 15s `: ping`；断开清资源；同一时间最多 8 个连接（超过 503） |
| `POST /api/command` | token（`X-Folia-Token` 头） | `Content-Type: application/json`、请求体 ≤4 KB；只接受白名单命令（§3.9）；成功 200 `{ok:true}`，未知/越权 400/403 |
| `GET /api/cover?key=<trackKey>&t=<token>` | token（query） | 返回封面小图（`Content-Type` 按实际，≤512KB，`no-store`）；缓存策略见 §3.6 |

- **token 校验**：接受 `X-Folia-Token` 头（API fetch），SSE/封面/`<img>` 接受 `?t=`；用 `crypto.timingSafeEqual`（先校验长度）比较；失败 401（`{error:'unauthorized'}`），不区分「没带」与「错」。禁用/服务停止时一律拒绝。
- **请求守卫**：拒绝非常简单但必要的来源混淆——`Host` 头必须是 `<LAN-IP>[:port]` 或 `localhost[:port]`（根据绑定与请求本地地址）；带 `Origin` 头且不等于 `http://<Host>` 的请求 403；`POST` 强制 JSON（拒绝 `text/plain` 简单请求绕过）；`X-Content-Type-Options: nosniff`。不设任何 `Access-Control-Allow-*`。
- **限流**（内存、按远端 IP）：`/api/command` 20 次/秒、鉴权失败 30 次/分钟（超过 429 + `Retry-After`）；SSE 连接数上限；请求体超限 413。所有定时器/连接在 `stop()`/`setEnabled(false)` 清理。
- **日志**：只以小字记录启动/停止/错误码；**绝不**记录 token、完整请求 URL 查询串（含 `t`）、歌词/曲目内容。错误详情不把内部路径发给手机。

### 3.6 封面代理

- `/api/cover?key=<trackKey>&t=`：命中 hub 内存 LRU（最多 6 张、总共 ≤2 MB，key 为 `trackKey`）直接返回；未命中调用 `sendCoverRequest(trackKey)` → `main.cjs` 向主窗口 `webContents.send('lan-remote-cover-request', { requestId, trackKey })` 等 `lan-remote-cover-reply`（1.5s 超时），校验 requestId、长度 ≤512KB、MIME 仅 `image/jpeg|png|webp`；存入 LRU 并返回；失败/超时返回 404（手机页显示占位图，不影响其它功能）。切歌后旧封面留在 LRU 直到被挤出即可。

### 3.7 响应安全头

静态页、API 全部带：
```
Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
X-Frame-Options: DENY
Cache-Control: no-store
```
手机页无内联脚本/样式（app.js/app.css 独立文件）以配合严格 CSP；不请求任何外部域名。

### 3.8 发给手机的快照子集（白名单过滤，不直接透传）

`hasTrack, trackKey, title, artist, albumName?（若快照有）, coverUrl（hub 内部生成同源 /api/cover?... 供页面使用，不透传 folia-cover://）, currentTime, duration, playerState, playMode, canGoPrevious, canGoNext, prevTrackTitle, nextTrackTitle, nextTrackKey, isLiked, canLike, songRating, canAddToPlaylist?（若手机页不提供「加入歌单」则不发）, trackTransition（简化为 null 或不动画）, lyrics（仅 text/startTime/endTime 或复用快照 lyrics 结构，过滤掉不需要字段）, lyricOffsetMs, subtitleContentMode, queue（仅 key/title/artist/tag）, queuePlayingKey, updatedAt, clockRevision`。**不包含** `mainWindowClickThroughEnabled/mainWindowAlwaysOnTop/exportState/playerChromeVisibilityMode` 等桌面窗口状态。

### 3.9 手机端允许的命令白名单（就这些；其余一律 400）

| 命令 | 说明 |
|---|---|
| `{type:'play-pause'}`, `{type:'play'}`, `{type:'pause'}` | 播放/暂停 |
| `{type:'previous'}`, `{type:'next'}` | 上一首/下一首 |
| `{type:'seek', time:number}` | 0..duration 内（主进程 clamp 到 `[0, duration]` 并拒绝 NaN/Infinity/负数越界） |
| `{type:'cycle-loop-mode'}` | 切循环模式 |
| `{type:'toggle-like'}` | 喜欢/取消喜欢（主窗口已有 `canLike` 校验） |
| `{type:'queue-play'|'queue-play-next'|'queue-move-to-end'|'queue-remove', key:string, index:number}` | 队列行操作（`key` 长度 ≤256、`index` 为非负整数；由主窗口 `useRemoteQueueCommands` 校验语义） |

**不允许**：`resize-main-window`、`set-main-window-border-visible`、`set-main-window-click-through`、`set-main-window-always-on-top`、`set-transparent-mode-enabled`、`disable-transparent-mode`、`cycle-player-chrome-visibility-mode`、`set-player-chrome-visibility-mode`、`start-export`/`stop-export`/`cancel-export`、`add-to-playlist`（会在桌面弹歌单选择器，手机端不提供）。命令转发给主窗口的方式：`mainWindow.webContents.send('remote-control-command', sanitizedCommand)`（与现有 remote-control 同路径；手机来源已在 hub 校验，不经过 `isTrustedRemoteControlContents` 的副窗校验）。主窗口未打开/已销毁时直接 `{ok:false}` 不排队。

---

## 4. 桌面设置页与 IPC 接线

### 4.1 设置页

- 入口：现有「设置 → 应用」分区（`src/components/modal/settings/pages/AppShellPage.tsx` = `GeneralPage` + `DesktopPage`；`PAGE_MODULES` 的 `'app'` 分区）。新增 `src/components/modal/settings/pages/LanRemoteGroup.tsx`：
  - 一个 `SettingsGroup`「局域网遥控（手机网页）」；先一行 `Toggle` 开关（`options.lanRemoteEnabled` / hint `options.lanRemoteEnabledDesc`）；
  - 开关打开时：状态文案（运行中/错误原因）、地址下拉/列表（`addresses` 多条时切换当前二维码地址）、二维码画布（SVG 或 canvas，固定 200–220 CSS px）、说明「用手机相机或微信扫一扫，直接在浏览器打开遥控页」、按钮「重新生成二维码」（轮换 token；点击后二维码即时刷新；在轮询/请求中禁用防连点）、折叠「使用说明」教程（§4.6）；
  - 开关关闭时：只显示开关与一行说明；不显示二维码与旧地址（且服务已停）。
  - 代码风格跟随 `DesktopPage.tsx` 现有 `option(GROUP,'key','options.key')` 与 `Row/Toggle`；`OPTIONS` 合并到 `AppShellPage.tsx`（或由 `DesktopPage.tsx` 导出合并，保持设置搜索能用）。
- 状态刷新：打开设置页/分组可见时挂载拉一次 `getLanRemoteStatus()`；切换开关、重新生成后使用 IPC 返回的最新状态；另外每 2s 轮询 `getLanRemoteStatus()`（仅当分组可见且 enabled，用于捕捉网络地址变化/服务意外停机）；卸载清理定时器、取消 `onLanRemoteCoverRequest` 订阅不在该组件（封面 responder 在播放桥接层）。
- 错误展示（不弹窗）：`port-in-use` →「端口 32110 被占用，请关闭占用程序或重启应用后再试」；`bind-failed` →「监听失败：<detail>」；`no-network` →「未检测到局域网地址」。

### 4.2 i18n（3 个文件：`src/i18n/locales/zh-CN.ts` / `en.ts` / `in.ts`）

新增 `options.lanRemote*` 键，至少：
- `lanRemoteTitle`「局域网遥控（手机网页）」
- `lanRemoteEnabled`「启用局域网遥控」
- `lanRemoteEnabledDesc`「默认关闭。开启后在本机搭建一个只限局域网访问的小页面；手机扫二维码即可直接打开，用来切歌、暂停、调进度，不提供设备管理。」
- `lanRemoteRunning`「正在监听：{{port}}」
- `lanRemoteStopped`「未运行」
- `lanRemoteChooseAddress`「选择要生成的地址（多网卡）」
- `lanRemoteScanHint`「用手机相机或微信扫一扫，直接打开遥控网页（建议与电脑连接同一个 Wi-Fi）」
- `lanRemoteRegenerate`「重新生成二维码」
- `lanRemoteRegenerateDesc`「旧二维码和已打开的旧页面会立即失效」
- `lanRemoteTutorialTitle`「使用说明」
- `lanRemoteTutorialSteps`（多行字符串或按行拆键）：1) 电脑和手机连同一个 Wi-Fi/局域网；2) 打开上方开关，让手机扫描二维码（会直接在浏览器打开）；3) 首次开启时如果系统弹出防火墙提示，请选择「允许」（专用/家庭网络）；4) 如果手机打不开：确认路由器未开启 AP 隔离/访客网络隔离，确认电脑 IP 未变化（变化后重新生成二维码并扫描）；5) 不用时关闭开关；怀疑泄露时点「重新生成二维码」。
- 错误键：`lanRemoteErrPortInUse`、`lanRemoteErrBindFailed`、`lanRemoteErrNoNetwork`、`lanRemoteTokenRotated`。
- 三语必须齐（en/in 为对应翻译），i18n 键奇偶测试会检查。

### 4.3 二维码组件与现成轮子（新增 1 个极轻量依赖）

- **依赖**：`qrcode-generator@2.0.4`（作者 Kazuhiko Arase，MIT，`package.json` 的 `dependencies` 新增；**无任何传递依赖**，自带 `dist/qrcode.d.ts` 类型，提供 ESM/CJS 入口）。它是成熟的单文件二维码编码器（JIS X 0510 / ISO 18004），支持 Byte 模式、纠错等级 L/M/Q/H、版本 1–40 自动选择。备选：`uqr@0.1.3`（MIT、零依赖、ESM+CJS、TS 类型、解包更小）；**只选一个**，默认选 `qrcode-generator`。同步改 `docs/packaging.md` 依赖清单与 `AGENTS.md` 约束 4 的表述（原「不引新依赖、依赖只剩 5 个」→ 注明 2026-12-21 用户批准的唯一例外与当前实际数量，`package.json` 现状是 6 个：electron-store/fflate/file-type/koffi/music-metadata/sherpa-onnx-node）。
- `src/utils/qrCode.ts`：薄封装（不自己写编码算法）：

```ts
import qrcode from 'qrcode-generator';

/** 纠错等级 M；typeNumber 0 = 自动选最小版本。超过库容量抛错，由调用方显示「地址过长」。 */
export const encodeQrMatrix = (value: string, ecc: 'L' | 'M' | 'Q' | 'H' = 'M'): { size: number; isDark: (row: number, col: number) => boolean } => {
  const qr = qrcode(0, ecc);
  qr.addData(value);
  qr.make();
  const size = qr.getModuleCount();
  return { size, isDark: (row, col) => qr.isDark(row, col) };
};
```

- 兼容性注意：`addData` 对 ASCII 使用 Byte 模式写明文；我们的 URL 全是 ASCII（IPv4、端口、base64url token、`#t=`）。若实现时发现库默认 Byte 模式编码差异，先用单测钉死；如需强制 8-bit 可传 `mode='Byte'` 或 `addData(value, 'Byte')`（按 2.0.4 的 API 实测）。不处理中文/UTF-8 内容（本任务不展示中文于二维码）。
- `src/components/shared/QrCode.tsx`：`<QrCode value={url} size={200} label="..." />` 用 `<svg viewBox>` 绘制（每模块一个 rect 或合并单 path，白底黑块，**quiet zone 4 模块**，`shape-rendering="crispEdges"`，`role="img"` + `aria-label`），打印/缩放清晰；不反色（黑码白底在任何主题下都要可扫）。
- 测试 `test/unit/utils/qrCode.test.ts`：固定测试向量（期望矩阵/哈希入库；可用库本身/独立参考离线生成一次，不在测试里引第二套编码器）：短串（version 1–2）、真实长度 URL（`http://192.168.100.200:32110/#t=<43字符>`，约 66–75 字节，确认版本号/容量/可生成）、纠错等级映射、`size` 与 quiet zone、确定性（同输入同输出）、超长输入抛错语义（由封装/UI 转成「地址过长」）；`test/unit/components/QrCode.test.tsx` 渲染 svg 尺寸/quiet zone。QR 生成性能不是问题（<5ms）。**不测试解码**（解码由真实手机验收覆盖）。

### 4.4 preload / 类型

- `electron/preload.cjs`：在现有 remote 区段附近加：
  - `getLanRemoteStatus: () => ipcRenderer.invoke('lan-remote-get-status')`
  - `setLanRemoteEnabled: (enabled) => ipcRenderer.invoke('lan-remote-set-enabled', Boolean(enabled))`
  - `regenerateLanRemoteToken: () => ipcRenderer.invoke('lan-remote-regenerate-token')`
  - `onLanRemoteCoverRequest: (cb) => { const l=(_e,p)=>cb(p); ipcRenderer.on('lan-remote-cover-request', l); return () => ipcRenderer.removeListener('lan-remote-cover-request', l); }`
  - `replyLanRemoteCover: (payload) => ipcRenderer.send('lan-remote-cover-reply', payload)`
- `src/vite-env.d.ts`：`ElectronAPI` 增补上述方法签名与 `LanRemoteStatus` 类型（类型放 `src/types/lanRemote.ts`，只含类型与状态接口，渲染层共享；手机页不 import 这个 TS）。

### 4.5 主窗口接线点（`electron/main.cjs`）

- `const { createLanRemoteHub } = require('./lanRemoteServer.cjs');`（新 require，放在 localAppServer require 附近，满足布局检查器）。
- 在 `createWindow()` 之后初始化：
  ```js
  const lanRemoteHub = createLanRemoteHub({
    store,
    getMainWindow: () => mainWindow,
    enabledSettingKey: 'lan_remote_enabled',
    tokenSettingKey: 'lan_remote_token',
    port: 32110,
    snapshotProvider: () => latestRemoteControlSnapshot,
    sendCoverRequest: requestCoverFromMainWindow, // 见下
    staticDir: path.join(__dirname, 'lan-remote'),
  });
  if (store.get('lan_remote_enabled') === true) void lanRemoteHub.start();
  ```
- `remote-control-publish-snapshot` handler（`:5565-5591`）末尾在赋值 `latestRemoteControlSnapshot` 后调用 `lanRemoteHub.notifySnapshot(latestRemoteControlSnapshot)`（只推增量，SSE 节流在 hub 内）。
- 三个 IPC 注册（放 remote-control 区段附近）：
  - `lan-remote-get-status`：`if (!isTrustedMainWindowContents(event.sender)) throw ...; return lanRemoteHub.getStatus();`
  - `lan-remote-set-enabled`：同上校验；校验 `typeof enabled === 'boolean'`；`await lanRemoteHub.setEnabled(enabled); return lanRemoteHub.getStatus();`
  - `lan-remote-regenerate-token`：同上校验；`await lanRemoteHub.regenerateToken(); return lanRemoteHub.getStatus();`
- 封面请求桥：`pendingCoverRequests = new Map()`；`requestCoverFromMainWindow(trackKey)` 生成 `requestId`，若主窗口存在则 `mainWindow.webContents.send('lan-remote-cover-request', { requestId, trackKey })`，1.5s 超时清理并 resolve null；`ipcMain.on('lan-remote-cover-reply', (event, payload) => {...})` 校验 `isTrustedMainWindowContents(event.sender)`，按 requestId 找 pending、校验字节大小/类型、resolve `{mime, bytes}`。`stop()` 或主窗口销毁时清空 pending。
- 退出清理：在现有 `will-quit`（看 `lyricApi` 的停法）里 `lanRemoteHub.stop()`；同时清 pendingCoverRequests。

---

## 5. 手机页面（`electron/lan-remote/index.html`、`app.js`、`app.css`）

### 5.1 页面结构（单页，无路由、无外部资源）

- `<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#111111">` + `app.css` + `defer app.js`。
- 内容区（居中一列，最大宽度 520px）：
  1. 顶部细条：连接状态（已连接 / 重连中… / 链接已失效，请重新扫码）。
  2. 封面（`<img id="cover">`，未加载显示占位渐变/音符图标；`src="/api/cover?key=<trackKey>&t=<token>"`）。
  3. 歌名、歌手、喜欢按钮（心形；`canLike` 为真才可点，点击发 `toggle-like`，以服务端回推的 `isLiked` 为准）。
  4. 进度条：`<input type="range" id="seek" min=0 max=duration step=1>`（拖动中不被 SSE 覆盖；松手后发 `{type:'seek', time}`，随后 300ms 内忽略该进度更新），下方当前时间/总时长（本地按 `updatedAt + 播放状态` 外推，每秒刷新；`playerState==='playing'` 才外推；若收到新快照以快照为准）。
  5. 控制按钮大号一排：上一首 / 播放暂停（大圆按钮，图标用内联 SVG 或 CSS 形状，不用外部图标库）/ 下一首；第二排小按钮：循环模式（显示当前 `playMode` 文案）、刷新连接。
  6. 歌词（可选展示）：当前行高亮 + 当前前后 1–2 行；按 `currentTime` 与 `lyricOffsetMs` 定位；无歌词时隐藏。歌词数据来自快照 `lyrics`；服务器只转发已有结构。
  7. 队列（可折叠 `<details>`，或按钮展开）：每行歌名/歌手，点击发 `queue-play`（用 `key`+`index`）；行尾小按钮：下一首播放(`queue-play-next`)、移到底部(`queue-move-to-end`)、移除(`queue-remove`)；当前行高亮（`queuePlayingKey`/`trackKey`）。
  8. 底部免责/提示一行：`局域网遥控 · 仅在同一网络内可用`。

### 5.2 行为

- 启动：从 `location.hash` 解析 `t=`（`#t=...` 或 `#token=...`），**用 `history.replaceState` 去掉地址栏里的 hash/token（如果浏览器允许）**；保存到内存变量，不再写 storage/localStorage。
  - 无 token：显示「请用手机扫描电脑端设置里的二维码打开本页」（不请求 API）。
- 拉取：`GET /api/snapshot`（`X-Folia-Token`）→ 渲染；随后 `new EventSource('/api/events?t=' + encodeURIComponent(token))`，监听 `snapshot` 事件（`JSON.parse(e.data)`）更新；`onerror` 或 3s 无 ping → 切到每 2s `fetch` 轮询 `/api/snapshot`（兼容不支持 SSE/代理截断的浏览器），轮询连续 401/403 → 显示「链接已失效，请在电脑端重新生成二维码后重新扫码」并停止请求（旧 token 被轮换）。
- 每次收到快照用 `updatedAt` 判断新旧（丢弃乱序旧快照）；进度外推用 `Date.now() - updatedAt` 扣减时钟偏差（以服务端 `updatedAt` 为钟）。手机与电脑时钟可能不同，页面只用自己的 `Date.now()` 与快照 `updatedAt` 的差（两者都来自服务端/本地？`updatedAt` 是渲染层 `Date.now()`，主进程转发；手机本地时间与电脑有偏差 → 页面用 `receivedAt - updatedAt` 校正：`displayTime = currentTime + (playing ? (Date.now() - receivedAt)/1000 : 0)` 并 clamp 到 duration；不依赖跨设备绝对时钟）。
- 命令：`POST /api/command`，头 `Content-Type: application/json`、`X-Folia-Token`；按钮点击立即发送；成功后不本地乐观更新（等 500ms 内快照回推），避免状态打架；失败（非 2xx）显示短暂 toast（2s 消失），401 走失效提示。命令按钮在 `controlsDisabled` 时禁用，`canGoPrevious/canGoNext/canLike` 控制上下首/喜欢按钮禁用。
- 轮换 token 后的旧页面：下一个请求（SSE 断线重连/轮询）返回 401 → 页面停轮询显示失效提示。
- 页面不自动跳转、不下载、不发起任何跨域资源请求；封面加载失败不影响控制。

### 5.3 移动兼容与可用性清单

- 语法保守：`app.js` 用经典脚本（IIFE，不用 `import/export`、不用顶层 await）；ES2017 以内（现代 iOS Safari/Chrome/微信内置浏览器均支持）。不使用 `:has()`、`aspect-ratio` 作为唯一布局（用 padding/固定宽高回退）、不使用 `dvh` 作为唯一高度（`min-height:100vh` 加 `100dvh` 渐进）。
- 触控：所有可点目标 ≥44×44 CSS px；按钮间 ≥8px；`touch-action: manipulation`；`-webkit-tap-highlight-color: transparent`；禁用文本选中误触（按钮上）；`input[type=range]` 轨道加高。
- 刘海/底部安全区：`padding-left/right: env(safe-area-inset-*)`；`viewport-fit=cover`。
- 主题：默认深色（与音乐播放器场景匹配），`@media (prefers-color-scheme: light)` 给亮色；对比度 ≥4.5:1。
- 无横向滚动；窄屏 320px 起可用；横屏不破版；长歌名/歌手 `overflow-wrap:anywhere`。
- 断网/电脑关闭：SSE 断开→轮询→失败显示「无法连接电脑，请确认手机与电脑在同一网络且电脑端已开启遥控」；恢复后自动重新连上（指数退避最长 10s）。
- 减少动画：`@media (prefers-reduced-motion: reduce)` 关闭过渡。
- 兼容性验证目标：iOS Safari（近两个大版本）、Android Chrome、微信内置浏览器（X5/WKWebView）各至少一台/模拟器；桌面 Chrome 窄屏亦可作为基线。

### 5.4 无外部资源

`app.js` 不引用 CDN、icon font、远程图片；所有图标为内联 SVG path 或 CSS。`index.html`/`app.css`/`app.js` 里没有 `http(s)://` 字面资源地址。

---

## 6. 二维码与 URL

- QR 内容：`http://<LAN-IP>:<port>/#t=<token>`（43 字符 token；示例长度 ≈ 66–75 字节；若 URL 长度超过编码器版本 10-M 容量，UI 显示错误并阻止生成）。
- 扫码行为：常见手机相机/微信/支付宝扫码会直接打开 HTTP URL（hash 保留在地址栏）；打开页面后 JS 取 `#t=`。不会弹出 URL 文本。若个别扫码器只显示文本，属扫码器行为（教程里提示可用相机/浏览器扫一扫；页面同时显示可手输的短地址？——不显示 token 文本，只显示二维码与「重新生成」；手输地址场景不在本任务）。
- 生成位置：**主窗口设置页**（`src/utils/qrCode.ts`），不是主进程；不把二维码图片发给手机。
- 多网卡：设置页列出 `status.addresses`（如 Wi-Fi 192.168.1.23、以太网 10.0.0.5）；默认选第一个（非 `169.254.*`、非 docker/虚拟网卡优先按 `iface` 顺序过滤 link-local）；切换地址重新渲染二维码和 URL（token 不变）。
- 轮换：点「重新生成二维码」→ IPC `lan-remote-regenerate-token` → token 变、SSE 全断、旧二维码请求 401、页面收到新 URL；其他设备的旧页面立即失效（下一个请求）。
- 二维码尺寸：SVG 实际显示 ≥200px，quiet zone 4 模块，纯黑 `#000` 模块/纯白 `#fff` 底（不跟随主题透明/反色）。

---

## 7. 安全模型与威胁边界

- **凭据**：token 43 字符高熵 base64url；等同 bearer。任何拿到二维码或当前 URL 的人（同局域网内）可控制白名单内的播放操作（不含窗口、导出、歌单编辑等）——这是用户接受的模型（重新生成二维码=踢设备）。
- **暴露面**：只监听一个端口上的 7 个固定路由；`/` 仅 3 个静态文件；不服务 `dist/`、不服务用户文件、无目录遍历、无文件上传、无任意 URL 拉取（`/api/cover` 的 key 只可回已发布快照/队列里的 trackKey，不访问任意路径；若 key 不在快照相关集合内，hub 也最多向主窗口询问，渲染层拒绝非当前快照/队列的 key——双保险）。
- **CSRF/跨站读取**：无 CORS 头；同源 `fetch` 才能干；`POST` 强制 JSON + token 头；恶意网页不能读响应也不能带 token（token 只在手机页内存）。
- **降级/错误**：服务端任何错误都不崩主进程；异常输入（超大 body、坏 JSON、错误类型、缺字段、非字符串 key）都 4xx；SSE 连接数上限；速率限制。
- **隐私**：开启状态与 token 只存在本机 electron-store（主进程）；不进日志、不上报、不出网；手机页不写 cookie/localStorage；响应不缓存。
- **已知边界（接受，不额外处理）**：LAN 内 HTTP 明文（无 TLS）；同局域网嗅探/ARP 欺骗不在威胁模型内；路由器 AP/客户端隔离/防火墙由用户与教程处理；不做设备列表/吊销列表。

---

## 8. 门禁、契约与登记（必须同步改的既有文件）

1. `tools/check-offline.mjs` 的 `ALLOW` 增补：
   - `['electron/lanRemoteServer.cjs', 'http', '局域网遥控页入口：默认关闭、只做入站监听（0.0.0.0:32110，独立端口、不监听 3000、不提供 dist），手机页与 API 同源 token 鉴权（I2·例外，2026-12-21）', 1]`
   - `['electron/lan-remote/app.js', 'fetch(', '手机遥控页同源 API 请求（只发往托管本页的局域网 hub，无跨域/无出网）', N]`、`['electron/lan-remote/app.js', 'new EventSource(', '手机遥控页对同源 SSE 的连接（回退轮询），无出网', 1]`（N 按实际 `fetch(` 出现次数，实现后校准）。
   - 依赖检查：`qrcode-generator` 纯计算、无网络/无 fs，不需要进 `ALLOW`；`package.json` 依赖变化同步 `docs/packaging.md`。`tools/check-offline.mjs` 只禁模块名清单，不含它，不用改禁运表。
   - 若 node 内置模块不触发（`os`/`crypto`/`fs` 不在禁运表）；确认 `electron/lan-remote/app.css`、`index.html` 无远程 URL（`FORBIDDEN_REMOTE_ASSETS` 会扫 html/css）。
2. `docs/plans/release-contract.md`：新增「I2·例外：局域网遥控页（2026-12-21）」小段，写明：默认关闭；独立端口 `LAN_REMOTE_PORT=32110`；只做入站、不绑定/不改 3000；不服务 `dist/`、不新增渲染 origin；仅主进程 `electron/lanRemoteServer.cjs` 允许非回环监听；静态三文件 + 白名单 JSON API（同源、bearer token、无 CORS `*`）；token 主进程独占且 `save-settings` 拒写；默认生成/轮换规则；关闭/退出即释放端口；手机页无外部资源。
3. `tools/check-release-layout.mjs`：保留原断言；新增/调整（以该文件现有风格写 `fail(...)` 断言）：
   - `electron/main.cjs` 必须 `require('./lanRemoteServer.cjs')`；
   - 除 `electron/lan-remote/` 外，`electron/` 与 `src/` 内不得出现 `0.0.0.0`/`::` 监听绑定（至少约束 `listen(..., '0.0.0.0')`/`listen(port)` 类）；`electron/lanRemoteServer.cjs` 是唯一允许 `listen(` 非回环/`os.networkInterfaces` 的文件；
   - `electron/lanRemoteServer.cjs` 不得引用 `dist` 目录/`distDir`/`localAppServer`/`appOrigin`（不得把桌面页面服务出去）；
   - `electron/localAppServer.cjs`、`electron/appOrigin.cjs` 与 3000 的原 127.0.0.1 断言不改（继续强制）。
   - 同步 `test/unit/packaging/releaseLayout.test.ts`（若它加载/模拟该检查器）与任何 release-contract 快照测试。
4. `AGENTS.md` 约束 1「默认零出网」白名单说明补一句：允许「默认关闭的局域网遥控页 hub（只入站监听、独立端口 32110、不监听 3000、token 鉴权）」，按发布契约 I2·例外 登记；仍禁止任何出网。
5. `dev/dedicatus/ipcChannels.mjs`：登记上述 5 个通道（3 个 invoke level `first-party`，`lan-remote-cover-request` 主→渲染无需入注册表但按需登记；`lan-remote-cover-reply` 渲染 `send` → 主进程，登记 first-party 并注明仅主窗口）；同步 `test/unit/dedicatus/contracts/ipc.test.ts` 期望。
6. `docs/README.md`：在计划索引表加本任务书行（与 `song-quality-badge-task-book.md` 同级），保留 audio-inspect-spectrum 行。
7. i18n 奇偶/设置选项契约测试快照更新（三语同步）。

---

## 9. 测试计划（实现后必跑）

单测（新增/更新）：
- `test/unit/electron/lanRemoteServer.test.ts`（真实起 `http` 服务，`host:'127.0.0.1', port:0` 用测试专用端口/host 注入）：① 默认关闭=不监听；`setEnabled(true)` 生成/复用 token、返回 LAN url；`setEnabled(false)` 关闭端口；② 静态 `/`、`/app.js`、`/app.css` 200 且带 CSP/nosniff/no-store；未知路径 404，`/../`、`/dist/...` 404，不读 dist；③ `/api/snapshot` 无 token 401、错 token 401、对 token 200 且只含白名单字段（不含窗口/导出字段，coverUrl 为同源地址）；④ `/api/events` 鉴权、首帧快照、`notifySnapshot` 推送、限流/连接数上限、token 轮换后断连；⑤ `/api/command`：白名单命令转发到主窗口（stub `webContents.send` 断言收到的 `remote-control-command` 对象）；非白名单（`start-export`/`resize-main-window`/`add-to-playlist`/`set-transparent-mode-enabled` 等）400；`seek` clamp 与 NaN 拒绝；坏 JSON/超大 body 400/413；非法 `Host`/跨域 `Origin` 403；限流 429；⑥ token 轮换：旧 token 401、新 token 200；⑦ `/api/cover`：请求-回复超时→404、合法回复→200 且缓存命中不再询问、LRU 最多 6 张；⑧ 端口占用（先起一个同端口 server）→ status.error.code='port-in-use' 且进程不崩；`stop()` 释放端口；日志捕获不含 token。
- `test/unit/utils/qrCode.test.ts`、`test/unit/components/QrCode.test.tsx`：见 §4.3。
- 设置 UI：`test/unit/components/settings/...` 既有模式加 `LanRemoteGroup` 渲染/开关交互（mock `window.electron`：关→开 invoke 参数、错误文案、多地址切换更新 QR `aria-label`/svg、重新生成调用）；三语键齐。
- `test/unit/electron/remoteControlCover`（可选，或在 playback bridge 测试里 stub `onLanRemoteCoverRequest` 校验 responder 只回答快照/队列里的 key、限长 512KB）。
- 更新：`test/unit/dedicatus/contracts/ipc.test.ts`、`test/unit/packaging/releaseLayout.test.ts`（如相关）、`tools/check-offline.mjs` 运行结果、`test/unit/electron/appOrigin.test.ts` 若受影响（应不受影响）。

门禁（本任务必跑，不主动跑全量）：
- `npm run typecheck`（0）
- 目标测试：`npx vitest run test/unit/electron/lanRemoteServer.test.ts test/unit/utils/qrCode.test.ts ...`（相关设置/契约/布局测试）
- `npm run dedicatus`
- `node tools/check-offline.mjs --summary` → 0 违规
- `node tools/check-core-boundary.mjs`
- `ELECTRON=true npm run build`（验证打包构建不因新增 electron 文件/locale 失败）
- 手工验收（下面 §10；需用户允许后才在应用界面做点击/输入；启动应用前先问用户）

---

## 10. 手工验收清单（实现完成时报告用）

1. 默认设置页无二维码、服务未监听（系统命令确认 32110 无监听）。
2. 打开开关（Windows 防火墙弹窗→允许）→ 设置页显示地址与二维码；手机（同 Wi-Fi）相机扫码**直接打开网页**（不是 URL 文本），iOS/Android/微信内各验证一次。
3. 手机上：播放/暂停、上/下首、拖动进度、喜欢、循环切换、队列点歌生效；封面/歌名/歌词/队列正确；按钮在 `canGoNext` 等条件下禁用。
4. 关闭开关 → 手机页面显示无法连接；端口停止监听；重新打开会生成新 token，旧二维码 401。
5. 「重新生成二维码」→ 新二维码可扫；旧二维码/旧页面 401 且 SSE 断开。
6. 端口占用场景：先占 32110 再开启 → 设置页显示端口占用错误，不崩；释放后可开。
7. 多网卡/无网络场景：显示地址列表或没有局域网地址的提示。
8. 断电/退出应用：进程退出后端口释放；应用重启且开关为开（恢复监听）时 token 沿用（若用户期望每次都换则改为重启即换——按 §3.2 保留）。
9. `check-offline` 0；release-layout 检查通过；无 token 出现在日志；无外网请求（手机页 DevTools Network 只有同源）。

---

## 11. 文件清单（预计）

**新增**：`electron/lanRemoteServer.cjs`、`electron/lan-remote/index.html`、`electron/lan-remote/app.js`、`electron/lan-remote/app.css`、`src/utils/qrCode.ts`（薄封装）、`src/components/shared/QrCode.tsx`、`src/types/lanRemote.ts`、`src/components/modal/settings/pages/LanRemoteGroup.tsx`、`src/hooks/useLanRemoteCoverResponder.ts`（或并入 useElectronPlaybackBridge 并测试）、相应单测文件、本文档。
**修改**：`package.json`（`dependencies` 加 `qrcode-generator: 2.0.4`）、`docs/packaging.md`（依赖清单/体积）、`electron/main.cjs`、`electron/preload.cjs`、`src/vite-env.d.ts`、`src/components/modal/settings/pages/AppShellPage.tsx`（或 DesktopPage.tsx）、`src/i18n/locales/{zh-CN,en,in}.ts`、`dev/dedicatus/ipcChannels.mjs`、`tools/check-offline.mjs`、`tools/check-release-layout.mjs`、`docs/plans/release-contract.md`、`AGENTS.md`、`docs/README.md`、相关契约测试快照。

> 交付纪律：一次改动一个主题；单批文件数若超过 15 先拆批（契约/门禁 → 主进程 hub+IPC+测试 → 手机页 → 设置页/QR+测试 → 验收）。

## 12. 实施顺序（建议 batches）

1. **B1 契约与门禁**：release-contract、AGENTS、check-offline、check-release-layout、ipcChannels（含测试期望）。先让门禁认识新例外。
2. **B2 主进程 hub**：`lanRemoteServer.cjs` + `main.cjs` 接线 + preload/类型 + IPC 测试（含 `lan-remote-cover-*` 桥）。不含手机页/QR。
3. **B3 手机页**：`electron/lan-remote/*` 静态三文件 + hub 的静态服务/安全头/CSP 测试；手工用手机/浏览器验证。
4. **B4 二维码与设置 UI**：`qrCode.ts` + `QrCode.tsx` + `LanRemoteGroup` + 三语 + 设置页集成 + 测试。
5. **B5 验收收尾**：封面 responder 接入、轮询/错误/多网卡细节、全量门禁与手工验收清单，提交前报告原始输出。

## 13. 不做项（明确排除）

- 不做公网访问、UPnP、端口映射、DDNS、HTTPS/TLS、设备管理列表、账号登录、长期配对码。
- 不改现有 `dist/`、`localAppServer`、`appOrigin`、3000 端口、`localStorage/IndexedDB` origin；不把桌面页面或源码暴露给手机。
- 不引入任何第三方依赖（二维码自写、手机页零库、SSE 用 Node 内置 http）。
- 不改 `electron/hifi/**`、播放链、`productName`、`package.json` 依赖。
- 不在手机端做窗口类/导出类/透明穿透/歌单选择器命令；不自动做防火墙规则/DNS/网络检测面板（只做简单教程与错误展示）。
- 不在手机页持久化 token（不写 cookie/localStorage），关闭页面即忘。
