import React from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { PLAYER_CONTROL_SLOT_OPTIONS } from '../../../floating-player/playerControlSlotActions';
import type { PlayerControlSlotActionId } from '../../../../types/playerControlSlots';
import { Button, Select } from '../kit';

// src/components/modal/settings/pages/PlayerControlSlotsField.tsx
// 设置页里那六格：胶囊上从左到右的六个按钮分别做什么。
//
// 为什么不是「点格子弹 picker」：设置页本身就是一个浮层，再往里叠一个锚定浮层，滚到一半、改窗口大小时
// 锚点会飘。六格直接六个下拉，一次看清全部（含「已在第 N 颗」的互换结果），也不用先把列表浮出来。

interface PlayerControlSlotsFieldProps {
    slots: readonly PlayerControlSlotActionId[];
    onChange: (index: number, actionId: PlayerControlSlotActionId) => void;
    onReset: () => void;
}

const PlayerControlSlotsField: React.FC<PlayerControlSlotsFieldProps> = ({ slots, onChange, onReset }) => {
    const { t } = useTranslation();

    const options = PLAYER_CONTROL_SLOT_OPTIONS.map(option => ({
        value: option.id,
        label: t(option.labelKey),
    }));

    return (
        <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
                {slots.map((_current, index) => (
                    <Select
                        key={`slot-${index}`}
                        name={t('options.playerControlSlotLabel', { index: index + 1 })}
                        value={slots[index]}
                        options={options}
                        onChange={next => onChange(index, next)}
                    />
                ))}
            </div>
            <div>
                <Button variant="quiet" icon={RotateCcw} onClick={onReset}>
                    {t('options.playerControlSlotsReset')}
                </Button>
            </div>
        </div>
    );
};

export default PlayerControlSlotsField;
