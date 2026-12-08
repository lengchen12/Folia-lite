import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Disc3, MicVocal, Music2 } from 'lucide-react';
import type { HistoryCloudEntry, HistoryTopCloud } from '../../../../services/history/historyCloud';
import {
    CLOUD_GAP,
    STARTLE_COUNT,
    STEP_SECONDS,
    cloudCanvasHeight,
    driveCloud,
    startleCloud,
    stepCloud,
    sweepCloud,
    type CloudBody,
} from './cloudPhysics';

// src/library/suites/bravais/history/TopCloudCard.tsx
// 「您常听这些」：词云 + 一排缩略图，右上角一颗按钮在歌曲 / 艺人 / 专辑之间切。
//
// 词云不用 SVG、不用库：字号按播放次数给（指数曲线，头部明显大），位置在本文件里用螺旋排布
// 算好，再按「整体缩放」找一组放得下的字号——画布太小时先缩字号，而不是让词互相压住。
// 位置与字号都写成画布内的相对量（百分比 / 画布宽度的千分比），海报缩放时整套跟着缩放。
//
// 鼠标扫过词云：给附近的词一个径向冲量，然后按「摩擦力 + 词与词碰撞 + 撞墙反弹」跑几帧，
// 像扫过一堆小球。逐帧只写 transform（不 setState），停下后自动收工。

type CloudMode = 'songs' | 'artists' | 'albums';

const MODE_ORDER: readonly CloudMode[] = ['songs', 'artists', 'albums'];

const MODE_ICON = { songs: Music2, artists: MicVocal, albums: Disc3 } as const;

const MODE_LABEL: Record<CloudMode, string> = {
    songs: 'historyBoard.poster.cloudModeSongs',
    artists: 'historyBoard.poster.cloudModeArtists',
    albums: 'historyBoard.poster.cloudModeAlbums',
};

/** 虚拟画布：布局只在 1000×420 里算，最后换算成百分比 / 画布千分比。 */
const CANVAS_WIDTH = 1000;
const CANVAS_HEIGHT = 420;
const FONT_MIN = 11;
const FONT_MAX = 88;
/** 偏硬的曲线：头部明显大、尾巴明显小，读起来才有「词云」的层次。 */
const SIZE_CURVE = 0.7;
const TOP_RANK_SIZE = 1;
/** 词与词之间至少留这么多（虚拟画布单位）。 */
const GAP = CLOUD_GAP;
/** 第一帧没有上一帧时间时，按 60fps 走一步。 */
const STEP_SECONDS_FALLBACK = 1 / 60;
/** 像素层还要再留一点边（虚拟坐标的 EDGE 换算不精确，这里按 px 兜住）。 */
const EDGE_PX = 6;
/** 鼠标静止这么久之后开始收冲量，再用同样长的时间衰减到 0。 */
/** 被扰动之后，用多久把冲量收干净（丝滑停下）。 */
const ACTIVE_MS = 30_000;
/** 停住之后歇多久，再随机惊动几个词。 */
const STILL_MS = 30_000;
/** 一帧最多补几步物理：切标签页回来时别一次算两秒。 */
const MAX_STEPS_PER_FRAME = 4;
/** 静默之后速度低于这个值就当它睡着了（不再请求下一帧，动一下鼠标立刻重启）。 */

/** 同一份词表每次都走出同一条轨迹：先用 key 派生种子，再给物理一条随机序列。 */
const rngFrom = (key: string) => {
    let seed = 2166136261;
    for (let index = 0; index < key.length; index += 1) {
        seed ^= key.charCodeAt(index);
        seed = Math.imul(seed, 16777619);
    }
    let state = seed >>> 0;
    return () => {
        state += 0x6d2b79f5;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
};

/** 放不下时按这个步长缩字号，直到全部落位。 */
const FIT_SCALES = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46, 0.4] as const;

/** 同一个词每次渲染都得到同一个抖动值（0.9–1.1），所以刷新不会跳。 */
const jitterOf = (id: string) => {
    let hash = 2166136261;
    for (let index = 0; index < id.length; index += 1) {
        hash ^= id.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return 0.9 + ((hash >>> 0) % 200) / 1000;
};

export type Placed = {
    key: string;
    label: string;
    /** 画布内的百分位置。 */
    left: number;
    top: number;
    /** 字号（虚拟画布单位）。 */
    size: number;
    /** 估算 / 量出来的文本宽度（虚拟画布单位）。 */
    width: number;
    top1: boolean;
};

/** 中日韩字符按一个字宽、其余按 0.56 个字宽估文本宽度——量不到真实宽度时的退路。 */
const estimateWidth = (label: string, size: number) => {
    let units = 0;
    for (const char of label) units += /[\u2e80-\u9fff\uff00-\uffef]/.test(char) ? 1 : 0.56;
    return Math.max(units * size, size * 1.2);
};

/**
 * 用离屏 canvas 量文本宽度：字号与宽度成线性，所以固定用 100px 量一次、再按比例换算。
 * 拿不到 2D 上下文（jsdom / 老环境）就退回估算。
 */
const measureWidth = (() => {
    let context: CanvasRenderingContext2D | null | undefined;
    const cache = new Map<string, number>();
    return (label: string, size: number) => {
        if (context === undefined) {
            try {
                context = document.createElement('canvas').getContext('2d');
            } catch {
                context = null;
            }
            if (context) context.font = '400 100px "Noto Serif SC", "Source Han Serif SC", serif';
        }
        if (!context) return estimateWidth(label, size);
        const cached = cache.get(label);
        const at100 = cached ?? context.measureText(label).width;
        if (cached === undefined) cache.set(label, at100);
        // 多留 12%：字体回退、字距差一点，正好会在画布边缘被裁掉。
        return Math.max(((at100 / 100) * size) * 1.12, size * 1.2);
    };
})();

type Box = { x: number; y: number; w: number; h: number };

/** 一次排布尝试：放不下就返回 null，交给外层缩字号重来。 */
const placeOnce = (entries: readonly HistoryCloudEntry[], sizes: readonly number[]): Placed[] | null => {
    const boxes: Box[] = [];
    const placed: Placed[] = [];
    const heights = sizes.map(size => size * 1.16);

    for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        const size = sizes[index];
        const width = measureWidth(entry.label, size);
        const height = heights[index];
        const fits = (cx: number, cy: number) => (
            cx - width / 2 >= 4
            && cx + width / 2 <= CANVAS_WIDTH - 4
            && cy - height / 2 >= 4
            && cy + height / 2 <= CANVAS_HEIGHT - 4
            && boxes.every(box => (
                Math.abs(box.x - cx) > (box.w + width) / 2 + GAP
                || Math.abs(box.y - cy) > (box.h + height) / 2 + GAP * 0.6
            ))
        );

        let x = CANVAS_WIDTH / 2;
        let y = CANVAS_HEIGHT / 2;
        // 第一名永远在正中间（后面的词绕着它排）。
        if (index > 0) {
            let angle = -Math.PI / 2;
            let radius = 8;
            let found = false;
            for (let step = 0; step < 1400; step += 1) {
                const candidate = {
                    x: CANVAS_WIDTH / 2 + Math.cos(angle) * radius,
                    y: CANVAS_HEIGHT / 2 + Math.sin(angle) * radius * 0.5,
                };
                if (fits(candidate.x, candidate.y)) {
                    x = candidate.x;
                    y = candidate.y;
                    found = true;
                    break;
                }
                angle += 0.62;
                radius += 1.5;
            }
            if (!found) return null;
        }

        boxes.push({ x, y, w: width, h: height });
        placed.push({
            key: entry.id,
            label: entry.label,
            left: (x / CANVAS_WIDTH) * 100,
            top: (y / CANVAS_HEIGHT) * 100,
            size,
            width,
            top1: index < TOP_RANK_SIZE,
        });
    }

    return placed;
};

export const layoutCloud = (entries: readonly HistoryCloudEntry[]): Placed[] => {
    if (entries.length === 0) return [];
    const most = Math.max(...entries.map(entry => entry.plays), 1);
    const base = entries.map(
        entry => FONT_MIN + (FONT_MAX - FONT_MIN) * (entry.plays / most) ** SIZE_CURVE,
    );
    // 同级也要有差别：每个词 ±10% 的确定性抖动；但谁也不许超过第一名（留 8% 余量）。
    const leader = base[0];
    for (let index = 1; index < base.length; index += 1) {
        base[index] = Math.min(base[index] * jitterOf(entries[index].id), leader * 0.92);
    }
    for (const scale of FIT_SCALES) {
        const placed = placeOnce(entries, base.map(size => size * scale));
        if (placed) return placed;
    }
    // 实在放不下（词特别长）：按最小的一档硬排，允许压一点，总比空着好。
    return placeOnce(entries, base.map(size => size * FIT_SCALES[FIT_SCALES.length - 1])) ?? [];
};

type Body = CloudBody & {
    key: string;
    element: HTMLSpanElement;
    /** 排版给出的位置：元素本身的 left/top，位移都相对它算。 */
    anchorX: number;
    anchorY: number;
};

type TopCloudCardProps = {
    cloud: HistoryTopCloud;
};

const TopCloudCard = ({ cloud }: TopCloudCardProps) => {
    const { t } = useTranslation();
    const [mode, setMode] = useState<CloudMode>('songs');
    const [fontReady, setFontReady] = useState(false);

    // 衬线字体是懒加载的：字体到位之前量出来的宽度偏小，字一换就会顶出框。
    // 字体就绪后把 layout 重算一遍，词的包围盒和它实际占的宽度才对得上。
    useEffect(() => {
        let cancelled = false;
        document.fonts.ready.then(() => { if (!cancelled) setFontReady(true); }).catch(() => undefined);
        return () => { cancelled = true; };
    }, []);

    const entries = mode === 'songs' ? cloud.songs : mode === 'artists' ? cloud.artists : cloud.albums;
    // 字体是排版的隐含输入（量宽度用的就是那套衬线字体），所以把它并进「排版输入」的身份里：
    // 字体到位后这份对象换新，下面才会重排一次；layoutCloud 自己只吃词表。
    const layoutInput = useMemo(() => ({ entries, fontReady }), [entries, fontReady]);
    const placed = useMemo(() => layoutCloud(layoutInput.entries), [layoutInput]);

    const Icon = MODE_ICON[mode];
    const nextMode = MODE_ORDER[(MODE_ORDER.indexOf(mode) + 1) % MODE_ORDER.length];

    const canvasRef = useRef<HTMLDivElement>(null);
    const wordRefs = useRef(new Map<string, HTMLSpanElement | null>());
    const bodiesRef = useRef<Body[]>([]);
    const frameRef = useRef(0);
    /** 这张卡在视野里、且用户没要求减少动效时才跑动画。 */
    const activeRef = useRef(false);
    /** 每份词表一条自己的随机序列：换模式就是另一条轨迹，重渲染还是同一条。 */
    const rngRef = useRef<() => number>(() => 0.5);
    /** 最后一次动鼠标的时刻：静下来一阵子就把冲量收掉。 */
    const lastPointerRef = useRef(0);
    /** 固定步长的累加器：rAF 的 dt 会抖，不能拿它直接积分。 */
    const accumulatorRef = useRef(0);
    const clockRef = useRef(0);
    const pixelsRef = useRef({ width: 1, height: 1 });

    /** 元素与画布比例对上了之后，记下每个词的初始位置与半径。 */
    const syncBodies = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        pixelsRef.current = { width: rect.width || 1, height: rect.height || 1 };
        // 同一份词表永远是同一条轨迹：种子由词表的 key 拼出来。
        rngRef.current = rngFrom(placed.map(word => word.key).join('|'));
        const bodies = placed.flatMap(word => {
            const element = wordRefs.current.get(word.key);
            if (!element) return [];
            const x = (word.left / 100) * CANVAS_WIDTH;
            const y = (word.top / 100) * CANVAS_HEIGHT;
            return [{
                key: word.key,
                element,
                x,
                y,
                vx: 0,
                vy: 0,
                halfWidth: word.width / 2,
                // 行盒比字号高（CSS 里 line-height 是 1.3），按 1.3 倍算才不会在上下缘切到字。
                halfHeight: (word.size * 1.3) / 2,
                homeX: x,
                homeY: y,
                anchorX: x,
                anchorY: y,
                pinned: word.top1,
                restSeconds: 0,
            }];
        });
        // 用户第 1 条：每个词在原点先给一个随机矢量，词才「活」起来。
        driveCloud(bodies, rngRef.current);
        bodiesRef.current = bodies;
        accumulatorRef.current = 0;
    }, [placed]);

    useLayoutEffect(() => {
        syncBodies();
        return () => {
            bodiesRef.current = [];
        };
    }, [syncBodies]);

    /** 把画布坐标换回元素的 px 位移（元素本身是 translate(-50%, -50%) 定位的）。 */
    const paint = useCallback(() => {
        const { width, height } = pixelsRef.current;
        const scaleX = width / CANVAS_WIDTH;
        const scaleY = height / CANVAS_HEIGHT;
        const edgeX = EDGE_PX;
        const edgeY = EDGE_PX;
        for (const body of bodiesRef.current) {
            // 物理是在虚拟坐标里夹的；这里再在像素坐标里夹一次 —— 窗口缩放让比例变了之后，
            // 只有这一层能保证字不会露到画布外面。
            const halfW = body.halfWidth * scaleX;
            const halfH = body.halfHeight * scaleY;
            const minX = edgeX + halfW;
            const maxX = Math.max(minX, width - edgeX - halfW);
            const minY = edgeY + halfH;
            const maxY = Math.max(minY, height - edgeY - halfH);
            const x = Math.min(maxX, Math.max(minX, body.x * scaleX));
            const y = Math.min(maxY, Math.max(minY, body.y * scaleY));
            const dx = x - body.anchorX * scaleX;
            const dy = y - body.anchorY * scaleY;
            body.element.style.transform = `translate(-50%, -50%) translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
        }
    }, []);

    const tick = useCallback(() => {
        const bodies = bodiesRef.current;
        if (bodies.length === 0) {
            frameRef.current = 0;
            return;
        }
        const { width, height } = pixelsRef.current;
        const now = performance.now();
        const delta = clockRef.current ? Math.min(0.25, (now - clockRef.current) / 1000) : STEP_SECONDS_FALLBACK;
        clockRef.current = now;

        // 固定步长：真实的一帧可能长、可能短，物理永远按 1/60 走，弹簧才不会炸。
        accumulatorRef.current = Math.min(accumulatorRef.current + delta, STEP_SECONDS * MAX_STEPS_PER_FRAME);
        // 节奏：被扰动（进页面、切模式、动鼠标）→ 三十秒内把冲量收干净、丝滑停下 →
        // 停三十秒 → 随机惊动三个词，它们撞别人，整张卡再活三十秒。
        if (lastPointerRef.current === 0) lastPointerRef.current = now;
        const quietMs = now - lastPointerRef.current;
        let idle: number;
        if (quietMs >= ACTIVE_MS + STILL_MS) {
            startleCloud(bodies, rngRef.current, STARTLE_COUNT);
            lastPointerRef.current = now;
            idle = 1;
        } else if (quietMs < ACTIVE_MS) {
            idle = 1 - 0.9 * (quietMs / ACTIVE_MS);
        } else {
            idle = 0;
        }

        let steps = 0;
        while (accumulatorRef.current >= STEP_SECONDS && steps < MAX_STEPS_PER_FRAME) {
            stepCloud(bodies, CANVAS_WIDTH, cloudCanvasHeight(width, height), {
                rng: rngRef.current,
                idle,
            });
            accumulatorRef.current -= STEP_SECONDS;
            steps += 1;
        }
        paint();

        // 卡不在视野里就收工；静默不收工（停下来再启动的那一下正是「跳跃感」的来源）。
        if (!activeRef.current) {
            accumulatorRef.current = 0;
            clockRef.current = 0;
            frameRef.current = 0;
            return;
        }
        frameRef.current = requestAnimationFrame(tick);
    }, [paint]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(entries => {
            const box = entries.at(0)?.contentRect;
            if (!box) return;
            pixelsRef.current = { width: box.width || 1, height: box.height || 1 };
            paint();
        });
        observer.observe(canvas);
        return () => observer.disconnect();
    }, [paint]);

    const handlePointerEnter = useCallback(() => {
        // 手一进来就算「还在看」：冲量立刻恢复满幅。
        lastPointerRef.current = performance.now();
    }, []);

    const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        lastPointerRef.current = performance.now();
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        pixelsRef.current = { width: rect.width, height: rect.height };
        if (bodiesRef.current.length === 0) syncBodies();

        const pointerX = ((event.clientX - rect.left) / rect.width) * CANVAS_WIDTH;
        const pointerY = ((event.clientY - rect.top) / rect.height) * CANVAS_HEIGHT;
        sweepCloud(bodiesRef.current, pointerX, pointerY, CANVAS_WIDTH);

        if (!frameRef.current) frameRef.current = requestAnimationFrame(tick);
    }, [syncBodies, tick]);

    // 卡片滚出视野（或用户要求减少动效）就停掉 rAF：慢慢游走是常驻动画，不能白烧 CPU。
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const observer = new IntersectionObserver(entries => {
            const visible = entries.some(entry => entry.isIntersecting) && !reduced;
            activeRef.current = visible;
            if (visible && !frameRef.current) {
                frameRef.current = requestAnimationFrame(tick);
            } else if (!visible && frameRef.current) {
                cancelAnimationFrame(frameRef.current);
                frameRef.current = 0;
            }
        }, { threshold: 0.15 });
        observer.observe(canvas);
        return () => {
            observer.disconnect();
            activeRef.current = false;
            if (frameRef.current) cancelAnimationFrame(frameRef.current);
            frameRef.current = 0;
        };
    }, [tick]);

    if (entries.length === 0) {
        return (
            <section className="hb-zone hb-zone--top">
                <h3 className="hb-zone__title">{t('historyBoard.poster.cloudTitle')}</h3>
                <p className="hb-zone__empty">{t('historyBoard.poster.cloudEmpty')}</p>
            </section>
        );
    }

    return (
        <section className="hb-zone hb-zone--top">
            <div className="hb-cloud__head">
                <h3 className="hb-zone__title">{t('historyBoard.poster.cloudTitle')}</h3>
                <button
                    type="button"
                    className="hb-cloud__switch"
                    onClick={() => setMode(nextMode)}
                    aria-label={t(MODE_LABEL[nextMode])}
                    title={t(MODE_LABEL[nextMode])}
                >
                    <Icon size={13} aria-hidden />
                </button>
            </div>
            <div
                ref={canvasRef}
                className="hb-cloud__canvas"
                data-mode={mode}
                onPointerMove={handlePointerMove}
                onPointerEnter={handlePointerEnter}
            >
                {placed.map(word => (
                    <span
                        key={word.key}
                        ref={node => { wordRefs.current.set(word.key, node); }}
                        className="hb-cloud__word"
                        data-top1={word.top1 || undefined}
                        style={{
                            left: `${word.left}%`,
                            top: `${word.top}%`,
                            fontSize: `calc(100cqw * ${(word.size / CANVAS_WIDTH).toFixed(4)})`,
                        }}
                    >
                        {word.label}
                    </span>
                ))}
            </div>
            <ul className="hb-cloud__thumbs">
                {entries.map(entry => (
                    <li key={entry.id} className="hb-cloud__thumb" title={entry.label}>
                        {entry.coverUrl
                            ? <img src={entry.coverUrl} alt="" loading="lazy" draggable={false} />
                            : <span className="hb-cloud__thumb-empty" aria-hidden>{entry.label.slice(0, 1)}</span>}
                    </li>
                ))}
            </ul>
        </section>
    );
};

export default TopCloudCard;
