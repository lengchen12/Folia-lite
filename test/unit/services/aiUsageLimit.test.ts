import { describe, expect, it } from 'vitest';
import { AI_LIMIT_MAX_TOKENS, AI_LIMIT_UNIT_TOKENS, limitToUnits, unitsToLimit } from '../../../src/services/aiUsage';

// test/unit/services/aiUsageLimit.test.ts
// The daily-limit field counts 100 000 tokens per unit, while what main stores and enforces is
// tokens. These are the two conversions, including values written before the unit changed.

describe('daily limit units', () => {
    it('shows 500 000 as 5, and saves 10 as one million', () => {
        expect(AI_LIMIT_UNIT_TOKENS).toBe(100_000);
        expect(AI_LIMIT_MAX_TOKENS).toBe(1_000_000_000);
        expect(limitToUnits(500_000)).toBe(5);
        expect(unitsToLimit(10)).toBe(1_000_000);
    });

    it('keeps an odd value from before the change and rounds a typed one to the nearest 100 000', () => {
        expect(limitToUnits(555_000)).toBe(5.55);
        expect(unitsToLimit(5.55)).toBe(555_000);
        expect(unitsToLimit(0)).toBe(0);
        expect(limitToUnits(0)).toBe(0);
    });

    it('never goes below zero', () => {
        expect(limitToUnits(-5)).toBe(0);
        expect(unitsToLimit(-5)).toBe(0);
    });
});
