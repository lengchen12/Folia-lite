// @vitest-environment jsdom
// src/components/app/dialogs/StatusToast 的骨架：图标砖的色调、关闭按钮的出现与消失、推进关闭会清掉这条提示。
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusToast } from '../../../../src/components/app/dialogs/StatusToast';
import type { AppStatusToast } from '../../../../src/components/app/dialogs/buildAppDialogsModel';
import { setStatusMessage, useStatusMessageStore } from '../../../../src/stores/useStatusMessageStore';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../src/components/glass/useGlassSurface', () => ({
    useGlassSurface: () => ({ on: false, style: undefined }),
}));
vi.mock('../../../../src/hooks/usePlayerOverlayLayout', () => ({
    usePlayerOverlayObstacle: () => ({ ref: () => {}, invalidate: () => {} }),
}));
vi.mock('../../../../src/hooks/useReducedMotionFor', () => ({ useReducedMotionFor: () => false }));
vi.mock('../../../../src/components/shared/LoadingBars', () => ({
    LoadingBars: ({ status }: { status: string }) => <span data-testid="bars" data-status={status} />,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toast = (patch: Partial<AppStatusToast>): AppStatusToast => ({
    type: 'info',
    text: '已保存',
    isDaylight: false,
    toastKey: 'k1',
    ...patch,
});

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
    useStatusMessageStore.setState({ message: null, held: false });
});

const render = (value: AppStatusToast) => act(() => root.render(<StatusToast toast={value} />));

describe('StatusToast', () => {
    it('把错误标成红砖，普通提示留在主题色', () => {
        render(toast({ type: 'error' }));
        expect(container.querySelector('.status-toast')?.getAttribute('data-tone')).toBe('error');
        act(() => root.render(<StatusToast key="b" toast={toast({ text: '好了' })} />));
        expect(container.querySelector('.status-toast')?.getAttribute('data-tone')).toBe('info');
    });

    it('一次性提示有关闭按钮，常驻与加载中不给', () => {
        render(toast({}));
        expect(container.querySelector('.status-toast-close')).not.toBeNull();
        act(() => root.render(<StatusToast key="b" toast={toast({ text: '常驻', persistent: true })} />));
        expect(container.querySelector('.status-toast-close')).toBeNull();
        act(() => root.render(<StatusToast key="c" toast={toast({ text: '载入', activity: 'loading' })} />));
        expect(container.querySelector('.status-toast-close')).toBeNull();
    });

    it('点关闭把这条提示清掉', () => {
        setStatusMessage(toast({}));
        render(toast({}));
        const close = container.querySelector<HTMLButtonElement>('.status-toast-close');
        expect(close).not.toBeNull();
        act(() => { close?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(useStatusMessageStore.getState().message).toBeNull();
    });

    it('第二行只在有省略的引文或有倒计时时才有', () => {
        render(toast({}));
        expect(container.querySelector('.status-toast-more')).toBeNull();
        act(() => root.render(<StatusToast key="b" toast={toast({ countdown: { text: '5 秒后跳到下一首', seconds: 5, totalMs: 5000 } })} />));
        expect(container.querySelector('.status-toast-more')).not.toBeNull();
    });
});
