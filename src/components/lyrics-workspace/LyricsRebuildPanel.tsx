import React from 'react';
import LyricsRebuildDialog from './LyricsRebuildDialog';
import { useLyricsRebuildPanelStore } from '../../stores/useLyricsRebuildPanelStore';

// src/components/lyrics-workspace/LyricsRebuildPanel.tsx
//
// 「重构歌词」的全局挂载点。它必须挂在设置窗之外：从设置打开时要先把设置关掉，
// 而执行期间关掉面板也不能打断写入任务（任务在 useLyricsRebuildJobStore 里跑）。

const LyricsRebuildPanel: React.FC = () => {
    const open = useLyricsRebuildPanelStore(state => state.open);
    const scopeSongs = useLyricsRebuildPanelStore(state => state.scopeSongs);
    const close = useLyricsRebuildPanelStore(state => state.closeRebuild);
    return (
        <LyricsRebuildDialog
            isOpen={open}
            onClose={close}
            songs={scopeSongs ?? undefined}
        />
    );
};

export default LyricsRebuildPanel;
