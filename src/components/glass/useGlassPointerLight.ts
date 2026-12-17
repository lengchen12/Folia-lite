// src/components/glass/useGlassPointerLight.ts
// 指针光斑与按压光池：把指针位置写进宿主的 CSS 变量（--glass-light-*、--glass-press），
// 不经过 React state，也不改任何业务状态；玻璃表面层在 CSS 里消费这些变量。
import { useLayoutEffect, type RefObject } from 'react';

export function useGlassPointerLight(
    targetRef: RefObject<HTMLElement | null>,
    enabled: boolean,
): void {
    useLayoutEffect(() => {
        if (!enabled || typeof window === 'undefined') return;
        let frame = 0;
        let pending: { x: number; y: number } | null = null;
        let inside = false;
        let pressed = false;
        // 宿主由 ref 指代；effect 期间可能随重挂载变化，缓存一份供事件与清理使用，
        // 避免清理函数里读取可能已指向新节点的 targetRef.current。
        let element: HTMLElement | null = targetRef.current;
        const syncElement = () => {
            element = targetRef.current;
            return element;
        };

        const writeVar = (name: string, value: string) => {
            syncElement()?.style.setProperty(name, value);
        };

        const writeSpot = () => {
            frame = 0;
            const current = syncElement();
            if (!current || !pending) return;
            current.style.setProperty('--glass-light-x', `${pending.x.toFixed(1)}%`);
            current.style.setProperty('--glass-light-y', `${pending.y.toFixed(1)}%`);
            current.style.setProperty('--glass-light-o', '1');
            pending = null;
        };

        const clearSpot = () => {
            pending = null;
            if (frame !== 0) {
                cancelAnimationFrame(frame);
                frame = 0;
            }
            writeVar('--glass-light-o', '0');
            if (pressed) {
                pressed = false;
                writeVar('--glass-press', '0');
            }
        };

        const updateSpot = (event: PointerEvent) => {
            const current = syncElement();
            if (!current) return;
            const rect = current.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            pending = {
                x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
                y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
            };
            if (frame === 0) frame = requestAnimationFrame(writeSpot);
        };

        const onPointerMove = (event: PointerEvent) => {
            if (event.pointerType === 'touch') return;
            const current = syncElement();
            if (!current) return;
            if (!current.contains(event.target as Node)) {
                if (inside) {
                    inside = false;
                    clearSpot();
                }
                return;
            }
            inside = true;
            updateSpot(event);
        };

        const onPointerDown = (event: PointerEvent) => {
            if (event.pointerType === 'touch' || event.button !== 0) return;
            const current = syncElement();
            if (!current || !current.contains(event.target as Node)) return;
            inside = true;
            pressed = true;
            current.style.setProperty('--glass-press', '1');
            updateSpot(event);
        };

        const onPointerUp = () => {
            if (!pressed) return;
            pressed = false;
            writeVar('--glass-press', '0');
        };

        window.addEventListener('pointermove', onPointerMove, { passive: true });
        window.addEventListener('pointerdown', onPointerDown, { passive: true });
        window.addEventListener('pointerup', onPointerUp, { passive: true });
        window.addEventListener('pointercancel', onPointerUp, { passive: true });
        window.addEventListener('blur', onPointerUp);
        return () => {
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
            window.removeEventListener('blur', onPointerUp);
            if (frame !== 0) cancelAnimationFrame(frame);
            if (element) {
                element.style.removeProperty('--glass-light-x');
                element.style.removeProperty('--glass-light-y');
                element.style.removeProperty('--glass-light-o');
                element.style.removeProperty('--glass-press');
            }
        };
    }, [enabled, targetRef]);
}
