// 只在打包产物里注入内容安全策略：dev 下 Vite 需要 inline/eval 与 HMR 的 websocket，
// 套上 CSP 只会把开发环境弄坏；打包后的页面是一份静态 HTML + 本地资源，才需要这条兜底。
//
// 为什么用 transformIndexHtml 而不是主进程的 onHeadersReceived：
// 主进程还要给壁纸窗口提供本地 http 响应，onHeadersReceived 会把同一条
// 策略一起套到那些响应上，改动面比这里大得多。
//
// 策略里每一处放行都有来源，删之前先看注释：
// - script-src 'unsafe-inline'：index.html 里有两段内联脚本（启动屏明暗、透明窗去遮罩）。
// - style-src 'unsafe-inline'：启动屏的整段内联样式。
// - img-src folia-cover:：封面走 electron 注册的自定义协议。
// - media-src blob:：音频是 blob URL；data: 保留给以内联 data URL 形式给出的媒体资源。
// - connect-src 127.0.0.1：主进程的歌词接口与 Stage 接口都只绑回环。
// - worker-src blob:：music-metadata 解析 worker 与可视化 worker 用 blob URL 起。
const CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: folia-cover:",
    "font-src 'self' data:",
    "media-src 'self' blob: data:",
    "connect-src 'self' blob: data: folia-cover: http://127.0.0.1:* ws://127.0.0.1:*",
    "worker-src 'self' blob: data:",
    "child-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
].join('; ');

export function buildCspPlugin() {
    return {
        name: 'folia-build-csp',
        apply: 'build',
        transformIndexHtml: {
            // 放在最后，保证 meta 落在 Vite 自己插完的标签之后、且不被打乱。
            order: 'post',
            handler: () => [
                {
                    tag: 'meta',
                    attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
                    injectTo: 'head-prepend',
                },
            ],
        },
    };
}

export { CSP };
