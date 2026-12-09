import { useEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import './WallBackButton.css';
import { useGlassSurface } from '../glass/useGlassSurface';
import { useGlassDaylight } from '../glass/useGlassDaylight';

// src/components/wall/WallBackButton.tsx
// 海报墙左上角的返回按钮（.lattice-back：40px 圆、白 8%、模糊），Lattice 与 bravais 共用。
// Lattice 常驻显示；bravais 用隐藏式（concealed）：平时不显示，鼠标进入左上角热区或键盘聚焦时出现，
// 与播放页 VisualizerShell 左上角那颗的显隐方式相同（热区同为 120px）。
//
// bare：自带玻璃的那一版是「一颗钮、一块玻璃」；放进 LatticeChromeBar 时传 bare，
// 底纹交给那一条（墙的折射预算只有四块，见 LatticeChromeBar.tsx 顶上的注释）。

/** 左上角热区的边长，与 VisualizerShell 的 PLAYER_CHROME_HOTSPOT_SIZE 相同。 */
export const WALL_BACK_HOTSPOT_PX = 120;

/**
 * 隐藏式按钮的热区判定：window 上听鼠标移动，只在「进 / 出热区」翻转时 setState（高频回调里不做无谓更新）；
 * 鼠标离开窗口时收起。触屏不走这里（CSS 在没有悬停的设备上常驻显示）。
 */
const useCornerReveal = (enabled: boolean) => {
    const [revealed, setRevealed] = useState(false);
    useEffect(() => {
        if (!enabled) {
            setRevealed(false);
            return undefined;
        }
        const handleMove = (event: PointerEvent) => {
            if (event.pointerType === 'touch') return;
            const inside = event.clientX <= WALL_BACK_HOTSPOT_PX && event.clientY <= WALL_BACK_HOTSPOT_PX;
            setRevealed(current => (current === inside ? current : inside));
        };
        const handleLeave = (event: MouseEvent) => {
            if (!event.relatedTarget) setRevealed(false);
        };
        window.addEventListener('pointermove', handleMove, { passive: true });
        document.addEventListener('mouseout', handleLeave);
        return () => {
            window.removeEventListener('pointermove', handleMove);
            document.removeEventListener('mouseout', handleLeave);
        };
    }, [enabled]);
    return revealed;
};

type WallBackButtonProps = {
    /** 可访问名与 title。 */
    label: string;
    onBack: () => void;
    /** 隐藏式（bravais）。缺省常驻显示（Lattice）。 */
    concealed?: boolean;
    /** 由外层的 LatticeChromeBar 供玻璃：这时不再自己开一块。 */
    bare?: boolean;
};

export default function WallBackButton({ label, onBack, concealed = false, bare = false }: WallBackButtonProps) {
    const revealed = useCornerReveal(concealed);
    const className = [
        'lattice-back',
        concealed ? 'is-concealed' : '',
        concealed && revealed ? 'is-revealed' : '',
        bare ? 'is-bare' : '',
    ].filter(Boolean).join(' ');
    const daylight = useGlassDaylight();
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    // bare 时把 targetRef 指向一个永远不挂载的节点：useGlassSurface 量到 0×0，
    // 既不占预算也不写内联样式（glassBudget 里面积为 0 的面板不登记）。
    const inertRef = useRef<HTMLButtonElement | null>(null);
    const glass = useGlassSurface({
        preset: 'round-button',
        targetRef: bare ? inertRef : buttonRef,
        daylight,
    });

    return (
        <button
            ref={bare ? undefined : buttonRef}
            data-glass={bare ? undefined : (glass.on ? 'on' : 'off')}
            type="button"
            className={className}
            style={bare ? undefined : (glass.on ? glass.style : undefined)}
            onClick={onBack}
            aria-label={label}
            title={label}
        >
            <ChevronLeft size={20} />
        </button>
    );
}
