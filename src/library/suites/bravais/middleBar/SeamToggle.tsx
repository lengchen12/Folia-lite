import { Maximize2, Minimize2 } from 'lucide-react';

import type { MiddleBarLabels } from './middleBarTypes';

/**
 * 宽窄之间切换的那一个按钮。
 *
 * 只保留「当前能去的方向」：宽条上只有「缩窄」，窄条上只有「扩宽」——
 * 两个方向同时摆出来（« »）在 64px 的缝里太挤，也容易被误会成翻页。
 * 原来那个「让信息条消失」的入口不再挂在这里。
 */
export function SeamToggle({
    mode,
    onCollapse,
    onExpand,
    labels,
    size = 15,
}: {
    mode: 'collapse' | 'expand';
    onCollapse?: () => void;
    onExpand?: () => void;
    labels: MiddleBarLabels;
    size?: number;
}) {
    const isCollapse = mode === 'collapse';
    const handler = isCollapse ? onCollapse : onExpand;
    if (!handler) return null;
    const title = isCollapse ? labels.collapse : labels.expand;
    return (
        <button type="button" className="mb-toggle" onClick={handler} data-tip={title} aria-label={title}>
            {isCollapse ? (
                <Minimize2 size={size} strokeWidth={1.7} aria-hidden />
            ) : (
                <Maximize2 size={size} strokeWidth={1.7} aria-hidden />
            )}
        </button>
    );
}
