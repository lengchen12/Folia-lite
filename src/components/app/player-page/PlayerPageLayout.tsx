import React, { useMemo, type ReactNode } from 'react';
import { PlayerCapsuleHeightContext } from '../../floating-player/PlayerBottomBarLayoutContext';
import { useBottomDockStore } from '../../../stores/useBottomDockStore';
import {
    capsuleHeightPx,
    playerSafeAreas,
    type PlayerCapsuleState,
} from '../../../utils/playerSafeAreas';

// src/components/app/player-page/PlayerPageLayout.tsx
// 播放页的布局层。
//
// 它不画任何东西，也不改任何现有节点的结构：只发布两个 CSS 变量（--player-safe-top /
// --player-safe-bottom）和一个 context（胶囊高度），供歌词层、小窗、将来的桌面歌词去读。
// 在这之前这三个数没有地方声明，每个消费者自己猜一遍。
//
// 外层用 display: contents —— 这一层不该成为新的盒、也不该接手任何绝对定位子节点的包含块，
// 否则可视层（absolute inset-0）与浮层的定位基准会跟着变，画面就会动。

/** 非播放页用：同一个盒子，什么都不发布。 */
const PLAIN_STYLE: React.CSSProperties = { display: 'contents' };

export const PlayerPageLayout: React.FC<{ children: ReactNode; active?: boolean }> = ({ children, active = true }) => {
    const capsule = useBottomDockStore(state => state.capsule);
    const layout = useBottomDockStore(state => state.layout);
    // 这行注解是编译期的看门狗：store 的联合类型要是多出一态，这里就编译不过。
    const capsuleState: PlayerCapsuleState = capsule;
    const capsuleHeight = capsuleHeightPx(capsuleState, layout);
    const areas = playerSafeAreas(capsuleState, layout);

    const style = useMemo(() => ({
        display: 'contents',
        '--player-safe-top': `${areas.top}px`,
        '--player-safe-bottom': `${areas.bottom}px`,
    }) as React.CSSProperties, [areas.top, areas.bottom]);

    // 非播放页也走这一层：App 里那一处元素类型要是换（组件 ⇄ Fragment），React 会把可视层连同
    // 里面的 canvas 整棵卸掉重挂，着色器重编 400–670ms。所以两页共用同一个外层，只是非播放页
    // 不发布任何东西——`display: contents` 不产生盒子，也就不改任何绝对定位子节点的包含块。
    const plain: React.CSSProperties = PLAIN_STYLE;

    return (
        <PlayerCapsuleHeightContext.Provider value={active ? capsuleHeight : null}>
            <div
                data-player-page={active ? '' : undefined}
                data-capsule-height={active ? capsuleHeight : undefined}
                style={active ? style : plain}
            >
                {children}
            </div>
        </PlayerCapsuleHeightContext.Provider>
    );
};

export default PlayerPageLayout;
