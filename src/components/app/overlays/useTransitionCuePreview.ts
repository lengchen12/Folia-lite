import { useEffect, useState } from 'react';
import {
    getActiveTransitionCue,
    subscribeToTransitionCue,
    type TransitionRenderer,
} from '../../../services/automix/transitionCue';

// src/components/app/overlays/useTransitionCuePreview.ts
//
// 「现在是不是在给我演示这个渲染器」——只回答这一个问题。
//
// 演示要能画出来，宿主就必须在，而宿主平时是由那个开关挂载的：开关关着，组件压根不存在，
// 广播出去没有任何东西接。所以宿主挂载条件里也要问一句「有演示吗」。演示不广播结束，
// 所以按它自己的秒数收场，和描边那边的做法一致。

export const useTransitionCuePreview = (renderer: TransitionRenderer): boolean => {
    const [previewing, setPreviewing] = useState(() => getActiveTransitionCue()?.cue.preview === renderer);

    useEffect(() => {
        let timer = 0;
        const sync = () => {
            const running = getActiveTransitionCue();
            window.clearTimeout(timer);
            if (running?.cue.preview !== renderer) {
                setPreviewing(false);
                return;
            }
            setPreviewing(true);
            const remainingMs = Math.max(0, running.cue.seconds * 1000 - running.elapsedMs);
            timer = window.setTimeout(() => setPreviewing(false), remainingMs);
        };
        sync();
        const unsubscribe = subscribeToTransitionCue(sync);
        return () => {
            window.clearTimeout(timer);
            unsubscribe();
        };
    }, [renderer]);

    return previewing;
};
