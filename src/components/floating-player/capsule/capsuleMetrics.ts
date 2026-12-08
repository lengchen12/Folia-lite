// src/components/floating-player/capsule/capsuleMetrics.ts
// 胶囊的尺寸与动效常数：只放数字，不放逻辑。落地时（FloatingPlayerControls）从这里取，
// 不要在各处再散落 32 / 72 / 104 这类字面量。
//
// 数值来源：design/player-capsule/README.md 的实测口径（计划文档已收口，见 git 历史）。

import { MOTION_MS, MOTION_SPRING } from '../../../motion/tokens';

/** 桌面档最大宽（原规格 32rem = 512，实测太窄，加宽 25% → 40rem）。窗口更窄时由外层按屏宽收，胶囊自身只管 max-width。 */
export const CAPSULE_WIDTH_PX = 640;

/** 展开 / 快捷两态的圆角。999（整圆端头）在 104 高时太阔，收成 28 更像一块玻璃板。 */
export const CAPSULE_RADIUS_PX = 28;

/** ① 收起：16 内边距 + 16 圆角 = 半高，正好是一条标准药丸。 */
export const CAPSULE_REST_HEIGHT_PX = 32;

/** ② 展开：48 封面 + 上下 12 内边距 + 1 边框（规格写 72，实测 73，按 1px 取整）。 */
export const CAPSULE_EXPANDED_HEIGHT_PX = 72;

/** ③ 快捷行：在 ② 之上多一行 32 圆钮 + 8 间距 + 4 上内边距（实测 108）。 */
export const CAPSULE_QUICK_HEIGHT_PX = 104;

/** 播放键 / 封面圆。 */
export const CAPSULE_COVER_SIZE_PX = 48;

/** 收起态那颗「封面珠」的直径（不含描边）。 */
export const CAPSULE_BEAD_SIZE_PX = 24;

/** 珠子描边 = 轨道粗细，两段颜色连成一条，视觉上像糖葫芦。 */
export const CAPSULE_PROGRESS_HEIGHT_PX = 3;

/** 右侧可换槽位的圆钮。 */
export const CAPSULE_SLOT_SIZE_PX = 36;

/** 进度轨道的隐形热区高度（上下各撑 10px），鼠标不用瞄准 3px。 */
export const CAPSULE_TRACK_HIT_PX = 20;

/**
 * 封面在 rest / expanded 之间位移时共用的 layoutId。
 * 两个状态必须挂在同一个 <LayoutGroup>（或同一次 render 里被 AnimatePresence 接管），
 * 否则 framer 只当成两次普通挂载，看不到位移。
 */
export const CAPSULE_COVER_LAYOUT_ID = 'folium-capsule-cover';

/** 高度/宽度变形用的 spring：规格里的 stiffness 280 / damping 24。 */
export const CAPSULE_LAYOUT_SPRING = {
    type: 'spring' as const,
    ...MOTION_SPRING.capsule,
};

/** 展开/收起的迟滞（毫秒）：进入快、退出慢，避免鼠标扫过就闪。 */
export const CAPSULE_EXPAND_DELAY_MS = MOTION_MS.capsuleExpandDelay;
export const CAPSULE_COLLAPSE_DELAY_MS = MOTION_MS.capsuleCollapseDelay;

/** ②→③：悬停满这么久才长出快捷行。 */
export const CAPSULE_QUICK_DELAY_MS = MOTION_MS.capsuleQuickDelay;
