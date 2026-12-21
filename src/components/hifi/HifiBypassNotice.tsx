import React from 'react';
import { AudioWaveform } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useIsHifiRoute } from './useHifiSignalPath';

// src/components/hifi/HifiBypassNotice.tsx
// 音频效果器窗口顶上的说明：这首歌走 HiFi（mpv 直接送到输出设备），均衡器和音效都绕过了，设置留着给原来的引擎用。
// 和外部播放器、模组曲线两条说明保持同一种卡片底纹，在音频工作台的玻璃面板上也是同一套节奏。

const HifiBypassNotice: React.FC<{ onSwitchToWeb?: () => void; className?: string }> = ({ onSwitchToWeb, className = 'mb-4' }) => {
    const { t } = useTranslation();
    const isHifiRoute = useIsHifiRoute();

    if (!isHifiRoute) {
        return null;
    }

    return (
        <div role="note" className={`${className} flex items-start gap-3 rounded-xl bg-[var(--st-card)] px-4 py-3 shadow-[0_0_0_1px_var(--st-line)]`}>
            <AudioWaveform size={16} aria-hidden className="mt-0.5 shrink-0 text-[color:var(--st-t2)]" />
            <div className="min-w-0 flex-1">
                <p className="text-[13px] leading-5">{t('hifi.player.bypassNoticeTitle')}</p>
                <p className="mt-0.5 text-xs leading-[18px] text-[color:var(--st-t2)]">{t('hifi.player.bypassNoticeBody')}</p>
                {onSwitchToWeb && (
                    <button
                        type="button"
                        data-hifi-switch-web=""
                        onClick={onSwitchToWeb}
                        className="st-t-fast mt-2 h-7 rounded-lg bg-[var(--st-fill2)] px-2.5 text-xs text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-track)]"
                    >
                        {t('audioWorkspace.switchToWeb')}
                    </button>
                )}
            </div>
        </div>
    );
};

export default HifiBypassNotice;
