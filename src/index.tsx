import { Buffer } from 'buffer';
import { installGlobalVisualizerFrameRateLimiter } from './utils/frameRateLimiter';
import { installConsoleLogCapture } from './utils/consoleLogBuffer';
import { installDebugModule } from './services/debug/debugModule';
import { installRendererErrorOverlay } from './dev/rendererErrorOverlay';
import { installMemorySampleFeed } from './services/debug/memorySamples';
import { applyMotionCssVariables } from './motion/tokens';
import { installLayoutBand } from './utils/layoutBand';
import { installStartupTraceObservers, markStartupOnce } from './services/debug/startupTrace';
// import { installCoverSizeAudit } from './services/debug/coverSizeSamples';
// @ts-ignore
globalThis.Buffer = Buffer;
// D1：启动时间线从模块求值就开始计——first-paint / first-contentful-paint / longtask 也在观察范围内。
installStartupTraceObservers();
markStartupOnce('bootstrapStart');
// First, so the debug overlay's console tab has the startup lines too - they are where a failure
// to reach a library or restore a session shows up.
installConsoleLogCapture();
installRendererErrorOverlay();
// Right after it, so the startup lines reach the runtime log file too and not only the in-memory
// buffer. Both no-op off Electron. See services/debug/debugModule.ts.
installDebugModule();
installMemorySampleFeed();
// Cover size audit, left wired but switched off: it answered whether the provider CDNs honour the
// size in a cover URL - they do - and that is not a question worth re-asking every session. The
// collector and its panel are still in the tree, and `?probe=coverSizeAudit` still reaches them.
// To bring the tab back, uncomment this line and the four sites in DevDebugOverlay.tsx. It was dev
// only even then: a packaged build has nothing to do with the answer, so it should not pay the
// observer or the rows it retains.
// if (import.meta.env.DEV) installCoverSizeAudit();
installGlobalVisualizerFrameRateLimiter();
// The motion vocabulary as CSS variables, once, before anything renders: a stylesheet that needs the
// same number as a TS module (the wall's return fade) reads it here instead of carrying its own copy.
applyMotionCssVariables(document.documentElement);
// 布局档位写进 <html data-layout-band>：JS 断点与 CSS media/container 查询都读它。
installLayoutBand();

// 先把启动屏交给浏览器画出来，再加载并执行整个应用（bootstrap 的依赖图很大，同步求值会
// 把首帧挡在后面）。窗口在首帧绘制后才显示（main.cjs 的 ready-to-show），所以 F 一出现
// 就是完整的，不会先等几百毫秒的黑屏。
const page = new URLSearchParams(window.location.search);
if (page.has('fiaEditor')) {
    void import('./components/fiaEditor/standalone');
} else {
    let bootstrapStarted = false;
    const startBootstrap = (): void => {
        if (bootstrapStarted) return;
        bootstrapStarted = true;
        void import('./bootstrap');
    };
    if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => window.requestAnimationFrame(startBootstrap));
    } else {
        window.setTimeout(startBootstrap, 0);
    }
    // 窗口隐藏或帧被节流时 rAF 可能不来，别让应用一直停在启动屏上。
    window.setTimeout(startBootstrap, 400);
}
