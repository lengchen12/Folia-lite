import React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { isBravaisLibraryActive, useIsBravaisLibraryActive } from '../../../../library/app/bravaisLibraryActive';
import {
    LIBRARY_WALL_SEAM_BLUR_MAX,
    LIBRARY_WALL_SEAM_BLUR_MIN,
    LIBRARY_WALL_SEAM_OPACITY_MAX,
    LIBRARY_WALL_SEAM_OPACITY_MIN,
    useLibraryWallLookStore,
} from '../../../../stores/useLibraryWallLookStore';
import {
    LIBRARY_WALL_LOOKS,
    LIBRARY_WALL_WINDOW_COUNTS,
    libraryWallWindowSharePercent,
    type LibraryWallLook,
} from '../../../../utils/libraryWallLook';
import {
    LIBRARY_WALL_SEAM_STYLE_LABEL_KEYS,
    LIBRARY_WALL_SEAM_STYLE_LOOKS,
    LIBRARY_WALL_SEAM_STYLES,
    type LibraryWallSeamStyle,
} from '../../../../utils/libraryWallSeamStyle';
import { LIBRARY_WALL_SEAM_DIRECTIONS, LIBRARY_WALL_SEAM_DIRECTION_TEXT } from '../../../../utils/libraryWallSeamDirection';
import { Group, PictureChoice, Reveal, Row, Segmented, Slider, Toggle, option, type SettingsGroupDef } from '../kit';

// src/components/modal/settings/pages/BravaisWallGroup.tsx
// The two cards the 主页视图 page draws for the bravais library UI: the wall itself and its
// navigation bar. The wall card answers how much of the wall lets the visualizer through (and, when
// partly, how many windows a block has), the collections' stack edges, whether the home wall is only
// ever the finite, non-repeating shape, and whether the picture behind the wall has lyrics and blur.
// The navigation bar card owns the seam's direction, its material (always clear, or one of eight
// solid presets; the two exclude each other) and how solid the clear one is.
// Both cards are drawn only while bravais is the library UI in effect, the same test the command
// palette asks (isBravaisLibraryActive): under any other UI these settings do nothing.
// The look, the window count and the finite home wall are not in the config export
// (useLibraryWallLookStore says why); the rest are (pages/storage/visualConfigTransfer).

export const BRAVAIS_WALL: SettingsGroupDef = { id: 'bravaisSettings',
    titleKey: 'options.bravaisSettings', available: isBravaisLibraryActive };

export const BRAVAIS_NAV: SettingsGroupDef = { id: 'navigationBar',
    titleKey: 'options.navigationBar', available: isBravaisLibraryActive };

const WALL = {
    look: option(BRAVAIS_WALL, 'libraryWallLook', 'options.libraryWallLook'),
    windows: option(BRAVAIS_WALL, 'libraryWallWindows', 'options.libraryWallWindows'),
    homeFinite: option(BRAVAIS_WALL, 'bravaisHomeFinite', 'options.bravaisHomeFinite'),
    stackEdges: option(BRAVAIS_WALL, 'bravaisStackEdges', 'options.bravaisStackEdges'),
    backdropLyrics: option(BRAVAIS_WALL, 'bravaisBackdropLyrics', 'options.bravaisBackdropLyrics'),
    backdropBlur: option(BRAVAIS_WALL, 'bravaisBackdropBlur', 'options.bravaisBackdropBlur'),
    backdropBlurPx: option(BRAVAIS_WALL, 'bravaisBackdropBlurPx', 'options.bravaisBackdropBlurPx'),
};

const NAV = {
    seamDirection: option(BRAVAIS_NAV, 'bravaisSeamDirection', 'options.bravaisSeamDirection'),
    seamClear: option(BRAVAIS_NAV, 'bravaisSeamClear', 'options.bravaisSeamClear'),
    seamOpacity: option(BRAVAIS_NAV, 'bravaisSeamOpacity', 'options.bravaisSeamOpacity'),
    seamStyle: option(BRAVAIS_NAV, 'bravaisSeamStyle', 'options.bravaisSeamStyle'),
};

export const BRAVAIS_WALL_OPTIONS = Object.values(WALL);
export const BRAVAIS_NAV_OPTIONS = Object.values(NAV);

const LOOK_KEYS: Record<LibraryWallLook, { label: string; description: string }> = {
    solid: { label: 'options.libraryWallLookSolid', description: 'options.libraryWallLookSolidDesc' },
    partial: { label: 'options.libraryWallLookPartial', description: 'options.libraryWallLookPartialDesc' },
    clear: { label: 'options.libraryWallLookClear', description: 'options.libraryWallLookClearDesc' },
};

/** A seam preset as the wall draws it: its paper, and a glyph in its ink. */
const SeamSwatch: React.FC<{ style: LibraryWallSeamStyle; glyph: string }> = ({ style, glyph }) => {
    const look = LIBRARY_WALL_SEAM_STYLE_LOOKS[style];
    return (
        <span
            className="flex h-full w-full items-center justify-center text-base font-extrabold"
            style={{ background: look.surface, color: look.ink ?? 'var(--st-t1)' }}
        >
            {glyph}
        </span>
    );
};

const useWallSettings = () => useLibraryWallLookStore(useShallow(state => ({
    look: state.look,
    windowsPerBlock: state.windowsPerBlock,
    homeFinite: state.homeFinite,
    stackEdges: state.collectionStackEdges,
    seamClear: state.seamClear,
    seamStyle: state.seamStyle,
    backdropLyrics: state.backdropLyrics,
    backdropBlur: state.backdropBlur,
    seamDirection: state.seamDirection,
    seamOpacity: state.seamOpacity,
    seamBlurPx: state.seamBlurPx,
    setLook: state.setLook,
    setWindowsPerBlock: state.setWindowsPerBlock,
    setHomeFinite: state.setHomeFinite,
    setStackEdges: state.setCollectionStackEdges,
    setSeamClear: state.setSeamClear,
    setSeamStyle: state.setSeamStyle,
    setBackdropLyrics: state.setBackdropLyrics,
    setBackdropBlur: state.setBackdropBlur,
    setSeamDirection: state.setSeamDirection,
    setSeamOpacity: state.setSeamOpacity,
    setSeamBlurPx: state.setSeamBlurPx,
})));

// Both cards fold their rows into the page's own groups, so the group shell may be skipped.
export const BravaisWallGroup: React.FC<{ bare?: boolean }> = ({ bare = false }) => {
    const { t } = useTranslation();
    const isBravaisActive = useIsBravaisLibraryActive();
    const wall = useWallSettings();

    if (!isBravaisActive) return null;

    const Shell: React.ElementType = bare ? React.Fragment : Group;

    return (
        <Shell {...(bare ? {} : { def: BRAVAIS_WALL })}>
            <Row option={WALL.look} hint={t(LOOK_KEYS[wall.look].description)} note={t('options.libraryWallLookDesc')}>
                <Segmented
                    value={wall.look}
                    options={LIBRARY_WALL_LOOKS.map(look => ({ value: look, label: t(LOOK_KEYS[look].label) }))}
                    onChange={wall.setLook}
                />
            </Row>
            {/* Windows exist only on a partly clear wall. */}
            <Reveal when={wall.look === 'partial'}>
                <Row
                    sub
                    option={WALL.windows}
                    hint={t('options.libraryWallWindowsOption', { count: wall.windowsPerBlock, percent: libraryWallWindowSharePercent(wall.windowsPerBlock) })}
                    note={t('options.libraryWallWindowsDesc')}
                >
                    <Segmented
                        value={String(wall.windowsPerBlock)}
                        options={LIBRARY_WALL_WINDOW_COUNTS.map(count => ({ value: String(count), label: String(count) }))}
                        onChange={count => wall.setWindowsPerBlock(Number(count))}
                    />
                </Row>
            </Reveal>
            <Row option={WALL.homeFinite} note={t('options.bravaisHomeFiniteDesc')}>
                <Toggle checked={wall.homeFinite} onChange={wall.setHomeFinite} />
            </Row>
            <Row option={WALL.stackEdges} note={t('options.bravaisStackEdgesDesc')}>
                <Toggle checked={wall.stackEdges} onChange={wall.setStackEdges} />
            </Row>
            <Row option={WALL.backdropLyrics} note={t('options.bravaisBackdropLyricsDesc')}>
                <Toggle checked={wall.backdropLyrics} onChange={wall.setBackdropLyrics} />
            </Row>
            <Row option={WALL.backdropBlur} note={t('options.bravaisBackdropBlurDesc')}>
                <Toggle checked={wall.backdropBlur} onChange={wall.setBackdropBlur} />
            </Row>
            <Reveal when={wall.backdropBlur}>
                <Row sub option={WALL.backdropBlurPx} note={t('options.bravaisBackdropBlurPxDesc')}>
                    <Slider
                        stacked
                        value={wall.seamBlurPx}
                        min={LIBRARY_WALL_SEAM_BLUR_MIN}
                        max={LIBRARY_WALL_SEAM_BLUR_MAX}
                        step={1}
                        format={value => `${value}px`}
                        marks={[
                            { value: LIBRARY_WALL_SEAM_BLUR_MIN, label: t('options.bravaisBackdropBlurPxSoft') },
                            { value: 18 },
                            { value: LIBRARY_WALL_SEAM_BLUR_MAX, label: t('options.bravaisBackdropBlurPxHard') },
                        ]}
                        onChange={wall.setSeamBlurPx}
                    />
                </Row>
            </Reveal>
        </Shell>
    );
};

export const BravaisNavGroup: React.FC<{ bare?: boolean }> = ({ bare = false }) => {
    const { t } = useTranslation();
    const isBravaisActive = useIsBravaisLibraryActive();
    const wall = useWallSettings();

    if (!isBravaisActive) return null;

    const glyph = t('options.bravaisSeamSwatchGlyph');
    const Shell: React.ElementType = bare ? React.Fragment : Group;

    return (
        <Shell {...(bare ? {} : { def: BRAVAIS_NAV })}>
            <Row option={NAV.seamDirection} hint={t(LIBRARY_WALL_SEAM_DIRECTION_TEXT[wall.seamDirection].description)} note={t('options.bravaisSeamDirectionDesc')}>
                <Segmented
                    value={wall.seamDirection}
                    options={LIBRARY_WALL_SEAM_DIRECTIONS.map(direction => ({ value: direction, label: t(LIBRARY_WALL_SEAM_DIRECTION_TEXT[direction].label) }))}
                    onChange={wall.setSeamDirection}
                />
            </Row>
            <Row option={NAV.seamClear} note={t('options.bravaisSeamClearDesc')}>
                <Toggle checked={wall.seamClear} onChange={wall.setSeamClear} />
            </Row>
            {/* 透明度只对透明档有意义：关掉「始终透明」时导航栏是实色纸，这条滑杆不生效。 */}
            <Reveal when={wall.seamClear}>
                <Row sub option={NAV.seamOpacity} note={t('options.bravaisSeamOpacityDesc')}>
                    <Slider
                        stacked
                        value={wall.seamOpacity}
                        min={LIBRARY_WALL_SEAM_OPACITY_MIN}
                        max={LIBRARY_WALL_SEAM_OPACITY_MAX}
                        step={2}
                        format={value => `${value}%`}
                        marks={[
                            { value: LIBRARY_WALL_SEAM_OPACITY_MIN, label: t('options.bravaisSeamOpacityThin') },
                            { value: 58 },
                            { value: 80 },
                            { value: LIBRARY_WALL_SEAM_OPACITY_MAX, label: t('options.bravaisSeamOpacityThick') },
                        ]}
                        onChange={wall.setSeamOpacity}
                    />
                </Row>
            </Reveal>
            {/* A clear seam draws no paper: the presets keep their value and wait until it is off. */}
            <Row
                option={NAV.seamStyle}
                hint={wall.seamClear ? t('options.bravaisSeamStyleDisabled') : undefined}
                note={t('options.bravaisSeamStyleDesc')}
            >
                <PictureChoice
                    value={wall.seamStyle}
                    options={LIBRARY_WALL_SEAM_STYLES.map(style => ({
                        value: style,
                        label: t(LIBRARY_WALL_SEAM_STYLE_LABEL_KEYS[style]),
                        picture: <SeamSwatch style={style} glyph={glyph} />,
                    }))}
                    onChange={wall.setSeamStyle}
                    disabled={wall.seamClear}
                />
            </Row>
        </Shell>
    );
};

export default BravaisWallGroup;
