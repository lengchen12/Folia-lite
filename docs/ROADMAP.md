# 路线图

> 2027-01-01（`dev` = 本轮，发版到 `main`）：**0.8.6-270101 发布（基于 0.8.4-261223 累计）：悬浮播放条、歌词工作台与翻译链路、年度回顾/生涯汇总、HiFi 均衡器/原生效果链/固定增益、均衡器静态 preamp 与数据溯源场景预设、验证期定时器竞态修复。**
>
> 内容：均衡器新增静态 preamp（自动按曲线峰值预留 0.5 dB 余量、手动 −24–0 dB / 0.1 dB 微调、恢复自动与削波提示），Web 与 HiFi 共用同一设置并在信号链/听歌提示如实显示，preamp 只作用于均衡器滤镜链，不改软件音量、ReplayGain 或系统音量；13 个内置预设补齐静态 preamp 基准值，6 个场景预设（Loudness/Harman/Gentle/Live/Classical/Electronic）改为从 ISO 226 与 AutoEq 目标差值拟合的十段曲线，旧设置自动迁移且不新增存储键；修复 `VERIFYING_NEW_OUTPUT` 定时器早于安静窗零点几毫秒触发后不再重排、导致阶段卡住且 under-run 安全网失效的问题，补充时间源偏移单测。门禁：`tsc` 0；全量 1,048 文件通过 / 1 跳过，12,711 测试通过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`dedicatus --lint` error 0；`check-offline` 出网 0；发布包校验通过。发版说明见 [`plans/release-notes-0.8.6-270101.md`](plans/release-notes-0.8.6-270101.md)。

> 2026-12-31（`dev` = 本轮，发版到 `main`）：**0.8.6-261231 发布（累计 0.8.4-261223 之后至 12.31 的全部工作）：悬浮播放条 + 歌词工作台/翻译链路/歌词时间轴 + 年度回顾/生涯汇总 + HiFi 均衡器/原生效果链/固定增益。**
>
> 内容：悬浮播放条主标题改为「歌曲名 - 歌手名」并按内容宽度伸展、上下首箭头贴标题两侧、副标题独立成行，紧凑播放条收起/展开两态都显示完整标题与备注，随机播放悬停显示「随机」且不预告相邻曲名；歌词工作台集中逐字稿、翻译、批量导出与 AMLL 在线获取，新增 FIA 编辑、同步上游 0.8.6、歌词原文/译文角色与演唱语言、翻译上下文与源语言识别、AI 混排拆分、切歌/换源竞态保护与源文本编辑串行化，逐字稿改回以已有行级时间戳为起点并新增行边界校正；歌曲匹配收紧重复规则并支持整组单事务合并、自动认领与文件核对，最近添加与 BPM 分析反馈改进；年度回顾永久留档、任意年份/生涯汇总切换、生涯汇总、AI 文案独立刷新与生涯作用域、跨年口径统一，并补齐年代文案与目标选择器；HiFi 接入 10 段均衡器、原生效果链 Phase 1 与固定音频增益（ReplayGain），补齐声道回填、DoP 绕过、信号路径/提示、手机遥控预设与探针修复；同时修复打包页面读取 app.asar、翻译识别/写入、旧年度记录兼容等审计问题。门禁：`tsc` 0；全量 1,047 文件通过 / 1 跳过，12,693 测试通过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`dedicatus --lint` 新问题 0（error 0，基线内 0）；`check-offline` 出网 0；代码地图最新；发布包校验通过。发版说明见 [`plans/release-notes-0.8.6-261231.md`](plans/release-notes-0.8.6-261231.md)。

> 2026-12-30（`dev` = 本轮，发版到 `main`）：**0.8.6-261230 发布：年度回顾永久留档 + 生涯汇总 + AI 文案独立刷新与生涯作用域 + 跨年口径统一。**
>
> 内容：取消年度回顾「只留最近三年」的自动清理，年份列表改为播放日表与已保存记录的并集，阅读页新增年份/生涯汇总目标选择器，原始历史被清时仍可打开冻结记录；沿用同一套十页版式新增「生涯汇总」，覆盖首次播放、历年柱状图、全历史 Top 10、艺人/专辑/年代、评级与歌单、遗珠与生涯文案；新增只改文案、不动冻结统计的「刷新文案」，失败或部分失败保留旧文案，「更新」先确认且不再因 AI 失败清空旧文案，刷新期间可切年且请求不串写；AI 提示词与请求按年度/生涯区分，旧记录按年度兼容；跨年边界统一按本地听众日。门禁：`tsc` 0；全量 1,043 文件通过 / 1 跳过，12,587 测试通过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`dedicatus --lint` error 0；`check-offline` 出网 0；年度回顾 UI 测试通过；代码地图与发布包校验通过。发版说明见 [`plans/release-notes-0.8.6-261230.md`](plans/release-notes-0.8.6-261230.md)。

> 2026-12-29（一百二十一次重排，`dev` = 本轮，发版到 `main`）：**0.8.6-261229 发布：歌词工作台与 AMLL 在线歌词源 + 批量导出侧车 + FIA 歌词编辑器 + 上游 0.8.6 同步 + 歌词时间轴校正 + 重复歌曲整组合并与自动认领 + 元数据高评分低质量筛选。**
>
> 内容：歌词工作台以卡片导航收纳逐字稿、翻译、批量导出与 AMLL 在线获取（需要用户主动搜索/获取，可取消、不自动重试，结果可转 `.fia` 或保存为 `.ttml` 侧车）；批量导出把歌词按格式写入音频同目录侧车（默认跳过同名文件，覆盖需确认），旧入口统一指向歌词工作台；同步上游 0.8.6 的 FIA 歌词编辑器、Monet 封面交接、AI 歌词装饰双开关、占位分词标记、窗口权限与依赖安全基线及 FIA 审计修复；逐字稿改回以已有行级时间戳为起点做音频校正，新增词边界吸附与行序/非重叠约束及置信不足拒绝；重复歌曲检测分桶并收紧规则，自动认领缺失旧歌曲（指纹唯一或元数据唯一，整批事务化），重复合并改为整组单事务（预检、失败回滚、文件吸收预览），用户只需选择保留哪份资料且播放记录全部并入；匹配对话框自动认领改为显式按钮并加并发保护；元数据工作台增加高评分低质量筛选；新增音标级诊断实验脚本。门禁：`tsc` 0；全量 1,042 文件通过 / 1 跳过，12,571 测试通过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`dedicatus --lint` error 0（5 条既有 notice）；`check-offline` 出网 0；代码地图最新；发布包校验通过。发版说明见 [`plans/release-notes-0.8.6-261229.md`](plans/release-notes-0.8.6-261229.md)。

> 2026-12-29（`dev` = 本轮）：**逐字稿撤销 ASR 听写锚定，改回「已有行级时间戳 → 音频校正」。**
>
> 内容：`generateWordTimingLyrics` 不再调用 ASR 行窗口、不再把未识别内容当搜索范围；歌词没有行级时间会直接以 `lines-untimed` 拒绝（保留原「任意文本 → 行级时间轴」的 `alignTextToAudio` 作为独立入口）。对齐器默认只在歌词原有每行 `[startTime, endTime]` 内测首词/末词（整首明显错位时可先整体平移时间轴再校正），新增 `lineBoundaryCorrection` 用词边界吸附人声起音与收尾、保证行序单调和非重叠；起点挪动超过 1.5 s、行尾超出 0.35 s 或置信不足的行不生成逐字，只保留原有行首并尝试在包络内收尾，拒绝行太多则 `coverage-low` 不写入。工作台移除「听写窗口」「标记为起点」与选行状态，批量处理不再传窗口偏好，三语文案补齐 `lines-untimed` 并移除旧听写窗口/起点文案；删除无引用的 `lyricAnchor`、`transcriptWindowPreference` 与旧测试；帮助与基准文档更新为当前方向。
>
> 门禁：相关 lyrics / 歌词工作台 / i18n 测试、`tsc` 0、`dedicatus` 新问题 0（基线 37）、offline 0。

> 2026-12-28（`dev` = 本轮）：**逐字时间真值基准落地：用曲库 7 首带逐字时间的外挂歌词（增强 LRC / TTML）评估 ASR 歌词对齐链路，5 s 窗口 + 重叠边界去重成为新默认。**
>
> 内容：新增 `dev/align/sidecar-bench.mjs` 与 `docs/plans/word-timing-sidecar-benchmark.md`（参照清洗、逐行/逐词误差、25 s / 5 s / 5 s+去重对照）；真值基准下 25 s → 5 s+去重：行首 MAE 1.366→0.552 s、行尾 1.459→0.659 s、词首 MAE 1.174→0.605 s，端到端耗时实测约 1.0–1.7×；修 `asrLineWindows.ts` 相邻 ASR chunk 重叠字符重复计入，修 `wordTiming.ts` 大小写重复词导致整行被弃的问题；单曲/批量听写窗口默认改为 `fine`（5 s，显式 `standard` 仍为 25 s），三语提示与界面注释同步为「约慢 1.5 倍」。门禁：相关 lyrics/i18n 10 文件 133 测试全过；`tsc --noEmit` 0；`dedicatus` 新问题 0。

> 2026-12-24（一百二十次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-261224 发布：歌曲匹配优化（重复检测/合并/文件核对）+ 歌词原文译文与手动指定语言 + HiFi 短暂提示音容错 + 数据缓存清理与界面紧凑整理 + 代码地图更新。**
>
> 内容：新增歌曲匹配优化——重复歌曲检测（指纹/路径/身份键/标题与艺人等证据）、合并预演与认领（保留最高评级、迁移缓存与播放队列、清理旧条目缓存）、匹配旧歌曲补充隐藏目标提示与评级显示，以及本地文件核对（对比磁盘文件与曲库缺失/忽略/合并行，展示忽略来源与原因，支持按根目录重扫）；歌词支持原文/译文角色与手动指定演唱语言（默认原文为外文、译文为中文），外文原词配中文翻唱继续按译文对齐，写入曲库后立即刷新当前播放歌词；HiFi 短暂系统提示音等短 under-run 不再误判为风暴、不再降级独占输出或 `ao-reload`（需 episode 首尾跨度 ≥3 秒且最近 500ms 至少 4 条，间隔 ≤400ms，单调时钟，忽略短 episode 记诊断计数）；启动时间线轮转并清理可重建 Chromium 缓存；效果面板与手机遥控浮窗紧凑布局；审计修正歌曲匹配服务的播放队列动作与 lint，更新代码地图。门禁：`tsc` 0；全量 1023 文件（1022 通过 / 1 跳过）、12,418 通过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`--lint` 新问题 0；`check-offline` 出网 0；代码地图最新。发版说明见 [`plans/release-notes-0.8.4-261224.md`](plans/release-notes-0.8.4-261224.md)。

> 2026-12-23（一百一十九次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-261223 发布（重制）：局域网手机遥控与 K 歌模式（默认关闭的入站 hub、二维码/6 位 PIN、多手机会话、手机点歌与舞台、三态人声与调音）+ 批量伴奏与分轨人声预设改进 + 元数据问题分页 + HiFi 回切修复 + Pixi 可视化与随机背景修复 + README K 歌说明。**
>
> 内容：默认关闭的局域网手机遥控页（独立 32110 端口只入站、不出网；二维码或 6 位 PIN 配对、多手机并发、15 分钟无操作断开、标题栏遥控器入口）；K 歌遥控（手机扫码点歌、歌单选歌加歌、舞台切换、手机端移除大封面与歌词、三态人声「原始 / 伴奏 / 清唱」与四轨推子 + 10 段均衡器调音，需要 WebGPU/HTDemucs/Web 引擎，HiFi 独占时不可用并提示原因）；多手机 PIN 会话与阔屏布局、人声路由切换与共享开关、手机端地址单行/搜索拼音排序/闪屏修复；批量伴奏导出一首歌只保留一份伴奏并移除 100% 人声选项；元数据问题分组按歌曲预算分页；重新开启 HiFi 时把当前歌曲切回独占输出；修复基于 Pixi 的可视化在正式包 CSP 下初始化失败与特效不生效（加载 `pixi.js/unsafe-eval` 兼容补丁），修复开启每首随机背景时手动切换背景不生效；README 增补 K 歌遥控说明；补齐局域网遥控契约登记与主窗口关闭测试。门禁：`tsc` 0；全量 1020 文件（1019 通过 / 1 跳过）、12,371 通过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.4-261223.md`](plans/release-notes-0.8.4-261223.md)。

> 2026-12-21（一百一十八次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-261221 发布：音频工作台「看这眼」可视化升级（4096 点频谱、实时保持/平均、整曲频谱图、六频段能量、响度、整曲波形与立体声相位）+ 均衡器卡片与听歌页整理 + 匹配旧歌曲增强 + 关于页精简 + 审计修补。**
>
> 内容：音频工作台「看这眼」新增实时频谱峰值保持与慢速平均曲线、整曲频谱图、六频段能量、响度卡（LUFS-I 与采样峰值）、整曲波形与立体声相位示波器（Web 实时、HiFi 离线整曲，单声道如实提示）；检查频谱升级为 4096 点 FFT（2048 频点，缓存版本 5）；均衡器卡片合并整理、听歌页布局调整；歌曲质量徽标去裁剪、原生直通皇冠改金红；本地曲库重建行清除陈旧缺失状态；匹配旧歌曲面板纳入缺失歌曲并支持预览/认领、识别改名歌曲与全库搜索，批量伴奏列表显示可读标题；设置「帮助」页更名「关于」并精简说明，安装包根目录不再附带 README；审计修补检查页钩子/卡片清理、削波统计按整曲、多语言与帮助文案同步。门禁：`tsc` 0；全量 1010 文件（1009 通过 / 1 跳过）、12,281 过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.4-261221.md`](plans/release-notes-0.8.4-261221.md)。

> 2026-12-20（一百一十七次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-261220 发布：设置页合并与桌面歌词更名 + 标题栏壁纸入口与托盘退出壁纸模式 + 歌词四档主题方案 + 音频工作台批量伴奏与共享状态 + 歌曲质量徽标 + 上游第 14 批合入 + 审计修补。**
>
> 内容：过渡动画并入「播放行为」、「远程窗口」并入「壁纸」，移除旧桌面歌词四开关模式并统一更名；标题栏窗口控件按设置侧对齐，原「锁」图标改为「壁纸」图标进入壁纸模式，托盘菜单新增「退出壁纸模式」并保留透明/点击穿透/置顶/隐藏任务栏四个开关；清理 macOS/Linux 残留分支；歌单页新增用户歌单管理卡片，歌词主题偏好合并为四档颜色方案并在导入旧配置时折算；音频工作台新增批量伴奏生成、均衡器/混音/检查/输出共享状态、简化均衡器流程并将回放增益移出音量条；工作台概览与浮动播放器新增歌曲质量徽标（CD++ 改用 H）；上游第 14 批：Windows 原生 SMTC 开关（页面读取并缩放封面，主进程不联网下载）、本地歌曲无需专辑封面时借用同专辑封面、Nebbia 昼夜/雪景并拆分玻璃、`music-metadata` 13.3.0 与 SYLT 逐字歌词按行合并、LRC 行首整秒/双括号时间戳兼容、筛选后点歌播整个集合且按钮显示条数、探索墙隐藏聚焦工具；修复歌单改名失败提示与歌单更新广播、封面同步清空撤回、SMTC 开关保存失败回滚与封面读取中止、遗留旧偏好键与标题徽标宽度。门禁：`tsc` 0；全量 996 文件（995 通过 / 1 跳过）、12,159 过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.4-261220.md`](plans/release-notes-0.8.4-261220.md)。

> 2026-12-19（一百一十六次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-261219 发布：封面占用按原图/缩略图分项显示 + 歌词页双击随机切换可视化样式并加开关 + README/帮助图片恢复 PNG。**
>
> 内容：设置「存储」页的封面占用按来源分项显示——原图（`.bin`）、256/512/1024 px 缩略图与旧版封面缓存分别列出大小；歌词页新增「双击切换可视化效果」开关（默认开启），播放页双击画面从随机歌词动画样式池换一个不同样式（保留随机设置、不弹提示，关闭开关或不在播放页不触发）；README 的 8 张界面截图与七档信号牌恢复 PNG，并修正此前丢失文件名的 README 截图路径，帮助页、教程资源与测试同步更新；审计上述新提交，未发现阻塞问题。门禁：`tsc` 0；全量 984 文件通过 / 1 跳过、12,109 过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.4-261219.md`](plans/release-notes-0.8.4-261219.md)。

> 2026-12-18（一百一十五次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-261218 发布：启动屏首帧与落地页就绪 + 设置 GPU 检测按需 + 探索切卡片墙预取与缓存 + 宽导航条展开掉帧修复 + 元数据问题列表统一按专辑分组 + 曲库监听增量重扫 + 液态玻璃去掉指针光斑 + 审计修补。**
>
> 内容：启动屏窗口在首帧绘制后显示（4 秒兜底）、F 立即出现、bootstrap 双 rAF 延后、落地页就绪即淡出（最小可见 0）；设置「渲染显卡」页首次打开不再自动查询完整 GPU、改为点「检测」按需读取；探索模式空闲预取首页与 BravaisStage 懒加载块（含 CSS）、历史看板按需读、本地首页分组原地累加与封面线性扫描并跨重挂缓存；宽导航条展开掉帧：张开前预留裁剪范围、交接全程不恢复磁贴阴影滤镜、样式写入去重；元数据工作台问题列表所有筛选统一按组展示（关系型按关系成组、其余按专辑成组，组名按特殊符号→英文→中文拼音升序，无专辑/无名称最后）；本地曲库自动监听出现/修改的文件或目录时只重扫改动路径、增量更新快照，删除/改名/忽略规则变化回退全量；液态玻璃去掉跟随指针的光斑与按压变形；审计上次打包以来提交并修补上次液态玻璃合并遗留的 4 个设置页测试（Segmented 透镜 `aria-hidden` 重复文案）及 GPU 行 catch 类型与多余 lint 抑制。门禁：`tsc` 0；全量 984 文件通过 / 1 跳过、12,108 过 / 22 跳过 / 0 失败；`dedicatus` 新问题 0（基线 37）；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.4-261218.md`](plans/release-notes-0.8.4-261218.md)。

> 2026-12-17（一百一十四次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-261217 发布：版本号改为「上游 release-发版日期 YYMMDD」+ 元数据问题筛查按组展示 + 性能二轮优化（W1–W4）。**
>
> 内容：版本号规则改为上游 release 号加发版当日日期（本版 `0.8.4-261217`）；元数据「问题」筛查页按组展示封面不一致、歌手写法与疑似重复；性能二轮（画布像素上限 1× 生效与 auto 1.25、下一首源预取、开搜索不等转场、开设置不重渲染首页墙与位移图移入 Worker）；性能量具（本地 HTTP origin 工装、GPU 坏读数剔除、第三/四次整机基线与第二轮方案）；门禁：`tsc` 0；全量 984 文件 / 12,086 过 / 22 跳过；`dedicatus` 新问题 0；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.4-261217.md`](plans/release-notes-0.8.4-261217.md)。

> 2026-12-16（一百一十三次重排，`dev` = 本轮，发版到 `main`）：**0.8.4-2.1 发布：同步上游版本号 + 冷启动提速 + 发行包精简。**
>
> 内容：冷启动专项（摘要表、首帧落点、维护延后、启动时间线）、同步上游 0.8.4 的 safeNetFetch 兜底请求、歌词样式「方块字」与「比特」、翻译工作台写入曲库、切歌自动聚焦开关、忽略规则未保存先问、探索墙快照兜底；随后补充：首屏遮罩等落地页就绪、发行包精简（WebP/gzip/图标路径）、sherpa-onnx 平台包改为组件页按需安装、同一专辑封面不一致检查、连续切歌字幕与频谱不再消失、自动主题/分词不再弹提示；门禁：`tsc` 0；全量 981 文件 / 12,060 过 / 22 跳过；`dedicatus` 新问题 0；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.4-2.1.md`](plans/release-notes-0.8.4-2.1.md)。

> 2026-12-14 下午（一百一十二次重排，`dev` = 本轮，发版到 `main`）：**0.8.2-2.0 发布：审计 0.8.2-1.1 以来的 25 个提交、把发版流程固化成 skill。**
>
> 用户四问（忽略机制要不要继续 / 有没有阻碍发版的问题 / 流程能不能固化 / 直接清垃圾出包）：①`.foliaignore` 迁 data、元数据与译文的手动忽略三项暂不做；②综合审计未发现阻碍构建发版的问题，修了 6 处 lint、2 处字面量键、删掉只服务上游 Linux 版的集成测试与 AUR 打包；③发版流程写进 `D:\DSH-Data\skills\folia-release\SKILL.md`（门禁 → 两段式版本号 → 说明 → 清理 → zip+7z → 校验 → main 快照 → tag）；④清理 `.tmp`、旧包与构建产物后出包。
>
> 本版内容：字幕频谱条、窗口位置独立开关与冷启动加载态、静息内存（预热可关、画布像素比封顶）、上游第 13 批（视频导出 48k 重采样、nomand 字符画、tune）、歌单批量移除与 9 秒撤销、忽略规则页、探索墙重拼与海报玻璃胶囊、toast 改版。门禁：`tsc` 0；全量 951 文件 / 11,827 过 / 22 跳过；`dedicatus` 新问题 0；`--lint` 新问题 0；`check-offline` 出网 0。发版说明见 [`plans/release-notes-0.8.2-2.0.md`](plans/release-notes-0.8.2-2.0.md)。


> 2026-12-09 傍晚（一百一十次重排，`dev` = 本轮）：**日志不再只进不出：轮转有上限、报错留得久、渲染层的未捕获异常第一次能被找到。**
>
> 用户三问（关键错误是否存不下来 / 是否一直刷 / 有没有滚动出清）的结论落到代码：①主进程已经落盘（console 四档 + `uncaughtException`/`unhandledRejection`/`render-process-gone`/`child-process-gone` 进 `crash-*.log`，保留 20 份）；**真正的缺口是渲染进程**——生产版没有 DevTools，console 只在内存里留 1000 行，报错随窗口一起消失。新通道 `report-renderer-error`（preload → 主进程，firstParty）只收 `error`/`unhandledrejection`，主进程按「同一条文案每分钟一次、全局每分钟 50 条」限流后写 `folia.log` 与 `app-errors.log`。②冗余确认：`folia.log` 的 warn 里 99.4%（43,622/43,875）是 HiFi 的 `under-run while PAUSED`——暂停期 under-run 按毫秒级到来、旧逻辑每 5 条记一次；改为时间限流（窗口内首条 + 每 30 秒一条），并随 `resetUnderrunWindow` 复位。开发版的 `[Glass] surface … fallback` 只在 DEV 构建、且渲染层 console 不落盘，属 DevTools 噪音而非日志污染。③轮转：`folia.log` 按 8 MB 轮转，但旧文件以前一个都不删（实测 `data/logs` 53.6 MB，其中 `memory/*.jsonl` 20.21 MB 是调试模块按 7 天清理的采样、`folia-*.log` 16 MB 无人回收）。`electron/logFile.cjs` 现在正常日志只留最近 5 个轮转文件，`error` 另写 `app-errors.log`（2 MB 一轮、留 30 个），安装时先剪一次旧文件。另一处漏账：「日志」一栏与清理按钮只量 `app.getPath('logs')`，而 `crash-*.log` 写在 exe 旁边（便携版 `<exe>/logs`），现在计入占用并一起清除。
>
> 改动 8 文件（`electron/logFile.cjs` 重写保留策略、`electron/main.cjs` 错误文件/崩溃目录/渲染层通道、`electron/hifi/mpvSession.cjs` 限流、`electron/preload.cjs`、`src/utils/consoleLogBuffer.ts`、`src/vite-env.d.ts`、`dev/dedicatus/ipcChannels.mjs`、新 `test/unit/electron/logFile.test.ts`）。门禁：`tsc` 0；`logFile`+`consoleLogBuffer` 14 通过；`dedicatus` 新问题 0；`--lint` 新问题 0；`check-offline` 出网 0。仍未做：`data/artifacts/lyrics-rebuild-log.jsonl` 已按 2 MB 轮转、只留 3 份（与日志共用 `createRotatingAppender` 的命名与清理）；`memory/*.jsonl` 的保留期由调试模块 `KEEP_DAYS = 7` 负责，不动。

> 2026-12-09 傍晚（一百零九次重排，`dev` = 本轮，发版到 `main`）：**0.8.2 发布：审计今日 14 笔兄弟提交、修两处小 bug，版本号追平上游。**
>
> 用户定版 `0.8.2`（追平上游所有值得取的 commit；上游 `2ac1f6262 release: v0.8.2` 已在 `800` 笔左右，本地 `upstream` 远端仍在）。审计范围是今天（12-09）的提交：`09cb9b237`（未入库文案）、`8c6c8253c`（封面 ≥500）、`7d0ddefcf`（逐字盖逐字不谎称变粗）、`b16bc9c4e`（扫描快路径 + 并发 + 写后刷角标）、`f4c5fc6ec`（预览按需、优先档退休）、`0855b7a6f`（重构歌词改浮层）、`e3784492a`/`e3db9317e`（探索墙五键与玻璃条）、`b22e20eac`（年度盘点去标题行/计数器）、`cfdb2dcd5`（菜单测量）、`755ae1756`/`a92c282b6`/`2b94a1a1c` 等。发现并修两处：①`test/ui/yearReview.spec.ts` 仍在找已删除的 `[data-year-review-counter]`（两处），改为等 `[data-year-review-page-key]` 并以 `[data-year-review-dot]` 计页数；②`useLyricsRebuildJobStore.applyLyricsRebuild` 的 `running` 没有 `finally`，写入意外抛出后面板永远卡在「正在写入」。版本：`package.json`/`package-lock.json` 0.1.0→0.8.2；新增 [`docs/plans/release-notes-0.8.2.md`](plans/release-notes-0.8.2.md)。门禁：`tsc` 0；全量 930 文件 / 11,589 过 / 22 跳过；`dedicatus` 新问题 0（基线 37）；`--lint` 新问题 0；`check-offline` 出网 0。打包：`buildPortable` 重出 `release/folia-v0.8.2-win-x64.zip`，`verifyRelease`/`verify:data-compat` 另跑。
>
> 未取的上游候选记在发布说明「上游对照」：`6b198e747`（逐词边界合并）、`a93743711`+`adf11bc3c`（调音量解除静音）、`5a1143f50`（文件夹句柄重选）、`119c42381`（设置默认值）——都属可移植的纯本地改动，但不在本轮版本范围内。

> 2026-12-09 下午（一百零八次重排，`dev` = 本轮）：**应用数据页按「能不能重建」重排成三张卡：缓存、用户数据、维护。**
>
> 用户四问（产物目录是什么 / 歌词缓存还有用吗 / 日志要清理入口 / 彻底区分缓存与用户数据）的回答落成代码：①**产物目录**是 `<userData>/artifacts` 里按内容寻址的封面原图、解析后的歌词稿与分离音轨，被 `song.localCoverAssetId/localLyricsAssetId/localStemsAssetId` 引用——可从音频与库里数据重建，属缓存，但不能整份清空（歌曲行直接引用 id），所以保留「只有大小、没有清除按钮」，孤儿回收紧跟其下，文案如实说明；②**歌词缓存**行删掉：`lyric_*` 只属于在线歌词源（`collectOnlineLyrics` 导出时读它），纯离线后没有写入方，永远 0 B；「批量导出歌词」移到用户数据卡（导出的是用户产物，`data-ponder-lyric-export-settings-entry` 跟着搬过去，Ponder 提示仍找得到）；③**日志**加清理入口：主进程 `clear-app-logs` 把 `app.getPath('logs')` 下的文件逐个截断（Windows 上正在写的 `folia.log` 只能截不能删），preload 暴露 `clearAppLogs`，IPC 登记表补 `clear-app-logs`；④**维护**成为第三张卡：`rebuildMetadata` / `rebuildLyrics` / `matchOldSongs` 从「用户数据」挪出，缓存卡与用户数据卡各加一条 `foot` 说明（「删掉不会有任何损失」/「删掉就是删了，先导出备份」）。顺带修正「清除全部应用缓存」的说明——它清的是可重建的缓存表与影子频谱，封面文件、产物目录与日志各有入口，不跟着一起删。
>
> 改动 12 文件：`StoragePage.tsx`、`storage/options.ts`（新 `MAINTENANCE` 组、`clearLogs`、`exportLyrics`、去掉 `lyrics` 缓存行）、`electron/main.cjs`、`electron/preload.cjs`、`dev/dedicatus/ipcChannels.mjs`、`src/vite-env.d.ts`、三语 i18n（10 键新增 + 1 键改写）。门禁：`tsc --noEmit` 唯一报错来自并行的 `song-dockets`（`SongMatchDialog.tsx` 引用了尚未导出的成员，不属本轮）；`vitest run test/unit/i18n test/unit/settings` 257 例中 1 红，红的是并行会话新增 `song-dockets` 文案未进语言包；`dedicatus` lint 对改动文件 0 问题；`check-offline --summary` 出网 0。

> 2026-12-09 中午（一百零七次重排，`dev` = 本轮）：**「曲目档案」上线：主键属于歌，认不回的旧行可以手动认领。**
>
> 用户拍板的四条（主键是一首歌不是文件 / 文件变了要尽力认回 / 认不回给新 id 且给手动匹配 / 旧歌可删档案也可留档等文件回来）落成 `docs/plans/song-dockets.md`。动作：①`songTombstones.ts` 停自动过期（删 `TOMBSTONE_RETENTION_DAYS`/`TOMBSTONE_LIMIT`/`pruneTombstones` 及两处调用），档案只随认领或用户显式删除消失；②新增 `src/services/library/songDockets.ts`：`listSongDockets` / `deleteSongDocket` / `scoreSongDocket`（标题>艺人>专辑>时长，纯函数）/ `previewSongMatch` / `matchSongToDocket`（单事务：计数取大、first/last 取早/晚、`addedAt` 取档案、`play_events` / `play_daily`（同日相加、主键重算）/ `local_playlists` / `song_affinity` / `local_library_assignments` 五类引用重指向，id 已被占则 `id-conflict` 不写）；③设置›应用数据›用户数据在「重构歌词」之后加「匹配旧歌曲」：两列（当前曲库 / 旧条目）、搜索、相似度建议条、确认前预演、右侧可删档案，面板挂 `AppOverlays`、floating layer 登记 `song-match`；④测试：`songDockets` 14 例、`SongMatchDialog` 7 例（含「确认前不发写请求」「连点两下只写一次」），vitest include 补 `.tsx`。修掉 A 线两处多余的 `?.` / `as number`（D491/D490）与面板删档案失败时假装成功（改为重读列表并报错）。门禁：`tsc` 0；全量 930 文件 / 11,607 用例（11,585 过 / 22 跳过）；dedicatus 新问题 0（基线 37）；lint 新问题 0（基线 0）；offline 0。未做：批量认领、自动猜、音频指纹；未开 Electron 窗口目验（留给用户验收）。

> 2026-12-09 傍晚（一百零六次重排，架构师复评 `f4c5fc6ec` / `b16bc9c4e`，`dev` = 本轮）：**两笔修得对，但「快路径不解析」与代码不符，已补上。**
>
> 复核 §13.5 的四条实现：预览按需、`noCandidate` 上界面、旧优先档退休、并发扫描 + 分页 + 角标刷新，矩阵与代码一致。发现并修三处：①`buildRow` 的无外挂快路径仍会对每首无外部副本的歌跑一次 `describeSheet`（解析库正文），与「不读盘、不解析」的注释和 §13.5 第 1 条不符；改为直接返回 `facts=none`，这类歌的成本降到一次 Dexie 读。②清掉两处未用导入（`lyricsSelectionSettings.ts` 的 `DEFAULT_LYRICS_SOURCE_ORDER`、`MetadataWorkspacePanel.tsx` 的 `ArrowDownToLine`），lint 回到新问题 0。③面板重开时补 `setVisible({})`，分页计数不再沿用上一次的展开量。门禁：`tsc` 0；lint 新问题 0；全量 927 文件 / 11,576 用例（11,554 过 / 22 跳过）；dedicatus 新问题 0（基线 0）；offline 0。未开窗目验（本轮无 UI 行为改动，仅分页重置）。

> 2026-12-09 傍晚（一百零五次重排，`dev` = 本轮）：**重构歌词的扫描不再逐首读盘，写入后角标立刻改口。**
>
> 启动卡顿第一档的复查补丁（架构师审计的 6 条偏差）：①补扫去掉 10 分钟死线——等到安静为止（20 s 检查点），10 分钟只记一次「还在等」，不再「这次启动就不扫了」；②启动空闲队列加播放门：正在播放就一直等，暂停后的检查点才动手；③孤儿清理的整库读改成 500 行一批、批间让出宏任务，不再一口气 `toArray` 两个大表；④内置歌单与收藏改名挪出 30 s 队列，首屏后 3 s 就跑（新装用户不用先看半分钟空书墙），其余三条维护仍在队列；⑤`stopLocalLibraryAutoScan` 之后，已排队的空闲回调与 `queueScans` 都有 `startCount` 守卫，退出瞬间不会再入队一次扫描；⑥补上调度测试：`startupCatchUpScan` 5 条（60 s 起步、播放中不扫、无放弃时间、「还在等」只记一次、空闲回调期间又播放则回等待）+ `startupIdleQueue` 新增播放门 1 条。门禁：`tsc` 0；相关 4 文件 / 14 用例全过；lint 门禁 0；dedicatus 新问题 0（基线 37）。仍欠：50 ms 级分片只做到「分批读表 + 条间 200 ms」，单条 1–5 s 的重活仍会占一整段。

> 「歌曲的两层移除」（`docs/plans/song-removal.md`）：扫描不再把「这轮没看到」当删除——缺席行标 `availability: missing`，行/id/歌单成员/评分/播放历史全保留，文件回来或用户取消隐藏即复原；「从曲库移除」成为唯一的真删除，清行、清歌单成员、清 `play_events`/`play_daily`、删墓碑，重新导入是全新歌曲；歌单读时修补不再剪 missing 成员。界面：目录批量条新增「隐藏」，设置 → 存储 → 维护组新增「恢复隐藏歌曲」，移除确认加「我明白」勾选且焦点落取消。两层都不动磁盘文件。单测：`localSongAvailability` 4 条、`localMusicService` 60 条（含新两条）、`directoryBatch` 17 条。门禁：`tsc` 0；相关 10 文件 / 144 用例全过；dedicatus 新问题 0；lint 门禁 0（唯一 1 条 warning 是另一会话的 `Lattice.tsx`）。

> 处理 `docs/plans/lyrics-rebuild.md` §13.5：①没有外部副本的歌不再开文件（`hasExternalLyricsHint` 把标签标记也算线索，`collectSides` 加 `readDisk: false` 快路径；只有「标签说有歌词但库里没缓存正文」才读一次盘）；②`scanLyricsRebuild` 加 `concurrency`（1–8，默认 4），按块并发、结果仍按曲库顺序、取消粒度变成每块；③面板每组一次铺 200 行 + 「显示更多」；④新增 `lyricsStatusRefresh.ts`：写入的若是当前在播那首，重解析并发布 `useLyricsStatusStore`，角标不再等下一首。单测：`lyricsRebuild` 16 条、`lyricsStatusRefresh` 2 条。门禁：`tsc` 0；全量 927 文件 / 11,576 用例（926 过 / 1 跳过）；dedicatus 新问题 0（基线 37）；offline 0。仍欠：扫描没搬进 worker；镜像未重扫时会读到旧侧车。

> 2026-12-09 下午（一百零四次重排，`dev` = 本轮）：**重构歌词不再把整库正文抱在内存里，旧优先档彻底退休。**
>
> 架构师在 `docs/plans/lyrics-rebuild.md` §13 评审了「重构歌词」，修掉 6 处与矩阵不一致的实现，并把剩下的成本/口径问题记在 §13.2。本轮处理其中三条：①`LyricsRebuildRow` 不再带 `preview`，也不保留新旧两份正文，只留 `LyricsRebuildFacts`；面板展开某行时才 `loadLyricsRebuildPreview(songId)` 重读盘，写入前也重读两侧（扫描后被换掉/删掉的歌词不会按旧事实硬写）。②面板标题在四组计数后追加「· 另有 N 首没有外部副本」，`counts.noCandidate` 上界面。③`localLyricsPriority` 不再影响播放选源（无显式顺序时用固定默认，外挂/本应用优先），`lyricsSourceOrderForPriority` 删除；导出路径改为显式钉到 `embedded`，目标就是标签那一份。门禁：`tsc` 0；全量 926 文件 / 11,571 用例（925 过 / 1 跳过）；dedicatus 新问题 0（基线 37）；offline 0。仍欠：整库扫描逐首读盘串行、面板无分页、写入后角标等下一次解析。

> 2026-12-09（一百零三次重排，`dev` = 本轮）：**重构歌词从「两个对话框」收成「一次矩阵扫描」。**
>
> 用户拍板的六条（阈值、侧车优先不反转、app 边界、旧入口去留、需要预览、旧译文一律清）已全部落成 `docs/plans/lyrics-workspace.md` §29。动作：①新增纯函数层 `src/services/lyrics/lyricsQuality.ts`（粒度四档 + 五个变差项，行数/时长比例**都是 50%**，本应用与外部同一把尺子）；②新增扫描/写盘层 `src/services/lyrics/lyricsRebuild.ts`（候选**外挂优先、其次内嵌**，读盘失败回落镜像，结论 `direct / decide / same / unreadable`，按 `songId` 缓存并按内容签名失效）；③新对话框 `src/components/lyrics-workspace/LyricsRebuildDialog.tsx`（四组、`direct` 默认勾、`decide` 逐条勾、两栏预览行号对齐 + diff 底色、批次日志 `data/artifacts/lyrics-rebuild-log.jsonl`，新 IPC `append-lyrics-rebuild-log` 已登记）；④入口：设置→应用数据→**重构歌词**（整库）+ 歌词工作台第一步「用外挂覆盖」（同一对话框只扫当前一首，判定与批量完全一致）；⑤删掉旧的两个对话框与元数据工作台旧按钮，其专属 i18n 键一并清掉；⑥写入清旧译文（旧译文配的是旧行）。门禁：`tsc` 0；全量 926 文件 / 11,564 用例（925 过 / 1 跳过）；新增单测 23 条；dedicatus 新问题 0（基线 37）；offline 0。仍欠：写入后角标不主动刷新（等下一次解析）、整库扫描顺序执行。

> 2026-12-08 下午（一百零二次重排，`dev` = `8066f5279`，`main` = `f58bfd9fc`）：**歌词状态看得见，外挂也能变成正式来源。**
>
> ① **状态角标**：形状说粒度（三条横线 = 行级，三条横线 + 一排小方块 = 逐字），深浅说来源（深绿 = 本应用，浅绿 = 外部，灰 = 没有歌词）。挂在悬浮播放器展开/紧凑态的圆形封面右下角；`rest` 与 `timeline` 不挂（封面已经串走）。状态来源是 `useLyricsStatusStore`：播放核解析完这一首就发布，切歌或没有本地歌就清空。
> ② **优先级**：设置→歌词里已经有「逐字优先」与「来源顺序」（`1aaf806f3`）。角标显示的是**实际被选中的那一份**，不是库里存了什么。
> ③ **用外挂替换曲库歌词**：单曲在工作台第一步（右栏「用外挂覆盖」），批量在元数据工作台（工具条「用外挂更新歌词」）。两边共用 `src/services/lyrics/sidecarIngest.ts`：先把两份都读一遍，各自说「粒度 · 来源 · 行数」；外挂只有行级而库里有逐字，就是降级，默认落在取消上、按钮变红；批量窗只默认勾「可安全升级」，降级项必须逐条勾。
> ④ **写入口径**：写的是 `local_music` 的播放槽位（`localLyricsContent`），同时记 `localLyricsGranularity` / `localLyricsProvenance: external` / `localLyricsIngestedAt`，并把 `lyricsSource` 钉到 `local`；外挂镜像（`localSidecarLyricsContent`）不动，它是「旁边那份」的证据。下次重扫不会被外挂重新顶掉，因为 origin 是 `upload`。
> ⑤ **历史数据**：不迁移。旧记录读的时候按「origin / 是否 `.fia` / 解析结果」推导粒度与来源；写入时补字段。
> ⑥ **门禁**：`tsc` 0；`lyrics`+`services/lyrics`+`lyrics-workspace`+`i18n`+`stores`+`settings`+`components` **156 文件 / 1685 用例全过**；dedicatus 新问题 0（基线 37）；offline 0。
> ⑦ **未做**：批量窗没有「按歌手/歌单过滤」；角标只在胶囊上，面板与列表还没有。
>
> 2026-12-08 上午（一百零一次重排，`main` = `f58bfd9fc`）：**写文案时盖住，信页用满。**
>
> ① **等待层**：带 AI 的生成/更新现在会先置 `aiPending`，阅读页盖半透明底 + 转动圆环 + 「正在写文案…」，等句子、信、两篇小作文全部回来才撤；AI 不可用时不等待。
> ② **信页**：正文去掉 76ch 上限与内滚动，用满整页宽度（原来只用左半边、右边一条滚动条）。
> ③ **门禁**：`tsc` 0；`yearReviewStore` 9（新增 2）、`yearReviewAi` 16、`yearReview` 22、`i18n` 50 全过；dedicatus 新问题 0（基线 37）；offline 0。
> ④ **未做**：更新时不会重写已有 prose（只重算页面）；等待层不显示进度百分比。
> 2026-12-08 早晨（一百次重排，`main` = `b4b40861d` + 本轮）：**被留下的声音改成「你熟悉的歌手，你没听过的歌」。**
>
> ① **推荐口径**：按这一年的播放聚合歌手、取前五位，找他们名下这一年一次没播过的歌；每位最多五首、总量二十四首，播得少的歌手与新入库优先；推荐不出来就不画这一页。
> ② **小作文**：`ai-year-review` 多一个 `part: 'unheard-essay'`（1400 token、约 380–420 字）：用「歌手 + 今年播了多少次 + 没播过的歌名」讲这三件事——你多喜欢这些歌手、好歌为什么会被剩下、这些歌可能是什么样。不给歌词，禁止编榜单/奖项。
> ③ **报错修复**：`No pages to write about` 是年度之歌请求（不带页面列表）撞上「没有页面」守卫；改成先归一化 `part`，只对 `lines` 检查。
> ④ **老记录兼容**：旧快照的遗珠页是平铺形状，`groups` 改为可选，读不到分组时退回平铺清单，模型侧跳过小作文。想看新口径点「更新」。
> ⑤ **版式**：两栏（左分组清单可滚动、右小作文），数字改成「熟悉歌手 / 没听过 / 推荐给你」。
> ⑥ **门禁**：`tsc` 0；`yearReview` 22、`yearReviewAi` 16、`yearReviewStore` 7、`i18n` 50 全过；dedicatus 新问题 0（基线 37）；offline 0。
> ⑦ **未做**：遗珠页的试听/加入队列入口；「更新」目前不会重写 prose（只重算页面）。
> 2026-12-07 深夜（九十九次重排，`main` = `b4b40861d` + 本轮）：**年度之歌有了自己的文章。**
>
> ① **小作文**：`ai-year-review` 多一个 `part: 'anthem-essay'`（1800 token、约 450–550 字、三到四段）：讲歌词在说什么并引用一到两句原文、谈公开评价（模型自己能联网就用，不能就别说，不许编）、讲这位听者为什么反复回来。渲染层把那一首的**整段歌词**（去时间戳与译文标记、上限 900 字）交给它——这是唯一一次发整段歌词的调用，仍只在设置里勾了 AI 文案时发生。
> ② **评语加长**：每页从「一句 ≤40 字」改成「一到两句、60–110 字」，截断 120 → 240。之前太短是提示词就这么写的，不是模型偷懒。
> ③ **信聚焦 Top3**：提示词改成「大部分篇幅写前三首，各自在唱什么、为什么是这三首」。
> ④ **版式**：信页正文 `min(76ch, 100%)` 居中（之前 52ch 靠左，看着只用半页）；年度之歌改左右两栏（封面+元信息 / 小作文）；评语区 40 → 56px、最多 96px 可滚动。
> ⑤ **缺省**：没有年度之歌、没有歌词、开关关着、桥不在、报错——都不显示小作文，给一行提示，不占位不报错；三半（句子/信/小作文）并行，任一半失败不影响其余。
> ⑥ **门禁**：`tsc` 0；`yearReviewAi` 13 条（新增 3）、`yearReview` 21、`yearReviewStore` 7、备份 15、`i18n` 全过；dedicatus 新问题 0（基线 37）；offline 0。
> ⑦ **未做**：口味地图按定稿不做；AI 文案仍默认关；旧快照要点「更新」才会补出这一页。
> 2026-12-05 晚（九十八次重排，`main` = `17ab273f1` + 本轮）：**发布契约落地：一个数据根，一个 origin，一次覆盖升级。**
>
> ① **origin 统一**：打包版不再 `loadFile('file://')`，改由主进程内置 `127.0.0.1:3000` 静态服务、`loadURL('http://localhost:3000')`——与开发版同一个字符串。`electron/appOrigin.cjs` 是唯一常量，`electron/localAppServer.cjs` 只认 GET/HEAD、`no-store`、防 `..`，端口被占就弹框退出（不换端口）。
> ② **数据根统一**：开发版从 `<repo>/data/dev` 上移到 `<repo>/data`（旧 `%APPDATA%/Folia-dev` 也会并进来）；合并只补缺不覆盖，`data/config.json` 已存在就跳过。开发版 `data/` 粘进打包版即可直接读——两边 origin 与目录形状一致。
> ③ **数据版本闸门**：新增 `electron/dataVersion.cjs`（`DATA_VERSION`，`MIGRATIONS` 只进不退）；更新的数据遇到旧程序弹框退出、不写坏；迁移失败停在原版本、不删文件。
> ④ **PWA 关掉**：`VitePWA({ disable: !!process.env.ELECTRON })`，打包版启动时清 `serviceworkers`/`cachestorage`；覆盖升级后不会锁在旧页面。
> ⑤ **打包脚本**：`npm run pack:portable` 产出 `release/folia-v<版本>-win-x64.zip`（zip 根 = 应用根、`data/` 只有两个占位 README、`README-upgrade.txt` 教怎么覆盖）+ `.sha256`；`npm run verify:release -- --smoke <zip>` 解包校验并真启动一次；`npm run check:release` 是静态门（`loadFile(`、写死 127.0.0.1、builder 带 data、VitePWA 开关、`rmSync(dataRoot)` 全拦）。
> ⑥ **冒烟**：`FOLIA_SMOKE=1` 让主进程加载完打印 `[smoke] origin=.. dataRoot=.. songs=N` 后退出，`verifyRelease --smoke` 与人工共用。
> ⑦ **门禁**：`tsc` 0；新增 5 个测试文件（`appOrigin` 3、`localAppServer` 5、`dataRoot` 4、`dataVersion` 5、`packaging/releaseLayout` 1）+ `portable` 两条改写；dedicatus 新问题 0；offline 0；`gate --only …,release` 见交付记录。
> ⑧ **未做**：M1–M4 人工冒烟（要两台机器）、真实用户库的覆盖升级演练、`DATA_VERSION` 2 的迁移（等下一次改结构）。
>
> 2026-12-05 中午之二（九十七次重排，`main` = `17ab273f1` + 本轮）：**句子分批要。**
>
> ① 一页一句一次要八句时，模型经常只写到四五页就收尾（截断或自认够了），页面本身有模板兜底所以不报错——这种「静默少句」比报错难发现。
> ② 句子这半改成每批四页、顺序发：单批任务更小、更像一个完整任务；开场一句只在第一批要（`wantOpening`），歌名也只在第一批带。
> ③ 每批单独 try/catch，成功即合并；只有每一批都失败才整份退回模板。信的请求始终独立，句子全挂、信还在时仍能用信。
> ④ 门禁：`tsc` 0；`yearReviewAi` 10 条（新增「七页分两批 4+3」「开场只在第一批」「第一批失败仍保留后一批」）；`yearReview` 21 + store 7 + 备份三套共 47 条全过。
>
> 2026-12-05 中午（九十六次重排，`main` = `d3bda06db` + 本轮）：**P5 打磨：一句话、两次请求、一条诚实的提示。**
>
> ① **开场一句**：模型写的 `opening`（≤24 字）出现在阅读页第一页上方，不放在开场页——开场页在生成之前，那时模型还没跑。它随记录一起冻结、一起更新。
> ② **拆成两次请求**：`part: "lines"`（开场 + 每页一句，只发数字，1200 token）与 `part: "letter"`（唯一读歌词的调用，Top10 各两句共 300 字，1600 token）并行发，各自成败。
> ③ **一半也能用**：句子到了先显示句子，信没来就退回模板信；两半都失败才整份退回模板。渲染层按字段有无分别回退，不做半页 AI 半页模板的拼接。
> ④ **一条诚实提示**：`play_events` 只留三年，更早年份没有作息与 Top10，阅读页显示一行小字说明「只有数字与歌名」，不画空页也不假装齐全。
> ⑤ **门禁**：`tsc` 0（并行会话的 `MetadataWorkspacePanel.tsx` 两处报错未碰）；`yearReview` 21 + `yearReviewAi` 7 + store 7 + 备份三套共 50 条全过；dedicatus 新问题 0（基线 37）。另有两条红来自并行会话（`literalKeys`、`settingsAnchorCoverage` 的 `externalTools`）。
> ⑥ **未做**：逐页批处理（现在仍是一次写八句）；开场页模板大字是否改成随机一句。
>
> 2026-12-05 上午（九十五次重排，`main` = `653bcc086` + 本轮）：**盘点可以更新，备份记得带它，AI 只写装饰。**
>
> ① **更新**：打开已存记录时签名对不上（多听了歌）就在阅读页头部出现「更新」与一句提示；重新生成会回到第 0 页，并把签名换成新的。冻结的是「这一年的样子」，不是「生成那一秒的样子」。
> ② **备份**：`BACKUP_SCHEMA_VERSION` 2 → 3，新增 `reviews.json`（`BackupReviews { reviews }`）并纳入指纹覆盖；导入只补缺（同 year 跳过，记 `reviewsSkipped`），旧包（1/2）没有这个文件按空处理，仍可导入。
> ③ **AI**：任务名 `year-review` 四处同步（`shared/ai/aiTasks.mjs`、`electron/aiTextClient.cjs` 的 `JSON_TASKS`、`shared/aiPromptOverrides.cjs`、`src/services/aiPrompts.ts`）；主进程只收事实（年份、每页一句事实、Top10 歌名/歌手/次数/两句歌词），返回 `{ pages, essay }`，空信算失败。
> ④ **默认关**：设置 → 口味里一行开关（`web:year_review_ai_enabled`）。关着 / 没有桥 / 空信 / 抛错，四种情况一律退回模板，不会出现半页 AI。生成顺序是「先模板、再补 AI」，旧结果不会覆盖新年份。
> ⑤ **歌词摘句**：每首最多两行、每行 60 字、总计 300 字，剥掉时间戳与逐字标记——够判断情绪，不够重建整首。
> ⑥ **门禁**：`tsc` 0；`yearReview` 21 条 + `yearReviewAi` 6 条 + store 7 条 + `backupReviews` 3 条 + 两个备份套件全过（唯一红是 `literalKeys` 里 `LyricsTabView.tsx` 两个键，属并行会话）；dedicatus 新问题 0（基线 37）；offline 0。
> ⑦ **未做**：AI 分批重试（现在一次要八句 + 一篇，回不全就整页退回模板）；开场页那句大文案仍是模板。
>
> 2026-12-05 上午（九十四次重排，`main` = `500e54bb5` + 本轮）：**年度盘点 P2：七页数字，一封信。**
>
> ① **七页**：作息（24 小时 / 周一…周日 / 深夜次数 / 高峰时刻）、年度之歌（封面、播放次数、首次与末次）、
> Top 10、艺人 · 专辑 · 年代（年代七档按 releaseYear 加权）、收藏评级（五档心数量 + 今年新建歌单）、遗珠（今年入库未播）。
> ② **不画空页**：`play_events` 只留三年，更早的年份没有明细就不出作息页；新库没评级就不出收藏页。
> ③ **口径统一走 canonical id**：明细与歌单里的副本 id 归并到正本，榜单不重复、评级取最高那一档。
> ④ **信件页现场拼句**：正文不冻进记录，改措辞不用重算；P4 换 AI 时只替换这一层。
> ⑤ **服务层补输入**：`loadReviewEvents(year)`（按日序号闭区间查 `play_events`）、`loadReviewLibrary()`（曲库 + 歌单 + canonical 映射）、
> `loadReviewSources(year)`；状态机多持有 `sources`，切年份只补该年明细。
> ⑥ **门禁**：`tsc` 0；`yearReview` 21 条 + store 5 条全过；`i18n`+`stores`+`bravais` 87 文件 / 690 用例（2 条红来自并行改动）；
> dedicatus 新问题 0（基线 37）；offline 0。
> ⑦ **未做**：AI 装饰评语与小作文（P4）、「更新」按钮与备份往返（P3）。
> 2026-12-05 上午（九十三次重排，`main` = `bfc823ec7` + 本轮）：**年度盘点 P1：入口、浮层、开场页，和一张会过期的照片。**
>
> ① **骨架**：新表 `year_reviews`（Dexie 1.7，`id/year/generatedAt` 索引）存「一年一张冻结的照片」；`src/services/yearReview/buildYearReview.ts` 是纯函数层（年份边界、月度、连续天数、签名、页面），`yearReviewStore.ts` 只负责读日行/写记录/清三年外，`useYearReviewStore.ts` 是浮层的状态机（`idle | generating | quiet | ready`）。
>
> ② **门槛**：当年日行 > 50 条才允许生成（`MIN_REVIEW_DAILY_ROWS`），不看日期——1 月 1 日只要记录够也能做，不足时开场页直说「再听一阵子」。未结束的年份以今天为右边界，签名里带 `throughDay`，之后有新记录会提示可更新。
>
> ③ **入口与浮层**：历史看板热力图容器底部一行「年度盘点 ›」（`.hb-heat__review`，`data-hb-year-review`），点击开 `FloatingPanelFrame id="year-review"`（1080×720、`scrim="dim"`、左右键翻页、Esc 关闭）。
>
> ④ **开场页**：内联 SVG 唱片 + 年份胶囊 + 一句模板文案 + 「开始回顾」；点下去时唱片转起来、页面不跳（首次计算通常 < 300 ms，AI 文案留给 P4）。
>
> ⑤ **P1 只有两页**：相遇（第一次收听那天、到今天第几天、这一年有几天有声）与这一年有多长（时长/次数/曲数/有声天数/最长连听 + 十二月柱状图）。页面是判别联合，P2 追加不影响已存记录。
>
> ⑥ **门禁**：`tsc` 对新文件 0（仓库另有 `useCoverTone.ts`/`useBravaisCollectionSeam.ts` 两条并行改动的红，未碰）；`yearReview` 纯函数 **13 条** + store 状态机 **5 条**全过；`i18n`+`stores`+`bravais` **87 文件 / 702 用例**（1 条 `useWindowLayoutStore` 红来自并行改动）；dedicatus 新问题 0（基线 37）；offline 0。
>
> ⑦ **未做**：作息/年度之歌/Top10/艺人专辑年代/收藏评级/遗珠/小作文（P2–P4）；AI 文案默认关、开关在设置→口味；备份与「更新」按钮（P3）。
>
> 2026-12-04 晚（九十二次重排，`main` = `9decd119f` + 本轮）：**AI 花了多少 token，有账可查，也能限额。**
>
> ① **为什么**：DeepSeek 没有用量 API（`api.deepseek.com` 只有 `GET /user/balance`，平台的用量页要网页登录态），所以「今天用了多少」只能自己记。好在每次响应都带 `usage`（OpenAI 方言 `prompt_tokens`、Gemini 方言 `usageMetadata`、Anthropic 方言 `input_tokens`）。
>
> ② **做法**：`electron/aiUsageLedger.cjs` 在 `userData/ai-usage.jsonl` 里一行一次应答，字段统一成 `{at, task, provider, model, prompt, completion, total, cached}`；写入点是 `shared/ai/attemptRunner.mjs` 的 `runAttempts` 新增的 `onResult` 回调——三条协议（OpenAI-compatible / Gemini / Anthropic）都从那里过，因此一处接线就覆盖 8 个任务。台账写失败只记一次日志，绝不让一条记账错误变成一次回答失败；400 天前的行在载入时丢弃。
>
> ③ **限额**：`AI_DAILY_TOKEN_LIMIT`（electron-store，整数 0..1e9，**默认 0 = 不限**）在 `runAiJsonCompletion` 的最前面检查——请求还没离开本机就被拒。连接测试（`task === 'test'`）不拦：限额用尽时用户仍要能看到「为什么没有回答」。
>
> ④ **页面**：设置 → AI → 「Token 用量」第三个分组。供应商与现有设置页同款下拉，目前只列 DeepSeek；今日/本周/本月/今年四行总数；8 条链路各一行「N 次 · 平均 X · 合计 Y」；每日限额一个数字框 + 保存，达到限额时行下出现「今天的额度已用完，AI 暂停到明天」。窗口由主进程的本地时钟算（周从周一开始），所以 00:00:01 和中午看是同一组数字。
>
> ⑤ **未做**：余额差采样（用 `/user/balance` 的前后差校准扣费）与 DeepSeek 价目折算成金额——本轮只保证 token 数是响应自报的真值；金额随官方调价会漂，留给需要时再加。
>
> ⑥ **门禁**：`tsc` 0；全量 `Tests 10 failed | 11153 passed | 24 skipped (11187)`，10 条红均为既有（`aiTextClientRequests` 2、`storageKeys` D507 2、`bravais` 6）；新增 `test/unit/electron/aiUsageLedger.test.ts` 13 条全过；dedicatus 新问题 0（基线 37）；offline 0。
>
> 2026-12-04 上午（九十一次重排，`main` = `500318bbc` + 本轮）：**评级就是歌单：五颗心，一首歌只站一档。**
>
> ① **现状核对**：五个内置歌单（收藏 + 四三二一星）只是普通歌单——加到星货架不影响口味分，加到收藏才记 `favorite-on`；同一首歌可以同时出现在多个货架里。
>
> ② **改法**：五档统一成「心」——5 心 = 收藏（`kind: 'favorite'`），4/3/2/1 心 = 四个 `builtinStars` 货架；标题直接用不带颜色的心（`♥♥♥♥♥`…`♥`）。评级没有第二套存储：它就是「这首歌在哪个歌单里」。
>
> ③ **互斥**：`rateSong` 先摘后加，一首歌只留一档；启动时 `normalizeSongRatings()` 把旧状态按「取最高心」收一次。点击心的循环：空心 → 5 心 → 空心 → 1 → 2 → 3 → 4 → 5；`song_rating_last_v1` 记住上次档位，区分「从没评过」与「刚被取消」。
>
> ④ **顺手修复**：没有 `<audio>` 的运行时（node 单测）不再让整首歌导入失败，时长留 0、标签照常入库。
>
> ⑤ **图标**：内联 SVG（`src/components/ui/RatingHeart.tsx`）——空心 = 未评级；1–5 心 = 实心心形 + 挖空数字（mask 里的黑字），每个实例独立 mask id。接进播放器面板那颗心（`SongLike.rating` 可选，没传的地方仍是普通心）。
>
> ⑥ **权重**：5 心 20 分（= 老收藏）、4 心 16、3 心 12、2 心 8、1 心 4、取消 0；写入是差量 `weight(next) − weight(previous)`，走 `affinityModel.applyEvidence` 新增的 `deltaOverride`，会话帽抬到 1000。
>
> ⑦ **门禁**：`tsc` 0；`test/unit/services/songRating`+`taste`+`player`+`components/ratingHeart` **21 文件 / 225 用例**全过；dedicatus 新问题 0（基线 37）；offline 0。
>
> ⑥ **门禁**：tsc 0；`services`+`i18n`+`player`+`library` 198 文件 / 1793 用例（4 条 bravais 几何用例与本轮无关，未改该目录）；dedicatus 新问题 0；offline 0。
>
> 2026-12-04 上午（九十次重排，`main` = `500318bbc` + 本轮）：**这首歌在唱什么语言，由用户说了算。**
>
> ① **为什么**：《Wolven Storm 狼之风暴》是中文翻唱、歌词表却是「英文原词 + 中文译文」；旧判定按脚本投票（汉字 246 字 vs 拉丁 188 词×2）读成英文，24 行中文被当译文剔除，于是拿英文去对一首中文歌。
>
> ② **做法**：第一步左栏加三档「演唱语言」（自动 / 中文 / 英文），按歌记住（`lyrics_singing_language_v1`）。`planLyricAlignment` 第三参覆盖投票；`unsupported` 只在自动时判——点名语言后不再说「没有模型」。
>
> ③ **两个顺手修复**：左栏只有「该来源自称逐字」才画逐字（纯文本内嵌不再假装有词时间）；右栏那块是只读预览，标题补「· 只读预览」，不再像第二个输入框。
>
> ④ **口径**：自动仍是默认；`lyrics_singing_language_v1` 只存用户点过的歌，不迁移、不预填。
>
> ⑤ **门禁**：tsc 0；`lyrics`+`services/lyrics`+`lyrics-workspace`+`i18n` 90 文件 / 1100 用例；dedicatus 新问题 0；offline 0。
>
> ⑥ **还欠**：翻译提示词注入「标题 + 歌手」（已批准未做）。
>
> 2026-12-03 深夜（八十九次重排，`main` = `87ed37d47` + 本轮）：**BPM 与调性进了元数据工作台——按需算、看得见、并明说「置信度低」。**
>
> ① **为什么是自研**：本机没有 BASS、没有 tensorflow，`AGENTS.md` 也不许引新依赖；所以走仓库已有的信号处理路子——16 kHz 单声道 PCM，自相关出 BPM，16384 点 FFT + Krumhansl 轮廓出调性（24 格 Camelot 表手写）。
>
> ② **按需算**：只补缓存里没有的歌、一次 20 首（整轨解码一首 0.7–2.2 s，1,500 首自动全扫不现实）；按钮在总览工具行，运行中显示「分析中 x/y」，结果落 `key_bpm_cache_v1`，刷新后仍在。
>
> ③ **两列一处**：备注列之后加「BPM / 调」一列——上行 BPM（一位小数），下行 Camelot；悬停给出调名与置信度百分比。缺数据就显示「—」，不占位、不假装有。
>
> ④ **诚实口径**（实测 20 首）：BPM 有半/双拍错（红色高跟鞋 176.9 而实际 ~88、追光者 143.5 而实际 ~71.8），调性置信度低（20 首只有 3 首 ≥0.2）——所以文案写「置信度低不代表错，建议人工确认」，不把它当权威。
>
> ⑤ **没做的**：半拍/双拍自动裁决、DJ 用的「能量/人声度」列、批量处理里的 BPM 预设、自动全库扫描（都记在 `docs/plans/key-bpm.md` 的「不做」里）。
>
> ⑥ **门禁**：`tsc` 0；`test/unit/i18n` 6 文件 50 用例、`test/unit/analysis` 22 文件 221 用例全过；dedicatus 新问题 0（基线 37）；`check-offline` 0 处。
>
> 2026-12-03 深夜（八十八次重排，`main` = `e4a671955` + 本轮）：**整首偏就整首挪——「每一行都错得差不多」现在会被识别并一次性校正。**
>
> ① **旧行为的漏洞**：只有覆盖率跌破 50% 才会换听写窗口；整首偏 1–2 s 时行内词序仍然对得上、覆盖率不跌，于是静默通过，用户看到的就是「每行都偏一点」。
>
> ② **判据**：`estimateSheetOffset` 用「行首 vs 2 s 内最近人声起音」的中位偏差：≥8 行且 ≥60% 的行有起音、中位 ≥0.25 s、IQR ≤0.6 s 才算「整首平移」；散着错不动。
>
> ③ **用法**：挪窗口重跑一次对齐，并把写回的行时间挪到同一坐标；结果带 `sheetOffset`，第三步说明「整体偏了 X 秒，已重新对齐」。
>
> ④ **不做逐行偏移**：那是逐行手调，代价高且会调坏对的行；局部问题由行尾收尾、行首/行尾徽章与人工校对分担。
>
> ⑤ **门禁**：`vocalActivity` 16 条（新增 4 条）；`lyrics`+`services/lyrics`+`i18n` 89 文件 / 1094 用例，唯一红是别人在写的 `ManualTimingSection` 缺键。
>

> 2026-12-03 深夜（八十七次重排，`main` = `8a3c23fc7` + 本轮）：**行尾按「这一行自己有多响」收，没有对齐模型的语言也能出逐词。**
>
> ① **行尾没收住的三层原因**：判定用整首绝对电平（句间串音压不过 0.22）、只认一帧有声（尖峰算数）、收短后又被上一行游标 `Math.max(endTime, cursor)` 撑回去。
>
> ② **修法**：行内相对阈值（本行 p95 × 0.35，最低 0.22）、持续 0.12 s 且 70% 过阈才算有声、有收尾点的行不再被游标撑长。
>
> ③ **无模型语言**：`plan.unsupported` 时不硬套 en/zh 模型，直接在每行自己的窗口里按字数均分（CJK 逐字、西文按词、标点跟前词），结果带 `fallback: 'line-window'` 并在第三步明说「行时间是真的、行内是均分」；没有行时间的纯文本仍报 `unsupported-language`。
>
> ④ **原文/译文判定**写进文档（同起点 <0.25 s 且脚本不同 → 译文；汉字字数 vs 拉丁词数×2 投票；其它脚本占多数 → unsupported），并记下两个已知做不到的场景（中文翻唱 + 英文原词、一行内俄中混排）。
>
> ⑤ **待确认**：演唱语言覆盖（第一步小选择，约半天）、翻译提示词注入标题+歌手并优先采用公认译本（约半天，涉及「模型凭记忆复述译本」的取舍）。
>
> ⑥ **门禁**：`tsc` 0；`lyrics` + `services/lyrics` + `i18n` + `lyrics-workspace` **89 文件 / 1090 用例全过**；dedicatus 新问题 0（基线 37）；offline 0。
>

> 2026-12-03 夜间（八十六次重排，`main` = `f83afdc8c`）：**第一步有了手动「清洗」，前奏与尾奏的行不再算进覆盖率分母；两栏都能看到原文、译文、注音与逐字时间。**
>
> ① **清洗改写 `.fia`，不是投影**：用户口径「不丢文本、只规范行」，内嵌标签与外挂 `.lrc` 一字不动，清洗只作用于右栏候选与写出的 `.fia`；先清洗再对齐，词直接对清洗后的文本切片，不需要 offsets 双层映射。
>
> ② **规则**：NFKC；标点变空格（词内撇号/连字符保留）；空白折叠；一行混两种脚本时按脚本切段，演唱语言段留在正文、其余段进 `translation`；**不删行**（制作名单、纯译文、纯音乐占位行整行保留，只标不可对齐）；文本改了就丢词时间，行级时间不动。
>
> ③ **手动触发、批量默认不清理**：大多数歌不需要，少数需要的由人对着两栏看清了再动。右栏用标记行 `// 译文`、`~ 注音` 表示译文/注音（不用中文标签，避免跨语言候选缓存把标签当歌词），`applyCandidate` 认领后挂回上一行的 `translation` / `romanization`。
>
> ④ **声学首尾**：`singingSpan()` 取第一帧有声到最后一帧有声（2026-12-04 修：不再按 1.2 s 静默分段，否则间奏会把主歌整段判成 unsung）；整行落在区间外（0.5 s 容差）的行不进对齐目标、也不算覆盖率分母，结果回报 `unsung.lines`，第三步给提示；摘行后答案按行号重排。
>
> ⑤ **两栏忠实显示**：左栏只读区每行 `[行时间] 原文` 加译文/注音/逐字；右栏预览只要候选或来源带行时间/译文/注音之一就渲染。
>
> ⑥ **门禁**：`tsc` 0；`lyrics` + `services/lyrics` + `i18n` + `lyrics-workspace` **89 文件 / 1083 用例全过**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。
>
> 2026-12-03 傍晚（八十五次重排，`main` = `0c9300f05` + 本轮）：**四首「对齐覆盖率太低」其实是四种原因：标点、标题语种、没有俄语模型、本来就是纯音乐；批量右上角改成单曲百分比。**
>
> ① **标点不再是「词表跑偏」**：`wordsFromAlignedLine` 只把「含字母或数字的残余」当作整行作废；纯标点挂到末词。刀郎《2002年的第一场雪》28 行全带「，。」，旧逻辑 0/28。
>
> ② **语种判定从整首一个猜测变成一张计划**：新 `planLyricAlignment(lines, hint)` 返回 `{ language, unsupported, translations }`——先摘掉「同起点、脚本不同」的译文行再投票（汉字字数 vs 拉丁词数×2）；标题只在没有字母或平票时定夺；西里尔/假名/谚文/阿拉伯/泰/天城文占多数时给 `unsupported-language`。
>
> ③ **译文行不再进对齐目标**：`generateWordTimingLyrics` 的 `targets` 过滤 `plan.translations`；《Wolven Storm 狼之风暴》的 24 行中文译文不再拉低覆盖率。
>
> ④ **纯音乐两种判据**：批量预扫描先查流派（`matchedInstrumentalGenre`，与「找歌词」共用设置里的标记列表），命中记 `instrumental-genre`；没有流派但歌词只有一句「纯音乐，请欣赏」时 `looksInstrumentalLyrics` 记 `instrumental-lyrics`。两者都是「跳过」，不是「失败」。
>
> ⑤ **语言不支持也记跳过**：`unsupported-language` 与 `instrumental-lyrics` 归入 skipped。《歌唱动荡的青春》这类没有模型的歌不该把整张歌单染红。
>
> ⑥ **批量界面**：右上角从「65/69」改成这一首的百分比（下面那行才是整轮）；跑完 `publish({ progress: null })`，「当前进度」整行退场。
>
> ⑦ **门禁**：`tsc` 0；`lyrics` + `services/lyrics` + `i18n` **86 文件 / 1059 用例全过**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。
>
> 2026-12-03 下午（八十四次重排，`main` = `c40a871da` + 本轮）：**行首也拿人声对账了，但只对账不改时间；行内权重多了一个「字数 + 对齐器节奏」的实验臂。**
>
> ① **行首对账**：`vocalActivity.ts` 新增 `vocalOnsets()`（能量包络上升沿）与 `nearestVocalOnset(envelope, at, 0.7)`，对每个有行时间的行算「行首 − 最近起音」，`|差| ≥ 0.2 s` 记一条。行首**仍以歌词时间为准**（实测中位 14–90 ms、≤200 ms 占 82–100%），人声只用来判断这一行值不值得听一遍。
>
> ② **证据与提示**：新 `src/services/lyrics/timingEvidence.ts`（`startDriftMs` / `trimmedMs`，键是行起点毫秒——行号会变、起点不会）；第三步状态行显示「N 行的行首与人声起音相差 0.2 秒以上（最多 X 秒）」「N 行按人声收尾，最多收短 X 秒」；时间轴行卡片加两个淡徽章 `data-line-start-drift`（≥0.2 s，`+0.35s` / `−0.12s`）与 `data-line-trimmed`（≥0.8 s，`−1.2s`），纯提示不可点。
>
> ③ **为什么不自动抬行首**：整首偏移时用起音估偏移是噪声（§2.3 实测估了反而略差），自动抬会把「猜的」伪装成「量的」；单行偏差里也混着「长音起唱没有起音」的检测失败。改不改由人决定，工具只负责把可疑处标出来。
>
> ④ **P2 混合权重（只进实验臂）**：`src/utils/lyrics/wordTiming.ts` 新增 `redistributeWordsBlended(line, rhythmWeight = 0.5)`——`(1−w) × 累计字数占比 + w × 对齐器相对位置`（对齐器位置夹回行窗），再走与字数均分完全相同的修正（首词钉行首、单调、每词 ≥30 ms、末词钉行尾、行短退等分）；尾部抽成 `assignWordStarts()` 共用，字数均分行为逐字节不变。`WordTimingOptions.distribution` 加 `'blended'` + `blendedRhythmWeight`，**设置页仍只有「比例 / 对齐器」两项**，不进默认链。
>
> ⑤ **测试**：`redistributeWordsBlended` 6 条（`w=0` 与字数均分逐值相等、`w=1` 取对齐器位置、默认权重落在两者之间、行窗外位置夹回、短行单调且末词钉行尾、不改入参）。
>
> ⑥ **门禁**：`tsc` 0；`lyrics` + `services/lyrics` + `i18n` + `lyrics-workspace` **86 文件 / 1,044 用例全过**；dedicatus 新问题 0（基线 37）；offline 0。未验：P2 的数字要等离线 harness（app 空闲）跑出来，没数字前不进默认；P3 的徽章密度要实机看。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 中午（八十三次重排，`main` = `7cc178c6d` + 本轮）：**行尾第一次由人声决定：歌词只给行首，收尾点从人声轨的能量包络里量出来，行内均分不再被一段没人唱的空白拉长。**
>
> ① **机制**：新增 `src/utils/lyrics/vocalActivity.ts`（纯函数）——44.1 kHz 人声 PCM → 20 ms 帧 / 5 ms hop 的 RMS 包络，3 帧滑动平均，用该曲 p20 当静音底、p90 当满量程归一化到 0..1；`trimLineEnd()` 找窗口内最后一个 `levels >= 0.22` 的帧，收得 ≤0.15 s / 离行首 <0.1 s / 没声音都返回 null（不动）。
> ② **接线**：`wordTimingRun.ts` 的 `onVocals` 从「仅实验臂」改为总是捕获（`runLineAlignment` 本来就无条件分离人声，零额外成本）；`applyAnswersToLines` 新增 `endOverrides`，行窗右端、`spreadStarts` 上限、末字时长、落盘 `endTime` 都用收尾点，行起点不动；覆盖率重测共用同一份。
> ③ **为什么不用起音探测器**：`wordOnsets.ts` 强度阈值默认 ≥1，实测某首 286 s 出 4,905 个起音（≈17 个/秒），拿它数「唱到哪」会数到窗口末尾；直接算 RMS 包络便宜且稳。
> ④ **边界**：人声分离的残留伴奏让收尾偏保守（宁可不裁）；吟唱尾音、纯器乐段不裁；整首偏移仍不自动校正（只做提示）。
> ⑤ **测试**：`vocalActivity.test.ts` 10 条 + `wordTimingRun.test.ts` 一条接线级用例（合成人声 10.0–10.9 s、歌词窗口 10–12 s，落盘 `endTime` 落在 10.8–11.2 s）。
> ⑥ **门禁**：`tsc` 0；`lyrics` + `services/lyrics` **80 文件 / 988 用例**；dedicatus 新问题 0（基线 37）；offline 0。
> ⑦ **待验收**（需 app 空闲跑离线复测）：MAE ≤0.55 s、≤100 ms ≥30%、带符号中位 ≤0.10 s、拉伸中位 ≤1.35×；达不到就回退。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 上午（八十次重排，`main` = `bea8139b1` + 本轮）：**听写窗口交给用户按歌选（默认标准）；逐字块按词分组，Ctrl+↑↓ 整组调。**
>
> ① **窗口选项**：`WordTimingOptions.transcript` / `BatchLyricsOptions.transcript`（`'standard' | 'fine'`）→ `generateWordTimingLyrics` 的 `deriveWindows` 闭包 → `asrWindowsFor(..., { chunkSeconds: 5 })`；首次对齐与覆盖率重测共用闭包，两处都生效。`standard` 不带任何 `chunkSeconds`，主进程默认 25 s 的行为逐字节不变。
>
> ② **偏好**：`lyrics_transcript_window_v1`（单曲）/ `lyrics_transcript_window_batch_v1`（批量），值 `standard | fine`，**两边默认都是 `standard`**；读取 try/catch + 类型守卫，坏值 / 无 localStorage 回落。理由：P0 逐曲复核 20 首里 8 好 8 差 4 平，且 `fine` 的听写调用是 ×5，批量 20 首连跑不能默认加时——更慢的那一档交给用户按歌决定。UI 两个二选一（`data-lyrics-transcript-window` / `data-lyrics-batch-transcript-window`，运行中 disabled，悬停说明「更准也更慢，约 ×5；不是每首歌都更准」）。
>
> ③ **词组**：新增纯函数 `src/utils/lyrics/wordGroups.ts`——只读已烘进结构的词边界，连续两词 `endTime` 与下一词 `startTime` 间隔 <40 ms 归为同组，否则每字一组；不做分词、不调 AI、不加依赖。渲染抽到 `WordGroupStrip.tsx`：每组一个外框（`data-lyrics-word-group="{行}:{组}"`，圆角 / hover 淡底 / 选中 inset 描边），组内 `gap-[2px]`、组间 `gap-[6px]`，框内仍逐字显示字 + `mm:ss.xx`。
>
> ④ **交互**：点组内任意字选中整组；`Ctrl+↑/↓` 整组 ±`stepMs`（默认 50 ms）；`←/→` 仍是单字、`↑/↓`（不按 Ctrl）仍是原来的行级位移；点空白清组选择且不跳播。推箱子抽成 `nudgeWordBlock` 一份纯函数，单字（`from === to`）与整组共用同一套 `WORD_GAP_MS` / `LINE_GAP_MS` 约束，被推的字沿用原有高亮。
>
> ⑤ **测试**：新增 `wordGroups` 11 条、`wordNudge`（推箱子）8 条、`lineTimelineWordGroups`（jsdom 组件：组框 / 选中 / Ctrl+↑↓ / 行级 ↑↓ 不回退）4 条、窗口偏好 5 条、窗口透传 4 条。
>
> ⑥ **门禁**：`tsc` 0；`lyrics` + `services/lyrics` + `i18n` + `lyrics-workspace` **80 文件 / 984 用例**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。文档 `docs/plans/lyric-timing-fusion.md` §12。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 下午（八十二次重排，`main` = `ad7f9850b`）：**顺序掰回来了：先定行首/行尾，再行内均分，最后才是微调。行尾从来没做过——LRC 没有「这一行唱到哪」，我们一直拿下一行行首当行尾，整行被平均拉伸 1.72 倍。**

> ① **实测**（8 首 / 554 可唱行 / 4,559 字，参照 = LDDC）：行首到最近人声起音中位 14–90 ms（≤200 ms 占 82–100%），只有《山丘》是一整首偏 90 ms；行尾空白 >1 s 占 53.1%、>2 s 占 21.1%，窗口跨度中位 4.34 s 而真实演唱跨度中位 2.74 s。
>
> ② **对照**（行内统一按字数均分，只改窗口右端）：现状 MAE 0.678 s / ≤100 ms 25.9% / 带符号 +0.255 s；声学收尾（强起音 2.5 + 字距中位）**0.545 s / 31.3% / +0.070 s**；假知真值的上界 0.222 s / 48.1%。⇒ 边界值 20%，且剩下的头寸几乎都在边界上。
>
> ③ **三层与不白干**：L1 边界（行首来歌词、行尾待做）、L2 行内均分（已产品化的 `redistributeWordsByLength`）、L3 微调（对齐器节奏回退位、起音细化实验臂、逐词/逐组拖动）。P0 的起音/节拍零收益，是因为当时 L1 没修、拉伸噪声淹了边际收益。
>
> ④ **不自动改整首偏移**：用起音估文件级偏移是噪声（估了反而略差），只适合当提示；现成起音探测器阈值太松（≈17 个/秒），产品里应直接用人声样本算 RMS 活动包络。
>
> ⑤ **计划**：P1 行尾收尾 1 天（`src/utils/lyrics/vocalActivity.ts` + `wordTimingRun` 收缩 `endTime`，验收 MAE ≤0.55、≤100 ms ≥30%、带符号 ≤0.10、拉伸 ≤1.35×）→ P2 内部权重（字数 + 对齐器节奏混合，仅实验）→ P3 边界提示与人工兜底。
>
> ⑥ 文档 `docs/plans/word-timing-boundaries.md`（新增，`docs/README.md` 计划索引已登记）；实验脚本在 `.tmp/`（不入库）。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 中午（八十一次重排，`main` = `2d9d917bc`）：**逐字时间改为「行内按字数均摊」，默认开、设置可关；用户确认 LDDC 参照可信，它从此是精度目标而不是嫌疑对象。**

> ① **依据**：8 首 / 4,560 词的 LDDC 增强 LRC 参照上，行内 MAE **0.445 → 0.337 s（−24.2%）**、全量 **0.392 → 0.296 s（−24.5%）**、≤100 ms 命中率 **29.7% → 38.9%**；行首误差 0.010 s 不变——误差本来就在行内，所以只改行内分布。
>
> ② **实现**：`redistributeWordsByLength(line)` 纯函数——权重 = `word.text.trim().length`（标点也吃时长），首词起点钉行起点、末词终点钉行终点，中间按累计权重，每词 ≥30 ms 且单调；单词语行 / 无时间行 / 空 `words` / 全标点行原样返回。`WordTimingOptions.distribution = 'proportional' | 'aligned'`，在对齐、覆盖率重测、`refineOnsets` 之后、写 `.fia` 之前对 `words.length > 1` 的行重排；批量链路不传该选项 ⇒ 自动继承偏好。
>
> ③ **偏好**：`lyrics_word_distribution_v1`，值 `proportional | aligned`，**默认 `proportional`**；设置页「歌词 → 工作台」组一行 Toggle（开 = 按字数均摊，关 = 用对齐器估算），三语补齐。
>
> ④ **为什么留开关**：起音裁判给出过相反证据（A 更近 49.0% vs R 46.5%，稳健子集 A 好 +9.6 ms，95% CI 4.6–14.9）。用户以「歌词来源是官方渠道、可信任」裁定 LDDC 为准，于是默认开这条；`aligned` 保留为回退位，行为与改动前一致。
>
> ⑤ **测试与门禁**：`wordTiming` 新增 7 条（等长 / 不等长 / 标点 / 单词行 / 单调与末词钉行尾 / 偏斜权重 / 不改入参），`wordTimingRun` 新增「默认 proportional」与「显式 aligned 保持对齐器节奏」两条；一条旧断言按新语义改写（行窗口本身重叠时，词时间允许跨行重叠——首词钉在行起点是有意行为）。`tsc` 0；`lyrics`+`services/lyrics`+`i18n` **85 文件 / 1,027 用例**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。
>
> ⑥ **待办**：等用户提供 10–20 首新素材（每首 `flac` + 同名增强 `lrc`），按歌 7:3 切训练/留出、留出集只跑一次，验证这 24.5% 不是拟合了那 8 首；B 线校对流的 5 项开窗验收。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 凌晨（七十九次重排，`main` = `3171a3375` + 本轮）：**P0 对照实验做完：窗口粒度是真的，起音与节拍在这批数据上没有收益，暂时不换模型。**
>
> ① 仪器：`dev/align/p0-cdp.mjs` 在 CDP 里连真实链路跑四臂（A 现状 / B 窗口右边界放宽 / C +起音吸附 / D +节拍细分），四臂共用同一份人声样本；`--chunk N` 把听写窗口从 25 s 缩到 5 s。`dev/align/analyze-p0.cjs` 按「参考跨度是否吻合音频时长」与「误差是否随播放时间增长」分档统计。
>
> ② 20 首 × 两档窗口（去偏移 MAE / ≤100 ms / ≤300 ms）：25 s 全部 7.78 s / 9.3% / 14.1%、参考可信子集 3.97 s / 13.0% / 19.6%；5 s 全部 6.45 s / 12.5% / 18.6%、可信子集 3.35 s / 19.6% / 30.2%、最严档 2.54 s / 19.7% / 28.0%。⇒ **5 s 窗口值得做（≤100 ms 相对 +51%），代价是听写 ×5**。
>
> ③ 四臂差 <0.3%：B 与 A 的 MAE 只差 0.001 s；C/D 吸附后 MAE 不动，却把「词间距 <45 ms」从 2.0% 推到 9.7%。⇒ **P2 起音层、P3 节拍层砍掉**，不写纯信号起音检测、不落盘 beat logits。
>
> ④ 最大噪声源是参考：20 首里只有 11 首的 LRC 跨度与音频时长吻合、3–5 首误差不随时间增长；最坏一首差 52 s（另一版剪辑），一首漂移 0.15。⇒ 内嵌 LRC 只能做同参考的相对比较，绝对精度等人工标注（P0.5，3 首约 30 分钟）。
>
> ⑤ 顺手修真问题：首段未匹配的行原来被摊进整个前奏（珊瑚海首行早 9.6 s），改为从下一条已匹配行往前推、用实测「每字秒数」估长度。产品侧保留 `chunkSeconds` 透传（`asrWindowsFor` / `lyricsTranscribe` / `transcribe.cjs`），默认仍 25 s，批量不自动加时。
>
> ⑥ 落盘：`data/artifacts/align-p0/`（两档报告、`word-timings.json`、`backup.json`、20 首增强 LRC）；5 s 档结果已写进曲库（20/20），`--restore` 可回滚。
>
> ⑦ 门禁：`tsc` 0；`test/unit/lyrics` + `test/unit/services/lyrics` **70 文件 / 902 用例**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。文档 `docs/plans/lyric-timing-fusion.md` §十一。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 凌晨（七十八次重排，`main` = `cd741c76c` + 本轮）：**元数据总览分页到 10 首一页并给出表头，图标列不再重复歌词三态；歌词时间轴原文 / 译文 / 注音统一左对齐，批量处理先扫描再动手、日志留到关面板。**
> ① 用户六条：总览 1500 行一次渲染要自动分页（10 首 / 页）、压缩行高、面板高度要刚好一页；加表头与分页器；表头写清每个 icon 含义，并去掉与歌词三态重复的「已固化歌词」音符；备注列允许换行；时间轴原文 / 译文 / 注音左对齐；批量在中途会显示跳过与失败、结束后却消失，要改成先扫描出「跳过 x 首」再跑、跑完日志不消失、关面板才清。
> ② **分页**：`METADATA_PAGE_SIZE = 10` + `metadataPageCount` / `clampMetadataPage` / `metadataPageRows` 三个纯函数（空列表算 1 页、页码越界自动夹回），筛选 / 排序变化回第 1 页，行数变少时夹回有效页；表头与数据行共用同一份 `ROW_GRID` 七列模板（封面 32 / 标题 2.2fr / 专辑 1.6fr / 备注 1.6fr / 歌词三态 90 / 产物 64 / 问题 86），封面 44→32 px、行内字号降 0.5–1 px，面板高 820→760 px，让 10 行 + 表头 + 分页器刚好填满。
> ③ **图标语义**：表头用「逐字 | 内嵌 | 外挂 | 封面缓存 | 分轨」写清；删掉产物列里那个 Music2「已固化歌词」——它与歌词三态（应用数据库 / 内嵌 / 外挂）说的是同一件事，留着只会让人猜哪个才算数；产物列只留封面与分轨。
> ④ **备注换行**：`truncate` 改 `whitespace-pre-wrap break-words`，长备注按列宽折行、行高跟着长，不截断也不撑宽列表。
> ⑤ **时间轴左对齐**：卡片、文本列、逐字块都显式 `text-left`，逐字块内容从左起（原来块内是 `items-center text-center`，逐字与译文混排时看起来像居中）；逐字块仍按词起点摆放。
> ⑥ **批量先扫描**：`runBatchLyrics` 先跑一遍 `preScanSkipReason`（已产出 / 没歌词 / 没有可唱行），跳过项先 publish 出来并显示「扫描中」，再只对剩下的歌做人声分离；结束不清 `entries`，`BatchSection` 卸载时调 `resetBatchLyricsState()`（正在跑则等它收尾再清，避免「界面清了、任务还在写库」；切回分区时 `keepBatchLyricsState()` 撤掉这个标记）。
> ⑦ 门禁：`tsc` 0；`i18n` + `services/metadata` + `lyrics-workspace` + `services/lyrics` + `lyrics` **77 文件 / 974 用例**；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。文档 `docs/plans/metadata-workspace.md` §九、`docs/plans/lyrics-workspace.md` §二十三。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 凌晨（七十七次重排，`main` = `9b836affe` + 本轮）：**进度看得见，覆盖率不再被模型选错拖垮。**

> ① 批量与第三步各加两条 3 px 细线（`ThinBar`）：单曲进度按阶段分段（分离 0.02–0.72、对齐 0.74、翻译 0.95、写库 0.97），总进度按首数走。

> ② 跳过与失败分开记，并且写清理由：`BatchLyricsState.entries` 记 `{ songId, title, outcome, reason }`，面板列 `《歌名》· 理由`；跳过 = 已写过 / 没歌词 / 没行，失败 = 模型缺失 / 分离失败 / 对齐拒绝 / 覆盖率低 / 写库失败 / 解析失败。

> ③ 对齐语言不再「一条汉字就切中文」：标题含汉字优先，同时间戳的译文行丢弃，其余按汉字数与拉丁词数加权投票——双语歌词 `My Heart Will Go On` 这类不再被送进中文模型。

> ④ 制作名单 / 注释 / 占位不再喂给对齐器（`isSingableLine`），文档里保留但没有逐字时间；它同时改进「校对时间轴」。

> ⑤ 歌词自带时间整体偏移导致覆盖率低时，自动用听写实测时间重算窗口再对齐一遍，取放下行数多的结果。

> ⑥ 门禁：`tsc` 0；`lyrics`/`services/lyrics`/`i18n`/`lyrics-workspace`/`command-palette` 108 文件 1287 用例；dedicatus 新问题 0（基线 37）；offline 0。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 深夜（七十六次重排，`main` = `4a7366eb2` + 本轮）：**第二块工作台落地：元数据——总览看得到每首歌的标签、歌词三态与固化产物，另有一页按「缺什么」筛查；封面 512 与艺术家未拆开这类判据开始有据可依。**
> ① 用户要求：入口放进墙的「⋯」菜单；总览列封面缩略图 / 标题 / 歌手 / 专辑 / 年份 / 备注 / 歌词情况 / 固化产物，可按歌单、歌手、年份 AND 筛选（任一可空），排序由我定；歌词情况要区分「应用数据库 / 文件内嵌 / 外挂侧车」三种「有」，用 icon 表示、可以同时出现；另开一页筛查封面 <512×512、艺术家名带标点未拆、完全没有歌词、关键元数据缺失等。
> ② **三态歌词不合并**：`library` = `localLyricsOrigin === 'upload'`、`sidecar` = `'sidecar'`、`embedded` = `hasEmbeddedLyrics || embeddedLyricsContent`。合并成一个「有歌词」会把「要不要动用户文件」这个问题藏起来——三者可靠性、可编辑性、同步行为完全不同。固化产物同理只列封面 / 歌词 / 分轨三项确定项，节拍网格的缓存键由调用方传、格式未固化，暂不列。
> ③ **判定全部是纯函数**（`issuesOf` / `matchesIssueFilter` / `selectMetadataRows` / `metadataIssueCounts` / `applyCoverSizes`），UI 只负责画。`artist-unsplit` 的正则刻意不把 `.` 当分隔符（`Mr. Children` 是名字）；`no-title` 把「标题来自文件名」也算缺（`titleSource === 'filename'` 基本等于没标）。
> ④ **封面尺寸要显式量**：`local_artifacts` 没有宽高字段，512 判据数据库里查不到。第一版让用户点「量封面尺寸」再解码（`new Image()`，并发 6、8 s 超时），结果按 assetId 缓存在 `localStorage`；不默认全量量，因为 1500+ 首全部解码是一笔可观 IO，而它只影响一个筛选条件。
> ⑤ **自绘下拉**：原生 `<select>` 的弹层由系统画在窗口之外，`--st-*` 管不到 —— 深色界面里点开是白底黑字（用户验收时贴图）。`ui.tsx` 的 `Select` 改为按钮 + 绝对定位列表，`bg-[var(--st-menu)]`，外点 / Esc 收起；批量处理那边也一起换。
> ⑥ **入口与接线**：`FloatingLayerId` 加 `'metadata-workspace'`，面板挂在 `FloatingPlayerControls`；墙「⋯」加 `home-metadata-workspace`；命令面板加 `metadata-open` / `metadata-open-overview` / `metadata-open-issues` 三条深链。面板打开时才读库，不订阅曲库事件——它不是常驻页面。
> ⑦ 门禁：`tsc` 0；`test/unit/services/metadata` 22 条；`test/unit/i18n` + `test/unit/command-palette` **389 条**（命令快照只增三条）；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。文档 `docs/plans/metadata-workspace.md`。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 凌晨（七十五次重排，`main` = `ea1695f7e` + 本轮）：**第 1 步把「现有内嵌 / 现有外挂 / 现有系统」并成一组并能核对逐字时间；批量处理从浮层搬进工作台，成为与 1–4 步平级的 tab；进度拆成「当前」与「总」两行常显。**
> ① 用户八条（m31257）：翻译框描边太亮；「读取系统歌词」改名「现有系统」并成一组、禁用逻辑要正确；「应用为新歌词」改「下一步」；批量不要浮层、改成 tab；下拉菜单深色主题要正确；进度行改「当前进度：《歌名》，阶段 + 数字」；汇总改常显「总进度：x/y」；读回系统逐字稿后右栏要显示行与字的两个时间戳并能接续 2/3/4 步。
> ② **三个来源并成一组**：同一份 `localLyricsContent` 按 `localLyricsOrigin` 分流——`upload` 是「现有系统」（我们写回的，常带逐字），其余是「现有外挂」（sidecar）；判定只看 `resolveLocalSongLyrics` 的 `source`，因为它在缺失时会回落。三颗按钮常驻、没有的禁用；有系统那份时默认选它。
> ③ **右栏只读预览**：`[data-lyrics-source-words]` 摊开每行 `[mm:ss.xx] 文本` 与每个字的起唱时间；「下一步」时行文本没改就原样带入 `words`，改过则按位移平移——批量产物的人工核对闭环由此闭合。
> ④ **批量搬进分区**：删 `BatchLyricsPanel`，`LyricsWorkspaceSection` 加 `'batch'`，入口是步骤条右端的 `data-lyrics-batch-tab`；运行状态移到服务层（`getBatchLyricsState`/`subscribeBatchLyrics` + `useSyncExternalStore`），切分区/关工作台都不丢进度；歌单选择器自绘（原生 `<select>` 在深色窗里会跳白）。
> ⑤ **进度两行**：`data-lyrics-batch-current`「当前进度：《歌名》，阶段 · x/y」+ `data-lyrics-batch-total`「总进度：x/y」常显；汇总与失败各一行。
> ⑥ **描边**：`ContentSection` 用的 `--st-border` 在 `kitTheme.ts` 的 token 表里不存在，未定义变量落到 `currentColor` 才那么晃眼；改用 `--st-line` / `--st-line2`。
> ⑦ 门禁：`tsc` 0；五组单测 **108 文件 / 1282 用例全过**（命令快照 + `lyrics-open-batch`）；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。文档 `docs/plans/lyrics-workspace.md` §二十。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-03 凌晨（七十四次重排，`main` = `be7e5e91b` + 本轮）：**行级时间可以一键采用首字时间、第 1 步能读回库里那份逐字稿、工作台能在整张歌单上无人值守地跑；批量给了「不联网 / 幂等 / 不碰用户草稿」三条硬规则。**
> ① 用户四组要求（m30964）：首字与行时间偏差 >0.2 s 时给「采用首字」按钮、步长加 0.01 s 且默认 0.05 s；第 1 步加「读取系统歌词」（读回本工作台入库的逐字稿）；工作台加入口右对齐的「批量处理」（歌单批量跑歌词，可选翻译非中文，必须幂等、开头加「机器批量生成」标记）；一次做完、按阶段提交、不开窗、不问。
> ② **采用首字**：`LineTimeline` 加 `ADOPT_DRIFT_MS = 200`，只对有行时间且带逐字的行出现按钮，点击走 `writeLineShifts`（行整体位移、词时间一起平移，不重写词时间）。不做「采用行时间」按钮：反向对齐用整行 ↑↓ 就够，多一个按钮只会让「以谁为准」每次都变成问题。
> ③ **步长**：`[10, 50, 100, 500, 1000]` ms，标签按 `toFixed(2)` 显示，默认 0.05 s（0.01 s 留给「还差一点」）。
> ④ **系统歌词**：`SourceSection` 新增 `system` 渠道（`read-system`），只认 `localLyricsOrigin === 'upload'` 的 `localLyricsContent`——那是我们自己写回去的，常带逐字；与「现有外挂（sidecar）」明确区分。应用时行文本没改就把 `words` 带进 `.fia`，改过的行按位移平移。
> ⑤ **批量处理**：`src/services/lyrics/batchLyricsRun.ts` + `BatchLyricsPanel`，入口在步骤条右端。每首 = 找现有歌词 → 生成逐字 →（可选）翻译 → 写库；不联网；幂等判据 = 「机器批量生成」标记行或已是逐字稿；翻译用一次性内存草稿、用户有草稿就跳过翻译；`no-lyrics`/`no-lines` 计跳过、其余失败计失败，汇总分开报；中文歌不翻译（`lyricsLanguage.ts` 的 `looksChinese`/`isMostlyChinese`，`ContentSection` 共用）。批量不要求锚点、走听写窗口，这是无人值守下的有意取舍。
> ⑥ 门禁：`tsc` 0；五组单测 **108 文件 / 1282 用例全过**（新增 `batchLyricsRun.test.ts` 7 条、`lyricsLanguage.test.ts` 7 条）；dedicatus 新问题 0（基线 37）；`check-offline` 出网 0。文档 `docs/plans/lyrics-workspace.md` §十九。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-02 深夜（七十三次重排，`main` = `5a8a4b7fa` + 本轮）：**逐字改回按字数平分（只标真实时间）、生成逐字必须先标起点、行级时间与首字时间的偏差开始记账；工作台从五步收到四步，导出页整体退场但接线保留。**
> ① 用户七条（m30766）：逐字块挤在一起看不出字、高亮框压邻居、问「校正时间轴」还有没有用、问首字时间与原有行级时间冲突怎么处理、生成逐字必须以标记的起点开始、移除「保存与导出」页、以及「纯文本能不能直接打逐字时间戳」。
> ② **布局**：按时间比例的绝对定位退场，改回「按字数平分 + 每字标真实时间」——`flex` 项 + `minWidth = 字数 × 15`，字 13 px / 时间 9.5 px（`m:ss.xx`），选中与被推用 `inset` 描边因此永不盖住邻居；推箱子的 `nudgeWord` 一行未改。
> ③ **起点强制**：`TimingSection.run()` 在没有 `anchorLine` 时直接提示「先在时间轴上选中人声开始的那一行，点『标记为起点』」，不再用估算窗口兜底——第 68 次重排量过，整首均分窗口平均误差 14.19 s，那等于把猜伪装成测。
> ④ **冲突记账**：有行时间的行仍保留原起止（人工 LRC 是唯一有人确认过的量），`applyAnswersToLines` 新增 `DRIFT_SECONDS = 1` 记账，返回 `lineDrift { lines, worstSeconds }`；偏差行数 > 0 时第三/四步提示「原行级时间被保留，不一致处值得听一遍」。
> ⑤ **「校对时间轴」降级为兜底**：生成逐字成功后每行都有行时间，重算没有新增信息，按钮只在 `coverage-low` / `align-declined` 两种失败后出现。
> ⑥ **四步工作台**：`PipelineHeader` 删 save 步、第四步改名「测试和保存」；「写入曲库」（`acceptLyricsDraft` → `local_music.localLyricsContent`，不碰音频文件）挪进第四步操作条、步长组居中；删 `sections/OutputSection.tsx`，多格式导出按钮下线但 `lyricExport` 服务与 `LyricExportDialog` 全部保留（等元数据工作台），批量导出与缓存入口一并移除。
> ⑦ **结论（第 7 条）**：逐字生成不依赖已有时间轴，`needsWindows = untimed > 0` 时用 `asrWindowsFor` 的听写实测窗口，纯文本 + 一个锚点行就够 ⇒ **不新增「手动标记行级时间戳」步骤**。
> ⑧ 顺带修掉一个先前就存在的红：`541878f23` 加了 `lyrics-open-test` 命令却没加四语文案，注册表契约用例一直会挂；本轮删 `lyrics-open-output` 并补上 `lyrics-open-test` 的三份 locale + 快照。门禁：`tsc` 0；五组单测 **106 文件 / 1268 用例全过**；dedicatus 新问题 0（基线 37）；offline 0。文档 `docs/plans/lyrics-workspace.md` §十八。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-02 夜间（七十二次重排，`main` = `7bbeb8f44` + 本轮）：**时间轴按时间比例铺字、点空白不再跳播、字与行都留 100 ms 且碰壁推箱子；主轴精度到 0.01 s。**
> ① 用户三条规格加一张截图：暂停时点空白被当成「跳到当前行继续播放」；行内歌词挤在一起看不出时间分布；最小步长要 0.05 s；单字选中要连带选中该行；字与字、行与行至少 0.1 s；碰壁给邻居同款高亮、再按则推着走；主轴行级时间戳要精确到 0.01 s；部分逐字块被截断。
> ② 逐字块从 `flex` 挤排改成**按时间比例绝对定位**（`left`/`width` 都按词在行内的相对时间），并给 `minWidth` 防止单字被压没；去掉 `truncate`，宁可轻微压邻居也不切字。
> ③ 点击语义收窄：轴线空白与行卡片都不再 `seek`，卡片只负责选中；只有**点珠子且没拖动**（位移 ≤2 px 判为点击）才 `seekTo`。
> ④ 邻居约束统一到 100 ms（`LINE_GAP_MS` / `WORD_GAP_MS`），`nudgeWord` 重写为推箱子：越过 `headLimit` / `tailLimit` 时把身后 / 身前的字按 100 ms 顶出去，顶不动再整体回退；被推动的字加同款高亮，选择变化即清空。步长档位 `50 / 100 / 500 / 1000 ms`。
> ⑤ 第 1 步两处增强：`useExisting` 在左栏有时间轴时把 `[mm:ss.xx] 文本` 一起搬进右栏，`applyCandidate` 的 existing 分支按章解析回时间（无章按同序号兜底，全无时间才退纯文本草稿）；文本框回车新增行取上下两行时间戳的中点（单侧时 ±3 s），光标自动落到新行。
> ⑥ 门禁：`tsc` 0；`test/unit/lyrics` 66 文件 / 858 用例、`test/unit/i18n` 6 文件 / 50 用例全过；dedicatus 新问题 0（基线 37）；offline 0。文档 `docs/plans/lyrics-workspace.md` §十七。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-02 傍晚（七十一次重排，`main` = `83a4fd90b` + 本轮）：**逐字时间的收口重写：行内不再被压平、行与行留 80 ms、行尾几个字宁可撑开行末也不压成同一刻；显示精度到 0.01 s。**
> ① 用户报三个现象（行内单字时间一致、上一行末字与下一行首字一致、行末 2–3 字不准）。一半是**显示精度**：逐字时间戳原来只显示 0.1 s，快唱时本来就差几十毫秒；另一半是真压平——旧收口把词起点夹到「前一个词结束」、并夹在行终点之内，行终点常常比实际唱完早，于是尾部几个字全落在同一刻。
> ② 新算法 `spreadStarts`：对齐器给出相对节奏就照用（被压平的按字数分摊），依次强制词间 30 ms，末位越界整体回压而不是截断；行级 `low = max(行起点, 上一行末词结束 + 80 ms)`、`high = min(行终点, 下一行起点 − 80 ms)`，且至少容得下 `(n−1)×30 ms`——容不下就让末字把行末撑开。
> ③ 词终点改为**派生**（`end[i] = start[i+1]`，末字取行末），不再是第二个可编辑自由度。分析结论：增强型 LRC 的行内时间戳天然表达「下一个字的开始」，只有空隙需要终点；TTML 的 `begin/end` 也是派生写法；`.fia` 是内部存档（承载译文/罗马音/ruby/锚点），导出侧的标准格式 `lrc/vtt/ttml` 已经齐备，所以不需要换存储格式，只需把「词长」当派生值。
> ④ 门禁：`tsc` 0；`test/unit/lyrics` + `test/unit/i18n` + `test/unit/services/lyrics` **74 文件 / 929 用例全过**（新增 3 条收口用例）；dedicatus 新问题 0（基线 37）；offline 0。文档 `docs/plans/lyrics-workspace.md` §十六。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-02 下午（七十次重排，`main` = `c9f88bb6c` + 本轮）：**逐字稿的相邻行不再互相踩、方向键回到时间轴手里、行的多选与整组微调恢复；QQ/网易云/酷狗三种导出退场。**
> ① 用户实机试用六条反馈：面板再大、时间轴字号再大；「写入曲库到底写哪」；去掉三种平台私有导出；设置里歌词恒 0 B；来源页两个按钮错位且只有内嵌时「外挂」不禁用；**逐字稿上一行末字与下一行首字时间重叠**；测试页方向键被卡片墙抢走、字选不中、行复选框与多行微调「都没了」。
> ② **重叠的真因**：对齐器每行窗口带 0.3 s 余量、逐行答案互不相干。修法在 `wordTimingRun.applyAnswersToLines` 加顺序收口——按行序维护 `cursor`，每行 `floor = max(cursor, line.startTime)`、`ceiling = line.endTime`，词起止夹在其中且 `end > start + 10 ms`，`cursor = 本行末词结束`；有行时间的行只修词、不动行边界。
> ③ **方向键归属**：时间轴的 `onKeyDown` 改 `window.addEventListener('keydown', fn, true)`（捕获）+ `stopPropagation()` + `preventDefault()`（卡片墙冒泡阶段会挪磁贴焦点）。行选择恢复 `Set<number>` 与两个复选框（`data-select-self` / `data-select-through`），`↑↓` 改成整组同位移、组两端夹在相邻行 80 ms 之内；字改为两种模式都可点、再点取消。
> ④ **来源页**：`resolveLocalSongLyrics` 在首选来源缺失时会回落到另一种，所以「有没有」只能看返回的 `source`（这就是「只有内嵌时外挂不禁用」的根因）；按钮文案「现有内嵌 / 现有外挂」并随标题左移。
> ⑤ **0 B 的解释**：设置页那一行数的是缓存分类（只认 `lyric_` 前缀），歌词正文归 `local_music` / `local_artifacts` ⇒ 标签改成「歌词缓存」，不是统计错误。
> ⑥ **写到哪**：`acceptLyricsDraft` → Dexie `local_music.localLyricsContent`（`localLyricsOrigin: 'upload'`），**不碰音频文件内嵌标签**，产品里没有写回音频的能力。
> ⑦ **格式退场**：`LyricExportFormat` 收敛为 `fia / lrc / vtt / ttml`，从导出侧移除 `.qrc`（QQ）、`.yrc`（网易云）、`.krc`（酷狗）；解析器与序列化器保留，读别人的私有格式仍是一等能力。
> ⑧ 面板 `1080×860`、时间轴整体放大（逐字 13 px、时间戳 9.5 px、整行 14 px、行时间 12.5 px）。门禁：`tsc` 0；`test/unit/lyrics` + `test/unit/i18n` **72 文件 / 908 用例全过**；dedicatus 新问题 0（基线 37）；offline 0。文档 `docs/plans/lyrics-workspace.md` §十五。**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-02 中午（六十九次重排，`main` = `e24731259` + 本轮）：**歌词工作台的逐字从「能看见」到「能手改」：测试页可以点字、按 ←→ 挪这个字，行/字都不许压到邻居。**
> ① 用户验收后提了七组要求（面板加高、固定操作条、单行时间轴、翻译页文案与「暂存」语义、词级选中与微调、邻居约束、删冗余文案与卡片标题、写曲库集中到第 5 步），并明确了「拖动整行时每个词的时间戳整体前移/后移」。
> ② **词级编辑**：`LineTimeline` 改成 `forwardRef` + `LineTimelineHandle { save, discard, dirty }`（操作条按钮驱动时间轴）、`fill` 吃满高度、行/字单选（不做批量选字）；测试页点字选中、`←→` 平移该字（步长 100/500/1000 ms），`↑↓` 仍挪整行且**带字一起平移**。
> ③ **邻居约束落到写盘函数**：行 `↑↓` 夹在「上一行 + 80 ms」与「下一行 − 80 ms」之间（末行夹 `duration − 100`）；字 `←→` 夹在本行边界与前后词之间（词间 40 ms 下限）；行搬走时时长跟着走但右边缘不许越过下一行。新增 `writeLineShifts`（保留 `isWordByWord`）与 `writeWordTimings`（行边界绑首末词、词间单调），**删掉已无调用者的 `writeLineStarts`**。
> ④ **结构与文案**：`LyricsWorkspacePanel` 900×760；`LyricsSectionBody` 在时间轴/测试页不再套外层滚动（两根滚动条消失）；新增 `ui.tsx` 的 `Bar`（sticky + 玻璃底）装「保存草稿 / 丢弃草稿 / 生成逐字稿 / 校对时间轴」与测试页播放控件；时间轴只画逐字行且每个字带时间戳（`m:ss.d`），有翻译/罗马音才多行；删掉两页所有小节标题与长说明。
> ⑤ **语义变更**：第 2/3/4 步的「接受并写进曲库」改成「暂存草稿」（只落盘）；**写曲库只剩第 5 步的「写入曲库」一处**；「翻译为中文」跳过本来就是中文的行（CJK 占比 ≥ 0.5），全中文时只提示不调模型。
> ⑥ 门禁：`tsc` 0；`test/unit/lyrics` + `test/unit/i18n` **72 文件 / 908 用例全过**（`writeLineShifts` +5、`writeWordTimings` +5、`writeLineStarts` −5）；dedicatus 新问题 0（基线 37）；offline 0。文档 `docs/plans/lyrics-workspace.md` §十四。实机观感与听感验收仍归用户；**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。

> 2026-12-02 上午（六十八次重排，`main` = `cade9ad61` + 本轮）：**对照实验回答了「换不换模型」：不换。MFA 在窗口正确时行级误差 0.27–0.86 s，出错的全是窗口。**
> ① 工装 `dev/align/accuracy-cdp.mjs`：Playwright 接管 dev 窗口（CDP 9222），在页面里 `import` 真实模块跑整条链路（不重写链路，否则测的是脚本）；参考真值只取**内嵌人工 LRC**（`localLyricsAssetId` 分不清用户上传与自家对齐器写的，拿它当基准是自我比较），清洗掉制作名单、`【…】` 注释、占位行与机器生成的时间轴后 **886 首可用**（dev 库 1,584 首、1,543 首带时间内嵌歌词）。`--windows asr|reference|global|voiced|sequential` 逐臂对照。
> ② 三首中文歌：听写窗口 17.31 / 2.06 / 3.29 s；人工时间戳窗口（上界对照）**0.27 / 0.30 / 0.86 s**（红色高跟鞋 p90 0.38 s、max 0.72 s、≤1 s 的 25/25 行；听写臂 p90 52.4、≤1 s 的 9/25，第 17 行起把 134–178 s 的副歌压进 107–118 s）。
> ③ 试过的替代窗口源：整首一次 Viterbi 3.29 s；人声分离轨能量分段、按字数分摊唱的时间 4.07 s（首尾 0.1–0.4 s 很准、中段漂 5–9.5 s）；顺序推进（上一行实际结束处开窗）11.62 s；用人声段结果再播种一遍 3.97 s（窗口围着错的位置，重对齐救不回来）⇒ **所有便宜启发式都到不了 1 s**。
> ④ 结论：**Qwen3-ForcedAligner 的 ONNX / Python 两条路线彻底关闭**——不需要新模型、不需要新依赖，ASR 维持「只给文本与粗位置」。M3-26 的 P1 关闭；新增 **P1.5 行→人声段的序列对齐（DP，1.5–2 天）** 作为唯一还值得试的零依赖方向，判据「红色高跟鞋行级 MAE ≤1 s」；仍不行就收手走「人声段 + 用户标起点行 + 可疑行人工改」。
> ⑤ 文档：`docs/plans/lyrics-forced-alignment.md` 新增 §五（方法与读数）、§六 加 P1.5、§七 新增「逐字结果为什么看不见」三缺陷诊断（第 4 步读曲库不读草稿、竖轴不显示 `words`、采用入口在第 5 步）+ 四刀 V1–V4。面试口径未变：**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。
> ⑥ 落地（当日 11:06，`bc94e5332`，10 文件 +310/−21）：V1–V3 完成——`readDraftLines` 带出 `words`（秒转毫秒）、新增 `loadWorkspaceLyrics`（草稿优先，第 3/4 步共用，此前两页都读曲库副本）、`LineTimeline` 行内逐字条 + 测试态按播放头高亮当前词（`data-word` / `data-live`，只在「词变了」时 `setState`，逐帧值不进 React state）、两页顶部「正在预览草稿」+ 采用/丢弃。门禁：tsc 0、`test/unit/lyrics` + `test/unit/i18n` **72 文件 / 903 用例全过**、dedicatus 新问题 0、offline 0。V4（实机听感验收）留给用户。
> 2026-12-02 上午（六十七次重排，`main` = `59f8e872d` + 本轮）：**歌词线的模型定位改为「强制对齐」：听写不再产出歌词，只产出窗口；对齐前先让用户指定从哪一句开始唱。**
> ① 用户定调（原文）：「当前的千问 ASR 模型听写歌词文本并不靠谱，另一个更小的则更不靠谱。因此保留它们但是不再指望它们得到正确文本。模型的定位改为『强制对齐』。」据此新增 `docs/plans/lyrics-forced-alignment.md`：现状盘点（模型实际身份、`align.cjs` 常量与「按行给窗口」的链路）、对专家计划书的裁剪、零新依赖的收敛结论。
> ② **起点是「一行歌词」，不是「一个时间点」**（`src/services/lyrics/lyricAnchor.ts`）：缓存 `local_lyric_anchors_v2`（200 首 / 180 天）存 `{ lineIndex, text }`；纯函数 `resolveAnchorLine` 按文本找回那一行（上方插行跟得上、副歌重复取最近一次、行被删返回 null 要求重标）。`TextTimingOptions.anchorLineIndex` 让 `alignTextToAudio` **只对起点之后的行发请求**，结果带 `firstLine` 供 UI 映射回草稿行号——比「把窗口抬到某时刻」更干净，也解释了为什么长前奏不再把整条时间轴推晚。逐字路径（`wordTimingRun.ts`）按 `anchorText` 同样截后缀。
> ③ **UI**：时间轴卡片可点选，「标记为起点」把选中行写成锚点，该行加内描边（`data-anchor`），并显示「起点：第 N 行『文本』」/「已选第 N 行」/「清除起点」。质量检测（`src/utils/lyrics/lyricTimingQuality.ts`）检查负值、倒序、重叠、零时长/过短、超出歌曲长度，只报告不修改——长音不是错误，擅自「修正」等于把猜测伪装成模型输出。
> ④ **依赖问题的结论（取消 Qwen 接入的三路线提案）**：千问 ASR 走的就是 `sherpa-onnx-node`（全仓唯一推理依赖，无 Python、无 onnxruntime）；而 `ForcedAlignerConfig` 只接受 MFA/Kaldi 目录（`meta.json` + `final.alimdl` + `tree` + `lexicon`），2.0.3 没有 Qwen3 对齐器的模型配置，外部项目都是独立 Python 服务 ⇒ **「复用 ASR 依赖跑对齐器」在 sherpa-onnx 上不成立**。收敛为：继续用 MFA + 把窗口/起点/质量做实（零新依赖）；只有人工标注对照证明 MFA 明显不够时，才评估 ONNX spike。
> ⑤ **砍掉段落/行 ID**：用户定「重复副歌让用户在第 1 步编辑歌词时自己复制粘贴」，不改数据模型、不做段落 UI、不做分段请求。M3-26 由 10–13 天下调。
> ⑥ 门禁：`tsc` 0；`textTimingRun` 锚点用例 2 条 + `lyricAnchor` 6 条 + `lyricTimingQuality` 9 条 + `untimedLyricText` 6 条；`test/unit/services/lyrics` + `test/unit/lyrics` 共 66 文件 / 860 用例全过。面试口径未变：**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**。
> 2026-12-02 早晨（六十六次重排，`main` = `59f8e872d`）：**时间轴的窗口改成「听写量出来的」，逐字与行级对齐不再靠整首时长猜。**
> ① 用户实测五六首全报「对齐覆盖率不够」，并纠正我的误判：歌词与音频都没问题，是窗口来源错了。根因两条——行级对齐把整首时长按字数均分（前奏/间奏/副歌重复使窗口可差十几秒）；逐字对齐只挑「已有 start/end」的行，未定时歌词被整首过滤，勉强传入也是零宽窗口被对齐器逐行拒。
> ② 改法（`9d7aa9adf`）：新增 `src/services/lyrics/asrLineWindows.ts`——先听写，把转录字符摊在各自真实语音区间，再与原文顺序匹配（容错错字、最多跳过 48 字符），每行窗口取命中字符的真实起止；未命中行由邻居空隙按字数填并强制顺序不重叠；窗口来自听写时即使对齐器挑剔也保留实测时间。逐字路径改用它（`c104b8f52`），未定时歌词同样参与。
> ③ 另修一个真缺口（`59f8e872d`）：库里「有文本但没有时间戳」的内嵌歌词此前解析成 **0 行**（LRC 解析器只认时间戳），这类歌点逐字必报 `no-lyrics`；现在两个 adapter 在解析不出行时回落到无时间轴纯文本行（`src/utils/lyrics/untimedLyricText.ts`）。
> ④ 验证换成人声真实存在的歌（此前样本是器乐/OST，无效）：《手心里的温柔》26 行，旧做法对听写时间的平均误差 **14.19 s**（最大 28.57 s，1 s 内 0/22 行），新做法 **1.74 s**（最大 10.56 s，1 s 内 18/26 行）；另测 6 首无歌词的歌，5 首听写判 `no-speech`（器乐，人声检测正确），1 首走完整链路成功（覆盖率 0.96、首行 33.09 s）。
> 门禁：`tsc` 0；`test/unit/lyrics` 63 文件 / 833 用例通过；dedicatus 新问题 0（基线 37）；offline 出网 0。
> 剩余：D6 七格式往返验收、五步流水线与两个 AI 任务的人工开窗验收；**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**，之后 M3-25 S4、缩略图 1024→256 回退、M3-04 剩余。
> 2026-12-01 晚（六十五次重排，`main` = `541878f23`）：**歌词工作台从「五区」变成「一首歌五步」，并且能自己验时间轴；分轨播放故障与导出伴奏同一天收口。**
> ① **分轨 × Web 播放冲突**（用户报「开分轨后切歌，一首都不响」）：deck 的 `src` 同时归 React 与命令式写入，React 的二次提交变成第二次 load request，把在途 `play()` 打断成 `AbortError` 并判成失败 → 连败停播。修法 `a3864213f`：等 React 提交再 `play()`、被静默重置再补播、AbortError 不再判死（新增 5 条单测）；CDP 实测连切三首正常。
> ② **导出伴奏**（M3-05 的 K6 提前落地）：Electron 43 的 WebCodecs 只有 Opus、没有 FLAC，因此导 WAV。`14feb7ab1` 边播边录、`(原混音 − 人声)` 差分、内容寻址落 `artifacts/stems/`、10 分钟上限、关面板即停。K 歌的麦克风采集按用户拍板划出播放器职责（归播放设备），`20554ac7a` 写进 `plans/karaoke.md` §九 与 M3-05。
> ③ **D6 六刀全落**：`55fb386dd`（壳 + 目标歌 + 五步条）、`0b7d5bb03`（删两处批量）、`cc58b3b96`（`alignTextToAudio` 行级对齐引擎）、`2af012841`（搜词 + 翻译两个 AI 任务与对照编辑）、`8a7d5bc55`（`.fia`/LRC/VTT/TTML/QRC/YRC/KRC 七格式导出）、`589bd8155`（行级对齐 UI）、`c2d5cdcba`（单曲导入 + 首页「⋯」入口）。
> ④ **第二轮改版**（`41ca06b61`/`cdb352ae1`）：删左栏分区栏；第 1 步改左右对照——左只读现有歌词（多来源可切）、右可编辑候选（四渠道覆盖、按歌持久化、两栏等高同步滚动）；第 2 步改「翻译」：逐行成块 + 复选框/全选 + 只对选中行「翻译为中文」或「生成注音」，整段分块投喂（60 行）、数量不符整块作废；注音是独立 AI 任务 `romanize-lyrics`，提示词在 设置 → AI → 提示词 里可改。
> ⑤ **第三轮**（`ef9da6329`/`541878f23`）：时间轴改竖版（珠子即块：时间 + 原文 + 译文 + 注音；无轴等距、有轴按时间、拖动改起点；对齐结果立刻上画布）；「应用为新歌词」改去第 2 步（第 2 步空白的根因是查草稿用 `SongResult.id`、而其他区用 `localRef.songId`）；第 4 步「逐字」改成**测试页**：从头播、行块随播放高亮并自动滚到视野中间。
> 顺带修：`aiTextClient` 的 `JSON_TASKS` 白名单漏了 polish / lookup / translate（三条 AI 功能一直全坏，`3b8f75a08`）；补齐 `sherpa-onnx-node@2.0.3` 依赖；补登记 `main:AI_PROMPT_OVERRIDES`。
> 剩余：D6 七格式往返验收、五步流水线与两个新 AI 任务的人工开窗验收；**M1-15 发布准备仍是唯一发布阻塞（2–3 天）**，之后 M3-25 S4、缩略图 1024→256 回退、M3-04 剩余。
> 2026-11-30 傍晚（六十四次重排，`main` = `aced31d9c`）：**影子频谱合入 main，三条严重回归当天修完，工作区收干净。**
> 上午的 S3 分支（`feat/m3-25-s3-bridge`）已并入 main（`aa1d404e0`，S1/S2/S3 全在），HiFi 路由重新有频谱；随后修掉图表三处问题（最低 12 条带其实是单个 FFT bin、满量程统一到 `-100…0 dBFS`、72 条 Monet bar 直接消费），并把「库内只有相对路径」改成渲染层分块流式送主进程（`c726b33b4`，上限 512 MB）。
> 同日三条**会丢数据/丢功能**的回归全部修完：①清缓存曾删掉封面的唯一副本（`6f042bbaf` 改为只删缩略图，救援回 776 张；`1f8d7e9fe` 让墙上已显示的图不再因重建或一次解码失败而消失）；②重扫把嵌入歌词写空（`fdec4f1e6` 不读标签时继承旧值，重建后恢复 1,544 首）；③普通 Web 播放从不发布 `audioSrc`，分轨永远停在「等待播放」（`730314671`），开关语义收敛为「全局 Web = 强制开且锁定 / 全局 HiFi = 会话内手动开保持」（`3ec8dddcb`）。
> 清理：删 `.tmp/spectrum` 60.5 MB、`dist`/`dev-dist`/`test-results`；删两个已合并分支；`folia-perf` 工作树里有他人 11-27 起未提交的 5 个文件，未动。
> 审计（当日收口）：全量门 11 门 3 红（unit 契约漂移 2 条、component 7 条、e2e 3 条）；契约漂移与两处死代码已修（a092953：polish-lyrics 通道未登记、分轨旧开关键无读者、D507 扫描器把只剩清理的键单列）。\n> 遗留：①**1024 档缩略图生成失败时不该空白，应回退到 256**（0.25 天）；②M3-25 只剩 S4（多格式 / 长曲压力 + 真机开窗，0.5–1 天）；③分轨推子是否真的改变声音，待真机回报。
> 下一步顺序：**M1-15 发布准备（2–3 天，唯一的发布阻塞）→ M3-25 S4 → 缩略图回退 → M3-04 剩余（中文标定 / 真人抽验 1.5–2 天）→ 发布后 M3-13 S6 等**。
> 2026-11-30 上午（六十三次重排，分支 `feat/m3-25-s3-bridge`）：**M3-25 的 S3 落地——HiFi 路由重新有频谱，缓存进设置。**
> 两笔提交：`70ccbe5cb` 渲染层桥接（`shadowSpectrumSource` 模块级持帧、按播放位置插值两帧；`useShadowSpectrumSync` 切歌清空并丢弃迟到结果；帧循环第三条分支写五个聚合量与新的 `bars` 信号；Monet 直接用 72 条预计算 bar）+ `44c964348` 设置里的「影子频谱」缓存行（首数/占用/清理，`spectrum-cache-clear` 通道，含「清掉全部缓存」；「看这首」两条路由都画 canvas）。
> 门禁：`tsc` 0；spectrum/i18n/settings **30 文件 / 330 用例通过**（新增采样器 7 条、cache `clearAll` 1 条）；dedicatus 新问题 0（基线 37）；offline 0；codemap 最新。
> 剩余 S4：多格式与长曲压力、真机开窗看 72 条轮廓与切歌回占位。仍是「可感知但非发布阻塞」。

> 2026-11-30 早晨（六十二次重排）：**M3-25 影子频谱的 S1/S2 落地，帧格式升到 v2。**
> S1（`35869b609`）把「一首歌 → 一份 .frames」跑通：辅助 mpv 离线解码 274 s FLAC 用 0.48–0.55 s，主进程 2048 点 FFT 出 16,443 帧、1.13 MB。S2（`ce257ea9c`、`b33ecf4a5`）把结果变成缓存：命中不解码、写盘原子、LRU 2 GB，且**分析在主进程里每 8 ms 让出事件循环**，播放控制不被卡住。
> 实验结论（详见 [plans/hifi-shadow-spectrum.md](plans/hifi-shadow-spectrum.md) §十）：**64 段对数带对 5 个聚合量够（误差 0.25/255），对 Monet 的 72 条 bar 不够（mean 24.8）**——所以帧格式升 v2 = 64 段 + 5 聚合量 + **72 条 bar**，141 B/帧、4.5 分钟 2.2 MiB，与渲染层公式逐条一致（≤1）。同时把分析换成 packed 实数 FFT + sqrt + 位运算 log2：274 s 从 1,538 ms 到 931 ms（1.65×）。
> 剩余：S3 渲染层桥接（HiFi 路由下按 time-pos 取两帧插值写 motionSignals，未就绪时占位）+ S4 多格式与真机验收，约 1.5–2.5 天；不影响发布。
> 2026-11-28 早晨（六十一次重排）：**立 M3-25「HiFi 影子频谱」，采纳外部专家的 B2 方案，P0 探针当场验完。**
> 做法：辅助 mpv 旁路 `--ao=pcm` 离线整曲解码（不开任何音频设备）→ 主进程算 FFT → 缓存 → 渲染层按主 mpv `time-pos` 取样，**不追求实时同步**（频谱只服务画面，Seek 直接跳帧、无需重新对齐）。实测 4:34 FLAC `.pcm` 逐字节吻合（17,541,804 B = 274.09 s × 64,000 B/s）且墙钟 **0.51 s（≈537×）**、APE 1.23 s（≈145×）、两首并行 0.47 s。
> 三处修正专家方案：44.1 kHz 单声道（16 kHz 会砍掉 treble 8–12 kHz）、64 段 uint8 + 5 聚合量（≈1.05 MB/曲）、PCM 阅后即焚 + `<userData>/cache/spectrum` LRU 2 GB。切片 3.5–5 天，S0 已完成，S1 起可开工；详见 [plans/hifi-shadow-spectrum.md](plans/hifi-shadow-spectrum.md)。
> 同日凌晨还收口了两条线：**OBS 全链路删除**（子代理 11 笔提交，77 文件 +199/−4001：主进程回环 HTTP/SSE 服务、preload 六个方法、`components/obs/**`、`services/obs/**`、裸覆盖层与旧 appearance 解析全删；`electron-store` 里已落盘的老键不迁移，只停止读取）与 **歌词草稿润色**（`shared/lyricsPolishPrompt` + `polish-lyrics` IPC + 内容区「润色」按钮，改标点/中英空格/同音字，行数固定、只改草稿、写完仍需 diff 确认）。
> 2026-11-27 深夜（六十次重排，`main` = `d3f6db1cd`）：**今天收口五条线，路线图按「发布」重排一次。**
> 白天到夜里：M3-23 听写（`d30c60ff0`）、M3-24 歌词工作台（`cc30945ac`）、M3-22 组件自备（`d2697f86f`，安装包 −132.9 MB）、M3-10 文字教程（`ac7c73e0b`）、M3-11 XSPF（`1f1d71fcb`）；一共产出 58 个提交、165 文件、+9,817/−685。
> **门禁实测（21:20，全量 11 门）**：unit 10,167 通过 / dedicatus 0 / offline 0 / build 绿，但 **4 红**——typecheck（今天两个测试的类型写错，已修）、codemap（未重生成，已重生成）、component 3 败、e2e 1 败。后两者都是**测试没跟上今天的玩家界面改动**（预览用自己的盒子、副标题改成注释），不是新故障。
> **发布判定**：M2 = 0；M3 功能面闭环。**离 v0.1.0 可发布还有 2–3 天**（M1-15：修门 → 全量门一次全绿 → 重打包 → 干净机冒烟 → 发版材料），把 M3-04 剩余验收算进来是 **3.5–5 天**。清单在 [plans/release.md](plans/release.md)。
> **路线图动作**：M1-11 / M1-13 / M1-14 三行收口（M1-14 的调优转发布后）；**M3-08 智能歌单正式划掉**（用户决定：探索页已有，普通歌单不再重复引入）；新增 **M1-15 发布准备**；新增 §十二「发布后」。
> 2026-11-27 深夜（五十九次重排，`main` = `1f1d71fcb`）：**M3-11「XSPF 读写」落地**，歌单线闭环。读：`src/services/playlists/xspf.ts` 直接解析 XSPF 需要的那些叶子元素（`location` / `title` / `creator` / `album` / `duration`），不引 XML DOM（`@xmldom/xmldom` 只是 devDependency，手写解析器在 node 下就能测）；`duration` 在 XSPF 是毫秒、在本仓是秒，转换只在这一处；`fileSize` 没有标准元素，走私有命名空间 `<meta rel="https://folia.local/ns/xspf/1#fileSize">`，别的播放器忽略它，而我们自己的文件再导入时仍带着 M3-09 要的强指纹。写：`serializeLocalPlaylistToXspf` 输出 `title` / `location`（`file:///`，盘符与空格都编码）/ `title` / `creator`（多艺人逗号连接）/ `album` / `duration`(ms)。接线：导入按扩展名与「文件以 `<playlist` 开头」双重判据分流到 XSPF，之后的匹配、灰行、候选、报告与 M3U8 完全同一条路；导出在歌单「⋯」里多一条「导出 XSPF」（单独一条能力 `exportPlaylistXspf`，只有一种格式的宿主不会看到点不动的项），M3U8 保留给车机与老播放器。门禁：`tsc` 0；全量 `test/unit` **853 文件通过 / 1 跳过、10,167 通过 / 1 expected fail / 22 跳过（10,190）**、55.8 s；新增 8 条 XSPF 用例（命名空间前缀 / CDATA / 实体 / 无 location 回落 / 毫秒转秒 / file URL 双向 / 自身输出往返含 fileSize / 空歌单）与 1 条 `.xspf` 端到端导入；dedicatus 新问题 0（基线 38）；`check-offline` 0 处。两条提交：`362eff251`（解析器 + 测试）、`1f1d71fcb`（导入导出接线，16 文件）。做到这里，[plans/playlists.md](plans/playlists.md) §八的「找回 → 重建」在主场景上闭环：M3-09 认歌、M3-11 让歌单能带进带出标准格式。

> 2026-11-27 夜（五十八次重排，`main` = `ac9806bc5`）：**M3-10「文字教程」接线完成**。`docs/help/` 的 8 篇正文（开始使用 / 曲库与墙 / 播放与队列 / 歌词 / 搜索 / 设置 / 进阶 / 信号牌，共 22.9 KB）现在直接以 `?raw` 进包，`src/utils/help/markdown.ts` 只解析这些文章实际用到的那一小撮 Markdown（三级标题、段落、一层嵌套列表、管道表格、引用、图片、粗体/行内代码/链接），换一篇文章改 Markdown 就够、没有第二份副本。设置 → 帮助顶部多了教程目录（标题取自各自的 H1，改名自动跟随），点进去整页阅读：内链在章内切换、外链走 `openOutsideLink`、上一章/下一章、非中文界面只加一句「正文目前只有中文」而不是机翻。没有重做 Ponder 那套动画——正文就是文本。门禁：`tsc` 0；`test/unit/utils` + `test/unit/settings` 17 条新用例（解析器 10 + 内容完整性 4 + 全部 8 篇真实文章渲染 3）；`test/unit/{i18n,settings}` 26 文件 / 299 用例全过；dedicatus 新问题 0（基线 38）；`check-offline` 0。

> 2026-11-27 傍晚（五十七次重排，`main` = `5823d7195`）：**M3-22「组件与权重自备化」七刀全部落地并入 main**（merge `d2697f86f`，29 文件 +1,603/−31）。主进程多了 `electron/components/`（verify / catalog / paths / install / download / host）：用户目录 `<userData>/components/models` 优先、安装包 `resources/models` 兜底，分析进程与 GPU 权重共用这一处解析；设置「高级 → 外部组件」页给每个权重真实状态（就绪 / 缺失 / 校验失败）、下载（只按 manifest 的镜像顺序、按字节数与 sha256 校验后才落地、带进度）、导入（对话框在主进程弹，渲染层只传 id）、打开目录；mpv 单列一行（探测 + 指定路径，复用 HiFi 的 `hifi:*` 通道）。打包不再随包 `beat_this`/`htdemucs` 两个权重（省 133 MB），`models/README.txt` 与三份文档改成「自备」。**ffmpeg 不接**：本 build 里 `folia-mods:ffmpeg-status` 没有 handler、也没有任何代码 spawn 它，给没有消费者的功能加设置行只会让人装个用不上的东西——理由记在 [plans/optional-assets.md](plans/optional-assets.md) §八。aborted 说明：`components-download-progress` 是 push-only 通道，登记表只收 `ipcMain.handle/on`，误登记会让 D605 报「已不存在的通道」，已在 `5823d7195` 修掉。

> 2026-11-27 下午（五十六次重排，`main` = `cc30945ac`）：**M3-24「歌词工作台」五刀落地并合入 main**。工作台把散在八处的歌词能力收进一块浮层（`useLyricsWorkspaceStore` + 浮层 `lyrics-workspace` + `FloatingPanelFrame` 860×620 + 五区 rail），草稿进缓存（`lyrics_draft_v1_<songId>`，7 天 / 200 条 / 512 KB，清全部缓存也不会被带走），生成不再直接写库——**两处面板行、内容区、批量都统一成「生成 → 草稿 → 接受/丢弃」**；接受前给 `+N −N ~N` 的 diff 确认，`source:"asr"` 变成可见的「机器识别」角标；时间区能拖动行起点（夹在上一行与行末 −100 ms 之间，行序永不倒转）；入口三处：命令面板（`lyrics-open` + 五个深链）、胶囊槽位（动作 19→20）、播放页面板。门禁：`tsc` 0；全量 `test/unit` **846 文件 / 10,117 用例通过**（1 expected fail、22 跳过）；dedicatus 新问题 0（基线 38）。偏差与边界：批量听写仍是「生成完即接受」（计划里的批量语义）；逐字生成不标机器角标（`isWordByWord` 但文本是人给的）；工作台不抢播放页面板的 `onUpdateLocalLyrics`，走自己的 store + service。

> 2026-11-27 中午（五十五次重排，`main` = `54964d7ee`）：**立 M3-24「歌词工作台」，四件架构事一次拍板**。现状是歌词能力散在八处（分词编辑、歌词文件、单曲/全局偏移、时间轴、过滤规则弹窗、18 宫格样式、逐字与听写两行、设置里的批量），没有「我看见这首歌的歌词、知道它从哪来、能改、能听、能交出去」的单点。工作台照抄音频处理的形状：`useLyricsWorkspaceStore`（`open` + `section`）+ 浮层 `lyrics-workspace` + `FloatingPanelFrame` 860×620 + rail + body，按意图分五区（来源 / 内容 / 时间 / 样式 / 输出）。**拍板**：①草稿进 Dexie cache（与 analysis 缓存同层，关窗能续）；②样式区只放跳转，不重做一套 UI；③允许在工作台里直接编辑歌词文本，写库前给 diff；④`source:"asr"` 变成用户可见的「机器识别」角标。切片 D1–D5（草稿机制 1–1.5 / 骨架 1.5–2 / 内容审核 1.5–2 / 时间 2–2.5 / 批量与模型 0.5–1），合计 **6.5–9 天**，D5 依赖 M3-22 的组件页。详见 [plans/lyrics-workspace.md](plans/lyrics-workspace.md)。

> 2026-11-27（五十四次重排，`main` = `d30c60ff0`）：**M3-23「没有歌词的歌：听写出一份」四刀落地并合入 main**。T1 分析进程的 `transcribe` 任务（`electron/analysis/transcribe.cjs`：25 s 窗 + 1 s 重叠、最长公共前后缀去重、`speechLike` 按「不同汉字 ≥2 或真英文词」挡掉纯音乐的「嗯」、SenseVoice 4 线程 / Qwen3 8 线程、两个模型共用一条 `kind` 目录）；T2 渲染侧（`asrLyrics.ts` 断行 + 单调化、`lyricsTranscribe.ts` IPC、`vocalSamples.ts` 与 `generatedLyrics.ts` 抽出来给逐字歌词复用、`asrLyricsRun.ts` 九种失败码）；T3 「歌曲信息」页的「歌词草稿（听写）」行；T4 设置 → 歌词页的批量开关（默认关、选歌单、串行、可取消、跳过已有歌词并报数）。`FoliaLyricDocumentSource` 加 `'asr'`；模型走 M3-22 组件页（`asr_sensevoice` 226 MB / `asr_qwen3` 937 MB，都不随包）。**两处偏差**：结果照 M3-04 的口径写进曲库记录（`localLyricsContent`，不写用户目录侧车，用户已拍板按 A）；locale 的 `options` 命名空间用扁平键。门禁：`tsc` 0；全量 `test/unit` **843 文件 / 10,082 用例通过**（1 expected fail、22 跳过）；dedicatus 新问题 0（基线 38）。剩：真机抽验（缺一份 `models/asr-sensevoice` 的机器要先把模型放到位）、粤语/说唱召回偏低的诚实文案、SenseVoice 权重许可待核实。

> 2026-11-27 早晨（五十三次重排）：**M3-23 的 Qwen3-ASR 二轮探针做完，选型从「单 SenseVoice」改成「SenseVoice 默认 + Qwen3-ASR 0.6B 可选」**。关键发现是**不需要任何 FFI/Python**：`sherpa-onnx-node@2.0.3` 的原生 addon 其实已支持 `modelConfig.qwen3Asr`（JS 类型没写；传假路径会报 `offline-qwen3-asr-model-config.cc` 的逐项校验、传真模型直接转写），所以它和 SenseVoice 走同一条 utilityProcess、同一个 `kind` 模型目录。CPU int8 实测（8 线程）：首载 3.3 s、峰值 RSS ~3.0 GB、4 分钟歌 27–29 s；质量上 0.6B CPU int8 与 GPU BF16 基本同级，且真歌整体优于 SenseVoice——流星雨 92/92/91、洋葱 91/88/**95**（SenseVoice 68%）、英文 75/84/72（SenseVoice 56%）、粤语行恢复 3%→21%、四首纯音乐 0 字符不乱编；1.7B 在歌曲上不优于 0.6B、显存翻倍，不推荐。代价：模型解压 937 MB、RSS 3 GB，因此**只作为组件页里的可选高质量模型**，默认仍是 SenseVoice（158 MB / RSS 370 MB / 4 分钟 6–10 s）。M3-23 预算 2.5–3.5 → **3–4 天**（两套模型 + kind 描述符）；M3-22 组件页新增「ASR 模型可插拔」。详见 plans/m3-23-asr-probe.md §十二。

> 2026-11-26 夜（五十二次重排）：**M3-23 的探针做完了，选型定 SenseVoice**。真实歌曲 8 首（3 首中文/粤语 + 1 首英文 + 4 首纯音乐）实测：中文流行 `recall` 82–89%、`lineRate` 69–94%；英文 59%；粤语只有 55%/3%（首版只承诺中文普通话 + 英文）；纯音乐只输出「嗯」不编词。4 分钟歌 6–10 s、峰值 357–371 MB。**不要 LID、不要双模型**：SenseVoice 的 `lang` 字段恒为 `<|yue|>`（坏），但中英都转成正确的文字，语言用汉字占比判；Whisper base 英文略好（65%）但中文只有 54–67%，不值 198 MB；Paraformer 真实歌曲召回 30–60% 且长音频会抛 onnxruntime `Reshape` 空结果，否决。**必须 25–30 s 分块**（Whisper 30 s 硬上限、SenseVoice 整段 250 s WER 25.4%、Paraformer 崩）。详见 plans/m3-23-asr-probe.md；M3-23 预算 3–4 → **2.5–3.5 天**；许可（SenseVoice 权重）待核实，是写代码前唯一阻塞项。


> 2026-11-26 深夜（五十一次重排，`main` = `48b7164fc`）：**M3-04 逐字歌词四刀落地**（目录形模型 + analysis worker 的 align 任务 + 整轨 vocals→按行对齐→`.fia` + 面板/设置两处入口），合并后在 main 实测 `tsc` 0、`test/unit` 841 文件 10,051 用例通过、dedicatus 0；两处偏差入档（不写侧车、写曲库记录；权重自备），剩中文标定、真人抽验、UI 开窗与打包冒烟。
> 2026-11-26 夜（五十次重排）：**立 M3-23「无歌词听写」**。复用 M3-04 的 sherpa runtime 与对齐器，`htdemucs` 出人声 → 语言识别分流（中文 Paraformer/SenseVoice、其余 Whisper base）→ 对齐 → `.fia`（`source:"asr"`）；手动触发、默认关、永不覆盖。双模型体积约 145 MB + 200–300 MB + 分语种识别 ~20 MB，比单 Whisper small（~470 MB）更适合「中文为主、英文兜底」；M3-22 组件页同步计划「按语言装模型」。
> 2026-11-26 深夜（四十九次重排，`main` = `bcd0c84e7`）：**M3-07 歌词搜索合入 main**（分支四笔 + L3，`tsc` 0、library+i18n 106 文件 1,005 用例、dedicatus 0）；**M3-04 第一刀落库**（`6c6f5dcec`：sherpa-onnx-node 2.0.3 + `dev/align/align-cli.mjs`，英 250 s / 806 词 / 覆盖 99.7% / 对齐 5.8 s，中 14 s / 48 字 / 覆盖 94.8%）；用户拍板「外部件全部用户自备」，立 **M3-22** 并落 [plans/optional-assets.md](plans/optional-assets.md)（12 项盘点、三种获取方式、组件页 A1–A7、mpv 绿色版四条账）。
>
> 2026-11-15 重排。门禁基线是 `37e454b0`：`tsc` 0、9,353 用例绿、出网 0、边界 0/43、跟踪文件 3,621。上一版用 A/B/C 分段，和 `plans/system-integration.md` 自己的 B1–B4、`plans/karaoke.md` 的 K1–K4 撞号；这一版改成 `M<阶段>-<序号>`，一件事一个号，旧号只留在对照表里。
>
> 2026-11-15 二次重排：M1-02 已实现（`e48423b4`、`c79e8c1a`）；M3-02 拆成 H0–H4、M3-06 拆成随机 / 熟悉陌生 / 组歌单扩展 / 年鉴；排期见第五节，探索设计见 [plans/local-discover.md](plans/local-discover.md)。
>
> 2026-11-15 晚：**M1-09 取消**——探索墙按用户决定保留，不再删 `useExploreWall` 一整套；新增 **M1-10 死模块清理**（设计师盘点的 9 个未引用模块，复核后删 8 留 1）；M3-06a 不再依赖 M1-09，开工前先拍板「复用现有 explore 墙」还是「新写 Lattice 数据源」。
>
> 2026-11-15 三次重排：新增 M2-08 搜索重构（真·全局搜索五字段、空格分词后台 AND、模式与排序、结果始终进 B 墙并可展开缝里的列表、按一级墙逐层 ESC）与 M3-07 歌词搜索；决定见 [plans/search.md](plans/search.md)。
>
> 2026-11-15 四次重排：新增歌单线 M2-09 死链复活、M2-10 固化、M3-08 智能歌单、M3-09 交换格式收尾。2026-11-16 定稿：M3-09 扩为「歌单备份与跨应用重建」（元数据 + 强指纹找回、灰行人工修正，不啃路径写法与私有格式），新增 M3-11 XSPF 读写；决策与事实见 [plans/playlists.md](plans/playlists.md) §八。
>
> 2026-11-15 收口：今日 89 个提交。M2-08 搜索已全部落地（`85dc8706` 起到 `d3e09b003`，旧搜索页已删）；M2-11 速记已合并（`c36f9d3b1`，104 文件 / −10,868 行）；M1-02 实现已完成（待 M1-07 验收）；M1-01 收口：组件 218/218，`test/ui` 29 spec / 98 条 93 过 + 5 条隔离；控制验收先复跑出 92 过 / 1 稳定失败（`playingSongLocator` 第 3 条，helper 不回视野），修掉后连续两轮 93 过 / 5 跳过 / 0 失败，已通过。M1-04 / M1-05 / M1-06 已交活：lint 真问题清零、Cache/封面回收、启动六条用例；控制复跑 `tsc` 0、单测 9,260 过、e2e 93/5/0（3 worker，6.0m）。基线改为 `30b950c40`（2026-11-15 22:49）。
>
> 2026-11-15 五次重排：**Ponder 交互教程整体退场**——按 G / 悬停 / 长按不再打开教程；设置 → 帮助页只保留静态「教程」框架，六类目录与当前真实功能对齐，正文后续以文字补。新增 **M2-12 移除 Ponder**（2–3 天）与 **M3-10 文字教程补充**（2–4 天）。范围与目录见 [plans/tutorials.md](plans/tutorials.md)。
>
> 2026-11-16 六次重排：**播放页浮层收敛**——应用内「正在播放卡片」退场，播放页只留一层胶囊；封面进播放键（用户拍板 1A：封面铺满 48px 圆 + 中心半透明播放/暂停），下一首预告 / 曲末最后 5 秒预告 / automix 过渡描边全部保留并搬进胶囊，快捷行由独立浮层改为胶囊内一行。OBS 浏览器源那张卡片保留（同一组件、同一套 mode/timeout/position）。新增 **M2-13**（4–5 天）。三块浮层的**功能入口全清单**、合并后的排版与四刀见 plans/player-chrome.md（已收口，内容见 git 历史）。
>
> 2026-11-16 收工（七次重排）：今日 **61 个提交**，528 文件 +8,325/−49,816，工作区干净。实际落点按事实记：**M1-08 三刀全落**（18 组死文件、217 个死导出、4 个依赖、`.github/`、`design/` 截图、六篇文档退役）；**M1-12 生产 CSP 与 `index.html` 清理**完成；**M2-12 移除 Ponder** 完成；**M2-01 动效基线收口**（三轮测量，两条否证、一条落地）；**M2-13 皮肤入库**（`75fb702b8`）+ 图标契约（`d10bf6b1e`），剩接线；**M2-09 前置刀**（删 `navidrome` port）已落（`50e948ec4`）；上游第三批 E1–E4 移植完成；门禁收成 `tools/gate.mjs`（每日门 / 全量门一个脚本、自起 dev server、日志边跑边落盘）；性能侧落地可视化帧预算、曲末倒计时挪出 App、切歌少渲染整棵 App，并给 `dev/perf/baseline/` 加了预检 / 两次对照 / 预算标注。**M3-02a 未开工**，历史库关键路径从 D2 起算。

> 2026-11-17 晨间对齐（八次重排）：11-16 收工后又落了 4 个提交——`9278f76e3` 面板四页注释收口（**M2-02 完成**）、`e440b3961` 删缝搜索被覆盖的一行方案 + 两处过期注释（**M2-03 完成**，300/380 宽实机量过）、`d11e29550` 修掉聚焦卡进 Lattice 的尺寸回归（**§4.12 关闭**，真因是那一帧墙倾斜 ~4°，bbox 被放大 6.7%）、`22cab1f3a` 列表页与搜索结果共用 `BravaisListHead`。测试侧把 6 条隔离处理到 1 条（两条 addToPlaylist 随功能缺失整份删，三条放回并通过，`libraryNavigation` 按「面板不开面包屑」的新语义改完），e2e 27 spec / 90 用例 / **89 过 / 1 跳过 / 0 失败**；另发现产品缺陷 **M2-17**（播放被顶掉被当成失败，点第 N 首播第 N+1 首）。
>
> 2026-11-17 午后（九次重排）：M2-13 接线六笔落完（`5439bdb8e`…`72577efad`），剩余工作是 UI 打磨与 12 条真机验收。命令面板复核后定 **B 档**收口，新增 **M2-18**（3–5 天）：面板同时承担「搜命令 / 就地编辑参数 / 整页设置」三种语义，于是外壳分三种、8 块设置项与设置页各有一个家、音量有两套提交路径；B 档把面板瘦回「搜索 → 跳转/执行」，连续值与设置项回原位。清单与三刀见 [plans/command-palette.md](plans/command-palette.md)。

> 2026-11-17 傍晚（十次重排）：第四形态 	imeline（歌词斜挂在时间轴上、210px 宽板）正在打磨。它的判定散在 7 个布尔里，且 store 还没记住这个形态，所以字幕与卡片仍按 73px 让位；新增 **M2-19**（1.5–2.5 天）按 P0–P3 四刀收口（P0 0.5 h 可立即做），场景 × 形态的决策表与状态机契约见 [plans/capsule-states.md](plans/capsule-states.md)。

> 2026-11-17 夜（十一次重排）：三块只读研究结论进 **§十一、待定信息**（未开工、未拆条目）——① Lattice 墙的位置/大小/顺序**没有算法**：顺序=队列顺序，位置=按块与槽位顺序取模发牌，大小=块模板（4 套 × 16 朝向），「第一首最大」其实是**当前曲被展开成 6×6**；给了队列视图 T1/T2/T3 三级方案与五层自由度表。② 卡片**没有**组件插槽，只有数据字段；给了「固定卡面库 / 新 tile kind / 看板当视图」三条路线，建议 A+C。③ 本地小 LLM 有现成地基（MNN `native/folia-mnn` + `aiText.ts` 的 OpenAI 兼容自定义端点），给了四档体积/速度表与 V0/V1/V2 三期。同轮在 §4.15 记下 **`rest` 形态的珠子**：进度条两端各一颗比播放珠更小的珠子，用队列上一曲/下一曲封面。

> 2026-11-17 收工（十二次重排）：今日 **51 个提交**。按事实收口：**M2-17 已修**（`47ac96aaf`，`PlayStartResult` 区分 `'ok' | 'superseded' | 'failed'`，被顶掉不再 `queue.next()`）；**M2-18 命令面板 B 档已落并入 main**（`223607756` 合入，命令 59→55、`surfaces/` 31→17 文件、删 605 行，偏差两条写在 plan §九）；**M2-19 的 P0/P1/P2 三刀已落**（`8af3768a2` store 认识 `timeline`、`3ee1e51b4` 抽出 `resolveCapsuleMode` + 全排列单测、`3a78a08c3` 手感数字 1 s / 20 s / 500 ms），只剩 P3 隐藏语义；**第四形态 `timeline` 本体已入库**（`39729a0c3`，`CapsuleLyrics` 411 行 + 时间轴 CSS）；**M2-13 的 `rest` 珠子已入库**（`614133d6b`，队列上一首/下一首封面各一颗更小的珠子）；上游第四批落地（TTML 行级时间 + **隐喻**样式）；歌词渲染两条性能修补（`b98c90bd3`/`ffc409211`）。**视觉套数从 17 变 18**（新增 `metaphor`），README / 帮助 / 性能预算里的「17 套」「23 套」已同步改 18 / 24。
>
> 2026-11-18 十三次重排：用户问「iOS 与原生鸿蒙之所以流畅，很大程度上是因为动画机制，有没有可借鉴的」。只读复盘后新增动画机制线 **M2-20–M2-25**（7.5–10.5 天），诊断与六刀见 [plans/motion-continuity.md](plans/motion-continuity.md)：**20 帧的归属**（241Hz 屏上 964 次 rAF/秒空转，接 `paused`，0.5 天）、**21 按下即反馈**（幕布从 commit 挪到 `pointerdown` 的 WAAPI，主线程阻塞时合成器照走，1 天）、**22 中断即接手**（pan 速度归零与翻牌 `cancel` 瞬跳改成从当前值/速度续，1.5 天）、**23 手势即进度**（只做「进集合页」一条交互式转场，2–3 天，待拍板）、**24 首帧预取**（实验刀：先加 trace 确认那 50ms 是提交还是栅格化，1.5 天）、**25 词汇表与可暂停时间轴**（1 天）。已否证的三条（阴影分波 / 哑光玻璃 / overscan 160）不再排队。待拍板三件见 plan §八。

> 2026-11-18 合并日（十四次重排）：5 条并行分支全部并入 `main`（15 个提交含 5 个 merge，`561b83b18..main` = 61 文件 +2,642/−96）：动画机制线 **M2-20 / M2-21 / M2-22 三刀落地**（`dabc3215f`）、HiFi 独占 seek 后**立刻回还原生输出**并加退避（`f3fffe0f9`）、**端点建不出来时重启系统音频服务**（`5732a2e1a`）、**徽标定宽 + 八枚字形**（`193fb0312`，含替兄弟收的 `48a853844`）、**独占 ⇄ 共享响度对齐**（`c4fe0fce5`）。合并后补齐 `jsdom` 声明（`fac5e65a5`：65 个单测文件此前靠 M0 残留跑，干净安装会静默不跑）与 6 份未跟踪单测（`5968287a0`）。5 个 worktree 与分支、临时 merge worktree 已清；**e2e 未在合并后复跑**。
>
> 2026-11-18 夜间（十五次重排，`main` = `27d9b611d`）：兄弟全部停手后由控制侧亲自合并且不再询问。① **P0 热修** `43b4636a3`——合并进来的「端点建不出来就自动重启音频服务」会在每首歌起播前弹一次 UAC（`Start-Process -Verb RunAs`），且 Web 回落时 `replayOnPlaySong` 传了空队列 `[]`（`useQueue.play` 的 `nextQueue ?? queue` 因此把用户队列换成单曲）、只换引擎不写回 `playbackRoute`（可视化桥继续读 mpv 外挂时钟）⇒ 队列被清、进度与歌词冻结。改成「端点坏了标记整会话降级 + 手动重启才解封」、传 `undefined`、回落前先取位置再 `leaveHifiRoute('…')`。② `feat/release-data` 并入（`d92b5f439`）：**M2-10 歌单固化完成**（`218f78709`，Dexie `version(1.2)` + `local_playlists: 'id, kind, updatedAt'`、`kind: 'manual' | 'favorite'`、旧缓存键一次性迁移 `ensureLocalPlaylistsMigrated`、写盘失败抛 `PlaylistStorageError`）、播放页两页共用外层、翻页不重建 visualizer 宿主。③ `fix/format-boundary` 并入（`27d9b611d`，只冲突 i18n 四语、取并集）：`src/services/formatSupport.ts` 统一音频格式清单、`resolvePlaybackRoute` 给 `needsHifi` 结构化原因、播放失败时提示「这种格式需要 HiFi 引擎」并给一键重试。④ 干净环境复跑门禁全绿（数字见基线表），`release/`、`dist/`、`test-results/`、仓库 `.tmp/` 已清，只剩 `main` 一个分支、一个 worktree。**教训**：删兄弟的 worktree 前先看 `node_modules` 是否指向主仓库的 junction——`Remove-Item -Recurse` 会跟进去，把主仓库 node_modules 一起清空（两次事故都这么来的）。

> 2026-11-18 深夜（十六次重排，`main` = `f239e7e0f`）：F5 验收报的三件 UI 修完。① **启动屏**：透明播放背景的主窗口原来传 `splash=0`，整块遮罩被摘掉，启动时看不到 F；改成 `splash=bare`——遮罩保留、底透明、只画色块，壁纸窗口仍然整个不画（它沉在桌面层）。② **HiFi 徽标**：新皮肤把「HiFi」那截文字丢了只剩 `48k/32f`，读不出这是 HiFi 路线；补回定宽小字（104 → 136，形状仍不跳），完整判决仍在 `title`/`aria-label`。③ **缝**：歌单与虚拟「全部歌曲」这类根级页面没有上一级也画面包屑与「过滤当前页」；新增 `BravaisSeamCollection.rootLevel`，文件夹 / 歌单 / 喜欢 / 全部歌曲统一成同一范式（顶上只留一颗 home 回曲库，面包屑与过滤字段都撤掉），路径型标题规则仍只给文件夹。门禁：`tsc` 0、单测 768 文件 / 9,383 过 / 8 跳过、组件 191 条（2 条并行假红，`--workers=1` 复跑 9/9 过）、dedicatus 0/42、出网 0。

> 2026-11-18 深夜二次收工（十七次重排，`main` = `e87722ece`）：胶囊那排槽位重构，四笔合计 **93 文件 +1,749 / −6,699**（以删为主）。① `8e667814a` 先做只读侦察，出三份计划：plans/capsule-slot-bar.md（已收口，内容见 git 历史）（现状与待拍板）、programmer 任务书（已收口，见 git 历史）、designer 任务书（已收口，见 git 历史）。② `d3bd38383`（87 文件 +1,102 / −6,690）把胶囊右侧「2 个自定义槽位 + 程序按频次挑的自动快捷行（≤6）」改成**六个都可换的槽位**（新键 `player_control_slots_v2`，动作集合追加 `subtitles` / `visualizer`），自动挑选整份退役；同时删掉首页墙工具面板、队列浮岛、队列拖拽排序与播放页面板的齿轮，`WallToolsButton` 只留一颗 ⌘，面板独有功能改走命令面板六条新命令（`panel-open` / `player-transparent-background-toggle` / `animation-intensity-cycle` / `wall-look-cycle` / `wall-poster-tint-toggle` / `wall-lights-toggle`）。③ `e87722ece`（26 文件 +341 / −45）把歌名右侧两颗（默认喜爱 / 歌词时间轴）找回来，与六格**各存一份**（`player_control_title_slots_v1`），并补上 `d3bd38383` 漏注册的 `wallCommands`。④ `9445d3e22` HiFi 小牌子 104 → 108 px。门禁：全量门只跑一遍（673 s）——typecheck 0、unit **766 文件 / 9,355 通过 / 8 跳过**、dedicatus 0/42、offline 0、component **169 全绿**、e2e **86 用例 / 85 过 / 1 跳过**、build 绿、lint exit 0（存量 691 条 report）；codemap 首跑红（一条已删探针的条目），重生成后绿。测试数量下降全部来自删测试与改写用例，已逐条核对。收尾缺口见新增 **M2-26**（标题两颗的右键写错存档、设置页文案与孤儿开关、死 i18n/CSS/抑制记录、槽位单测缺失）。

> 2026-11-19（十八次重排，`main` = `e9c6c84ef`）：今日 **36 个提交、108 文件 +6,851 / −2,278**，两条并行线。
> ① **HiFi**：独占拖进度条卡顿的真凶是我们自己的「跳转后回独占」——删 re-arm、改 `ao-reload`（`7c5194e67`），
> 首轮 under-run 风暴只重建不降级（`a03aae27c`）；用户拍板 **M3-12 提前**到 M3 首位（`30ccb7da1`）。
> 信号徽标重做成「HiFi 字标 + 上下两行数字」（`db601bd35`/`f4cb9a951`），并挂进四个胶囊形态（`3ccda67e1`/`193a9d4e9`）；
> 独占回退的可见性六项（快照标记、一次通知、DoP 联动、占用重试、设置「本次会话」行、文案与 tooltip）见 `1d1e8eb0a`/`2b119768f`/`e9c6c84ef`。
> ② **播放历史 M3-02 的 H0–H4 全部收口**：表结构 `0b9876b08`（Dexie **1.3**：`play_events` 3 年明细 + `play_daily` 永久按天，`local_music` 六列）→
> 写入器 `3a4256c8e`（三分辨率同一事务）→ 查询层 `acf5350ba` → dashboard `127aa0234` 加榜单 `d7bd339fa` → 旧读法退场 `9cce01d2f` + 存储页明细行 `363039610`；
> 并加 **Dexie 1.4** 的 `local_music_tombstones`（`adb8607d8` 文件移动认回原行、`c7bc43fa2` 删除后回来的文件认领旧 id，保留 180 天 / 上限 2000）。
> 顺带修掉两处真问题：explore 墙从来没拿到 `ownSections`（离线版永久空页）、`historyBackfill` 的泛型调用让 D507 扫描器看不见 `folia_recent_plays`。
> 同日 **M2-26 六处收尾清零**（`fbcb129f3` + `1745594d9` + `test/unit/playerControlSlots/` 三份），动效词汇表收成 `src/motion/tokens.ts` + `timeline.ts`（`051e4f54f`/`7547ed755`）。
> 门禁（盘点时实测，`main` = `b6f787038`）：`tsc` 0 错、单测 **780 文件 / 9,460 通过 / 8 跳过（约 49 s）**、
> `dedicatus` 新问题 0 条（基线内 42）、e2e **85 通过 / 1 跳过 / 0 失败（4.7 min，3 worker）**。
> 盘点发现两处「测试没跟上产品」并当场修掉（`b6f787038`）：面板多了历史页签后 Tab 循环还断言三格；
> 「全部歌曲」的 `--play` 过滤用例假定 Esc 一下就能退出播放页（现在是阶梯，3 worker 下偶发失败），改成按到墙回来为止。
>
> 2026-11-19 午后（十九次重排，`main` = `e2af5d27e`）：兄弟补了两笔（`a915158aa` 不可用的命令置灰并说明原因、`e2af5d27e` 分轨三个上手入口），命令面板随之进入 C 档。只读盘点结论：**激活入口有 8 个**（Ctrl/Cmd+K、播放页点胶囊、槽位栏 ⌘ 键、墙工具、面板滑轨、过滤面 `s`、4 条 `openHotkey`、程序内 `openCommandPaletteCommand`），**反引号从来没绑**；注册量约 **125 条**命令里有 **35 条是设置开关**、8 块 surface 里 **2 块是对话框/编辑器级别**（歌词导出 380 行、歌词分段 566 行），另有 **7 条假命令**、**2 处文案缺陷**。新增 **M2-27 命令面板 C 档**（3.5–5.5 天，三刀；美工 1–1.5 天并行），把面板真做成「键盘能完成绝大多数事」的那一层；决定与判定表见 §4.20，任务书见同节末尾。
>
>
> 2026-11-19 晚（二十一次重排）：用户报「F5 起的开发实例要 5–10 s」。只读排查结论：慢不在主进程，全部在渲染层三段——首帧前约 5 MB 关键 JS（`bootstrap` 3,330 KB + `config` 1,666 KB）的解析执行、首帧后对曲库的两次全表读（`useLocalLibrary` 与 `useSessionRestoreController` 各调一次 `getLocalSongs`）、封面预热与孤儿扫描抢 IO。**口径定为绿色版**（F5 只作对照，当前 `release/` 未构建）。新增 **M1-13 启动性能（绿色版口径）**（四条改法：曲库单飞 + 会话级初始化缓存 / 迁移版本门 / 首屏轻投影 / i18n 按需；前三条当晚已落 `7ad56d4ca`），成本拆解、绿色版特有成本、测量协议与验收见 §4.22。

> 2026-11-19 收工（二十次重排，`main` = `44c6580d6`）：今日 **80 个提交**、175 文件 +8,024/−3,767（跟踪文件 3,430、`src` 2,100 个文件，单分支单 worktree）。四条线收口：
**①音质基线冻结**——独占输出的 re-arm 折腾收尾（换歌等新流 `audio-out-params` 到达后才回独占、永不从暂停钩子回、端点音量不再折进 mpv），经验写进 [plans/hifi-baseline.md](plans/hifi-baseline.md) + `AGENTS.md` 禁改区第二节 + 契约 **C-14**；
**②播放历史 M3-02 H0–H4 全部落地**（Dexie 1.4、墓碑保留 180 天 / 上限 2000）；
**③命令面板 C 档完成**（`design/palette-c` 合入 `7c9faa791`：删 8 条假命令、开关命令 28→8、4 块 surface 搬出面板、入口 8→5、反引号成为第二入口；`49fe12724` 补门禁对齐）；
**④信号徽标重做**（一枚印记 + 两行定长参数，胶囊四形态都画，金/铜分档）。另：M2-25 动效词汇表、M2-26 六处收尾、上一首行为改为「默认上一首」+ 设置开关。门禁 10 门 0 红（12 分钟）。

> 2026-11-20 上午（二十二次重排，`main` = `ff0ae1e4e`，工作分支 `feat/fix-dom-leak`）：用户定「优化慢慢来，先完善功能」。
> ① **测试兄弟这一夜到今早**：M1-11 的 A/D 两刀落（`54f060eb4` 数据目录每 60 s 采样器；`edf9a587b` 上一首判定收成纯函数 + 四组合用例），
> 性能工装修五处（`9eb664260` 墙按当前展示驱动、`c0043942f` 播放页去掉盒子与封面 `<img>`、`bbc67be62`/`39d74c661` 歌曲区与内存区跟墙收敛、`d80a04092` GPU 计数器读不到记为未知而不是致命），
> 顺手把 lint 真修起来（`d9f0e1707` `--dry-run` 变只读、`2371dfc5f` 自动修 645 条排版，只剩冻结的 hifi 文件不碰）。
> 第一份整机基线（laptop，100 分钟）已出：空闲 835 MB、播放 850 MB、帧时 p95 32.6 ms、冷启动 1 213 ms、**每轮换页 +2 040 个 DOM 节点**。
> ② **DOM 泄漏定案**：不是 Blink，是 `useBravaisFrame.ts:72-74` 的手写 ref 缓存（`writtenRef.current.trackNode` 等）被 chrome action 闭包经玩家页 props 攥住、卸载不置空；
> 探针 `dev/perf/app/probe-nodes.mjs` 与根因写进 `dc3f700df`/`18b44d1b3`（分支），程序员已在修。
> ③ **预算改口径**：空闲目标由 400 MB 改为 **≤600 MB 且不自行增长**（`f8eeb8e76`）。
> ④ 门禁：测试兄弟全量门 `--clean` 十门全绿（unit **9,472 通过 / 22 跳过**、component 163、e2e 83、lint 新问题 863、基线内 0 条）。

>
> 2026-11-20 傍晚（二十七次重排，`main` = `6d9fc6d15`）：**历史看板 V0+V1 前段合入**——`feat/history-board` 两笔（`54baa9fce` 数据层：`historyCollections.ts` 283 行 + `loadHistoryBoard.ts` 99 行 + 160 行单测；`0ea30c1d5` 看板组件：`BoardPoster.tsx`、`HistoryDoorCard.tsx`、`historyBoard.css`、`useHistoryBoard.ts`、`historyWindow.ts`、`useHistoryBoardSettingsStore.ts`），14 文件 +978。门禁：tsc 0、`test/unit/library/history|stores|i18n` 29 文件 292 通过、dedicatus 新问题 0（基线内 38）。**尚未接线**：`App` 与 Bravais 集合注册都没引用这批文件，`grep` 只在目录内部自引用 ⇒ 下一步是把集合注册进 Bravais 层（V1 收尾）而不是再造数据。
> 2026-11-20 傍晚二（二十八次重排，`main` = `6bdb85689`）：**历史看板数据层搬出 suite**——`0bcb5d9d7` 把 `historyCollections.ts`/`loadHistoryBoard.ts` 移到 `src/services/history/`（`historyBoard.ts`/`historyBoardLoader.ts`），因为 `test/unit/library/layerBoundaries.test.ts` 禁止 suite 外的代码 import suite，而首页集合解析（`localHomeModel.ts:90-101`）在 core；展示面（`BoardPoster`/`HistoryDoorCard`/`useHistoryBoard`）留在 suite 并向 services 取值。纯搬运、零行为变化（git 认成 rename，`+14/−14`）。门禁：tsc 0、`test/unit/services/historyBoard|layerBoundaries|stores|i18n` 305 通过、dedicatus 0/38。**仍未接线**：`localHomeModel` 里还没有 history-board 的虚拟 folder 条目、Bravais 渲染没有 history 分支，所以应用里仍看不到看板。
> 2026-11-20 午后（二十六次重排，`main` = `6180eeec2`，M2-29 合并点 `31e84268c`）：**M2-29 命令面板 D 档（菜单化）合入**——`feat/palette-d` 以 `e7f6d4728` 为合并对象、11 个提交，`git merge --no-ff` 成 `31e84268c`；diffstat **32 文件 +662/−5784**（其中删 `src/i18n/locales/vi.ts` 5,318 行，剔除后约 +662/−466）。分支 tip 当时另有 `54baa9fce`/`0ea30c1d5` 两笔历史看板代码提交（属 M2-30 线），**未并入** main，留给看板那条分支。
> **落地形态**：根层第一屏 = 3 个固定槽位（`command-palette-pinned-row`）+ 7 个一级菜单（前往 / 播放与队列 / 喜爱与歌单 / 外观与视图 / 歌词与可视化 / 音频输出 / 设置与工具）+ 1 条最近使用（`command-palette-recent-row`）+ 2 行页脚（`command-palette-all-commands` / `command-palette-settings`）；二级打字过滤本层、根层打字走全局搜索，↑↓/Enter/Esc/Home/End 齐；`PALETTE_MENU_PICKS` 48 条显式 + 18 条前缀规则兜底 `tools`，`paletteMenus.test.ts` 五条不变量（七菜单顺序、每菜单 ≥1、注册命令恰好各出现一次、深度 2、前缀路由）全绿。
> **删掉的**：`executeModeSurface`、`queueSurface` 两套连同 view 四文件删净（execute-mode 命令一并退场，`:` 这个面板内入口消失）；面板内 surface 3 块 → 1 块 inline（`pickerSurface` 未按计划提升为独立对话框，commit `b73d906b5` 自认这一刀没退场，记在验收清单）；`filterViewSurface` 的 inline 按计划保留。面板内假命令这一档 **0 条**（C 档已清 8 条）；激活入口维持 C 档的 5 个。存储键仍是 `command_palette_pinned_commands_v1`（未升 v2、无迁移）与 `command_palette_recent_functional_v1`（最近使用 10→1 条），两者都已在 `dev/dedicatus/storageKeys.mjs` 登记；任务书写的 v2 迁移与 `command_palette_recent_v1` 键名**没有实现**，留作后续。
> **审计修的两处（main 上追加）**：`a96a5a60a` 修 D 档真回归——根层空输入时 `showMenuList=true` 把 pinned 行吞进 `null` 分支，三槽位在真实面板里根本不可见（UI e2e `commandPaletteSizing.spec.ts` 会红），把 pinned 块提到根层渲染、按 commit 承诺补上「1 条最近使用」行（新增 `recentCommandIds` 贯通 `useCommandPalette` → `App` → 面板，三语补 `commandPalette.recentCommands`）；顺手 clamp 二级空列表的 −1 高亮、叶子不再显示已失效的 `executeShortcut` 提示。`6180eeec2` 清越南语残留：三语删死键 `settings-language-vi`/`appLanguageViVN`、`GeneralPage` 死分支、`vite-env` 的 `| 'vi'`、`index.css` 的 `:lang(vi)` 字体规则、`eslint-suppressions.json` 里已删文件的整块抑制、`electron/main.cjs` 整张 `vi:` 主进程文案表与四处 vi 分支（旧存量 `'vi'` 回落系统语言，不会 undefined）。
> **门禁（`main` = `6180eeec2`，只跑针对性门，未跑全量 e2e / `gate --full`，等可发布再补）**：`tsc --noEmit` **0 错**；`vitest run test/unit/command-palette test/unit/settings test/unit/i18n` **54 文件 / 618 用例全过**，加 `test/unit/electron` 复跑 **114 文件通过 / 1 跳过，1,453 通过 / 20 跳过**；`dedicatus` **新问题 0 条（error 0），基线内 38 条**。未跑：全量 unit/component/e2e、`gate --full`、离网与 boundary 门、UI e2e（pinned / 最近使用两条断言）。残留越南语：`build/afterPack.cjs`、`packaging/portable/electron-builder.json`、`package.json` 仍把 `vi` 列进 `electronLanguages`（vi.pak 仍打包）、`useObsSourceLanguage.ts` 的 `SUPPORTED` 仍含 vi、三份 locale 的 0.7.23 发布说明文案提到越南语（历史 changelog，保留）。
> 2026-11-20 中午（二十五次重排）：**M2-30 历史看板墙定稿**——历史不再留在侧栏里当九块小字，而是 Bravais 里多一个「海报 + 门卡墙」的集合视图。关键结论三条：①虚拟专辑不必造封面，专辑墙的「按单曲封面切片」马赛克分支直接吃 N 首歌的封面；②每个门卡都是一个可注册的合成集合（TOP10/30/100、艺人榜、专辑榜、最近收听），复用现有视图而不新写列表；③无限循环打破「一个条目在墙上只出现一次」的旧假设，所以 key 必须带轮次、高亮只认第一轮、虚拟集合不落盘。计划 [plans/history-board.md](plans/history-board.md)，估 6–7 天，排在 M2-29 与 M3-06a 之后。
> 2026-11-20 上午三（二十四次重排，`main` = `ff0ae1e4e`）：**A 数据安全收口**，`feat/data-safety` 合入（26 文件 +2,063/−67），随后删除 `feat/data-safety` 与 `feat/fix-dom-leak` 两条分支、工作区回到单分支单 worktree。落在这一支上的还有：DOM 泄漏真修（`b8548cc59` 把 `useBravaisFrame.ts:72-74` 的手写 seam 节点缓存在卸载时松开）、启动屏跟随应用主题（`4d8e85a46`）、首页「仪表盘」进中间栏并开播放面板历史页签（`8d7678fd`/`96b13765b`/`4dba6dfc2`/`73aa7f0c5`）、删掉没人画的首页开关组（`bb0145da7`）、只读探针 `dev/perf/app/probe-nodes.mjs`（1,216 行）。验收：`tsc --noEmit` 0、`test/unit/services/backupRoundtrip.test.ts` + `test/unit/settings` 20 文件 / 210 通过、`dedicatus` 新问题 0（基线内 42）。清理：删 `dist/` 27.4 MB、`dev-dist/`、`test-results/`、`.tmp/` 与根下三个 `.tmp-*.log`；保留 `.runtime/`、`node_modules/`、`models/`、`build/`、`design/`（116 MB 设计稿）、`claude-notes/perf/`（基线证据）。
> 2026-11-20 上午二（二十三次重排）：用户定执行顺序 **A → B → M3-06a**——A 数据安全（M2-07 存储页 + M3-03 备份 zip，约 3 天）→ B 收尾验收（M2-13 的 12 条真机验收 + M2-04 的 S1/S2，约 1.5 天）→ M3-06a 随机探索（约 2.5 天）。**K 歌（M3-05）暂缓**：先打磨已有的「人声分离 / 分轨调音台」；用户报「到现在还没找到入口在哪」，入口盘点后新增 **M2-28 分轨与人声分离的可发现性**（0.5–1 天）。
>
> 2026-11-20 上午三（二十四次重排）：命令面板 D 档（**M2-29 菜单化**）需求定稿——根层 = 7 个固定一级菜单（前往 / 播放与队列 / 喜爱与歌单 / 外观与视图 / 歌词与可视化 / 音频输出 / 设置与工具）+ **3 个自定义槽位**（只能钉二级命令）+ **1 条最近使用**；方向键上下、回车进入/执行、Esc 回一级再关闭；根层打字=全局搜索、二级打字=过滤本层；**面板内不再嵌任何 surface**，二级命令执行后打开各自的真实窗口；音量走 C 方案（默认 ±5% / 静音 / 满格 / 半格四条叶子，长按或再按一次弹胶囊浮动滑杆）。排期：A → B → M3-06a → **M2-29**（M2-28 并入其刀②）。
>
> 2026-11-21（二十九次重排，`main` = `a44810592`，盘点时刻 16:27）：今日 **65 个提交、98 文件 +5,516 / −1,526**，四条线。
> ① **历史看板 V4/V5（48 个提交）**：照片从「标题 + 骨架」变成真正的阅读海报——累计时长与听完数英雄行（`cc7ca7d3a`）、周总结（`1c7de86ac`）、终身三数（`7501edd92`）、
> 整年热力图替换趋势条（`bf0d77492`/`60be64c9e`，36 周）、格子点开看那天（`c5646d1a5`）、两枚钟面 + 轮播（`5e702002a`/`6cabf45ed`/`8a9a1923f`）、
> 「说出真实收听时段」（`da68bd83c`）、TOP5 变可翻转词云（`797da9f8c` + 物理/漂移/30 s 节奏 `14770b331`/`a410aac9c`/`a23f5c382`）、
> 右墙换成真专辑 / 艺人卡（`a8f075df3`）、面板历史页签只放一首（`b78d6f401`）；V4 口径 bug 已修——门卡改吃 `HistoryBoardSnapshot`（`historyDoorCards.ts:60`）、
> 「最近收听」回到 50 条（`historyBoard.ts:344`）。
> ② **窗口几何**（7 笔）：16:10 / 最小 1280×800、记住尺寸、最大化往返、`clampWindowBoundsToWorkArea()`、单一断点 1120、默认 1440×900。
> ③ **HiFi 起播**（2 笔）：`78e68f597` 启动时回收上一实例遗留的 mpv（`electron/hifi/mpvOrphan.cjs`）+ `idleExitMs` 300 s→45 s + 「设备被占用，正在重试」第一次就显示；`3d460721f` 记下「起播前的静默」与「退共享后拿回独占的刺啦」。
> ④ 入口与杂项：卡片角与列表行都能「喜爱 / 加入歌单」（`193727598`/`b9bc33258`/`bf66af4b9`）、面板任意视图可开（`a44810592`）、开发渲染错误覆盖层、日志毫秒时间戳、上游批次 7 记录。
> 门禁（盘点时实测，`main` = `a44810592`）：`tsc` 0 错；全量单测 **9,573 通过 / 22 跳过（3 红，全是登记没跟上）**——三条当场修掉（槽位动作 13→14、D605 补四条窗口 IPC、D507 补两个窗口键）后复跑 35 通过、`dedicatus` 新问题 0（基线内 38）。
> 刺啦未修（用户定调「不调音质了，等大问题再说」）：根因是退共享后再拿回独占必然断口，保守方案是「本次会话退过共享就不再自动拿回」。
>
> 2026-11-21 傍晚（三十次重排）：**喜爱度引擎与探索队列定稿**——用户否掉了「相似推荐」路线（单机单用户撑不起协同过滤），改为「行为打分 + 加权抽样 + 显式干预」。要点：①每首歌两条 0–100 分，`recent` 近期（半衰期 7/14/30/60 天可选）与 `history` 历史（缓慢遗忘的高水位，每天 −0.03、可关）；②证据线性加减（听完 +6 / 秒切 −8 / 收藏 +20 / 点赞 +10 / 点踩 −15），带单日 ±40 与会话帽；③衰减全部按天**懒计算**（读时按天数差算），不设定时任务，跨午夜也正确；④采样在内存里做、不额外写盘；⑤四种模式收敛成一个「探索比例」旋钮（熟悉 5% / 平衡 15% / 陌生 60% / 随机 100%），另有一根「口味基准：最近 ↔ 长期」只作用于熟悉模式；⑥手动点赞/点踩每日各 10 次、长按「不喜欢」扣历史并冷却 30 天、可撤销可重置。新增 **M3-13**（7–9 天，MVP 2–2.5 天），详见 [plans/taste-affinity.md](plans/taste-affinity.md)。
> 2026-11-21 收工（三十一次重排，`main` = `bb03fa2ff`，22:36）：今日 **103 个提交、190 文件 +10,848 / −2,739**（跟踪文件 3,510、`src` 2,144）。六条线。
> ① **历史看板 V4/V5 收口**：海报从「标题 + 骨架」变成真正的阅读海报（全年热力图 36 周、两枚钟面轮播、TOP5 可翻转词云、终身三数与周总结），右墙换成真专辑 / 艺人卡，门卡改吃 `HistoryBoardSnapshot`，「最近收听」回到 50 条；V4 的两个口径 bug 已修，用户 F5 验收通过（`a44810592` 起的 48 笔）。
> ② **歌词读取链路大修（今晚的主线）**：口径改为「数据库优先，『优先』只在内嵌标签与外挂 .lrc 之间，不再有在线来源」；`EMBEDDED_METADATA_VERSION` 9→11 让老行重读；「重构元数据」改成**强制重读**（不再靠版本号判断）；新增**播放时自愈**——标志位说有歌词、正文却是空时，当场从文件重读并写回（《听海》就是这么修回来的）；防擦保护上移到 `assignImportedSongsInTransaction`（`carryStoredLyricPayloads`）；新增只读审计脚本 `dev/audit/lyrics-coverage.mjs`（首次全库对比：1,585 行 / 1,544 两边都有 / 39 两边都无 / 1 正文被擦 / 1 文件解析失败）。根因是「首屏摘要被当整行写回擦掉正文」。
> ③ **喜爱度引擎 M3-13 定稿**：两条 0–100 分（近期 + 历史高水位）、线性证据、按天懒衰减、探索比例旋钮；文档 `plans/taste-affinity.md` 与 S1+S2 任务书已交，代码未开工。
> ④ **窗口几何**（7 笔）：16:10 + 最小 1280×800、记住自定义尺寸、最大化往返、`clampWindowBoundsToWorkArea()`、单一断点 1120、默认 1440×900。
> ⑤ **HiFi 起播静默**：启动时回收上一实例遗留的 mpv（`mpvOrphan.cjs`）、`idleExitMs` 300 s→45 s、「设备被占用，正在重试」第一次就显示。用户定调「音质不调了，等大问题再说」。
> ⑥ **开发环境**：dev 数据目录搬进仓库（`<repo>/data/dev`，一次性从 `%APPDATA%\Folia-dev` 迁移）、vite watcher 与 `check-offline` 忽略 `data/**`（否则 Cookies 被锁会 EBUSY 崩）、日志毫秒时间戳、上游批次 7 复核（0 取）。
> 门禁：`tsc --noEmit` **0 错**；全量单测 **9,576 通过 / 22 跳过**（盘点时刻；歌词链路改动后 `test/unit/lyrics` 47 文件 / 721 用例、`services` 侧 49 文件 / 733 用例均全过）；`dedicatus` 新问题 0（基线内 38）。全量 e2e 与 `gate --full` 未跑（按「等可发布再跑全套」）。
> 仍未动：M2-13 的十二条真机验收、M2-04 的 S1/S2、M3-13 S1–S2；`test/ui/app.screenshot.spec.ts:15` 仍是 `test.fixme`。
> 2026-11-26 夜间（四十八次重排，`main` 待合并）：**M3-07 歌词搜索全部落地**，分支 `feat/m3-07-lyrics-search` 四笔提交（`4c9d91ab3` 剥离/匹配/聚合纯函数 + worker、`dd5607de6` 开关进地址/store/查询、`33e36128e` worker 扫描 + 缝内第五颗开关、`41a85c799` 命中行 + 点击落到歌词行）。实现要点：剥 lrc/enhanced/qrc/yrc/krc/VTT/TTML 标签与时间戳；每 token 必须命中同一首某一行（AND），多 token 记 strong hit；只在「全部 / 单曲」范围生效（其它三档搜的是单一元数据字段）；结果按曲聚合、磁贴打「歌词命中」徽标、列表行显示命中行并高亮命中词；点击播放后落到首个命中行（HiFi 走自己的 pendingSeek，Web 端等 loadedmetadata 消费一次，5 s TTL）。门禁：`tsc` 0、搜索/bravais/i18n 相关 **1,001 用例通过**、dedicatus 新问题 0（基线 38）；全量里唯一红是他人 D507。同一轮把 M3-04 的选型定了：sherpa-onnx + MFA（见 plans/m3-04-align-probe.md），M3-04 预算按探针改为 **5–6.5 天**。
> 2026-11-26 傍晚（四十七次重排，`main` = `2565eb9f6`）：**M3-09 歌单备份与跨应用重建四刀落地**（EXTINF → 五层找回 → 未解析灰行 → 四组报告；真实 M3U 34 条里 30 命中、2 未命中、1 候选、1 重复），导入不再依赖对方软件的路径写法。同一轮：**M3-04 的三个拍板问题定了**——①放开依赖闸门（允许随包百 MB 级对齐模型，但运行时仍零出网）；②默认关，歌曲信息面板给单曲开关、设置页给「按歌单批量生成」；③结果写回 `.fia` 侧车（不覆盖用户 .lrc/.ttml）。强制对齐栈的可行性探针在跑，`M3-04b` 并入 `M3-04`。门禁：tsc 0；`test/unit` 9,976 通过 / 3 红（均他人并发：`hifiLocaleText` 因 `5a3b64775` 改文案、D605、D507，均与歌单无关）；dedicatus 新问题 0（基线 38）。

> 2026-11-26 午后（四十六次重排，`main` = `fe3c37cd2`）：**今日 29 提交 / 153 文件 +6,361 / −2,372**（26 实作 + 3 merge）。五条线：
> ① **探索页换成「七个歌单的阅读顺序」**——`src/services/discover/smartPlaylists.ts` 定义 mix / familiar / stranger / loved / unfinished / new / albums 七套 section 顺序，默认落「最喜爱的」（`DEFAULT_SMART_PLAYLIST_ID = 'loved'`），`useSmartPlaylistSettingsStore` 记 `smart_playlist_default`；长按歌单节点进页、探索墙退役、页面名胶囊、双菜单玻璃化、区域自带封面（`f37a4af2a`、`0f3e9a124`、`26b9fb05c`、`48309f82b`、`b0cabccb9`、`c09e27c2e`、`aec10b538`、`bca689758`）。⇒ **M3-06c 主体落地**，剩 P0 三操作与 P2。
> ② **远程窗整窗重构成迷你播放器（新增 M2-39，已完成）**：一张卡而不是一叠盘、玻璃队列、星标加歌单、可拖拽、Windows acrylic 第四背景、aura 透出桌面（`4b0f8d70e`、`08813630a`、`c292e7cfa`、`b0a0b336a`、`edc0ca340`、`7c6bd558d`）；剩真机验收（多显示器 / 高 DPI / 触屏）。
> ③ **库身份加「强指纹兜底」**（`f2b7fc665`，合并 `74d7fce9a`）：字节数完全相等 + 时长 ±200 ms 且双向唯一时认回原行，覆盖「改名/移动的同时也改了标签」；墓碑同款兜底（≤2,000 行内存匹配，不加索引、不做 Dexie 迁移）。边界：字节数变了（重打标签重写文件）不认。
> ④ **胶囊支持点赞/点踩两票**（`008c0d2b2`，槽位 8 格），并把标题右侧从 2 颗扩到 4 颗（8 + 4；存档 `player_control_title_slots_v2`，v1 只读补格），槽位间距统一 2 px（`899578608`）。投票走 M3-13 引擎的 `recordManualEvidence`，非本地曲目按钮自动禁用。
> ⑤ **接缝视觉统一**（`0f72df365`、`a440ab6fe`）与 **FLAC 标签优先级修正**（`fe3c37cd2`：Vorbis 注释胜过同目录 APE 标签）。
> 门禁：`tsc --noEmit` **0**；`test/unit` **9,910 通过 / 4 红**（三条是他人并行工作里的契约测试与一条库墙设置超时，均在 `main` 上独立复现、与本批无关）；`dedicatus` 新问题 0（基线内 38）。今日另有「背景切换不生效」用户反馈，只读排查 + 无头同构探针未能复现（面板 → store → 渲染层逐项生效），按「未复现」结案、未改产品代码。
> 2026-11-26（四十五次重排，`main` = `dd98ec3e4`）：**用户验收「真实听感完美」，M2 正式清零，M3 一次划掉八项**。听感验收覆盖 M3-18 的人工部分（未静音真机播放：seek 不再刺啦、暂停恢复无爆音、长播稳定），与 M3-15 的输出不中断合在一起确认；程序侧证据见 [plans/hifi-night-verify-report.md](plans/hifi-night-verify-report.md)——四臂对照（设备重开 10→0）、七场景 300 次回归矩阵（`exclusiveLost=0`）、20 分钟 + 5 分钟两条 soak、六种规格素材、35 段 PCM 逐字节一致、DSD/DoP 五项判据。⇒ **M3-15/16/17/18/19/20/21 关闭**；M3-14 的 S4 探针已完成、三个口味题保持现状；M3-06a 随机探索页一并关闭。**M2 剩余 0 天**（M2-13 / 19 / 23 / 24 四行本次划掉）。**M3 主线剩余约 22.5–30.75 天**：M3-01 0.5–0.75、M3-04 2–3、M3-06c 2.5、M3-06d 1.5、M3-07 2–3、M3-08 2–3、M3-09 4–5、M3-10 1–2、M3-11 1.5–2、M3-13 S6 1–1.5；**暂缓**：M3-05 K 歌 4.5–6.5、M3-12 sidecar 21–29（专家建议不启动，mpv 原生已覆盖主要问题）。下一步主推三选一：歌单线 / 歌词线 / 探索线收尾。
> 2026-11-26 早晨（四十四次重排，`main` = `dd98ec3e4`）：**上游第九批五笔已合入 `main` 并全量过门**——merge `dd98ec3e4`（五笔：`93516ac8e` 字面键名扫描 + 24 处修正、`64feb29b1` 进度条副歌刻度、`f83b12092` 首页只用有限墙、`ab852b02c` 莫奈歌名阴影、`d5dfe0bc9` 崩溃弹窗），46 文件 +729/−122；合并后 `tsc` 0、全量 **829 文件通过 / 1 跳过、9,891 用例通过 / 1 expected fail / 22 跳过**、dedicatus 新问题 0（基线 38）、offline 0 处。随后做了一轮只读审查（M3-21 阶段逻辑 + 两批合并内容 + 文档口径）：**P1 0 处**；P2 两处均为文档口径，已订正（本表「1,389/20」标注为子集、batch9 改为已合入）；P3 八处记入 [plans/hifi-night-verify-report.md](plans/hifi-night-verify-report.md) 第十二节（其中三条要动 `mpvSession.cjs`，按冻结规矩留到下次 `feat/hifi-*` 分支）。
> 2026-11-26 通宵（四十三次重排，`main` = `3cbf3b01d`）：**M3-16/17/19/20/21 的程序侧全部完成**，交付 [plans/hifi-night-verify-report.md](plans/hifi-night-verify-report.md)。五件事：① M3-16 回归矩阵七场景 300 次迭代（635 s）`exclusiveLost=0` / `aoRecreate=0` / `outputParamsLost=0`，唯一非零是跨采样率切歌必须新开 AudioClient（30 次）与无害对齐重试（15 次），同格式 gapless 不重建 AO；② M3-21 `SEEK_SETTLING` / `PAUSED` 阶段落地（`269dc3094`/`f9ab1ed9f`），190 次对照复跑新旧指标逐项持平、阶段在真实运行时出现（`SEEK_SETTLING`×30、`PAUSED`×90），但旧代码也未复现那个偶发残余 ⇒ 记为「已实现、未实盘证伪」；③ M3-17 六种 PCM 规格素材（`7ff54653d`）mpv 实测与声明一致、无尾垫、可确定性复现；④ M3-19 DSD/DoP 五项判据 PASS（`b83a2a694`/`d29f9b8fd`）：DoP 曲目 seek 仍走旧路径、PCM 轨不再被会话级 DoP 连坐；⑤ M3-20 bit-perfect 参数审计 30/30、PCM 35 段逐字节一致（`e95a5cad9`），回环录音本机不可用。合并后 `tsc` 0、`test/unit/electron`+`test/unit/hifi` 子集 1,389 过 / 20 跳过、dedicatus 新问题 0（全量读数见下一条 11-26 早晨条目）。人工听感与 USB DAC / 设备热切换留给用户（验收清单见报告第九节）。
> 2026-11-25 后半夜（四十二次重排，`main` = `bee56b853`）：**当前版本定为最新音质基线**，tag `hifi-ao-baseline-2026-11-25-night`（旧 tag `hifi-ao-baseline-2026-11-25` 保留回退）；`AGENTS.md` 与 `AI-CODE-CONTRACT.md` C-14 同步写入新基线、残余、以及「`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` ≠ 设备重开 ≠ 刺啦」的指标口径。专家对 M3-15 报告的逐项评估已落成 [plans/hifi-output-regression.md](plans/hifi-output-regression.md)：确定「输出生命周期优先保持连续性」为设计原则，新增六项工作 —— **M3-16** 输出连续性回归矩阵（七类状态竞争场景，2 天）、**M3-17** 多格式 PCM 回归（6 种采样率/位深，1.5 天）、**M3-18** 真实 DAC 未静音听感（Realtek + USB DAC，1 天）、**M3-19** DSD/DoP 独立验证（1–1.5 天）、**M3-20** bit-perfect 数值验证（参数审计 + PCM 导出比对 + 可选回环录音，1 天）、**M3-21** Seek→Pause 阶段建模（把 `SEEK_SETTLING` / `PAUSED` 纳入 under-run 安全网，1.5–2 天，行为变更需拍板）。顺序 16 → 17 → 20 → 18 → 19 → 21；合计约 8.5–10 天。明确不做：Rust sidecar、迁 BASS、重写输出层、为消刺啦再动重建时机。
> 2026-11-25 最深夜（四十一次重排，`main` = `3a8284a0c`）：**M3-15 的程序侧实验完成，报告落盘** —— [plans/hifi-stream-silence-report.md](plans/hifi-stream-silence-report.md)。四臂对照（A 旧代码+重建开 / B 旧代码+默认 / C 新+重建开+silence / D 新+只开 silence，各 10 次曲内拖动 + 5×暂停 5 s + 2×暂停 60 s）：A 每次拖都重开 WASAPI 设备（10/10，即那声刺啦）但保住独占；B 安静但每拖一次就掉共享（10/10），下一首才回；**C 设备重开 0、掉共享 0、under-run 0、10/10 保持 `exclusive / 44100 s16`、10 次都 `keptAlive`**；D 仍 10/10 掉共享 ⇒ **两条必须成对**。另有 20 分钟纯连播 soak（0 重开 / 0 掉共享 / 0 under-run，全程 `exclusive / wasapi / NORMAL_PLAYBACK`）与 5 分钟「每 30 s 拖一次」soak（10 个拖动窗口内 0 重开，唯一一次重开发生在首次初始化）；暂停期设备占用新旧一致（`audio-out-params` 仍在，silence 不多占设备）。残余：**「刚拖完立刻暂停」偶发掉共享（5 次中 1 次，原因 `under-run-storm`，不刺啦）**，属 M3-14 审计遗留的暂停阶段问题；素材只有 44.1k/s16 WAV，高码率 / DSD / USB DAC / 蓝牙留待用户试播。试播方法见报告第六节（设置 → 输出 →「定位时重建独占」开关做 A/B）。
> 2026-11-25 深夜（四十次重排，`main` = `8e7f2ee6a`）：**M3-15 实现落地并合并**（`feat/hifi-stream-silence` 3 提交：`buildMpvArgs` 默认加 `--audio-stream-silence=yes`、`streamSilence` 贯通设置/IPC/桥接/store、文档与回退开关；合并 `0f347739c` 后 `tsc` 0、unit 1,384 过 / 20 跳过、dedicatus 新问题 0）。M3-14 合并后做了一轮只读审计，抓到并修掉一个真回归（`8e7f2ee6a`）：**同格式无缝换曲时 mpv 不重发 `audio-out-params`，阶段会卡在 `TRACK_SWITCHING`、under-run 风暴安全网整首失效**；修法是 `startEntry` 记下「这一代由 gapless 起」，由 `playback-restart` 推进验证期（正常换歌仍等格式事件）。顺手把设置页「未知」从「共享输出」的措辞里拆出来（新键 `hifi.settings.sessionUnknown`）。审计的其余四条（S3 协调者未接线、四维取值域与合同不符、代次语义不足、归因丢失）都涉及输出时机或合同重定义，已记进 [plans/hifi-output-lifecycle.md](plans/hifi-output-lifecycle.md) 第十节，等真机验证后再开分支。真机盲听、≥50 次拖动与 2 小时长播**等用户通知**；验证脚本备好在 `.runtime/hifi-probe/stream-silence-verify.cjs`（支持 `FOLIA_PROBE_ROOT` 做 A/B、`--soak` 长播）。
> 2026-11-25 更晚（三十九次重排，`main` = `2c4905c1b`）：**M3-14 输出生命周期 S0–S3 落地并合并**（3 提交：代次与阶段、四维输出状态、`outputRecovery` 策略；合并后 `tsc` 0、unit 1,378 过 / 20 跳过、dedicatus 新问题 0）。同夜把专家 Experiment 1 用探针跑出决定性数据：**mpv 加 `--audio-stream-silence=yes`、且 seek 落地后不 `ao-reload`** ⇒ 0 掉共享、0 under-run、**WASAPI 设备 0 次重开**、259 ms 恢复并保持 44100/s16 独占；对照现状每次 seek 都要拆建一次设备（就是那声 250–430 ms 的刺啦）。据此新开 **M3-15（输出不中断）**，分支 `feat/hifi-stream-silence`，默认开启 + `streamSilence` 回退开关；真机盲听与长播验证等用户通知。
> 2026-11-25 深夜（三十八次重排，`main` = `36dde4bd8`）：**HiFi 输出生命周期（M3-14）立项**。第三轮 AO 实验收口：574 次真实定位全保持独占、0 under-run、断口 p50 262–394 ms（192k / 44.1k），seek 重建已够用；同时暴露两个结构问题——①换歌窗口里旧流收尾的 under-run 被误判成风暴（症状级热修：新歌 3 s 安静窗，4 歌轮换 6/12 → 12/12）；②设备被别的程序占用时快照仍报 `exclusive: true`（配置意图冒充事实），`exclusiveEstablished` 也只是推导值。外部评审建议重心从「重建输出」转向「输出生命周期管理」：采纳四维状态模型、降级作用域、有限重试协调者；把「完整五态机重写 mpv 链路」降级为「代次 + 阶段」，理由是该链路在 AGENTS 禁改区与契约 C-14 里，大改风险最高、收益最低。计划 [plans/hifi-output-lifecycle.md](plans/hifi-output-lifecycle.md) 定稿：S0–S4 共 4–4.5 天，先修换歌生命周期、再做 2 小时长播；Seek 核心、DoP、`--wasapi-exclusive-buffer` 一律冻结。同日另修掉四处「开关字段在链路上被丢弃」（`normalizeConfig` / spawn 期常量 / 桥接子集 / IPC 白名单）与「DoP 全局守卫连坐所有 PCM 歌」（`36dde4bd8` 改为按曲目判），并补 `[HiFi] seek keeps the old path (...)` 诊断行。
>
> **删除线 = 已完成或已取消，仅留追溯；没有划掉的部分才是仍要做的。**

## 零、基线

| 指标 | 值 |
|---|---|
| 当前 HEAD | `main` = `dd98ec3e4`（2026-11-26 07:20，工作区干净；`upstream/20261125-batch9` 已合并删除、两个验证 worktree 已断 junction 移除，只剩 `feat/hifi-ao-lifecycle` 这个旧检查点分支）。11-24 收工点 `a68a5767b`，11-24 音频工作台 `6173e21f7`，11-21 盘点点 `a44810592`，11-20 收工点 `6bdb85689` |
| 门禁基线 | 2026-11-16 收工全量门（`tools/gate.mjs`）：**10 步 / 10 分钟，9 绿 1 红**——typecheck 5s 绿、unit 56s 绿（**8,982 通过 / 8 跳过**）、dedicatus 1s 绿（新问题 0，**基线 42**）、offline 1s 绿（出网 0）、boundary 0s 绿、codemap 1s 绿、component 238s 绿（**159 passed**）、e2e 273s 绿（**86 passed / 6 skipped / 0 failed**，当时 6 条隔离）、build 9s 绿；**lint 已修**——`dev/dedicatus/eslint/run.mjs:19` 曾列着 `2bc78f782` 已删的 `.github/scripts`，2026-11-16 当天删掉该路径，修后 `npm run lint` exit 0（report 模式仍报 625 条新问题、464 条风格问题可 `lint:fix-style` 自动修，不阻塞门），全量门应 10/10。**11-17 晨间控制侧复跑 e2e**（`22cab1f3a` + 测试岗未提交修补，3 worker，5.7m）：**90 用例 / 88 过 / 1 失败 / 1 跳过**——失败是 `test/ui/libraryNavigation.spec.ts:171`（见 §4.13 第 7 条，属测试断言随新字头失效），跳过仍只有 `app.screenshot`。**同日测试侧改完后复跑**（`node tools/gate.mjs --daily --only e2e`）：**89 过 / 1 跳过 / 0 失败（6.2m），exit 0**。**环境坑**：浏览器目录是 `.runtime/pw-browsers`，`.runtime/ms-playwright` 不存在；只设 PATH 不设 `PLAYWRIGHT_BROWSERS_PATH` 会让 89 条全红并报 `Executable doesn't exist`。上一轮基线 `30b950c40` 是 774 文件 / 9,260 用例 / 组件 218 / e2e 93/5/0，规模已不可比。**11-18 夜间（`27d9b611d`，干净 `main` + 全新 `node_modules`）**：typecheck 0、unit 768 文件 / 9,383 通过 / 8 跳过（48.7 s）、dedicatus 新问题 0 / 基线 42、offline 0、component **191 passed（5.7m）**、e2e **90 用例 / 89 过 / 1 跳过 / 0 失败（4.4m）**、`ELECTRON=true vite build` 成功（CSP 已注入、两份 woff2 随包、无远程 url） |
| 门禁（11-18 二次收工） | `e87722ece` + `ff62beb62`（胶囊槽位重构后，全量门只跑一遍，`gate.mjs --full`，**673 s**）：typecheck 0 错 5s、unit **766 文件 / 9,355 通过 / 8 跳过** 59s、dedicatus 新问题 0 / 基线 42 1s、offline 出网 0 1s、boundary 无目录跳过、component **169 条全绿（含 `ff62beb62` 修掉的 6 条音量条用例）** 248s、e2e **86 用例 / 85 过 / 1 跳过** 266s、build 绿 9s（PWA 326 entries）、lint exit 0（report 691 条存量，非阻塞）；codemap 首跑红（`dev/probes/wallToolsIsland.probe.tsx` 已删但 `docs/CODEMAP.md:107` 还列着），重生成后绿。数量比 11-18 夜间少：单测 −28 / 组件 −22 / e2e −4，逐条核过全部来自删测试文件与改写用例（`wallToolsIsland` 22 条、`wallToolsHost` 6 + `capsuleQuickActionSelection` 7 + `queueDragGeometry` 13 等），没有「产品坏了就删测试」 |
| 门禁（11-19 收工） | `44c6580d6` 上 `gate.mjs --full`：**10 门 0 红，12 分钟**——typecheck 0 / 4s、unit **9,438 通过 / 22 跳过** / 57s、dedicatus 新问题 0 / 基线 42 / 2s、offline 出网 0 / 1s、boundary 0、codemap 绿 / 1s、component **163 passed** / 4.1m、e2e **83 passed** / 4.8m、build 绿 / 11s、lint 绿 / 127s（**新问题 862 条**：lint 门只要求跑完并在基线口径内，**不要求清零**） |
| 门禁（11-20 测试兄弟） | `gate.mjs --full --clean`（14 分钟）：10 门全绿——unit **9,472 通过 / 22 跳过**、component **163**、e2e **83**、dedicatus 新问题 0（基线内 0 条）、offline 0、boundary 0、codemap 绿、lint 新问题 863（门只要求跑完，不求清零）、build 绿 |
| 门禁（11-21 收工） | `bb03fa2ff` 上：`tsc --noEmit` **0 错**；全量单测 **9,576 通过 / 22 跳过**（歌词链路改动后 `test/unit/lyrics` 721、`services` 侧 733 两批全过）；`dedicatus` 新问题 0（基线内 38）。全量 e2e 与 `gate --full` 未跑。 |
| 门禁（11-21 盘点） | `a44810592` 上针对性实测：`tsc --noEmit` **0 错**；全量单测 **9,573 通过 / 22 跳过 / 3 红**（3 红全是登记没跟上：槽位动作 13→14、D605 四条窗口 IPC、D507 两个窗口键；修后 35 通过）；`dedicatus` 新问题 0（基线内 38）。全量 e2e / `gate --full` 未跑（按「等可发布再跑全套」）。 |
| 门禁（11-24 M2-34/35 验收） | `a68a5767b` 上：`tsc --noEmit` **0 错**；全量单测 **9,723 通过 / 22 跳过（814 文件 + 1 跳过，53 s）**；`dedicatus` 新问题 0（基线内 38）；`check-offline --summary` 出网命中 **0**；`check-glass` **0 new / 6 known / 1 既有 warning**（`middleBar.css` 的 fixed 提示）；e2e 按用户口径「等可发布再跑全套」未跑 |
| 门禁（11-26 合并后） | `dd98ec3e4` 上：`tsc --noEmit` **0 错**；全量单测 **829 文件通过 / 1 跳过、9,891 通过 / 1 expected fail / 22 跳过（9,914）**；`dedicatus` 新问题 0（基线 38）；`check-offline --summary` **0 处**（25 ALLOW）。词条同日由 44 次重排归档 |
| 类型 | 0 错（`tsc --noEmit`，干净 worktree 复跑） |
| 类型（11-18 合并后） | 0 错（`main` 上复跑） |
| 单测 | **9,472 通过 / 22 跳过**（2026-11-20 测试兄弟 `gate.mjs --full --clean`；11-19 为 9,438 / 22、11-18 为 9,383 / 8） |
| 出网 | 0 处（25 处本机能力已声明） |
| 边界 | 新问题 0、基线内 42（上一轮 43；M1-08 删掉死文件后基线跟着降） |
| 绿色版 | zip 191,254,292 B（182.4 MiB）、win-unpacked 404,753,149 B（386.0 MiB），2026-11-16 07:46 于 `2165cd59b` 构建（M1-07 收口）；`resources/models/` 只有 beat_this 41,102,271 B、`folia-wallpaper-helper.exe` 333,312 B、`app.asar` 30,724,695 B；启动实测便携目录 `data/` 落在 exe 旁、日志 `[Automix] models on disk at startup: beat_this yes, htdemucs no`。**注意**：该包构建于 07:46（`2165cd59b`），早于今日其余 40+ 个提交，M2-13 接线完成后要重打一次 |
| 源码 / 跟踪文件 | `src` 2,144 个文件；`git ls-files` 3,510（2026-11-21 收工；盘点时为 2,128 / 3,490，11-19 为 2,100 / 3,430） |
| 上游对齐 | 最新 release 是 `v0.8.2`（`2ac1f6262`，2026-11-27）；本地镜像 `main` 已到 `4bae38ec9`（2026-12-07）。2026-11-15 第一批（`ac6ff0ab`、`61e427d1`、`44c38489`+`8b909952`、`08c5df5c`，9 个提交）已合入；2026-11-16 第三批复核 `ceb85eff..1f73b512e` 21 个提交，取四组（封面 OKLCH 取色、音量条落鼠标下、可视化选择器保持打开、切歌少渲染整棵 App），8 个提交已合入（base `af54e47fb`，补丁留在 `upstream-patches/20261116`）；2026-11-17 第四批复核 `1f73b512e..619cd7955` 43 个提交（34 个有实际改动），取两组：行级 TTML 按字估算（`b36ad1330`）与隐喻新样式十个提交（`8a08fc11b`…`0a84c5169`），12 个提交已合入（base `3a78a08c3`，补丁留在 `upstream-patches/20261117`）；2026-11-18 第五批复核 `619cd7955..a8885a875` 29 个提交（23 个真实新提交），取两组：卡片墙熄灯在日光主题下压暗（`33b831a8d`）与分轨调音台 16 笔里的 13 笔（`8f8e73a08`…`f7c77cb2b`，另 3 笔为存储键登记、快照与分离权重随包），16 个提交已合入（熄灯一笔 base `6dca4ea1a`，分轨与权重 base `a7f6077d3`；`htdemucs` 92 MB 进安装包，`win-unpacked` 475.0 MiB）；其间 `045419a0..ceb85eff` 13 个、`1f73b512e..7dfd28781` 11 个与电台墙 11 个均为电台墙/私人 FM，复核后不取；原生毛玻璃、界面缩放、集合页倾斜开关、OBS 链接配置码与 D190 三组重构延后；2026-11-21 第七批复核 `c6560bced..847bb51dd` 19 个提交（13 个真实新提交）里，grid 紧凑档十笔落在已删的 `src/library/suites/grid/`、搜索分页依赖已删的 `src/components/app/search/` 与 `useSearchNavigationStore`、triage 改写只在 `.github/scripts/triage/`、mock 那笔的文件不存在，0 个可取；同时 `e7be5f97a`（自定义歌单排序）判定为只取 UI 层、存储层不取，尚未动手；2026-11-23 第八批复核 `847bb51dd..ccfe82140` 382 个提交（337 个非 merge）里 244 个是音源模组体系、29 个是 Folia 聚合歌单、13 个是首页两级页签，都建立在多在线音源之上，整块不取；落在本地曲库与播放上的只挑出三笔——「导入文件夹读不到时重扫不再删歌」（`066d223b6`）与「自动增量扫描默认开启」（`f632b9a54`）用户点名取，已合入（`19dd958f6`、`ce8b94b71`，base `f3cad7d53`），「浮动播放器浅色模式白字」（`76e764ccd`）用户不要；2026-11-25 第九批复核 `ccfe82140..3b91924f1` 47 个提交（34 个非 merge，含 `v0.8.0`），酷狗/QQ/Spotify/Apple Music 在线侧、音源模组体系（`05ac34300` 78 文件 5219 行）、速记簿与歌曲评论（`d843c2b3b`/`4d3996f8c`）、透明视频导出、副歌在线缓存与 Stage API 整块不取，落在本地的五笔用户点名全取——字面键名扫描与 24 处修正（`93516ac8e`）、进度条副歌起点刻度（`64feb29b1`）、首页只用有限墙（`f83b12092`）、莫奈歌名阴影（`ab852b02c`）、安全软件拦截时的崩溃弹窗（`d5dfe0bc9`），已在分支 `upstream/20261125-batch9`（base `35427da71`）上移植完（tsc / 全量测试 / dedicatus / offline 全绿），**2026-11-26 已合入 `main`**（merge `dd98ec3e4`；合并后全量 829 文件 / 9,891 用例通过）；2026-11-27 第十批复核 `3b91924f1..d88a6f056` 22 个提交（15 个非 merge，含 `v0.8.1`/`v0.8.2`），主题是 Electron 升到 43.8.13——两版 Chromium 与 V8 是同一个构建号，升级没有可感知收益，却要让 43.8.12 的目录句柄作废与 43.7.6 的沙箱启动退出一起处理（`5a1143f50` 18 文件 1120 行），用户决定不跟；只取两笔崩溃弹窗文案（`354ea1783` 实测修正 + `e9961f2f4` 繁体收尾），已合入 `main`（`9a5a76647`、`0ca91c913`，base `ce40d4ca8`）；切歌自动聚焦开关（`6e18304bd`+`ceca87572`）与 Electron 那一组记作延后。；2026-12-07 第十一批复核 `d88a6f056..4bae38ec9` 21 个提交（13 个非 merge），几乎全落在本地，取五笔——静音下拖音量条即解除静音（`a93743711`+`adf11bc3c`+`ed8dec9be`）、分词切开的计时词只合并冲突区段（`6b198e747`）、Partita 布局缓存只认上一次请求（`9ade489fb`）、空白字重读成默认值（`8837a2538`）、存储键快照改用全仓共享扫描器（`2df4bbb62`），已在分支 `upstream/20261207-batch11`（base `a9aac817f`，5 个提交，14 文件 323+/81−）上移植完（tsc / 全量 920 文件 11349 用例 / dedicatus / offline 全绿），**等验收，尚未合入 `main`**；汽水音源移除与模组市场两批不取。取舍与验收见 [plans/upstream-watch.md](plans/upstream-watch.md) |

~~**已完成，不再编号**：部署与模组残留清理、文档注释收口、死代码复扫（23 文件）、缝材质接入配置码、单测归零。细节见 [plans/history.md](plans/history.md) 与 git 记录。~~

## 一、编号与状态

- `M1` 底板收口：**除 M1-15（发布准备）外全部关闭**。M1-11 整机基线已跑、M1-13 冷启动 1,414 ms 达预算、M1-14 DOM 泄漏已修（调优转发布后）；M1-02 / M1-07 是打包硬前置且已完成；剩下的事只有「把包打出来、按清单验一遍」支。**2026-11-20 起：先功能、性能降速**。
- `M2` 界面：**2026-11-26 全部关闭（剩余 0 天）**。只改看得见的部分，不改数据与播放链。
- `M3` 特性：每项先写 `docs/plans/<name>.md`，再实现。
- **执行顺序（2026-11-20 用户定，2026-11-26 更新）**：A 数据安全（M2-07、M3-03）✓ → B 收尾验收（M2-13、M2-04 S1/S2、M2-19 P3）✓ → M3-06a ✓ → 命令面板 D 档 ✓ → **音质线（M3-12 实验驱动的 M3-14/15/16/17/19/20/21）✓** → **M1-15 发布准备（当前位）** → 发布后按 §十二 排；下一批候选：M3-04 逐字歌词、歌单线（M3-08 → M3-09 → M3-11）、M3-06c 组歌单扩展、M3-07 歌词搜索 ✓、M3-10 教程接线 ✓、M3-01 影子频谱；K 歌 M3-05 与 sidecar M3-12 暂缓。
- 状态：**待拍板**（需要你一句话）、**可开工**（无阻塞）、**等依赖**（写明等谁）、**已完成**（保留编号，便于追溯）。

## 二、M1 底板收口

| 编号 | 事项 | 内容 | 估时 | 状态 / 依赖 |
|---|---|---|---|---|
| ~~M1-01~~ | ~~组件测试去留（原 A2）~~ | ~~`test/component` 31 spec、`test/ui` 36 spec，首跑 169 过 / 81 败。已定：不整目录归档——逐个审计，能用的保留；有价值的按现行功能重写成纯本地语料；确认无用的删掉，并在 `docs/component-tests.md` 记删除理由。**进度（2026-11-15 夜，已收口并通过控制验收）**：组件层 23 spec / 218 用例全过（8.3m）；10 个测已删功能的文件已删并记档；`test/ui` 从 31/127 收到 29 spec / 98 条用例，**作者侧 93 过 / 5 条隔离 / 0 失败（3.5m），连续两轮一致**；5 条隔离的理由、复现命令与 owner 写在 `docs/component-tests.md`。单测 9,242 过 / 10 跳过，`tsc` 0、`dedicatus` 0/43（控制复跑）。**控制验收（21:30）**：`npx playwright test --project=e2e` → 92 过 / 1 失败 / 5 跳过，失败 `playingSongLocator` 第 3 条稳定复现；`openWallTile` 只接受完整落在视口内的磁贴，从 Second Library 返回 home 后相机未回中，Fixture Library 磁贴不在视口，helper 不滚动也不强制点击 → 15s 超时。属 test 侧，非产品回归；已修：`openWallTile` 增加 `anywhere`（按文字找卡、直接派发 article click，默认行为不变），`playingSongLocator` 的 `openPage` 使用它；同轮修掉 `bravaisToolsPanel` 音量重渲染丢点击与 `commandPalette` 居中用例的 `scrollend`/失败跳歌偶发。复验：该 spec 单跑 3/3、居中用例 `--repeat-each=20` 20/20、全量连续两轮 93 过 / 5 跳过 / 0 失败~~ | ~~0.5–1 天~~ | ~~已完成（2026-11-15，控制验收 93/5/0 两轮）~~ |
| ~~M1-02~~ | ~~打包三件事（原 A4）~~ | ~~① `beat_this` 41 MB 构建期下载并随包（automix 拍点、Beat FX）；`htdemucs` 92 MB 只留入口，用户自备（K 歌/伴奏用）。② 壁纸保留 Windows：helper 构建并随包；Linux `windowtolayer` 与 Linux 壁纸模式移除；macOS 不动（见下方「壁纸：保留 Windows，移除 Linux」）。③ `LICENSES.chromium.html` 19.4 MB 保留~~ | ~~1 天~~ | ~~实现已提交（`e48423b4`、`c79e8c1a`），M1-07 已用新绿色版验收~~ |
| ~~M1-03~~ | ~~开发数据隔离（原 A8）~~ | ~~已定方案 B：dev 的 userData 指到 `%APPDATA%\Folia-dev`（`electron/portable.cjs` 的 `applyDevDataPaths`，在 `new Store()` 之前），与上游 `%APPDATA%\Folia` 完全分开；便携路径与 dev 隔离各有单测。曲库要从零重导~~ | ~~已完成（2026-11-15）~~ | ~~—~~ |
| ~~M1-04~~ | ~~lint 真问题（原 A3）~~ | ~~全仓 lint 要 7 GB 内存会 OOM；改成按文件跑。先清 `sceneParams.tsx` 的 D410 `<select>`、D404、`import type`、6 处日志缺 `[模块名]`、1 处组件直读 localStorage。**完成（2026-11-15）**：`774405238` 首跑 783 条 / 726 error，清条件 hook、deps、19 处 localStorage→`storagePrimitives`、`SettingsModal` promise、type import、两处硬编码中文；`eslint-suppressions.json` 按 `--base c420db337` prune；`tsc` 0、单测 9,260 绿。余 464 条风格问题集中在设计师正在改的 `middleBar/`，`npm run lint` 尚未全绿，`lint:fix-style` 未跑~~ | ~~3–4 h~~ | ~~已完成（真问题清零；风格问题随 M2-02 收尾）~~ |
| ~~M1-05~~ | ~~存储清理（原 A5）~~ | ~~启动时 `Cache` 超 512 MB 自动清；封面孤儿 GC（`local_artifacts` + `local_music` 三列）。验收：造 200 张孤儿封面，跑一次回收。**完成（2026-11-15）**：`a29e9928c`；`electron/cacheHousekeeping.cjs` 只清 `Cache`、不碰 Local Storage/IndexedDB/blob_storage；首屏后 8s 清封面孤儿；200 孤儿 + 2 在用回收测试通过~~ | ~~半天~~ | ~~已完成（2026-11-15，控制复跑 18/18）~~ |
| ~~M1-06~~ | ~~启动行为验收（原 A9）~~ | ~~「启动继续播放」已有实现（`autoPlayOnLaunch`，`useSessionRestoreController.ts:166`），补冷启动 6 种组合：开=接着响、关=恢复但暂停、不闪一帧声音。**完成（2026-11-15）**：`30b950c40` 六条用例只断言 `shouldAutoPlayRef` 意图（source 落地前点亮、关=不点、failed 收回、建队不点、都关不做、只恢复一次）；真实音频与不闪帧并入 M1-07 真机验收~~ | ~~2 h~~ | ~~已完成（意图层 6/6；真机并入 M1-07）~~ |
| ~~M1-07~~ | ~~重打绿色版~~ | ~~依赖 M1-02 的实现完成；打完记录 win-unpacked / zip 体积，并验证打包版只写 exe 旁 `data/`、不碰 `%APPDATA%`。含 M1-06 的真实冷启动：开=接着响、关=恢复但暂停、不闪一帧声音、无爆音~~ | ~~1–1.5 h~~ | ~~已完成（2026-11-16 07:46，zip 191,254,292 B / win-unpacked 404,753,149 B，便携目录落 exe 旁已验证）。该包早于当日后续提交，M2-13 接线后重打一次~~ |
| ~~M1-08~~ | ~~依赖与死文件复扫~~ | ~~**已完成（2026-11-16，三刀全落）**：全仓扫描出 18 组真死文件约 2,200 行、217 个死导出、4 个死依赖、`.github/` 47 文件、`design/` 52.8 MB 原型、6 篇可退役文档；执行见 `a943c9dfe`（第一刀，55 文件 +5/−3,130）、`50282c899`…`5f966407f`（第二刀七批共 −1,865 行）、`2bc78f782`（第三刀：`.github/`、`design/` 截图、六篇文档）。清单与逐条证据见 plans/dead-code-scan.md（已收口，内容见 git 历史），结论进 [plans/history.md](plans/history.md) 第八节~~ | ~~1.5 天~~ | ~~已完成 2026-11-16~~ |
| ~~M1-09~~ | ~~清在线探索死链~~ | ~~**已取消（2026-11-15 晚）**。用户决定保留探索墙，原删除清单（`useExploreWall.ts`、`exploreWall.ts`、`LatticeHeading.tsx`、`LatticeSectionFinder.tsx`、`home/explore/ownSections.ts`、`exploreFace.ts` 及测试）不再执行。这面墙目前确实无入口：`HomePage.tsx:102` 写死 `hasExplore = false`，`Lattice.tsx:99` 也不传 `ownSections`；但它可能成为 M3-06 的现成承载页，先休眠。见 [plans/local-discover.md](plans/local-discover.md) 第六节~~ | ~~0~~ | ~~已取消~~ |
| ~~M1-10~~ | ~~死模块清理（设计师盘点）~~ | ~~复核 `design/audit/dead-ui-2026-11-15.md` 的 9 个「从未被引用」模块：删 8 个（`stagePlayerSnapshot.ts` 196 行、`playerCapMapping.ts` 131、`useObsAiTheme.ts` 79、`localSongMatchContext.ts` 66、`songNameFormatter.tsx` 43、`mediaCacheGuard.ts` 28、`playbackRouteSummary.ts` 16、`localSongCover.ts` 6，合计约 565 行）；保留 `artifactRepository.ts`（64 行，M1-05 孤儿 GC / M2-07 产物页的现成 API）。连带删 3 个只测这些模块的测试文件，改 `webAudioSignal.test.ts` 的断言与 `beatFxSource.test.ts` 的 `vi.mock`；`playbackRouteSummary` 的 i18n 三键可一并清。复核表见 4.5~~ | ~~0.5 天~~ | ~~已完成 2026-11-16（`524752428`）~~ |
| ~~M1-11~~ | ~~性能预算与实测基线~~ | ~~**已完成（2026-11-27）**：整机第一份基线已跑（`abdb6afc4`，Core Ultra 9 275HX / 31 GB / RTX 5080 Laptop；`deviceScale=1` 与 1.5 两份，后者是 1.5 倍缩放用户的真实成本）；预算表与测量纪律在 [plans/perf-budget.md](plans/perf-budget.md) §四，对照工具 `613ac442b`。读数：冷启动 1,414 ms ✓（≤2,500）、换页 9.4 ms ✓（≤100）；空闲 844 MB ✗（≤600）、播放 1,018 MB ✗（≤800）、帧时 p95 22.8 ms ✗（≤20）、换歌 174 ms ✗（≤150）。**四项超预算转发布后**（§十二），四条验收指标已进发版清单~~ | ~~0.5 天 + 2 h~~ 0 | ~~已完成~~ |
| ~~M1-12~~ | ~~生产 CSP 与 index.html 清理（2026-11-16 复核）~~ | ~~**已完成（2026-11-16，`2bb61b652`）**。四刀全落：① 删 `index.html` 的 importmap（8 条 CDN 裸模块名，死配置）；② 新增 `dev/csp/buildCspPlugin.mjs`，仅 build 时经 `transformIndexHtml` 注入 CSP meta（含 `'unsafe-inline'` 给 2 段内联脚本与 1 段内联样式、`folia-cover:`、`blob:` 音频、`http/ws://127.0.0.1:*` 给 OBS 回环），不用 `onHeadersReceived`；③ 两个远程字体收进包——400 档 1,507,260 B、500 档 1,526,308 B（都低于 8 MB 门槛，两档全收，共 2.97 MiB，`dist` 24.35 → 27.32 MB），放 `src/assets/fonts/` 让 Vite 改写成相对路径 + 哈希（`public/` 的绝对路径在 `file://` 下会指向盘符根）；④ `tools/check-offline.mjs` 扩到 `.css/.html` + 三条远程资源正则 + `--dist`。验证：tsc 0、vitest 744 文件 / 8,982 用例通过、check-offline 出网命中 **0 处**、打包版实机冒烟 CSP 违规 0 条且两档字体 `document.fonts.load` 成功。原始任务书（推翻兄弟两处误判的证据）见下方~~ | ~~0.5–1 天~~ | ~~已完成 2026-11-16~~ |

| ~~M1-13~~ | ~~启动性能（绿色版口径）~~ | ~~**已完成（2026-11-27）**：三刀 `7ad56d4ca`（曲库单飞 / 迁移版本门 / 首屏轻投影）之后，整机基线冷启动 **1,414 ms**（预算 ≤2,500 ms）⇒ 目标已达；i18n 按需加载**不再做**（20 万行 i18n 拆包收益小于引入的加载失败面）~~ | ~~0.5–1 天~~ 0 | ~~已完成~~ |

### ~~壁纸：保留 Windows，移除 Linux~~

### ~~壁纸：保留 Windows，移除 Linux~~

~~两者都与 K 歌、模型无关：~~

- ~~**Windows `folia-wallpaper-helper.exe`**：壁纸模式的 Rust 常驻子进程（`packaging/windows/wallpaper-helper/`）。用 `SetParent` 把 Folia 窗口挂进桌面 WorkerW 层并转发桌面鼠标；缺失时壁纸模式自动禁用。~~
- ~~**Linux `windowtolayer`**：Linux 壁纸模式的窗口层级包装器（Wayland `wlr-layer-shell` bottom / X11 桌面窗口），由 `packaging/linux/build-windowtolayer.mjs` 构建。~~

~~决定（2026-11-15）：**Windows 保留，Linux 移除**。Windows helper 本轮构建并随包（需要 Rust 工具链；`build:wallpaper-helper` 在 Windows 上真编译）；Linux `windowtolayer`、`packaging/linux/` 与 Linux 壁纸分支一起删掉，Linux 版不再提供壁纸模式；macOS 用 koffi 原地沉层，不涉及二进制，保持不动。这样绿色版里壁纸开关第一次是真正可用的，不再出现「有开关、点下去没反应」。已执行：`e48423b4`（随包 `beat_this`）、`c79e8c1a`（移除 Linux 壁纸，28 文件 −1966 行）。~~

| ~~M1-14~~ | ~~运行期性能（内存 / 换页 / 帧时）~~ | ~~**泄漏已修（2026-11-27 验收，`ce40d4ca8` 记录）**：根因是 `src/library/suites/bravais/useBravaisFrame.ts:72-74` 的手写 ref 缓存被 chrome action 闭包攥住，卸载不置空；修后 20 轮换页 DOM 增量 **−0.13/轮**、Nodes 与 listener 全程平。基线读数见 M1-11。**仍超预算**：空闲 844 MB、播放 1,018 MB、帧时 p95 22.8 ms、首次导航后 GPU 侧高水位 +450 MB 未归因 ⇒ **发布后跟进**（§十二），不阻塞 v0.1.0~~ | ~~0.5 天 + 1.5–3 天~~ 0 | ~~泄漏已完成 / 调优发布后~~ |
| M1-15 | **发布准备（v0.1.0 绿色版）** | 修门（tsc / codemap / 3 条组件 + 1 条 e2e 跟今天的语义对齐 / `lint:fix-style` 清 1,048 条自动修）→ `gate.mjs --full` 11 门**一次全绿** → `npm run build:electron` 重打包并记 zip / unpacked 体积 → 绿色版干净目录冒烟（只写 exe 旁 `data/`、不碰 `%APPDATA%`）→ 首启无模型检查（播放 / 歌词 / 墙不受影响；设置 → 高级 → 外部组件 可下载或导入）→ 发版材料（版本号、关于页、第三方许可、README / 帮助、发布说明）。今日实测与逐条清单在 [plans/release.md](plans/release.md) | 2–3 天 | 无（M3 功能面已闭环） |
## 三、M2 界面

| 编号 | 事项 | 内容 | 估时 | 状态 |
|---|---|---|---|---|
| ~~M2-01~~ | ~~动效基线守门（原 B0）~~ | ~~**已收口（2026-11-16）**。生产口径：进播放页 50/42 ms、ESC 5 ms、队列面板 17 ms，未回归。原计划的「播放页层 `display:none` 对照」等实验已跑完并被否证：三轮测量（磁贴封面飞行、换层 75 张阴影分波、面板哑光玻璃）里只有封面飞行是真实收益（`85f8588e3`：飞行帧 6–8 → 23–34、最差帧 173–234 → 50–87 ms），另两条实测更差或持平，已全部回退。结论与数字固化在 [plans/motion-audit.md](plans/motion-audit.md) 第六、七节~~ | ~~2–3 h~~ | ~~已完成 2026-11-16~~ |
| ~~M2-02~~ | ~~面板四页（原 B1 余）~~ | ~~四页已齐（`panelTab/` 45 文件，`PanelShell` 360px / blur 40 / padding 12，`QueueTab` 48px 行 × 7.5）；字号本就是三层（14 标签 / 13 正文 / 12 提示），不需要统一~~ | ~~0.5–1 h~~ | ~~已完成 2026-11-16（`9278f76e3`）：`SourceTab` 顶部注释删掉已随在线层离开的 `NaviTab` / `OnlineLyricsTab`，只留四页，其余不动~~ |
| ~~M2-03~~ | ~~缝与卡片墙（原 B2 余）~~ | ~~窄列不再挤成三行（`.bravais-search-head` 结构）；删被覆盖的一行方案与两处过期注释；300/380 宽实机~~ | ~~1–2 h~~ | ~~已完成 2026-11-16（`e440b3961` 删 `bravaisSeamRow.css:442-467` 死 CSS + 修两处注释，实机量过 300/380 宽无回归；`22cab1f3a` 追加：列表页与搜索结果共用 `BravaisListHead`——24px 标题、38px 工具行、细分隔线，面包屑与 filter 输入、sort `<select>` 换成循环按钮，scope/sort/view 三组都在~~） |
| ~~M2-04~~ | ~~设置页重构（原 B3）~~ | ~~**2026-11-18 重排**：原来的「半天删死条目」低估了——实际是六件事（外壳 55.5 KB 单文件、两套 id 把五个工具当页面、页面按模块而非听众切、死条目仍在画、搜索锚点落后 131 行、文案三层无规则）。拆 S1–S6：S1 冻结现状 + 由 `OPTIONS` 生成页面地图（0.5 天）；S2 删死条目（0.5 天）；S3 页面按「一件事」重排（1.5–2 天）；S4 外壳拆分 + 五个工具移出（1–1.5 天）；S5 搜索与直达（0.5 天）；S6 文案与密度收口（0.5–1 天）。盘点、诊断、验收与三个待拍板见 plans/settings-refactor.md（已收口，内容见 git 历史）~~ | ~~4.5–6 天（S1–S6）~~ | ~~可开工：S1/S2 低风险起步；S4 与「页面拆多细」两处待拍板（见计划 §八）~~ |
| ~~M2-05~~ | ~~播放页（原 B4）~~ | ~~播放页没有独立布局层（`App.tsx:2283` 手拼 visual surface + `:2288` 布局上下文 + `:2326` 条件挂 360px 面板）；歌词只有下界没有上界（`--player-safe-*` 0 命中）；ESC 没有播放页这一级（只有 Bravais 的 `resolveBackStep`）。**四锚点已拍板（2026-11-16，见 4.11），执行拆刀见 [plans/player-page-and-mini.md](plans/player-page-and-mini.md) §二**：05-a `PlayerPageLayout` 发布 `--player-safe-top:96` / `--player-safe-bottom`（胶囊高 + 32）并补布局上下文的胶囊高度（0.5 天）→ 05-b `VisualizerSubtitleOverlay` 只在播放页读这两个变量（0.5 天）；05-c `resolvePlayerEscapeStep` 三级（命令面板 → 面板 → 回来源，0.5 天，可并行）；05-d 唯一落点核对 + 1080p / 1440×900 / 360 / 320 四尺寸验收（0.5 天）。不做：不改 18 套样式内部排版、不重写 `AppOverlays`~~ | ~~1.5–2 天（四刀）~~ | ~~可开工：05-a / 05-b 是骨架，05-c 可并行 已落地（2026-11-18）：05-a `38e331cf6`（布局层 + `--player-safe-*`）、05-b `f4a05b118`（字幕上下边界，底边取 max 不相加）、05-c `c91b6f7ac`（ESC 三级：命令面板 → 面板 → 退出，全屏与长按不在阶梯里）、05-d 同日验收：1920×1080 / 1440×900 / 360×800 / 320×800 四档 `overflowX` 均为 0、胶囊在视口内（桌面 rest 608×32、底距 32px；紧凑 88 = 56 + 32）、进度只在胶囊（`.capsule__rail` 3px / 紧凑档 3px 轨道）、音量只在面板「控件」页 `VolumeRow` 与胶囊音量条的浮动滑杆。~~ |
| ~~M2-06~~ | ~~小窗与桌面歌词（原 B5）~~ | ~~两件事本来不相干：桌面歌词是主窗口的一次性开关组合（`electron/main.cjs:3042-3097` 的 `isDesktopLyricModeActive` / `setDesktopLyricMode`，入口只有托盘，渲染层 0 处读、设置页无入口）；小窗完全不存在（`floating-player` 是底部条、`remote` 是遥控窗，但后者的窗口创建 / 位置记忆 / 快照同步可复用）。**三选项（见 [plans/player-page-and-mini.md](plans/player-page-and-mini.md) §三 与 4.16）**：V1 收口桌面歌词（设置「桌面」页加当前状态 + 一键开关 + 与壁纸互斥说明，复用 `setDesktopLyricMode`）；V2 新建小窗（`?mini=1` surface + `createMiniPlayerWindow`，只复用胶囊 rest/expanded 两态 + 快照通道）；V3 删掉桌面歌词只留壁纸~~ | ~~V1 0.5–1 天（已选） / V2 2–3 天 / V3 0.25 天~~ | ~~**已拍板 V1（2026-11-18）**：只收口桌面歌词、不新建窗口；两刀 V1-a 主进程状态与 IPC（0.5 天）、V1-b 设置行 + 四语文案 + 组件测（0.5 天）。执行版、主进程真实语义与已定口径见 [plans/player-page-and-mini.md](plans/player-page-and-mini.md) §七~~ |
| ~~M2-07~~ | ~~存储设置页（S-2/S-3）~~ | ~~已完成（2026-11-20，随 A 分支合入 `ff0ae1e4e`）：`e6884ffc2` 两颗粒子按钮（清缓存 / 重置应用数据，各带确认对话框）、`356d4db14` 主进程聚合「整盘概览」、`6810a61bf` 孤儿产物清理（清完报回收了多少）、`9ac00ace4` 拆开 `clearCacheOnly` 与 `resetAppData`、`bc86250e0` 文件夹监视改说「多少个」、`277303241` 四语文案~~ | ~~1.5 天~~ | ~~已完成~~ |
| ~~M2-08~~ | ~~搜索重构~~ | ~~真·全局搜索：歌名 / 文件名 / 文件夹 / 艺术家 / 专辑五字段；空格分词在后台按 AND，不做显式语法；模式（全部 / 歌曲 / 艺术家 / 专辑）与排序都在缝里的搜索条；结果始终填进 Bravais 有限墙，搜索条可切「墙 / 列表」，列表模式自动展开缝里的侧栏，已有结果时切换也会展开/收起；按一级墙逐层 ESC：结果 → 打开专辑 → ESC 回结果 → ESC 回主页；回车才搜、400 上限。详见 [plans/search.md](plans/search.md)~~ | ~~8–11 天~~ | ~~完成（2026-11-15）：`85dc8706` 壳、`e10dae84` 查询层、`7424ca65` B 墙 search surface、`b177ce8b` 缝搜索、`f75df2ce` 侧栏列表、`c8900dca`/`6212359f` 根状态与地址、`f937f46c1` 删旧页，以及排序 / ESC / 文件名 / 双击进专辑；待 `test/ui` 补搜索断言与开窗验收~~ |
| ~~M2-09~~ | 歌单死链复活 | ~~重写本地「加到已有歌单」对话框（旧 `AddToPlaylistHost` 在 `1c16a3f0` 被整文件删除，之后星标一直 disabled）；接 `SongActions` / Lattice / 队列面板 / 命令面板；歌单内上移 / 下移 / 拖拽排序（service 已有 `reorderLocalPlaylistSongs`，无调用方）。前置子刀：**删掉 `navidrome` mutation port 那组空实现**（6 个文件，能力改判本地端口——那组实现恒 false，导致本地集合的「加入歌单 / 新建歌单」入口整体不出现），`source:'navidrome'` 来源线另立刀 2。详见 [plans/playlists.md](plans/playlists.md) §5.0~~ | 2–2.5 天（三刀 A/B/C） | 可开工（独立于 M3-02）。**前置刀已落（2026-11-16，`50e948ec4`）**：删掉 `navidrome` mutation port 那组空实现、歌单写入改走本地端口；**已拆三刀（2026-11-17 晚，见 plans/playlists.md §5.3）**：A 全局选择器宿主 + 对话框（0.75–1 天）、B 歌单内上移 / 下移（0.75–1 天）、C favorite 移除单曲（0.5 天）；集合页内的「加入歌单 / 新建歌单」其实已经能用，断的是全局选择器（`setAvailability` 零调用 ⇒ 星标不渲染）。**e2e 两例已随功能缺失删除**（`test/ui/addToPlaylistCommand.spec.ts` 整份删），M2-09 落地时补回。**2026-11-18 验收通过**（三刀 `f77e10995` 选择器宿主 + 对话框、`b4231f6c5` 列表上移 / 下移、`6dca4ea1a` favorite 移除单曲）：tsc 0；相关单测 170 过（`playlistPickerModel` 11、`bravaisPlaylistOrder` 8、能力层 57、i18n 94）；组件测 `test/component/playlistPicker` 10 过（真实浏览器，含宿主发布 `availability`、星标出现、写入选中的歌单）；`dedicatus` 新问题 0 / 基线 42；设计图已交 `design/playlist/`（D1 五张 + D2 三张 + `mockup.html`，`design/` 不入库）。**剩三处小尾巴**：①`libraryBravaisCollection.reorderFailed` 四语缺 key，写盘失败时 toast 会显示原始 key；②`dedicatus --lint --base 9494d84c6` 报 10 条新问题（D002 九个文件抑制记多、`useBravaisCollectionSeam.ts:420` 多余且无描述的 `eslint-disable`、`dev/probes/playlistPicker.probe.tsx:98/105` 两处 async 无 await）；③`useAddToPlaylistStore.ts` 注释仍写「需要 Navidrome 歌单列表，是请求来的」。真机待验：重启后顺序仍在、墙顺序同步、Lattice 卡片弹框 |
| ~~M2-10~~ | ~~歌单固化~~ | ~~从缓存键 `local_playlists` 迁到 Dexie 表；写穿、迁移 / 回填、失败冒泡；favorite 改 `kind:'favorite'` 并允许集合页移除单曲；备份纳入。详见 [plans/playlists.md](plans/playlists.md)~~ | ~~1.5–2 天~~ | ~~已完成 2026-11-18（`218f78709`）：Dexie `version(1.2)` 新增 `local_playlists: 'id, kind, updatedAt'`；`LocalPlaylist` 加 `kind: 'manual' \| 'favorite'` 并保留 `isVirtual` 派生（38 处消费者不动）；`ensureLocalPlaylistsMigrated` 读旧缓存键写表后删除（未迁移的库不会被写成半套）；写盘失败抛 `PlaylistStorageError` 让 UI 报错；`playlistCacheIsolation` + `localPlaylistService` 单测覆盖迁移与隔离~~ |
| ~~M2-11~~ | ~~移除速记（scratchpad）~~ | ~~删左缘把手、抽屉、速记 / 播放历史 / 播放队列三页、速记设置、外观码 `sphs`、命令与 Ponder 引导；**保留「打乱队列」**（主队列面板 `QueueTab.tsx:268-270` 已有，墙工具与命令面板也有），保留 `recentPlays` 记录器；不主动清用户 localStorage。结论见 [plans/history.md](plans/history.md)~~ | ~~2–2.5 天~~ | ~~完成（2026-11-15，合并 `c36f9d3b1`；104 文件 −10,868 行）~~ |
| ~~M2-12~~ | ~~移除 Ponder 教程，保留文字框架~~ | ~~按 G / 悬停 / 长按的 Ponder 整体退场：删 141 文件、42 target、28 个 Ponder 测试；断启动门 / 设置 / 命令面板 / 连点循环提示；`HelpPage` 的 Ponder 磁贴改为静态 `TutorialPage`（六分类、`planned/draft/ready/blocked` 状态），只列当前真实功能，正文后续补，不做逐控件动画。详见 [plans/tutorials.md](plans/tutorials.md)~~ | ~~2–3 天~~ | ~~已完成 2026-11-16（`df4bdc51f`）：Ponder 全删（211 文件 −31545 行），帮助页暂少一个磁贴，静态教程页归 M3-10~~ |
| ~~M2-13~~ | ~~三块浮层合并成一层胶囊~~ | ~~卡片 / 胶囊 / 快捷行合成一层：封面进 48px 播放键、标题行预告、automix 描边、快捷行进第二行、进度与 HiFi 徽标、整条可拖动、点击展开命令面板，OBS 卡片保留；之后又演化出六槽位（M2-26）与统一信号印记。~~ | ~~原估 4–5 天~~ | ~~已完成并收口（2026-11-26，随 M2 整体关闭；12 条真机验收并入日常使用与六槽位重构）~~ |
| ~~M2-14~~ | ~~动画与性能面板：文案与平台可见性~~ | ~~只读复核（见 4.10）确认 16 项开关没有一项是死代码，但有 5 处名不副实。~~ **已完成（aead6cd8c）**：五处文案四语同步改写（reduceMotionLattice →「卡片墙与转场」、reduceMotionCollectionMorph →「集合展开转场」、disableHomeDynamicBackground →「非播放页冻结背景动画」、enableStaticModeDesc 补视频层/舞台层/柔焦、visualizerFrameRate →「全局帧率上限」并写明 240 Hz 选 60 实测约 49）；glowFix 改为仅 Linux 显示（available: () => IS_LINUX 加 {IS_LINUX && …}）；tsc 0、settings+i18n 300 用例通过 | 0.5 h | 已完成 |
| ~~M2-15~~ | ~~动画与性能面板：两套限帧合并~~ | ~~两套互不知道的限帧：全局 rAF 替换（60/90/120/关）与三档预算（full/dim/sparse 写死 0/30/12）。~~ **已完成（e33a180c4，选了 a）**：后台档位改为相对上限——budgetFpsForCap 给出 off→0/30/12、120→120/60/30、90→90/45/23、60→60/30/15（dim 下限 10、sparse 下限 5）；frameRateLimiter 新增 getGlobalVisualizerFrameRate / subscribeGlobalVisualizerFrameRate（ready 前可用、无 window 时记在模块级）；gate 与四个 pixi 的 ticker.maxFPS 都改订「档位 × 上限」；补接 cadenza / claddagh ×2 / diorama ×2 / fume / pendolo ×3 十个自建 rAF（claddagh 的模块级循环刻意不 dispose）；面板在「全局帧率上限」下新增只读「当前档位」行。实机（195 Hz，卡片墙 = dim）：上限 off 238 Hz、120→121 Hz、60→61 Hz、关掉还原 | 3–5 h | 已完成 |
| ~~M2-16~~ | ~~动画与性能面板：低配模式一键预设~~ | ~~16 个开关对普通用户太难。~~ **已完成（e33a180c4，选了「一次性按钮」）**：pages/graphics/LowEndPreset.tsx 的 useLowEndPreset() 返回 {applied, apply, undo}，一下把静态模式、非播放页冻结背景、原生毛玻璃（非 Linux）、后台节流、上限 60、歌词画布 0.75× 无抗锯齿、六个动效面全降设上，按完变「撤销」放回快照；快照只活在本次会话。实测「应用」后七项全部到位、「撤销」后全部回原值 | 3–4 h | 已完成 |
| ~~M2-18 | 命令面板收口（B 档）~~ | ~~面板同时承担「搜命令 / 就地编辑参数 / 整页设置」三种语义，于是外壳分三种、关闭语义分三种、8 块设置项与设置页各有一个家、音量有两套提交路径、三颗固定位按钮长在面板外、每行还挂一个别名 chip。B 档：面板瘦回「搜索 → 跳转/执行」，连续值与设置项回原位；列表型 surface 保留。清单与三刀见 [plans/command-palette.md](plans/command-palette.md) | 3–5 天 | **已完成并合入 `main`（2026-11-17，`223607756`）**：刀 1 `96022ca96`、刀 2 五笔 `6904da7ea`/`0d9c17424`/`fbd3fd119`/`168d07bf9`、刀 3 收口；八块设置项七块回设置页，执行模式保留（它是面板的输入模式，不是设置页，见 plan §九）。合并后追加一笔：音量胶囊键改弹浮动滑杆（`CapsuleVolumeBar`，拖动只预听、松手落盘），取代原先「打开输入框」的临时做法~~ |
| ~~M2-19~~ | ~~胶囊四态状态机收口~~ | ~~`timeline` 进 store、抽 `resolveCapsuleMode` 纯函数 + 全排列单测、统一悬停时序与锚点、合并两套隐藏语义。~~ | ~~1.5–2.5 天~~ | ~~P0–P2 于 2026-11-17 落地（`8af3768a2`/`3ee1e51b4`/`3a78a08c3`）；P3 于 2026-11-25 落地（`cabe18bda`，`resolveCapsuleVisibility`）。**全部收口**~~ |
| ~~M2-17~~ | ~~播放被取代不应当成「放不出来」~~ | ~~`src/player/useLocalAudio.ts:77-80` 在「读文件期间被下一次请求顶掉」时返回 `false`，`src/player/usePlayerCore.ts:107-111` 把 `false` 统一当失败：提示 `status.playbackFailed` 并 `queue.next()`。后果是点第 N 首会播第 N+1 首、重开播放器恢复的那首也可能被跳过（并行负载只是放大窗口）。改成区分「被顶掉 / 真失败」两种返回，只对后者 `next()`~~ | ~~0.5 天~~ | ~~已完成 2026-11-17（`47ac96aaf`）：`PlayStartResult = 'ok' \| 'superseded' \| 'failed'`——被顶掉不再算失败、不提示、不 `queue.next()`，只有真失败才走提示与下一首；`useQueue` / `usePlayerCore` / `useLocalAudio` 三处同步~~ |
| ~~M2-20~~ | ~~帧的归属：被遮挡就停~~ | ~~241Hz 屏上卡片墙稳态 964 次 rAF/秒在空转（`ShaderMount.requestRender` 482、`updateAudioResponse` 241、`bridge` 241），把宿主 `display:none` 后成本不变；`paused` 只由播放与后台歌词决定（`useVisualizerRendererModel.ts:175`），`App.tsx:1907-1910` 的挂载锁只置 true 从不清回。把「墙覆盖面积 > 0.98」做成 `paused` 的第三个输入，挂载锁与它同源~~ | ~~0.5 天~~ | ~~已完成（2026-11-18 合并 `dabc3215f`）：`8998a891e` 把 `selectLibraryOccludesPlayer` 接成 `paused` 的第三个输入，经 `useLibraryPlayerOcclusionStore` 登记持有者、卸载与换 suite 自动复位；**没卸载 visualizer**（重挂 WebGL 要 400–670 ms），`LatentBackground` 补了「缓动走完就放手」；rAF 964 次/秒 的探针数字待生产构建复测~~ |
| ~~M2-21~~ | ~~按下即反馈：把提交藏到合成器动画底下~~ | ~~换层仍是一次同步提交（trace 213.6ms 里 react-dom 188.7ms、framer `processBatch` 22.6ms；生产 50/42ms）。2026-11-15 的幕布（`99cdb109`）思路对但起手在 commit 里，第二版换成 `backdrop-filter` 又依赖主线程重新采样。改成 `pointerdown` 起一条纯色 WAAPI veil（6–8% 黑、一次性、不读 state），让主线程在它底下做提交~~ | ~~1 天~~ | ~~已完成（2026-11-18 合并 `dabc3215f`）：选了**纯色 veil 而不是 backdrop-filter**（后者要主线程重采样，实测 6/6 更慢）；`src/components/app/pressVeil.ts` 在 `pointerdown` 起一条 7.5% 黑 WAAPI opacity，位移 >8 px 或滚轮即退场，`data-reduce-motion` 含 lattice 时不出现，不读任何 store~~ |
| ~~M2-22~~ | ~~中断即接手：速度连续~~ | ~~相机 `panTo` 先 `stop()` 再从 0 重起 0.42s 曲线（`useWallCameraPan.ts:56-68`），连按＝反复重起同一条 ease；翻牌中断 `out.cancel()` 回中性位、下一段从 `rotation(0)` 起（`BravaisTile.tsx:210-217,228-231`）。改成 spring 收当前速度、WAAPI 从当前计算值起新一段~~ | ~~1.5 天~~ | ~~已完成（2026-11-18 合并 `dabc3215f`）：`9100d87cb` 相机 `panTo` 改 spring（300/34），初速度取上一帧位移在目标方向的投影、夹 ±8、手指接管清零；翻牌从 `getComputedStyle` 反解角度续转（矩阵插值对 `rotateY(90deg)` 会整段退化成跳变）。点击反馈 ≤16 ms、连按速度最低点 >0.2×峰值 待生产构建跑探针~~ |
| ~~M2-23~~ | ~~手势即进度：交互式转场~~ | ~~「点磁贴 → 进集合页」的按下抬起 + 压暗 + 拖拽 scrub + 末速提交 / 回弹；ESC 阶梯不动。~~ | ~~2–3 天~~ | ~~已完成（2026-11-25，`0d564d14b` + 2 条回归单测；读数见 `plans/m2-23-24-probes.md`）~~ |
| ~~M2-24~~ | ~~首帧预取与预合成~~ | ~~按下后把下一层首屏封面解码到 256 档并离屏合成。~~ | ~~1.5 天~~ | ~~**已否证并关闭（2026-11-25，`a657ca7fe`）**：新层出现前 212.5 ms 里 `ImageDecodeTask` 为 0、合成器 Commit 仅 1.9 ms，成本全在提交链，预取没有对象~~ |
| ~~M2-25~~ | ~~动画词汇表与可暂停时间轴~~ | ~~时长散在 `wallHandoff`（150/210/420/780/180）、`wallLayer`（620/180/500/900）、`capsuleTiming`、`settings/kit/motion`、`useWallCameraPan`（0.42），阶段靠 `setTimeout` 串。收成 `src/motion/tokens.ts` + `--mt-*` 变量 + 一条 `timeline`（speed/timeOffset/pause），不动组件实现~~ | ~~1 天~~ | ~~已完成：`src/motion/tokens.ts`（30 个时长 / 6 条 ease / 2 条 spring，镜像成 `--mt-*`，`index.tsx` 首帧前调一次）+ `src/motion/timeline.ts`（虚拟毫秒 + 单个 setTimeout，`at/pause/resume/setSpeed`，wallLayer 的两个 `setTimeout` 已换成它的 Stage），单测 11 条（`timeline` 5 + `tokens` 6：时长整数、缓动 x 在 [0,1]、CSS 镜像 kebab 化守恒、`--mt-dur-wall-return-fade` 与 token 同数、弹簧阻尼比 0.3–1.05）；10 个文件只换引用未改行为。UI 层字面量 489→465 处（176→170 文件），CSS 微过渡**没有**搬——那会把一处改成两处对表，理由见 plan §4.6 落地~~ |
| ~~M2-26~~ | ~~胶囊六槽位与两个齿轮的收口~~ | ~~胶囊右侧原来只有 2 颗能换（`player_control_slot_primary/secondary`），其余 6 颗由程序按 14 天半衰频次自动挑；首页墙工具面板与播放页面板齿轮各开一份功能重复的浮层。改法：六个槽位全部用户可换（新键 `player_control_slots_v2`，`PlayerControlSlotActionId` 加 `subtitles` / `visualizer`），自动挑选（`capsuleQuickActionSelection.ts`）退役；歌名右侧两颗单独存档（`player_control_title_slots_v1`，默认 `like` / `lyrics-timeline`），默认六格 `volume/loop/queue/shuffle/subtitles/visualizer`（改 `queue` 避免与标题两颗重复）；首页墙工具面板、队列浮岛、队列拖拽、播放页齿轮全删，功能改走命令面板（`panel-open` 等六条）与设置页「播放页 → 底部界面」两行；旧两键只读迁移到标题两颗、不删键~~ | ~~原估 1–1.5 天~~ | ~~**已完成 2026-11-18 深夜（`d3bd38383` + `e87722ece`），六处收尾全部关闭**：① `fbcb129f3`（标题两颗改用自己那份 setter）；②③④⑤ `1745594d9`（设置页文案、孤儿开关、四语旧文案、死 CSS/`wallTools` 文案/`capsuleAction`/53 条孤儿抑制）；⑥ `test/unit/playerControlSlots/`（`defaults` / `migration` / `editing` 三份 + 建议组件用例）。原始记录如下：① 标题两颗的右键 / 长按 / picker 选择写进了六格存档（`usePlayerControlSlotCustomization.ts:22` 固定取六格 setter，`FloatingPlayerControls.tsx:250,252` 两个实例共用），标题存档刷新后不变；② 设置页标题行文案错用 `options.playerControlSlotsDesc`（`PlayerPage.tsx:264`，正确的 `playerControlTitleSlotsDesc` 四语都有却没人用）；③ `showOpenPanelCloseButton` 已成孤儿开关、`hidePlayerRightPanelButton` 语义只剩命令面板滑轨；④ `settings-player-control-slots` 命令四语文案仍写「进度条右侧两个按钮」（zh-CN.ts:711）；⑤ 死物：`capsule.css:425-461` 的 `.capsule__quick*`、四语 `wallTools` 命名空间（约 40 键）、`eslint-suppressions.json:4933/4938/4943/4961` 仍列已删文件、`capsuleAction` 标记已无消费者；⑥ 槽位单测缺失（计划 S1 的 `test/unit/playerControlSlots/` 未建，迁移 / 越界 / 互换 / 标题存档均无覆盖）；**已完成 2026-11-19**（`1745594d9` 六处收尾、`cb825a580` 记档）~~ |
| ~~M2-27~~ | ~~命令面板 C 档：从「能搜」到「键盘能做完」~~ | ~~只读盘点（§4.20）：注册约 125 条命令、35 条是设置开关、8 块 surface 里 2 块是对话框/编辑器级别、7 条假命令、8 个激活入口（反引号从未绑定）。三刀：**a 清账**（删胶囊 tooltip、补 `ui.openCommandPalette` 四语键、删 7 条假命令与死 picker，0.5 天）；**b 搬出与合并**（歌词导出回对话框、歌词分段进面板页签、21 条直选变体合并成 2 个 picker，1–2 天）；**c 入口与键盘**（反引号做第二入口、入口 8→5、35 条开关收到 8 条、补 6 组键盘缺口，2–3 天）~~ | ~~3.5–5.5 天~~ | ~~**已完成 2026-11-19**（合并 `7c9faa791`：删 8 条假命令、开关命令 28→8、4 块 surface 搬出面板（歌词导出回对话框、分词进面板页签、库套件选择器删除）、入口 8→5、反引号成为第二入口；`49fe12724` 补齐门禁对齐）~~ |
| ~~M2-28~~ | ~~分轨 / 人声分离的可发现性（2026-11-20 用户报「找不到入口」）~~ | ~~入口现状（全部只读核实）：**唯一完整 UI** 是音效窗口里的 `StemMixerSection`（`src/components/panelTab/AudioEqualizerDialog.tsx:223`），而音效窗口要先进播放页右侧面板的「控件」页点「音频效果器」磁贴（`src/components/panelTab/controls/SoundTiles.tsx:74-76` → `openAudioEqualizer`），或命令面板 `playback-equalizer`；设置里只有一行「音轨分离（分轨调音台）」+「打开」按钮（`src/components/modal/settings/pages/PlaybackPage.tsx:276-277` → `openAudioEqualizerAt('stemMixer')`，会滚到那一节）；命令面板另有 4 条只有开关/预设的 `stem-mixer-toggle`/`-karaoke`/`-vocals`/`-reset`（`settingsCommands.ts:148-183`），**没有一条「打开分轨界面」的命令**。四刀：①新增命令 `stem-mixer-open`（`openAudioEqualizerAt('stemMixer')`）并入 `DEFAULT_LANDING_COMMAND_IDS` 之外的可搜项；②胶囊六槽位动作集加 `stem-mixer`（按下打开音效窗口到分轨，复用 `PLAYER_CONTROL_SLOT_OPTIONS` 与 `PONDER` 之外的图标）；③文案改名与指路：「音轨分离（分轨调音台）」→「人声分离 / 伴奏（分轨调音台）」，desc 补「入口在音效窗口最下方」；④首次可用时一次性提示。不做：不改 `StemMixerSection` 内部布局、不给它单开窗口~~ | ~~0.5–1 天~~ | ~~**已并入 M2-29 刀②**（成为「音频输出」下的一条二级命令）；保留编号仅作追溯~~ |
| ~~M2-29~~ | ~~**命令面板 D 档（菜单化）**~~ | ~~2026-11-20 需求定稿。**根层** = 7 个固定一级菜单（前往 / 播放与队列 / 喜爱与歌单 / 外观与视图 / 歌词与可视化 / 音频输出 / 设置与工具）+ 3 个自定义槽位（只钉二级命令）+ 1 条最近使用；行右提示：一级菜单 `›`、槽位与命令显示快捷键或 `↩ 执行`。**键盘**：`` ` `` 与 Ctrl/Cmd+K 等价、打开即在根层；↑↓ 移动、Enter 进入/执行、Esc 回一级再关闭；根层打字=全局搜索（保留索引与拼音/别名），二级打字=过滤本层（退格清空回全量）。**层级**：只有两级；叶子=命令，执行后关闭面板并打开该命令自己的真实窗口（设置页 / 音效窗口 / 可视化 picker / 歌词页签 / 歌词导出对话框）。**surface 全部退场**：`executeModeSurface`→直接切换、`queueSurface`→二级输入过滤跳曲、`pickerSurface` 提升为独立对话框、`filterViewSurface` 的 inline 保留（它长在墙上）。**音量 C 方案**：二级给 +5% / −5% / 静音 / 满格 / 半格五条叶子，长按或再按一次弹胶囊浮动滑杆。**槽位与胶囊 6+2 不共享**（各管各的）。实现：静态树 `PALETTE_MENUS`（深度 2、叶子必须已注册、无环、不重复）+ `pinnedCommandPreferences` v1→v2（3 槽）+ 最近使用 1 条；命令 id 一律不动~~ | ~~3–4 天（三刀）~~ | ~~**已完成 2026-11-20 午后**（`feat/palette-d` @ `e7f6d4728` 合入 `31e84268c`，11 提交 / 32 文件 +662/−5784：7 菜单 + 3 槽位 + 1 最近使用 + 2 页脚；删 `executeModeSurface`/`queueSurface` 两套四文件、execute-mode 入口退场、面板内 surface 3 块 → 1 块 inline；`pickerSurface` 仍 inline、存储键仍是 `_v1` 无 v2 迁移，与需求书的偏差记在日志；`a96a5a60a` 补回被 `showMenuList` 吞掉的 pinned 行与最近使用行，`6180eeec2` 清越南语残留）~~ |
| ~~**M2-30**~~ | ~~**历史看板墙**~~ | ~~2026-11-20 与用户逐条定稿：~~ **已完成 2026-11-21（`bb03fa2ff`，V0–V5 全部落地，见 §4.24 落地记录）**。原方案：把侧栏里的九块历史小字做成一面能逛的看板——Bravais 集合层里「左海报（阅读）+ 右门卡墙（无限循环）」，点门卡打开各自独立的虚拟集合（TOP10/30/100 与最近收听都是虚拟专辑，复用专辑海报与专辑墙马赛克；艺人/专辑榜复用首页视图 + 来源过滤）。统计窗口默认 90 天、设置里 7/30/90/365，全部按天算。技术约束：无限循环下 key 唯一且高亮只认第一轮；虚拟集合不落盘。分刀 V0–V5，见 [plans/history-board.md](plans/history-board.md) | 2.5–4 天 | **V0–V3 已落并合入 main `1cb44926b`**（数据层 `6d9fc6d15`、海报进缝 `98b6aea10`、首页第五区 `554a7e6b0`、窗口设置 `961633b8f`、门卡口径 `817e849ee`/`7afa6ac46`、虚拟专辑 `cbc02f35d`/`c4397deda`、艺人/专辑榜过滤 `3a378a6d3`）；| 已完成（V4 口径与 V5 视觉打磨都在 11-21 白天落地） |
| ~~M2-31~~ | ~~**设置菜单整合（2026-11-23 拍板）**~~ | ~~现状 11 页 / 195 项 / 24 卡：左栏 4 组 + 帮助。拍板三件：①「音乐」拆成音频/歌词两条线；②探索入口救回（`showHomeTabExplore` 目前零消费者）；③AI 孤儿页注册进「高级」并允许**唯一**出网点（主进程 IPC + `safeStorage` + `check-offline` ALLOW + AGENTS/契约改写，CSP 不动）。含删 9 项死配置、5 处文案、4 类挪动、Reveal 收口。详见 plans/settings-consolidation.md~~ | ~~4–4.5 天~~ | ~~2026-11-23 任务书已出，未开工~~ |
| ~~**M2-32**~~ | ~~**数据安全与授权恢复（2026-11-23 审计，P0）**~~ | ~~五条都已在 2026-11-24 落地：①清缓存保留库状态——`src/services/repositories/cacheRepository.ts` 的 `LIBRARY_STATE_CACHE_KEYS` / `LIBRARY_STATE_CACHE_PREFIXES` 与 `isLibraryStateCacheKey()`，`clearCacheTables()` 无条件跳过 `local_dir_handles` 与 `local_snapshot_*`，所以「清缓存」不再丢目录授权；②备份恢复后能重绑——`backupImport` 返回 `needsRebind` 与 `rebindRoots`，存储页据此逐根 `rebindRoot`（`importFolder(root)` 同名根复用、不新建行）；③导入不再覆盖——`c8874bf9f` 歌曲只补缺、entities/assignments 与歌单改为合并，收藏歌单按 kind 去重合并；④读失败不再清歌单——库读取异常不再返回空数组参与失效判定（`c8874bf9f`「keep the library readable」）；⑤备份补全——包里已有 `play_events` / `play_daily`（明细三年、日表永久）与四语设置。遗留（不阻塞）：设置只导出 `web:` / `folia_` 前缀的键，裸名 store 键还不在包里。~~ | ~~3–4 天~~ | ~~已完成 2026-11-24（`c8874bf9f` + 本次复核）~~ |
| ~~**M2-33**~~ | ~~**播放一致性（2026-11-23 审计，P1）**~~ | ~~四条都已落地：①起播失败真的播下一首——`bb8164f8b` 把「只移动游标」换成 `handleNextTrack`（`queue.advance()` + `startSongOnItsRoute`）；②停止不被在途加载拉起——`useLocalAudio` 的 `stop()` 现在递增 `loadId`，失败分支也检查代际并返回 `superseded`（`bb8164f8b`）；③编辑队列后游标停在原位——`37a0fcce2` 删除歌曲后按新顺序修正游标，下一首不再错位；④收藏歌单两份——备份导入按 kind 合并去重（`c8874bf9f`）。~~ | ~~1.5–2 天~~ | ~~已完成 2026-11-24（`bb8164f8b` / `37a0fcce2`）~~ |
| ~~**M2-34**~~ | ~~**扫描与随机队列（2026-11-23 审计，P2；2026-11-24 复核后缩小）**~~ | ~~2026-11-24 完成 A1 与 A2：`6427eaf10` 目录/点文件事件不再被扩展名白名单丢掉（`Vol.1`、`.foliaignore` 这类「看起来像扩展名」的名字，appeared/disappeared 只拦 `IGNORED_EXTENSIONS` 与已知系统点文件），`406c054d4` 随机队列重建从 O(n²) 改 `Set`（两万首 31 ms → 一次遍历，单测钉住 <10 ms）。**A3（按 watcher 报的路径增量重扫）未做**：它要穿过 `importFolder` → `importFolderContents` → `collectImportDiffPlan` 三层，把 `changedPaths` 变成「只重读这些文件」还得同时保住新增/删除的发现，半途改会留一条「扫描看起来更快但漏歌」的路——按任务书「可选」留着，等真正觉得扫描慢时整条一次做完（计划见 `plans/m2-34-35-taskbook.md` A3）。~~ | ~~0.5–1 天~~ | ~~已完成 2026-11-24（A3 未做）~~ |
| ~~**M2-35**~~ | ~~**命令面板逐条整改（2026-11-23 盘点）**~~ | ~~2026-11-24 四刀全落：`8b2b7442d` 状态已满足不再静默消失，改 `disabledReason` 灰行并说明原因（三个播放视图、五个 GPU 偏好、两个过渡模式、主题来源、快速主题编辑器、桌面歌词接口、清空队列、两条歌词导出）；surface 命令在菜单/固定行回车不再空转（`paletteCommandAction` 分 input/surface/execute）；九条设置命令落到行（`settings-storage` 与 `settings-local-library-watch` 原来落错页）；一级分组 7 组 → 8 组（播放控制 / 队列 / 曲库与导航 / 歌词 / 音质与输出 / 外观与动效 / 数据与备份 / 设置深链）。**分组口径按现实改了**：214 条命令八等分也是每组 27 条，「每组 ≤12」只有把菜单变成精选门才成立——所以菜单只摆手挑的 ≤12 条，`menuIdForCommand` 仍保证每条命令恰好一家，二级里一打字就回到全家桶搜索，根层「全部命令」与搜索框是完整目录。`search-*` 的 `typeSomethingFirst` 未做：`disabledReason` 拿不到输入，硬加会让搜索行永远置灰。~~ | ~~1.5 天~~ | ~~已完成 2026-11-24~~ |
| ~~**M2-36**~~ | ~~**分轨调音台入口可发现性**~~ | ~~2026-11-24 由音频工作台一并解决：入口变成胶囊「音频处理」按钮、两个槽位动作（`audio-panel` / `stem-mixer`）、命令面板 6 条、设置页「声音」卡片；`RemixSection` 复用 `StemMixerSection`，不可用时仍由它显示禁用原因（Web 引擎 / WebGPU / ≤20 分钟 / 非 automix）。遗留（不阻塞）：分轨成功后的一次性提示未做。~~ | ~~0.5–1 天~~ | ~~已完成 2026-11-24（`6173e21f7`）~~ |
| ~~**M2-37**~~ | ~~**分轨调音台：胶囊入口 + 悬浮面板 + 临时切 Web**~~ | ~~S1 浮层与入口（`3af6916bf`：`useStemMixerPanelStore`、`StemMixerPanel`、浮层 id `stem-mixer`、胶囊按钮、命令与设置页改指向）；S2 打开自动 `toWeb`、关闭按拍板 C 弹二选（默认「这一首用 Web 播完」）并把当前曲送回 HiFi（`b71dcbdb1`：`installHifiRouteSwap` / `moveCurrentSongBackToHifi`，既有 HiFi 路径一行未改）。「记住我的选择」按拍板不做（每次都问）。~~ | ~~1–1.5 天~~ | ~~已完成 2026-11-24~~ |
| ~~**M2-38**~~ | ~~**音频处理工作台（2026-11-24 规划并收口）**~~ | ~~音频处理原先散在五处，收进一个 860×620 浮层：五分区按意图排（听感 / 改造这首 / 衔接 / 看这首 / 输出），`useAudioWorkspaceStore` 记开关与分区，壳复用 `FloatingPanelFrame`（`overlay-panel` 玻璃、`scrim="none"`），顶部常驻快速条（音量 / 均衡 / 预设 / 伴奏 / 人声 / 输出胶囊），`AudioSectionBody` 只挂当前分区（其余不订阅、不跑计时器）。`useAudioEqualizerDraft` 与旧窗共用同一份草稿；旧音效窗保留一版、标「将移除」并给跳转按钮。入口：胶囊改名「音频处理」、命令 6 条（总入口 + 五条深链，`audio-` 前缀归 audio 菜单）、槽位 `audio-panel` / `stem-mixer`、设置页「声音」卡片。验收读数：tsc 0、`test/unit` 813 文件 / 9,708 通过 / 22 跳过、dedicatus 新问题 0（基线 38）、offline 0、check-glass 0 new。遗留：P4 的 HiFi 影子频谱未开工（`Inspect` 区如实标注），观察区只做实时频谱与拍点。~~ | ~~10 天（P4 观察区 2.5 天可后置）~~ | ~~已完成 2026-11-24（`6173e21f7`）~~ |
| ~~**M2-39**~~ | ~~**远程窗改迷你播放器（2026-11-26 完成）**~~ | ~~整窗重构成一张卡：玻璃队列、星标加歌单、可拖拽、Windows acrylic 第四背景、aura 透出桌面（`4b0f8d70e`、`08813630a`、`c292e7cfa`、`b0a0b336a`、`edc0ca340`、`7c6bd558d`）。剩真机验收（多显示器 / 高 DPI / 触屏）。~~ | ~~1.5 天~~ | ~~M2-31~~ |
| ~~**M2-31**~~ | ~~**歌词读取可靠性（热修）**~~ | ~~2026-11-21 用户报「大部分歌曲有歌词却经常读不到，原先有歌词的歌放过几次也会没」。根因三层：①手动钉住的歌词来源失效后永久 `return null`，不再回退；②首屏摘要（`stripSongPayloads`）被当整行写回，把 `embeddedLyricsContent` 擦成空；③「重构元数据」复用同一条 rescan 快路径，第二次点击必然全部跳过。已完成（`bb03fa2ff`）：口径改为「数据库优先、优先级只在内嵌/外挂之间、无在线来源」；播放时自愈（正文空则按文件句柄重读并写回）；「重构元数据」= 强制重读；防擦上移到 `assignImportedSongsInTransaction`；新增审计脚本 `dev/audit/lyrics-coverage.mjs`（全库对比 1,585 行，仅 1 首正文被擦、1 首文件解析失败）。~~ | ~~1 天~~ | ~~已完成~~ |

## 四、M3 特性

| 编号 | 事项 | 内容 | 估时 | 依赖 |
|---|---|---|---|---|
| M3-01 | HiFi 影子频谱（原 C0） | HiFi 一开可视化没数据；mpv 真读盘（自读文件、磁盘根、4 MB 流、wasapi）已通。实验见 plans/hifi-spectrum.md。**2026-11-18 已落外围**：`src/services/formatSupport.ts` 统一格式清单（浏览器可解 / 需 HiFi 两组）、`resolvePlaybackRoute` 给出 `needsHifi` 结构化原因、播放失败时为 mpv-only 文件提示「这种格式需要 HiFi 引擎」并给一键重试；影子频谱本体未动 | 4–6 h | 无 |
| ~~M3-02~~ | 播放历史库（原 C1） | 拆成 M3-02a–e（见 4.1）：表结构、写入器、查询层、dashboard、旧读法收口；它是熟悉 / 陌生、备份、逐字歌词的前置 | 3.5–4 天 | **已完成（2026-11-19）**：`0b9876b08` / `3a4256c8e` / `acf5350ba` / `127aa0234` + `d7bd339fa` / `9cce01d2f` + `363039610`；各刀验收见 4.1；**Dexie 1.4** 另加 `local_music_tombstones`（`adb8607d8` 文件移动认回原行、`c7bc43fa2` 删除后回来的文件认领旧 id） |
| ~~M3-03~~ | ~~备份 zip（原 C2 + S-4）~~ | ~~已完成（`c0cf8c55e`）：`src/services/backup/backupFormat.ts` 定四文件格式（`manifest/settings/library/playlists`，`BACKUP_SCHEMA_VERSION = 1`，更旧的包拒收、更新的包给明确拒绝文案），`backupExport.ts` 用现成的 `fflate` 打包（不引新依赖），`backupImport.ts` 按 id 去重合并、重名歌单改名、导入后引导重绑文件夹；设置页两颗按钮 + 版本门 + 确认对话框都在；`test/unit/services/backupRoundtrip.test.ts` 覆盖往返~~ | ~~3–4 h~~ | ~~已完成~~ |
| M3-04 | 逐字歌词生成（原 C3） | 读/解析/渲染链齐全，缺「用音频算每个字的时间」。**2026-11-26 拍板**：放开依赖（允许 npm 依赖 + 随包百 MB 模型，运行时仍须零出网）、默认关（歌曲信息面板单曲开关 + 设置页按歌单批量生成）、结果写回 `.fia` 侧车（绝不覆盖用户 .lrc/.ttml）。规格 [plans/m3-04-lyrics.md](plans/m3-04-lyrics.md)，对齐栈探针 plans/m3-04-align-probe.md | ~~5–6.5 天~~ **四刀已落（2026-11-26，`48b7164fc`），剩 1.5–2 天**：中文 −91 ms 标定、真人歌声抽验、两处 UI 开窗、utilityProcess 与打包冒烟；侧车通道待拍板。原估（探针已定选型：sherpa-onnx + MFA，英 49.5 + 中 35.7 MiB 模型、4 分钟曲 3.7 s） | M3-02a |
| ~~M3-04b~~ | ~~真正的强制对齐（可选，需拍板）~~ | 2026-11-26 已并入 M3-04：用户拍板放开依赖，强制对齐成为首选路线；无模型/无 GPU 时退回「起音 + 单调 DP」启发式（见 m3-04-lyrics.md §四） | — | M3-04 |
| M3-05 | 伴奏模式（原「伴奏 / K 歌」，K 歌部分已砍） | **2026-12-01 用户拍板边界**：麦克风采集 / 监听 / 回声抑制 / 实时人声混音 / 延迟校准属于**播放设备侧**（声卡、调音台、KTV 一体机、外部 DSP），播放器只负责「把伴奏放出来、导出来」。⇒ 不做 `getUserMedia`、不做混音台。**2026-12-01 已完成 K6 导出伴奏**（`14feb7ab1`）：边播边录 → `(原混音 − 人声)` → 16-bit / 44.1 kHz 立体声 WAV → `userData/artifacts/stems/<aa>/<sha256>.wav` + 「在文件夹中显示」；WebCodecs 在当前 Electron 只有 opus 编码（flac / aac / mp3 / pcm-s16 均不支持），故本版不产 FLAC。剩两刀（**1.5–2 天**）：**K1′** 起播预热与门禁（`separating` 相位会透传原曲，伴奏模式要先备好第一窗；`blocked` 时入口给原因）、**K5′** 伴奏模式画面（原声 ↔ 伴奏滑杆 + 逐字歌词 + 大字/台面排版）。K4 逐字对齐已由 M3-04 覆盖，不再单列。规格 [plans/karaoke.md](plans/karaoke.md) §九 | ~~4.5–6.5 天~~ 剩 1.5–2 天 | M1-02（已完成） |
| ~~M3-06~~ | ~~本地探索（原 C5）~~ | ~~拆成 a–d：**a（随机探索页）、b（熟悉 / 陌生）已完成**；**c 主体已落（2026-11-26 起：七个探索歌单页 + 默认「最喜爱的」）**。剩 c 的 P0/P2（存为歌单 / 加入队列 / 这首不要 / 场景档 / 每日一签）与 d（听歌年鉴，等满一年数据）**转发布后**（§十二）~~ | ~~8–10 天~~ 0 | ~~主体完成 / 余项发布后~~ |
| ~~M3-07~~ | ~~歌词搜索~~ **已完成 `41a85c799`（2026-11-26）**：剥时间戳/标签后按 token 做 AND 子串，worker 按需扫描（不建常驻索引），结果按曲聚合；磁贴「歌词命中」徽标、列表行显示命中行并高亮命中词，点击落到首个命中行；开关是缝工具行第五颗，只在「全部 / 单曲」范围可点，地址 `lyrics=1` 可回放。详见 [plans/search.md](plans/search.md) 第十一节 | ~~2–3 天~~ 0 | M2-08 的 S1 |
| ~~M3-08~~ | ~~智能歌单（内置五个）~~ | ~~**已由 M3-06c 取代（2026-11-27 用户决定）**：智能歌单已在探索页完成（七种阅读顺序、默认「最喜爱的」），普通歌单里不再重复引入；五个内置清单 **不做**，避免两处维护、两处口径~~ | ~~2–3 天~~ 0 | ~~已取消~~ |
| ~~M3-09~~ | **歌单备份与跨应用重建** | ✅ 2026-11-26 四刀落地（`b1a9c7458` EXTINF / `15cb0fd72` 五层找回 / `18b2a4a86` 未解析灰行 / `b89babf30` 四组报告）：候选不自动接受、模糊 ≥0.85 只给候选、灰行只在列表；「选择文件」等 IPC 仅占位，详见 [plans/playlists.md](plans/playlists.md) §十 | ~~4–5 天~~ 0 | M2-09 |
| ~~M3-10~~ | ~~文字教程内容补充~~ | ~~正文草稿已落在 `docs/help/`……接进设置 → 帮助的教程页~~ | ~~1–2 天（接线）+ 持续~~ | ~~已完成 2026-11-27（`ac7c73e0b`）：8 篇正文以 `?raw` 进包、`src/utils/help/markdown.ts` 解析、`MarkdownArticle`/`TutorialReader` 渲染，帮助页顶部是目录、点进去整页读；内链切章、外链走 `openOutsideLink`、非中文只加一句提示、不做机翻；不做 Ponder 那套动画。之后按「用户问一次补一篇」维护 Markdown~~ |
| ~~M3-11~~ | **XSPF 读写** | ✅ 2026-11-27 落地（`362eff251` 解析器 + `1f1d71fcb` 接线）：读 `location` / `title` / `creator` / `album` / `duration`（毫秒→秒只在这一处），不引 XML DOM；`fileSize` 走私有命名空间 `<meta>`，自己的文件再导入仍带强指纹；导入按扩展名与「以 `<playlist` 开头」分流，匹配 / 灰行 / 候选 / 报告与 M3U8 同一条路；导出在歌单「⋯」多一条「导出 XSPF」（单独能力 `exportPlaylistXspf`），M3U8 保留。详见 [plans/playlists.md](plans/playlists.md) §十一 | ~~1.5–2 天~~ 0 | ~~M3-09~~ |
| M3-12 | **无损输出自持（Rust sidecar）** | **2026-11-18 拍板走第三条路 A**：Windows 上自己持有音频输出——Rust sidecar（`symphonia` 解码 + `wasapi` 独占/共享 + `IMMNotificationClient` 热插拔），主进程用命名管道驱动，`hifi:*` IPC 表面不变、渲染层零改动，`hifi_transport` 一个键切回 mpv。**bit-perfect 四条成立条件**：独占 + 端点支持源采样率 + 整数直通 + 软件音量不介入；四条同时成立才点亮“直连”，缺哪条在徽标与信号链面板写明。已拍板：直连时软件音量让位设备音量；蓝牙 A2DP 永远不能 bit-perfect，走「诚实共享」并在徽标写明。阶段：**P0** sidecar 共享播 FLAC/WAV/MP3 + 管道（3–5 天）→ **P0.5 环境自检**（L0 枚举/L1 能力/L2 占用/L3 实流四级探测、择优五级顺序、自修复动作表、四种诚实降级说法，1–2 天）→ **P1** 独占 + 端点能力探测 + 整数直通 + 徽标三态（5–8 天）→ **P2** 热插拔四事件四策略（3–4 天）→ **P3** ALAC/AAC/OGG + DSD/DoP（5–8 天）→ **P4** gapless + automix 对齐 + 删 mpv 独占与 Linux 侧（4–6 天）。**止血先做（2 小时）**：`folia_hifi_exclusive` 默认改 false + 设置页说明，等自持输出上线再开（实测独占 seek 后 8 秒 under-run 105–315，共享 0）。协议、设备矩阵、热插拔策略、环境自检（§十二）、P0 详细任务书见 plans/hifi-transport.md。**mpv 侧止血已落地（2026-11-18 合并，4 笔）**：`a00f37c60` seek 按下先切共享、安静 2.5 s 回原生（退避 2.5/5/10/15 s，断口 0.22/0.36 s）、~~`607b68931` 独占乘回端点音量~~（**2026-11-19 已撤销**：端点音量是硬件音量（`QueryHardwareSupport` = 0x7），独占照样被衰减，这层补偿让同一层音量被乘两次、端点在 10% 时叠加约 −40 dB，表现为「进度条在走但听不到声音」；音量现在只有一条路，见 [plans/hifi-volume.md](plans/hifi-volume.md)）、`03448cd15` 端点建不出来时重启 Audiosrv / AudioEndpointBuilder（每首只自动一次、不重写用户设置）、`70d8cf4c3` + `48a853844` 徽标定宽 104×20 与八枚字形。⇒ 走 sidecar 的理由更充分：要 bit-perfect 就不能让软件音量留在路径上。**2026-11-19 更正与拍板**：mpv 独占 seek 卡的直接原因是我们自己的「跳转后回独占」（mid-session 改 `audio-exclusive` 会把 WASAPI 流弄坏，此后持续 under-run，换歌也带过去），已删掉 re-arm、改成跳转后 `ao-reload` 重建输出（断口 64 ms，保住 bit-perfect），见 `7c5194e67` 与 [plans/hifi-exclusive-seek.md](plans/hifi-exclusive-seek.md) 文末对照表。**用户拍板 M3-12 提前**：它排在 M3 首位，P0 一周内出声，P1 就拿到「真 bit-perfect + 诚实降级」，其余 M3 特性排在它之后。**2026-11-19 可见性六项**：退共享给一次渲染端通知（快照带 `exclusiveFallback` 标记）、DoP 与独占联动（关独占即禁用 DoP，退共享即清 `audio-spdif`）、设备占用安静重试 1/2/4 s 后才停住、设置「本次会话」行显示引擎/输出模式/状态、`exclusiveDesc` 与徽标 tooltip 补「会自动退回共享」，见 [plans/hifi-exclusive-seek.md](plans/hifi-exclusive-seek.md) 末节 **2026-11-19 音量更正**：删掉端点音量折算（`exclusiveVolumeFor` / `refreshEndpointVolume` / `ao-volume` 监听），音量只剩一条路——软件音量关 → mpv 恒 100、样本原样送 DAC（响度交给系统/DAC 的硬件音量），开 → `∛(应用音量)` 且信号链标「已转换」；「本次会话」行会写出音量归属。**硬件音量接管滑块并入 P1 的能力位**（`hardware` / `software` / `none` 三档，探测 `IAudioEndpointVolume::QueryHardwareSupport`，mpv 做不到这件事已实测），见 [plans/hifi-volume.md](plans/hifi-volume.md)。 | 21–29 天（P0–P4） | **M3 首位**（P0 可立即开工）  —— **2026-11-25 外部评审后**：DoP 残留按 P0 修掉（`spdifFor(config, exclusive)` 单出口 + 退共享事务 + 回独占才补 `audio-spdif`）；M3-12 从「排 M3 首位」改为**实验结论驱动、有条件开工**：先跑 `dev/perf/app/probe-ao-lifecycle.mjs`（A–E 五组）拿到 AO 生命周期数据，再决定是继续留 mpv 还是转 Rust sidecar。 —— **2026-11-25 实测**：`ao-reload` 是真重建（`Uninit wasapi` → `IAudioClient::Initialize`）；雪崩来自「独占流上 seek」（2.5 s 内 210 条 under-run、Device delay −338 ms），seek 后立刻重建可压到 0–4 条，代价 250–430 ms 断口。⇒ 「保留独占、seek 后重建」成为候选方案（建议先做隐藏开关，默认仍退共享）。|
| M3-13 | **喜爱度引擎与探索队列**（新） | 2026-11-21 定稿：每首歌两条 0–100 分（`recent` 近期、`history` 历史高水位），线性证据 + 按天懒衰减 + 日帽；采样用 Gumbel-top-k，四种模式收敛为一个「探索比例」旋钮（熟悉 5 / 平衡 15 / 陌生 60 / 随机 100%），另一根「口味基准：最近 ↔ 长期」只作用于熟悉模式；点赞/点踩每日各 10 次、长按「不喜欢」扣历史并冷却 30 天。Dexie 1.5 新增 `song_affinity`，`play_events` 补 `sessionId` / `playSource` / `skipKind`。见 [plans/taste-affinity.md](plans/taste-affinity.md)；**S1–S5 已于 2026-11-25 复核为已落地**（见 §4.25 复核行），**S6 转发布后**（§十二） | ~~7–9 天~~ 剩 1–1.5 天（S6，发布后） | M3-02（已完成） |
| ~~M3-14~~ | ~~**HiFi 输出生命周期管理**~~ | ~~四维状态模型、实际输出证据链、切歌阶段与代次、`outputRecovery` 有限重试协调者；不做改重建核心 / 动 DoP / 调 buffer / 迁 BASS。~~ | ~~4–4.5 天~~ | ~~S0–S3 已落并合并（`2c4905c1b`）；S4 真机探针已完成（300 次回归矩阵 + 20 分钟 / 5 分钟两条 soak，见 [plans/hifi-night-verify-report.md](plans/hifi-night-verify-report.md)）。三个口味题保持现状不动~~ |
| ~~M3-15~~ | ~~**输出不中断（stream silence）**~~ | ~~mpv `--audio-stream-silence=yes` + 「seek 落地时输出仍独占就不 `ao-reload`」，让 seek / 暂停期间设备不关；默认开启，带 `streamSilence` 回退开关。~~ | ~~1–1.5 天~~ | ~~已完成（`0f347739c` + 四臂对照与 soak，见 [plans/hifi-stream-silence-report.md](plans/hifi-stream-silence-report.md)）；**2026-11-26 用户试播确认「真实听感完美」**~~ |
| ~~M3-16~~ | ~~**输出连续性回归矩阵**~~ | ~~七类状态竞争场景固化成可复跑套件，每格记 `audioClientInit` / `bufferAlignmentRetry` / `aoRecreate` / `outputParamsLost` / `exclusiveLost` / `audibleGlitch`。~~ | ~~2 天~~ | ~~已完成 2026-11-26 通宵（`7deb560e2`/`0a39ed09e`）：七场景 300 次，`exclusiveLost=0`、`aoRecreate=0`~~ |
| ~~M3-17~~ | ~~**多格式 PCM 回归**~~ | ~~六种规格 FLAC + 每格式 20 seek / 5 暂停 / 2 长暂停 / 5 跨格式。~~ | ~~1.5 天~~ | ~~已完成 2026-11-26（`7ff54653d`）：mpv 实测与声明一致、无尾垫、确定性可复现~~ |
| ~~M3-18~~ | ~~**真实 DAC 与未静音听感**~~ | ~~`muted:false` 正常播放盲听：seek 刺啦 / 首瞬态 / 暂停恢复爆音 / 采样率切换重锁 / 长播杂音。~~ | ~~1 天（人工）~~ | ~~**已验收（2026-11-26，用户：「真实听感完美」）**——Realtek 板载未静音实测通过；USB DAC 仍未测，需要时按本节清单补一次~~ |
| ~~M3-19~~ | ~~**DSD / DoP 独立验证**~~ | ~~DoP 是否仍走旧路径、是否会被送进共享 PCM 混音、PCM↔DoP 切换时 `audio-exclusive` / `audio-spdif` 是否正确、silence 在 DoP 下是否改变数据流。~~ | ~~1–1.5 天~~ | ~~已完成 2026-11-26（`b83a2a694`/`d29f9b8fd`），5/5 判据 PASS~~ |
| ~~M3-20~~ | ~~**bit-perfect 数值验证**~~ | ~~参数审计 → `silence=no/yes` 两版 PCM 导出逐字节比对 → 可选回环录音。~~ | ~~1 天~~ | ~~已完成 2026-11-26（`e95a5cad9`）：参数审计 30/30、PCM 35 段逐字节一致、FLAC 导出与 STREAMINFO MD5 一致；回环录音本机不可用~~ |
| ~~M3-21~~ | ~~**Seek→Pause 阶段建模**~~ | ~~把 `SEEK_SETTLING` / `PAUSED` 纳入输出阶段与 under-run 安全网；禁止用时间窗屏蔽替代阶段判断。~~ | ~~1.5–2 天~~ | ~~已落地并合并（`269dc3094`/`f9ab1ed9f`），190 次对照新旧指标持平、新阶段真实出现；该偶发残余未能复现，记为「已实现、未实盘证伪」~~ |
| ~~M3-22~~ | ~~**组件与权重自备化，设置里的「组件」页**~~ **已完成 `d2697f86f`（2026-11-27）**：七刀 = A1 目录形 manifest（`0be5a6b23` 已在 M3-04 落）/ A2 主进程组件清单 `056793f35` / A3 设置页 `5385c2902` / A4 导入 `44e8f6fd0` / A5 下载 `b7a377ce4` / A6 打包不随包 `d0ee5ae9b` / A7 mpv 行 `fe9982647`。用户目录优先、安装包兜底；下载只走 manifest 镜像并逐文件校验；mpv 只探测 + 指定路径；ffmpeg 因本仓无消费者不接（理由见 [plans/optional-assets.md](plans/optional-assets.md) §八）。剩 A1 的「`sherpa-onnx-node` 平台包半自备」未做——当前 Node 绑定仍随包，属后续单独一片 |
| ~~M3-23~~ | ~~**没有歌词的歌：听写出一份**~~ **已完成 `d30c60ff0`（2026-11-27）**：四刀 = analysis worker 的 `transcribe`（25 s 分块 + 去重 + filler 过滤，SenseVoice/Qwen3 同一 `kind`）、渲染侧 `asrLyricsRun` + 断行单调化、歌曲信息页「歌词草稿（听写）」行、设置批量（默认关、串行、可取消、跳过已有歌词并报数）。结果写曲库 `localLyricsContent`（`source:"asr"`，按 A 不写侧车）、永不覆盖已有歌词；模型走 M3-22 组件页 | **0 天**（原 3–4） | 真机抽验与许可核实见 plans/m3-23-asr-probe.md §十三 |
| ~~M3-24~~ | ~~**歌词工作台**~~ **已完成 `cc30945ac`（2026-11-27）**：五刀 = 草稿机制（`lyrics_draft_v1_` + TTL 7 天 / 200 条，生成不再直接写库）、工作台骨架（浮层 `lyrics-workspace` 860×620 + 五区 rail，命令面板 `lyrics-open`）、内容审核（改字/删行/合并 + 写库前 diff + 「机器识别」角标）、时间区（拖动行起点，`writeLineStarts` 夹在上一行与行末之间）、出口（胶囊槽位动作 19→20 + 批量失败逐条原因）。批量仍「生成完即接受」；逐字生成不标机器角标。**2026-12-01 定 D6（工作台汇拢，3.5–5 天，尚未开工）**：来源切换取代语种介绍 / 听写改为按需（无内嵌无导入时才提示）/ 草稿按歌名命名并可改名 / `asr` 与 `ai`、`manual` 分成各自角标 / 设置页两个批量入口搬进工作台 / 导出补齐 enhanced LRC·VTT·TTML·QRC·YRC·KRC（`.txt` 只进不出）、导入沿用现有 parser / 不做云端对齐与内嵌提取转写（理由见 [plans/lyrics-workspace.md](plans/lyrics-workspace.md) §十一） | **0 天**（原 6.5–9），D6 另计 **6–9 天**（2026-12-01 二轮定稿为**单曲五步流水线**：目标歌 → 现有歌词 → 听写/LLM 搜文本 + 翻译 → 时间轴（默认不覆盖）→ 逐字/保存导出；**批量生成整体下线**，刀单见 [plans/lyrics-workspace.md](plans/lyrics-workspace.md) §十三）（含 2026-12-01 补充的 AI 分工：云端 LLM = 润色 / 按元数据搜回歌词文本 / 翻译，本地 = 给任意文本配行级时间轴、行级升级逐字，刀单见 [plans/lyrics-workspace.md](plans/lyrics-workspace.md) §十二） | 规格见 [plans/lyrics-workspace.md](plans/lyrics-workspace.md) §十 | **2026-12-01 D6 进度**：D6-a 壳与目标歌 `55fb386dd`、D6-b 文本（听写 + 新 AI 任务 `lookup-lyrics` + 左右对照编辑）与 D6-c 翻译（`translate-lyrics`）`2af012841`、D6-d 行级对齐 UI `589bd8155`（后端 `cc58b3b96`）、D6-e 七格式导出 `8a7d5bc55`、D6-f 删批量 `0b7d5bb03`；工作台内单曲导入与首页「⋯」入口 c2d5cdcba（导入只落草稿）；剩七格式往返验收与人工开窗验收。2026-12-01 二轮 `41ca06b4c`：删左栏（与步骤条重复）、第 1 步改左右对照（左只读带时间轴、右可编辑候选，等高 + 同步滚动 + 候选按歌持久化）、第 2 步改「翻译」（逐行勾选，只翻/注音选中行，整段分块投喂，注解写回草稿；注音是新 AI 任务，提示词可在设置里改）。2026-12-01 四轮 `23e7f4836`：文案与来源切换较真（缺的来源 disabled）、四个取词渠道只填右栏不跳页、应用新词统一去第 2 步、去掉接受二次确认、竖轴可滚动且卡片即节点、对齐进度改百分比、暂停不再从头播、测试页可勾选行并按 0.1/0.5/1 秒步长上下微调 + 点轴跳转。
| M3-25 | **HiFi 影子频谱（新）** | 2026-11-28 采纳外部专家的 B2 方案并完成 P0 实测：辅助 mpv 用 `--ao=pcm` 离线整曲解码（**不打开音频设备**，日志只有 `AO: [pcm]`），主进程侧算 FFT、按主 mpv 的 `time-pos` 读预计算频谱。**不做实时流式同步**。实测：4:34 FLAC 解码 0.51 s（≈537×）、3:00 APE 1.23 s（≈145×）、两首并行 0.47 s。相对专家原方案三处修正：分析用 **44.1 kHz 单声道**（16 kHz 的 Nyquist 只有 8 kHz，会砍掉 `treble` 的 8–12 kHz 段，两条路由画面不一致）；缓存存 **64 段 uint8 + 5 个聚合量**（≈1.05 MB/曲，不存 1024 bin 全频谱）；PCM 阅后即焚、缓存进 `<userData>/cache/spectrum` 并 LRU 限 2 GB。切片 S0（已完成）→ S1 sidecar+FFT CLI 1–1.5 天 → S2 缓存与 IPC 1–1.5 天 → S3 渲染层桥接与占位降级 1–1.5 天 → S4 多格式与并发稳定性 0.5–1 天，合计 **3.5–5 天**。它取代 M3-01 的原始范围（M3-01 的格式清单与路由提示已落）。方案与验收见 [plans/hifi-shadow-spectrum.md](plans/hifi-shadow-spectrum.md) | ~~3.5–5 天~~ **S1/S2/S3 已落并合入 `main`（merge `aa1d404e0`，2026-11-30），剩 S4 0.5–1 天（多格式、长曲与真机）**；另记「1024 档缩略图失败回退 256」0.25 天 | 无（S3 依赖 HiFi 路由已在跑） |

### 4.1 M3-02 播放历史库（H0–H4）

| 编号 | 内容 | 估时 | 验收 |
|---|---|---|---|
| ~~M3-02a~~ | ~~**H0 表结构**~~ **已完成 `0b9876b08`（2026-11-19）**：Dexie **1.3**（1.2 被歌单占了）加 `play_events`（3 年明细）、`play_daily`（永久按天），`local_music` 六列经 `LocalSongPlayStats` 接口挂上；旧 `localStorage` 由 `historyBackfill` 回填为 `legacy = 1`（不伪造事件）；3 年外明细每天剪一次（`folia_history_prune_day_v1`） | 0.5 天 | 老库升级不丢；回填后 dashboard 有数（单测 `historyBackfill` 9 例 / `historyMaintenance` 7 例） |
| ~~M3-02b~~ | ~~**H1 写入器**~~ **已完成 `3a4256c8e`（2026-11-19）**：`services/history/playTracker.ts` 接在 `usePlayHistoryRecorder` 上（后者当时还叫 `useRecentPlaysRecorder`），一次聆听的三个分辨率（事件 / 日行 / 六列）走同一事务；不足 5 秒不写，`completed` = 播完或 ≥95% | 1 天 | 播完 / 中途切 / 跳过各一条，数字对（`playTracker` 12 例 + 接缝 3 例） |
| ~~M3-02c~~ | ~~**H2 查询层**~~ **已完成 `acf5350ba`（2026-11-19）**：`historyStats` 纯函数（总量 / 完成率 / 年月 / 24 小时 / 周几 / 连续天数 / 榜单 / 日序列 / 最近流水）与读库半边（`loadPlayDaily` / `loadPlayEventsSince` / `loadPlayCounts`）分开；`poolForMode` 改 async 读终身计数，无计数时退回最近播放（M3-02e 后改为整库） | 0.5 天 | 熟悉 / 陌生拿到全库终身数据（`historyStats` 13 例 + `modePools` 6 例） |
| ~~M3-02d~~ | ~~**H3 dashboard**~~ **已完成 `127aa0234` + `d7bd339fa`（2026-11-19）**：做成 `UnifiedPanel` 第五个 tab（命令面板 `panel-history`），没有图表库所以柱状是手写 div；九块 = 12 个月 / 三格数字 / 连续天数 / 24 小时 / 周几 / 最常听 / 最常听歌手 / 最常听专辑 / 最近 8 条（歌手与专辑走 `local_library_assignments`，沿 `mergedInto` 解析到存活实体） | 1.5 天 | 九块都有真实数据（`historyDashboardModel` 19 例）；组件测与 e2e 需 Chromium，本机未跑 |
| ~~M3-02e~~ | ~~**H4 收口**~~ **已完成 `9cce01d2f` + `363039610`（2026-11-19）**：explore 墙的两段自己读 `play_daily` / `local_music`（`recentListens.ts`），`Lattice` 这次真的把 `ownSections` 传下去了（此前一直走默认 `NO_SECTIONS`，离线 explore 墙永久空）；`recentPlays.ts` 与其单测删除，`folia_recent_plays` 只剩一次性回填在读；存储页加「播放历史明细：N 条 · X MB」一行，只清明细、不动日行 | 0.5 天 | `recentPlays` 只剩迁移代码（仓库里已无该文件）；设置页那一行的计数与清空已有单测 |

> 熟悉 / 陌生只需要 a + b + c；dashboard 的 d 可以并行，不阻塞 M3-06。细节见 plans/history-dashboard.md。

### 4.2 M3-06 本地探索（a–d）

| 编号 | 内容 | 估时 | 依赖 |
|---|---|---|---|
| ~~M3-06a~~ | ~~**随机探索页**~~ | ~~复用 explore 墙 + 新增 `discover` 数据源，四个分区「这一批 / 新入库 / 整张专辑 / 没听完的」，预览、换一批、播放这批；长按 500 ms 入口 + 命令面板。~~ | ~~2 天~~ | ~~已完成 2026-11-25（`4dcf28a09`/`02423dc0d`/`f74052d4c`/`b8909866a`/`7035dcaee`），见 plans/m3-06a.md~~ |
| ~~M3-06b~~ | ~~**熟悉 / 陌生**：接 `historyStats`；熟悉四分区（最近常听 / 以前常听 / 把这张补全 / 熟悉歌手的生歌）、陌生四分区（从没播过 / 很久没听 / 整张没碰过 / 新入库未播）；熟悉度打分先自带纯函数、M3-13 落地后换消费方。任务书 plans/m3-06b.md~~ **已完成（2026-11-25）**：`023a8f069` 熟悉度打分 + 八个分区纯函数（`familiarityOf` 0–100 由六个计数器算出，口味模型只排序不决定归属，模型冷启动也能用）、`da7369346` 一页三问（`buildDiscoverSections` 按 mode 分派，`loadDiscover` 只在熟悉页读按天表，`播放这批` 在随机页只播这一批、另两页合并全页去重到 50）、`03a9283f4` 页面自带三个词（`.lattice-modes` chip，空态随模式换文案）；收尾 `2a752b7eb`（不传 mode 时按随机读）+ `74f6fe822`（墙自己的空行也跟模式走）。读数：`test/unit/discover` 67 例全绿、全量 `test/unit` 826 文件 / 9826 例通过（1 expected fail、22 跳过）、tsc 0、dedicatus 新问题 0、零出网 0 处 | ~~3 天~~ 1 天 | M3-02c（M3-13 S1–S5 已落地，可直接消费 affinity） |
| M3-06c | **组歌单扩展**（2026-11-26 主体已落） | **已完成主体**：七个探索歌单共用一套块（`src/services/discover/smartPlaylists.ts`：mix / familiar / stranger / loved / unfinished / new / albums），默认落 `loved`（`smart_playlist_default`），长按歌单节点进页、探索墙退役、页面名胶囊 + 双菜单玻璃化 + 区域自带封面（`f37a4af2a`…`bca689758`）；P1 的探索比例已由 `23c5915e5` 接进采样器。**剩**：P0 存为歌单 / 加入队列 / 这首不要，P2 场景档 / 每日一签，以及与 M3-13 口味基准的联动确认 | 1–1.5 天 | M3-06b |
| M3-06d | **听歌年鉴**：年度 / 月度回顾，接 dashboard | 1.5 天 | M3-02d + 一年数据 |

> 三个模式在播放层其实都已经有（`startQueue.ts:42` 的 `poolForMode`），缺的是可信历史与可停留页面；所以顺序是「先历史库、再随机页、再熟悉 / 陌生」。完整交互、分区配方、扩展清单见 [plans/local-discover.md](plans/local-discover.md)。

### 4.3 歌单线（M2-09 / M2-10 / M3-08 / M3-09 / ~~M3-11~~）

- **顺序固定**：先复活死链（M2-09）→ 再固化（M2-10）→ 再智能歌单（M3-08）→ 再用「歌单备份与跨应用重建」（M3-09）→ 最后补标准格式 XSPF（~~M3-11~~，2026-11-27 已完成）。
- **现状关键事实**：内部是私有 JSON，存在缓存键 `local_playlists`（不是 Dexie 表），写盘失败会静默；「加到已有歌单」在 `1c16a3f0` 被整文件删除，星标因此一直 disabled；`reorderLocalPlaylistSongs` 有函数无调用方；「我喜欢的音乐」是 `isVirtual`，不能改名 / 删除 / 在集合页移除单曲。
- **智能歌单五个内置**：我喜欢的 / 最近添加 / 最常听 / 从未播放 / 很久没听；不做规则编辑器，不加「新建智能歌单」入口，不做年份 / 码率 / 时长。
- **模拟历史**：`hash(song.id)` 生成稳定的 `playCount / lastPlayedAt`，卡片必须标「示例数据」，正式版默认关；M3-02 后换真实历史。
- **交换格式（2026-11-16 定稿）**：M3-09 不再只是「修导出」，而是「歌单备份与跨应用重建」——同机换应用为主场景，认歌靠元数据 + 强指纹（`fileSize` / 时长），路径只做顺手命中；**不跟对方的路径写法较劲**，认不出就进灰行让用户点。私有库格式（foobar `.fpl`、MusicBee `.mbp`、Traktor `.nml`、Rekordbox `.xml`、Serato crate）一律不读；XSPF 作为标准书写格式拆到 M3-11。
- **Dexie 版本协调**：M2-10 与 M3-02a 都要升 `appDatabase` 版本；谁先落地谁占 1.1，后一个顺延，最好并到同一个 migration 窗口，避免两套 upgrade 互相覆盖。
- 完整链路、数据字段、找回分层、验收与风险见 [plans/playlists.md](plans/playlists.md) §八。

### 4.4 M2 复核（2026-11-15，只读）

复核范围是 M2-02–M2-07。结论先说：**02/03/04 是小修，05/06 要先拍板，07 是真正未开工的实现**。

**M2-02 面板四页**
- 四页都在 `src/components/panelTab/`：`SourceTab.tsx`（歌词来源 / 偏移 / 歌词文件 / ReplayGain / facts）、`ControlsTab.tsx`（音量 / 声音 / 外观 / 主题）、`QueueTab.tsx`（队列 + 打乱 / 存歌单 / 进 Lattice）、`LocalTab.tsx`（本地记录与歌词文件诊断）。
- 尺寸已经统一在 `PanelShell`（360px、`rounded-[20px]`、`backdrop-blur-[40px]`、padding 12）与 `QueueTab`（48px 行 × 7.5、底部 32px 渐隐）；`PanelRow` 44px、`SongHeader` 折叠 48px。
- 真正剩下的只有字号与注释：正文 13/14/12 三档混用（`SourceTab` 13、`PanelRow` 14、hint 12），建议收成 13/14 两级；`PanelShell.tsx` 顶部注释还提已删的 `NaviTab`/`OnlineLyricsTab`；`LocalTab` 读取中保持旧高度已做对，验收 360/320 宽不溢出即可。

**M2-03 缝与卡片墙**
- 窄列三行的问题在 `ec84fca2` 把搜索头包进 `.bravais-search-head` 后，结构上已经拆开（竖缝 column，横缝 head 内 row；`useBravaisSeamRowFit` 还会按 `titled → untitled → noShortcuts → short` 退让），待实机确认。
- 可确定的遗留是 `bravaisSeamRow.css:445-466` 与 `469-495` 两段互相冲突的横条搜索定义：前段 `flex-direction:row`、form 520px，后段 `column` + head row、form 420px；当前 JSX 有 head 包裹，后段生效，前段是死 CSS，删前段。
- `BravaisSeamSearch.tsx:37` 注释仍写「三个圆形图标」，实际四颗（范围/排序/视图/回首页）。
- 剩下是实机项：300/380px 横竖缝、倾斜角度、出血、翻页动效；代码层面没有别的未知。

**M2-04 设置页**（完整审计见 plans/settings-audit.md（已收口，内容见 git 历史））
- 旧审计的三项「需核实」全部核实为**活**，不要删：
  - 桌面 → 最小化到托盘 / 隐藏任务栏图标：主进程按 `MINIMIZE_TO_TRAY` / `HIDE_TASKBAR_ICON` / `REMOTE_CONTROL_SKIP_TASKBAR` 键读（`electron/main.cjs:2368-2371`、`:2494-2496`、`:2575`、`:2939-2955`、`:3240-3246`、`:4897`），渲染层 `useDesktopSettingsStore.ts:226-229,279-282` 通过 `saveSettings` 同步。
  - 通用 → 界面语言：`appLanguagePreference` 在 `useSettingsModalStore.ts:43,65,108` 与 `i18n/config.ts` 的 `folia_app_language` / `changeLanguage` 链路里；审计说「0 命中」是查错了键名。
  - 备份与导入 → OBS 主题：`webObsThemeMode` 仍被 `services/obs/currentObsUrl.ts:38,47,56` 读取，`ObsLinkRows` 还在设置里。
- 旧审计还把 `enablePlayerPageNativeBlur` 误判成死条目：实际字段在 `App.tsx:398,1214`、`GraphicsPage.tsx:42`、`NebbiaSettingsPanel`、`VisPlaygroundSettingsPanel` 都在读；审计里写的 `playerPageNativeBlur` 字段名不存在。
- 仍确认可删：`showHomeTab*` 五键（只有 `showHomeTabLocal` 被 `useLibraryHomeSources.ts:28` 读，首页只剩本地一个页签）、grid 残留（`gridViewMinCardScale` / `gridViewMinCardOpacity` / `gridViewCardFalloff`、`grid3dCardStyle` + 两个指向已删 grid 的 ponder 目标、`gridActionButtonSlideTarget`、`homeLayoutStyle`）、在线歌词残留（`autoUseBestLyric` / `preferredAlternativeLyricSource`；`lyricSegmentStrictness` 已不存在）。
- `LyricsPage` 还需要按离线语义重排：`autoUseBestLyric` 与残留的 `localLyricsPriority`（2026-12-08 已从设置页删掉切换、值仍作默认顺序的种子）、以及「格式优先级」`localLyricFormatOrder`（这一项是活的，保留）。

**M2-05 播放页**
- 没有独立 `PlayerPage` 布局组件。播放页就是 `App.tsx` 的 `view === 'player'`：`SceneHost`（可视层）+ `PlayerBottomBar`（floating-player）+ `PlayerPanel`（360px 侧板）+ visualizer 内的歌词 + 命令面板。
- `VisualizerShell.tsx:90,103` 只用 `useIsPlayerBottomBarHost()` 与 `publishLayout` 管可视层与底栏的避让；`ponder/surfaces/player/playerPage.surface.tsx` 只是教学几何（`LYRIC_WIDTHS` 与 panel 矩形），不能当布局层用。
- 所以 M2-05 不是「调几个间距」，而是先定四个锚点：歌词/可视化怎么切换（手势还是按钮）、返回落到哪、进度条放哪、音量控件放哪；定完再写一层 `PlayerPageLayout`，否则会继续长在 `App.tsx` 里。

**M2-06 小窗与桌面歌词**
- 没有 `desktopLyrics` / `MiniPlayer` 目录。`floating-player` 是底部播放条/胶囊，`remote` 是遥控窗口，都不是小窗。
- 桌面歌词只剩主进程路径：`setDesktopLyricMode(enabled)`（`electron/main.cjs:3053-3087`）把主窗口置顶 + 跳过任务栏 + 透明 + 点击穿透，托盘有 `trayDesktopLyricMode`；`DesktopPage.tsx` 没有这项设置。
- 需要先拍板：A）保留托盘桌面歌词，补一个设置入口；B）删掉（托盘项与主进程分支一起）；C）另做真正的桌面歌词小窗。小窗则要单独设计（窗口、点击穿透、歌词渲染、退出），不在现有代码里。

**M2-07 存储设置页**
- `StoragePage.tsx` 仍是旧缓存页：`CACHE_ROWS` 的按分类清除、`FolderWatchGroup`、折叠的配置码、`clearAllData()` 全部清空；没有产物占用、孤儿清理、曲库维护、备份 zip。
- `getArtifactUsage` 在 `src/` 0 命中，S-2/S-3 未开工；S-1（删媒体缓存组）已在 `9d247d17` 完成。
- 这项是真实工作量，按 `plans/settings-storage.md` 的五组 + 主进程按 kind 聚合 + 孤儿清理做，等 M1-05 的 GC 接口。

### ~~4.5 死 UI 复核（2026-11-15，设计师盘点）~~

~~设计师扫了 2,147 个 `.ts/.tsx`、3,172 条 import 说明符，结论是「死得很少」：9 个从未被引用的模块、1 条无入口的 Explore 墙、5 组被 CSS 隐藏的旧块；按钮级扫描只有 1 处 `{...button}` 误报。原始报告在 `design/audit/dead-ui-2026-11-15.md`（`design/` 不受 git 跟踪，所以判断落在这里）。~~

~~我逐个用 `git grep` + 读文件复核，结论如下。行数以当前文件为准；报告里写的「723 行」与它自己的表（735）和实际（726）都对不上，引用时不要用那个总数。~~

| 模块 | 实际行数 | 证据 | 结论 |
|---|---:|---|---|
| ~~`src/utils/stagePlayerSnapshot.ts`~~ | ~~196~~ | ~~生产/测试 0 import，仅两个 `skills/` 文档提到；Stage 已删~~ | ~~删~~ |
| ~~`src/utils/playerCapMapping.ts`~~ | ~~131~~ | ~~只有 `test/unit/playercap/playerCapMapping.test.ts`；PlayerCap 设置还在，但映射无调用方~~ | ~~删模块 + 测试~~ |
| ~~`src/hooks/useObsAiTheme.ts`~~ | ~~79~~ | ~~0 引用；`aiText.ts` 仍被 AI 设置用，但 `generateObsThemeFromLyrics` 只被此 hook 用~~ | ~~删 hook；`generateObsThemeFromLyrics` 可后续清~~ |
| ~~`src/services/repositories/artifactRepository.ts`~~ | ~~64~~ | ~~只有测试引用，但它是 M1-05 封面孤儿 GC / M2-07 产物页的 API（`findOrphans/forgetOrphans`，行先走、字节后删）~~ | ~~**保留**~~ |
| ~~`src/utils/lyrics/localSongMatchContext.ts`~~ | ~~66~~ | ~~只有测试；在线歌词自动匹配已移除~~ | ~~删模块 + 测试~~ |
| ~~`src/utils/songNameFormatter.tsx`~~ | ~~43~~ | ~~0 引用；`formatSongName` 只有定义~~ | ~~删~~ |
| ~~`src/services/playbackRecovery/mediaCacheGuard.ts`~~ | ~~28~~ | ~~只有 `mediaCacheGuard.test.ts` 与 `beatFxSource.test.ts:29` 的 `vi.mock`；媒体缓存 S-1 已删~~ | ~~删模块 + 测试 + 那条 mock~~ |
| ~~`src/components/hifi/playbackRouteSummary.ts`~~ | ~~16~~ | ~~只有 `webAudioSignal.test.ts:4,37-48`；i18n `hifi.route.native*` 只服务它~~ | ~~删模块 + 改测试断言~~ |
| ~~`src/utils/localSongCover.ts`~~ | ~~6~~ | ~~0 引用；`hasLocalSongCover` 只是 `Boolean(song.localCoverAssetId)`~~ | ~~删~~ |

~~净删除约 **565 行 + 3 个测试文件**（`artifactRepository.test.ts` 保留）。这些模块都没进 bundle（未被引用），删除不改运行时行为；风险只在测试 import 与 `vi.mock`，已列进 M1-10。~~

~~**Explore 墙**：`useExploreWall` / `ownSections` 确实无入口，但用户决定保留，所以 M1-09 取消；第三类「渲染但被 CSS 隐藏的旧块」由设计师继续研究，不在本轮动。~~

### 4.6 教程（2026-11-15 决定）

~~**结论：Ponder 交互教程整体退场，不再逐控件做动画。** 理由不是动画贵，而是维护面：`src/components/ponder/` 141 文件、66 surface、42 target、107 章、1,092 步；42 个 target 的 git history 只有 `d4869700e`（M0 导入上游），此后零修改，仍讲 Navidrome、在线搜索、私人 FM、账户页、Stage、在线歌词匹配——这些都已删。每改一次 UI 都要回写 target / geometry / 四语言，成本高于收益。~~

~~**移除范围**：~~
- ~~入口：`App.tsx` 的 `<PonderHost />`；按 G / Ctrl+G / 长按（`usePonderHoldToEnter`、`usePagePonderShortcut`、`usePonderHoverProbe`、`PonderHintCapsule`）；触屏按钮 `PagePonderTouchButton`。~~
- ~~启动门：`useStartupExperienceGate` 的 `'ponder'` 分支与 `UserGuideModal`；注意 `hasFinishedThisRelease` 不能再依赖 `lastSeenGuideVersion`，否则发行说明每次启动都会重弹，改成「播放去向完成后即结束」。~~
- ~~设置与命令：`GeneralPage` 的 `ponderHints` / `ponderTouchButton`、`settingsAnchorModel`、`ponder-current-page` 等 5 条命令、`buildSettingsCommandContext` 的两个字段。~~
- ~~实现：`src/components/ponder/**`、`src/services/ponder/**`、`usePonderHoverProbe`、`usePonderSessionKeys`、`usePonderStore`、`src/utils/ponder/**`、`src/types/ponder.ts`、`test/unit/ponder/**`（28 spec）、`test/ui/ponder.spec.ts`。~~
- ~~文案：i18n 的 `ponder.*` 全命名空间、`help.ponder*`、`options.ponder*`、`status.loopShuffleHint*`；连点循环提示 `loopShuffleHint.ts` 与两处调用一并删。~~
- ~~`data-ponder` 属性第一阶段保留（只是静态标记），随组件下次改动再清。~~

**保留的框架**：
- 设置 → 帮助页的 Ponder 磁贴改为「教程」，打开 `src/components/tutorial/TutorialPage.tsx`：静态左分类 + 右文章/正文，Esc 返回；不引 anime.js，不做悬停/高亮/时间线。
- 目录数据在 `tutorialCatalog.ts`，状态 `ready / draft / planned / blocked`；`blocked` 标明依赖的 M2 项，不写臆测内容。
- 六类：开始使用、曲库与墙、播放与队列、搜索、设置、进阶。首批 8 篇文字见 M3-10，其余先占位。
- 不写：在线平台、Navidrome、私人 FM、Stage、账户登录、在线歌词匹配、云同步。

~~**验收**：按 G / Ctrl+G / 长按无任何教程层或胶囊；设置 → 帮助页只有静态教程入口；启动不再弹 Ponder onboarding，发行说明与播放去向仍只出现一次；命令面板搜不到 Ponder 命令；`ponder.*` i18n 键为 0；`tsc` 0、单测全绿、`dedicatus` 0/43、`check-offline` 0。~~

范围、删除清单与目录全文见 [plans/tutorials.md](plans/tutorials.md)。

### ~~4.7 死代码盘点（2026-11-16，M1-08，已完成）~~

~~全仓扫描结论（完整清单与逐条证据见 plans/dead-code-scan.md（已收口，内容见 git 历史））：~~

- ~~**整文件死代码 18 组 / 约 2,200 行**：会直接出错的 `build/beforePack.cjs`（import 的 ffmpeg 模块已在 `c63e8462` 删除，构建没挂它）、`electron/stageLyricsInput.cjs`、`electron/osEncryption.cjs`（连带 `dev/dedicatus/restrictedApis.mjs:53,59` 白名单）、`shared/themeSanitizer.mjs`；被取代的 `BravaisSeamHomeRow.tsx`（206 行，已被 `middleBarSeamPanel.tsx` 取代）、`middleBar/FoldPair.tsx`、`useShufflePlay.ts`；在线/Stage 残留 `types/playerCap.ts`、`utils/sha256.ts`、`art/generative/background.ts`、`useHomeCardPosition.ts` + store、`bravaisAccount.css`；测试与 dev 遗留 `test/fixtures/folium-1.5-mods/**`（794 行）、`test/fixtures/folium-signature/**`、`test/helpers/bodianWire.cjs`、`test/manual/qq_musicu_song_detail_probe.mjs`、`dev/coven/`、`dev/probes/paletteTypingStandIn.ts`。~~
- ~~**死导出 217 个**：Stage 类型 19、在线平台/歌词 20+、`types/onlineMusic.ts` 24、`types/navidrome.ts` 23 + 2 函数、设置键常量 18、被取代入口 6、可视化内部碎屑、Ponder 残留 `ponderPointerX/Y`。~~
- ~~**死依赖 4 个**：`blueimp-md5` 与 `@types/blueimp-md5`、`@react-three/postprocessing`、`baseline-browser-mapping`。`@emnapi/*` 是 tailwind oxide 的 peer，保留。~~
- ~~**保留的孤儿**：主进程/预加载/两个 worker、`src/index.tsx`、三个 `*.worker.ts`、全部 `entry.tsx`/`tuning.ts`（glob 注册）、`dev/perf/`、`dev/dedicatus/`、`dev/mcp/`、`dev/probes/*.probe.tsx`、`tools/check-*.mjs`、`*.d.ts`、`test/**`。~~
- ~~**目录**：`.github/` 47 文件（本地上游 CI/triage/docker 发布，用不上）、`design/` 52.8 MB 未跟踪原型（留 audit 与 middle-bar 源码，删截图）、`release/` 575.3 MB 与 `dist/`/`dev-dist/`/`test-results/`/`.tmp/` 发布前清；`models/` 39.2 MB 保留。~~
- ~~**可退役文档 6 篇（已退役）**：`analysis-service-plan.md`、`automix-memory-optimization.md`、`linux-glyph-cache-fd-leak.md`、`plans/player-core.md`、`plans/queue-motion-handoff.md`、`local-library-management.md`；结论见 [plans/history.md](plans/history.md) 第八节。~~

~~执行三刀（**已完成 2026-11-16**）：①整文件 + 依赖 + `package.json` 的 `coven` 字段（0.5 天）②死导出按主题分批，每提交 ≤15 文件 / ≤600 行（0.5 天）③`.github/`、`design/`、构建产物与六篇文档 + `npm run codemap` + 结论进 `plans/history.md`（0.5 天）。门禁：`typecheck` 0、单测全绿、`dedicatus` 新问题 0（基线 43）、`check-offline` 0；删依赖后 `npm install` 更新 lock 并跑一次 `build:electron:dir`。~~

~~落地：`a943c9dfe`（第一刀，55 文件 +5/−3,130）、`50282c899`…`5f966407f`（第二刀七批，共 −1,865 行）、第三刀（`.github/` 47 文件、`design/` 截图、构建产物、六篇文档、`codemap`）。逐条结论与教训在 [plans/history.md](plans/history.md) 第八节。~~

- **2026-11-27 新发现（留给下次清扫）**：`src/utils/obsWebAppearance.ts` 已**零消费者**——全仓只有 `test/unit/obs/obsWebAppearance.test.ts` 引用它；OBS 的 `ai` 主题档删掉（`690e70a4b`）之后，`ObsThemeMode` 里的 `'ai'` 也失去意义。真删的话是整文件（约 230 行）+ 22 条测试，还有 `visualizer/README.md` 与 `services/obs/visualSettingsConfig.ts:64` 两处注释要改。别再为它单独改类型，直接删。

### 4.8 性能预算（2026-11-16，M1-11）

完整口径见 [plans/perf-budget.md](plans/perf-budget.md)。要点：

- **五维驱动**：曲库整表（含歌词正文）进内存；封面三级缩略图；23 套可视化场景缓存 ±1；模型常驻 41 MB（`beat_this`）+ 92 MB（`htdemucs`，用户自备）；导入期解析 + SHA-256 + 缩略图；分离按 3.9 秒段流式（`HTDEMUCS_SEGMENT = 172032`）。
- **硬上限**：Chromium `Cache` 512 MB 启动清、音频缓存 5 GB LRU、日志 8 MB 轮转且旧文件保留、墙 400 实例、随包模型只有 `beat_this`。
- **实测参考**（1,573 首）：封面资产 240.2 MB（≈153 KB/首）、IndexedDB 16.3 MB（≈10 KB/首）、生产帧时最差 17 ms / 约 230 fps。
- **预算（laptop 档）**：空闲 RSS ≤ 400 MB、播放 ≤ 800 MB、分离 ≤ 1.2 GB；播放主线程 ≤ 20% 单核；1080p 帧时 p95 ≤ 20 ms；冷启动 ≤ 2.5 s、换歌 ≤ 150 ms、换页 ≤ 100 ms；导入写入 ≤ 曲库字节 8%；数据目录稳态 ≤ 7 GB。
- **工装**：`node dev/perf/app/run.mjs --baseline`（整机启动/换歌/换页/内存，约 117 分钟）、`node dev/perf/run.mjs --baseline`（逐样式每帧成本 + GPU 计数器，约 83 分钟）；两者都要求独占机器，Windows 专用。
- **还测不到**：SSD 写入量（要靠主进程打点）、整机 CPU 秒数、显存（Windows 无特权进程读不到）、8 小时挂机内存曲线（无自动化用例）。

### 4.9 播放页浮层应收敛成一层（2026-11-16，M2-13）

完整事实、删留边界与三刀见 plans/player-chrome.md（已收口，内容见 git 历史）。要点：

- **现状是两层**：`NowPlayingToast`（左下卡片，可拖动、可常驻、承载预告与 automix 描边）+ `FloatingPlayerControls`（中胶囊，收起/展开/快捷行三层图标）。窄于 **944px** 卡片被收进胶囊（`AppOverlays.tsx:52-53`），960–1119px 之间卡片给胶囊让位（`bottomDock.css:150-158`）——这就是「偶尔合并、偶尔不合并」。
- **用户拍板**：1A 播放键（封面铺满 48px 圆 + 中心半透明图标）；预告 / 曲末最后 5 秒预告 / automix 描边全部保留，搬进胶囊。
- **不能连删**：OBS 浏览器源复用同一个 `NowPlayingToast`（`ObsNowPlayingCard.tsx:2`），`stage_track_pill_mode/timeout/position/in_obs` 与外观码 `stp/stpt/stpp/stpo` 都还要服务 OBS；应用内只删卡片挂载、拖动定位与 `_on_home`。
- **四刀**：①胶囊骨架与排版（快捷行进胶囊第二行）②数据与播放键（`buildAppOverlaysModel` 给 `floatingControls` 补 `coverUrl/nextUp/isNextUp`，播放键改 1A，描边放开到两档，`CompactCapsuleBorder` 加 `radius`）②快捷行内联（桌面档复用 `inline`，删独立浮层分支，重算底部留白与命中区）③删卡片链路 + 设置收口（OBS 位置改九宫格预设 + 数值滑杆）+ i18n/appearanceCodec/codemap。
- **风险**：紧凑档 `clip-path` 三相位与桌面档 `layout` 弹簧要各自保留；展开态变高会影响 `PlayerBottomBarLayoutContext` 与 `PlayerPanel` 度量；OBS 位置编辑从拖动退化为预设 + 滑杆（键仍是 0..1，旧值兼容）。
- **皮肤已入库（2026-11-16，`75fb702b8`）**：`src/components/floating-player/capsule/` 六个文件（`capsuleMetrics.ts` 50 行、`capsule.css` 430 行、`CapsuleGlass` / `CapsuleRest` / `CapsuleCoverButton`、`index.ts` 桶）+ `design/player-capsule/` 出图七件 + plans/player-capsule-handoff.md（已收口，内容见 git 历史）（246 行：现状地图 / 五步接线 / 尺寸材质动效表 / 11 条验收 / 6 个坑）；同日 `d10bf6b1e` 把缝与胶囊的图标契约统一。只出皮、不带接线，`tsc` 0 错，纯展示层（`MotionValue` 驱动，不读 store）。
- **控制侧复核四处必须改**（结论已写进 handoff §9）：
  1. 紧凑档不能套 `.capsule`——它写死 `height:72px` / `border-radius:999px` / `padding:11px 12px`，会和 `bottomDock.css` 的 `clip-path` 与 `--compact-quick-h` 打架；只给非紧凑分支套 `<CapsuleGlass>`。
  2. `automixProgress` 没有数据源（父组件只有 `transitionCue = { cue, startAtMs }`），且 `CapsuleCoverButton` 收 `number` 会逼每帧重渲染（违反逐帧值不进 state）⇒ 先传 `null`，后续改 `MotionValue<number> | null` + `useMotionTemplate`，算法照抄 `NowPlayingToastTransitionBorder.tsx:103-119`。
  3. `setScrubbing` 全仓不存在 ⇒ `onSeekStart` / `onSeekEnd` 直接不传；要拖拽态用 `useRef`。
  4. `PlayerState.Playing` 编译不过，枚举是 `IDLE | PLAYING | PAUSED`（`src/types.ts:1247-1251`），写 `PlayerState.PLAYING`。
- **HiFi 徽标不能丢**：进度行右端的「小金标」是 `HifiProgressRow` / `HifiBadge`（点开信号链路面板），只在 `playbackRoute === 'hifi'` 时出现；新皮肤没有徽标位，接线时两档都继续用 `HifiProgressRow` 当进度行容器。真机验收第 5 条因此要**先开 HiFi、放一首本地 FLAC**，否则它按设计隐藏。排查记录与验收条件见 交接文档 §9.1（已收口，见 git 历史）。
- **两条接线口径**：展开态进度行 CSS 没有滑钮元素 ⇒ v1 把现有 `ProgressBar`（自带珠子与 seek）放进 `.capsule__progress`，不重写 seek；槽位与快捷行按钮现有尺寸（36 / 32）已对上 CSS ⇒ 只加 `className` 透传与 `data-active`，不重写组件。

### ~~4.10 动画与性能面板复核（2026-11-16，只读）~~

~~用户问「设置里那个"动画效果"面板，哪些已经死去、哪些还在、哪些修好才能复活、我们的新改进能不能加进去」。实测与逐行取证结论：**16 项开关没有一项是死代码**——每项的 store 字段、handler、消费者都能落到具体行；问题集中在文案跟不上这两周的变化，以及我们自己的降帧机制只接了一半、面板里看不见。~~

| ~~面板项~~ | ~~状态~~ | ~~证据 / 缺口~~ |
|---|---|---|
| ~~静态模式~~ | ~~活，描述不全~~ | ~~还停视频层（`VisualizerBackdrop.tsx:68,82,95,120`）、舞台层、换样式柔焦（`VisualizerRenderer.tsx:45`）、影院屏光（`cinemaRuntime.ts:147,153`）~~ |
| ~~关闭主页动态背景~~ | ~~活，语义漂移~~ | ~~`buildPlayerViewFlags.ts:30` → `useVisualizerRendererModel.ts:185`；主页已无自己的背景，实际是「非播放页时冻结墙后背景」~~ |
| ~~播放页原生毛玻璃~~ | ~~活~~ | ~~Windows `acrylic`（`main.cjs:4890,5836`）、macOS `fullscreen-ui`；`AppearancePage.tsx:56` 只是提示，不是第二个开关~~ |
| ~~实验性动画帧率限制~~ | ~~活，实测有效~~ | ~~原生 195 帧/秒 → 选 60 得 49、选 120 得 97；关掉 `identityAfter:true` 且回 189~~ |
| ~~歌词画布分辨率 / 抗锯齿~~ | ~~活~~ | ~~`lyricRenderQuality.ts`，hanabi/cadenza/diorama/fume 等在吃；样式面板可单独覆盖~~ |
| ~~后台节流~~ | ~~活~~ | ~~`electron/backgroundThrottling.cjs`：`setBackgroundThrottling(active)`，用 `isMinimized()~~ || ~~!isVisible()` 判隐藏，OBS/导出时让位~~ |
| ~~修复 Linux 歌词动画卡死~~ | ~~活，但只在 Linux 有意义~~ | ~~`glowBlurQuantize.ts` 默认仅 Linux 开；其他平台开了只换一种发光画法~~ |
| ~~渲染显卡（Windows）~~ | ~~活，做得最完整~~ | ~~`gpuPreference.cjs` 默认 `high-performance`、命令行优先、`getGPUInfo` 当前适配器、重启提示~~ |
| ~~降低动态效果 · lattice~~ | ~~活，文案过时~~ | ~~消费者遍布墙、握手、翻牌、封面飞行、缝 CSS；名字还是「队列拼贴」~~ |
| ~~降低动态效果 · 混音过渡~~ | ~~活~~ | ~~`AutomixTransitionAnimation.tsx:187`、`NowPlayingToastTransitionBorder.tsx:123`~~ |
| ~~降低动态效果 · 集合展开~~ | ~~活，文案过时~~ | ~~`Lattice.tsx:116` 的 `coverFlies`、`bravais.css:564` 等；文案只写「歌单」~~ |
| ~~降低动态效果 · Monet 漂移~~ | ~~活~~ | ~~`MonetBackgroundLayer.tsx:161`~~ |
| ~~降低动态效果 · 界面微动效~~ | ~~活~~ | ~~`StatusToast`、`bottomDock.css`、`kit/motion.ts:55`、遥控窗等 10 处~~ |
| ~~降低动态效果 · 设置页平滑滚动~~ | ~~活~~ | ~~`SettingsModal.tsx:694`~~ |

~~面板之外、与同一主题相关的三件事（已落成 M2-14 / M2-15 / M2-16）：~~

~~- **三档帧预算只覆盖一半**：`frameBudget.ts` 被 6 个样式（`hanabi`/`lumiere`/`sonnet`/`tempera` 走 `ticker.maxFPS`；`machi`/`nebbia` 走 `createVisualizerFrameGate`）+ `PulsingBorderProgress` 消费；`cadenza`/`claddagh`/`diorama`/`fume`/`pendolo` 与 4 个背景仍跑自己的 rAF。dev 实测三档对主线程几乎无差（653 / 664 / 685 ms/s），说明它省的是 GPU 与电。要么补完，要么收掉。~~
~~- **两套限帧互不知道**：用户在面板设的 60/90/120 是替换 `window.requestAnimationFrame` 的全局闸；三档预算是按可视化循环的闸。两者叠加时没有统一口径，也没有 UI 显示当前档位。~~
~~- **没有「低配模式」**：全仓无预设机制，用户要在 16 个开关里自己拼。~~

~~**2026-11-16 收口**：三件事已拆成 M2-14（文案与平台可见性，0.5 h）/ M2-15（两套限帧合并，待拍板）/ M2-16（低配模式预设，待拍板），见 `fec5dfcb7`。**2026-11-17 收口**：三项都做完了——M2-14 文案四语同步 + glowFix 仅 Linux 显示（`aead6cd8c`）；M2-15 选 a，后台档位改成相对全局上限（off→0/30/12、120→120/60/30、60→60/30/15），gate 与四个 pixi ticker 都跟着上限走，另外十个自建 rAF 的样式一次补接，面板新增「当前档位」只读行（`e33a180c4`）；M2-16 选「一次性按钮」，低配模式一行把七组开关一起设上并可撤销（同一提交）。实机验证：上限 off/120/60 → 238/121/61 Hz；点「应用」后七项全部到位、点「撤销」后全部回原值。~~

**不该再做的**（已实测否证，别再排队）：磁贴 75 张阴影分波（paint 少 21% 但帧数持平，Layout 反增 25%）、面板开合期间的哑光玻璃（6/6 次更慢，切换 `backdrop-filter` 要重建合成层）、`BRAVAIS_OVERSCAN` 420→160（用户否决：收益不大且伤体验）。见 [plans/motion-audit.md](plans/motion-audit.md) 第七节。

### 4.11 M2-05 四锚点（2026-11-16 拍板）

现在是**没有布局层**：可视层一段绝对定位 div、`AppOverlays`、条件挂的 360px 面板，三样都在 `App.tsx:2303-2339` 里手拼；歌词由各可视化样式自己画（语法上默认全屏）；播放页没有 ESC 阶梯（只有 Bravais 有 `BravaisEscapeStep` / `resolveEscapeStep`）；小窗不存在。所以 M2-05 不是调间距，是先把四个位置定死，再写一层 `PlayerPageLayout`。

1. **歌词安全区**：顶部留 96，底部留「胶囊高度 + 32」；歌词只在这个矩形内排版。实现方式是 `PlayerPageLayout` 发布两个 CSS 变量（如 `--player-lyric-top` / `--player-lyric-bottom`）或一个上下文，各可视化样式读取，**不改样式自己的排版**。
2. **ESC 三级阶梯**：① 命令面板开着 → 关面板；② 右侧面板开着 → 关面板；③ 其他 → 退回上一处来源（墙 / 首页）。写法照 `bravaisKeyboardModel.ts:63-84`，播放页新增 `resolvePlayerEscapeStep`，在同一个全局 keydown 入口按 view 分派。这条同时把「从墙进播放页、ESC 回墙」的语义补齐。
3. **进度与音量各只有一个落点**：进度唯一在胶囊（含收起态那条细进度）；音量唯二入口是面板「控件」页与胶囊槽位的 `volume`。播放页不再出现第二处进度条或第二个音量。
4. **小窗并入 M2-06 拍板**：本轮不做小窗；桌面歌词保留托盘入口（主进程 `setDesktopLyricMode`），不在设置页新增第二套开关。

交付：`PlayerPageLayout` 骨架（0.5 天）+ 四个位置落地（1–1.5 天）；验收三条——歌词不越界到胶囊与面板、ESC 三级各自可退、360 与 320 宽下四样不互相压。

### ~~4.12 已修回归：聚焦卡进 Lattice 时尺寸缩 6.1%（2026-11-16 报，当晚修）~~

| ~~项~~ | ~~内容~~ |
|---|---|
| ~~症状~~ | ~~从 Bravais 聚焦卡进 Lattice，海报落点对、尺寸偏小 **6.1%**：653.7×653.7 → 614.1×614.1（`test/ui/wallHandoff.spec.ts:342`）~~ |
| ~~首个坏提交~~ | ~~`aacf2bbb4`（bravais: start the flip before the wall is finished moving）；`ef46a898c`、`ceefa9bcc` 均绿~~ |
| ~~位置~~ | ~~`src/library/suites/bravais/useBravaisWallHandoff.ts:201` 的 `card: usable` 直接用了第 193 行 `originTile.getBoundingClientRect()`，即**缝还没关上那一帧**；同一处的 `gridPoint`（:202）已经按「缝关上之后」的相机算过（:195-197 的注释写明了这个取舍）~~ |
| ~~复现~~ | ~~`npx playwright test test/ui/wallHandoff.spec.ts:342 --project=e2e --reporter=line`~~ |
| ~~现状~~ | ~~**已修（`d11e29550`，2026-11-16 21:57）**；`test/ui/wallHandoff.spec.ts:342` 已去掉 `test.fixme`，注释里写了修法契约~~ |
| ~~修复做法~~ | ~~不再读当场 DOM，改为把槽位投影进「缝关上之后」的相机：磁贴自己的 inline `translate3d` + 世界尺寸，经 `cameraFromViewCenter`（`lineX` 回正中）。与 `gridPoint` 同源~~ |
| ~~真因（比二分结论更具体）~~ | ~~关闭被上报的那一帧墙还倾斜着（约 4°），轴对齐 bbox 被放大 ~6.7%，且缝还开着（位置也偏外）；而 Lattice 海报不倾斜，两边尺寸永远对不上~~ |
| ~~修复实测~~ | ~~1440×1100 窗口用打包版探针：卡 614.08×614.08 对落定海报 614.08×614.08，残余 x −0.15 / y <1px~~ |

~~**根因判断（事后确认）**：`aacf2bbb4` 让翻牌提前到墙还在移动的那一帧启动，于是 `gridPoint` 用的参照系（缝关上后的相机）与 `card` 用的参照系（当场 DOM 矩形）不是同一个。快照矩形的尺寸与最终尺寸差 6.1%，落点却对得上，正是「同一帧里两套参照系」的特征。~~

~~**修法方向（二选一，都要保住「提前翻牌」）**：① 不要读当场 DOM，把卡片的矩形也用 `camera` 投影出来（槽位在世界坐标里是整数倍，尺寸 = slot × tileScale），与 `gridPoint` 同源；② 在展开那一刻（缝开始动之前）就把 origin tile 的矩形快照下来，`card` 用快照、`gridPoint` 用相机，两者都取「缝关上」的口径。验收：`test/ui/wallHandoff.spec.ts:342` 去掉 `fixme` 后连跑 3 次全绿，且 6.1% 的尺寸差消失（允许 ±1px 以内的抗锯齿误差）。~~

### 4.13 e2e 隔离台账（2026-11-16，测试岗）

`test/ui` 现在 **27 个 spec / 90 条用例**。11-17 收尾账：**89 过 / 1 跳过 / 0 失败（6.2m，3 worker，exit 0）**，唯一跳过是 `app.screenshot`（第 3 条，仍是 `test.fixme`，不是 `test.skip`），`test/component` 一条没有。11-16 收工门时是 6 条，逐条处理后的账：

| # | 位置 | 用例 | 结论 |
|---|---|---|---|
| 1 | `test/ui/addToPlaylistCommand.spec.ts:39` | 快捷键开收藏夹（面板关着） | **整份删除**（含第 2 条）：选择器已无渲染者（`useAddToPlaylistStore.isOpen` 无人读）、`setAvailability` 零调用点，界面随在线层删掉，只剩 store 与几个调用点——产品侧可回收的死代码 |
| 2 | `test/ui/addToPlaylistCommand.spec.ts:68` | 面板星标走同一个对话框 | 同上 |
| 3 | `test/ui/app.screenshot.spec.ts:15` | 导入假文件夹后的首页视觉基线 | **留**：只截中栏 + 结构断言（墙面铺满、至少 N 张卡可见），不改产品相机——下一个测试岗动作 |
| 4 | `test/ui/bravaisCollectionFilter.spec.ts:82` | 命令面板的筛选写进同一个 query | **放回**：`e440b3961`（drop the one-row search layout）之后的实现重新接上了「面板 → 缝的输入位」，实测 `1 passed (14.1s)` |
| 5 | `test/ui/commandPalette.spec.ts:268` | 队列保开时切歌仍保留过滤 | **放回**：改成钉「换成了另一首 + 保开 + 过滤词还在 + 在播那一行跟着换」，4 份并行 4/4 通过；`playSong` 被顶掉返回 false → `queue.next()` 是既有产品行为，见 §4.14 |
| 6 | `test/ui/wallHandoff.spec.ts:342` | 聚焦卡进 Lattice 时海报落在卡上 | **已放回**：`d11e29550` 修好（§4.12），spec 去掉 `test.fixme`，注释写明「按缝关上后的相机投影槽位」的契约 |
| 7 | `test/ui/libraryNavigation.spec.ts:171` | bravais 面包屑跳层（列表面板开着时断言 `current`/`panel`/`layer` 并点第 1 层） | **测试侧已改完（2026-11-17）**：`22cab1f3a` 起列表页与搜索结果页改用 `BravaisListHead`，面板打开时不再渲染面包屑。**已拍板**：不保留——列表打开后只靠字头里的 `home` 工具回根（`layer.onPopTo(0)`，整条集合关掉），面包屑不回面板。实测还推翻了两条假设：`Escape` 不会关面板；专辑 / 歌手页的缝已是海报形态、本就没有面包屑行，单层返回「‹」也随海报改版撤掉（只剩 `album-home` / `artist-home`）。用例改成「新头部标题 + 面板里 0 条 `[data-bravais-crumbs]` + 点 `home` 回曲库」加「海报 home 同样只翻一次」，`shifts` 期望 `['back','push','back','push','back']` / `['back']`；单跑 3 passed，整层 89 过 / 1 跳过 |

### ~~4.14 播放被取代时会被当成「放不出来」~~

~~`src/player/useLocalAudio.ts:77-80` 在「读文件期间被下一次请求顶掉」时返回 `false`，而 `src/player/usePlayerCore.ts:107-111` 把 `false` 统一当失败处理：提示一句 `status.playbackFailed` 并 `queue.next()`。后果是**点第 N 首会播第 N+1 首**，重开播放器时恢复的那首也可能被跳过。并行负载只是把这段窗口放大；单跑时也会偶发。~~

~~**修法方向**：把「被顶掉」与「真的放不出来」分成两种返回值（例如返回 `'superseded'`/`false`），`usePlayerCore` 只对后者 `next()`。已立为 **M2-17**（0.5 天，可开工）。验收：`test/ui/commandPalette.spec.ts:268` 可以改回按名字断言 `cmd-queue-2`，且 3 worker 连跑 5 次全绿。~~

~~说明：第 1/2/4 条注释里还写着 11-15 的旧规模（31 spec / 127 用例），现已 27 / 90。~~
### 4.15 胶囊四态判定（2026-11-17 拍板；P0–P3 全部完成，2026-11-25 收口）

四态 = `rest` / `expanded` / `quick` / `timeline`（第四形态仅桌面档）。拍板后的规则：

| 形态 | 进入 | 退出 / 回落 |
| --- | --- | --- |
| `rest` | 默认；任何形态的最终回落点 | 指针进入胶囊或点击 |
| `expanded` | 指针进入；暂停自动展开；拖动中；槽位浮层打开 | 20 s 活跃窗口耗尽且指针不在胶囊上；被 `quick`/`timeline` 顶替时降一级 |
| `quick` | 指针停留满 1 s | 指针离开；或进入 `timeline` |
| `timeline` | 悬停「歌词时间轴」槽位满 500 ms（桌面、有歌词）／点该槽位钉住 | 指针再次移入整颗胶囊 → 回 `expanded`（满足 1 s 则 `quick`）；钉住时再点或 Esc 取消 |
| `none` | 播放页开着「自动隐藏控件」 | 关掉开关；优先级最高 |

「活跃」= 指针在胶囊或挂件上、点击、拖动、浮层打开；窗口内任一发生即续期 20 s。

**`rest` 形态的珠子（2026-11-17 用户追加，已实现 `614133d6b`）**：进度条两端各放一颗珠子，比中间「正在播放」那颗更小；两颗小珠分别是队列里的**上一曲 / 下一曲封面**。三颗珠子共用同一条轨道：中间是播放位、拖动 seek 仍只作用于它；**两端小珠是路标不是控件**——`pointer-events` 保持关闭，点它们不切歌、拖轨道也不会被它们截住（实现注释原文「markers, not controls - pointer-events stay off, so dragging the rail keeps seeking」）。窄屏（紧凑档）与 `expanded`/`quick`/`timeline` 不动。

**现状缺口**：`DockCapsuleState` 还没有 `timeline`（被记成 `expanded`，字幕/卡片/墙工具按 73 px 让位，会被 210 px 板子压住）；`quick` 仍是 250 ms、`timeline` 悬停无延迟，两套时序；`rest`（60–80%）与 `timeline`（`min(90vw,1440px)`）撑开锚点不一致；`isHidden` 与 `hideControlBar` 两套隐藏语义。

**四刀**：P0 store 加 `timeline` + 让位方读真实高度（0.5 h，可立即做，bug 级）；P1 抽 `resolveCapsuleMode(input)` 纯函数 + 全排列单测，行为不变（0.5 天）；P2 手感（quick 1 s、timeline 500 ms、20 s 窗口、再次移入退回、锚点统一，0.5–1 天）；P3 合并隐藏语义（0.5 天，等 M2-06）。完整决策表、`resolveCapsuleMode` 输入契约与验收见 [plans/capsule-states.md](plans/capsule-states.md)。

**P0 验收**：开 `timeline` 后 `<html data-capsule="timeline">`；底部字幕与墙工具停在板子上沿以上；紧凑档（<944 px）行为不变；`tsc` 0、单测绿。

### 4.16 M2-06 三选项对照（2026-11-18 提案；**已拍板 V1**，执行版见 plan §七）

桌面歌词与小窗在代码上是两件不相干的事：前者是主窗口的四个开关组合（已有、能用、但用户看不见也没有入口），后者是第二个窗口（完全没有，但 `remote` 那套窗口架子能复用大半）。所以 M2-06 先选走向，再谈工作量。

| 选项 | 内容 | 复用 | 估时 | 风险 |
|---|---|---|---|---|
| **V1 收口桌面歌词** | 设置 → 桌面页加一组「桌面歌词」：显示当前状态、一键开关、与壁纸模式互斥的说明；托盘入口保留并跟随勾选 | 主进程 `setDesktopLyricMode`（已有）、`DesktopPage.tsx`、四语 i18n | 0.5–1 天 | 小：只加 UI 与状态同步，不新建窗口 |
| **V2 新建小窗** | 第二个窗口只画胶囊（封面 / 标题 / 进度 / 上一首下一首）+ 可选歌词行；无边框、置顶、可拖、位置记忆、跟随主窗口播放 | `?remote=1` 那套骨架：`appSurface.ts` 分流、`createRemoteControlWindow` 的窗口创建 / 位置记忆 / 快照同步 | 2–3 天 | 中：双窗口播放状态同步要复用 bridge；窗口生命周期与「自动隐藏控件」要定规则；OBS 面不能受影响 |
| **V3 删掉桌面歌词** | 只留壁纸模式，托盘项与主进程预设一起删 | — | 0.25 天 | 小，但拿走一个已经在用的功能 |

**推荐：先 V1，再决定 V2。** V1 半天到一天就能把「功能存在、用户看不见、也不知道它在哪」补上；V2 是真正的新窗口，工作量与风险都比 V1 大一个量级，适合等 M2-05 的布局层与 M2-13 的 12 条真机验收都落定之后再排——那时小窗可以直接复用 `PlayerPageLayout` 发布的尺寸，而不是再猜一遍。

**若选 V2，拆四刀**：①`appSurface.ts` 增 `isMiniPlayerSurface`（`?mini=1`）+ `bootstrap.tsx` 挂 `MiniPlayerApp`（只读播放状态，不挂 `App`）；②主进程照 `createRemoteControlWindow` 写 `createMiniPlayerWindow`（无边框 / 透明 / 置顶 / 可拖 / 位置记忆 / 420×96 起），托盘加「小窗」项；③`mini/` 只复用胶囊 `rest` / `expanded` 两态（不引 timeline 板），歌词可选一行；④复用快照通道（把 `sendRemoteControlSnapshot` 抽成通用的 `broadcastPlaybackSnapshot`），先写一条「双窗口同时改状态」的用例。

### 4.17 M2-05 四刀（2026-11-18 提案）

| 刀 | 做什么 | 主要文件 | 估时 | 验收 |
|---|---|---|---|---|
| 05-a | 新建 `PlayerPageLayout`：声明歌词区 / 胶囊 / 侧板 / 顶部安全区四块，发布 `--player-safe-top:96` 与 `--player-safe-bottom`（胶囊高 + 32），并在 `PlayerBottomBarLayoutContext` 里补「当前胶囊高度」 | 新 `src/components/app/player-page/PlayerPageLayout.tsx`、`src/App.tsx`、`PlayerBottomBarLayoutContext.ts` | 0.5 天 | 播放页 DOM 里出现 `<PlayerPageLayout>`；两个变量在播放页可读、首页不发布 |
| 05-b | `VisualizerSubtitleOverlay` 读这两个变量，上下都不越界；**只在播放页生效**（VisPlayground / Theme Park 预览保持原样） | `src/components/visualizer/VisualizerSubtitleOverlay.tsx` | 0.5 天 | 1080p / 1440×900 / 360 / 320 四尺寸歌词不压胶囊、不顶边；预览页不变 |
| 05-c | ESC 三级阶梯：新增 `resolvePlayerEscapeStep`（照 `bravaisKeyboardModel.ts:63-84`），在全局 keydown 一处按 `view` 分派：①命令面板 → 关；②右侧面板 → 关；③退回来源（墙 / 首页） | 新 `src/components/app/player-page/playerEscape.ts`、全局快捷键入口 | 0.5 天 | 三级各自可退；从墙进播放页、ESC 回墙；从首页进、回首页；面板与命令面板不被抢 |
| 05-d | 唯一落点核对 + 宽窄验收：确认进度只在胶囊、音量只在两处；360 / 320 宽下四样不互相压 | 无新文件 | 0.5 天 | 4.11 的四条全部打勾 |

**不做**：不改各可视化样式自己的排版（只给边界）；不做小窗；不改 `timeline` 的让位逻辑；不重写 `AppOverlays`。细节与风险见 [plans/player-page-and-mini.md](plans/player-page-and-mini.md)。

### 4.18 窄信息条底部渐变（2026-11-18，**禁改区**）

书脊底部那条「上面玻璃、下面灰板」的硬边又回来了一次。**这次不再改代码，只立规矩**：细节、提交号、实测数字与正确改法全部记在 [seam-narrow-bar.md](seam-narrow-bar.md)。

- 那条「消除割裂」的渐变是 `34e1053d8`（2026-11-15）加的：`mask-image: linear-gradient(180deg, #000 0 calc(100% - 96px), transparent 100%)`，挂在 `.mb-root.mb-spine` 上。
- 复发是 `69ee9d3cf`（2026-11-17）把同一个 mask 搬到 `.mb-spine__cover` / `.mb-spine__scrim`、96 改 140 —— 起因是真 bug（等高的 mask 会把竖排最后的「展开」按钮一起淡掉）。
- 硬边的机制：`.mb-root` 自带 82% 底色且是 `overflow: hidden`，apron 与淡出区间都被裁在它的盒底之下，渐变等于没写。
- **禁止**在没有用户确认的情况下改动：`MB_SPINE_BOTTOM_FADE` 这条 mask、`.mb-root.mb-spine` 的 `height/padding-bottom/overflow`、`.mb-spine__cover` / `__scrim` 的高度与 mask、`.bravais-seam:has(.mb-spine)` 与 `.bravais-seam-home-nav:has(.mb-spine)` 这两条、以及四个窄条共用的 `50% + blur(20px)` 那一条。
- 要改先看 [seam-narrow-bar.md](seam-narrow-bar.md) 第五、六、七节：先量 rect 与 `overflow`，再动 CSS；改完按三条验收（量 / elementFromPoint / 目视）。

### 4.19 动画机制对齐（2026-11-18 提案，M2-20–M2-25）

用户问「iOS 与原生鸿蒙之所以流畅，很大程度上是因为动画机制，相关思想有没有我们可以借鉴的」。只读复盘后的结论：**我们缺的不是曲线，是「主线程之外」和「中断时接手」**。

- **已经对上的**：稳态。逐帧值不进 React、逐帧动画只走 `transform` / `opacity`、生产 8 秒窗口 worst 17ms、零长任务、约 230fps。
- **没对上的**：① 换层是一次同步提交——trace 把 213.6ms 里的 188.7ms 归给 react-dom，阴影 / 颗粒 / 封面飞行三项 A/B 全部排除，生产仍是 50/42ms；② 被打断时从零重来——相机 pan 位置连续但速度归零，翻牌 `cancel()` 回中性位。
- **四条机制**（render server / 保留模式与表现层 / 可中断且速度连续 / 离屏预取）在 Electron 里的等价物分别是：合成器线程的 WAAPI、motionValue + 直写 DOM、spring 收 velocity 初值、预热解码与离屏合成。**不等价的部分同样重要**：没有独立布局线程，JS 驱动的动画一样会冻；`width` / `height` 永远不免费。

六刀的动机、落点、验收数字、否证条件与「不做清单」全在 [plans/motion-continuity.md](plans/motion-continuity.md)。三条要记住的：

1. **幕布不是错，错在起手时机。** WAAPI 的 `opacity` 在合成器线程推进，主线程卡 200ms 它照走；旧的幕布和要盖住的那次提交在同一个 commit 里，所以反馈迟到，观感是「一顿 + 一闪」。
2. **可中断不是「打断」，是「接手」。** 从当前值与当前速度起新一段，而不是 `stop()` 后从零重放。
3. **先量后改。** M2-24 是唯一还没被 A/B 否证的方向，但最可能的真相是「那 50ms 其实是提交」——先加 trace 定位，再决定写不写预取。

**已落地（2026-11-18 合并）**：`8998a891e`（20 帧的归属）、`9100d87cb`（21 按下即反馈 + 22 中断即接手）、`bc80d9ffd`（计划文档 §4.1–§4.3 补「落地」并写明与提案的偏离：不卸载 visualizer、不新写 IntersectionObserver、veil 不与内容淡入共用时钟）。验收数字仍待生产构建跑探针。

**后续两批（2026-11-19，`main` 直接提交）**：`a2a32b197`（23 手势即进度 + 24 单卡预热）；同日的 25（`src/motion/tokens.ts` + `src/motion/timeline.ts`，10 个文件只换引用）。23 与 24 各有半刀按 struct 限制没做，理由写在 plan §4.4 / §4.5 的「落地」段：墙一次只渲染一层所以没有可预挂的下一层；目标层的条目表在 `openFrom` 之前拿不到，所以整页预取留待 trace 定位后再谈。

### 4.20 命令面板 C 档（2026-11-19 盘点，M2-27）

用户定的方向：**面板要能覆盖项目绝大多数操作、吃键盘，用户在这里用键盘就能做完绝大部分事**。以下是只读盘点的结论、三刀和已经拍板的口径（兄弟那两笔 `a915158aa` 置灰不可用命令、`e2af5d27e` 分轨入口保留不动）。

**一、激活入口（8 个；反引号全仓 0 命中，从未绑定）**

| # | 入口 | 位置 |
|---|---|---|
| 1 | Ctrl/Cmd+K（唯一全局键） | `src/utils/keyboardTargets.ts:110`、`useCommandPalette.ts:547` |
| 2 | 播放页点胶囊 | `FloatingPlayerControls.tsx:407,898`（`clickOpensPalette`） |
| 3 | 槽位栏固定 ⌘ 键 | `CapsuleSlotBar.tsx:107` |
| 4 | 墙工具按钮 | `WallToolsButton.tsx:57` |
| 5 | 右侧面板把手滑轨 | `PanelHandle.tsx:264`（aria 用的 `ui.openCommandPalette` 四语缺键） |
| 6 | 过滤面上裸 `s` | `useCommandPalette.ts:602` |
| 7 | 命令自带 `openHotkey` 4 条 | `:` execute-mode、Ctrl+F filter、Ctrl+P queue、Ctrl+B navigation |
| 8 | 程序内直开某条命令 | `openCommandPaletteCommand(id)`：歌词导出 ×2、歌词分段 |

**二、规模（脚本口径）**：23 个命令文件、注册约 **125 条**（脚本数到 213 是工厂参数双计）；其中 **35 条是 `settings-toggle-*` / `desktop-toggle-*` 开关**；8 条挂 surface、4 条 `openHotkey`、18 条 `executeShortcut`、12 条 `requiresInput`、56 条带 `isAvailable` 门、1 条 `hidden`。`capsuleAction` 已归零（六槽位改版后快查行不存在）。

**三、假命令（本构建里永远不可用，7 条）**：`settings-ai-provider`、`theme-source-ai`、`theme-generate-current`（离线无 AI）、`hifi-navidrome-toggle`（Navidrome 变更链已在 M2-09 前置删掉）、`grid-reload-online-collection`、`grid-toggle-subscribe`、`keep-provider-word-timing-toggle`（在线集合 / 在线歌词源）。另有 `library-suite-picker` 只剩一个套件、`settings-lab` 是开发工具。

**四、surface 判定**

| surface | 体量 | 判定 |
|---|---|---|
| `filterViewSurface` | 60 行（唯一 `inline`） | **保留**：就地过滤，正确用法 |
| `pickerSurface`（可视化 / 背景共用） | 40 + 165 行 | **保留**：纯选择、选完即关 |
| `queueSurface` | 103 + 36 行 | **保留但收窄**：只做「跳到某一首」（全局已有 Ctrl+P） |
| `executeModeSurface` | 46 + 72 行 | **降级**：本质是语法前缀，后续做成 `!` |
| `lyricExportSurface` | 17 + 193 + 171 行 | **搬出**：导出表单回独立对话框（`LyricFileButton` 已有入口） |
| `lyricSegmentationSurface` | 104 + 276 + 64 + 122 行 | **搬出**：编辑器进 `UnifiedPanel` 新页签 |
| `librarySuitePickerSurface` | 71 + 108 行 | **删**：只有一个套件 |

**五、三刀**

| 刀 | 做什么 | 估时 | 验收 |
|---|---|---|---|
| a 清账 | 删胶囊 `title`（`player.capsuleOpensPalette`）；补 `ui.openCommandPalette` 四语键；删 7 条假命令 + `library-suite-picker` 与它的 surface/view；`settings-lab` 改 `hidden` | 0.5 天 | tsc 0；面板搜 ai/navidrome/在线集合 无结果；`settings-lab` 不出现在列表；置灰逻辑仍生效 |
| b 搬出与合并 | 歌词导出回对话框（删 380 行 surface）；歌词分段进面板页签（删 566 行 surface）；`background-*` 6 条 + `visualizer-*` 直选 6 条合并成 2 个 picker | 1–2 天 | 面板 surface 8 → 4；「导出歌词」回车出对话框；「歌词编辑」打开面板对应页签；删掉的文件 0 引用 |
| c 入口与键盘 | 反引号做第二全局入口（与 Ctrl+K 等价，输入框内不触发）；入口 8 → 5；35 条开关收到 8 条、其余降级为设置页跳转；补 6 组键盘缺口（全局搜索、打开歌单/文件夹/专辑、当前曲目操作组、播放历史、输出引擎、导入文件夹/M3U） | 2–3 天 | 不碰鼠标走完「搜歌 → 播放 → 加歌单 → 切输出引擎」；命令总数 ≤ 80；每组至少一条 `executeShortcut` 或分组内键盘可达 |

**六、已拍板（默认值，用户可改）**：①反引号 = 第二全局入口，与 Ctrl+K 等价（不是「对选中对象操作」的第二模式，先不分叉）；②入口保留 5 个——Ctrl+K、反引号、播放页胶囊点击、墙工具、程序内直开；删槽位栏 ⌘ 键（六槽位已可自定义）与面板滑轨按钮；③35 条开关留 8 条：日/夜、减少动效、透明播放背景、窗口置顶、纯音乐、跳过不可播放、底部字幕、常显切歌箭头，其余只留设置页行；④歌词编辑进 `UnifiedPanel` 第六页签（不新开窗口），歌词导出回对话框；⑤`a915158aa` 的置灰与原因说明是正面资产，不撤。

**七、不做**：不重写注册表与索引；不动 `@` / `--` / `s` 语法；不做自定义分组与自定义图标；不引新依赖；不碰 `src/services/history/**`（兄弟正在改）。

### 4.21 音质基线冻结（2026-11-19 夜）

HiFi 独占输出这条线暂时封版，行为写进 [`plans/hifi-baseline.md`](plans/hifi-baseline.md)，规则写进 `AGENTS.md` 的「禁改区」与 `AI-CODE-CONTRACT.md` 的 **C-14**。

- 当前状态：换歌 / stop / 重启回独占（换歌等新流 `audio-out-params` 到达后才 arm，避免撞 mpv 收尾旧流）；暂停与播放中**刻意不回**（0.3–0.5 s 无样本）；掉共享的三个触发是 seek、under-run 风暴、端点失败。
- 2026-11-19 最后三笔：`defb9cbd8`（把回独占推迟到新流就绪，修偶发呲呲）、`f75a12546`/`cb71cfb84`（徽标档位与附着物的过期断言）。
- 2026-11-25 第三轮 AO 实验（`docs/plans/hifi-ao-round3-report.md`）：32 分钟 274 次定位 **274/274 保持独占、0 under-run**，断口 p50 262 / p95 278 / max 644 ms，mpv RSS 34→36 MB 无增长；44.1↔192 换采样率 100 轮 **100/100**（p95 279 ms）；另一段 44.1/16 长播 20 分钟 200 次同样 **200/200**（p95 408 ms，44.1 比 192k 多约 130 ms）；合计 **574 次样本、0 失败**；**换歌窗口的 under-run 会把会话打到共享、本曲不恢复（12 轮里 6 轮）**，待修；快照新增 `exclusiveEstablished`，把「设置里选了独占」与「独占输出真的建立」分开。
- 剩余候选（未开工）：暂停回独占（需排除 seek/换歌进行中的暂停）；硬件音量接管滑块（M3-12 P1 的 `VolumeControl`）；seek 掉共享是否还有必要（干净环境下 seek 本身是干净的，但真机仍会偶发）。

### 4.22 启动性能（绿色版口径，2026-11-19 提案，M1-13）

**口径**：目标是**绿色版**（`release\win-unpacked\Folia.exe` 与 portable zip）。F5 开发实例只作对照，不用它的数字验收。当前 `release/` 未构建（11-16 的旧包已删），测量前要用当天的代码重打。

**生产包体积（2026-11-19 门禁构建产物 `dist/assets`，可直接复算）**：JS 共 310 文件 14.9 MB；**首屏关键两块 = `bootstrap-*.js` 3,330 KB + `config-*.js` 1,666 KB ≈ 5.0 MB**；另有懒加载的 `_virtual_icu-folia-dict-*.js` 3,814 KB（拼写检查词典）、`three-*.js` 812 KB、`lib-*.js` 578 KB。绿色版冷启动要先解析+执行这 5 MB，这是 dev 与绿色版共同的、但 dev 被 vite 逐模块放大的一笔。

**三段成本**（估算，待 M1-11 基线校准）：

| 段 | 证据 | 量级 |
|---|---|---|
| 首帧前：5 MB 关键 JS 的解析与顶层执行 | 上面的 dist 体积；`src/App.tsx` 前 200 行 145 条 import；`i18n/config.ts` 静态装 5 个语言包且在模块加载时展平 zh-CN | 0.3–1.0 s（冷盘更差） |
| 首帧后：曲库两次全表读 | `useLocalLibrary.ts:45` 与 `App.tsx:735` 的 `useSessionRestoreController`（`:128`）各调 `getLocalSongs()`；内部 `ensureLocalLibraryInitialized()` 扫全部主键 + `local_music.toArray()`（含歌词正文 16.3 MB）+ 整表迁移 | 0.5–1.5 s（1.5k 首） |
| 首帧后：封面预热与孤儿扫描抢 IO | `localCoverAssets.cjs` 预热 256+512 两档；bootstrap 同时起 legacy 封面迁移与 `sweepOrphanArtifacts` | 0.2–0.8 s（抖动） |

**绿色版特有的三类成本**（必须进测量报告，不等于改代码）：①未签名 exe / asar 每次启动被 Defender 实时扫描（冷启动尤其明显；把「把程序目录与 `data/` 加入排除项」写进打包文档即可，不改代码）；②asar + 405 MB unpacked 的冷盘读取；③数据目录在 exe 旁，用户可能放在机械盘或 U 盘。

**四条改法（按绿色版收益排序）**：

1. **曲库单飞 + 会话级初始化缓存**（0.5–1 天）：`getLocalSongs()` 加模块级 in-flight 共享与快照缓存；`ensureLocalLibraryInitialized()` 会话内只跑一次。启动期两次读 → 一次。
2. **迁移版本门**（0.5 天）：迁移版本写进 DB meta，版本一致就跳过 `normalizeLocalSongFromStorage` + `migrateLocalSongsRenderHints` 的整表遍历。
3. **首屏轻投影**（0.5–1 天）：首屏只读 id/标题/艺术家/专辑/时长/封面等轻字段，歌词正文按曲按需读；先核查 `getLocalSong` 与搜索索引的读取面，确保歌词、搜索、导出仍拿得到全文。
4. **i18n 按需加载**（0.5 天）：只同步加载当前语言 + zh-CN 兜底，其余 `import()`；`flattenLocale` 改为首次缺键才展平。绿色版预计省 0.1–0.3 s，dev 下更明显。

**测量协议**：重启机器后第一次启动记「冷」（≥3 次，取中位）；紧接着再启一次记「热」；每次记录「进程启动 → 遮罩隐藏 → 曲库可交互」三段（先加 `performance.mark`：`whenReady` / `did-finish-load` / `bootstrap-start` / `first-commit` / `library-ready` / `covers-warm`）；同时记录当日 `dist/assets` 首屏 chunk 体积。F5 单独记一行做对照。**基线（M1-11）跑完之前不要开第二个实例**，否则污染数字。

**验收**：绿色版冷启动 ≤2.5 s（`plans/perf-budget.md` laptop 档）、遮罩 ≤1.2 s、曲库可交互 ≤3 s；热启动 ≤1.2 s。dev 不设硬指标。

**纪律**：不碰 HiFi 与动效两处禁改区；不给启动路径引新依赖；不为数字改产品行为（空库仍要能进、继续播放仍要恢复）。

### 4.23 运行期性能（2026-11-20 基线首读，M1-14）

第一份完整基线（`d80a04092`，laptop 档，100 分钟，failed/partial/disturbed 全空）把四个问题摆出来了，证据与修复排序见 [plans/perf-fixes.md](plans/perf-fixes.md)：

| 项 | 预算 | 实测 | 先说结论 |
| --- | --- | --- | --- |
| 空闲内存 | ≤ 400 MB | 835 MB | 至少 600 MB 是 Chromium/GPU 基线，400 MB 在单窗口 Chromium 下基本不可能，**口径要重定** |
| 播放内存 | ≤ 800 MB | 850 MB | 与换页泄漏相关（20 轮后 1.6 GB） |
| 帧时 p95 | ≤ 20 ms | 32.6 ms | 播放页合成压力；先跑逐样式帧成本表再决定压哪层 |
| 换页 | ≤ 100 ms | 开搜索 218/452 ms | 数字含退场动画时长；真正的主线程尖刺在进出集合页（81 / 52 ms） |
| DOM 节点 | 不增长 | **每轮 +2 040** | 确定是泄漏，先定位再修 |

执行顺序（不许跳）：**① 泄漏定位（0.5 h 仪器）→ ② 修 cleanup（0.5–1 天）→ ③ 预热归因（GPU private 442 MB）→ ④ 预热策略改造 → ⑤ 换页预算拆口径 → ⑥ 帧成本表**。
纪律：同 commit、同库、同机器复跑；只比趋势；不碰 C-14 音质链路与两处禁改区；不为数字关产品效果。


### 4.24 历史看板墙（M2-30，2026-11-20 定稿）

**形态**：同属 Bravais 集合层（不是独立页面、不是覆盖层），海报随相机一起动，与专辑/艺人海报行为一致。左侧看板海报画五块阅读区，右侧门卡墙无限循环，点门卡进各自的虚拟集合。

**门卡与去向**：TOP 10 / TOP 30 / TOP 100 → 虚拟专辑（复用专辑海报 + 专辑墙马赛克，无需造封面）；最常听艺人 → 首页艺人视图 + 来源过滤；最常听专辑 → 首页专辑视图 + 来源过滤；最近收听 → 虚拟专辑（最近 50 条，时间倒序）。不足 10 首时 TOP30/100 不出现。

**窗口**：默认 90 天，设置里 7/30/90/365；所有时间筛选按天算（1 月 = 30 天，1 年 = 365 天），月份条 = `ceil(天数/30)` 段（最多 12）。

**三条约束**：①无限循环 key 唯一，高亮只认第一轮；②虚拟集合不落盘、不进最近打开、离开回收；③不新增数据表、不动播放链路。

**分刀**：V0 合成集合骨架 1 天 / V1 看板墙 1.5 天 / V2 虚拟专辑 1.5 天 / V3 艺人·专辑榜 1 天 / V4 最近收听 0.5 天 / V5 打磨 0.5–1 天，共 6–7 天。细节与验收见 [plans/history-board.md](plans/history-board.md)。

**二期**：海报分块看明细、年度回顾、门卡自定义。

**落地记录（2026-11-21）**：V0–V5 全部落地，`main` = `a44810592`。
- 数据层：`src/services/history/historyBoard.ts`（353 行）+ `historyBoardLoader.ts`（205 行）+ `src/types/localHistory.ts` 的 `HISTORY_BOARD_ID`（叶子，不入 suite）。
- 左海报：`BoardPoster.tsx` 446 行 + `historyStats.ts` 359 行 + `historyBoard.css` 910 行——英雄行（累计时长 / 听完数）、终身三数、整年 36 周热力图（格子可点开那一天）、两枚钟面（小时 / 星期）与轮播、周总结、可翻转 TOP5 词云（`TopCloudCard.tsx` 460 行 + `cloudPhysics.ts` 318 行，漂移 30 s 换一轮）。
- 右墙：`historyDoorCards.ts` 只吃 `HistoryBoardSnapshot`（`buildHistoryDoors({ snapshot, songsById, t, coverUrlFor })`），TOP10/30/100 与「最近收听」（`HISTORY_RECENT_LIMIT = 50`）是虚拟专辑、复用专辑墙马赛克；最常听艺人与最常听专辑直接进首页对应视图并带来源过滤；不足 10 首不出 TOP30/100。
- 入口：首页第五区六张集合卡（`554a7e6b0`）+ 设置里的统计窗口（7/30/90/365 天，默认 90）；面板历史页签只放正在听的那一首（`b78d6f401`）。
- 审计结论：V4 的两处口径 bug 已修（门卡不再按全时段 `song.playCount` 排、最近收听回到 50）；未发现新的死代码或越层引用。

### 4.25 喜爱度引擎（M3-13）

| 切片 | 内容 | 估时 |
|---|---|---|
| S1 | `affinityModel.ts` 纯函数（衰减 / 证据 / 采样）+ 性质测试 | 1 天 |
| S2 | Dexie 1.5 建表 + `playTracker` 事务后写入 + 收藏/歌单挂钩 + 日帽/会话帽 + 记录开关默认开（只记录、不改播放；队列开关默认关） | 1–1.5 天 |
| S3 | 离线回放工装 + 首份评测报告（命中率、秒切率、探索池听完率） | 1 天 |
| S4 | 熟悉队列接入采样（探索池 + 口味基准 + 会话去重 + 歌手/专辑配额） | 1.5 天 |
| S5 | 点赞/点踩 UI、每日配额、长按「不喜欢」、撤销、单曲重置、三语文案 | 1.5–2 天 |
| S6 | 上下文拟合（时段/星期作为采样期乘法项，不写进分数，可选） | 1–1.5 天 |

> 依赖 M3-02（已完成）。S4 是 M3-06b 的前置；S5 与 M3-06c 的「熟悉度滑杆」合并实现。整轮 7–9 天，MVP（S1–S2，只写不读）2–2.5 天。设计细节、证据权重表、数据模型与未决三条见 [plans/taste-affinity.md](plans/taste-affinity.md)。
> **2026-11-25 复核（三十七次重排）**：S1–S5 **已在树内**，不是「代码未开工」——`e0d145908` 纯评分模型（`src/services/taste/affinityModel.ts`）、`753c188a0` 写路径（Dexie 1.5 `song_affinity` + `playTracker` 事务后 best-effort 写入 + 收藏/歌单证据）、`cc4d506af` 离线回放评测（`replayEvaluation.ts`）、`c4d0404e9` 熟悉队列接入（`src/player/startQueue.ts` → `drawAffinityQueue`，陌生模式翻权重，探索比例按模式取 `AFFINITY_EXPLORATION`）、`e71b14ad5`+`29be86536` 手动点赞/点踩（`AffinityRow`，可撤销）、设置页「收听偏好」组与「按喜爱度抽取队列」开关已上（`src/components/modal/settings/pages/PlaybackPage.tsx`）。剩 **S6 上下文拟合 1–1.5 天**（可选，未开工）。⇒ M3-06b 不再需要自带打分，直接消费 `readAffinityMap()`；M3-06c 的探索比例与口味基准也已可用。 **2026-11-25 验收与审计**：`test/unit/taste` 63 通过、连同 history/player 187 通过；逐项核对分数常量、衰减顺序、配额、采样与「事务后写入」均与计划一致；审出并修掉三处——播种函数零调用者（老库升级后全 50 分，已在 `src/bootstrap.tsx` 首屏后补调用）、采样器内部用 `Date.now()` 而不是调用方的「今天」（改为可注入 `today`）、`takeOne` 的死参数；两处如实挂账：`exposure-skip` 只声明未采集、`historyDailyDrift` 没有 UI（等 S6 或随 M3-06b 补）；并把本文 S2 行「总开关默认关」更正为「记录开关默认开」。
> 2026-11-25（三十六次重排，`main` = `0d564d14b`）：**M2 清零**。两件探针一次测完（`a657ca7fe` 探针脚本 + `plans/m2-23-24-probes.md` 读数与判决）——①M2-23 观感读数：按下→压暗首帧 13 ms、点击路径松手→新层 68 ms、拖拽提交 194 ms、回弹 85 ms；并量出两处真事故：抬起量漏了 `1`（卡片缩到 2%）、逐帧 transform 撞磁贴面 300 ms 过渡，修在 `0d564d14b` + 2 条回归单测；②M2-24 被 trace **否证**：新层出现前 212.5 ms 里主线程忙 185.8 ms（提交链 + 样式重算 + 层化 + 布局），`ImageDecodeTask` 0、合成器 Commit 1.9 ms ⇒ 「整页预取」关闭，真方向是把那次 commit 变小（新方向，未开工）。同时 **M3-06a 随机探索页已落地**（`4dcf28a09`/`02423dc0d`/`f74052d4c`/`b8909866a`/`7035dcaee`，拍板「复用 explore 墙 + 新增 discover 数据源」）。M2 剩余 **0 天**；下一步关键路径 **M3-06b 熟悉/陌生四分区**。
> 2026-11-25（三十五次重排，`main` = `cabe18bda`）：M2 收尾两刀之一落地——**M2-19 P3 隐藏语义合并**（`cabe18bda` 新增 `src/components/floating-player/capsuleVisibility.ts` 的 `resolveCapsuleVisibility({controlBarHidden, chromeHidden, inPalette, overlayOpen})` → `{reason, mounted, visible}`，`FloatingPlayerControls` 只从它派生 `isHidden`/`isCapsuleVisible`/卸载判断/`canAnchorPalette`，行为不变 + 6 条全组合单测；门禁 tsc 0、`test/unit/floating-player` 48 通过、组件 `playerBottomBar` 24 通过、dedicatus 新问题 0）；**M2-13 十二条真机验收由用户确认「已经可以了」**。M2 至此只剩 **M2-23/24 两件探针**（探针已派工，进行中），**M3-06a 随机探索页已开工**。
> 2026-11-24（三十四次重排，`main` = `a68a5767b`）：M2-34 与 M2-35 一次做完，八笔提交（`6427eaf10`…`a68a5767b`），我逐笔复核并独立跑门。**扫描**：`6427eaf10` 目录名/点文件不再被扩展名白名单吞掉（`Vol.1`、`.foliaignore`；appeared/disappeared 只拦临时扩展名与系统点文件），`406c054d4` 随机队列重建从 O(n²) 改 `Set`（两万首一次遍历，单测钉住 <10 ms）。**命令面板**：`4001dadd1` surface 命令在菜单/固定行回车不再空转（`paletteCommandAction` 把行分 input/surface/execute 三类，surface 走 `openCommand`）；`8b2b7442d` 十四条「状态已满足就消失」改成灰行说明原因（三语文案 `palette.disabled.*`，`isAvailable` 只留给真的不存在的构建/平台）；`fb2a6d0bc` 九条设置命令落到行（`settings-storage` 与 `settings-local-library-watch` 原来落错到 `app` 页，已改指向 `storage`），顺带让设置搜索只索引平台可用的命令；`c159219f4` 一级分组 7 → 8 组（播放控制 / 队列 / 曲库与导航 / 歌词 / 音质与输出 / 外观与动效 / 数据与备份 / 设置深链）。**验收读数（我独立复跑）**：`tsc --noEmit` 0；全量单测 **814 文件 / 9,723 通过 / 22 跳过（53 s）**；`dedicatus` 新问题 0（基线内 38）；`check-offline --summary` 出网命中 0；`check-glass` 0 new / 6 known / 1 既有 warning；e2e 按用户口径未跑。**三处偏离，我判可接受**：①「每组 ≤12」在 214 条命令下八等分不可能（每组 27）——菜单改为「精选 ≤12、剩余交给 `menuIdForCommand` 与二级搜索、根层『全部命令』是完整目录」，`paletteMenus.test.ts` 已把「每菜单 ≤12」与「每条命令恰好一个家」都钉成断言；②`search-*` 的 `typeSomethingFirst` 未做（`disabledReason` 拿不到输入，硬做会让搜索行永远置灰）；③M2-34 的 A3（按 watcher 路径增量重扫）按任务书「可选」未做，理由已写在该行。**顺带对齐路线图**：把 12 条历史已完成但未划线的 M2 行补上删除线（M2-04/05/06 由 M2-31 与 11-18 的刀收口，M2-20/21/22/25/26/27/28/29 早已落地），M2 剩余按实修正为 1.5–2.5 天。
> 2026-11-24（三十三次重排，`main` = `6173e21f7`）：用户提醒「M2-32/33 应该做过了」，复核**属实**——五条数据安全（清缓存保留 `local_dir_handles` / `local_snapshot_*`、备份返回 `needsRebind` + 存储页逐根重绑、导入合并不覆盖、读失败不再清空歌单上下文、包里补了 `play_events`/`play_daily`）与四条播放一致性（起播失败真的播下一首、`stop()` 递增 `loadId`、删除歌曲后游标修正、收藏歌单去重）都已在此前提交里落地，两条一并划掉；M2 剩余 6.5–10 → **2.5–3 天**。同时清理：删 14 份已收口的计划文档（player-chrome / player-capsule-gui / player-capsule-handoff / capsule-slot-bar 三份 / settings-audit / settings-refactor / settings-storage / dead-code-scan / upstream-sync / hifi-output-volume-sync / liquid-glass-designer / shuffle-queue，结论都在 git 历史与本文件里），`docs/README.md` 索引同步；删掉 `.tmp`（31 MB）、`dev-dist`、`dist`、`test-results`、`claude-notes`（11-19/20 性能草稿，结论已在 `perf-budget.md` / `perf-fixes.md`）；移除停在 11-22 的 `folia-lite-base` worktree 与已并入的 `feat/capsule-liquid-glass` 分支。

> 2026-11-24（三十二次重排，`main` = `6173e21f7`）：调音师把散在五处的音频处理收进一个浮层（10 天工期一次做完）——`6173e21f7 feat(audio): one workspace for listening, remixing, transitions, inspecting and output`（31 文件 +1,624/−178）：`src/stores/useAudioWorkspaceStore.ts`、`src/components/audio-workspace/**`（Panel / QuickStrip / SectionRail / SectionBody / 五分区 / `useAudioEqualizerDraft`）、`FloatingLayerId` 加 `audio-workspace`、命令 6 条（`audio-open` + 五条深链）、槽位动作 `audio-panel` 与 `stem-mixer`、胶囊按钮改名、设置页改指向、旧音效窗标「将移除」。根 README 由你本人重写（`ca83beeec`）。**我的复核**：tsc 0；`test/unit` 813 文件 / 9,708 通过 / 22 跳过（我独立复跑，与交付自报一致）；dedicatus 新问题 0（基线 38）；`check-offline --summary` 出网 0；`check-glass` 0 new / 6 known / 1 既有 warning；专项 69 文件 / 691 用例绿。审计三条：①实现与计划一致，且没有复制 EQ 逻辑——旧窗与新分区共用 `useAudioEqualizerDraft`，`Inspect` 的频谱从 `motionSignals` 逐 rAF 画、不进 React 状态，非当前分区不挂载；②两条小债：`AudioWorkspacePanel` 与 `StemMixerPanel` 一样挂在 `FloatingPlayerControls` 里（宿主卸载就没面板，长期建议挪到 `AppOverlays`），且 `AudioWorkspacePanel` 没接 `theme` 入参（文本框色走默认主色）；③测试缺口：只有 store 单测，面板与分区没有组件测试，也没有 e2e（按当前口径不跑全量）。M2-36 / M2-37 / M2-38 三条一并划掉，M2 剩余 8–11.5 → **6.5–10 天**。下一步按既定顺序：M2-32 数据安全（清缓存丢授权 / 备份不能重绑）→ M2-33 播放一致性 → M2-34 扫描与随机队列 → M2-35 命令面板整改。
> 2026-11-24（三十一次重排，`main` = `37a0fcce2`）：今日 14 笔，三条线——①**播放一致性开始收口**：`bb8164f8b` 起播失败改成真的播下一首、停止后不再被在途加载重新拉起，`37a0fcce2` 删除队列歌曲后游标停在原位置，`4540f4ebc` 槽位契约跟随新播放模式；另 `ff9d215a8` 用「五种播放模式」取代原来的循环开关与随机按钮。②**数据安全第一批**：`c8874bf9f` 备份/导入改为「库保持可读、导入永不覆盖现有歌单」，M2-32 的③落地、①/②部分落地（剩空场景清理与目录句柄重绑）。③**HiFi 徽标第三版 + 设置页收尾 + 两笔性能**：`3de9813cd`/`1eab82af1` 徽标回到玻璃胶囊、`59f6528b3`/`5cccd08b2` 金色只留给两个原生档、`235de41cd` 外部路由改写 OUT、`1ec02818b` 三字母等宽；`b6e83b513` 设置页每页一个标题、删掉上游更新日志、快捷键如实标注；`769b1cea2` 封面像素只采样一次、`a7cbd6922` dev 不监视工具链且启动不请求网络。
> 2026-11-23（三十次重排，`main` = `aa26dd52a`）：今日四条线——①大窗统一（`aa26dd52a`，新增 `WindowSurface` 基类 + `settings-window`/`work-window` 预设，设置窗与主题乐园共用一层壳，场景气泡因「嵌套 backdrop-filter 互斥」暂留实色）；②命令面板收尾（`caf648747` 滚动边界/菜单重排/磁贴规格 + `042dc8e12` 磁贴落地：4 列 × 92px 格、方向键 + Home/End 二维移动、叶子显示热键）；③M2-31 设置菜单整合验收（`e1250e453`：11 页并 5 页、删 9 个死项、探索入口接回、AI 页注册、回滚误删的语音输入暂停；42 条单测红全为交接滞后，已修；读数 `test/unit` 9,681 通过 / 22 跳过、dedicatus 0 新问题、check-glass 0 new）；④**专业审计 13 条问题逐条核查完成**（§4.26）：12 条属实或部分属实，其中「清缓存丢目录授权」「曲库读取失败清空歌单」「备份导入覆盖歌单/收藏歌单可能两份」「播放失败只换标题不带起下一首」「编辑队列后下一首错位」「自动扫描漏 `Vol.1`/`.foliaignore`」为数据安全与播放一致性级缺陷，新增 M2-32（3–4 天）、M2-33（1.5–2 天）、M2-34（1–1.5 天）三条，M2 剩余由 2–4 天变为 8–11.5 天；⑤命令面板 209 条逐条盘点完成（三个「回车没反应」机制 + 四类清单 + 分组重排 + 用户指定三条新命令），新增 M2-35（1.5 天），M2 剩余变为 9.5–13 天；M3 不变（53–70.5 天）。

### 4.26 专业审计 13 条：逐条核查（2026-11-23，只读）

审计兄弟给的 13 条，逐条对着代码核过；结论分「属实 / 部分属实 / 需实测」，全部已拆进 M2-32 / M2-33 / M2-34。

| # | 问题 | 核查 | 关键证据 | 归入 |
|---|---|---|---|---|
| 1 | 清缓存丢目录授权 | **属实** | 句柄与快照都存缓存表（`src/services/db.ts:304-327`），`clearCacheTables`（`:292`）连表删；歌曲行无句柄 | M2-32① |
| 2 | 恢复后无法重绑目录 | **属实** | 句柄不可序列化、备份不含；resync 走 `getDirHandles`；重导入建新根 | M2-32② |
| 3 | 导入备份覆盖歌单 | **属实（部分）** | 歌曲只补缺（`backupImport.ts:87-88`），entities/assignments 直接 `bulkPut`（`:91-93`），歌单只处理重名（`:100-113`） | M2-32③ |
| 4 | 曲库读失败清空歌单 | **属实** | `getLocalSongs` 异常返回 `[]`（`db.ts:229-232`）+ `repairPlaylistSongIds` 全判失效后写回 | M2-32④ |
| 5 | 播放失败只换标题 | **属实** | `usePlayerCore.ts:283-286` 只 `queue.next()`；`useQueue.ts:35-36` 注释明说 `next()` 不启动音频 | M2-33① |
| 6 | 异步起播竞争 | **部分属实** | `useLocalAudio.ts:67-68` 有 `loadId` 代际、成功路径查（`:85-88`），失败路径不查（`:79-83`）；`stop()`（`:131-136`）不递增 | M2-33② |
| 7 | 编辑队列后下一首错 | **属实** | `useQueue.ts:72-74` 只传长度，移动不改长度 ⇒ 顺序不重算 | M2-33③ |
| 8 | 备份不完整/误报成功 | **属实** | `SETTINGS_PREFIXES = ['web:','folia_']`（`backupExport.ts:19`）；播放历史不在包内；导入无校验 | M2-32⑤ |
| 9 | 自动扫描漏事件 | **属实** | `localLibraryWatchRecords.ts:32-49` 只认音频扩展名，`Vol.1`/​`.foliaignore` 被过滤 | M2-34① |
| 10 | 扫描额外 IO | **属实** | `localLibraryAutoScan.ts:321-323` 用对象引用比句柄 | M2-34② |
| 11 | 随机重排 O(n²) | **属实（微基准）** | `sequencing.ts:113` `filter(index => !kept.includes(index))`；1 万首 31 ms，不等于帧耗时 | M2-34③ |
| 12 | 收藏歌单两份 | **属实** | 缺 favorite 时自动建（`localPlaylistService.ts:365-378`）+ 导入原样 push | M2-33④ |
| 13 | 一次变更扫整根 | **需实测** | `resyncFolder` 走整目录扫描，没找到增量路径；待大库实测成本 | M2-34② |

> 判读口径：**数据会静默丢**的（1–4、8、12）优先于**播放行为可见错**的（5–7），最后是**性能与漏事件**（9–11、13）。1 与 8 会一并解决「用户重装/换盘后库失效」这条最大的信任问题，建议先做 M2-32①②⑤。

## 五、排期（D1 = 2026-11-16，周一）

按「一个代码会话连续投入 + 一个并行会话」估；估时是会话工作日，不含等待与返工。

| 周 | 日 | 主线（会话 A） | 并行（会话 B） | 里程碑 |
|---|---|---|---|---|
| ~~W1~~ | ~~D1~~ | ~~M1-08 三刀执行（死文件 / 死导出 / 目录资产）~~ | ~~—~~ | ~~18 组死文件与 4 个依赖删完；死导出清零；`.github` 与 `design` 有定论~~ |
| W1 | D1–D2 | **M3-02a（H0）** 表 + 回填 + 清理 | M2-12 移除 Ponder | Dexie 1.1 落地，旧数据变 `play_daily`；按 G 的教程退场 |
| W1 | D2–D4 | **M3-02b（H1）** `playTracker` 接播放核 | M2-02 面板字号收口 | 播完 / 跳过 / 换歌都有记录；四页字号统一 13/14 |
| W1 | D4–D5 | **M3-02c（H2）** `historyStats` + 切 `poolForMode` | — | 熟悉 / 陌生能查真数据 |
| W2 | D6–D8 | **M3-06a** 随机探索页 + 长按入口 | **M3-02d（H3）** dashboard | 长按进页；预览 / 换一批 / 播放这批 |
| W2 | D8 | — | M1-07 重打绿色版 | 记录新 win-unpacked / zip 体积 |
| W3 | D9–D11 | **M3-06b** 熟悉 / 陌生分区 | — | 两个模式从「半成品」变「真」 |
| W3 | D11–D12 | M3-06c P0（存歌单 / 加入队列 / 这首不要） | — | 批次可编辑 |
| W4 | D13–D14 | M3-06c P1（换批不重复 / 熟悉度滑杆） | — | 组歌单扩展成型 |
| W4 | D15 | 缓冲、修红、复跑全量门禁 | — | 收口 |

**实际进度（2026-11-16）**：D1 整天用在 M1 收口（M1-08 / M1-12）、M2-12 / M2-01、M2-13 的规格与皮肤、上游批 3、门禁脚本与性能工装；**M3-02a 未开工，关键路径从 D2 起算，整体顺延 1 天**。表格里未划掉的行才是要做的。

**实际进度（2026-11-19）**：历史库线 **M3-02a–d 全部落地**（H0 `0b9876b08` / H1 `3a4256c8e` / H2 `acf5350ba` / H3 `127aa0234` / H4 `9cce01d2f`），关键路径已推到 **M3-06a → M3-06b → M3-06c**；另外 D2–D4 的两天实际被「音质基线（独占输出）+ 信号徽标 + 命令面板 C 档 + 动画词汇表」占掉。11-19 的 80 个提交里约一半是音质那条线的返工与收口，教训已写进 `AGENTS.md` 与 C-14，之后不许再随手改。

**实际进度（2026-11-25 晚）**：**M3-06b 熟悉 / 陌生落地**（`023a8f069`/`da7369346`/`03a9283f4`）——一页三问，模式由页面自己的三个词切换；熟悉度是纯函数（六个计数器、0–100），口味模型只参与排序，所以模型还没学到东西时页面照样有内容。三处偏离：①陌生页的「整张没碰过」允许整张 1 次播放（否则单曲试听后整张就永远出不来）；②`播放这批` 在熟悉 / 陌生页改为「合并全页去重」，因为这两页没有「这一批」的概念；③开窗手验未做。下一步 M3-06c。

**实际进度（2026-11-25）**：**M3-06a 随机探索页落地**（`4dcf28a09` 抽签与分区纯函数 / `02423dc0d` 墙上四分区 / `f74052d4c` 长按入口 / `b8909866a` 命令面板）。拍板为**复用既有 explore 墙 + 新增 `discover` 数据源**（不新写视图），四分区口径、种子规则、入口与门禁读数见 plans/m3-06a.md。下一步 M3-06b 熟悉 / 陌生分区。

**关键路径（2026-11-27 深夜更新）**：音质线整体收口（M3-12 实验驱动的 14/15/16/17/19/20/21 全部关闭），原先的 M3-06 探索线也已走过 a/b 两刀；**新的主线是三选一**——歌单线（M3-09、M3-11 均已落地；剩 M3-08 智能歌单 2–3 天）、歌词线（M3-04 已改为强制对齐并放开依赖，暂估 5–7 天待探针 → M3-07 歌词搜索 2–3 天）、或探索线收尾（M3-06c 2.5 天 → M3-06d 等满一年数据）。M3-01 影子频谱 0.5–0.75 天可随时插队；M3-13 S6 上下文拟合 1–1.5 天不占关键路径（M3-10 教程接线已于 2026-11-27 完成）。

**动画线（M2-20–M2-25，2026-11-18 新增）**：20 + 21 + 22 三刀已于 2026-11-18 合并落地（`dabc3215f`）；23 + 24 于 2026-11-19（`a2a32b197`）；25 于 2026-11-19 收口（`src/motion/`）。**不占历史库关键路径**。~~线内未完项（两件探针）已于 2026-11-25 收口：23 量出并修掉「缩到 2%」与 300 ms 过渡打架（`0d564d14b`），24 被 trace 否证并关闭（`a657ca7fe`）。~~

**总量（2026-11-27 深夜复核；M1 除 M1-15 外关闭、M3 功能面闭环）**：**M2 = 0**；**发布（v0.1.0 绿色版）剩余 2–3 天** = M1-15（修门 → 全量 11 门一次全绿 → 重打包 → 干净机冒烟 → 发版材料）；**建议同时做** M3-04 剩余验收 1.5–2 天（中文标定 / 真人抽验 / 两处 UI / 打包冒烟）⇒ **3.5–5 天**；**发布后**：M3-01 0.5–0.75、M3-06c P0/P2 1.5–2.5、M3-06d 1.5（等数据）、M3-13 S6 1–1.5、M3-22 余项 0.5–1（小计 5–6.75 天），再往后是暂缓的 M3-05 K 歌 4.5–6.5 与 M3-12 sidecar 21–29。发布判定与清单见 [plans/release.md](plans/release.md)。

**歌单线：已关闭。** M2-09（死链复活）→ M2-10（固化）→ ~~M3-08~~（智能歌单，已由探索页取代）→ M3-09（找回与重建）→ ~~M3-11~~（XSPF，2026-11-27 落地）；三项代码工作全部完成，不再占排期。

~~**教程线**：M2-12（2–3 天）建议先于 M2-01 做，先止损——现在按 G 打开的教程讲的是已删功能；M3-10 首批 8 篇 2–4 天，之后按需补，不占关键路径。M2-08 与 M2-11 已提前完成，W1 的并行位可先给 M2-12 与 M2-01–M2-07 的小项。~~

**教程线现状（2026-11-16）**：~~M2-12 已完成（Ponder 全删）~~；正文 8 篇已在 `docs/help/`，剩 M3-10 接进 `TutorialPage`——**2026-11-27 接线完成（`ac7c73e0b`）**：不再重建 `TutorialPage`，正文直接以 `?raw` 进包、帮助页顶部是目录、点进去整页读。

~~**M2-08 的位置**：已完成（2026-11-15），从排期移除；旧搜索页已删，`test/ui` 的搜索/过滤断言归 M1-01 收口后补。~~

~~**M2-11 的位置**：已完成（2026-11-15，`c36f9d3b1`），从排期移除。~~

## 六、旧编号对照

| 旧 | 新 | 旧 | 新 |
|---|---|---|---|
| ~~A1 / A6 / A7~~ | ~~已完成，不编号~~ | B4 | M2-05 |
| A2 | M1-01 | B5 | M2-06 |
| A3 | M1-04 | C0 | M3-01 |
| A4 | M1-02 | C1 | M3-02 |
| A5 | M1-05 | C2 | M3-03 |
| A8 | M1-03 | C3 | M3-04 |
| A9 | M1-06 | C4 | M3-05 |
| B0 | M2-01 | C5 | M3-06a–d |
| B1 | M2-02 | S-2 / S-3 | M2-07 |
| B2 | M2-03 | S-4 | 并入 M3-03 |
| B3 | M2-04 | — | — |

M2-09、M2-10、M2-11、M2-12、M3-08、M3-09、M3-10、M3-11 是本轮新增，没有旧编号。

## 七、本轮明确不做

在线音乐、同步服务、移动端、插件市场、多用户；以及任何会让运行时出网的功能。模型「首次使用下载」如果要做，先改零出网约束，否则不排。

歌单规则编辑器、按年份 / 码率 / 时长的智能歌单，本轮不做。XSPF 已在 M3-11 落地（读 + 写）；「歌单备份与跨应用重建」是 M3-09 的主体，M3-11 给它补上了标准书写格式。

## 八、产物的目录规划（定死，实施随 M1-05 与 M3-05）

完整定义在 [plans/asset-storage.md](plans/asset-storage.md)。摘要：

```
<程序目录>/data/
  IndexedDB/  Local Storage/  GPUCache/   Chromium userData（就是 data/ 根，不再分一层）
  local-cover-assets/               现状；迁到 artifacts/cover 随 M3-05
  artifacts/
    cover/<aa>/<sha256>.bin        原图（自描述，无 json）
    cover/<aa>/<sha256>.<size>.jpg 缩略图（暂留；M1-05 之后进内存）
    lyrics/<aa>/<sha256>.<ext>     侧车原件的归档副本（可选）
    stems/<aa>/<sha256>.wav       纯伴奏（原混音 − 人声，16-bit / 44.1 kHz 立体声；2026-12-01 起）
  logs/  crash-dumps/  session/
```

三类资产全部**内容寻址**：`id = sha256:<hex>`，文件名就是 hex；共享天然去重（1,573 首歌只对应 775 张封面）；索引一行一份资产（`local_artifacts`），歌曲上只存引用；回收先删行再删文件。

## 九、每次开工的固定动作

1. `git log --oneline -3` + `git status --porcelain`，确认没有半截状态；
2. `node node_modules/typescript/bin/tsc --noEmit` 拿基线；
3. 若这一轮要碰中间控制栏、尤其是书脊（窄信息条）底部，先读 [seam-narrow-bar.md](seam-narrow-bar.md) —— 那一块是**禁改区**，改之前先问用户；
4. 改完必跑：`tsc` → 相关单测 → 开窗点一遍 → `node dev/dedicatus/cli.mjs` →（动了打包或网络相关时）`node tools/check-offline.mjs`。

**门**：任何一项红着就停，不带着红灯往下走。

## 十、等播放历史落地后再改的

- Bravais 缝里的「Top 3」目前是静态的层内顺序（歌手页 / 专辑页 / 文件夹页的海报，以及歌手页「所有专辑」排法下那三张专辑）。等播放历史落地后，统一改成「这位歌手最常播放的三首」「这张专辑最常播放的三首」：取数走历史计数，取不到（新库、还没听过）再退回层内顺序。

## 十一、待定信息（2026-11-17，只读研究，未开工）

三块研究结论先落在这里，等拍板后再拆成路线图条目（`M2-xx` / `M3-xx`）。**没有一条已开工。**

### 11.1 Lattice 墙怎么摆：位置、大小、顺序

- **顺序**：没有排序算法。`buildLatticeTiles`（`src/components/app/lattice/latticeModel.ts:51-76`）把队列数组原样映射成 tile，`queueIndex` = 数组下标，再按播放头打上 `played / now / upcoming`。
- **位置**：`buildInstance`（`src/components/wall/layout.ts`）里两行决定——`cellSlot = (localRow * blocksPerRow + localColumn) * 12 + slotIndex`、`queueIndex = cellSlot % totalEntries`。即按块左→右、上→下，块内按槽位顺序，一格一首；队列短于格子时取模**循环填充**（所以短队列后面会重复出现同一首）。
- **大小**：与内容无关，由块模板决定。`blockTemplates.ts` 有 4 套模板（各 12 槽、精确铺满 12×8），块用哪套 = `(blockColumn + blockRow * 2) % 4`，朝向由坐标 hash 决定 `flipX/flipY`，共 16 种朝向。当前播放的那张由 `layoutExpandedBlock` 单独排成 6×6，块内其余 11 张让位、块占位不变。
- **「第一首最大」的真相**：不是首曲特权，而是**当前播放的那首被展开成 6×6**；歌单打开时播放头通常在第 1 首，于是看起来像「第一首放大」。
- **让位表是生成物**：`blockReflows.ts` 头注释写明「Do not hand-edit - regenerate if the templates or gears change」，按 16 朝向 × 12 槽存表；**生成脚本不在仓库里**，动模板前必须先找到或补一个，否则只能手写表。

| 层 | 改什么 | 代价 | 能做到 |
| --- | --- | --- | --- |
| 数据层 | 队列顺序、`played/now/upcoming` 分区 | 0 | 换排序、加分区标题 |
| 发牌层 | `queueIndex → cellSlot` 的映射（现在按槽位顺序取模） | 改一个函数，小时级 | 让第 1/N 首固定落在大卡上 |
| 模板层 | 新增块模板（必须精确铺满 12×8）+ 重生成让位表 | 半天–1 天/套 | 新的版式节奏 |
| 起点层 | `wrapOffset` / 首卡锚点（`startTile.ts`） | 小时级 | 点哪首哪首在正中 |
| 引擎层 | 任意 masonry、跨块大卡 | 重写布局与相机 | 自由拼贴 |

队列视图三级方案（按性价比）：

- **T1（0.5 天，只改发牌）**：把「按槽位顺序分配」改成「按槽位面积降序分配」——本块最大的槽位先拿 `queueIndex 0/1/2…`，其余顺延。效果：前几首必然落在同块最大的卡上，不再靠模板轮换碰运气。
- **T2（1–2 天，分区 + 阅读流）**：`PosterWall` 已接受 `sections` 与 heading（`src/components/app/lattice/Lattice.tsx:223`），把队列排成「现在 → 接下来 → 已播」，每段一个标题；比调大小更能消掉「随机感」。
- **T3（1 天，短队列不循环）**：`totalEntries < 12` 时收缩块数或末尾放假卡，不用取模重复填。

### 11.2 卡片内容能不能放「自定义组件」

**现状：不能。** 卡片是固定模板，扩展点是数据字段不是组件：`LatticeTile` 字段即全部可上墙数据（`id / queueIndex / title / artist / coverUrl / section / label / heading / sectionKey / entryKind`，`latticeModel.ts:16-33`）；渲染固定为「封面背景 + shade/lights-out/tint + 角标 + 悬停快捷 + 标题/副标题」，展开且是当前曲时换成懒加载的 `LatticeLyrics`（Pixi），展开控制条是 `LatticePlaybackControls` 或「打开合集」按钮（`LatticePoster.tsx:313-387`）。没有 render prop，也没有 children。

| 路线 | 做法 | 代价 | 适合 |
| --- | --- | --- | --- |
| A 固定卡面库 | tile 加 `face: 'cover' \| 'stat' \| 'bars' \| 'ring' \| 'prose'` + 对应数据 | 小 | 历史看板的「数字卡」、探索的量化卡 |
| B 新 tile 种类 | `kind: 'panel'` + `panelKey`，注册表映射到懒加载组件 | 中 | 真正开放的自定义组件位 |
| C 看板当视图 | 整面墙做 dashboard，卡片只做数字 | 中 | 播放历史总览 |

建议 **A + C 组合**：看板图表放 explore 页的 section，卡片只显示「本周 42 首 / 12 小时」这类数字卡面；展开的 6×6 正好放「本周最常听」排行或 LLM 写的那段文字。

硬约束：墙上是 400 实例 + 逐帧相机变换，自定义组件**不许**订阅高频 store、不许每帧测量；新增字段必须同步进 `sameTile` / `arePropsEqual` 比较器（`LatticePoster.tsx:110`），否则整面墙重渲染。

### 11.3 探索视图集成本地小 LLM 写推荐文案

**地基已经有两块**：① `electron/analysis/mnn.cjs` 已经把 MNN 的 C++ 运行时用 koffi 接进来（`native/folia-mnn`，CPU fp32），beat_this 与 htdemucs 都跑在它上面——「随包一个本地模型 + 自带 CPU 推理」这条路已经走过一遍，打包与线程池流程是现成的；② `src/services/aiText.ts` 已支持 OpenAI 兼容自定义端点（预设含 DeepSeek / Qwen / GLM / Kimi / MiMo / 腾讯云 / Anthropic / OpenAI / Gemini 与 Custom）。

| 档位 | 下载（Q4） | 常驻内存 | 生成速度（8 线程 CPU） | 250 字耗时 | 判断 |
| --- | --- | --- | --- | --- | --- |
| 0.5–0.8B | 0.4–0.6 GB | 1.0–1.4 GB | 40–80 tok/s | 4–8 s | 中文易复读，只适合填空式模板 |
| 1.5–2B | 1.0–1.3 GB | 1.6–2.2 GB | 15–30 tok/s | 12–25 s | 可读，需模板 + few-shot；内置候选 |
| 3–4B | 2.2–2.6 GB | 3.0–4.0 GB | 8–15 tok/s | 25–45 s | 质量明显好，适合可选下载 |
| 7–8B | 4.5–5.5 GB | 6–8 GB | 4–8 tok/s | 60–120 s | 不适合交互 |

三期（先验证再花钱）：

- **V0（0 代码，半天）**：用户自己起 Ollama / llama.cpp server（`127.0.0.1:11434/v1`），设置里把 AI 端点指过去，用 1.7B / 4B / 8B 三档拿真实歌单试 200–300 字文案，同时量耗时与质量。
- **V1（内置候选，3–5 天）**：可选下载 1.7B 级 Q4（约 1.1 GB），走 MNN 的 LLM 路径（复用现有 native 构建），模型放 `resources/models/`、与 htdemucs 一样「用户点下载」；生成放 utilityProcess 后台跑。
- **V2（质量迭代，2–3 天）**：提示词、缓存、兜底。

关键约束：**首字延迟比生成速度更痛**——20 首元数据 + 每首 30 行歌词约 3–6k tokens，在 0.6B 上 prefill 就要 10–25 s，所以只能喂 3–5 首的关键信息，把 prompt 控制在 800–1500 tokens；必须有规则模板兜底（`middleBar/dailyLines.ts` 已是这个思路），LLM 当增强不当依赖；缓存键 = `(队列指纹, 模式, 日期种子)`，同批一天只生成一次；本地推理零出网，符合硬约束。

### 11.4 待拍板

1. 队列视图先做 **T1（发牌顺序）** 还是 **T2（分区 + 阅读流）**？（建议 T1 先做，半小时级就能看到「前几首在大卡上」。）
2. 本地 LLM 走 **V0 外挂本地服务验证** 还是 **直接内置 1.7B**？（建议 V0，先拿数字再决定是否掏 1.1 GB 体积。）

## 十二、发布后（v0.1.0 之后）

这些**不进 v0.1.0**，但都是已经界定清楚、有方案文档的活。顺序按「用户能感知 → 工程债」排。

| 项 | 剩余 | 为什么放后面 |
|---|---|---|
| M3-25 HiFi 影子频谱（取代原 M3-01 的剩余范围） | ~~3.5–5 天~~ 剩 0.5–1 天 | S1/S2/S3 已落（v2 帧、缓存命中与 LRU、HiFi 路由取样 + 设置里可清缓存）；剩 S4 多格式/长曲压力与真机开窗，属「可感知但非发布阻塞」 |
| M3-06c 探索页 P0/P2 | 1.5–2.5 天 | 「存为歌单 / 加入队列 / 这首不要」是体验补完；场景档与每日一签属扩展 |
| M3-13 S6 上下文拟合 | 1–1.5 天 | 口味引擎已在跑，时段/星期项是精修；`historyDailyDrift` 的开关也一起补 |
| M3-22 余项：`sherpa` 平台包半自备 | 0.5–1 天 | 现在随包 22.4 MB，功能完整；自备是体积优化，收益不对称 |
| M1-11 / M1-14 的超预算项 | 3–5 天 | 空闲 844 MB / 播放 1,018 MB / 帧时 p95 22.8 ms / 换歌 174 ms / GPU 高水位 +450 MB；用户 2026-11-20 定「优化慢慢来」 |
| M3-05 伴奏模式（K1′ + K5′） | 剩 1.5–2 天 | 分轨调音台已能当伴奏用；导出伴奏 2026-12-01 已落地（WAV）；麦克风 / 混音按边界不做。**导出伴奏 V1 暂缓记录**（用户 m26501 第 3 条）：离线整曲渲染（不依赖播放）与 FLAC 编码留待以后，本版只有「边播边录 WAV」 |
| M3-12 无损输出自持（Rust sidecar） | 21–29 天 | 独立战役；实验已把问题界定清楚（`plans/hifi-transport.md`），专家建议不随首版启动 |
| M3-26 歌词强制对齐（起点行标注 + 质量检测 + 人工修正 + 状态机） | 6.5–8 天 | 起点行标注与质量检测已落：选一行 → 描边 → 只对齐这一行之后（`anchorLineIndex` / `firstLine`）。**不接 Qwen3-ForcedAligner**（sherpa-onnx 的 `ForcedAlignerConfig` 只吃 MFA/Kaldi 模型，没有 Qwen 对齐器的 C API），**不做段落/行 ID**（用户在第 1 步自己复制粘贴）。**P1 人工标注对照已完成（2026-12-02）：MFA 窗口正确时 0.27–0.86 s，不换模型。** **P0 逐字可见性已落（`bc94e5332`）：草稿优先 + 行内逐字条 + 测试态高亮当前词，待用户实机验收。** 余下：**P1.5 行→人声段序列对齐（DP）1.5–2 天**（唯一还值得试的零依赖方向，判据红色高跟鞋 MAE ≤1 s）→ P3 人工修正 3–4 天 → P4 状态机与溯源 2 天。验收工装 `dev/align/accuracy-cdp.mjs` |
| M3-06d 听歌年鉴 | 1.5 天 | 需要满一年数据才有内容 |

- **第一百零九次（2026-12-10 中午）歌词工作台一分为二**：按 `plans/lyrics-workspace-split.md` 做 P0–P3。①模式开关（`verbatim` / `translation`）与按模式的流水线、面板标题、命令深链、设置第二入口；②脚本清点（Han / Kana / Hangul / Latin / Cyrillic，主导 ≥60%、第二 ≥10% 判混合）与「N 首需要翻译」列表；③翻译提示词带歌名/歌手/专辑上下文（只消歧，不进译文）；④双语行修复（外语行 + 紧邻译文行合并、同行 `/`（`（）`）拆分，连续外语只配最后一行）；⑤翻译批量：选歌单 + 目标语言、并发 3、逐首写回、暂停/继续/停止、失败不中断并给原因。P4（同日下午补）：翻译工作台第一步改成「选歌」（歌单/状态/语言三联筛选、分页、点一行进来源页），批量新增「歌词来源」选择（自动/应用/外挂/内嵌）与歌名/歌手/专辑上下文；设置里两个入口改名为「歌词工作台-逐字 / 歌词工作台-翻译」。剩下的偏差（人工确认、写回落点）记在计划文档 §14。门禁：`tsc` 0；相关 `test/unit/{lyrics,services,i18n}` 全过（新增 `lyricsLanguage` / `bilingualRepair` / `batchLyricsTranslate` 三份共 25 例）；dedicatus 新问题 0（基线内 1 条属另一会话的 Lattice）。
- **第一百零八次（2026-12-09 下午）匹配面板复评与修复**：用户复评 `f2ee06a50`/`de9fd3cfb` 后提出四问（相似度为何把同专辑无关歌算 34–46%、「如愿」两个版本为何同档、狼之风暴 12/09 到库、认领后新 id 是否清空）。已修：`scoreSongDocket` 去掉专辑权重，改为 标题 0.5 / 艺人 0.2 / 时长 0.3 + 歌词样本最多 0.1 奖励（字符二元组 Dice），两道闸（艺人 < 0.5 直接 0；标题 < 0.5 且时长 < 0.9 直接 0）；`SongTombstone.lyricsSample` 随档案保存前 300 字（去时间戳/标点）；认领改为「先 find 后删」，只有行写入成功才 `deleteTombstone`——此前 `claimTombstone*` 提前销毁档案，导入中途抛错会让回归文件拿新 id + 新 `addedAt`。测试 11,589 过 / dedicatus 0 / lint 0 / tsc 0。
**lint 债**：1,521 条新问题（1,048 条可自动修）。发布不阻塞，但建议在首次发布后一周内清一次，否则下次看不清真问题。
