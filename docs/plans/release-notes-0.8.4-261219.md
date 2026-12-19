# 0.8.4-261219（2026-12-19）

版本号规则：前三位对齐上游 release，后面接发版当日日期。
本版 = 上游 `0.8.4`，发版日 `2026-12-19`。

产物：`release/folia-v0.8.4-261219-win-x64.7z` 与 `.sha256`。

## 新增与改进

- 设置「存储」页的封面占用按来源分项显示：原图（`.bin`）、256 / 512 / 1024 px 缩略图与旧版封面缓存分别列出大小
- 歌词页新增「双击切换可视化效果」开关（默认开启）：在播放页双击画面，从随机歌词动画样式池里换一个与当前不同的样式（保留随机设置、不弹提示）；关闭开关或不在播放页时不触发

## 文档

- README 的 8 张界面截图恢复为 PNG，并修正此前转换时丢失文件名的图片路径；七档信号牌恢复为 PNG，帮助页、应用内教程资源与测试同步更新

## 注意

- 覆盖升级前建议先备份 `data`；推荐清空旧目录里除了 `data` 外的文件，再解压新包
- exe 未签名，首次运行会被 SmartScreen 拦一次：更多信息 → 仍要运行
- 不兼容上游 folia-major 的用户数据；不维护 Linux/macOS
- 本次发布快照仅在本地，未打 tag、未上传 GitHub

## 门禁

- `tsc --noEmit`：0
- 全量 `vitest run`：12,109 通过 / 22 跳过 / 0 失败（984 个文件通过 / 1 个跳过，共 985）
- `dedicatus`：新问题 0（基线 37）；`dedicatus --lint`：新问题 0
- `node tools/check-offline.mjs --summary`：出网 0
- `node dev/packaging/verifyRelease.mjs`、`node dev/packaging/verifyDataCompat.mjs`：通过
