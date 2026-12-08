import { useEffect, useState } from 'react';
import { useHistoryBoardSettingsStore } from '../../../../stores/useHistoryBoardSettingsStore';
import { loadHistoryBoard } from '../../../../services/history/historyBoardLoader';
import type { HistoryBoardSnapshot } from '../../../../services/history/historyBoard';

// src/library/suites/bravais/history/useHistoryBoard.ts
// 看板墙的取数 hook：窗口变了就重读，卸载后不再写状态。
//
// 读一次库要几十毫秒（按天表 + 明细 + 计数 + 归属），所以只看窗口变化与挂载，
// 不跟随任何逐帧信号——看板不是可视化。

export type HistoryBoardState = {
    loading: boolean;
    snapshot: HistoryBoardSnapshot | null;
};

export const useHistoryBoard = (): HistoryBoardState => {
    const days = useHistoryBoardSettingsStore(state => state.days);
    const [state, setState] = useState<HistoryBoardState>({ loading: true, snapshot: null });

    useEffect(() => {
        let cancelled = false;
        setState(previous => ({ loading: true, snapshot: previous.snapshot }));
        void loadHistoryBoard({ days })
            .then(snapshot => {
                if (!cancelled) setState({ loading: false, snapshot });
            })
            .catch((error: unknown) => {
                console.error('[History] the board could not be read:', error);
                if (!cancelled) setState({ loading: false, snapshot: null });
            });
        return () => {
            cancelled = true;
        };
    }, [days]);

    return state;
};
