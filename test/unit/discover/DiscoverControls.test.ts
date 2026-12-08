// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DiscoverControls from '@/components/app/lattice/DiscoverControls';

// test/unit/discover/DiscoverControls.test.ts
// The smart playlist page's own controls: the two buttons (what they say, when they refuse a press).
// Which playlist the page is showing is not asked here any more — that is the pill
// (SmartPlaylistPicker), so there are no chips to mark or switch.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LABELS = { reroll: 'Another batch', playBatch: 'Play this batch' };

let container: HTMLDivElement;
let root: Root;

const mount = (props: Partial<Parameters<typeof DiscoverControls>[0]>) => act(() => root.render(createElement(DiscoverControls, {
    canReroll: true,
    hasBatch: true,
    labels: LABELS,
    onReroll: vi.fn(),
    onPlayBatch: vi.fn(),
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
    it('stands both actions, with their labels', () => {
        mount({});

        expect(buttonOf(LABELS.reroll).getAttribute('aria-disabled')).toBe('false');
        expect(buttonOf(LABELS.playBatch).getAttribute('aria-disabled')).toBe('false');
    });

    it('hands a press to the action it stands for', () => {
        const onReroll = vi.fn();
        const onPlayBatch = vi.fn();
        mount({ onReroll, onPlayBatch });

        press(LABELS.reroll);
        expect(onReroll).toHaveBeenCalledTimes(1);
        expect(onPlayBatch).not.toHaveBeenCalled();

        press(LABELS.playBatch);
        expect(onPlayBatch).toHaveBeenCalledTimes(1);
    });

    it('takes no press while the action it stands for is unavailable', () => {
        const onReroll = vi.fn();
        const onPlayBatch = vi.fn();
        mount({ canReroll: false, hasBatch: false, onReroll, onPlayBatch });

        expect(buttonOf(LABELS.reroll).getAttribute('aria-disabled')).toBe('true');
        expect(buttonOf(LABELS.playBatch).getAttribute('aria-disabled')).toBe('true');
        press(LABELS.reroll);
        press(LABELS.playBatch);
        expect(onReroll).not.toHaveBeenCalled();
        expect(onPlayBatch).not.toHaveBeenCalled();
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
