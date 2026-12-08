// src/components/floating-player/capsule/CapsuleCoverButton.tsx
// 展开态的 48 圆：封面铺满 + 一层 40% 遮罩 + 播放/暂停图标。
// 它和收起态的封面珠共用一个 layoutId，所以 rest → expanded 是「同一颗封面长出来」，
// 不是两块东西交叉淡入。调用方只要保证两边都在同一个 <LayoutGroup> 里。
import { motion, useMotionValue, useTransform } from 'framer-motion';
import type { MotionValue } from 'framer-motion';
import { useEffect } from 'react';
import { Pause, Play } from 'lucide-react';
import { useCoverPress } from '../chrome/useCapsuleChrome';
import { CAPSULE_COVER_LAYOUT_ID } from './capsuleMetrics';
import './capsule.css';

export interface CapsuleCoverButtonProps {
    coverUrl?: string | null;
    isPlaying: boolean;
    onTogglePlay: () => void;
    disabled?: boolean;
    isDaylight: boolean;
    layoutId?: string;
    /**
     * 0–1；混音进行中才传，画一圈外环。
     * 收 MotionValue 是为了逐帧走，不带动 React 重渲染；传 number 也还认（静态环）。
     */
    automixProgress?: MotionValue<number> | number | null;
    /** 按住 500 ms：开封面页。不传就只剩短按。 */
    onLongPress?: () => void;
    onCoverError?: () => void;
    /** 无障碍名称（「播放」/「暂停」）。 */
    label: string;
}

const NO_RING = -1;

export const CapsuleCoverButton: React.FC<CapsuleCoverButtonProps> = ({
    coverUrl,
    isPlaying,
    onTogglePlay,
    disabled = false,
    isDaylight,
    layoutId = CAPSULE_COVER_LAYOUT_ID,
    automixProgress = null,
    onLongPress,
    onCoverError,
    label,
}) => {
    // 短按 = 播放/暂停，按住 500 ms = 开封面页；长按之后补发的那次 click 由 hook 吞掉。
    const press = useCoverPress({ onTap: onTogglePlay, onLongPress, disabled });

    // 一个永远存在的 MotionValue 当底：环的 clip-path 只能挂在 MotionValue 上，
    // 但 hook 不能有条件，所以静态数字和「没有环」都写进它。
    const ringSource = useMotionValue(typeof automixProgress === 'number' ? automixProgress : NO_RING);

    useEffect(() => {
        ringSource.set(typeof automixProgress === 'number' ? automixProgress : NO_RING);
    }, [automixProgress, ringSource]);

    const liveRing = typeof automixProgress === 'object' && automixProgress !== null ? automixProgress : ringSource;
    const clipPath = useTransform(liveRing, (value) => {
        if (value < 0) {
            return 'inset(0 0 100% 0)';
        }
        const share = Math.min(1, Math.max(0, value));
        return `inset(0 0 ${Math.round((1 - share) * 100)}% 0)`;
    });

    return (
        <motion.button
            layoutId={layoutId}
            type="button"
            className="capsule__cover"
            data-daylight={isDaylight ? 'true' : 'false'}
            disabled={disabled}
            aria-label={label}
            {...press}
        >
            {coverUrl ? (
                <img src={coverUrl} alt="" aria-hidden decoding="async" draggable={false} onError={onCoverError} />
            ) : null}
            <span className="capsule__cover-glyph">
                {isPlaying
                    ? <Pause size={19} fill="currentColor" strokeWidth={0} />
                    : <Play size={19} fill="currentColor" strokeWidth={0} />}
            </span>
            {automixProgress !== null ? (
                <motion.span className="capsule__cover-ring" style={{ clipPath }} />
            ) : null}
        </motion.button>
    );
};

export default CapsuleCoverButton;
