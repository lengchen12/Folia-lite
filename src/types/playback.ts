// Where a queued song comes from. This build plays files on disk only, so the
// union has a single arm: keep the wrapper shape because persisted queues carry
// it and because a second source stays cheap to add back.
export type PlaybackSourceRef = { kind: 'local'; mediaId: string };

/**
 * How the queue in the player got there. Three modes draw a queue on demand; anything else
 * (an album, a folder, a single song, the remote window) leaves it null. The wall uses this to
 * decide which mode node stays lit, so it must change together with the queue, never on its own.
 */
export type MachineQueueMode = 'shuffle' | 'familiar' | 'stranger';

export type PlaybackQueueSource = MachineQueueMode | null;

/** What the app should build on launch. `off` means leave the player empty. */
export type StartupQueueMode = 'off' | MachineQueueMode;
