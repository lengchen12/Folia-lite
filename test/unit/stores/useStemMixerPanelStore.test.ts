import { beforeEach, describe, expect, it } from 'vitest';
import {
    closeStemMixerPanel,
    openStemMixerPanel,
    toggleStemMixerPanel,
    useStemMixerPanelStore,
} from '@/stores/useStemMixerPanelStore';

// src/stores/useStemMixerPanelStore.ts 的行为契约：
// 三个入口（音量条、命令面板、设置页）只翻这一个开关，关闭走同一条路。
describe('useStemMixerPanelStore', () => {
    beforeEach(() => {
        useStemMixerPanelStore.setState({ open: false });
    });

    it('opens from the outside, where the volume bar and the palette live', () => {
        expect(useStemMixerPanelStore.getState().open).toBe(false);
        openStemMixerPanel();
        expect(useStemMixerPanelStore.getState().open).toBe(true);
    });

    it('closes from the outside', () => {
        openStemMixerPanel();
        closeStemMixerPanel();
        expect(useStemMixerPanelStore.getState().open).toBe(false);
    });

    it('toggles for the keyboard command', () => {
        toggleStemMixerPanel();
        expect(useStemMixerPanelStore.getState().open).toBe(true);
        toggleStemMixerPanel();
        expect(useStemMixerPanelStore.getState().open).toBe(false);
    });
});
