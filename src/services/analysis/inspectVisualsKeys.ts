// src/services/analysis/inspectVisualsKeys.ts
// The storage-key prefix of the whole-song waveform / phase visuals. A module of its own, importing
// nothing, so services/repositories/cacheRepository.ts and cacheUsage.ts can route and categorise
// these rows without importing the service that writes them.

/** Version of the stored visuals. Bumped when a computation change makes old rows wrong. */
export const INSPECT_VISUALS_VERSION = 1;

/** `inspect_visuals_<analysisKey>_v1`, alongside the automix profiles and beat lists. */
export const INSPECT_VISUALS_PREFIX = 'inspect_visuals_';

export const inspectVisualsCacheKey = (analysisKey: string): string =>
    `${INSPECT_VISUALS_PREFIX}${analysisKey}_v${INSPECT_VISUALS_VERSION}`;

/** Whether `key` is a stored whole-song waveform / phase visual. */
export const isInspectVisualsKey = (key: string): boolean => key.startsWith(INSPECT_VISUALS_PREFIX);
