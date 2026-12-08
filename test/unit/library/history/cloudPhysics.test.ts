import { describe, expect, it } from 'vitest';
import {
    EDGE,
    MAX_SPEED,
    REST_SECONDS,
    STARTLE_COUNT,
    STEP_SECONDS,
    cloudCanvasHeight,
    driveCloud,
    startleCloud,
    stepCloud,
    sweepCloud,
    type CloudBody,
} from '../../../../src/library/suites/bravais/history/cloudPhysics';

// 璇嶄簯鐗╃悊锛氬浐瀹氱殑绉嶅瓙 鈫?鍥哄畾鐨勮建杩癸紝鎵€浠ヨ繖閲屽彲浠ユ妸銆屾湁娌℃湁璺戦銆嶅啓鎴愭柇瑷€銆?
const WIDTH = 1000;
const HEIGHT = 420;

/** 涓€鏉″彲澶嶇幇鐨勯殢鏈哄簭鍒楋紙mulberry32锛夈€?*/
const rngOf = (seed: number) => {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
};

const bodyOf = (patch: Partial<CloudBody> = {}): CloudBody => ({
    x: 500,
    y: 210,
    vx: 0,
    vy: 0,
    homeX: 500,
    homeY: 210,
    halfWidth: 40,
    halfHeight: 12,
    restSeconds: 0,
    impulseIn: 999,
    ...patch,
});

const insideOf = (body: CloudBody) => (
    body.x >= EDGE + body.halfWidth - 0.5
    && body.x <= WIDTH - EDGE - body.halfWidth + 0.5
    && body.y >= EDGE + body.halfHeight - 0.5
    && body.y <= HEIGHT - EDGE - body.halfHeight + 0.5
);

describe('cloudPhysics', () => {
    it('reports a sensible canvas height', () => {
        expect(cloudCanvasHeight(0, 0)).toBe(420);
        expect(cloudCanvasHeight(500, 250)).toBe(500);
    });

    it('never moves the pinned leader, even when swept', () => {
        const leader = bodyOf({ pinned: true, x: 500, y: 210 });
        const startX = leader.x;
        const startY = leader.y;
        const rng = rngOf(7);
        for (let frame = 0; frame < 240; frame += 1) {
            stepCloud([leader], WIDTH, HEIGHT, { rng, idle: 1 });
            sweepCloud([leader], 480, 210, WIDTH);
        }
        driveCloud([leader], rng);
        expect(leader.x).toBe(startX);
        expect(leader.y).toBe(startY);
        expect(leader.vx).toBe(0);
        expect(leader.vy).toBe(0);
    });

    it('keeps every word inside the canvas while drifting', () => {
        const bodies = [
            bodyOf({ x: 200, y: 120 }),
            bodyOf({ x: 500, y: 300, halfWidth: 70 }),
            bodyOf({ x: 820, y: 90, halfWidth: 24 }),
        ];
        driveCloud(bodies, rngOf(11));
        const rng = rngOf(11);
        for (let frame = 0; frame < 900; frame += 1) {
            stepCloud(bodies, WIDTH, HEIGHT, { rng, idle: 1 });
            if (frame % 120 === 0) sweepCloud(bodies, 500, 210, WIDTH);
            for (const body of bodies) expect(insideOf(body)).toBe(true);
        }
    });

    it('caps the speed after a hard sweep', () => {
        const body = bodyOf({ x: 600, y: 210 });
        sweepCloud([body], 590, 210, WIDTH);
        for (let frame = 0; frame < 20; frame += 1) {
            stepCloud([body], WIDTH, HEIGHT, { rng: rngOf(3), idle: 0 });
        }
        expect(Math.hypot(body.vx, body.vy)).toBeLessThanOrEqual(MAX_SPEED);
    });

    it('pulls a displaced word back towards its home', () => {
        const body = bodyOf({ x: 700, y: 210, homeX: 400, homeY: 210 });
        const before = Math.abs(body.x - body.homeX);
        for (let frame = 0; frame < 120; frame += 1) {
            stepCloud([body], WIDTH, HEIGHT, { rng: rngOf(5), idle: 0 });
        }
        expect(Math.abs(body.x - body.homeX)).toBeLessThan(before * 0.6);
    });

    it('re-homes and drives a word once it has been resting', () => {
        const body = bodyOf({ x: 420, y: 180, homeX: 420, homeY: 180, vx: 0, vy: 0 });
        const frames = Math.ceil(REST_SECONDS / STEP_SECONDS) + 6;
        for (let frame = 0; frame < frames; frame += 1) {
            stepCloud([body], WIDTH, HEIGHT, { rng: rngOf(13), idle: 1 });
        }
        // 鎼涔嬪悗鎸夌 1 鏉￠噸鏂伴┍鍔細閫熷害涓嶅啀鏄?0銆?        expect(Math.hypot(body.vx, body.vy)).toBeGreaterThan(0);
    });

    it('stays put when the pointer has been quiet', () => {
        const body = bodyOf({ x: 420, y: 180, homeX: 420, homeY: 180 });
        const frames = Math.ceil(REST_SECONDS / STEP_SECONDS) + 30;
        for (let frame = 0; frame < frames; frame += 1) {
            stepCloud([body], WIDTH, HEIGHT, { rng: rngOf(13), idle: 0 });
        }
        // 闈欓粯鏃朵笉鎼銆佷笉椹卞姩锛岃瘝灏卞畨蹇冨緟鍦ㄥ閲屻€?        expect(body.x).toBeCloseTo(420, 5);
        expect(body.y).toBeCloseTo(180, 5);
        expect(Math.hypot(body.vx, body.vy)).toBeLessThan(0.001);
    });

    it('separates overlapping words', () => {
        const a = bodyOf({ x: 500, y: 210 });
        const b = bodyOf({ x: 520, y: 214 });
        stepCloud([a, b], WIDTH, HEIGHT, { rng: rngOf(2), idle: 0 });
        const overlapX = a.halfWidth + b.halfWidth - Math.abs(a.x - b.x);
        const overlapY = a.halfHeight + b.halfHeight - Math.abs(a.y - b.y);
        expect(overlapX <= 0 || overlapY <= 0).toBe(true);
    });

    it('is deterministic for a given seed and differs across seeds', () => {
        const flight = (seed: number) => {
            const body = bodyOf({ x: 500, y: 210 });
            const rng = rngOf(seed);
            driveCloud([body], rng);
            for (let frame = 0; frame < 180; frame += 1) {
                stepCloud([body], WIDTH, HEIGHT, { rng, idle: 1 });
            }
            return [body.x, body.y];
        };
        expect(flight(21)).toEqual(flight(21));
        expect(flight(21)).not.toEqual(flight(22));
    });

    it('pushes words away from the pointer', () => {
        const right = bodyOf({ x: 620, y: 210 });
        const left = bodyOf({ x: 500, y: 210 });
        sweepCloud([right, left], 560, 210, WIDTH);
        // 撞击是摊成一小段推力给的（不是瞬移），所以看推力方向，再看走两帧之后的速度。
        expect(right.kickX ?? 0).toBeGreaterThan(0);
        expect(left.kickX ?? 0).toBeLessThan(0);
        for (let frame = 0; frame < 6; frame += 1) {
            stepCloud([right, left], WIDTH, HEIGHT, { rng: rngOf(9), idle: 0 });
        }
        expect(right.vx).toBeGreaterThan(0);
        expect(left.vx).toBeLessThan(0);
    });

    it('startles a few words when the card has been still for a while', () => {
        const bodies = [
            bodyOf({ pinned: true }),
            bodyOf({ x: 300, y: 140 }),
            bodyOf({ x: 500, y: 210 }),
            bodyOf({ x: 700, y: 280 }),
            bodyOf({ x: 820, y: 340 }),
        ];
        const picked = startleCloud(bodies, rngOf(41), STARTLE_COUNT);
        // 惊动的数量正好三个，而且第一名从不在里面。
        expect(picked).toHaveLength(STARTLE_COUNT);
        expect(picked).not.toContain(0);
        expect(new Set(picked).size).toBe(STARTLE_COUNT);
        // 被点到的拿到推力，没被点到的保持安静。
        for (const index of picked) {
            const body = bodies[index];
            expect(Math.hypot(body.kickX ?? 0, body.kickY ?? 0)).toBeGreaterThan(0);
        }
        const untouched = bodies.findIndex((body, index) => index !== 0 && !picked.includes(index));
        expect(untouched).toBeGreaterThan(0);
        expect(bodies[untouched].kickX ?? 0).toBe(0);
    });

    it('settles around its home instead of wandering away', () => {
        const body = bodyOf({ x: 560, y: 240, homeX: 500, homeY: 210 });
        for (let frame = 0; frame < 600; frame += 1) {
            stepCloud([body], WIDTH, HEIGHT, { rng: rngOf(17), idle: 0 });
        }
        // 静下来之后原点只会朝当前位置靠一点，不会一路漂到画布边上。
        expect(Math.abs(body.homeX - 500)).toBeLessThan(90);
        expect(Math.abs(body.homeY - 210)).toBeLessThan(90);
        expect(body.x).toBeCloseTo(body.homeX, 0);
        expect(body.y).toBeCloseTo(body.homeY, 0);
    });
});

