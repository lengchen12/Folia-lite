import React from 'react';
import { AudioWaveform } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useIsHifiRoute } from './useHifiSignalPath';

// src/components/hifi/HifiBypassNotice.tsx
// 音频效果器窗口顶上的说明：这首歌走 HiFi（mpv 直接送到输出设备）。均衡器由 mpv 原生处理，音效等 Web 效果链绕过，
// 设置留着给 Web 引擎用。
// 和外部播放器、模组曲线两条说明保持同一种卡片底纹，在音频工作台的玻璃面板上也是同一套节奏。

const HifiBypassNotice: React.FC<{
    onSwitchToWeb?: () => void;
    className?: string;
    equalizerActive?: boolean;
    effectsActive?: boolean;
}> = ({
    onSwitchToWeb,
    className = 'mb-4',
    equalizerActive = false,
    effectsActive = false,
}) => {
    const { t } = useTranslation();
    const isHifiRoute = useIsHifiRoute();

    if (!isHifiRoute) {
        return null;
    }

    const active = equalizerActive || effectsActive;
    const title = t(active ? 'hifi.player.bypassNoticeTitleActive' : 'hifi.player.bypassNoticeTitle');
    const body = t(active ? 'hifi.player.bypassNoticeBodyActive' : 'hifi.player.bypassNoticeBody');

    return (
        <div role="note" className={`${className} flex items-center gap-2.5 rounded-xl bg-[var(--st-card)] px-3 py-1 shadow-[0_0_0_1px_var(--st-line)]`}>
            <AudioWaveform size={15} aria-hidden className="shrink-0 text-[color:var(--st-t2)]" />
            <p data-hifi-bypass-notice-text="" title={`${title} · ${body}`} className="min-w-0 flex-1 truncate text-xs leading-5">
                <span className="text-[color:var(--st-t1)]">{title}</span>
                <span className="text-[color:var(--st-t2)]"> · {body}</span>
            </p>
            {onSwitchToWeb && (
                <button
                    type="button"
                    data-hifi-switch-web=""
                    onClick={onSwitchToWeb}
                    className="st-t-fast h-7 shrink-0 rounded-lg bg-[var(--st-fill2)] px-2.5 text-xs text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-track)]"
                >
                    {t('audioWorkspace.switchToWeb')}
                </button>
            )}
        </div>
    );
};

export default HifiBypassNotice;
