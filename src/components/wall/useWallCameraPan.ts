// src/components/wall/useWallCameraPan.ts

import { animate } from 'framer-motion';
import { MOTION_SPRING } from '../../motion/tokens';
import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';

// Centres the viewport on a world rect without routing per-frame movement through React state.

export type LatticeCamera = { x: number; y: number; scale: number };

type WallRect = { x: number; y: number; width: number; height: number };

type WallCameraPanOptions = {
    cameraRef: MutableRefObject<LatticeCamera>;
    viewportRef: MutableRefObject<{ width: number; height: number }>;
    reducedMotion: boolean | null;
    applyCamera: (camera: LatticeCamera, updateBounds?: boolean) => void;
    /**
     * Publishes cull bounds covering where the camera is headed. Called once when a pan starts,
     * never per frame: an interrupted pan never reaches onComplete, so waiting for the animation
     * to settle before re-culling loses the race against held arrow keys.
     */
    reserveBounds: (camera: LatticeCamera) => void;
};

/**
 * 相机飞向新卡片用弹簧，不用定长曲线：方向键连按时每一次按下都会打断上一次飞行，而定长 ease
 * 从 0 重放等于把速度清零 —— 画面上就是每按一下就顿住。这组参数与墙重排用的 WALL_REFLOW_SPRING
 * 一致（阻尼比 ≈ 0.98，几乎不过冲），相机和它飞过的磁贴因此是同一种手感。
 */
const CAMERA_SPRING = MOTION_SPRING.reflow;
/** 一次采样超过这么久就当作「已经不再动」：停下的相机不该把旧速度带进下一次飞行。 */
const VELOCITY_STALE_MS = 120;
/** 初速度（每秒进度数）的上限：目标很近时，同样的速度会换算成很大的进度速度，弹簧会冲过头。 */
const MAX_CARRIED_PROGRESS_VELOCITY = 8;

export const useWallCameraPan = ({
    cameraRef,
    viewportRef,
    reducedMotion,
    applyCamera,
    reserveBounds,
}: WallCameraPanOptions) => {
    const animationRef = useRef<{ stop: () => void } | null>(null);
    // 相邻两帧的相机位置：只为了在被打断时算出「此刻正在往哪、多快」。
    const lastSampleRef = useRef<{ x: number; y: number; at: number } | null>(null);
    const velocityRef = useRef({ x: 0, y: 0 });

    /** 在 applyCamera 之后调用：读的是已经写进 cameraRef 的那一帧。 */
    const sampleCamera = useCallback(() => {
        const now = performance.now();
        const camera = cameraRef.current;
        const last = lastSampleRef.current;
        if (last) {
            const elapsed = now - last.at;
            velocityRef.current = elapsed > 0 && elapsed < VELOCITY_STALE_MS
                ? { x: (camera.x - last.x) / elapsed, y: (camera.y - last.y) / elapsed }
                : { x: 0, y: 0 };
        }
        lastSampleRef.current = { x: camera.x, y: camera.y, at: now };
    }, [cameraRef]);

    const stopPan = useCallback(() => {
        animationRef.current?.stop();
        animationRef.current = null;
        // 手指接管（拖动 / 滚轮）之后，弹簧不该再拿拖动前的速度起手。
        lastSampleRef.current = null;
        velocityRef.current = { x: 0, y: 0 };
    }, []);

    // `instant` skips the flight: entering the wall centres on the playing song before the first
    // paint, where a 0.4s pan from the default camera would only look like a stray drift.
    const panTo = useCallback((rect: WallRect, instant = false) => {
        // 被打断的那一段此刻的速度，在 stop 之前读：它决定这一次是从停下起手，还是接着飞。
        const carriedVelocity = lastSampleRef.current ? velocityRef.current : { x: 0, y: 0 };
        animationRef.current?.stop();
        const from = cameraRef.current;
        const viewport = viewportRef.current;
        const target = {
            x: viewport.width / 2 - (rect.x + rect.width / 2) * from.scale,
            y: viewport.height / 2 - (rect.y + rect.height / 2) * from.scale,
            scale: from.scale,
        };
        reserveBounds(target);
        if (reducedMotion || instant) {
            animationRef.current = null;
            applyCamera(target, true);
            return;
        }
        const dx = target.x - from.x;
        const dy = target.y - from.y;
        const distanceSq = dx * dx + dy * dy;
        // 弹簧动的是 0→1 的进度，所以初速度要换算成「每秒走完剩余距离的多少」：速度在自己方向上的
        // 投影除以剩余距离。目标很近时这个比值会很大，故夹一下，否则会冲过头再荡回来。
        const projected = distanceSq > 1 ? (carriedVelocity.x * dx + carriedVelocity.y * dy) / distanceSq : 0;
        const velocity = Math.max(
            -MAX_CARRIED_PROGRESS_VELOCITY,
            Math.min(MAX_CARRIED_PROGRESS_VELOCITY, projected * 1000),
        );
        animationRef.current = animate(0, 1, {
            type: 'spring',
            stiffness: CAMERA_SPRING.stiffness,
            damping: CAMERA_SPRING.damping,
            velocity,
            onUpdate: progress => {
                applyCamera({
                    x: from.x + (target.x - from.x) * progress,
                    y: from.y + (target.y - from.y) * progress,
                    scale: from.scale,
                });
                sampleCamera();
            },
            onComplete: () => {
                animationRef.current = null;
                applyCamera(target, true);
                sampleCamera();
            },
        });
    }, [applyCamera, cameraRef, reducedMotion, reserveBounds, sampleCamera, viewportRef]);

    useEffect(() => () => animationRef.current?.stop(), []);

    return { panTo, stopPan, animationRef };
};
