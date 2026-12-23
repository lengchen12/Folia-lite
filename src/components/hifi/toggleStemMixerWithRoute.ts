import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { useStemMixerStore } from '../../stores/useStemMixerStore';
import { stemMixerForcedOn } from '../../services/stemMixer/stemMixerEngine';
import { currentHifiRouteSwap } from './hifiRouteTransport';

// src/components/hifi/toggleStemMixerWithRoute.ts
// 分轨开关的唯一入口：音效窗口、控制条的「伴奏」格、命令面板都走这里。
// 分轨只在 Web 引擎上存在：在 HiFi 上打开要先把这首挪到 Web；在 Web 上关掉且全局仍要 HiFi 时再把歌送回去。
// 只在各自入口改 store 会让开关与播放路线脱节——设置里是 mpv、徽标还是 Web，要切歌才恢复。

export type StemMixerRouteToggleResult = 'ok' | 'swap-failed';

export const toggleStemMixerWithRoute = (enable: boolean): StemMixerRouteToggleResult => {
    const mixer = useStemMixerStore.getState();
    if (enable) {
        if (usePlaybackStore.getState().playbackRoute === 'hifi') {
            let moved = false;
            try {
                moved = currentHifiRouteSwap()?.toWeb('the stem mixer was turned on') ?? false;
            } catch (error) {
                console.warn('[stems] moving the song to the Web engine failed', error);
            }
            if (!moved) return 'swap-failed';
        }
        mixer.handleToggleStemMixer(true);
        return 'ok';
    }
    mixer.handleToggleStemMixer(false);
    if (usePlaybackStore.getState().playbackRoute === 'web' && !stemMixerForcedOn()) {
        try {
            currentHifiRouteSwap()?.toHifi('the stem mixer was turned off');
        } catch (error) {
            console.warn('[stems] moving the song back to HiFi failed', error);
        }
    }
    return 'ok';
};
