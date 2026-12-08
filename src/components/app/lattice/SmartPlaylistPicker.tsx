import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGlassSurface } from '../../glass/useGlassSurface';
import type { SmartPlaylistId } from '../../../types/localDiscover';
import './LatticeSections.css';

// src/components/app/lattice/SmartPlaylistPicker.tsx
// The smart playlist page's way to another playlist: a pill that names the playlist on screen,
// and, pressed, the list of all of them with their one-line hints.
//
// It stands in a row of its own (.lattice-smart-pills) beside the section pill, so the page has
// two menus: the first level (which playlist) and the second (which section of it). Both pills
// and both lists are glass: the page's buttons sit over posters, and an opaque field there reads
// as a hole in the wall.
//
// A press with the mouse leaves the focus where it is, as the wall's other buttons do: the wall's
// keys are handled on .lattice-field.

export type SmartPlaylistChoice = {
    id: SmartPlaylistId;
    label: string;
    hint: string;
};

type SmartPlaylistPickerProps = {
    playlist: SmartPlaylistId;
    choices: readonly SmartPlaylistChoice[];
    onChange: (playlist: SmartPlaylistId) => void;
    isDaylight?: boolean;
};

const LABEL_FALLBACK = 'home.smartPlaylists';

export default function SmartPlaylistPicker({ playlist, choices, onChange, isDaylight = false }: SmartPlaylistPickerProps) {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const pillRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const pillGlass = useGlassSurface({ preset: 'overlay-panel', targetRef: pillRef, daylight: isDaylight });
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

    const current = choices.find(choice => choice.id === playlist) ?? choices.at(0);
    if (!current) return null;

    // Escape, with the focus on the pill or in the list, closes the list and nothing else.
    const closeOnEscape = (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'Escape' || !isOpen) return;
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        pillRef.current?.focus({ preventScroll: true });
    };

    return (
        <div className="lattice-pill-group">
            <button ref={pillRef} type="button"
                className={`lattice-back lattice-sections-pill lattice-playlist-pill ${pillGlass.on ? 'has-glass' : ''}`}
                data-glass={pillGlass.on ? 'on' : 'off'}
                aria-haspopup="menu" aria-expanded={isOpen}
                aria-label={`${t(LABEL_FALLBACK)}: ${current.label}`}
                style={pillGlass.on ? pillGlass.style : undefined}
                onMouseDown={event => event.preventDefault()}
                onClick={() => setIsOpen(open => !open)}
                onKeyDown={closeOnEscape}>
                {pillGlass.defs}
                <span className="lattice-sections-name">{current.label}</span>
                <ChevronDown size={16} />
            </button>
            {isOpen && (
                <div ref={listRef}
                    className={`lattice-sections-list lattice-playlist-list ${listGlass.on ? 'has-glass' : ''}`}
                    data-glass={listGlass.on ? 'on' : 'off'}
                    style={listGlass.on ? listGlass.style : undefined}
                    role="menu" aria-label={t(LABEL_FALLBACK)} onKeyDown={closeOnEscape}>
                    {listGlass.defs}
                    {choices.map(choice => (
                        <button key={choice.id} type="button" role="menuitemradio"
                            aria-checked={choice.id === playlist}
                            className={choice.id === playlist ? 'is-current' : ''}
                            onMouseDown={event => event.preventDefault()}
                            onClick={() => {
                                setIsOpen(false);
                                if (choice.id !== playlist) onChange(choice.id);
                            }}>
                            <span className="lattice-playlist-copy">
                                <strong>{choice.label}</strong>
                                <small>{choice.hint}</small>
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
