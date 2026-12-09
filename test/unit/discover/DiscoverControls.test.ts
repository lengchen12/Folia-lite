// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DiscoverControls from '@/components/app/lattice/DiscoverControls';

// test/unit/discover/DiscoverControls.test.ts
// The smart playlist page's own control, on top of the wall: 「换一批」.
// 「播放这批」 used to stand beside it; it is gone (each section of the wall carries its own
// 「播放这些歌」), so this file now pins the single button and the fact that it is all that is left.
// Which playlist the page is showing is not asked here — that is the pill (SmartPlaylistPicker).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LABELS = { reroll: 'Another batch' };

let container: HTMLDivElement;
let root: Root;

const mount = (props: Partial<Parameters<typeof DiscoverControls>[0]>) => act(() => root.render(createElement(DiscoverControls, {
    canReroll: true,
    labels: LABELS,
    onReroll: vi.fn(),
    ...props,
} as Parameters<typeof DiscoverControls>[0])));

const buttonOf = (label: string): HTMLButtonElement => {
    const button = container.querySelector(`button[aria-label="${label}"]`);
    if (!(button instanceof HTMLButtonElement)) throw new Error(`no button labelled ${label}`);
    return button;
};

const press = (label: string) => act(() => buttonOf(label).click());

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('DiscoverControls', () => {
    it('stands the reroll, and nothing else', () => {
        mount({});

        expect(buttonOf(LABELS.reroll).getAttribute('aria-disabled')).toBe('false');
        expect(container.querySelectorAll('button')).toHaveLength(1);
    });

    it('hands a press to the action it stands for', () => {
        const onReroll = vi.fn();
        mount({ onReroll });

        press(LABELS.reroll);
        expect(onReroll).toHaveBeenCalledTimes(1);
    });

    it('takes no press while the action it stands for is unavailable', () => {
        const onReroll = vi.fn();
        mount({ canReroll: false, onReroll });

        expect(buttonOf(LABELS.reroll).getAttribute('aria-disabled')).toBe('true');
        press(LABELS.reroll);
        expect(onReroll).not.toHaveBeenCalled();
    });

    it('keeps the focus on the wall when pressed with the mouse', () => {
        mount({});

        const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        buttonOf(LABELS.reroll).dispatchEvent(mouseDown);
        expect(mouseDown.defaultPrevented).toBe(true);
    });

    it('leaves the choice of playlist to the pill', () => {
        mount({});

        expect(container.querySelector('.lattice-modes')).toBeNull();
    });
});
