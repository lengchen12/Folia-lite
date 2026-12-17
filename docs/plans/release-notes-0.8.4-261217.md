# 0.8.4-261217（2026-12-17）

版本号规则调整（2026-12-17 起）：前三位对齐上游 release，后面接发版当日日期。
本版 = 上游 `0.8.4`，发版日 `2026-12-17`。

产物：`release/folia-v0.8.4-261217-win-x64.7z` 与 `.sha256`。

## 新增

- 元数据「问题」筛查页按组展示：封面不一致、歌手写法、疑似重复三类问题按组列出，组内可展开逐首，支持按组翻页
- 性能第二轮优化（W1–W4）：
  - 画布像素上限在 1× 屏幕生效、`auto` 模式上限到 1.25×，补齐「比特」「立体模型」两套可视化
  - 预取下一首音频源，换歌更快；补上换歌 `play:*` 打点
  - 打开搜索不再等转场半圈，直接换内容
  - 打开设置不再重渲染首页墙，设置内容延后到壳首帧；位移图移入 Worker；悬停提示收敛到容器
- 性能量具：本地 HTTP origin 工装、GPU 越界坏读数剔除、第三次整机基线与第二轮优化方案文档

## 修复

- 设置开关的 Promise 显式丢弃、HomeMountLayer 改用 `getBoundingClientRect` 触发重排（lint 告警清零）
- 探索模式左上角导航图标（目录 / 歌手 / 专辑 / 歌单 / 历史）点击无反应的问题（首页内多调用一次导航 hook 导致启动落点弹回）

## 注意

- 版本号规则改为「上游 release-发版日期 YYMMDD」：本包为 `0.8.4-261217`，同一天再次出包沿用同一版本号
- 覆盖升级前建议先备份 `data`；推荐清空旧目录里除了 `data` 外的文件，再解压新包
- exe 未签名，首次运行会被 SmartScreen 拦一次：更多信息 → 仍要运行
- 不兼容上游 folia-major 的用户数据；不维护 Linux/macOS

## 门禁

- `tsc --noEmit`：0
- 全量 `vitest run`：12,086 通过 / 22 跳过 / 0 失败（984 个文件：983 通过 / 1 跳过）
- `dedicatus`：新问题 0（基线 37）；`dedicatus --lint`：新问题 0
- `node tools/check-offline.mjs --summary`：出网 0
- `node dev/packaging/verifyRelease.mjs`、`node dev/packaging/verifyDataCompat.mjs`：通过
