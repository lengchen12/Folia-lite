# 0.8.4-2.1（2026-12-16）

两段式版本号：`0.8.4` 对齐上游 release，`-2.1` 是本项目的本地发布号（接在 0.8.2-2.0 之后）。

产物：`release/folia-v0.8.4-2.1-win-x64.7z` 与 `.sha256`。

## 新增

- 冷启动提速：曲库摘要表、首帧直接进入目标页面、启动后台维护延后，并新增启动时间线日志
- 同步上游 0.8.4：主进程对外请求统一走兜底请求，异常状态码不再让应用崩溃
- 新增歌词样式「方块字」(tessera) 与「比特」(bit，草稿)
- 翻译工作台第 2/3 步可「写入曲库」（与批量翻译共用写入逻辑）
- 「切歌自动聚焦」开关回到播放页设置

## 修复

- 忽略规则未保存的修改会先询问再丢弃
- 探索墙读库失败时不再把空墙写回首屏快照
- ReplayGain 切档提示补上副标题
- 「比特」暂停时静止并补画暂停态；频谱取样保留噪声底，monet 观感不变

## 注意

- 覆盖升级前建议先备份 `data`；推荐清空旧目录里除了 `data` 外的文件，再解压新包
- exe 未签名，首次运行会被 SmartScreen 拦一次：更多信息 → 仍要运行
- 不兼容上游 folia-major 的用户数据；不维护 Linux/macOS

## 门禁

- `tsc --noEmit`：0
- 全量 `vitest run`：11,959 通过 / 22 跳过 / 0 失败（970 个文件：969 通过 / 1 跳过）
- `dedicatus`：新问题 0（基线 37）；`dedicatus --lint`：新问题 0
- `node tools/check-offline.mjs --summary`：出网 0
- `node dev/packaging/verifyRelease.mjs`、`node dev/packaging/verifyDataCompat.mjs`：通过
