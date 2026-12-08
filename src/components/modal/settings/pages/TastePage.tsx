import type React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { HISTORY_WINDOW_DAYS_OPTIONS } from '../../../../services/history/historyWindow';
import { isSmartPlaylistId, SMART_PLAYLISTS } from '../../../../services/discover/smartPlaylists';
import { useAffinitySettingsStore } from '../../../../stores/useAffinitySettingsStore';
import { useHistoryBoardSettingsStore } from '../../../../stores/useHistoryBoardSettingsStore';
import { useSmartPlaylistSettingsStore } from '../../../../stores/useSmartPlaylistSettingsStore';
import { Group, Row, Segmented, Select, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/TastePage.tsx
// 收听偏好: how the app reads your listening. Four cards, each one question: the taste model itself,
// the machine queues the home page draws when it starts, the discover page's own mode, and how far
// back the history board looks. None of them changes what plays right now.

const TASTE: SettingsGroupDef = {
    id: 'tasteSettings',
    titleKey: 'options.settingsHeadingTaste',
};
const QUEUE: SettingsGroupDef = {
    id: 'homeQueueSettings',
    titleKey: 'options.settingsHeadingHomeQueue',
};
const DISCOVER: SettingsGroupDef = {
    id: 'discoverModeSettings',
    titleKey: 'options.settingsHeadingDiscoverMode',
};
const BOARD: SettingsGroupDef = {
    id: 'historyBoardSettings',
    titleKey: 'options.settingsHeadingHistoryBoard',
};

const O = {
    tasteEnabled: option(TASTE, 'tasteEnabled', 'options.tasteEnabled'),
    tasteHalfLife: option(TASTE, 'tasteHalfLife', 'options.tasteHalfLife'),
    // These two decide how a machine queue is drawn (熟悉 / 陌生 / 随机), not how the model scores.
    tasteExploration: option(QUEUE, 'tasteExploration', 'options.tasteExploration'),
    tasteBasis: option(QUEUE, 'tasteBasis', 'options.tasteBasis'),
    // The discover page: which playlist the wall opens on, and whether 今日推荐 writes a review.
    smartPlaylistDefault: option(DISCOVER, 'smartPlaylistDefault', 'options.smartPlaylistDefault'),
    todayReview: option(DISCOVER, 'todayReview', 'options.todayReviewEnabled'),
    yearReviewAi: option(DISCOVER, 'yearReviewAi', 'options.yearReviewAi'),
    // The listening board reads one window; it is a listening preference, so it lives on this page.
    boardWindow: option(BOARD, 'historyWindowDays', 'historyBoard.windowLabel'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const TastePage: React.FC = () => {
    const { t } = useTranslation();
    const board = useHistoryBoardSettingsStore(useShallow(state => ({
        days: state.days,
        setDays: state.setDays,
    })));
    const smart = useSmartPlaylistSettingsStore(useShallow(state => ({
        smartPlaylistDefault: state.smartPlaylistDefault,
        todayReviewEnabled: state.todayReviewEnabled,
        yearReviewAiEnabled: state.yearReviewAiEnabled,
        setDefault: state.handleSetSmartPlaylistDefault,
        setTodayReviewEnabled: state.handleSetTodayReviewEnabled,
        setYearReviewAiEnabled: state.handleSetYearReviewAiEnabled,
    })));
    const taste = useAffinitySettingsStore(useShallow(state => ({
        enabled: state.enabled,
        halfLifeDays: state.halfLifeDays,
        exploration: state.exploration,
        tasteBasis: state.tasteBasis,
        setEnabled: state.handleToggleEnabled,
        setHalfLifeDays: state.handleSetHalfLifeDays,
        setExploration: state.handleSetExploration,
        setTasteBasis: state.handleSetTasteBasis,
    })));

    return (
        <>
            <Group def={TASTE}>
                <Row notice={t('options.tasteNote')} />
                <Row option={O.tasteEnabled} hint={t('options.tasteEnabledDesc')}>
                    <Toggle checked={taste.enabled} onChange={taste.setEnabled} />
                </Row>
                <Row option={O.tasteHalfLife} hint={t('options.tasteHalfLifeDesc')}>
                    <Segmented
                        value={String(taste.halfLifeDays)}
                        options={[7, 14, 30].map(days => ({
                            value: String(days),
                            label: t('options.tasteHalfLifeOption', { days }),
                        }))}
                        onChange={value => taste.setHalfLifeDays(Number(value))}
                    />
                </Row>
            </Group>

            <Group def={QUEUE}>
                <Row notice={t('options.homeQueueNote')} />
                <Row option={O.tasteExploration} hint={t('options.tasteExplorationDesc')}>
                    <Segmented
                        value={String(taste.exploration)}
                        options={[0.05, 0.15, 0.3].map(share => ({
                            value: String(share),
                            label: `${Math.round(share * 100)}%`,
                        }))}
                        onChange={value => taste.setExploration(Number(value))}
                    />
                </Row>
                <Row option={O.tasteBasis} hint={t('options.tasteBasisDesc')}>
                    <Segmented
                        value={String(taste.tasteBasis)}
                        options={[
                            { value: '30', label: t('options.tasteBasisRecent') },
                            { value: '50', label: t('options.tasteBasisBalanced') },
                            { value: '70', label: t('options.tasteBasisHistory') },
                        ]}
                        onChange={value => taste.setTasteBasis(Number(value))}
                    />
                </Row>
            </Group>

            <Group def={DISCOVER}>
                <Row notice={t('options.discoverModeNote')} />
                <Row option={O.smartPlaylistDefault} note={t('options.smartPlaylistDefaultDesc')}>
                    <Select
                        name={t('options.smartPlaylistDefault')}
                        value={smart.smartPlaylistDefault}
                        options={SMART_PLAYLISTS.map(playlist => ({ value: playlist.id, label: t(playlist.titleKey) }))}
                        onChange={value => {
                            if (isSmartPlaylistId(value)) smart.setDefault(value);
                        }}
                    />
                </Row>
                <Row option={O.todayReview} note={t('options.todayReviewEnabledDesc')}>
                    <Toggle
                        checked={smart.todayReviewEnabled}
                        onChange={value => smart.setTodayReviewEnabled(value)}
                    />
                </Row>
                <Row option={O.yearReviewAi} note={t('options.yearReviewAiDesc')}>
                    <Toggle
                        checked={smart.yearReviewAiEnabled}
                        onChange={value => smart.setYearReviewAiEnabled(value)}
                    />
                </Row>
            </Group>

            <Group def={BOARD}>
                <Row option={O.boardWindow} note={t('historyBoard.windowNote')}>
                    <Segmented
                        value={String(board.days)}
                        options={HISTORY_WINDOW_DAYS_OPTIONS.map(days => ({
                            value: String(days),
                            label: t('historyBoard.windowDays', { days }),
                        }))}
                        onChange={next => board.setDays(Number(next) as typeof board.days)}
                    />
                </Row>
            </Group>
        </>
    );
};

export default TastePage;
