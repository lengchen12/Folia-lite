// src/components/floating-player/capsuleTiming.ts
// 胶囊的时间常量：悬停多久撑开、离开多久收、停多久浮出快捷行、停多久进时间线、撑开后多久回落。
// 以前这五个数散在 FloatingPlayerControls、CapsuleQuickActions 与 resolveCapsuleMode 里，
// 改一个手感要翻三个文件，还会出现「注释写着 1 秒、代码还是 250」这种对不上。
//
// 只放数字：不 import 任何东西，谁都能引，纯函数与组件共用同一份。

export const CAPSULE_TIMING = {
    /** 指针进胶囊后等这么久才开始撑开：路过不该每次都张开。 */
    expandEnterDelayMs: 20,
    /** 指针离开后宽限这么久再收：从胶囊移到挂件上不该收。 */
    collapseGraceMs: 100,
    /** 悬停满这么久才浮出快捷行（原 250 ms，2026-11-17 定稿改 1 s）。 */
    quickDwellMs: 1000,
    /** 在「歌词时间轴」槽位上停满这么久才进时间线（原无延迟）。 */
    timelineHoverMs: 500,
    /** 撑开后没有新的活跃，这么久之后回 rest。 */
    activeWindowMs: 20_000,
} as const;
