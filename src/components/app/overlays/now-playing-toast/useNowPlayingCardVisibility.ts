import { useEffect, useState } from 'react';
import type { StageTrackPillMode } from '../NowPlayingToast';

// src/components/app/overlays/now-playing-toast/useNowPlayingCardVisibility.ts
// 歌曲卡片什么时候在场：never 不在；always 常驻；auto 换歌后显示 timeoutSec 秒再退。预告下一首、混音时
// 按住不退。这张卡片现在只出现在 OBS 浏览器源里（应用内那份已退场，见 M2-13）。

type CardVisibilityInput = {
    mode: StageTrackPillMode;
    timeoutSec: number;
    /** 当前曲目的稳定身份：换歌重新计时。 */
    trackKey: string;
    /** 自动切歌预览：挂起计时，翻回 false 后（即使 trackKey 没变）重新计时。 */
    isNextUp: boolean;
    /** 正在混音（卡片描边在画）：卡片必须留着，描边挂在它上面。 */
    isMixing: boolean;
};

export const useNowPlayingCardVisibility = ({
    mode,
    timeoutSec,
    trackKey,
    isNextUp,
    isMixing,
}: CardVisibilityInput): boolean => {
    const [visible, setVisible] = useState(mode !== 'never');
    const holdOpen = mode === 'always' || isNextUp || isMixing;
    const hideDelayMs = Math.max(3, Math.min(60, Math.round(timeoutSec))) * 1000;
    useEffect(() => {
        if (mode === 'never') {
            setVisible(false);
            return;
        }
        setVisible(true);
        if (holdOpen) return;
        // 上一轮的 cleanup 一定在本轮之前跑完，所以不需要额外记 timeout id
        const timer = window.setTimeout(() => setVisible(false), hideDelayMs);
        return () => window.clearTimeout(timer);
    }, [mode, hideDelayMs, trackKey, holdOpen]);
    return visible;
};
