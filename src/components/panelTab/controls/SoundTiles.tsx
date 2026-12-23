import React from 'react';
import { Blend, Mic, Route, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAutomixSettingsStore } from '../../../stores/useAutomixSettingsStore';
import { useAudioSettingsStore } from '../../../stores/useAudioSettingsStore';
import { STEM_MIXER_PRESETS, useStemMixerStore } from '../../../stores/useStemMixerStore';
import { stemMixerDeviceBlock } from '../../../services/stemMixer/stemMixerAvailability';
import { toggleStemMixerWithRoute } from '../../hifi/toggleStemMixerWithRoute';
import { openHifiSignalPath } from '../../hifi/hifiPanelStore';
import { signalPathTone, verdictLabel } from '../../hifi/hifiSignalText';
import { useHifiSignalPath } from '../../hifi/useHifiSignalPath';
import { QuickTile } from './QuickTile';

// src/components/panelTab/controls/SoundTiles.tsx
// 面板里剩下的声音三块：智能过渡、音频效果器（打开效果器窗口，处理开着时亮起）、伴奏
// （分轨调音台的一组强度：把人声推子拉到 0，其余原样；分不了轨的机器上置灰并说明原因）。
// HiFi 上这三条都被绕过，三块换成一块占满整行、打开信号链路面板的格子。
// 循环格已经删掉：命令面板的 playback-loop 是它的等价入口。

const SoundTiles: React.FC = () => {
    const { t } = useTranslation();
    const isEqualizerOn = useAudioSettingsStore(state => state.audioEqualizerSettings.enabled);
    const openAudioEqualizer = useAudioSettingsStore(state => state.openAudioEqualizer);
    const automixEnabled = useAutomixSettingsStore(state => state.automixEnabled);
    const toggleAutomix = useAutomixSettingsStore(state => state.handleToggleAutomix);
    // 不在 HiFi 路线上时为 null。
    const hifiSignalPath = useHifiSignalPath();
    const stemEnabled = useStemMixerStore(state => state.stemMixerEnabled);
    const stemGains = useStemMixerStore(state => state.stemMixerGains);
    const applyStemPreset = useStemMixerStore(state => state.handleApplyStemMixerPreset);
    // 与音效窗口的开关、命令面板的置灰是同一个判断；读在按下时，所以每帧问一次也没关系。
    const stemBlock = stemMixerDeviceBlock();
    // 「伴奏」= 只把人声拿掉，其余原样；开着且强度正好是这一组时亮起。
    const karaokeOn = stemEnabled
        && STEM_MIXER_PRESETS.karaoke.every((gain, index) => gain === stemGains[index]);
    const pressKaraoke = () => {
        if (karaokeOn) {
            applyStemPreset('reset');
            return;
        }
        applyStemPreset('karaoke');
        // 原样不用开（开了也只是透传），伴奏要先开起来才听得见去掉人声的结果。
        if (!stemEnabled) {
            toggleStemMixerWithRoute(true);
        }
    };

    return (
        <div className="mt-2 grid grid-cols-3 gap-2">
            {hifiSignalPath ? (
                // QuickTile 不收 className：外面包一层占满整行，grid 让里面那层撑满。
                <div className="col-span-3 grid min-w-0">
                    <QuickTile
                        kind="open"
                        icon={<Route size={18} />}
                        label={t('hifi.player.signalPathTile', { verdict: verdictLabel(hifiSignalPath.verdict, t) })}
                        lit={signalPathTone(hifiSignalPath) === 'accent'}
                        aria-haspopup="dialog"
                        onClick={openHifiSignalPath}
                    />
                </div>
            ) : (
                <>
                    <QuickTile
                        kind="toggle"
                        icon={<Blend size={18} />}
                        label={t('ui.automix')}
                        lit={automixEnabled}
                        onClick={() => toggleAutomix(!automixEnabled)}
                    />
                    <QuickTile
                        kind="open"
                        icon={<SlidersHorizontal size={18} />}
                        label={t('ui.equalizerTitle')}
                        lit={isEqualizerOn}
                        onClick={openAudioEqualizer}
                    />
                    <QuickTile
                        kind="toggle"
                        icon={<Mic size={18} />}
                        label={t('ui.stemMixer.preset.karaoke')}
                        lit={karaokeOn}
                        disabled={stemBlock !== null}
                        tip={stemBlock ? t(`ui.stemMixer.block.${stemBlock}`) : t('ui.stemMixer.hint')}
                        onClick={pressKaraoke}
                    />
                </>
            )}
        </div>
    );
};

export default SoundTiles;
