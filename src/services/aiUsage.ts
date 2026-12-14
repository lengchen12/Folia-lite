// src/services/aiUsage.ts
// The renderer's view of the token ledger main keeps in userData/ai-usage.jsonl. Main owns both the
// arithmetic and the clock: the page only formats what it is given, so a report drawn at 00:00:01
// and one drawn at noon show the same day boundary.

/** One task's line in the report. */
export type AiUsageTaskSummary = {
    task: string;
    calls: number;
    prompt: number;
    completion: number;
    cached: number;
    total: number;
    average: number;
};

export type AiUsageSummary = {
    day: number;
    week: number;
    month: number;
    year: number;
    tasks: AiUsageTaskSummary[];
    updatedAt: string | null;
    /** 0 means no limit. */
    limit: number;
};

/** The provider the page offers. Only DeepSeek for now: its token counts are what the ledger records. */
export const AI_USAGE_PROVIDERS = ['deepseek'] as const;
export type AiUsageProvider = (typeof AI_USAGE_PROVIDERS)[number];

/**
 * The daily-limit field counts 100 000 tokens per unit: 10 means 1 000 000, which reads better than
 * a seven-digit number. Only the field works in units — everything stored and enforced is tokens.
 */
export const AI_LIMIT_UNIT_TOKENS = 100_000;
export const AI_LIMIT_MAX_TOKENS = 1_000_000_000;

/** Tokens → what the field shows (two decimals at most, so an old odd value still displays). */
export const limitToUnits = (tokens: number): number => Math.round((Math.max(0, tokens) / AI_LIMIT_UNIT_TOKENS) * 100) / 100;

/** What the field shows → tokens, rounded to the nearest 100 000. */
export const unitsToLimit = (units: number): number => Math.round(Math.max(0, units) * AI_LIMIT_UNIT_TOKENS);

/** Reads the ledger. Returns null when the bridge is missing (a build from before this page). */
export const readAiUsageSummary = async (): Promise<AiUsageSummary | null> => {
    const bridge = window.electron?.getAiUsageSummary;
    if (!bridge) {
        return null;
    }
    return bridge();
};

/**
 * Stores a daily token limit. 0 means "no limit". Throws with main's message when the number is not
 * a whole non-negative one, so the page can show it beside the field.
 */
export const saveAiDailyTokenLimit = async (limit: number): Promise<number> => {
    const bridge = window.electron?.setAiDailyTokenLimit;
    if (!bridge) {
        throw new Error('This build cannot store an AI token limit');
    }
    const result = await bridge(limit);
    return result.limit;
};
