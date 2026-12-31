# 文档索引

> 2026-11-15 整理。规则：**docs 只描述仓库里还活着的东西**。已删除子系统的文档直接删（历史在 git 里，摘要见 [plans/history.md](plans/history.md)）。

## 一、现在该读的

| 文档 | 内容 | 状态 |
|---|---|---|
| [ROADMAP.md](ROADMAP.md) | `M1` 底板收口 / `M2` 界面 / `M3` 特性；含 2026-11-15 收口状态与排期 | 现行 |
| [seam-narrow-bar.md](seam-narrow-bar.md) | 书脊（窄信息条）底部渐变：硬边的成因、加它与破它的两个提交、**禁改清单**与正确改法 | 约束 |
| [plans/history.md](plans/history.md) | 已完成批次与教训（含 2026-11-15 的搜索、速记、打包、上游第一批） | 现行 |
| [plans/asset-storage.md](plans/asset-storage.md) | 封面/歌词/伴奏的磁盘布局、索引、回收（产物的唯一权威文档） | 现行 |
| [plans/taste-affinity.md](plans/taste-affinity.md) | 喜爱度引擎：双分数、线性证据、按天懒衰减、探索比例与口味基准、点赞点踩（M3-13） | 计划 |
| [plans/local-discover.md](plans/local-discover.md) | 本地探索：长按三模式进页、随机 / 熟悉 / 陌生分区、组歌单扩展（M3-06a–d） | 计划 |
| [plans/search.md](plans/search.md) | 真·全局搜索：五字段、四模式、排序、结果进 B 墙、歌词搜索（M2-08 已实现；M3-07 计划） | 已实现 / 计划 |
| [plans/playlists.md](plans/playlists.md) | 歌单：死链复活、Dexie 固化、五个内置智能歌单、M3U8/XSPF 交换与「歌单备份与跨应用重建」（M2-09 / M2-10 / M3-08 / M3-09 / M3-11） | 计划 |
| [plans/tutorials.md](plans/tutorials.md) | 教程：Ponder 交互教程整体移除、设置里的静态文字框架、六类目录与首批 8 篇（M2-12 / M3-10） | 计划 |
| [plans/perf-budget.md](plans/perf-budget.md) | 性能预算的唯一口径：内存 / CPU / GPU / 磁盘写入的五维驱动、硬上限、验收数字与测量协议（M1-11） | 现行 |
| [plans/perf-fixes.md](plans/perf-fixes.md) | 第一份基线的四项超预算拆解与修法排序：DOM 泄漏 / GPU private 442 MB 归因 / 换页预算拆口径 / 帧成本表（M1-14） | 现行 |
| [plans/idle-memory.md](plans/idle-memory.md) | 静息内存三项候选的可行性、证据强度与开关落点：启动预热（待归因）/ 设备像素上限 / 后台节流默认值，含设置页集成清单与验收协议（2026-12-12） | 计划 |
| [plans/startup-splash-ready.md](plans/startup-splash-ready.md) | 启动遮罩等落地页就绪再淡出（A1 + 统一走门）：F 动画完整播完、四种落地面就绪口径、唯一门与看门狗、竞态与验收（2026-12-16） | 计划 |
| [plans/perf-round-2.md](plans/perf-round-2.md) | 性能二轮四方向定向优化：画布像素上限分段 auto 与早退修复、内存增长归因测量、换歌延迟（打点/预取/去轮询）、开搜索与开设置首帧（2026-12-17） | 计划 |
| [plans/command-palette.md](plans/command-palette.md) | 命令面板 B 档收口：现状盘点、五种割裂的诊断、14 类 surface 的保留/搬走清单、三刀与验收（M2-18） | 计划 |
| [plans/desktop-lyric-cleanup-task-book.md](plans/desktop-lyric-cleanup-task-book.md) | 任务书：移除旧「桌面歌词」四开关组合、小窗播放器更名「桌面歌词」、清理 macOS/Linux 冗余代码、标题栏锁换壁纸入口、壁纸模式托盘可靠退出（2026-12-19，已完成） | 已完成 |
| [plans/song-quality-badge-task-book.md](plans/song-quality-badge-task-book.md) | 任务书：歌曲音质徽标（CD++/CD+/CD/有损+/有损/有损- / 未知）：档次判定规则、CD/磁带图标与 +/- 分档、元数据工作台「音质」列、悬浮播放器主标题徽标（2026-12-19） | 已完成 |
| [plans/song-match-optimization.md](plans/song-match-optimization.md) | 策划书：匹配旧歌曲逻辑优化——旧条目删除与二次确认、疑似重复检测与合并（present→present、评分字符级修复）、有文件无条目对账、审核发现的统计/评级/缓存/状态缺口与分期（2026-12-24） | 已完成 |
| `plans/m3-04-lyrics.md` | M3-04 逐字歌词的调研与可执行规格：读链证据、vocals 可行性、六方案对比、`lyric_words_v1_*` 缓存、S1–S4 切片与人工验收 |
- [plans/lyrics-forced-alignment.md](plans/lyrics-forced-alignment.md)：歌词强制对齐（M3-26）——模型实际身份、按行给窗口的链路、起点标注与质量检测已落、Qwen3-ForcedAligner 三条接入路线与代价
- [plans/song-rating.md](plans/song-rating.md) — 评级与五个内置歌单：五颗心、一首歌一档、点击循环与启动归一（2026-12-04）
- [plans/year-in-review.md](plans/year-in-review.md) — 年度总结：点一次算一次存一份的十页「你的这一年」，数据源盘点、冻结模型、页面清单、文案模板与 LLM 润色、P1–P5 与不做清单（2026-12-05，计划中）
- [plans/year-review-persistence-career.md](plans/year-review-persistence-career.md) — 年度盘点延伸：永久留档与任意年份回看、AI 文案独立刷新、同版式的「生涯汇总」（2026-12-29，已完成）
- [plans/lyrics-workspace.md](plans/lyrics-workspace.md) — 歌词工作台（M3-24）：五分区、草稿机制、审核与 diff、切片与验收
- [plans/metadata-workspace.md](plans/metadata-workspace.md) — 元数据工作台（第一版）：总览与缺失筛查、歌词三态、512 封面为什么要显式量、自绘下拉的原因
- [plans/lyric-timing-fusion.md](plans/lyric-timing-fusion.md) — 逐字时间的三层证据（MFA 字级 / 人声起音 / 节拍网格）：融合规则、Beat This 只做约束不做决定、P0–P4 分期与不做清单
- [plans/word-onset-refinement.md](plans/word-onset-refinement.md) — 词起点起音细化（实验臂 F）：算法/阈值、只动起点的产品语义、配对读数（行内 −6 ms、行首 +32 ms）与「不默认开启」的结论（2026-12-03）
- [plans/word-timing-boundaries.md](plans/word-timing-boundaries.md) — 逐字时间的正确顺序：先定行首/行尾、再行内均分、最后微调；把已有工作按三层归位，附边界实测（MAE 0.678 → 0.545，完美边界 0.222）与 P1–P3（2026-12-03）
- [plans/word-timing-sidecar-benchmark.md](plans/word-timing-sidecar-benchmark.md) — 逐字时间真值基准：用曲库 7 首带逐字时间的外挂歌词评估 ASR 对齐链路，25 s / 5 s / 5 s+去重对比、修复与默认窗口变更（2026-12-28）
- [plans/line-timeline-realign.md](plans/line-timeline-realign.md) — 整首重排时间轴（纯对齐模型，无 ASR 听写）：准确歌词文本下按对齐模型重排行首 → 补齐行尾 → 可靠逐字稿，文本对不上直接报错，工作台草稿确认后写库，含 P0 门槛与 FIA 精修桥（2026-12-29；**P0 未通过，用户决定暂缓**，不排下一版本）
- [plans/line-timeline-realign-p0.md](plans/line-timeline-realign-p0.md) — 整首时间轴重排 P0 离线实验报告：7 首弱金标基线与无 ASR 定位搜索、文本不匹配检测、性能；结论为 P0 未通过；用户决定本项目暂缓，不进入 UI / 下一版本，见根因与 P0b 方向（2026-12-29）
- [plans/key-bpm.md](plans/key-bpm.md) — 每首曲的 BPM 与 Camelot 调性（第一版）：自写 FFT/自相关、12 音级 chroma + Krumhansl、缓存接口、20 首真实歌曲读数与已知不准（2026-12-03）
| [plans/optional-assets.md](plans/optional-assets.md) | 外部组件与权重盘点、全部改为用户自备、设置里的「组件」页、mpv 绿色版分析（M3-22） | 现行 |
| `plans/audio-workspace.md` | 音频处理工作台：按意图分五区（听感/改造/衔接/看/输出）、入口三处、A/B 分工与 P0–P6 排期（M2-38） |
| [plans/audio-inspect-spectrum.md](plans/audio-inspect-spectrum.md) | 音频工作台「看这首」可视化升级：64 段 + 4096 FFT、整曲声谱图、频谱峰值/平均、六频带能量、LUFS-I+峰值、波形/瞬态与立体声相位（Web 实时 / HiFi 离线）（2026-12-21） | 计划 |
| [plans/lyrics-workspace-amll-source.md](plans/lyrics-workspace-amll-source.md) | 歌词工作台浮窗与卡片导航、入口统一，以及 AMLL 在线歌词源（选择歌曲 / 批量获取限速与中止 / 预览写入曲库 / 原始 TTML 侧车保存）（2026-12-25） | 现行 |
| [plans/lyrics-batch-export.md](plans/lyrics-batch-export.md) | 歌词工作台「批量导出」实装：歌单 / 已有逐字稿 / 最喜爱 Top50 / 最近常听 Top50 / 搜索筛选、全来源收集、同目录侧车多格式写入与同名文件跳过/覆盖确认、ZIP 备选、并发取消与契约例外（2026-12-26；2026-12-28 修复侧车定位并收口旧入口） | 现行 |
| [plans/lan-remote-task-book.md](plans/lan-remote-task-book.md) | 任务书：局域网手机遥控页——默认关闭的独立入站 LAN hub（32110 端口、独立于 3000 与 dist）、token/二维码轮换、零外部资源的 H5 手机页、白名单遥控命令、简单防火墙/AP 隔离教程、离线/发布契约例外登记（2026-12-21） | 现行 |
| [plans/ktv-remote-plan.md](plans/ktv-remote-plan.md) | 改进策划书：局域网 KTV 场景——大屏唱/手机点，手机端去大封面与歌词、点歌搜索、歌单选择与加歌、可视化切换与人声开关（Web 路线 + HTDemucs 模型）、快照/命令/查询通道扩展与分期测试（2026-12-22） | 现行 |
| [plans/player-page-and-mini.md](plans/player-page-and-mini.md) | 播放页布局层与桌面歌词 / 小窗：四锚点落地的四刀（M2-05）、桌面歌词收口 / 新建小窗 / 删除三选项对照与推荐顺序（M2-06） | 计划 |
| [plans/capsule-states.md](plans/capsule-states.md) | 播放胶囊四态的判定：场景 × 形态决策表（2026-11-17 拍板）、esolveCapsuleMode 契约、P0–P3 四刀与验收（M2-19） | 计划 |
| [plans/motion-continuity.md](plans/motion-continuity.md) | 动画机制对齐：iOS / 鸿蒙四条机制拆解、本仓六条证据、M2-20–M2-25 六刀（遮挡即停 / 按下即反馈 / 速度接手 / 手势进度 / 首帧预取 / 词汇表）、验收协议与待拍板三件 | 计划 |
| [plans/motion-audit.md](plans/motion-audit.md) | 2026-11-16 全仓动画盘点：稳态干净在哪、三类浪费、P0/P1 清单，以及**第六、七节的三条否证**（阴影分波 / 哑光玻璃 / overscan 160） | 现行 |
| [plans/motion-baseline.md](plans/motion-baseline.md) | 动效基线口径：生产 50/42ms、ESC 5ms、队列面板 17ms、8 秒窗口 worst 17ms / 约 230fps；换层幕布与 StrictMode 两次教训 | 现行 |
| [dev-environment.md](dev-environment.md) | 便携开发环境、三条命令、踩过的坑 | 现行 |
| [packaging.md](packaging.md) | 绿色版打包：构建序列、electron-builder 配置、体积账 | 现行 |
| [plans/release-readiness.md](plans/release-readiness.md) | 发布就绪评估：距离可发布差什么、开发版 `data` 为什么粘不进打包版（origin 隔离）、覆盖升级的三个伤数据点与修复方案（2026-12-04） | 现行 |
| [plans/release-contract.md](plans/release-contract.md) | 发布与升级契约：四条不变量（一个数据根/origin/模组目录/覆盖不碰 data）、P0 任务表、R 系列代码规则、六道自动门与人工冒烟清单（2026-12-04 起稿，2026-12-05 全部落地，见 §10） | 现行 |
| [plans/layered-packaging.md](plans/layered-packaging.md) | 分层打包（拆包发布）计划：runtime/app 两层边界、版本闸门、完整包 + app-only 形态、任务分解与验收（2026-12-11 起稿，后续分步落地） | 待办 |
| [plans/release-audit-2026-12-08.md](plans/release-audit-2026-12-08.md) | 发布前审计：12-05..12-08 的 38 个提交、修前 3 红/修后 0 红的门禁原始数字、重打的包与冒烟，以及仍未解决的七条（年度盘点帮助页与 e2e、产品名、签名、版本号、UTC 边界、hifi lint 例外） | 现行 |
| [plans/release-audit-2026-12-10.md](plans/release-audit-2026-12-10.md) | 发布后审计：快照 `2ce53f2c0` 之后 12 个提交的逐条结论、修掉的四件小事（取消隐藏丢 missing 标记、隐藏链路缺测试、玻璃条样式表注释与 BOM、README 索引）、没修的跨层问题（隐藏计数把 missing 算进去）与门禁原始输出 | 现行 |
| [plans/release-audit-2026-12-11.md](plans/release-audit-2026-12-11.md) | 0.8.2-0.1 以来 28 个提交的审计：修掉 5 处小问题、P1 草稿串用（未修，待复核）、main 合并的四组规划（未执行） | 现行 |
| [plans/release-notes-0.1.0.md](plans/release-notes-0.1.0.md) | 0.1.0 发布说明：装机/数据位置、未签名 exe 的 SmartScreen 处理与 SHA-256 校验、覆盖升级、已知限制（无自动更新、无 mpv、北京时间年界） | 历史 |
| [plans/release-notes-0.8.2-0.1.md](plans/release-notes-0.8.2-0.1.md) | 0.8.2-0.1 测试包：模型统一落 data/components/models、设置页版本行与仓库链接、合并说明只写更新内容 | 历史 |
| [plans/release-notes-0.8.2-2.0.md](plans/release-notes-0.8.2-2.0.md) | 0.8.2-2.0 发布说明：字幕频谱、窗口位置开关、静息内存、上游第 13 批、歌单批量移除与撤销、忽略规则页、探索墙重拼、toast 改版；门禁与已知限制 | 历史 |
| [plans/release-notes-0.8.4-2.1.md](plans/release-notes-0.8.4-2.1.md) | 0.8.4-2.1 发布说明：同步上游 0.8.4 版本号、冷启动提速、方块字/比特样式、翻译写入曲库、切歌自动聚焦开关；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.4-261217.md](plans/release-notes-0.8.4-261217.md) | 0.8.4-261217 发布说明：版本号改日期规则、元数据问题按组展示、性能二轮优化（W1–W4）与性能量具；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.4-261218.md](plans/release-notes-0.8.4-261218.md) | 0.8.4-261218 发布说明：启动屏首帧与落地页就绪、设置 GPU 检测按需、探索切卡片墙预取与缓存、宽导航条展开掉帧修复、元数据问题列表按专辑分组、曲库监听增量重扫、液态玻璃去掉指针光斑、审计修补；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.4-261219.md](plans/release-notes-0.8.4-261219.md) | 0.8.4-261219 发布说明：封面占用按原图/缩略图分项显示、歌词页双击随机切换可视化样式并加开关、README 与帮助图片恢复 PNG；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.4-261220.md](plans/release-notes-0.8.4-261220.md) | 0.8.4-261220 发布说明：设置页合并与桌面歌词更名、标题栏壁纸入口与托盘退出壁纸模式、歌词四档主题方案与旧配置迁移、音频工作台批量伴奏与共享状态、歌曲质量徽标、上游第 14 批（原生 SMTC、专辑封面借用、Nebbia 新场景、music-metadata 13.3.0、LRC/SYLT 兼容、筛选整集播放、探索墙隐藏聚焦）、覆盖同步与开关回滚修复；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.4-261221.md](plans/release-notes-0.8.4-261221.md) | 0.8.4-261221 发布说明：音频工作台「看这眼」可视化升级（4096 点频谱、实时保持/平均、整曲频谱图、六频段能量、响度、整曲波形与立体声相位）、均衡器卡片与听歌页整理、匹配旧歌曲增强、关于页精简、审计修补；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.4-261223.md](plans/release-notes-0.8.4-261223.md) | 0.8.4-261223 发布说明（重制）：局域网 K 歌遥控（默认关闭的 32110 入站 hub、二维码/PIN 多手机会话、点歌与舞台、三态人声与调音）、批量伴奏与分轨预设改进、元数据问题分页、HiFi 回切修复、Pixi 可视化 CSP 兼容与随机背景下手动切换修复、README 增补；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.4-261224.md](plans/release-notes-0.8.4-261224.md) | 0.8.4-261224 发布说明：歌曲匹配优化（重复检测/合并/文件核对）、歌词原文译文与手动指定语言、HiFi 短暂提示音容错、数据缓存清理与界面紧凑整理；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.6-261229.md](plans/release-notes-0.8.6-261229.md) | 0.8.6-261229 发布说明：歌词工作台与 AMLL 在线歌词源、批量导出侧车、FIA 歌词编辑器、上游 0.8.6 同步、歌词时间轴校正、重复歌曲整组合并与自动认领、元数据高评分低质量筛选；门禁与注意事项 | 历史 |
| [plans/release-notes-0.8.6-261230.md](plans/release-notes-0.8.6-261230.md) | 0.8.6-261230 发布说明：年度回顾永久留档与任意年份回看、生涯汇总、AI 文案独立刷新与生涯作用域、跨年口径统一；修复与注意事项 | 历史 |
| [plans/release-notes-0.8.6-270101.md](plans/release-notes-0.8.6-270101.md) | 0.8.6-270101 累计发布说明（0.8.4-261223 之后）：悬浮播放条、歌词工作台与翻译链路、年度回顾/生涯汇总、HiFi 均衡器/原生效果链/固定增益、均衡器静态 preamp 与数据溯源场景预设、验证期定时器竞态修复；门禁与注意事项 | 当前 |
| [plans/release-notes-0.8.6-261231.md](plans/release-notes-0.8.6-261231.md) | 0.8.6-261231 累计发布说明（0.8.4-261223 之后）：悬浮播放条、歌词工作台与翻译链路、年度回顾/生涯汇总、HiFi 均衡器/原生效果链/固定增益；门禁与注意事项 | 历史（发布已撤回） |
| [plans/release-notes-0.8.2.md](plans/release-notes-0.8.2.md) | 0.8.2 发布说明：0.1.0 以来的歌词重构、曲目档案与「匹配旧歌曲」、探索墙与年度盘点、版本号与上游 0.8.2 的关系、已知限制 | 历史 |
| [component-tests.md](component-tests.md) | Playwright 组件回归：组件 218/218；`test/ui` 93 过 + 5 隔离 | 现行 |
| [client-logging.md](client-logging.md) | 日志规范（`[模块名]` 前缀、脱敏） | 现行 |
| [chore/known-non-bug-issues.md](chore/known-non-bug-issues.md) | 已知的非 bug 现象（不要当缺陷修） | 现行 |
| [help/README.md](help/README.md) | 用户帮助正文（纯文字 11 篇 + 索引），M3-10 接进应用内教程页的内容来源 | 现行 |
| [CODEMAP.md](CODEMAP.md) | 模块图与依赖量级，由 `npm run codemap` 生成 | 生成物 |

## 二、子系统参考（代码还活着）

| 文档 | 内容 | 状态 |
|---|---|---|
| [plans/hifi-exclusive-seek.md](plans/hifi-exclusive-seek.md) | 独占输出里的跳转：为什么 seek 会让 WASAPI 独占持续 under-run、为什么「按下进度条先切共享、安静 2.5 s 后自动回原生（连续拖动退避到 5/10/15 s）、暂停与换歌立刻回原生」、复测协议与试过无效的几种做法 | 现行 |
| [plans/hifi-exclusive-brief.md](plans/hifi-exclusive-brief.md) | **对外说明**：HiFi 独占踩过的坑与失败路子（含测量数据）、当前局限（seek 掉共享、同曲不回）、为什么要影子频谱；给外部专家的背景材料与七问 | 现行 |
| [plans/hifi-ao-lifecycle-report.md](plans/hifi-ao-lifecycle-report.md) | **对外说明（数据）**：AO 生命周期实验合并报告——30 轮现状、7 种参数矩阵、21 次 seek+重建全表、100 轮验收（94/100、88/100）、40 轮失败归因、AO 日志时间线、设计与验收矩阵、给专家的七问 | 现行 |
| [plans/hifi-output-lifecycle.md](plans/hifi-output-lifecycle.md) | **施工方案（M3-14）**：把 seek 之后的「谁有权改输出状态」收口——四维状态模型（requested / available / actual mode / fallback reason+scope）、实际输出的证据规则、切歌阶段与代次、`outputRecovery` 有限重试；不做：改 seek 重建核心、动 DoP、重写 mpv 状态机 | 现行 |
| [plans/hifi-volume.md](plans/hifi-volume.md) | 音量归谁管：端点音量是硬件音量（独占照样衰减）、我们原来的两层叠加为什么导致「进度条在走但没声音」、现在只有一条音量路径、M3-12 P1 的 `hardware/software/none` 能力位与回退规则 | 现行 |
| [`plans/hifi-baseline.md`](plans/hifi-baseline.md) | 音质基线：当前的独占/共享/回独占行为、音量模型与历次踩坑 |
| [plans/hifi-badge.md](plans/hifi-badge.md) | HiFi 小牌子：为什么宽度在 31.7–205 px 之间跳、改成「图标 + 定长 token」固定 104×20、token 规则与九种形态盘点、给设计师的八枚 16×16 图标清单与验收 | 现行 |
| [plans/hifi-output-regression.md](plans/hifi-output-regression.md) | **下一阶段计划（专家评估后）**：指标口径重命名、阶段模型与 under-run 判定表、M3-16 回归矩阵 / M3-17 多格式 / M3-18 真实 DAC / M3-19 DSD / M3-20 bit-perfect / M3-21 Seek→Pause，顺序与预算 | 现行 |
| [plans/hifi-equalizer.md](plans/hifi-equalizer.md) | 均衡器进 HiFi（mpv lavfi 原生滤镜）：上游无此特性对照、产品语义（直通/已处理、效果链边界、DoP）、契约与 `af` 更新策略、P0 频响/探针门禁、分期与待拍板清单（2026-12-30，P0 已通过） | 计划 |
| [plans/hifi-equalizer-p0.md](plans/hifi-equalizer-p0.md) | 均衡器进 HiFi 的 Phase 0 实验报告：原生 lavfi 频响验收（44.1/48/96/192 kHz）、`af` 设置时机与热更新、6 声道保持、DoP 行为、削波/CPU 读数；真实 WASAPI 测试全程 `--mute=yes`，未静音验收仍待 Phase 3（2026-12-30） | 现行 |
| [plans/hifi-effects.md](plans/hifi-effects.md) | HiFi 原生效果链（部分效果）策划：Phase 1 高/低通、宽度、压缩与逐项支持状态、信号链如实显示已实装；Phase 2–3（比特降质、空间混响、场景声线统一；抖晃与黑胶噪声）只记方向（2026-12-30） | 计划 |
| [plans/hifi-effects-p0.md](plans/hifi-effects-p0.md) | HiFi 原生效果链 Phase 0 实验报告：高/低通频响、宽度矩阵、压缩器静态/时间常数/响度拟合与最终映射、6 声道/DoP 证据，以及音频增益（ReplayGain 固定增益）数值与真机 `af` 热更新补测（2026-12-31） | 现行 |
| [plans/hifi-effects-next.md](plans/hifi-effects-next.md) | HiFi 效果链下一步任务书：Phase 1 收尾（P0 剩余测量与真机探针、真实 af 状态、部分效果与绕过提示、场景声线短期修复、正确性 bug）与独立伴随项「音频增益（ReplayGain）」（2026-12-31） | 计划 |
| [plans/hifi-scene-sound.md](plans/hifi-scene-sound.md) | 场景声线与 HiFi：影厅声线目前仅在 Web 生效的链路取证、短期如实显示与切 Web 引导、长期复用 Steam Audio IR 进 mpv 卷积的方案与 P0 门禁、与「空间混响」的互斥规则（2026-12-30） | 计划 |
| [plans/equalizer-preamp-presets.md](plans/equalizer-preamp-presets.md) | 均衡器静态 preamp 与权威数据场景预设策划：自动 preamp 公式与手动微调、Web/HiFi 两端实现、6 个数据溯源十段曲线与 preamp 数值、迁移/验收/P0（2026-12-31） | 现行 |
| [plans/equalizer-preamp-p0.md](plans/equalizer-preamp-p0.md) | 均衡器静态 preamp Phase 0 实验报告：lavfi `volume=…dB:precision=double` 可行性、44.1/48/96/192 kHz 衰减与 Web 频响差、满幅 + 全段 +12 自动 preamp 的削波余量、6 声道/DoP 与尚未完成的真机听感验收（2026-12-31） | 现行 |
| [plans/hifi-stream-silence-report.md](plans/hifi-stream-silence-report.md) | **实验报告（程序侧）**：A/B/C/D 四臂对照与两条 soak 的原始读数——设备重开 / 掉共享 / under-run / `keptAlive` / 恢复耗时；结论「`--audio-stream-silence=yes` + 不重建输出必须成对」，残余「刚拖完立刻暂停偶发掉共享」，以及用户自行试播的方法 | 现行 |
| [plans/hifi-night-verify-report.md](plans/hifi-night-verify-report.md) | **通宵验证报告（程序侧）**：M3-16 回归矩阵七场景 300 次、M3-21 阶段建模与 190 次前后对比、M3-17 六种格式素材、M3-19 DSD/DoP 五项判据、M3-20 bit-perfect 三层验证；含「证明了什么 / 没证明什么」与明天的人工验收清单 | 现行 |
| [plans/hifi-stream-silence.md](plans/hifi-stream-silence.md) | **实验分支（feat/hifi-stream-silence）**：用 `--audio-stream-silence=yes` 让独占流在 seek / 暂停期间保持运行、seek 后不再 `ao-reload` 拆设备；四组对照数据、四处接线、回退开关 `streamSilence` | 现行 |
| [plans/play-history.md](plans/play-history.md) | 播放历史：`play_events` / `play_daily` / `local_music` 六列三个分辨率、一次聆听的固化规则、`local_music_tombstones` 墓碑与保留策略 | 已落地（M3-02） |
| [plans/history-board.md](plans/history-board.md) | 历史看板墙：Bravais 里的「海报 + 门卡墙」，TOP10/30/100 与最近收听都是虚拟专辑（M2-30） | 计划 |
| [shadow-spectrum-brief.md](plans/shadow-spectrum-brief.md) | **对外专项**：影子频谱的已验证事实、走过的六条弯路、三条候选架构对照、十个待专家回答的问题与复现方法 | 现行 |
| [karaoke.md](plans/karaoke.md) | K 歌 / 伴奏的交互与流程（未开工） | 计划 |
| [upstream-watch.md](plans/upstream-watch.md) | 怎么判断上游提交值不值得摘；含 2026-12-30 非 main 活跃分支盘点 | 现行 |
| [upstream-batch14-not-taken.md](plans/upstream-batch14-not-taken.md) | 上游第十四批「权衡后不取」记录：PR #1496 壁纸输入浮窗、PR #1359 字体笔画手写 CJK 的提交/文件/许可与重考前提，及无本地对应/在线/updater 未取 PR 简表；第五节记录 0.8.5–0.8.6 Miro/Nebbia 直接手写与 Make Me a Hanzi 等替代数据的许可、体积与原型范围，5.6 节记录 Tegaki / Hanzi Writer / AnimCJK 轮子调研 | 现行 |
| [upstream-086-sync-summary.md](plans/upstream-086-sync-summary.md) | 2026-12-27 对齐上游 0.8.6 的盘点文章：起点缺失项、今天移植的 4 笔提交、FIA 编辑器与歌词工作台逐字稿对比、当前差距复核与「能取却没取」清单 | 现行 |
| [wallpaper-mode.md](wallpaper-mode.md) | 壁纸模式（仅 Windows）：helper、WorkerW 挂载、多屏目标与交互边界 | 现行 |
| [technical.md](technical.md) | 技术栈、进程边界、播放数据流、构建命令 | 现行 |

## 三、代码内的文档

| 位置 | 内容 |
|---|---|
| `src/README.md` | 前端目录地图：入口、播放核、外壳、库、服务、主进程 |
| `src/components/visualizer/README.md` | 可视化核的契约：入口、tuning、背景、字幕层（**最该先读的代码文档**） |
| `src/services/automix/README.md` | automix 的完整设计（双 deck、三频段接缝、stem 总线） |
| `AI-CODE-CONTRACT.md`（仓库根） | 13 条硬规则（含 C-13 禁改区与复发治理）+ 交付模板，所有 agent 每次任务前必读 |

## 四、本次删掉的文档

| 文件 | 为什么删 |
|---|---|
| `bodian.md`、`fnmusic-protocol.md`、`kugou-omni-capability-alignment.md`、`qq-music-deployment.md`、`spotify-soloist.md`、`ku-go-api-docs.md` | 对应平台服务已整体删除（O2b/O2e） |
| `lyric-api.md` | 对外歌词 HTTP 接口已删（Stage/OBS 一起走的） |
| `ponder-copy.md`、`ponder-plan.md` | 思索系统的文案与建设计划；Ponder 交互教程已决定整体移除（M2-12），只保留设置里的文字框架 |
| `folium/`（api / contributing / home-tabs / quickstart） | 模组框架已删 |
| `plans/login-removal.md`、`plans/stage-api.md`、`plans/offline-cleanup.md` | 阶段性计划已完成，结论进了 `plans/history.md` |
| `plans/offline-only.md` | 离线化的总计划已完成（`check-offline` 归零），实况进了 `plans/history.md` |
| `plans/next-steps.md` | 并入 `ROADMAP.md` |
| `plans/scratchpad-removal.md` | M2-11 已合并（`c36f9d3b1`），结论进 `plans/history.md` |
| `plans/dead-code.md` | 2026-11-14 复扫完成，结论进 `plans/history.md` 与 git 记录 |
| `plans/perf-plan.md` | 旧口径引用已删的 grid 测试；性能基线改看 `plans/motion-baseline.md` 与 `dev/perf/README.md` |
| `analysis-service-plan.md`、`automix-memory-optimization.md`、`plans/player-core.md`、`plans/queue-motion-handoff.md` | 计划已完成（或被 MNN 路线取代），结论进 `plans/history.md` 第八节 |
| `linux-glyph-cache-fd-leak.md` | 已修复的 bug 记录，结论进 `plans/history.md` 第八节 |
| `local-library-management.md` | 主语是已删除的 Grid3D / 列表页；用户向说明将另起新文 |
| `lite/README.md` | 早期 M0 阶段的 README，已并入根 `README.md` |
| `chore/legacy-view-deprecation.md`、`desktop/macos-app-damaged.md`、`library-suites.md` | 描述已删的网格/终端两套库界面、macOS 署名问题、三套 suite 架构 |
| `plans/lyrics-rebuild.md` | 计划已做完：已实现并按评审修订（§13），结果在 ROADMAP 2026-12-08 与 `lyricsRebuild.ts` |
| `plans/lyrics-workspace-split.md` | 计划已做完：P0–P4 已落地（ROADMAP 第一百零九次），偏差记在 ROADMAP 与代码 |
| `plans/song-dockets.md` | 计划已做完：执行任务书已全部实现（档案、匹配面板），见 ROADMAP 2026-12-09 |
| `plans/library-row-identity.md` | 计划已做完：根因与修复已落地（墓碑携带 addedAt、认领三级），见 ROADMAP 2026-12-09 |
| `plans/library-song-removal.md` | 计划已做完：已按 §3 实现两层移除，见 `song-removal` 与 ROADMAP |
| `plans/song-removal.md` | 计划已做完：两层移除已落地（扫描标 missing、移除才真删、不动磁盘），见 ROADMAP 2026-12-10 |
| `plans/subtitle-spectrum.md` | 计划已做完：已实现（§1–§8 都在代码里），见 ROADMAP 2026-12-11 |

## 五、维护规则

1. 新增子系统文档放 `docs/` 根；一次性计划放 `docs/plans/`。
2. 计划做完就把「结果」写进 `plans/history.md`，原计划文件删掉，别让它变成过期文档。
3. 改了磁盘布局或索引，只改 `plans/asset-storage.md` 一处，别的文档引用它。
4. `docs/` 里出现「Navidrome / 网易云 / 模组 / Stage / 同步」这些词时，基本说明这份文档过期了。
