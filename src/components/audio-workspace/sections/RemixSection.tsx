import React from 'react';
import { useTranslation } from 'react-i18next';
import StemMixerSection from '../../panelTab/equalizer/StemMixerSection';
import { useIsHifiRoute } from '../../hifi/useHifiSignalPath';
import { useIsExternalPlayerRoute } from '../../panelTab/ExternalPlayerNotice';

// src/components/audio-workspace/sections/RemixSection.tsx
// 改造这首：分轨调音台（整节复用音效窗口那一份，开关/推子/一键强度/不可用原因都在里面）。
// 声线追踪留在场景设置里，智能动感在「歌词可视化」面板里，这里不再重复。

const RemixSection: React.FC<{ active: boolean }> = () => {
    const { t } = useTranslation();
    const hifi = useIsHifiRoute();
    const external = useIsExternalPlayerRoute();

    return (
        <div className="flex flex-col gap-3">
            {hifi && (
                <div className="rounded-xl bg-[var(--st-fill)] px-3 py-2.5 text-[11px] leading-4 text-[color:var(--st-t3)]" data-audio-workspace-remix-route="hifi">
                    {t('audioWorkspace.remixHifiNote')}
                </div>
            )}
            {external && (
                <div className="rounded-xl bg-[var(--st-fill)] px-3 py-2.5 text-[11px] leading-4 text-[color:var(--st-t3)]" data-audio-workspace-remix-route="external">
                    {t('audioWorkspace.remixExternalNote')}
                </div>
            )}
            <StemMixerSection isHifiRoute={hifi} isExternalRoute={external} />
        </div>
    );
};

export default RemixSection;
