// src/components/floating-player/capsuleVisibility.ts
// 胶囊「看不见」的原因只有一个答案，别在三处各判一次。
//
// 之前是两套语义并存：
//   isHidden        = chrome 自动隐藏 && 没有槽位浮层 —— 看不见，但节点还挂着（命令面板要量它）
//   hideControlBar  = 整条控制条被关掉        —— 直接 return null，节点都不该存在
// 两者还会和「胶囊正长成命令面板」（isMorphedIntoPalette）叠在一起，
// 于是「卸载 / 挂着但不可见 / 可见」这三种结果散在 JSX、resolver 输入、遮挡登记里。
//
// 这里只回答三件事：为什么看不见（reason）、节点该不该存在（mounted）、现在看得见吗（visible）。
// 判定顺序即产品行为：control-bar > palette > 槽位浮层抵消 chrome 隐藏 > chrome > 可见。

export type CapsuleHiddenReason = 'control-bar' | 'palette' | 'chrome' | null;

export type CapsuleVisibilityInput = {
    /** 外部要求整条控制条消失（设置里关掉进度条 / 纯歌词页这类）。 */
    controlBarHidden: boolean;
    /** chrome 已自动隐藏。 */
    chromeHidden: boolean;
    /** 胶囊正在原地长成命令面板：看不见，但节点和尺寸还被人用着。 */
    inPalette: boolean;
    /** 槽位浮层 / 建议条开着：这时不能跟着 chrome 一起隐，否则刚点开的浮层悬空。 */
    overlayOpen: boolean;
};

export type CapsuleVisibility = {
    reason: CapsuleHiddenReason;
    /** false 表示整棵子树都不该渲染（与旧的 `if (hideControlBar) return null` 等价）。 */
    mounted: boolean;
    /** false 表示挂着但看不见（字幕、卡片、遮挡登记都按它让位）。 */
    visible: boolean;
};

export const resolveCapsuleVisibility = (input: CapsuleVisibilityInput): CapsuleVisibility => {
    if (input.controlBarHidden) {
        return { reason: 'control-bar', mounted: false, visible: false };
    }
    if (input.inPalette) {
        return { reason: 'palette', mounted: true, visible: false };
    }
    if (input.chromeHidden) {
        if (input.overlayOpen) {
            return { reason: null, mounted: true, visible: true };
        }
        return { reason: 'chrome', mounted: true, visible: false };
    }
    return { reason: null, mounted: true, visible: true };
};
