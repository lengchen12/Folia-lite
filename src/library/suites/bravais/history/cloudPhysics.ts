// src/library/suites/bravais/history/cloudPhysics.ts
// 词云的「小球」物理：固定步长的纯函数，改的是传进来的数组（组件只负责把结果写进 transform）。
//
// 模型按用户点名的五条来：
// 0. 第一名（pinned）不参与任何运动，但仍然是别人的障碍物；
// 1. 每个词在原点时给一个随机矢量，让它动起来（driveCloud）；
// 2. 弹簧始终生效，拉力随位移增大（不必线性），到原点为 0；
// 3. 运动中途按频率给随机小矢量（轨迹不至于死板），鼠标扫过等于一次撞击；
// 4. 于是词有惯性：回到原点时速度未必是 0，速度为 0 时也未必在原点；
// 5. 停稳（速度连续低于阈值 0.4 秒）就地把原点改成当前坐标，再按 1 重新驱动。
//
// 另外两条是用户拍板的补丁：
// - 鼠标静止几秒后冲量幅度衰减到 0（词自己停回家），一动鼠标立刻恢复；
// - 速度不用「恰好为 0」判定（浮点里几乎不会发生），用「连续 0.4 秒低于阈值」。
//
// 随机数由外面注入，所以单测能钉死轨迹。

export type CloudBody = {
    /** 画布坐标（虚拟单位）。 */
    x: number;
    y: number;
    vx: number;
    vy: number;
    /** 弹簧的原点：会原地搬家（用户第 5 条）。 */
    homeX: number;
    homeY: number;
    halfWidth: number;
    halfHeight: number;
    /** 钉住不动（第一名）：别人撞上来会被弹开，它自己不动。 */
    pinned?: boolean;
    /** 距离下一个随机冲量还有多少秒。 */
    impulseIn?: number;
    /** 速度连续低于阈值的时长（秒）。 */
    restSeconds?: number;
    /** 还剩下多少「推力」没放完（每帧按比例摊成加速度，冲量才不显得是一跳）。 */
    kickX?: number;
    kickY?: number;
    /** 这一波推力还要放多久（秒）。 */
    kickSeconds?: number;
};

export type CloudStepResult = {
    /** 总速度（单位/秒），用来判断「停下来了没有」。 */
    energy: number;
    /** 离家最远的距离（单位），用来判断「归位了没有」。 */
    drift: number;
};

export type CloudStepOptions = {
    /** [0, 1) 的随机数；注入之后同一串种子走出同一条轨迹。 */
    rng?: () => number;
    /** 冲量幅度系数：鼠标静止一阵子后衰减到 0，词就自己停下来。 */
    idle?: number;
};

/** 冲量半径与力度：鼠标扫过时给附近词的初速度。 */
export const SWEEP_RADIUS = 120;
export const SWEEP_POWER = 420;
/** 弹簧：加速度 = K · 位移^POWER，到原点为 0。 */
export const SPRING_K = 0.3;
export const SPRING_POWER = 1.25;
/** 粘性阻尼（每秒的比例衰减）：与速度成正比，不会把慢速的词按死。 */
export const DAMPING = 1;
/** 速度上限（单位/秒）：被扫得再狠也不会一帧甩出去。 */
export const MAX_SPEED = 250;
export const WALL_BOUNCE = 0.68;
export const WORD_BOUNCE = 0.5;
/** 画布边缘留给字的背景缝（虚拟单位）。 */
export const EDGE = 20;
/** 词与词之间至少留的空（虚拟单位）。 */
export const CLOUD_GAP = 12;
/** 随机冲量：间隔 0.5–1.8 秒，力度 110–320。 */
export const IMPULSE_INTERVAL_MIN = 0.7;
export const IMPULSE_INTERVAL_MAX = 2.2;
export const IMPULSE_MIN = 50;
export const IMPULSE_MAX = 140;
/** 刚起步 / 搬家之后那一下的初速度。 */
export const INITIAL_SPEED_MIN = 50;
export const INITIAL_SPEED_MAX = 100;
/** 推力摊开的时间：0.35 秒放完，眼睛看到的是一段弧，不是一次弹跳。 */
export const KICK_SECONDS = 0.45;
/** 「停稳」判定：速度低于 14 且持续 0.4 秒。 */
export const REST_SPEED = 14;
export const REST_SECONDS = 0.4;
/** 停稳时原点朝当前位置挪多少：只挪一部分，词群才不会一圈一圈越漂越远。 */
export const HOME_BLEND = 0.4;
/** 静下来之后随机惊动几个词（一次「启动推力」），让整张卡重新活过来。 */
export const STARTLE_COUNT = 3;
export const STARTLE_MIN = 210;
export const STARTLE_MAX = 300;
/** 固定步长：rAF 的 dt 会抖，切标签页回来可能是两秒，弹簧必须按固定步走。 */
export const STEP_SECONDS = 1 / 60;

export const cloudCanvasHeight = (width: number, height: number) => (
    width > 0 ? (height / width) * 1000 : 420
);

const nextImpulseDelay = (rng: () => number) => (
    IMPULSE_INTERVAL_MIN + rng() * (IMPULSE_INTERVAL_MAX - IMPULSE_INTERVAL_MIN)
);

const speedLimit = (canvasWidth: number) => Math.min(MAX_SPEED, Math.max(140, canvasWidth * 0.9));

const clampInto = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** 用户第 1 条：每个词在原点时给一个随机矢量，让它动起来。 */
export const driveCloud = (
    bodies: CloudBody[],
    rng: () => number = Math.random,
    strength = 1,
): void => {
    for (const body of bodies) {
        if (body.pinned) continue;
        const angle = rng() * Math.PI * 2;
        const speed = (INITIAL_SPEED_MIN + rng() * (INITIAL_SPEED_MAX - INITIAL_SPEED_MIN)) * strength;
        /// 初速度也摊进推力里：刚出现那一下不该是「啪」地弹开。
        body.kickX = (body.kickX ?? 0) + Math.cos(angle) * speed;
        body.kickY = (body.kickY ?? 0) + Math.sin(angle) * speed;
        body.kickSeconds = Math.max(body.kickSeconds ?? 0, KICK_SECONDS);
        body.impulseIn = nextImpulseDelay(rng);
        body.restSeconds = 0;
    }
};

/** 鼠标扫过：给附近的词一个径向冲量（一次「撞击」）。 */
export const sweepCloud = (
    bodies: CloudBody[],
    pointerX: number,
    pointerY: number,
    canvasWidth = 1000,
): void => {
    const limit = speedLimit(canvasWidth);
    for (const body of bodies) {
        if (body.pinned) continue;
        const dx = body.x - pointerX;
        const dy = body.y - pointerY;
        const distance = Math.hypot(dx, dy);
        if (distance > SWEEP_RADIUS || distance === 0) continue;
        const push = (1 - distance / SWEEP_RADIUS) * SWEEP_POWER;
        body.kickX = clampInto((body.kickX ?? 0) + (dx / distance) * push, -limit, limit);
        body.kickY = clampInto((body.kickY ?? 0) + (dy / distance) * push, -limit, limit);
        body.kickSeconds = Math.max(body.kickSeconds ?? 0, KICK_SECONDS);
        // 被撞就不再算「停稳」。
        body.restSeconds = 0;
    }
};

/**
 * 停稳：把原点朝当前位置挪一截，不重新驱动。
 *
 * 早先的做法是「就地换家 + 再驱一次」，结果是词一直在动、永远停不下来；而用户要的是
 * 「大约三十秒丝滑停下」。所以这里只挪 HOME_BLEND 那一部分：停下的位置被记住一点，
 * 但原点不会跟着一圈一圈漂远，词群始终围着中间的第一名。
 */
const settleHome = (
    body: CloudBody,
    canvasWidth: number,
    canvasHeight: number,
): void => {
    const minX = EDGE + body.halfWidth;
    const maxX = Math.max(minX, canvasWidth - EDGE - body.halfWidth);
    const minY = EDGE + body.halfHeight;
    const maxY = Math.max(minY, canvasHeight - EDGE - body.halfHeight);
    body.homeX = clampInto(body.homeX + (body.x - body.homeX) * HOME_BLEND, minX, maxX);
    body.homeY = clampInto(body.homeY + (body.y - body.homeY) * HOME_BLEND, minY, maxY);
    body.restSeconds = 0;
};

/** 惊动：静够了就随便挑几个词，给一记较大的推力 —— 它撞别人，整张卡重新活过来。 */
export const startleCloud = (
    bodies: CloudBody[],
    rng: () => number = Math.random,
    count = STARTLE_COUNT,
): number[] => {
    const movable = bodies
        .map((body, index) => (body.pinned ? -1 : index))
        .filter(index => index >= 0);
    if (movable.length === 0) return [];
    const picked: number[] = [];
    const pool = [...movable];
    for (let i = 0; i < count && pool.length > 0; i += 1) {
        const at = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
        picked.push(pool[at]);
        pool.splice(at, 1);
    }
    for (const index of picked) {
        const body = bodies[index];
        const angle = rng() * Math.PI * 2;
        const push = STARTLE_MIN + rng() * (STARTLE_MAX - STARTLE_MIN);
        body.kickX = (body.kickX ?? 0) + Math.cos(angle) * push;
        body.kickY = (body.kickY ?? 0) + Math.sin(angle) * push;
        body.kickSeconds = Math.max(body.kickSeconds ?? 0, KICK_SECONDS);
        body.restSeconds = 0;
    }
    return picked;
};

/** 走一帧：弹簧、冲量、阻尼、撞墙、互撞、搬家。原地改 bodies。 */
export const stepCloud = (
    bodies: CloudBody[],
    canvasWidth: number,
    canvasHeight: number,
    options: CloudStepOptions = {},
): CloudStepResult => {
    const rng = options.rng ?? Math.random;
    const idle = clampInto(options.idle ?? 1, 0, 1);
    const dt = STEP_SECONDS;
    const limit = speedLimit(canvasWidth);
    let energy = 0;
    let drift = 0;

    for (let index = 0; index < bodies.length; index += 1) {
        const body = bodies[index];
        if (body.pinned) {
            body.vx = 0;
            body.vy = 0;
            continue;
        }

        // 2. 弹簧：拉力随位移增大（不是线性），到原点为 0。
        const dx = body.x - body.homeX;
        const dy = body.y - body.homeY;
        const distance = Math.hypot(dx, dy);
        if (distance > 0.01) {
            const pull = SPRING_K * distance ** (SPRING_POWER - 1);
            body.vx -= dx * pull * dt;
            body.vy -= dy * pull * dt;
        }

        // 3. 随机冲量：每隔 0.3–1.2 秒一次；鼠标静下来之后幅度衰减到 0。
        body.impulseIn = (body.impulseIn ?? nextImpulseDelay(rng)) - dt;
        if (body.impulseIn <= 0) {
            body.impulseIn = nextImpulseDelay(rng);
            if (idle > 0) {
                // 方向不是纯随机：在「现在跑的方向」上偏一个不超过 130 度的角，轨迹才会拐弯而不是乱弹。
                const heading = Math.hypot(body.vx, body.vy) > 1e-3
                    ? Math.atan2(body.vy, body.vx)
                    : rng() * Math.PI * 2;
                const angle = heading + (rng() - 0.5) * 2.3;
                const push = (IMPULSE_MIN + rng() * (IMPULSE_MAX - IMPULSE_MIN)) * idle;
                body.kickX = (body.kickX ?? 0) + Math.cos(angle) * push;
                body.kickY = (body.kickY ?? 0) + Math.sin(angle) * push;
                body.kickSeconds = Math.max(body.kickSeconds ?? 0, KICK_SECONDS);
            }
        }

        // 把还没放完的推力摊成本帧的加速度：0.35 秒的弧线，而不是一步跳过去。
        const kickLeft = body.kickSeconds ?? 0;
        if (kickLeft > 0) {
            const share = Math.min(1, dt / kickLeft);
            body.vx += (body.kickX ?? 0) * share;
            body.vy += (body.kickY ?? 0) * share;
            body.kickX = (body.kickX ?? 0) * (1 - share);
            body.kickY = (body.kickY ?? 0) * (1 - share);
            body.kickSeconds = Math.max(0, kickLeft - dt);
            if (body.kickSeconds === 0) {
                body.kickX = 0;
                body.kickY = 0;
            }
        }
        body.x += body.vx * dt;
        body.y += body.vy * dt;
        // 粘性阻尼：与速度成正比。
        const damping = Math.exp(-DAMPING * dt);
        body.vx *= damping;
        body.vy *= damping;

        const speed = Math.hypot(body.vx, body.vy);
        if (speed > limit) {
            body.vx = (body.vx / speed) * limit;
            body.vy = (body.vy / speed) * limit;
        }

        // 触边反弹：先推回边界内，再按碰到的方向反向。
        const minX = EDGE + body.halfWidth;
        const maxX = Math.max(minX, canvasWidth - EDGE - body.halfWidth);
        const minY = EDGE + body.halfHeight;
        const maxY = Math.max(minY, canvasHeight - EDGE - body.halfHeight);
        if (body.x < minX) {
            body.x = minX;
            body.vx = Math.abs(body.vx) * WALL_BOUNCE;
        } else if (body.x > maxX) {
            body.x = maxX;
            body.vx = -Math.abs(body.vx) * WALL_BOUNCE;
        }
        if (body.y < minY) {
            body.y = minY;
            body.vy = Math.abs(body.vy) * WALL_BOUNCE;
        } else if (body.y > maxY) {
            body.y = maxY;
            body.vy = -Math.abs(body.vy) * WALL_BOUNCE;
        }

        // 5. 停稳就地把原点搬到这里，再重新驱动；静默（idle = 0）时不搬，让词安心回家。
        if (speed < REST_SPEED) {
            body.restSeconds = (body.restSeconds ?? 0) + dt;
        } else {
            body.restSeconds = 0;
        }
        if (idle > 0 && (body.restSeconds ?? 0) >= REST_SECONDS) {
            settleHome(body, canvasWidth, canvasHeight);
        }

        energy += Math.hypot(body.vx, body.vy);
        drift = Math.max(drift, Math.abs(body.x - body.homeX), Math.abs(body.y - body.homeY));
    }

    // 互撞：重叠整段各退一半，再多留一道缝 —— 宁可边界硬一点，也不让两个字叠住。
    for (let i = 0; i < bodies.length; i += 1) {
        for (let j = i + 1; j < bodies.length; j += 1) {
            const a = bodies[i];
            const b = bodies[j];
            const overlapX = a.halfWidth + b.halfWidth + CLOUD_GAP * 0.6 - Math.abs(a.x - b.x);
            const overlapY = a.halfHeight + b.halfHeight + CLOUD_GAP * 0.4 - Math.abs(a.y - b.y);
            if (overlapX <= 0 || overlapY <= 0) continue;
            // 钉住的词（第一名）不动：整段重叠让给对面，顺便把它的速度弹回去。
            const shareA = a.pinned ? 0 : b.pinned ? 1 : 0.5;
            const shareB = b.pinned ? 0 : a.pinned ? 1 : 0.5;
            if (overlapX < overlapY) {
                const push = overlapX * Math.sign(a.x - b.x || 1);
                a.x += push * shareA;
                b.x -= push * shareB;
                const transfer = (a.vx - b.vx) * 0.5 * WORD_BOUNCE;
                if (!a.pinned) a.vx -= transfer;
                if (!b.pinned) b.vx += transfer;
            } else {
                const push = overlapY * Math.sign(a.y - b.y || 1);
                a.y += push * shareA;
                b.y -= push * shareB;
                const transfer = (a.vy - b.vy) * 0.5 * WORD_BOUNCE;
                if (!a.pinned) a.vy -= transfer;
                if (!b.pinned) b.vy += transfer;
            }
            a.restSeconds = 0;
            b.restSeconds = 0;
            drift = Math.max(drift, Math.abs(a.x - a.homeX), Math.abs(a.y - a.homeY));
        }
    }

    return { energy, drift };
};
