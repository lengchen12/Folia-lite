import { describe, expect, it } from 'vitest';
import {
    INSPECT_VISUALS_PREFIX,
    INSPECT_VISUALS_VERSION,
    inspectVisualsCacheKey,
    isInspectVisualsKey,
} from '@/services/analysis/inspectVisualsKeys';
import { getCacheTableName } from '@/services/repositories/cacheRepository';
import { matchesCategory } from '@/services/repositories/cacheUsage';

// test/unit/analysis/inspectVisualsCache.test.ts
// C5: the waveform / phase rows live in metadata_cache and are cleared with the analysis category,
// like automix profiles and beat grids.

describe('inspect visuals cache registration', () => {
    const key = inspectVisualsCacheKey('some-analysis-key');

    it('builds the versioned key under the registered prefix', () => {
        expect(INSPECT_VISUALS_VERSION).toBe(1);
        expect(key).toBe(`${INSPECT_VISUALS_PREFIX}some-analysis-key_v1`);
        expect(isInspectVisualsKey(key)).toBe(true);
        expect(isInspectVisualsKey('automix_profile_x')).toBe(false);
    });

    it('routes the rows to metadata_cache', () => {
        expect(getCacheTableName(key)).toBe('metadata_cache');
    });

    it('counts and clears them with the analysis category only', () => {
        expect(matchesCategory(key, 'analysis')).toBe(true);
        expect(matchesCategory(key, 'lyrics')).toBe(false);
        expect(matchesCategory(key, 'cover')).toBe(false);
        expect(matchesCategory(key, 'media')).toBe(false);
    });
});
