import { describe, expect, it } from 'vitest';
import { resolveCapsuleVisibility } from '@/components/floating-player/capsuleVisibility';

// 这一层只回答三件事：为什么看不见、节点该不该存在、现在看得见吗。
// 之前它们是 isHidden / hideControlBar / isMorphedIntoPalette 三处各判一次，
// 组合出来的「挂着但不可见」与「根本不挂」经常分不清，所以按全组合钉住。
describe('capsule visibility', () => {
    it('shows the capsule when nothing asks it to hide', () => {
        expect(resolveCapsuleVisibility({
            controlBarHidden: false,
            chromeHidden: false,
            inPalette: false,
            overlayOpen: false,
        })).toEqual({ reason: null, mounted: true, visible: true });
    });

    it('keeps the capsule mounted but invisible when the chrome auto-hides', () => {
        // 挂着是必须的：命令面板随时可能从它原地长出来，要给面板量尺寸。
        expect(resolveCapsuleVisibility({
            controlBarHidden: false,
            chromeHidden: true,
            inPalette: false,
            overlayOpen: false,
        })).toEqual({ reason: 'chrome', mounted: true, visible: false });
    });

    it('lets an open slot overlay cancel the chrome auto-hide', () => {
        // 换按钮的浮层贴着胶囊：胶囊跟着 chrome 一起淡出，浮层就悬在半空。
        expect(resolveCapsuleVisibility({
            controlBarHidden: false,
            chromeHidden: true,
            inPalette: false,
            overlayOpen: true,
        })).toEqual({ reason: null, mounted: true, visible: true });
    });

    it('treats the palette morph as an invisible but mounted capsule', () => {
        expect(resolveCapsuleVisibility({
            controlBarHidden: false,
            chromeHidden: false,
            inPalette: true,
            overlayOpen: false,
        })).toEqual({ reason: 'palette', mounted: true, visible: false });
    });

    it('unmounts everything when the control bar is turned off', () => {
        expect(resolveCapsuleVisibility({
            controlBarHidden: true,
            chromeHidden: false,
            inPalette: false,
            overlayOpen: false,
        })).toEqual({ reason: 'control-bar', mounted: false, visible: false });
    });

    it('keeps the palette above an open overlay and the control bar above both', () => {
        expect(resolveCapsuleVisibility({
            controlBarHidden: false,
            chromeHidden: true,
            inPalette: true,
            overlayOpen: true,
        })).toEqual({ reason: 'palette', mounted: true, visible: false });
        expect(resolveCapsuleVisibility({
            controlBarHidden: true,
            chromeHidden: true,
            inPalette: true,
            overlayOpen: true,
        })).toEqual({ reason: 'control-bar', mounted: false, visible: false });
    });
});
