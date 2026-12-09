import React from 'react';
import SongMatchDialog from './SongMatchDialog';
import { useSongMatchPanelStore } from '../../stores/useSongMatchPanelStore';

// src/components/song-dockets/SongMatchPanel.tsx
//
// 「匹配旧歌曲」的全局挂载点。挂法照 LyricsRebuildPanel：它必须挂在设置窗之外——从设置里打开时
// 要先把设置关掉，而面板是设置的子节点的话，关设置会连它一起卸载。

const SongMatchPanel: React.FC = () => {
    const open = useSongMatchPanelStore(state => state.open);
    const close = useSongMatchPanelStore(state => state.closeMatch);
    return <SongMatchDialog isOpen={open} onClose={close} />;
};

export default SongMatchPanel;
