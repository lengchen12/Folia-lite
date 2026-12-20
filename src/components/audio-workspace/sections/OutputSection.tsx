import React from 'react';
import { useTranslation } from 'react-i18next';
import { useHifiSettingsStore } from '../../../stores/useHifiSettingsStore';
import HifiOutputGroup from '../../modal/settings/pages/hifi/HifiOutputGroup';

// src/components/audio-workspace/sections/OutputSection.tsx
// 输出：直接复用设置页的 HiFi 输出组，设备、独占、软件音量、DSD、会话状态与设置页同源联动。
// 不再在这里手写第二份控件和「为什么这样出声」的解释卡片。

const OutputSection: React.FC<{ active: boolean }> = () => {
    const { t } = useTranslation();
    const enabled = useHifiSettingsStore(state => state.enabled);

    return (
        <div className="flex flex-col gap-3" data-audio-workspace-output="">
            {enabled ? (
                <HifiOutputGroup />
            ) : (
                <div className="rounded-xl bg-[var(--st-fill)] px-3 py-3" data-audio-workspace-output-off="">
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.outputHifiOff')}</span>
                </div>
            )}
            <div className="rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('audioWorkspace.outputFormats')}</span>
                <span className="mt-1 block text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.outputFormatsBody')}</span>
            </div>
        </div>
    );
};

export default OutputSection;
