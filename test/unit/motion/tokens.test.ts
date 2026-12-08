import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    MOTION_CSS_VARIABLES,
    MOTION_EASE,
    MOTION_EASE_CSS,
    MOTION_MS,
    MOTION_SPRING,
    applyMotionCssVariables,
    cubicBezierCss,
    seconds,
} from '@/motion/tokens';

// 词汇表本身也要有护栏：它是别的模块唯一的事实源，一处打错就是全仓一起错，
// 而错法多半是「少一个 0」「缓动的 x 超了 1」「CSS 镜像漏了一条」——都不显眼，只在某次换层里手感怪。

const kebab = (name: string) => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);

const durations = Object.entries(MOTION_MS);
const eases = Object.entries(MOTION_EASE);

describe('the motion vocabulary', () => {
    it('keeps every duration a positive whole number of milliseconds', () => {
        for (const [name, ms] of durations) {
            expect(Number.isInteger(ms), name).toBe(true);
            expect(ms, name).toBeGreaterThan(0);
            // 一帧是 4–16ms；比一帧还短的一次性动画等于没发生。
            expect(ms, name).toBeGreaterThanOrEqual(16);
            expect(seconds(ms), name).toBeCloseTo(ms / 1000, 10);
        }
    });

    it('keeps every easing a cubic-bezier whose control points stay inside the unit square in x', () => {
        for (const [name, ease] of eases) {
            expect(ease, name).toHaveLength(4);
            // x 超出 [0,1] 会让浏览器直接忽略这条 timing function（CSS 规范），WAAPI 则抛错。
            expect(ease[0], name).toBeGreaterThanOrEqual(0);
            expect(ease[0], name).toBeLessThanOrEqual(1);
            expect(ease[2], name).toBeGreaterThanOrEqual(0);
            expect(ease[2], name).toBeLessThanOrEqual(1);
            expect(MOTION_EASE_CSS[name as keyof typeof MOTION_EASE], name).toBe(cubicBezierCss(ease));
        }
        expect(cubicBezierCss(MOTION_EASE.flipOut)).toBe('cubic-bezier(0.55, 0, 0.9, 0.45)');
    });

    it('mirrors every token into a kebab-cased CSS variable', () => {
        expect(Object.keys(MOTION_CSS_VARIABLES)).toHaveLength(durations.length + eases.length);

        for (const [name, ms] of durations) {
            expect(MOTION_CSS_VARIABLES[`--mt-dur-${kebab(name)}`], name).toBe(`${ms}ms`);
        }
        for (const [name, ease] of eases) {
            expect(MOTION_CSS_VARIABLES[`--mt-ease-${kebab(name)}`], name).toBe(cubicBezierCss(ease));
        }
    });

    it('writes the mirror onto a root element in one pass', () => {
        const written = new Map<string, string>();
        const root = { style: { setProperty: (name: string, value: string) => { written.set(name, value); } } };

        applyMotionCssVariables(root as unknown as HTMLElement);

        expect(written.size).toBe(Object.keys(MOTION_CSS_VARIABLES).length);
        expect(written.get('--mt-dur-wall-return-fade')).toBe(`${MOTION_MS.wallReturnFade}ms`);
        expect(written.get('--mt-ease-out')).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    });

    it('keeps the one JS-to-CSS handoff in step with the stylesheet that reads it', () => {
        // 墙从集合页淡回来的时长是两个模块共同的事实：wallLayer 用它排 Stage，Lattice.css 用它写 animation。
        // 谁改了另一个都不该静默生效，所以在这里对一次表。
        const css = fs.readFileSync(
            path.resolve(__dirname, '../../../src/components/app/lattice/Lattice.css'),
            'utf8',
        );
        const fallback = /var\(--mt-dur-wall-return-fade,\s*(\d+)ms\)/.exec(css);

        expect(fallback, 'Lattice.css 里应当用 var(--mt-dur-wall-return-fade, …) 读这个时长').not.toBeNull();
        expect(Number(fallback![1])).toBe(MOTION_MS.wallReturnFade);
    });

    it('keeps the cover cross-fade in step with the stylesheet that draws it', () => {
        // 换档淡入的时长同样是两处共用：Lattice.css 写 animation，useWallPosterArtworkFade 用同一个数
        // 排「淡完把这一层卸掉」。CSS 改了而 JS 没改，就会在动画中途把图层抽走。
        const css = fs.readFileSync(
            path.resolve(__dirname, '../../../src/components/app/lattice/Lattice.css'),
            'utf8',
        );
        const fallback = /var\(--mt-dur-cover-cross-fade,\s*(\d+)ms\)/.exec(css);

        expect(fallback, 'Lattice.css 里应当用 var(--mt-dur-cover-cross-fade, …) 读这个时长').not.toBeNull();
        expect(Number(fallback![1])).toBe(MOTION_MS.coverCrossFade);
    });

    it('keeps both springs under-damped enough to land without a visible bounce', () => {
        for (const [name, spring] of Object.entries(MOTION_SPRING)) {
            expect(spring.stiffness, name).toBeGreaterThan(0);
            expect(spring.damping, name).toBeGreaterThan(0);
            // 阻尼比 = damping / (2·√stiffness)；超过 1.05 不会冲过头，低于 0.3 就会明显回弹。
            const ratio = spring.damping / (2 * Math.sqrt(spring.stiffness));
            expect(ratio, name).toBeGreaterThan(0.3);
            expect(ratio, name).toBeLessThan(1.05);
        }
    });
});
