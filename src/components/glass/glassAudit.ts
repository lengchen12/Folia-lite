// src/components/glass/glassAudit.ts
//
// 玻璃失效的「为什么」。Chromium 的 backdrop-filter 依赖一条连续的 backdrop root：
// 祖先只要带 transform / filter / opacity<1 / contain / will-change，
// 采样基准就变了 —— 面板看上去"玻璃没生效"或者"糊成一片"，但控制台一个字都不会说。
//
// 这个文件做两件事：
//   1. 审计一个宿主元素（面板本体）往上第一处破坏采样的祖先，给出原因码；
//   2. 维护一份全局表，dev 里用 window.__glassAudit() 一眼看到每块玻璃的判定。
// 生产构建里第 2 条不会被调用（见 src/index.tsx 的 DEV 分支）。

export type GlassHostReason =
    | 'hidden'
    | 'ancestor-opacity'
    | 'ancestor-filter'
    | 'ancestor-backdrop'
    | 'ancestor-transform'
    | 'ancestor-contain'
    | 'ancestor-will-change';

export type GlassHostAudit = {
    blocked: boolean;
    reason: GlassHostReason | null;
    /** 出问题的那个祖先，形如 `div.app-shell`，仅用于开发期定位。 */
    ancestor: string | null;
};

const CLEAN: GlassHostAudit = { blocked: false, reason: null, ancestor: null };

/** 祖先链最多爬这么深：再往上是 html/body，audit 没有意义。 */
const MAX_DEPTH = 14;

const describe = (element: Element): string => {
    const className = element.getAttribute('class');
    const first = className ? `.${className.trim().split(/\s+/)[0]}` : '';
    return `${element.tagName.toLowerCase()}${first}`;
};

/**
 * 从元素的**父级**开始往上找第一处破坏 backdrop 采样的祖先。
 * 元素自己有 transform 没关系（它是被采样的画面，不是采样基准），
 * 但元素自己不透明度/可见性异常要单独判断，那种情况玻璃根本没画出来。
 */
// jsdom（以及部分浏览器）对没有写过 opacity 的元素返回空字符串；直接 Number('')
// 得到 0，会把「没设过」误判成「完全透明」。
const opacityOf = (style: CSSStyleDeclaration): number => (style.opacity === '' ? 1 : Number(style.opacity));
export const auditGlassHost = (element: HTMLElement | null): GlassHostAudit => {
    if (!element || typeof window === 'undefined') return CLEAN;

    const own = window.getComputedStyle(element);
    if (own.display === 'none' || own.visibility === 'hidden') {
        return { blocked: true, reason: 'hidden', ancestor: describe(element) };
    }

    let node: HTMLElement | null = element.parentElement;
    for (let depth = 0; node && depth < MAX_DEPTH; depth += 1) {
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || opacityOf(style) === 0) {
            return { blocked: true, reason: 'hidden', ancestor: describe(node) };
        }
        if (opacityOf(style) < 1) {
            return { blocked: true, reason: 'ancestor-opacity', ancestor: describe(node) };
        }
        if (style.filter && style.filter !== 'none') {
            return { blocked: true, reason: 'ancestor-filter', ancestor: describe(node) };
        }
        if (
            (style.backdropFilter && style.backdropFilter !== 'none')
            || (style.getPropertyValue('-webkit-backdrop-filter') !== 'none'
                && style.getPropertyValue('-webkit-backdrop-filter') !== '')
        ) {
            return { blocked: true, reason: 'ancestor-backdrop', ancestor: describe(node) };
        }
        if (style.transform && style.transform !== 'none') {
            return { blocked: true, reason: 'ancestor-transform', ancestor: describe(node) };
        }
        if (style.contain && /paint|layout|strict|content/.test(style.contain)) {
            return { blocked: true, reason: 'ancestor-contain', ancestor: describe(node) };
        }
        if (style.willChange && /transform|filter|opacity/.test(style.willChange)) {
            return { blocked: true, reason: 'ancestor-will-change', ancestor: describe(node) };
        }
        node = node.parentElement;
    }
    return CLEAN;
};

export type GlassAuditEntry = {
    id: string;
    preset: string;
    reason: string;
    width: number;
    height: number;
    hostReason: GlassHostReason | null;
    hostAncestor: string | null;
    element: HTMLElement | null;
};

const entries = new Map<string, GlassAuditEntry>();

/** 注册一块玻璃；返回注销函数。同 id 重复注册就是覆盖。 */
export const registerGlassSurface = (entry: GlassAuditEntry): (() => void) => {
    entries.set(entry.id, entry);
    return () => {
        entries.delete(entry.id);
    };
};

export const updateGlassSurface = (id: string, patch: Partial<GlassAuditEntry>): void => {
    const current = entries.get(id);
    if (!current) return;
    entries.set(id, { ...current, ...patch });
};

export const listGlassSurfaces = (): GlassAuditEntry[] => [...entries.values()];

/**
 * dev 工具：`window.__glassAudit()` 打一张表，`window.__glassAudit(true)` 同时标出元素。
 * 返回卸载函数，方便热更新。
 */
export const installGlassAuditDevtools = (): (() => void) => {
    if (typeof window === 'undefined') return () => undefined;
    const target = window as unknown as { __glassAudit?: (mark?: boolean) => GlassAuditEntry[] };
    target.__glassAudit = (mark = false) => {
        const rows = listGlassSurfaces();
        if (mark) {
            rows.forEach(row => {
                if (!row.element) return;
                row.element.setAttribute('data-glass-audit', row.hostReason ?? 'ok');
            });
        }
        // 用 table 打出来，Chrome 里可直接展开 source 一列。
         
        console.table(rows.map(({ element: _element, ...rest }) => rest));
        return rows;
    };
    return () => {
        delete target.__glassAudit;
    };
};

// dev 里自动挂上 window.__glassAudit()：只要有任意一块玻璃被渲染，
// 这个模块就已经被加载，不需要再去别处记得 import 一次。生产构建 tree-shake 掉。
if (import.meta.env.DEV && typeof window !== 'undefined') {
    installGlassAuditDevtools();
}
