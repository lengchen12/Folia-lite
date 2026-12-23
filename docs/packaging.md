# 打包：绿色版（portable）

产物：`release\folia-v<版本>-win-x64.7z`（默认；7z 里就是应用根：`Folia.exe` 与 `resources/` 直接躺在顶层）
+ 同名 `.sha256`。解压、双击 `Folia.exe`，数据写在自己旁边。

2026-12-14 起不再默认产出 150+ MB 的 zip：LZMA2 比 deflate 小约 37%，Windows 11 资源管理器能直接解 7z。
需要 zip 的场合加 `--zip`。

## 怎么打（2026-12-05 起，一条命令）

```powershell
npm run pack:portable           # 构建 + electron-builder + 补 data/ 占位 + 打 7z + 写 sha256（默认只有 7z）
npm run pack:portable -- --zip  # 另出一份 zip（默认不出）
npm run pack:portable:fast      # 复用已构建的 dist 与 win-unpacked 里的应用文件（vite 那步跳过）
npm run verify:release          # 解 7z / zip 校验形状：exe 在根、data/ 只有两个 README、清单文件不含用户数据
npm run verify:release -- --smoke
                                # 上一行之外，再解压并真启动一次（FOLIA_SMOKE=1，主进程打印 origin、
                                # 数据根、存储是否可写、曲库条数后退出）
npm run verify:upgrade          # 覆盖升级演练：解压 → 起一次 → 再覆盖 → 再起，data/ 内容必须一个字节都不变
npm run verify:data-compat     # 兼容闸门：把一个旧 data/ 指给新包，必须读出原来的库（默认读仓库 data/，可 -- --data <目录>）
```

运行时依赖：`electron-store`、`fflate`、`file-type`、`koffi`、`music-metadata`、`sherpa-onnx-node`、`uqr@0.1.3`（MIT、零传递依赖；2026-12-21 用户批准的二维码模块例外，仅用于设置页本地生成二维码，不联网）。

已经 `npm run build:electron:dir` 过的话，用 `npm run pack:portable:fast` 跳过构建、只重打包；只想跳过
vite 而重新跑 electron-builder，用 `node dev/packaging/buildPortable.mjs --skip-renderer`。

`verify:release -- --smoke` 的解压目录默认是 `<repo>/.tmp/release-smoke`，跑完就删；调试时加 `--keep-smoke`
留着。**别在仓库里留一份解出来的应用**（包括手工拷的 `release/copy-test`）：vite 构建的插件会去扫它，
构建会从 7 秒变成十几分钟。`buildPortable` 每次开工前会自己清掉这几个目录。

**不要再用 `Compress-Archive release\win-unpacked\*` 手动打包**。两条原因：

1. `win-unpacked/data/` 在开发机上是**真实用户数据**（音乐标签缓存、session、AI 台账）。`Compress-Archive`
   会把它一起打进 zip，用户解压后你的曲库覆盖他的曲库。
2. Windows 资源管理器解压带子目录的 zip 时，常见的「解压到 xxx\folia-v0.1.0\」会多套一层；直接把
   zip 的根做成应用根、并且**要求用户解压到已存在的目录**，才不会套。

`dev/packaging/buildPortable.mjs` 会先把 `data/` 换成两个占位 README（`data/README.txt`、
`data/components/models/README.txt`）；2026-12-21 起包根不再随包 `README.txt` 与 `README-upgrade.txt`。
打完之后它不还原 `data/`，因为它只改 `release/win-unpacked/`，不碰开发数据根。

`packaging/portable/electron-builder.json` 的 `files` 还排除了 `node_modules` 里的
`*.ts/.tsx/.h/.hh/.hpp/.cc/.cpp/.lib/.pdb/.def`、`doc/`、`docs/`、`*.md` 与 `*.map`——koffi 的
napi 头文件和 doc、ajv 的 TS 源、各包的 README 都不进 asar。2026-12-11 实测 asar
34.59 → 33.53 MB、条目 3011 → 2839，打包冒烟通过。运行时只直接 `require` `.js` 与 `.node`；
`.json` / `.dll` 等资源不在排除列表里（asar 仍有 82 个 `.json`，koffi 的 `.node` 在
`app.asar.unpacked`；sherpa 的平台包 2026-12-16 起不再随包，只留 JS 壳在 asar），不受影响。新增依赖若把运行期资源放在这些被排除的后缀或 `doc/`、`docs/` 里，
必须先在 `files` 里把它加回来。

## 升级与回滚

覆盖升级只允许一种操作：**把新 zip 解压到旧应用目录里，覆盖同名文件**。数据全部在 `data/`：

```
Folia\                      ← 用户解压到这里
  Folia.exe
  resources\
  data\                     ← 曲库、标签缓存、设置、AI 台账、组件权重，全在这
    config.json
    session\
    components\models\
    ai-usage.jsonl
```

- `data/` 不在 `electron-builder` 的 `files` 里，打包只会往里放两个占位 README；`verify:release` 会检查
  zip 里没有 `data/config.json`、`data/session`、`data/ai-usage.jsonl`、`data/cache`、`data/logs`。
- 覆盖升级**不会**动 `data/`：`electron-builder --win dir` 的输出里没有 `data/` 的实际内容，解压只是
  复制应用文件。
- 回滚：把旧 zip 解压回去即可，只要新版本没升过 `DATA_VERSION`（见下）。如果新版本升过，旧版本会弹
  「这份数据来自更新的 Folia」并退出，**不会**写坏数据。
- 想留备份：升级前把整个 `data/` 复制一份即可；程序本身不提供「导出/导入曲库」以外的数据搬移。

## 发布说明（0.1.0）

面向用户的文案在 [`plans/release-notes-0.1.0.md`](plans/release-notes-0.1.0.md)；2026-12-21 起
包根不再随包 `README.txt` 与 `README-upgrade.txt`（源码 `packaging/portable/README-portable.txt` 已删除）。
发布说明写清楚了：

- 当前是 **0.1.0**，`DATA_VERSION = 1`；
- exe **未签名**：首次运行会被 SmartScreen 拦一次，先 `certutil -hashfile <zip> SHA256`
  与发布页的 `.sha256` 比对，再「更多信息 → 仍要运行」；
- 没有自动更新，升级就是覆盖解压（见上一节）。

发版时把 `release/folia-v<版本>-win-x64.7z.sha256` 贴到发布页，
`release-notes-0.1.0.md` 作为发布页正文的草稿。

## 数据版本闸门（`electron/dataVersion.cjs`）

`data/config.json` 里的 `DATA_VERSION` 是唯一的数据格式版本：

- 每次启动先读它。`stored > APP_DATA_VERSION` → 弹框说明并用 `app.exit(1)` 退出（不回退、不写任何东西）。
- `stored < APP_DATA_VERSION` → 顺序跑 `MIGRATIONS` 里 `to` 大于当前值的步骤，每一步之后写回键；中途抛错
  就停在当时的版本、弹框报错并退出，**不删文件**。
- 以后加表/改列：在 `MIGRATIONS` 追加 `{ to: 2, what: '...', run() {...} }` 并同时把 `APP_DATA_VERSION` 加 1。
  `MIGRATIONS[0]` 是首版的空步骤，只负责把全新数据目录的键写成 1。

## 页面从哪来：内置 127.0.0.1 静态服务（`electron/localAppServer.cjs`）

打包版和开发版都从 `http://localhost:3000` 加载页面，**不再走 `file://`**：

- 为什么必须一样：Chromium 把 `http://localhost:3000`、`http://127.0.0.1:3000`、`file://` 当成三个不同的
  origin，而 IndexedDB / localStorage / Service Worker 都按 origin 隔离。开发版一直跑在 `localhost:3000`，
  打包版若走 `file://`，用户从开发版粘过来的 `data/` 会读不到曲库、评级、歌词草稿。
- 主进程在 `app.whenReady()` 里先 `localAppServer.start()`，再 `createWindow()`；端口固定 3000，被占用就
  弹「端口 3000 被占用」并退出，**不换端口**（换了就换 origin，等于换数据）。
- `loadAppEntry` 只有一句 `win.loadURL(appEntryUrl(query))`（`electron/appOrigin.cjs`）；`tools/check-release-layout.mjs`
  会在 CI/门禁里拦住 `loadFile(`、写死 `127.0.0.1` 的地址，以及其它地方改 `userData` 的代码。
- 服务只认 GET/HEAD，`no-store`，路径归一化防 `..`；`dist/` 里没有的文件返回 404，不存在的「目录」回
  `index.html`（SPA 路由）。
- Electron 构建里 PWA 插件被关掉（`vite.config.ts` 的 `VitePWA({ disable: !!process.env.ELECTRON })`）：
  `file://` 不能注册 SW，而且覆盖升级时旧 SW 会把用户锁在旧页面上。浏览器/Docker 构建照旧注册。

## 为什么单独一份配置

根 `package.json` 的 `build` 段仍是上游那套（nsis + 模型 + mnn + ffmpeg + steam-audio），它假设仓库里有
`models/`、`build/mnn/...`、`build/ffmpeg-audio` —— 这些**一个都不在**，直接用会报错。
`packaging/portable/electron-builder.json` 只带跑得起来的资源：

- 渲染产物 `dist/`、主进程 `electron/`、`shared/`、`package.json`；
- 图标与托盘图；
- **两个模型权重不随包**（`beat_this-wgsl.bin` 41 MB + `htdemucs-wgsl.bin` 92 MB，2026-11-27 M3-22 A6 起）：
  安装机与开发机都只从 `<data>/components/models` 读权重（`<data>` 见文末「数据根」；开发版 2026-12-09 起
  也从仓库 `data/components/models` 读，不再放仓库根 `models/`）。包里只留一个
  `data/components/models/README.txt` 占位。读取顺序只有 `<data>/components/models` 一处；
  `npm run models` 把权重下载到 `data/components/models`，`extraResources` 不拷任何 `.bin`。
- **Windows 壁纸 helper** `folia-wallpaper-helper.exe` 随包（`build:wallpaper-helper` 真编译后放 `resources/`）；
- **不带** `build/mnn` 等上游额外资源。
- **不带** `LICENSES.chromium.html`（19.4 MB 的 Chromium 与第三方许可汇编）：2026-12-09 起改为给链接
  （Chromium 的 `LICENSE`：`https://chromium.googlesource.com/chromium/src/+/main/LICENSE`；
  Electron 的 MIT `LICENSE`：`https://github.com/electron/electron/blob/main/LICENSE`）；Electron 自己的
  `LICENSE.electron` 仍随包。`buildPortable.mjs` 在打包后删掉该文件，`verify:release` 会拦回潮。
- **产物格式**（2026-12-09 起有 7z，2026-12-14 起 7z 成为唯一默认）：`npm run pack:portable` 直接出
  `folia-v<版本>-win-x64.7z`（LZMA2 `-mx=9`，zip 的 158.6 MB → 99.8 MB）并附 `.sha256`；需要 zip 时加 `--zip`。
  打包与验收都用 `node_modules/electron-winstaller/vendor/7z.exe`，构建机不需要另装 7-Zip；要换实现用
  `SEVEN_ZIP` 指向 `7z.exe`。Windows 11 资源管理器能直接解 7z；给 GitHub 上传也以 7z 为准，150 MB 以上的 zip 不再产出。

## 模型与壁纸（M1-02 决定，2026-11-15；2026-11-18 两个都随包；2026-11-27 起改为不随包）

`shared/modelManifest.json` 仍是唯一的清单来源：

| 文件 | 字节 | 用途 | 打包 |
|---|---|---|---|
| `beat_this-wgsl.bin` | 41,102,271 | automix 拍点、Beat FX / 智能动感模式 | **不随包**，用户自备（下载/导入/自行放入） |
| `htdemucs-wgsl.bin` | 91,838,176 | 人声/伴奏分离（K 歌、伴奏轨、表现模式） | **不随包**，同上 |

`data/components/models/README.txt` 随包（构建时生成），写清两个模型怎么获取、字节数与 sha256。开发版与
绿色版读同一处 `data/components/models`（`npm run models` 下载到这里）；没权重时界面标「未就绪」而不是
崩：`beat_this` 缺失退化 automix 拍点与 Beat FX，`htdemucs` 缺失只影响 K 歌/伴奏分离；播放、歌词与可视化
不受影响。**没有 `resources/models` 兼容层**（2026-12-09）：本 fork 尚无用户，不必迁就老安装包。

壁纸：仅支持 Windows。`folia-wallpaper-helper.exe` 由 `npm run build:wallpaper-helper` 构建并随包
（需要 Rust 工具链），构建步骤里先跑 `npm run build:wallpaper-helper`，再执行 electron-builder。

## 三个坑

1. **`electronDist` 指到 `node_modules/electron/dist`**，于是 electron-builder 不会再去 GitHub 下 110MB 的
   electron zip。
2. **`electron-builder` 收集生产依赖时会调 `npm`**，而本仓库的 npm 在 `.runtime\node\` 里、不在 PATH 上；
   不把那个目录加进 PATH 就报 `No JSON content found in output`（它把 npm 的报错当成了输出）。
   `dev/packaging/buildPortable.mjs` 会先找 PATH 上的 npm，找不到就在 `.tmp/npm-shim/` 造一个最小垫片
   （`config list` 输出空、`list` 输出 `{}`），让 builder 退回目录遍历收集依赖；有 npm 的机器直接用真的。
3. **仓库里留一份解出来的应用会让 vite 构建卡住**：`.tmp/release-smoke`、`.tmp/smoke-in`、
   `release/copy-test` 这类目录被构建插件扫到之后，`vite build` 会从 7 秒变成十几分钟都出不来。
   `buildPortable` 每次开工前清这三个目录；`verify:release -- --smoke` 跑完也会删。

## 体积

`app.asar` 约 31 MB（渲染产物 + 主进程，2026-11-18 实测 32,651,716 B）；`win-unpacked` 约 475 MiB（Electron
本体为主）。zip 约 180 MB（2026-11-16 包，未含 htdemucs）。下载模型不随包，所以 zip 里没有那 132.9 MB。

## 页面不再有任何出网点（2026-11-16，M1-12）

`dist/index.html` 与它引用的 CSS 现在整份拷到任何地方都不会联网：

- **CSP meta** 由 `dev/csp/buildCspPlugin.mjs` 在 build 时经 `transformIndexHtml` 注入（dev 不注入——
  Vite 需要 inline/eval）。放行项逐条有据：`'unsafe-inline'` 给 index.html 里 2 段内联脚本（启动屏明暗、
  去遮罩）与 1 段内联样式；`folia-cover:` 给封面自定义协议；`blob:`/`data:` 给音频与字体；
  `http://127.0.0.1:*`/`ws://127.0.0.1:*` 给主进程本地接口的回环。
- **远程字体已收进包**：`src/assets/fonts/noto-serif-sc-chinese-simplified-{400,500}-normal.woff2`
  （1,507,260 B + 1,526,308 B，共 2.97 MiB）。Vite 会改写成相对路径 + 内容哈希；**不要放 `public/`**——
  那里的绝对路径 `/fonts/...` 在旧 `file://` 下指向盘符根，字体会静默回落到系统字体。
- **importmap 已删**：上游 web 版留下 8 条指向 CDN 的裸模块名映射，本地版从不裸 import。

`tools/check-offline.mjs` 扫 `.ts/.tsx/.cjs/.mjs/.js/.jsx/.css/.html`，并支持 `--dist` 扫构建产物；当前
出网能力命中 **0 处**（另有 25 处「本机能力」在白名单里）。

## 数据根（开发版与打包版同一个形状）

- 打包版：`<exe 所在目录>/data`（`electron/portable.cjs` 的 `applyPortablePaths`）。写不进去时（Program Files、
  只读 U 盘、网络盘）不回落 `%APPDATA%`，弹「无法写入数据目录」并退出（`a316dc24`，2026-11-14）。
- 开发版：`<repo>/data`（`applyDevDataPaths`）。2026-12-05 起不再用 `<repo>/data/dev`：旧数据会自动上移，
  `%APPDATA%/Folia-dev` 也会并进来；合并只补缺、不覆盖，`data/config.json` 已存在就跳过。
- 这就是「把开发版 `data/` 粘进打包版」能直接用的原因：两边数据的 origin（`http://localhost:3000`）与目录
  形状完全一致。

## 版本号（2026-12-17 起）

`package.json` 的 `version` 是 `A.B.C-YYMMDD` 两段式：

- **`A.B.C` 是上游 folia-major 的 release 版本号**，本项目追平到哪个上游 release，就写哪个号；
- **`-YYMMDD` 是发版当日的日期**（两位年、月、日），例：`0.8.4-261217` = 上游 0.8.4 在 2026-12-17 出的包。
  同一天多次出包沿用同一版本号；跨天出包用当天日期。

每次出包只改这三处：`package.json` 的 `version`、`package-lock.json` 顶部的 `version` 与
`packages[""].version`、`docs/release-notes-<版本>.md`。`__APP_VERSION__` 由 vite 定义从 `package.json`
读；设置页的版本行只在开发版追加分支与提交哈希，发布包只显示版本号。
