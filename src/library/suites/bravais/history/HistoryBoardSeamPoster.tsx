import { useCallback } from 'react';
import BoardPoster, { BoardPosterSkeleton } from './BoardPoster';
import { useHistoryBoard } from './useHistoryBoard';
import { useThemeSettingsStore } from '../../../../stores/useThemeSettingsStore';
import { useAppViewStore } from '../../../../stores/useAppViewStore';
import { openYearReview } from '../../../../stores/useYearReviewStore';

// src/library/suites/bravais/history/HistoryBoardSeamPoster.tsx
// 看板在缝上的那一面：取一次快照，交给 BoardPoster 画。
// 取数在 hook 里（窗口变了重读），这里只管「还没有数的时候画骨架」——
// 骨架和海报同尺寸，所以数落下来时不会跳一下。
//
// 热力图上点某一天：跳到播放面板的历史页签，并让那一页只看那一天。
// 「看哪一天」由 useAppViewStore 记着（切页或关面板时清掉），所以这里只发一个意图。
//
// 热力图底部那行「年度盘点」：开年度总结浮层。它自己会 claim 浮层，这里只发意图。

const HistoryBoardSeamPoster = () => {
    const { snapshot } = useHistoryBoard();
    const isDaylight = useThemeSettingsStore(state => state.isDaylight);

    const handleOpenDay = useCallback((day: number) => {
        useAppViewStore.getState().openHistoryDay(day);
    }, []);

    const handleOpenYearReview = useCallback(() => {
        openYearReview();
    }, []);

    if (!snapshot) return <BoardPosterSkeleton isDaylight={isDaylight} />;
    return (
        <BoardPoster
            snapshot={snapshot}
            isDaylight={isDaylight}
            onOpenDay={handleOpenDay}
            onOpenYearReview={handleOpenYearReview}
        />
    );
};

export default HistoryBoardSeamPoster;
