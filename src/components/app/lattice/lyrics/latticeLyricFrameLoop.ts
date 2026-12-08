// src/components/app/lattice/lyrics/latticeLyricFrameLoop.ts
import { createForegroundFrameGate } from '../../../visualizer/frameBudget';

// One demand-driven loop; paused and hidden cards never keep a background ticker alive.
//
// It also owns a frame gate: with a panel or a settings page over the card, or with the card fully
// covered, most frames are skipped without stopping the loop. Skipped frames are not thrown away —
// `previous` stays on the last drawn frame, so the next drawn frame receives the time that passed in
// between (the draw cap keeps a long gap from making the springs jump).
export type LatticeLyricFrameGate = { shouldDraw: (nowMs: number) => boolean; dispose: () => void };

export function createLatticeLyricFrameLoop(draw: (delta: number) => boolean,
    request: (callback: FrameRequestCallback) => number = requestAnimationFrame,
    cancel: (id: number) => void = cancelAnimationFrame,
    gate: LatticeLyricFrameGate = createForegroundFrameGate()) {
    let frame: number | null = null, previous = 0, visible = true, destroyed = false;
    const tick: FrameRequestCallback = time => {
        frame = null;
        if (destroyed || !visible) return;
        if (!gate.shouldDraw(time)) { wake(); return; }
        const delta = previous ? Math.min(0.05, (time - previous) / 1000) : 1 / 60;
        previous = time;
        if (draw(delta)) wake();
    };
    const wake = () => {
        if (!destroyed && visible && frame === null) frame = request(tick);
    };
    const stop = () => { if (frame !== null) cancel(frame); frame = null; previous = 0; };
    return { wake,
        setVisible(value: boolean) { visible = value; if (value) wake(); else stop(); },
        destroy() { destroyed = true; stop(); gate.dispose(); },
    };
}
