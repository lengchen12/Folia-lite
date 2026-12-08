import { useHifiSettingsStore } from '../../stores/useHifiSettingsStore';
import { useStemMixerStore } from '../../stores/useStemMixerStore';

// src/services/stemMixer/stemMixerEngine.ts
// 分轨调音台与播放引擎的先后关系，集中一处回答。分轨只活在 Web 引擎上：
// - 全局设置选了 Web 引擎：开关强制开着（用户没有理由关它，关掉等于把这个功能藏起来）；
// - 全局设置选了 HiFi：启动默认关，本次会话手动打开后保持，下次启动再回到关。
// store 自己不读另一个 store（store 之间的边只留经过论证的那几条），所以这层判断放在服务里。

/** 全局引擎是 Web：分轨必须开着，开关不可关。 */
export const stemMixerForcedOn = (): boolean => !useHifiSettingsStore.getState().enabled;

/** 用户自己把开关打开了（不是引擎替用户打开的那种）。 */
export const stemMixerExplicitlyOn = (): boolean => useStemMixerStore.getState().stemMixerEnabled;

/** 此刻分轨是否该接管播放（用户开着，或者引擎本来就在 Web 上）。 */
export const stemMixerActive = (): boolean => stemMixerForcedOn() || useStemMixerStore.getState().stemMixerEnabled;
