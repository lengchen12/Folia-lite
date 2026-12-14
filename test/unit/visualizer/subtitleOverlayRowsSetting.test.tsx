// @vitest-environment jsdom
// 字幕行数 + 三个每行选择是同一张卡片里的四行兄弟：各自只缩进一级，外面不再套一层 Row
//（那一层曾经让这四行比其他行多缩进 40px）。
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SubtitleOverlayRowsSetting from '../../../src/components/visualizer/window/SubtitleOverlayRowsSetting';
import { DEFAULT_SUBTITLE_OVERLAY_LAYOUT, withSubtitleOverlayRowCount } from '../../../src/utils/lyrics/subtitleOverlayLayout';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: '3rdParty', init: () => {} },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
});

const renderRows = async () => {
    await act(async () => {
        root.render(
            <SubtitleOverlayRowsSetting
                t={(key) => key}
                layout={withSubtitleOverlayRowCount(DEFAULT_SUBTITLE_OVERLAY_LAYOUT, 3)}
            />,
        );
    });
};

describe('SubtitleOverlayRowsSetting', () => {
    it('renders the row count and the three per-row picks as four sibling rows', async () => {
        await renderRows();

        const rows = Array.from(container.querySelectorAll('.st-row'));
        expect(rows).toHaveLength(4);
        for (const row of rows) {
            expect(row.getAttribute('data-sub')).toBe('true');
        }
    });

    it('does not wrap them in a row of its own', async () => {
        await renderRows();

        const rows = Array.from(container.querySelectorAll('.st-row'));
        const nested = rows.filter((row) => rows.some((other) => other !== row && other.contains(row)));
        expect(nested).toHaveLength(0);
    });
});
