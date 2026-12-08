// src/dev/rendererErrorOverlay.ts
// 临时诊断：把渲染层的未捕获错误直接画在页面上。
//
// 起因是「点历史记录 icon 就黑屏」：React 一旦在渲染里抛错，没有 error boundary 的树会整棵卸掉，
// 页面只剩底色 —— 看起来就是黑屏，而控制台里的那行错误很容易被滚过去。开发模式下把错误钉在页面上，
// 一眼就能看到是谁抛的。生产构建里这个模块什么都不做。

const shown = new Set<string>();

const paint = (title: string, detail: string) => {
    const message = `${title}: ${detail}`;
    if (shown.has(message)) return;
    shown.add(message);
    const host = document.createElement('div');
    host.setAttribute('data-renderer-error', '');
    host.style.cssText = [
        'position:fixed',
        'left:0',
        'right:0',
        'bottom:0',
        'z-index:2147483647',
        'max-height:45vh',
        'overflow:auto',
        'padding:12px 16px',
        'background:rgba(120,12,24,.96)',
        'color:#fff',
        'font:12px/1.5 ui-monospace,Consolas,monospace',
        'white-space:pre-wrap',
        // 它只是诊断文本，绝不能吃掉点击：否则一条 console.error 就能让整面墙点不动（e2e 踩过）。
        'pointer-events:none',
    ].join(';');
    host.textContent = message;
    document.body.appendChild(host);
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
