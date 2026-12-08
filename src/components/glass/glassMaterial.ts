// 一块玻璃长什么样：几何（倒角、强度、降采样）与预设的对应关系。
// 全局滑杆（strength / bevel / tint / blur / warp）在这里统一折进来，
// 所以调一次「折射强度」，胶囊和所有浮层一起变。

export type GlassPresetName =
    | 'capsule-rest'
    | 'capsule-expanded'
    | 'capsule-quick'
    | 'capsule-timeline'
    | 'palette-frame'
    | 'toast'
    | 'overlay-panel'
    | 'settings-window'
    | 'work-window'
    | 'round-button'
    | 'seam-bar';

export interface GlassPreset {
    /** 圆角；'half-height' = 药丸 */
    radius: number | 'half-height';
    /** bevel = clamp(round(height * bevelRatio), bevelRange[0], bevelRange[1]) */
    bevelRatio: number;
    bevelRange: [number, number];
    /** 最外侧的法向偏移上限（px），会再按用户强度缩放 */
    strengthAtMaxBevel: number;
    mapScale: number;
    soften: number;
    /** 表面起伏吃多少：小面板要更平，否则字底下的背景在跳舞 */
    warpScale: number;
    /** 超过这个宽度就不做（面积太大，采样代价不成比例） */
    maxWidth: number;
    priority: number;
}

export const GLASS_PRESETS: Record<GlassPresetName, GlassPreset> = {
    'capsule-rest': { radius: 'half-height', bevelRatio: 0.3, bevelRange: [6, 16], strengthAtMaxBevel: 12, mapScale: 0.5, soften: 2, warpScale: 1, maxWidth: 720, priority: 0 },
    'capsule-expanded': { radius: 28, bevelRatio: 0.3, bevelRange: [6, 16], strengthAtMaxBevel: 12, mapScale: 0.5, soften: 2, warpScale: 1, maxWidth: 720, priority: 0 },
    'capsule-quick': { radius: 28, bevelRatio: 0.3, bevelRange: [6, 16], strengthAtMaxBevel: 12, mapScale: 0.5, soften: 2, warpScale: 1, maxWidth: 720, priority: 0 },
    'capsule-timeline': { radius: 28, bevelRatio: 0.3, bevelRange: [6, 16], strengthAtMaxBevel: 12, mapScale: 0.35, soften: 2, warpScale: 1, maxWidth: 1440, priority: 0 },
    'palette-frame': { radius: 24, bevelRatio: 0.22, bevelRange: [8, 14], strengthAtMaxBevel: 10, mapScale: 0.5, soften: 2, warpScale: 0.8, maxWidth: 720, priority: 0 },
    toast: { radius: 14, bevelRatio: 0.24, bevelRange: [6, 10], strengthAtMaxBevel: 8, mapScale: 0.5, soften: 1.6, warpScale: 0.4, maxWidth: 480, priority: 0 },
    'overlay-panel': { radius: 20, bevelRatio: 0.2, bevelRange: [8, 14], strengthAtMaxBevel: 10, mapScale: 0.5, soften: 2, warpScale: 0.85, maxWidth: 900, priority: 0 },
    // 两个大窗：设置窗与工作窗（主题乐园这类）。面积大，只做边角，不做整面起伏——
    // 正文压在折射上会扭，warpScale 因此压到 0 / 0.2；优先级低于胶囊与临时浮层，预算不够时先让位。
    'settings-window': { radius: 16, bevelRatio: 0.16, bevelRange: [6, 12], strengthAtMaxBevel: 7, mapScale: 0.4, soften: 3, warpScale: 0, maxWidth: 1020, priority: 3 },
    'work-window': { radius: 16, bevelRatio: 0.18, bevelRange: [8, 14], strengthAtMaxBevel: 8, mapScale: 0.45, soften: 2.4, warpScale: 0.2, maxWidth: 1600, priority: 3 },
    'round-button': { radius: 'half-height', bevelRatio: 0.28, bevelRange: [6, 8], strengthAtMaxBevel: 6, mapScale: 1, soften: 1.4, warpScale: 0.8, maxWidth: 64, priority: 5 },
    'seam-bar': { radius: 0, bevelRatio: 0.18, bevelRange: [8, 12], strengthAtMaxBevel: 8, mapScale: 0.35, soften: 2, warpScale: 0.5, maxWidth: 2000, priority: 5 },
};

export interface GlassSettings {
    enabled: boolean;
    strength: number;
    bevel: number;
    tint: number;
    blur: number;
    warp: number;
}

export interface GlassMaterial {
    /** 这块玻璃此刻是否真的启用 */
    on: boolean;
    bevel: number;
    /** 法向偏移（px），已按用户强度缩放 */
    strength: number;
    soften: number;
    mapScale: number;
    warpScale: number;
    radius: number;
    /** 直接喂给 background-color */
    tint: string;
    /** 为什么没开：方便 dev 探针 */
    reason: 'off' | 'unsupported' | 'budget' | 'unmeasured' | 'too-large' | 'paused' | 'host' | 'ok';
}

export const GLASS_SATURATE = 1.12;

export function resolveGlassMaterial(
    presetName: GlassPresetName,
    settings: GlassSettings,
    size: { width: number; height: number },
    daylight: boolean,
    options: { unsupported: boolean; budget: boolean; paused?: boolean; hostBlocked?: boolean },
): GlassMaterial {
    const preset = GLASS_PRESETS[presetName];
    const naturalRadius = preset.radius === 'half-height' ? Math.max(0, size.height / 2) : preset.radius;
    const baseBevel = Math.min(
        preset.bevelRange[1],
        Math.max(preset.bevelRange[0], Math.round(size.height * preset.bevelRatio)),
    );
    const bevel = Math.min(
        preset.bevelRange[1],
        Math.max(preset.bevelRange[0], Math.round((baseBevel * settings.bevel) / 14)),
    );
    const strength = preset.strengthAtMaxBevel * (bevel / preset.bevelRange[1]) * (settings.strength / 50);
    const tintAlpha = daylight
        ? Math.min(0.86, 0.52 + settings.tint * 0.004)
        : Math.min(0.8, 0.3 + settings.tint * 0.006);
    const tint = daylight
        ? `rgba(250, 248, 244, ${tintAlpha.toFixed(3)})`
        : `rgba(12, 12, 16, ${tintAlpha.toFixed(3)})`;

    let reason: GlassMaterial['reason'] = 'ok';
    if (!settings.enabled) reason = 'off';
    else if (options.unsupported) reason = 'unsupported';
    else if (options.paused) reason = 'paused';
    // 祖先把 backdrop 采样根弄坏了：开了也是糊的/像没开，直接退回去并写明原因。
    else if (options.hostBlocked) reason = 'host';
    else if (!options.budget) reason = 'budget';
    else if (size.width < 12 || size.height < 12) reason = 'unmeasured';
    else if (size.width > preset.maxWidth) reason = 'too-large';

    return {
        on: reason === 'ok',
        bevel,
        strength,
        soften: settings.blur,
        mapScale: preset.mapScale,
        warpScale: preset.warpScale,
        radius: naturalRadius,
        tint,
        reason,
    };
}
