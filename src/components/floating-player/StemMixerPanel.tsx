import { useTranslation } from 'react-i18next';
import { useStemMixerPanelStore } from '@/stores/useStemMixerPanelStore';
import { useIsHifiRoute } from '../hifi/useHifiSignalPath';
import { useIsExternalPlayerRoute } from '../panelTab/ExternalPlayerNotice';
import StemMixerSection from '../panelTab/equalizer/StemMixerSection';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';

// src/components/floating-player/StemMixerPanel.tsx
// 分轨调音台的浮动面板：只负责外壳。开/关与「要不要把这歌切到 Web 引擎」都由
// StemMixerSection 里的开关自己处理（它知道此刻的路线、也知道怎么把歌交回去），
// 面板打开本身不改变路线——否则打开一个窗口就把歌从 HiFi 上挪走，说不通。

type StemMixerPanelProps = {
    isDaylight: boolean;
};

export const StemMixerPanel: React.FC<StemMixerPanelProps> = ({ isDaylight }) => {
    const { t } = useTranslation();
    const isOpen = useStemMixerPanelStore(state => state.open);
    const closePanel = useStemMixerPanelStore(state => state.closeStemMixerPanel);
    const isHifiRoute = useIsHifiRoute();
    const isExternalRoute = useIsExternalPlayerRoute();
    const title = t('options.stemMixer');
    return (
        <FloatingPanelFrame
            id="stem-mixer"
            open={isOpen}
            onClose={closePanel}
            isDaylight={isDaylight}
            label={title}
            testId="stem-mixer-panel"
            className="w-[760px] max-w-[92vw]"
            scrim="none"
        >
            <div className="flex min-h-0 flex-1 flex-col gap-2 p-4" data-ponder="stem-mixer">
                <FloatingPanelHeader
                    title={title}
                    subtitle={t('options.stemMixerDesc')}
                    onClose={closePanel}
                    closeLabel={t('ui.close')}
                />
                <div className="min-h-0 flex-1 overflow-y-auto">
                    <StemMixerSection isHifiRoute={isHifiRoute} isExternalRoute={isExternalRoute} />
                </div>
            </div>
        </FloatingPanelFrame>
    );
};

export default StemMixerPanel;
