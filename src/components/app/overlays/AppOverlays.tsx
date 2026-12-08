import React from 'react';
import FloatingPlayerControls from '../../FloatingPlayerControls';
import DevDebugOverlay from '../../DevDebugOverlay';
import MemoryMonitorWindow from '../../debug/MemoryMonitorWindow';
import HifiSignalPathPanel from '../../hifi/HifiSignalPathPanel';
import YearReviewPanel from '../../year-review/YearReviewPanel';
import type { AppOverlaysModel } from './buildAppOverlaysModel';
import { countRender } from '../../../dev/renderCount';
import { useLatticeControlsStore } from '../../../stores/useLatticeControlsStore';
import { useBottomLayoutTracking } from '../../../hooks/useBottomLayoutTracking';

// Centralized app-level overlay renderer so App.tsx does not mount leaf overlays directly.
type AppOverlaysProps = {
    model: AppOverlaysModel;
};

const AppOverlays: React.FC<AppOverlaysProps> = ({ model }) => {
    countRender('AppOverlays');
    const isCurrentSongPosterVisible = useLatticeControlsStore(state => state.isCurrentSongPosterVisible);
    useBottomLayoutTracking();
    const { debugOverlay, memoryMonitor } = model;
    const floatingControls = model.floatingControls;
    // 紧凑档（窗口窄于 960）里歌曲信息收进胶囊左端；宽屏不再有单独的卡片，播放页只留这一层胶囊。
    const showsCapsule = Boolean(floatingControls)
        && (floatingControls?.currentView !== 'lattice' || !isCurrentSongPosterVisible);

    return (
        <>
            {debugOverlay && <DevDebugOverlay {...debugOverlay} />}

            {memoryMonitor && <MemoryMonitorWindow {...memoryMonitor} />}

            {floatingControls && showsCapsule && <FloatingPlayerControls {...floatingControls} />}

            {/* 年度盘点不挂在播放胶囊里：历史看板的入口在没有歌的时候也要能开。 */}
            <YearReviewPanel />

            {/* The one HiFi signal-path sheet: the badge, the controls tab tile and the palette command open it through hifiPanelStore. */}
            <HifiSignalPathPanel />
        </>
    );
};

export default React.memo(AppOverlays);
