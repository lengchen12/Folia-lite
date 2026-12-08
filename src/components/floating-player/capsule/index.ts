// src/components/floating-player/capsule/index.ts
// 播放胶囊的皮。业务（播放状态、槽位、快捷动作）不在这里，见 FloatingPlayerControls。
export { CapsuleGlass } from './CapsuleGlass';
export type { CapsuleGlassProps, CapsuleState } from './CapsuleGlass';
export { CapsuleRest } from './CapsuleRest';
export type { CapsuleRestProps } from './CapsuleRest';
export { CapsuleCoverButton } from './CapsuleCoverButton';
export type { CapsuleCoverButtonProps } from './CapsuleCoverButton';
export {
    CAPSULE_WIDTH_PX,
    CAPSULE_RADIUS_PX,
    CAPSULE_REST_HEIGHT_PX,
    CAPSULE_EXPANDED_HEIGHT_PX,
    CAPSULE_QUICK_HEIGHT_PX,
    CAPSULE_COVER_SIZE_PX,
    CAPSULE_BEAD_SIZE_PX,
    CAPSULE_PROGRESS_HEIGHT_PX,
    CAPSULE_SLOT_SIZE_PX,
    CAPSULE_TRACK_HIT_PX,
    CAPSULE_COVER_LAYOUT_ID,
    CAPSULE_LAYOUT_SPRING,
    CAPSULE_EXPAND_DELAY_MS,
    CAPSULE_COLLAPSE_DELAY_MS,
    CAPSULE_QUICK_DELAY_MS,
} from './capsuleMetrics';
