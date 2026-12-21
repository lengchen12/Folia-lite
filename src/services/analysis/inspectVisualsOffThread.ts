import {
    computeInspectVisuals,
    type InspectVisuals,
    type InspectVisualsInput,
} from './inspectVisuals';

// src/services/analysis/inspectVisualsOffThread.ts
// The whole-song visuals, asked for on a worker when there is one.
//
// Every path ends in the identical function, so "no worker" and "worker failed" are the same answer
// computed elsewhere. One worker is kept for the session, like the automix analysis worker: a
// four-minute track is one job, and the service already de-duplicates per track.

interface Reply {
    id: number;
    result?: InspectVisuals;
    error?: string;
}

let worker: Worker | null = null;
/** Set once the worker cannot be had or has failed; from then on everything runs in place. */
let offThreadDeclined = false;
let nextId = 0;
const pending = new Map<number, (reply: Reply) => void>();

const decline = (why: string) => {
    if (!offThreadDeclined) console.warn(`[InspectVisuals] computing on the main thread instead: ${why}`);
    offThreadDeclined = true;
    worker?.terminate();
    worker = null;
    for (const settle of pending.values()) settle({ id: -1, error: why });
    pending.clear();
};

const ensureWorker = (): Worker | null => {
    if (offThreadDeclined) return null;
    if (worker) return worker;
    if (typeof Worker === 'undefined') {
        // The Node test environment, and any browser old enough not to matter.
        offThreadDeclined = true;
        return null;
    }
    try {
        worker = new Worker(new URL('../../workers/inspectVisuals.worker.ts', import.meta.url), {
            type: 'module',
        });
    } catch (error) {
        decline(String(error));
        return null;
    }
    worker.onmessage = (event: MessageEvent<Reply>) => {
        const settle = pending.get(event.data.id);
        if (!settle) return;
        pending.delete(event.data.id);
        settle(event.data);
    };
    worker.onerror = (event) => decline(event.message || 'worker error');
    return worker;
};

/** Runs `computeInspectVisuals` on the worker; falls back to this thread when there is none. */
export const computeInspectVisualsOffThread = async (input: InspectVisualsInput): Promise<InspectVisuals> => {
    if (!offThreadDeclined) {
        const active = ensureWorker();
        if (active) {
            const id = (nextId += 1);
            const reply = await new Promise<Reply>((resolve) => {
                pending.set(id, resolve);
                try {
                    active.postMessage({ id, input });
                } catch (error) {
                    pending.delete(id);
                    decline(String(error));
                    resolve({ id, error: String(error) });
                }
            });
            if (!reply.error && reply.result) return reply.result;
        }
    }
    return computeInspectVisuals(input);
};

/** Test-only: forgets the worker and the declined state so a test can exercise both branches. */
export const resetInspectVisualsOffThreadForTests = (): void => {
    worker?.terminate();
    worker = null;
    offThreadDeclined = false;
    for (const settle of pending.values()) settle({ id: -1, error: 'reset' });
    pending.clear();
    nextId = 0;
};
