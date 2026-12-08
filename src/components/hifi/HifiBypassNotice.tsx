import React from 'react';
import { AudioWaveform } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useIsHifiRoute } from './useHifiSignalPath';

// src/components/hifi/HifiBypassNotice.tsx
// 音频效果器窗口顶上的说明：这首歌走 HiFi（mpv 直接送到输出设备），均衡器和音效都绕过了，设置留着给原来的引擎用。
// 自己没有卡片底纹：它挂在音频工作台的玻璃面板上，应该跟着面板一起吃材质。

const HifiBypassNotice: React.FC = () => {
    const { t } = useTranslation();
    const isHifiRoute = useIsHifiRoute();

    if (!isHifiRoute) {
        return null;
    }

    return (
        <div role="note" className="mb-4 flex items-start gap-3 px-1 py-1">
            <AudioWaveform size={16} aria-hidden className="mt-0.5 shrink-0 text-[color:var(--st-t2)]" />
            <div className="min-w-0 flex-1">
                <p className="text-[13px] leading-5">{t('hifi.player.bypassNoticeTitle')}</p>
                <p className="mt-0.5 text-xs leading-[18px] text-[color:var(--st-t2)]">{t('hifi.player.bypassNoticeBody')}</p>
            </div>
        </div>
    );
};

export default HifiBypassNotice;
