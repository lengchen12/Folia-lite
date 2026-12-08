import { useThemeSettingsStore } from '../../stores/useThemeSettingsStore';

/**
 * 有没有拿到 isDaylight prop 的面板，用这个兜一下：玻璃的染色要跟日夜走。
 * 已经拿到 prop 的调用点请继续传 prop —— prop 在 OBS / 导出场景里会被覆盖。
 */
export function useGlassDaylight(): boolean {
    return useThemeSettingsStore(state => state.isDaylight);
}
