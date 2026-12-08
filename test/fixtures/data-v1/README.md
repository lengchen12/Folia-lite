# `data-v1` — 一份「旧版本写出来的 data/」回归夹具

`npm run verify:data-compat` 要做的事只有一件：把**旧版本留下的 `data/`** 指给**新打出来的包**，断言它还能把里面的库读出来。没有夹具时只能拿开发者本机的真实曲库跑（`--data <仓库>/data`），这有两个问题：

1. CI 里没有真实曲库，这条门跑不起来；
2. 真实曲库会随人的使用变化，同一份代码今天绿、下周可能因为库里多了什么而红，说不清是谁的问题。

所以这里放的是一份**固定的、很小的** data 目录。它满足：

- `config.json` 是旧版本写出来的（含 `INSTALLATION_ID`、`DATA_VERSION` 等）；
- `session/IndexedDB/` 里有 `KineticPlayerDB` 的旧 schema（当前是 v17）与至少 2 首曲目；
- `session/Local Storage/` 里带着旧版本的存储键；
- 解压后 **≤ 3 MB**，不含任何真实用户的路径、封面色或播放记录；
- 首次提交时在 `docs/plans/release-contract.md` 的 T7 行记下「夹具来自哪个版本」。

## 怎么生成

在任意一台有「能打开的小曲库」的机器上：

```bash
# 1. 用旧版本的应用建一个小库（2–3 首测试音频即可），正常退出，让 IndexedDB 落盘
# 2. 把它的 data/ 指给当前包，跑一次门，同时把搬进去的那份数据留下来
npm run verify:data-compat -- --data <那个库的 data 目录> --min-songs 2 --save-fixture test/fixtures/data-v1
# 3. 检查产物：只应出现 config.json、session/IndexedDB、session/Local Storage
```

`--save-fixture` 只复制这三样，不会带上缓存、封面、日志或 `artifacts/`。

## 现有夹具

- 生成于 2026-12-08，来自 `0.1.0` 的打包版（`release/win-unpacked`），`DATA_VERSION = 1`，schema v17，**3 首**假曲目（`Fixture Artist 1..3`），共 105 KB。
- 生成命令：`npm run fixture:data -- --songs 3 --fresh`（读 `release/win-unpacked`，用到系统 Edge；不碰仓库自己的 `data/`）。
- 它同时是「下一次升级」的旧库：`DATA_VERSION` 一旦从 1 升到 2，这份夹具就变成真正的旧数据，门禁会顺手验到迁移链。

## 没有夹具时

门禁仍然可用，只是必须显式给 `--data`：

```bash
npm run verify:data-compat -- --data ./data --min-songs 1
```

不给 `--data` 时默认读仓库自己的 `data/`（开发版真实库），这是维护者发版前手动跑的那一次。
