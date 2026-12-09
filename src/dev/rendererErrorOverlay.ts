// src/dev/rendererErrorOverlay.ts
// 临时诊断：把渲染层的未捕获错误直接画在页面上。
//
// 起因是「点历史记录 icon 就黑屏」：React 一旦在渲染里抛错，没有 error boundary 的树会整棵卸掉，
// 页面只剩底色 —— 看起来就是黑屏，而控制台里的那行错误很容易被滚过去。开发模式下把错误钉在页面上，
// 一眼就能看到是谁抛的。生产构建里这个模块什么都不做。

const shown = new Set<string>();
const STACK_ATTR = 'data-renderer-error-stack';

// 所有错误条挂同一个底部容器里：一条条的 bottom:0 会互相盖住，而这里往往同时有好几条。
const stack = (): HTMLElement => {
    const existing = document.querySelector<HTMLElement>(`[${STACK_ATTR}]`);
    if (existing) return existing;
    const host = document.createElement('div');
    host.setAttribute(STACK_ATTR, '');
    host.style.cssText = [
        'position:fixed',
        'left:0',
        'right:0',
        'bottom:0',
        'z-index:2147483647',
        'display:flex',
        'flex-direction:column',
        'gap:2px',
        // 它只是诊断文本，绝不能吃掉点击：否则一条 console.error 就能让整面墙点不动（e2e 踩过）。
        'pointer-events:none',
    ].join(';');
    document.body.appendChild(host);
    return host;
};

const paint = (title: string, detail: string) => {
    const message = `${title}: ${detail}`;
    if (shown.has(message)) return;
    shown.add(message);

    const bar = document.createElement('div');
    bar.setAttribute('data-renderer-error', '');
    bar.style.cssText = [
        'display:flex',
        'align-items:flex-start',
        'gap:8px',
        'padding:12px 12px 12px 16px',
        'background:rgba(120,12,24,.96)',
        'color:#fff',
        'font:12px/1.5 ui-monospace,Consolas,monospace',
        'pointer-events:none',
    ].join(';');

    const text = document.createElement('div');
    text.style.cssText = [
        'flex:1 1 auto',
        'min-width:0',
        'max-height:45vh',
        'overflow:auto',
        'white-space:pre-wrap',
    ].join(';');
    text.textContent = message;

    // 右下角的 ×：关掉这一条，并且这条消息不再重复弹。按钮自己收事件，条的其余部分继续让点击穿透。
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('data-renderer-error-close', '');
    close.setAttribute('aria-label', '关闭这条错误');
    close.title = '关闭（这条错误不再重复弹出）';
    close.textContent = '×';
    close.style.cssText = [
        'flex:0 0 auto',
        'pointer-events:auto',
        'cursor:pointer',
        'width:22px',
        'height:22px',
        'padding:0',
        'border:0',
        'border-radius:4px',
        'background:rgba(255,255,255,.16)',
        'color:#fff',
        'font:16px/22px ui-monospace,Consolas,monospace',
    ].join(';');
    const host = stack();
    close.addEventListener('click', () => {
        bar.remove();
        if (host.childElementCount === 0) host.remove();
    });

    bar.append(text, close);
    host.appendChild(bar);
};

export const installRendererErrorOverlay = (): void => {
    if (!import.meta.env.DEV) return;
    // 取数失败是 console.error 而不是抛错（比如看板读库失败），一并钉在页面上。
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
        originalError(...args);
        // React 的告警走同一个通道，那不是黑屏的原因，别让它盖住页面。
        const head = typeof args[0] === 'string' ? args[0] : '';
        if (head.startsWith('Warning:') || head.includes('Download the React DevTools')) return;
        paint('console.error', args.map(
            arg => (arg instanceof Error ? (arg.stack ?? arg.message) : String(arg)),
        ).join(' '));
    };
    window.addEventListener('error', event => {
        const error = event.error as Error | undefined;
        paint('渲染错误', error?.stack || event.message || event.type);
    });
    window.addEventListener('unhandledrejection', event => {
        const reason = event.reason as Error | string | undefined;
        paint('未处理的 Promise', (reason instanceof Error ? reason.stack : undefined) || String(reason));
    });
};
