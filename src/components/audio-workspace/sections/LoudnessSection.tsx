import React from 'react';
import { useTranslation } from 'react-i18next';
import ReplayGainControl from '../../panelTab/ReplayGainControl';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';

// src/components/audio-workspace/sections/LoudnessSection.tsx
// 响度：ReplayGain 的档位（关闭 / 智能平衡 / 单曲 / 专辑）与当前应用增益单独成页，
// 不再和均衡器、效果器混在同一块听感区域里。音量的引擎增益归属仍在输出分区说明。

const LoudnessSection: React.FC = () => {
    const { t } = useTranslation();
    const replayGainMode = usePlaybackStore(state => state.replayGainMode);
    const setReplayGainMode = usePlaybackStore(state => state.setReplayGainMode);

    return (
        <div className="flex flex-col gap-3" data-audio-workspace-loudness="">
            <div className="rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('audioWorkspace.loudnessTitle')}</span>
                <span className="mt-0.5 block text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.loudnessDescription')}</span>
            </div>
            <div className="rounded-xl bg-[var(--st-fill)] px-3 py-2.5">
                <ReplayGainControl mode={replayGainMode} onChangeMode={setReplayGainMode} />
            </div>
        </div>
    );
};

export default LoudnessSection;
