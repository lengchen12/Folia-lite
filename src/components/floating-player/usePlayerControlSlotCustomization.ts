import { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerChromeSettingsStore } from '../../stores/usePlayerChromeSettingsStore';
import type { PlayerControlSlotActionId } from './playerControlSlotActions';
import { usePlayerControlSlotSuggestionStore } from './playerControlSlotSuggestionStore';

// src/components/floating-player/usePlayerControlSlotCustomization.ts
// 胶囊上换槽位的两条入口共用的状态：右键 / 长按某一格打开的原地更换浮层，和「常用命令放上来？」的提议。
// 6 格一律按下标说话：转让、互换、提议都只是「第几格放什么」。

export type PlayerControlSlotPickerState = { index: number; anchorRect: DOMRect; };

/** 换完按钮后胶囊再展开这么久：指针多半已经不在胶囊上，不撑一下用户看不到换上去的是什么。 */
const CHANGE_HOLD_MS = 1600;

export type PlayerControlSlotCustomizationOptions = {
    /**
     * Where a chosen action is written. Defaults to the six-slot row's setter; the pair beside the
     * title passes its own. Getting this wrong is invisible until the user changes a button and
     * watches it snap back, so it is an explicit parameter rather than something this hook guesses.
     */
    setSlot?: (index: number, actionId: PlayerControlSlotActionId) => void;
    /** Restoring this row to its defaults. Only exposed when a caller has something to wire it to. */
    resetSlots?: () => void;
};

/**
 * The change-a-button machinery for one row of slots. The capsule has two rows now - the six in
 * the hover bar and the two beside the title - and both behave identically, so the row is a
 * parameter rather than a second copy of this file.
 */
export const usePlayerControlSlotCustomization = (
    slots: readonly PlayerControlSlotActionId[],
    options: PlayerControlSlotCustomizationOptions = {},
) => {
    const [slotPicker, setSlotPicker] = useState<PlayerControlSlotPickerState | null>(null);
    const sixSlotSetter = usePlayerChromeSettingsStore(state => state.handleSetPlayerControlSlot);
    // 调用方给哪一份，就写哪一份：标题旁那两颗与六格各存一个键。
    const setSlot = options.setSlot ?? sixSlotSetter;
    const resetSlots = options.resetSlots;
    const [isShowingChange, setIsShowingChange] = useState(false);
    const changeHoldTimerRef = useRef<number | null>(null);
    useEffect(() => () => {
        if (changeHoldTimerRef.current !== null) {
            window.clearTimeout(changeHoldTimerRef.current);
        }
    }, []);

    const closeSlotPicker = useCallback(() => setSlotPicker(null), []);
    const openSlotPicker = useCallback((index: number, anchorRect: DOMRect) => setSlotPicker({ index, anchorRect }), []);

    // 选中别的格子上已有的动作时两格互换，不让同一个动作占两格（store 里做替换，这里只管让胶囊撑住）。
    const assignSlot = useCallback((index: number, actionId: PlayerControlSlotActionId) => {
        if (actionId === slots[index]) {
            return;
        }
        setSlot(index, actionId);
        setIsShowingChange(true);
        if (changeHoldTimerRef.current !== null) {
            window.clearTimeout(changeHoldTimerRef.current);
        }
        changeHoldTimerRef.current = window.setTimeout(() => {
            changeHoldTimerRef.current = null;
            setIsShowingChange(false);
        }, CHANGE_HOLD_MS);
    }, [setSlot, slots]);

    const pendingSuggestion = usePlayerControlSlotSuggestionStore(state => state.pending);
    const dismissSuggestion = usePlayerControlSlotSuggestionStore(state => state.dismiss);
    // 提议排着队时用户可能已经自己把它放进某一格了，那就不必再提。
    const slotSuggestion = pendingSuggestion && !slots.includes(pendingSuggestion) ? pendingSuggestion : null;

    const acceptSuggestion = useCallback((index: number) => {
        if (slotSuggestion) {
            assignSlot(index, slotSuggestion);
        }
        dismissSuggestion();
    }, [assignSlot, dismissSuggestion, slotSuggestion]);

    return {
        slotPicker,
        closeSlotPicker,
        openSlotPicker,
        assignSlot,
        /** 刚换过按钮，胶囊要展开着让人看见结果。 */
        isShowingChange,
        slotSuggestion,
        acceptSuggestion,
        dismissSuggestion,
        resetSlots,
    };
};
