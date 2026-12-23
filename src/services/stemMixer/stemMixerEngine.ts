import { useStemMixerStore } from '../../stores/useStemMixerStore';

// src/services/stemMixer/stemMixerEngine.ts
// 分轨调音台与播放引擎的先后关系，集中一处回答。分轨只活在 Web 引擎上：
// - 全局设置选了 Web 引擎：开关强制开着（用户没有理由关它，关掉等于把这个功能藏起来）；
// - 全局设置选了 HiFi：启动默认关，本次会话手动打开后保持，下次启动再回到关。
// store 自己不读另一个 store（store 之间的边只留经过论证的那几条），所以这层判断放在服务里。

/** 分轨不再随全局引擎强制开启：只有播放器三态切到伴奏/清唱才启动。 */
export const stemMixerForcedOn = (): boolean => false;

/** 用户自己把开关打开了（不是引擎替用户打开的那种）。 */
export const stemMixerExplicitlyOn = (): boolean => useStemMixerStore.getState().stemMixerEnabled;

/** 此刻分轨是否该接管播放：只由播放器三态（伴奏/清唱）决定。 */
export const stemMixerActive = (): boolean => stemMixerExplicitlyOn();
