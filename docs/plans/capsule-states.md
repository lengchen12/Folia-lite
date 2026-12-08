# 播放胶囊的四态与判定

> 2026-11-17 定稿。第四形态（`timeline`）仍在工作区打磨中，本文先定「谁在什么时候出现」，代码按 M2-19 分四刀落地。
> **2026-11-18 深夜修订（M2-26）**：`expanded` 的槽位已从 2 颗改为 6 颗全部可换，歌名右侧另有两颗（默认喜爱 / 歌词时间轴）；`CapsuleQuickActions` 已删，`quick` 那一行现在就是六槽位行；下文的「两个可换槽位」「CapsuleQuickActions 的 DWELL_MS」按此注理解。
> 关联：M2-13（三块浮层合并）、plans/player-capsule-gui.md（已删除）（尺寸与材质）、M2-19（状态机收口）。

## 一、四个形态

| 形态 | 高度 | 长什么样 | 出现在哪套皮肤 |
| --- | --- | --- | --- |
| `none` | — | 不渲染，只写 `<html data-capsule="none">` | 两套都没有 |
| `rest` | 32px | 一条轨 + 可拖的珠子 | 桌面 + 紧凑 |
| `expanded` | ≈73px | 封面播放键 + 歌名/艺术家·时长 + **六个可换槽位** + 进度（2026-11-18 起；歌名右侧另有 2 颗可换按钮） | 桌面 + 紧凑 |
| `quick` | ≈108px | `expanded` 顶上加一行 6 颗图标 + 最右命令键 | 桌面 + 紧凑 |
| `timeline` | 210px，宽至 `min(90vw, 1440px)` | 轨道变成时间轴，歌词斜挂在时间点节点上，封面是轴上那颗珠子，暂停键居中 | **仅桌面**（紧凑档不做） |

`timeline` 不是独立外形：`data-capsule` 仍是 `expanded` 的量级变化，只有皮肤（`CapsuleGlass`）知道自己是 `timeline`（`src/components/floating-player/capsule/CapsuleGlass.tsx:7` 的 `CapsuleState` 有第四态）。

## 二、判定输入（现状代码位置）

| 输入 | 位置 | 含义 |
| --- | --- | --- |
| 档位 `layout` | `useBottomDockStore`，944/976 滞回 | compact / desktop，决定用哪套皮肤 |
| `hideControlBar` | `FloatingPlayerControls.tsx:191` | 外部要求整条控件消失（播放页自动隐藏、纯歌词页） |
| `isHidden` | `:219` | chrome 已隐藏或正在变成命令面板 → 算「收着」 |
| `isMorphedIntoPalette` | `:228` | 胶囊已被命令面板取代 |
| `isPositioning` | `:319` | 正在拖胶囊 |
| `hoverExpands` / `isTouchRevealed` | `:358` / `:252` | 鼠标悬停、触屏点开 4 秒 |
| `showQuickActions` | `:346`（dwell 1000ms，2026-11-18 前为 250ms） | 悬停停留后多一行图标 |
| `showTimeline` | `:366` | `timelinePinned \|\| timelineHovered`，且非紧凑、有歌词、非拖动 |
| `canAutoExpand` | `:330` / `:367` | 暂停时自动展开 |
| `slotPicker` / `showSlotSuggestion` | `:331` / `:367` | 换槽位浮层与建议条开着时保持展开 |

## 三、决策表（2026-11-17 用户拍板）

| 场景 | 期望形态 | 说明 |
| --- | --- | --- |
| 鼠标停着不动、歌曲在播 | `rest` | 默认态 |
| 鼠标进入胶囊 | `expanded` | **激活后保留 20 s**：窗口内没有新的活跃就回 `rest` |
| 鼠标停在胶囊上满 **1 s** | `quick` | 原 250 ms 改为 1 s |
| 鼠标悬停在「歌词时间轴」槽位上满 **500 ms**（有歌词、桌面档） | `timeline` | 悬停是临时态 |
| 点了「歌词时间轴」槽位 | `timeline` 钉住 | 再点或按 Esc 取消 |
| `timeline` 里再次悬停鼠标 | 退回 `expanded` 或 `quick` | 按当时 quick 的停留条件决定回执 |
| 窄屏（< 944px） | 没有 `timeline` | 槽位照常存在，但只到 `expanded`/`quick` |
| 无歌词时悬停/点击时间轴槽位 | 按钮禁用 + 提示 | 不进入 `timeline` |
| 拖着胶囊水平移动 | `expanded`，不抢 `timeline` | 松手后按窗口规则回落 |
| 播放页开了「自动隐藏控件」 | `none` 优先于一切 | 自动隐藏开关优先级最高 |
| 暂停后鼠标移开 | `expanded` | 暂停自动展开沿用现状 |

## 四、建议的状态机

```ts
type CapsuleMode = 'none' | 'rest' | 'expanded' | 'quick' | 'timeline';

type CapsuleModeInput = {
    layout: 'desktop' | 'compact';
    controlBarHidden: boolean;   // hideControlBar
    chromeHidden: boolean;       // isHidden（含变成命令面板）
    isTouchRevealed: boolean;    // 触屏点开后的 4 s 窗口
    pointerInside: boolean;      // 指针在胶囊或挂件上
    companionHovered: boolean;
    lastActivityAt: number;      // 最近一次指针/点击/拖动/浮层活动
    now: number;
    quickDwelled: boolean;       // 指针停留 ≥ 1000 ms
    hasLyrics: boolean;
    timelinePinned: boolean;
    timelineHoveredFor500ms: boolean;
    isPositioning: boolean;
    overlayOpen: boolean;        // 槽位浮层/建议条
    autoExpanded?: boolean;      // 被迫展开：暂停时自动张开、刚换完槽位按钮
};

const resolveCapsuleMode = (input: CapsuleModeInput): CapsuleMode => {
    // 优先级从高到低，逐条短路：
    // 1. controlBarHidden                        → 'none'
    // 2. chromeHidden                            → 'rest'（看不见，但不能让字幕让位）
    // 3. isPositioning                           → 'expanded'
    // 4. overlayOpen                             → 'expanded'
    // 5. layout==='desktop' && hasLyrics && (timelinePinned || timelineHoveredFor500ms)
    //                                            → 'timeline'
    // 6. isTouchRevealed || pointerInside || quickDwelled → 'quick' | 'expanded'
    // 7. autoExpanded                            → 'expanded'（指针不在也展开）
    // 8. now - lastActivityAt < 20_000           → 'expanded'（活跃窗口内不回落）
    // 9. 否则                                     → 'rest'
    return 'rest';
};
```

关键点：

- **只有一个递归入口**：所有布尔先算成 `input`，再一次性求得 `mode`，不再在渲染里嵌套三元。
- **20 s 窗口只有一个来源**：`lastActivityAt` 在指针进入/点击/拖动/浮层开关时刷新；`pointerInside` 为 true 时不看窗口。
- **`timeline` 由两个不同的计时器触发**：悬停 500 ms（临时）、点击（钉住）。两者都只改 `input`，不直接改 `mode`。
- **`data-capsule` 与皮肤状态分开**：`data-capsule` 用 `mode`（`none | rest | expanded | quick | timeline`），皮肤 `state` 直接用 `mode`（紧凑档永远收不到 `timeline`）。

## 五、四刀（M2-19）

### P0 · `timeline` 进 store（0.5 h，可立即开工）

`DockCapsuleState` 增加 `timeline`；`dockCapsuleState` 在 `showTimeline` 时写 `'timeline'` 而不是 `'expanded'`；`bottomDock.css` 里给 `[data-capsule='timeline']` 的让位规则（字幕、卡片让位、墙工具）按 210px 处理，或统一改成读 `--capsule-h` 变量。

**验收**：开 timeline 后，底部字幕与墙工具让位到板子上沿以下，不再被压住。

### P1 · 抽 `resolveCapsuleMode`（0.5 天，依赖第四形态提交）

行为保持完全不变，只把现有的 7 个布尔折叠成纯函数，附全排列单测（10 个输入 × 关键组合，至少覆盖本文件第三节每一行）。

**验收**：单测逐行对应第三节表格；开窗对比改动前后四态出现时机无差异。

### P2 · 手感（0.5–1 天，行为变更）

- `quick` 停留时间 250 ms → **1000 ms**。
- `timeline` 悬停触发改为 **500 ms** 停留（现在无延迟）。
- `expanded` 活跃窗口 **20 s**：指针离开后不立即收，窗口耗尽且无活跃才回 `rest`。
- `timeline` 里再次悬停 → 退回 `expanded`/`quick`。
- 撑开锚点统一为「底边 + 水平中心」。
- 窗帘时间常量集中到一处（进入延迟 / 离开宽限 / 20 s 窗口）。

**验收**：1080 与 1440 两个宽度各录一段手背；任何一次形态切换都不出现横向跳动；`timeline` ↔ `expanded` 来回不闪断。

**已落地（2026-11-17）**：常量集中在 `src/components/floating-player/capsuleTiming.ts`（`CAPSULE_TIMING`：进 20 / 出 100 / quick 1000 / timeline 500 / 窗口 20000），`resolveCapsuleMode` 的窗口值直接取它，`CapsuleQuickActions` 的 `DWELL_MS` 也取它（2026-11-18：`CapsuleQuickActions` 已删，六槽位沿用 `CAPSULE_TIMING.quickDwellMs`）。实测：悬停 250 ms 仍是 `expanded`、1150 ms 进 `quick`；离开后 18.2 s 还是 `expanded`、21.2 s 回 `rest`；槽位悬停 300 ms 仍是 `quick`、700 ms 进 `timeline`；离开整颗胶囊再移回来退回 `expanded`（指针一直在胶囊内部横移不算「再次移入」，所以不打断）。1080 / 1440 两档量了四种形态：`centerX` 恒等于窗口中心、`bottom` 恒定、宽度只往上长，没有横向跳动。窄屏点时间轴槽位改为一条轻提示（`player.timelineWideOnly`，2.4 s），槽位本身不置灰。

### P3 · 隐藏语义（0.5 天，等 M2-06）

把 `isHidden` 与 `hideControlBar` 合并成 `capsuleVisibility: 'visible' | 'hidden' | 'absent'`，接口边界写进 M2-06（小窗与桌面歌词会再引入一个隐藏来源）。

## 六、20 s 窗口与「再次悬停」的口径

2026-11-17 拍板的三条细节，实现时照此写，不再另议：

1. **20 s 是从「进入 expanded」算起的活跃窗口**：窗口内任何活跃（指针在胶囊或挂件上、点击、拖动、浮层打开）都续期；窗口耗尽且指针不在胶囊上 → `rest`。也就是「最后一次活跃之后 20 s」。
2. **「timeline 里再次悬停」= 指针再次移入整颗胶囊**（不是再悬停一次时间轴槽位）。此时退回 `expanded`；若当时已满足 1 s 停留条件则退回 `quick`。
3. 窄屏的「歌词时间轴」槽位保留在候选里但**不进入 timeline**：悬停/点击只给一次轻提示「宽屏可用」，不做禁用变灰（槽位仍可换成别的动作）。

## 七、落地顺序

M2-19 的四刀按 P0 → P1 → P2 → P3 做；P0 不依赖第四形态提交（它只是 store 多一个枚举值），P1 起等 `CapsuleLyrics` 与接线那批提交落定，避免和正在打磨的会话抢同一批文件。
