# Folia 0.1.0 发布说明（草稿）

日期：2026-12-08
产物：`release/folia-v0.1.0-win-x64.zip`（约 161 MB，zip 根 = 应用根）+ `.sha256`
适用：Windows 10/11 x64。纯本地播放器，不联网、不登录。

## 怎么装

解压到任意可写目录，双击 `Folia.exe`。数据落在 exe 旁边的 `data\`：

    data\config.json          设置与 DATA_VERSION
    data\session\             曲库索引、封面缓存、歌词草稿
    data\logs\                运行日志
    data\components\models\   自备模型权重（可选）

不要放在 Program Files、只读 U 盘或网络盘：程序不会回落到 `%APPDATA%`，
会直接提示「无法写入数据目录」并退出。

## 关于「未签名 exe」

本轮发布没有代码签名证书，首次运行会被 Windows SmartScreen 拦一次：

1. 先核对下载完整性：

       certutil -hashfile folia-v0.1.0-win-x64.zip SHA256

   与发布页的 `.sha256` 逐位比对，一致才继续。
2. 「更多信息」→「仍要运行」。之后系统会记住这个 exe。

这不是提权请求：程序不写注册表、不需要管理员权限。

## 升级

下载新 zip，解压到**旧的程序目录**并覆盖同名文件；`data\` 不要删、不要搬。
程序启动时会把 `data\config.json` 里的 `DATA_VERSION` 与自身版本比较：
旧数据自动迁移，来自更新版本的数据会拒绝打开并提示，避免写坏。

覆盖升级演练（`verify:upgrade`）在 CI 之外手工跑过：解压 → 启动 → 整包覆盖 →
再次启动，`data\` 条目与 `config.json` 哈希前后一致。

## 已知限制

- 没有自动更新；每次升级都是手动覆盖。
- mpv 不随包分发；要用原生引擎需自行安装 mpv（`winget install shinchiro.mpv`）。
- 可视化与年度回顾等重功能在低端机上可能掉帧，可在设置里换轻量样式。
- 年度回顾的年界是**北京时间 04:00**（不是 UTC 0 点），凌晨听的歌算前一天。

## 校验与排错

- 包结构、单一 origin、PWA 关闭、data 不进包：`npm run check:release`
- 冒烟（起包 → 读 origin/dataRoot/storage）：`node dev/packaging/verifyRelease.mjs --smoke <解压目录>`
- 覆盖升级演练：`node dev/packaging/upgradeSmoke.mjs`
