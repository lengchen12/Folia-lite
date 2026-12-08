import React from 'react';
import PlayerControlSlotButton from './PlayerControlSlotButton';
import type { PlayerControlSlotActionId } from '../../types/playerControlSlots';
import type { PlayerControlSlotContext } from './playerControlSlotActions';

// src/components/floating-player/CapsuleTitleSlots.tsx
// 展开胶囊里歌名右侧那两颗。
//
// 与悬停浮出的那六格是两套位置、两份存档：这里两颗一直可见，属于「播放条长什么样」；
// 那六格是用户主动叫出来的工具行。两边共用同一个按钮组件与同一个 picker，
// 右键/长按哪一颗就改哪一颗，不存在第二套编辑逻辑。

type CapsuleTitleSlotsProps = {
    slots: readonly PlayerControlSlotActionId[];
    context: PlayerControlSlotContext;
    primaryColor: string;
    isDaylight?: boolean;
    controlsDisabled?: boolean;
    onCustomizeSlot: (index: number, anchorRect: DOMRect) => void;
    /** 悬停到歌词那颗时提前把歌词行叫出来，与六格那一行同一套手势。 */
    onTimelineHover?: () => void;
};

const CapsuleTitleSlots: React.FC<CapsuleTitleSlotsProps> = ({
    slots,
    context,
    primaryColor,
    isDaylight,
    controlsDisabled = false,
    onCustomizeSlot,
    onTimelineHover,
}) => (
    <div
        className="capsule__slots"
        data-ponder-slots
        onPointerOver={event => {
            if (!onTimelineHover) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-ponder-slot="lyrics-timeline"]')) {
                onTimelineHover();
            }
        }}
    >
        {slots.map((actionId, index) => (
            <PlayerControlSlotButton
                key={`title-slot-${index}`}
                actionId={actionId}
                context={context}
                primaryColor={primaryColor}
                isDaylight={isDaylight}
                controlsDisabled={controlsDisabled}
                className="capsule__slot"
                onCustomize={anchorRect => onCustomizeSlot(index, anchorRect)}
            />
        ))}
    </div>
);

export default CapsuleTitleSlots;
