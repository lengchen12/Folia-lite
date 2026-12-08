import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CAPSULE_TIMING } from './capsuleTiming';
import { PLAYER_CONTROL_SLOT_COUNT, type PlayerControlSlots } from '../../types/playerControlSlots';
import PlayerControlSlotButton from './PlayerControlSlotButton';
import type { PlayerControlSlotContext } from './playerControlSlotActions';

// src/components/floating-player/CapsuleSlotBar.tsx
// 胶囊上那排按钮 = 6 个用户槽位 + 最右边固定一颗命令面板。
//
// 2026-11-18 之前这一排是「2 个可换槽位 + 按使用频次自动挑出来的几条命令」：看起来 6 颗一样，
// 实际只有两颗能换。现在 6 颗全是槽位、顺序由用户定（设置页，或原地右键/长按某一格），
// 自动挑选那套（capsuleQuickActionSelection）已删；频次排序只剩命令面板自己用。
//
// 槽位按钮本身仍是 PlayerControlSlotButton：手指没有悬停，长按与右键换位那一套都在它里面。

/** 胶囊悬停展开后再停这么久才浮出：路过的指针不该每次都带出一排按钮。 */
const DWELL_MS = CAPSULE_TIMING.quickDwellMs;

/**
 * 指针在胶囊上停够了没有。只看悬停：暂停时胶囊自己展开不算停留。
 * 只在悬停状态翻转时起停一个定时器，不进任何高频路径。
 */
export const useCapsuleSlotBarDwell = (isHovered: boolean) => {
    const [hasDwelled, setHasDwelled] = useState(false);
    useEffect(() => {
        if (!isHovered) {
            setHasDwelled(false);
            return;
        }
        const timer = window.setTimeout(() => setHasDwelled(true), DWELL_MS);
        return () => window.clearTimeout(timer);
    }, [isHovered]);
    return isHovered && hasDwelled;
};

interface CapsuleSlotBarProps {
    slots: PlayerControlSlots;
    context: PlayerControlSlotContext;
    primaryColor: string;
    isDaylight?: boolean;
    /** 手指点开的：按钮间距放大一格。 */
    touch?: boolean;
    /** 最多画几格（不含命令面板那一颗）；窄胶囊里放不下 6 格时由调用方给。 */
    limit?: number;
    controlsDisabled?: boolean;
    /** 右键或长按某一格：交出这一格的下标与按钮位置。 */
    onCustomizeSlot?: (index: number, anchorRect: DOMRect) => void;
}

const CapsuleSlotBar: React.FC<CapsuleSlotBarProps> = ({
    slots,
    context,
    primaryColor,
    isDaylight = false,
    touch = false,
    limit = PLAYER_CONTROL_SLOT_COUNT,
    controlsDisabled = false,
    onCustomizeSlot,
}) => {
    const { t } = useTranslation();
    // 紧凑档放不下时优先丢右边那几格：左边的音量、循环、喜爱是手最常回去的。
    const visibleCount = Math.max(1, Math.min(PLAYER_CONTROL_SLOT_COUNT, limit));
    // 手指点开的这排不放音量：手机有实体音量键，2026-09 那版就定过这条规矩，换槽位后仍照旧。
    // 丢的是格子本身，不改后面几格的下标——右键/长按换的必须是用户真正看到的那一格。
    const visible = slots
        .slice(0, visibleCount)
        .map((actionId, index) => ({ actionId, index }))
        .filter(slot => !(touch && slot.actionId === 'volume'));

    return (
        <div
            role="group"
            aria-label={t('player.capsuleQuickActions')}
            data-testid="capsule-slot-bar"
            className="flex w-full items-center gap-0.5"
            // 点在这一排上不该冒泡到胶囊（那是开命令面板）。
            onClick={event => event.stopPropagation()}
        >
            {/* 槽位**聚成一组居中**（彼此只隔 4px），不在整行里匀开——匀开时 640 宽里五六个按钮离得很远，
                看着像散了架。命令面板那一格连同分隔线仍钉在最右。 */}
            <div className="flex min-w-0 flex-1 items-center justify-center gap-0.5">
                {visible.map(slot => (
                    <PlayerControlSlotButton
                        key={`slot-${slot.index}`}
                        actionId={slot.actionId}
                        context={context}
                        primaryColor={primaryColor}
                        isDaylight={isDaylight}
                        controlsDisabled={controlsDisabled}
                        className={touch ? 'p-3' : undefined}
                        onCustomize={onCustomizeSlot
                            ? anchorRect => onCustomizeSlot(slot.index, anchorRect)
                            : undefined}
                    />
                ))}
            </div>
        </div>
    );
};

export default CapsuleSlotBar;
