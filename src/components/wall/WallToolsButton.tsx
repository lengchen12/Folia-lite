import { useEffect, useRef, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Command } from 'lucide-react';
import { openCommandPalette } from '../../stores/useAppViewStore';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { usePlayerBottomBarBottomPx } from '../../hooks/usePlayerBottomBarBottomPx';
import { holdCompanionHover, releaseCompanionHover, useBottomDockStore, useIsDockCompactWithCapsule } from '../../stores/useBottomDockStore';
import './WallToolsButton.css';
import { useGlassSurface } from '../glass/useGlassSurface';

// src/components/wall/WallToolsButton.tsx
// 海报墙右下角的命令面板按钮（Lattice 与 bravais 共用）。
// 齿轮那一半与它打开的工具面板（快捷排、音量、墙面条目、叠色、灯光、帮助）已随 capsule-slot-bar §2.1 删除：面板独有的
// 三样搬成了命令面板里的命令（wall-look-cycle / wall-poster-tint-toggle / wall-lights-toggle，commands/wallCommands.ts），
// 其余（洗牌、主题、队列、播放器、设置、音量、定位）本来就有入口。原来两个半边的胶囊收缩成一颗圆钮：点按打开命令面板。
// 根节点仍带 .lattice-tools / .dock-companion--wall-tools / .is-docked：紧凑档 bottomDock.css 靠它们把按钮平移到进度条胶囊右端。

export type WallToolsButtonProps = {
    /** 底部胶囊登记用的前缀（`wall-tools:<前缀>`）。 */
    idPrefix: string;
    /** 按钮的 title 与可访问名。 */
    label: string;
    isDaylight: boolean;
    /** 按钮正上方的一样东西（Lattice / bravais 的定位按钮）：与按钮排成一列。 */
    above?: ReactNode;
};

export default function WallToolsButton({ idPrefix, label, isDaylight, above }: WallToolsButtonProps) {
    const isWideLayout = useMediaQuery('(min-width: 640px)');
    const bottomPx = usePlayerBottomBarBottomPx(isWideLayout ? 24 : 16);
    // 紧凑档（窗口窄于 960，progress-bar v3）：按钮挂到进度条胶囊的右端（bottomDock.css 平移根节点），
    // 上方那颗定位按钮不画，定位改由胶囊左端的封面按（Lattice / bravais 把定位动作登记进 useBottomDockStore）。
    const isDocked = useIsDockCompactWithCapsule();

    useEffect(() => {
        useBottomDockStore.getState().setCompanion(`wall-tools:${idPrefix}`, true);

        return () => {
            useBottomDockStore.getState().setCompanion(`wall-tools:${idPrefix}`, false);
            releaseCompanionHover(true);
        };
    }, [idPrefix]);

    const buttonRef = useRef<HTMLDivElement | null>(null);
    const glass = useGlassSurface({
        preset: 'round-button',
        targetRef: buttonRef,
        daylight: isDaylight,
    });

    return (
        <motion.div
            ref={buttonRef}
            data-glass={glass.on ? 'on' : 'off'}
            style={{ bottom: bottomPx, ...glass.style }}
            className={`lattice-tools dock-companion dock-companion--wall-tools ${isDocked ? 'is-docked' : ''} ${above && !isDocked ? 'has-above' : ''} ${isDaylight ? 'is-daylight' : ''}`}
            // 挂在胶囊上时鼠标停在这里胶囊也算悬停；只认鼠标和笔，手指点完补发的 mouseenter 不算。
            onPointerEnter={(event) => { if (isDocked && event.pointerType !== 'touch') holdCompanionHover(); }}
            onPointerLeave={(event) => { if (event.pointerType !== 'touch') releaseCompanionHover(); }}
        >
            {!isDocked && above}
            <button
                type="button"
                className="lattice-tools-button"
                data-wall-tools-palette=""
                title={label}
                aria-label={label}
                onClick={openCommandPalette}
            >
                <Command aria-hidden="true" size={20} />
            </button>
        </motion.div>
    );
}
