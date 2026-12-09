import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGlassSurface } from '../../glass/useGlassSurface';
import { summaryOfSection } from './exploreWall';
import type { WallSection } from './wallLayout';
import './LatticeSections.css';

// src/components/app/lattice/LatticeSectionFinder.tsx
// The smart playlist page's way to a section: a pill that names the section the window stands in
// ('3/9 · heading'), and, pressed, the list of all of them in the page's order. Choosing one takes
// the wall there (useWallSections.ts). It stands beside the playlist pill, in the same shape and
// the same glass: the second level of the same menu.
//
// A press with the mouse leaves the focus where it is, as the wall's other buttons do: the wall's
// keys are handled on .lattice-field and reach it only while the focus is inside it.

type LatticeSectionFinderProps = {
    sections: WallSection[];
    /** The section the window stands in, as its place in `sections`. */
    current: number;
    onChoose: (section: number) => void;
    isDaylight?: boolean;
    /** 由外层的 LatticeChromeBar 供玻璃：这时不再自己开一块。 */
    bare?: boolean;
};

export default function LatticeSectionFinder({ sections, current, onChoose, isDaylight = false, bare = false }: LatticeSectionFinderProps) {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const pillRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    // bare 时把 targetRef 指向一个永远不挂载的节点：量到 0×0，不占预算、不写内联样式。
    const inertRef = useRef<HTMLButtonElement>(null);
    const pillGlass = useGlassSurface({ preset: 'overlay-panel', targetRef: bare ? inertRef : pillRef, daylight: isDaylight });
    const listGlass = useGlassSurface({ preset: 'overlay-panel', targetRef: listRef, daylight: isDaylight, paused: !isOpen });

    // A press anywhere else closes the list: on the wall it starts a drag, and the list would be in its way.
    useEffect(() => {
        if (!isOpen) return;
        const closeFromOutside = (event: PointerEvent) => {
            const target = event.target instanceof Node ? event.target : null;
            if (target && (pillRef.current?.contains(target) || listRef.current?.contains(target))) return;
            setIsOpen(false);
        };
        window.addEventListener('pointerdown', closeFromOutside, true);
        return () => window.removeEventListener('pointerdown', closeFromOutside, true);
    }, [isOpen]);

    const section = sections[current];
    if (!section) return null;

    // Escape, with the focus on the pill or in the list, closes the list and nothing else.
    const closeOnEscape = (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'Escape' || !isOpen) return;
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        pillRef.current?.focus({ preventScroll: true });
    };
    const position = `${current + 1}/${sections.length}`;
    const name = section.heading ? `${position} · ${section.heading}` : position;

    return (
        <div className="lattice-pill-group">
            <button ref={bare ? undefined : pillRef} type="button"
                className={`lattice-back lattice-sections-pill ${pillGlass.on ? 'has-glass' : ''}`}
                data-bare={bare ? 'true' : undefined}
                data-glass={bare ? undefined : (pillGlass.on ? 'on' : 'off')}
                aria-haspopup="menu" aria-expanded={isOpen}
                aria-label={`${t('home.latticeSections')}: ${name}`}
                style={bare ? undefined : (pillGlass.on ? pillGlass.style : undefined)}
                onMouseDown={event => event.preventDefault()}
                onClick={() => setIsOpen(open => !open)}
                onKeyDown={closeOnEscape}>
                {bare ? null : pillGlass.defs}
                <span className="lattice-sections-name">{name}</span>
                <ChevronDown size={16} />
            </button>
            {isOpen && (
                <div ref={listRef}
                    className={`lattice-sections-list ${listGlass.on ? 'has-glass' : ''}`}
                    data-glass={listGlass.on ? 'on' : 'off'}
                    style={listGlass.on ? listGlass.style : undefined}
                    role="menu" aria-label={t('home.latticeSections')} onKeyDown={closeOnEscape}>
                    {listGlass.defs}
                    {sections.map((entry, index) => (
                        <button key={`${index}:${entry.key}`} type="button" role="menuitem"
                            className={index === current ? 'is-current' : ''}
                            onMouseDown={event => event.preventDefault()}
                            onClick={() => {
                                setIsOpen(false);
                                onChoose(index);
                            }}>
                            <span>{String(index + 1).padStart(2, '0')}</span>
                            {/* A section without a heading is told by what it holds. */}
                            <span>{entry.heading || summaryOfSection(entry, t)}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
