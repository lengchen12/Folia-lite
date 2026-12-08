import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { capsuleGlassClass, capsuleGlassStyle } from './capsuleGlass';
import { PLAYER_CONTROL_SLOT_OPTIONS, type PlayerControlSlotActionId } from './playerControlSlotActions';
import { PLAYER_CONTROL_SLOT_COUNT, type PlayerControlSlots } from '../../types/playerControlSlots';
import { usePlayerControlSlotSuggestionStore } from './playerControlSlotSuggestionStore';

// src/components/floating-player/PlayerControlSlotSuggestion.tsx
// 胶囊上方的一次性提示：「常用『睡眠定时』，放到进度条上？」，点一下就把它换进最后一格。
//
// 6 格之后不再问「换左还是换右」：用户自己排好了前五格，提议只动最靠右、最不显眼的那一格，
// 想放到别处就从那一格右键/长按打开选择器。

/** 没人理会就自己收起；指针停在上面时不计时。 */
const AUTO_DISMISS_MS = 12_000;

interface PlayerControlSlotSuggestionProps {
    actionId: PlayerControlSlotActionId;
    slots: PlayerControlSlots;
    onReplace: (index: number) => void;
    onDismiss: () => void;
    isDaylight?: boolean;
}

const optionOf = (actionId: PlayerControlSlotActionId) => (
    PLAYER_CONTROL_SLOT_OPTIONS.find(option => option.id === actionId) ?? PLAYER_CONTROL_SLOT_OPTIONS[0]
);

const PlayerControlSlotSuggestion: React.FC<PlayerControlSlotSuggestionProps> = ({
    actionId,
    slots,
    onReplace,
    onDismiss,
    isDaylight = false,
}) => {
    const { t } = useTranslation();
    const markShown = usePlayerControlSlotSuggestionStore(state => state.markShown);
    const [isHovered, setIsHovered] = useState(false);
    const onDismissRef = useRef(onDismiss);
    onDismissRef.current = onDismiss;

    useEffect(() => {
        markShown(actionId);
    }, [actionId, markShown]);

    useEffect(() => {
        if (isHovered) {
            return;
        }
        const timer = window.setTimeout(() => onDismissRef.current(), AUTO_DISMISS_MS);
        return () => window.clearTimeout(timer);
    }, [actionId, isHovered]);

    const suggested = optionOf(actionId);
    const SuggestedIcon = suggested.icon;
    const suggestedLabel = t(suggested.labelKey);
    const targetIndex = PLAYER_CONTROL_SLOT_COUNT - 1;
    const replaced = optionOf(slots[targetIndex]);
    const ReplacedIcon = replaced.icon;
    const replaceLabel = t('player.slotSuggestionReplaceSlot', {
        index: targetIndex + 1,
        action: t(replaced.labelKey),
    });

    return (
        <motion.div
            data-testid="player-control-slot-suggestion"
            role="status"
            // 窄屏上一行放不下问句和按钮：问句独占第一行、可换行，按钮挪到第二行；sm 起才并成一条胶囊。
            className={`pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1.5 rounded-3xl px-3 py-2 ${capsuleGlassClass(isDaylight)} sm:flex-nowrap sm:rounded-full sm:py-1.5 sm:pl-3 sm:pr-1.5`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            // 和进度条胶囊同一层玻璃。
            style={capsuleGlassStyle(isDaylight)}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onClick={event => event.stopPropagation()}
        >
            <SuggestedIcon size={15} className="shrink-0 opacity-80" />
            <span className="min-w-0 flex-[1_1_calc(100%-1.5rem)] text-xs sm:flex-[0_1_auto] sm:truncate">
                {t('player.slotSuggestion', { action: suggestedLabel })}
            </span>
            <button
                type="button"
                data-slot-suggestion-replace={targetIndex}
                onClick={() => onReplace(targetIndex)}
                className="flex shrink-0 items-center gap-1 rounded-full border border-current/15 px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-current/10"
                title={replaceLabel}
                aria-label={replaceLabel}
            >
                <span className="opacity-60">{t('player.slotSuggestionReplace')}</span>
                <ReplacedIcon size={13} />
            </button>
            <button
                type="button"
                onClick={onDismiss}
                className="shrink-0 rounded-full p-1 opacity-50 transition-opacity hover:opacity-100"
                aria-label={t('ui.close')}
            >
                <X size={13} />
            </button>
        </motion.div>
    );
};

export default PlayerControlSlotSuggestion;
