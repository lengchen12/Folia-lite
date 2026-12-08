import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useIsBravaisLibraryActive } from '../../../../library/app/bravaisLibraryActive';
import {
    HEX_CARD_MIN_OPACITY_BOUNDS,
    HEX_CARD_MIN_OPACITY_DEFAULT,
    HEX_CARD_MIN_SCALE_BOUNDS,
    HEX_CARD_MIN_SCALE_DEFAULT,
} from '../../../../utils/hexCardFalloff';
import { chooseLibrarySuite, listLibrarySuiteOptions, useActiveLibrarySuiteId } from '../../../../library/app/librarySuiteChoice';
import { isGridLibraryActive, useIsGridLibraryActive } from '../../../../library/app/gridLibraryActive';
import { hasLibrarySuiteChoice } from '../../../../library/registry';
import { useGridViewSettingsStore } from '../../../../stores/useGridViewSettingsStore';
import { useHomeLayoutSettingsStore } from '../../../../stores/useHomeLayoutSettingsStore';
import { STARTUP_PAGES, useStartupPageStore, type StartupPage } from '../../../../stores/useStartupPageStore';
import { Button, Group, Reveal, Row, Segmented, Select, Slider, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { BravaisNavGroup, BravaisWallGroup, BRAVAIS_NAV_OPTIONS, BRAVAIS_WALL_OPTIONS } from './BravaisWallGroup';
import { GridCardsPreview } from './pictures';

// src/components/modal/settings/pages/HomePage.tsx
// The 主页视图 page, in two cards: 卡片墙 answers how the wall is drawn — which library UI is in
// effect (only where the build has more than one), the wall's own material and the picture behind
// it, which smart playlist the page opens on, and — while the grid is the one in effect — how its
// cards fade out and how a playlist or album opens into it. 导航栏 answers the seam: its direction,
// its material and how solid the clear one is.
//
// The wall and navigation rows live in BravaisWallGroup; their group defs only exist for the
// options they declare (commands and the settings search land on those ids).

const STARTUP: SettingsGroupDef = { id: 'startupSettings',
    titleKey: 'options.settingsHeadingStartup' };

const CARDS: SettingsGroupDef = { id: 'libraryWall',
    titleKey: 'options.bravaisSettings' };

const NAV: SettingsGroupDef = { id: 'navigationBar',
    titleKey: 'options.navigationBar' };

const GRID_ONLY = { available: isGridLibraryActive };

const O = {
    suite: option(CARDS, 'librarySuiteChoice', 'options.librarySuite', { available: hasLibrarySuiteChoice }),
    startupPage: option(STARTUP, 'startupPage', 'options.startupPage'),
    rememberPosition: option(CARDS, 'rememberHomeCardPosition', 'options.rememberHomeCardPosition', GRID_ONLY),
    fullBleedCover: option(CARDS, 'gridViewFullBleedCover', 'options.gridViewFullBleedCover', GRID_ONLY),
    squareCard: option(CARDS, 'gridViewSquareCard', 'options.gridViewSquareCard', GRID_ONLY),
    minCardScale: option(CARDS, 'gridViewMinCardScale', 'options.gridViewMinCardScale', GRID_ONLY),
    minCardOpacity: option(CARDS, 'gridViewMinCardOpacity', 'options.gridViewMinCardOpacity', GRID_ONLY),
};

export const OPTIONS: SettingsOptionDef[] = [...Object.values(O), ...BRAVAIS_WALL_OPTIONS, ...BRAVAIS_NAV_OPTIONS];

const STARTUP_LABEL_KEYS: Record<StartupPage, string> = {
    folders: 'options.startupPageFolders',
    albums: 'options.startupPageAlbums',
    artists: 'options.startupPageArtists',
    playlists: 'options.startupPagePlaylists',
    history: 'options.startupPageHistory',
    explore: 'options.startupPageExplore',
    queue: 'options.startupPageQueue',
};

const percent = (value: number) => `${Math.round(value * 100)}%`;

const HomePage: React.FC = () => {
    const { t } = useTranslation();
    const activeSuiteId = useActiveLibrarySuiteId();
    const isGridActive = useIsGridLibraryActive();
    const isBravaisActive = useIsBravaisLibraryActive();
    const home = useHomeLayoutSettingsStore(useShallow(state => ({
        rememberPosition: state.rememberHomeCardPosition,
        setRememberPosition: state.handleToggleRememberHomeCardPosition,
    })));
    const startup = useStartupPageStore(useShallow(state => ({
        startupPage: state.startupPage,
        setStartupPage: state.handleSetStartupPage,
    })));
    const grid = useGridViewSettingsStore(useShallow(state => ({
        fullBleedCover: state.gridViewFullBleedCover,
        squareCards: state.gridViewSquareCards,
        minCardScale: state.gridViewMinCardScale,
        minCardOpacity: state.gridViewMinCardOpacity,
        setFullBleedCover: state.handleToggleGridViewFullBleedCover,
        setSquareCards: state.handleToggleGridViewSquareCards,
        setMinCardScale: state.handleSetGridViewMinCardScale,
        setMinCardOpacity: state.handleSetGridViewMinCardOpacity,
        resetFalloff: state.resetGridViewCardFalloff,
    })));
    const isDefaultFalloff = grid.minCardScale === HEX_CARD_MIN_SCALE_DEFAULT && grid.minCardOpacity === HEX_CARD_MIN_OPACITY_DEFAULT;

    return (
        <>
            <Group def={STARTUP}>
                <Row option={O.startupPage} note={t('options.startupPageDesc')}>
                    <Select<StartupPage>
                        name={t('options.startupPage')}
                        value={startup.startupPage}
                        options={STARTUP_PAGES.map(page => ({ value: page, label: t(STARTUP_LABEL_KEYS[page]) }))}
                        onChange={startup.setStartupPage}
                    />
                </Row>
            </Group>

            <Group
                def={CARDS}
                action={isGridActive ? (
                    <Button variant="quiet" icon={RotateCcw} onClick={grid.resetFalloff} disabled={isDefaultFalloff}>
                        {t('options.gridViewCardFalloffReset')}
                    </Button>
                ) : undefined}
                preview={isGridActive ? (
                    <GridCardsPreview
                        minScale={grid.minCardScale}
                        minOpacity={grid.minCardOpacity}
                        fullBleedCover={grid.fullBleedCover}
                        squareCards={grid.squareCards}
                    />
                ) : undefined}
            >
                {hasLibrarySuiteChoice() && (
                    <Row option={O.suite} note={t('options.librarySuiteDesc')}>
                        <Segmented
                            value={activeSuiteId}
                            options={listLibrarySuiteOptions().map(suite => ({ value: suite.id, label: t(suite.labelKey) }))}
                            onChange={chooseLibrarySuite}
                        />
                    </Row>
                )}

                <BravaisWallGroup bare />

                {isGridActive && (
                    <Row option={O.rememberPosition} note={t('options.rememberHomeCardPositionDesc')}>
                        <Toggle checked={home.rememberPosition} onChange={home.setRememberPosition} />
                    </Row>
                )}
                {isGridActive && (
                    <Row option={O.fullBleedCover} hint={t('options.gridViewFullBleedCoverHint')} note={t('options.gridViewFullBleedCoverDesc')}>
                        <Toggle checked={grid.fullBleedCover} onChange={grid.setFullBleedCover} />
                    </Row>
                )}
                {/* Squaring only means anything once the artwork owns the whole card. */}
                {isGridActive && (
                    <Reveal when={grid.fullBleedCover}>
                        <Row sub option={O.squareCard} hint={t('options.gridViewSquareCardHint')} note={t('options.gridViewSquareCardDesc')}>
                            <Toggle checked={grid.squareCards} onChange={grid.setSquareCards} />
                        </Row>
                    </Reveal>
                )}
                {isGridActive && (
                    <Row option={O.minCardScale} hint={t('options.gridViewMinCardScaleHint')} note={t('options.gridViewMinCardScaleDesc')}>
                        <Slider
                            value={grid.minCardScale}
                            min={HEX_CARD_MIN_SCALE_BOUNDS.min}
                            max={HEX_CARD_MIN_SCALE_BOUNDS.max}
                            step={0.01}
                            onChange={grid.setMinCardScale}
                            format={percent}
                        />
                    </Row>
                )}
                {isGridActive && (
                    <Row option={O.minCardOpacity} hint={t('options.gridViewMinCardOpacityHint')} note={t('options.gridViewMinCardOpacityDesc')}>
                        <Slider
                            value={grid.minCardOpacity}
                            min={HEX_CARD_MIN_OPACITY_BOUNDS.min}
                            max={HEX_CARD_MIN_OPACITY_BOUNDS.max}
                            step={0.01}
                            onChange={grid.setMinCardOpacity}
                            format={percent}
                        />
                    </Row>
                )}
            </Group>

            {/* The navigation bar only exists on the bravais wall: the card would be empty otherwise. */}
            {isBravaisActive && (
                <Group def={NAV}>
                    <BravaisNavGroup bare />
                </Group>
            )}
        </>
    );
};

export default HomePage;
