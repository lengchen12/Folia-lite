# 0.8.2-0.1（测试包，2026-12-09）

第一个「版本号两段式」的包：`0.8.2` 是追平的上游 release 版本号，`-0.1` 是本项目自己的发布号。

## 这一版改了

- **模型与权重只有一处落点**：开发版与绿色版都从 `<数据根>/components/models` 读（便携版就是 exe 旁的
  `data/components/models`；`npm run models` 也下载到这里）。`resources/models` 兼容层删除——本 fork 尚无
  用户，不必迁就老安装包；打包与 `verify:release` 都改为「包里不允许出现 `resources/models/`」。
- **设置页版本行**：发布包只显示 `folia-lite v0.8.2-0.1`；分支与提交哈希只在开发版追加。本项目的 GitHub
  地址显示为 https://github.com/lengchen12/Folia-lite（与上游 `chthollyphile/folia-major` 并列）。
- 内置权重：`beat_this-wgsl.bin` 41,102,271 B（sha256 `6365AE5B…8A967`）、`htdemucs-wgsl.bin`
  91,838,176 B（sha256 `27D5331A…37D8D1`），测试包已随 `data/` 提供。

## 怎么装

把 zip 解到任意可写目录，exe 旁的 `data/` 保留（曲库、配置、组件都在里面）。覆盖升级只替换程序文件，
`data/` 不受影响；稳妥起见先备份 `data/`。

## 门禁

`typecheck` 0；`dedicatus` 新问题 0（基线 37）；`check-offline` 出网 0；`lint` 新问题 0。
