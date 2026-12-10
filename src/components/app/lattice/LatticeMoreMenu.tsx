// 探索墙左上角的「⋯」：与首页的「更多」是同一个入口。
// 首页那三格是「摆什么」（舞台/搜索/队列），这一格是「去哪儿」（回首页、歌词页、设置）。
// 首页的「列表显示」依赖首页那一层的目录面板，只能在那里打开，所以这一页不给它，改给「回到首页」。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Ellipsis } from 'lucide-react';

export interface LatticeMoreMenuItem {
    id: string;
    label: string;
    icon: LucideIcon;
    onSelect: () => void;
    disabled?: boolean;
}

interface LatticeMoreMenuProps {
    items: readonly LatticeMoreMenuItem[];
    label: string;
}

const LatticeMoreMenu = ({ items, label }: LatticeMoreMenuProps) => {
    const [open, setOpen] = useState(false);
    const hostRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!open) return undefined;
        const handlePointer = (event: MouseEvent) => {
            if (!hostRef.current?.contains(event.target as Node)) setOpen(false);
        };
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', handlePointer);
        document.addEventListener('keydown', handleKey);
        return () => {
            document.removeEventListener('mousedown', handlePointer);
            document.removeEventListener('keydown', handleKey);
        };
    }, [open]);

    const select = useCallback((item: LatticeMoreMenuItem) => {
        if (item.disabled) return;
        setOpen(false);
        item.onSelect();
    }, []);

    return (
        <div className="lattice-pill-group lattice-more" ref={hostRef}>
            <button
                type="button"
                className="lattice-back is-bare lattice-more__trigger"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={label}
                title={label}
                onClick={() => setOpen(value => !value)}
            >
                <Ellipsis aria-hidden />
            </button>
            {open && (
                <div className="lattice-sections-list lattice-more__list" role="menu" aria-label={label}>
                    {items.map(item => (
                        <button
                            key={item.id}
                            type="button"
                            role="menuitem"
                            disabled={item.disabled}
                            onClick={() => select(item)}
                        >
                            <item.icon aria-hidden />
                            <span>{item.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

export default LatticeMoreMenu;
