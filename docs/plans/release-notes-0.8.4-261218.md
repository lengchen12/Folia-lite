# 0.8.4-261218（2026-12-18）

版本号规则：前三位对齐上游 release，后面接发版当日日期。
本版 = 上游 `0.8.4`，发版日 `2026-12-18`。

产物：`release/folia-v0.8.4-261218-win-x64.7z` 与 `.sha256`。

## 修复

- 冷启动启动屏体验：窗口等内容首帧绘制完成后再显示（`ready-to-show`，4 秒兜底），F 标记立即可见；去掉启动遮罩 180ms 延迟淡入与待机动画，bootstrap 延后到首帧之后加载（双 rAF、400ms 兜底）；落地页就绪即淡出遮罩（最小可见时长 0）
- 探索模式切卡片墙掉帧：空闲时预取首页与 BravaisStage 懒加载块（含 CSS）；历史看板只在历史行读取快照；本地首页分组的实体归属原地追加、封面线性扫描并跨重挂缓存
- 设置「渲染显卡」页首次打开不再自动查询完整 GPU 信息（避免 GPU 进程短暂停顿导致掉帧），改为点「检测」按需读取并缓存
- 液态玻璃表面去掉跟随指针的光斑与按压变形，保留静态顶部高光、内侧柔光与底部光池

## 审计（上次打包以来）

- 修补上次合并液态玻璃后遗留的 4 个设置页测试（Segmented 选中态透镜下的重复标签需按 `aria-hidden` 忽略）
- `GpuPreferenceRow` 两处 `.catch` 回调补 `error: unknown`，并清理多余 lint 抑制条目

## 注意

- 本包为 `0.8.4-261218`，同一天再次出包沿用同一版本号
- 覆盖升级前建议先备份 `data`；推荐清空旧目录里除了 `data` 外的文件，再解压新包
- exe 未签名，首次运行会被 SmartScreen 拦一次：更多信息 → 仍要运行
- 不兼容上游 folia-major 的用户数据；不维护 Linux/macOS
- 本次发布快照与 tag 仅在本地，未上传 GitHub

## 门禁

- `tsc --noEmit`：0
- 全量 `vitest run`：12,088 通过 / 22 跳过 / 0 失败（984 个文件通过 / 1 个跳过，共 985）
- `dedicatus`：新问题 0（基线 37）；`dedicatus --lint`：新问题 0
- `node tools/check-offline.mjs --summary`：出网 0
- `node dev/packaging/verifyRelease.mjs`、`node dev/packaging/verifyDataCompat.mjs`：通过
