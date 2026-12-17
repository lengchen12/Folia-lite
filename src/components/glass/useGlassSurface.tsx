import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useGlassBadge } from './glassDebug';
import { useShallow } from 'zustand/react/shallow';
import { useImmersiveGlassStore } from '../../stores/useImmersiveGlassStore';
import { getDisplacementMapAsync } from './displacementCache';
import { useGlassBudget } from './glassBudget';
import { GlassFilterDefs } from './GlassFilterDefs';
import { useGlassPointerLight } from './useGlassPointerLight';
import {
    GLASS_PRESETS,
    GLASS_SATURATE,
    resolveGlassMaterial,
    type GlassPresetName,
} from './glassMaterial';
import { glassFilterId, supportsBackdropRefraction } from './glassSupport';
import {
    auditGlassHost,
    registerGlassSurface,
    updateGlassSurface,
    type GlassHostAudit,
} from './glassAudit';
import { useGlassPaused } from './useGlassPause';
import './glassSurface.css';

export interface UseGlassSurfaceOptions {
    preset: GlassPresetName;
    /** 玻璃就长在这个元素上：它自己量自己，自己写内联样式 */
    targetRef: RefObject<HTMLElement | null>;
    /** 形变 / 拖动期间传 true：退回面板自己的模糊，等停下来再开 */
    paused?: boolean;
    daylight?: boolean;
    /**
     * 内容换了但尺寸不一定跟着触发 ResizeObserver 的时候（下拉的选项数、列表的分页），
     * 传一个会变的键进来：变了就当场重量一次，不必等观察器去抖。
     * 位移图是按元素尺寸烘的，烘小了就只盖住菜单的一部分——这正是「玻璃盖不全」的来源。
     */
    measureKey?: unknown;
}

export interface GlassSurfaceResult {
    /** 决定 data-glass="on" 还是 "off" */
    on: boolean;
    /** 合并进目标元素的 style */
    style: CSSProperties;
    /** 塞进目标元素的第一个子节点（实际走 portal 到 body，卸载面板也不会把 defs 带走） */
    defs: React.ReactNode;
    /** 没开的原因，dev 探针用 */
    reason: string;
}

const DEBOUNCE_MS = 140;
const CLEAN_HOST: GlassHostAudit = { blocked: false, reason: null, ancestor: null };

/** 一份可写的 ref 形状；不使用已弃用的 MutableRefObject 类型。 */
interface WritableRef<T> {
    current: T;
}

/**
 * 给宿主元素挂尺寸观察器。
 * jsdom 没有 ResizeObserver：那里拿不到后续的尺寸变化，只在宿主换掉时量一次。
 */
function observeHostSize(
    element: HTMLElement,
    measure: () => void,
    observer: WritableRef<ResizeObserver | null>,
    timer: WritableRef<number | null>,
): void {
    observer.current?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    const next = new ResizeObserver(() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(measure, DEBOUNCE_MS);
    });
    next.observe(element);
    observer.current = next;
}

export function useGlassSurface({
    preset,
    targetRef,
    paused = false,
    daylight = false,
    measureKey,
}: UseGlassSurfaceOptions): GlassSurfaceResult {
    // 必须用 useShallow：选择器返回的是新对象，zustand v5 默认按引用比较会无限重渲染。
    const settings = useImmersiveGlassStore(useShallow((state) => ({
        enabled: state.enabled,
        strength: state.strength,
        bevel: state.bevel,
        tint: state.tint,
        blur: state.blur,
        warp: state.warp,
    })));
    const unsupported = !supportsBackdropRefraction();
    const filterId = glassFilterId(useId());
    const registryId = `glass-${filterId}`;

    const [size, setSize] = useState({ width: 0, height: 0 });
    const [mapUrl, setMapUrl] = useState<string | null>(null);
    const [host, setHost] = useState<GlassHostAudit>(CLEAN_HOST);
    const timer = useRef<number | null>(null);
    const attached = useRef<HTMLElement | null>(null);
    const measuredKey = useRef<unknown>(measureKey);
    const observer = useRef<ResizeObserver | null>(null);
    /** 上一次建好的位移图：重建期间继续用它，免得每改一次尺寸就闪一帧磨砂。 */
    const lastMap = useRef<{ url: string; width: number; height: number } | null>(null);

    const budget = useGlassBudget(GLASS_PRESETS[preset].priority, size.width * size.height);
    const globallyPaused = useGlassPaused();

    // 观察器跟着宿主元素走：元素换了就重建。注册放在模块函数里，effect 自己不留 cleanup ——
    // 卸载时由下面那个空依赖 effect 统一断开。
    useLayoutEffect(() => {
        const element = targetRef.current;
        if (!element) return;
        if (element === attached.current && measuredKey.current === measureKey) return;
        attached.current = element;
        measuredKey.current = measureKey;
        const measure = () => {
            // 用布局尺寸而不是 getBoundingClientRect：祖先的 scale/translate 会污染后者，
            // 而 ResizeObserver 对 transform 变化根本不触发 —— 位移图会按"动画中的视觉尺寸"生成。
            setSize({ width: element.offsetWidth, height: element.offsetHeight });
        };
        measure();
        observeHostSize(element, measure, observer, timer);
    });

    // 每次提交看一眼宿主：祖先有没有 transform/filter/opacity 之类把采样根弄坏。
    // 只在结果变化时 setState，避免无谓渲染。
    useLayoutEffect(() => {
        const element = targetRef.current;
        if (!element) return;
        const next = auditGlassHost(element);
        setHost(prev => (
            prev.blocked === next.blocked && prev.reason === next.reason && prev.ancestor === next.ancestor
                ? prev
                : next
        ));
    }, [targetRef]);

    useEffect(() => () => {
        observer.current?.disconnect();
        observer.current = null;
        attached.current = null;
        if (timer.current !== null) window.clearTimeout(timer.current);
    }, []);

    // 指针光斑 / 按压光池只写 CSS 变量，供 CSS 表面层使用；关闭沉浸光感时不挂监听。
    useGlassPointerLight(targetRef, settings.enabled);

    const material = resolveGlassMaterial(preset, settings, size, daylight, {
        unsupported,
        budget,
        paused: paused || globallyPaused,
        hostBlocked: host.blocked,
    });

    useEffect(() => {
        if (!material.on || size.width < 12 || size.height < 12) {
            setMapUrl(null);
            return;
        }
        let cancelled = false;
        void getDisplacementMapAsync({
            width: size.width,
            height: size.height,
            radius: material.radius,
            bevel: material.bevel,
            warp: settings.warp * material.warpScale,
            mapScale: material.mapScale,
        }).then((url) => {
            if (!cancelled) setMapUrl(url);
        });
        return () => {
            cancelled = true;
        };
    }, [material.on, material.bevel, material.mapScale, material.radius, settings.warp, material.warpScale, size.width, size.height]);

    // 记住最近一次成功的图：尺寸变化时先把旧图撑住，等新图好了再换。
    useEffect(() => {
        if (!mapUrl) return;
        lastMap.current = { url: mapUrl, width: size.width, height: size.height };
    }, [mapUrl, size.width, size.height]);

    const effective = mapUrl
        ? { url: mapUrl, width: size.width, height: size.height }
        : lastMap.current;

    const on = material.on && Boolean(effective);
    const reason: string = on ? 'ok' : (material.on ? 'building' : material.reason);

    // 全局表：dev 里 window.__glassAudit() 能一眼看到每块玻璃的判定与第一个坏祖先。
    useEffect(() => {
        return registerGlassSurface({
            id: registryId,
            preset,
            reason,
            width: size.width,
            height: size.height,
            hostReason: host.reason,
            hostAncestor: host.ancestor,
            element: targetRef.current,
        });
    }, [registryId, preset, reason, size.width, size.height, host.reason, host.ancestor, targetRef]);

    useEffect(() => {
        updateGlassSurface(registryId, {
            reason,
            width: size.width,
            height: size.height,
            hostReason: host.reason,
            hostAncestor: host.ancestor,
            element: targetRef.current,
        });
    }, [registryId, reason, size.width, size.height, host.reason, host.ancestor, targetRef]);

    const filter = `url(#${filterId}) saturate(${GLASS_SATURATE})`;
    const badgeOn = useGlassBadge();
    const badge = badgeOn ? (
        <span
            data-glass-badge
            style={{
                position: 'fixed',
                top: 6,
                right: 6,
                zIndex: 9999,
                padding: '1px 4px',
                borderRadius: 4,
                background: 'rgba(0,0,0,.72)',
                color: on ? '#6ee7a8' : '#fca5a5',
                font: '10px/1.3 ui-monospace, monospace',
                pointerEvents: 'none',
                whiteSpace: 'nowrap',
            }}
        >
            {`${preset}:${reason}${host.reason ? ` (${host.reason})` : ''} ${size.width}x${size.height}`}
        </span>
    ) : null;

    const defs = (
        <>
            {on && effective ? (
                <GlassFilterDefs
                    id={filterId}
                    mapUrl={effective.url}
                    width={effective.width}
                    height={effective.height}
                    strength={material.strength}
                    soften={material.soften}
                />
            ) : null}
            {badge}
        </>
    );

    // 位移预算 / 不支持 / 暂停等降级原因仍保留一层薄雾光学表面（由 CSS 根据 --glass-fallback 绘制），
    // 而不是空 tint；用户显式关闭开关时才彻底退回旧材质。
    const fallback = !on && settings.enabled && material.reason !== 'off';
    return {
        on,
        style: on
            ? {
                backdropFilter: filter,
                WebkitBackdropFilter: filter,
                backgroundColor: material.tint,
            }
            : fallback
                ? { ['--glass-fallback' as string]: '1' }
                : {},
        // portal 到 body：defs 不再跟着面板一起被 display:none / 退出动画摘掉，
        // url(#id) 不会悬空；也躲开了面板自己的 overflow:hidden。
        defs: typeof document === 'undefined' ? null : createPortal(defs, document.body),
        reason,
    };
}
