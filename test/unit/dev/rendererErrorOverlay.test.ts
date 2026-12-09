// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installRendererErrorOverlay } from '../../../src/dev/rendererErrorOverlay';

// test/unit/dev/rendererErrorOverlay.test.ts
// 红条是「开发模式下唯一能看见黑屏原因」的东西（见 src/dev/rendererErrorOverlay.ts 顶部注释），
// 所以它的两条性质要钉住：一条消息只画一次、右侧的 × 能把它关掉，而条的其余部分仍然让点击穿透。
// import.meta.env.DEV 在 vitest 里为 true（mode=test），装出来就是开发态的行为。

const bars = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[data-renderer-error]'));
const stack = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-renderer-error-stack]');

describe('rendererErrorOverlay', () => {
    let originalError: typeof console.error;

    beforeEach(() => {
        originalError = console.error;
        installRendererErrorOverlay();
    });

    afterEach(() => {
        console.error = originalError;
        document.body.innerHTML = '';
    });

    it('paints one bar per message, with the close button on the right', () => {
        console.error('boom');

        const [bar] = bars();
        expect(bar).toBeDefined();
        expect(bar?.textContent).toContain('console.error: boom');

        // 条自己让点击穿透（否则一条 console.error 就能让整面墙点不动），只有按钮收事件。
        expect(bar?.style.pointerEvents).toBe('none');
        const close = bar?.querySelector<HTMLButtonElement>('[data-renderer-error-close]');
        expect(close).toBeDefined();
        expect(close?.type).toBe('button');
        expect(close?.getAttribute('aria-label')).toBe('关闭这条错误');
        expect(close?.style.pointerEvents).toBe('auto');
        expect(bar?.lastElementChild).toBe(close);
    });

    it('closes the bar it belongs to, and takes the empty stack away', () => {
        console.error('first');
        console.error('second');
        expect(bars()).toHaveLength(2);

        bars()[0]?.querySelector<HTMLButtonElement>('[data-renderer-error-close]')?.click();
        expect(bars()).toHaveLength(1);
        expect(bars()[0]?.textContent).toContain('second');
        expect(stack()).not.toBeNull();

        bars()[0]?.querySelector<HTMLButtonElement>('[data-renderer-error-close]')?.click();
        expect(bars()).toHaveLength(0);
        expect(stack()).toBeNull();
    });

    it('keeps one message to one bar, even after it was closed', () => {
        console.error('same');
        console.error('same');
        expect(bars()).toHaveLength(1);

        bars()[0]?.querySelector<HTMLButtonElement>('[data-renderer-error-close]')?.click();
        console.error('same');
        expect(bars()).toHaveLength(0);
    });

    it('leaves React warnings alone and still catches uncaught errors', () => {
        console.error('Warning: each child in a list should have a unique key');
        console.error('Download the React DevTools for a better development experience');
        expect(bars()).toHaveLength(0);

        window.dispatchEvent(new ErrorEvent('error', { message: 'render failed' }));
        expect(bars()[0]?.textContent).toContain('渲染错误: render failed');
    });
});
