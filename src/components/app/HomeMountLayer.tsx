import React, { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import Home from './Home';
import type { HomeViewModel } from './home/buildHomeModel';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';

// src/components/app/HomeMountLayer.tsx
//
// The home mount point. It owns the one subscription that opening the settings dialog needs:
// `inert` on the home layer. Keeping that here (rather than toggling `isInteractive` from App)
// stops the whole wall / grid tree from re-rendering when settings opens — the library stays
// mounted and visible under the scrim, and the browser's inert flag takes it out of hit-testing
// and focus without touching a single style rule.
//
// `inert` 不是「无样式副作用」的开关：Chromium 里它是继承的 CSS 属性 `interactivity`，给整层
// 加/去都会把墙下的每个元素标记为样式失效（实测 1294 个元素、约 27 ms）。若在点击任务里同步加上，
// 这段重算会和设置窗自身的挂载挤在同一个任务里，直接顶过 50 ms。所以只在首帧画完之后再加，并把
// 这次样式重算留在单独的任务里（读一次 offsetWidth 让它立刻落在这里，而不是混进下一帧）。

type HomeMountLayerProps = {
    model: HomeViewModel;
    isHomeFullyHidden: boolean;
    isInteractive: boolean;
    isVisible: boolean;
    wallHandoffActive: boolean;
    keepsHome: boolean;
    hasWallLeft: boolean;
    shouldRenderHome: boolean;
};

const HomeMountLayer: React.FC<HomeMountLayerProps> = ({
    model,
    isHomeFullyHidden,
    isInteractive,
    isVisible,
    wallHandoffActive,
    keepsHome,
    hasWallLeft,
    shouldRenderHome,
}) => {
    const settingsOpen = useSettingsModalStore(state => state.settingsModalState.isOpen);
    const layerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const layer = layerRef.current;
        if (!layer) return undefined;
        if (!settingsOpen) {
            layer.removeAttribute('inert');
            return undefined;
        }
        let cancelled = false;
        let secondFrame = 0;
        let applyTimer = 0;
        const firstFrame = requestAnimationFrame(() => {
            secondFrame = requestAnimationFrame(() => {
                applyTimer = window.setTimeout(() => {
                    if (cancelled) return;
                    layer.setAttribute('inert', '');
                    // 把 `interactivity` 继承带来的样式重算锁在本任务里，别留到下一帧和页面内容叠加。
                    layer.getBoundingClientRect();
                }, 0);
            });
        });
        return () => {
            cancelled = true;
            cancelAnimationFrame(firstFrame);
            cancelAnimationFrame(secondFrame);
            window.clearTimeout(applyTimer);
        };
    }, [settingsOpen]);

    return (
        <div
            ref={layerRef}
            className="absolute inset-0 z-10"
            data-wall-handoff-layer="home"
            style={{
                pointerEvents: isInteractive && !wallHandoffActive ? 'auto' : 'none',
                visibility: isVisible ? 'visible' : 'hidden',
                transition: isVisible
                    ? 'visibility 0s linear 0s'
                    : 'visibility 0s linear 0.25s',
                display: isHomeFullyHidden && !keepsHome ? 'none' : 'block',
            }}
        >
            <motion.div
                className="absolute inset-0"
                initial={false}
                animate={{ opacity: isVisible ? 1 : 0 }}
                // 交接期间不跑整层淡入淡出：进 Lattice 时首页墙保持完全显示，回来时下面的墙要立刻是实的。
                // Come up from the wall (it has not left the screen yet), Home is shown at
                // once too: the wall is over it, and is what fades. A fade of both at a time
                // lets what is under them through.
                transition={{ duration: wallHandoffActive || !hasWallLeft ? 0 : 0.25, ease: 'easeInOut' }}
            >
                {shouldRenderHome ? (
                    <Home
                        model={model}
                        isHomeFullyHidden={isHomeFullyHidden}
                        isInteractive={isInteractive}
                    />
                ) : null}
            </motion.div>
        </div>
    );
};

export default React.memo(HomeMountLayer);
