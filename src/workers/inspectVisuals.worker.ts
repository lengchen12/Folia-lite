import { computeInspectVisuals, type InspectVisualsInput } from '../services/analysis/inspectVisuals';

// src/workers/inspectVisuals.worker.ts
// Whole-song waveform / transient / stereo visuals, off the thread that paints.
//
// The computation is a pure function over Float32Arrays, which is the only reason this file can be
// this short: nothing about it touches the DOM, the audio graph or the Electron bridge. The caller
// (services/analysis/inspectVisualsService.ts) reads and decodes the track on the main thread and
// hands over plain channel arrays, so the browser build reaches exactly the same code.

type Request = { id: number; input: InspectVisualsInput };

self.onmessage = (event: MessageEvent<Request>) => {
    const { id, input } = event.data;
    try {
        const result = computeInspectVisuals(input);
        // Transferred rather than copied: the buffers were created for this reply and this side has
        // no further use for them.
        self.postMessage({ id, result }, {
            transfer: [
                result.peakMin.buffer,
                result.peakMax.buffer,
                result.rms.buffer,
                result.transients.buffer,
                result.gonio.buffer,
            ],
        });
    } catch (error) {
        // Answered rather than thrown: the client's fallback runs the same function on the main
        // thread, so a failure here costs only the move off-thread.
        self.postMessage({ id, error: String(error) });
    }
};
