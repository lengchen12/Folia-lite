'use strict';

// electron/aiUsageLedger.cjs
// What the AI features have spent, recorded locally.
//
// DeepSeek (and every other provider we speak to) reports token counts on each answer; nothing on
// the provider's side can be asked for "what did this app spend today" — api.deepseek.com exposes
// only GET /user/balance, and the platform's own usage pages need a browser login, not an API key.
// So the counts are written down here as answers come back: one JSON line per request, then summed
// by calendar day, week, month and year for the settings page.
//
// The file lives in the app's user data directory, next to the other local state. It is append-only
// in normal use; old lines are dropped on load (MAX_AGE_DAYS) so it does not grow without bound.

const fs = require('node:fs');
const path = require('node:path');

/** Lines older than this are dropped when the file is read. Long enough for "this year". */
const MAX_AGE_DAYS = 400;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A finite, non-negative integer or 0. Token counts come from the network, so they are checked. */
const tokenCount = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0);

/**
 * The same four numbers whatever dialect the provider answered in: OpenAI-compatible `usage`,
 * Gemini's `usageMetadata`, Anthropic's `usage`. Returns null when the answer carried no counts at
 * all (some relays drop usage on streamed replies), so a request with nothing to record is skipped
 * rather than written down as zero.
 */
function normalizeUsage(raw) {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const picked = {};
    let prompt;
    let completion;
    let total;
    let cached;
    if (typeof raw.prompt_tokens === 'number' || typeof raw.completion_tokens === 'number') {
        prompt = tokenCount(raw.prompt_tokens);
        completion = tokenCount(raw.completion_tokens);
        total = tokenCount(raw.total_tokens);
        cached = tokenCount(raw.prompt_cache_hit_tokens)
      || tokenCount(raw.prompt_tokens_details && raw.prompt_tokens_details.cached_tokens);
    } else if (typeof raw.promptTokenCount === 'number' || typeof raw.candidatesTokenCount === 'number') {
        prompt = tokenCount(raw.promptTokenCount);
        completion = tokenCount(raw.candidatesTokenCount) + tokenCount(raw.thoughtsTokenCount);
        total = tokenCount(raw.totalTokenCount);
        cached = tokenCount(raw.cachedContentTokenCount);
    } else if (typeof raw.input_tokens === 'number' || typeof raw.output_tokens === 'number') {
        prompt = tokenCount(raw.input_tokens);
        completion = tokenCount(raw.output_tokens);
        total = prompt + completion;
        cached = tokenCount(raw.cache_read_input_tokens);
    } else if (typeof raw.total_tokens === 'number') {
    // A relay may drop the prompt/completion split but keep the total; the day's sum is still right.
        prompt = 0;
        completion = 0;
        total = tokenCount(raw.total_tokens);
        cached = 0;
    } else {
        return null;
    }
    if (!total) {
        total = prompt + completion;
    }
    if (!total) {
        return null;
    }
    picked.prompt = prompt;
    picked.completion = completion;
    picked.total = total;
    picked.cached = Math.min(cached, prompt);
    return picked;
}

const startOfDay = (date) => {
    const next = new Date(date);
    next.setHours(0, 0, 0, 0);
    return next.getTime();
};

/** Monday 00:00 local time: the week the settings page shows is a calendar week, not "last 7 days". */
const startOfWeek = (date) => {
    const next = new Date(startOfDay(date));
    const day = next.getDay();
    next.setDate(next.getDate() - ((day + 6) % 7));
    return next.getTime();
};

const startOfMonth = (date) => {
    const next = new Date(date);
    next.setHours(0, 0, 0, 0);
    next.setDate(1);
    return next.getTime();
};

const startOfYear = (date) => {
    const next = new Date(date);
    next.setHours(0, 0, 0, 0);
    next.setMonth(0, 1);
    return next.getTime();
};

const EMPTY_BUCKET = () => ({ calls: 0, prompt: 0, completion: 0, total: 0, cached: 0 });

/**
 * The limit check, as a pure function so it can be tested and read without the file.
 * `limit` 0 means "no limit"; otherwise the day is done once it is reached (not only once exceeded),
 * which is what "disable AI at the limit" has to mean.
 */
const aiDailyLimitState = ({ limit, used }) => {
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
    const safeUsed = tokenCount(used);
    const reached = safeLimit > 0 && safeUsed >= safeLimit;
    return {
        limit: safeLimit,
        used: safeUsed,
        remaining: safeLimit > 0 ? Math.max(0, safeLimit - safeUsed) : null,
        reached,
    };
};

/**
 * @param {{ filePath: string, now?: () => number, maxAgeDays?: number }} options
 */
function createAiUsageLedger({ filePath, now = () => Date.now(), maxAgeDays = MAX_AGE_DAYS }) {
    /** @type {Array<{at:number, task:string, provider:string, model:string, prompt:number, completion:number, total:number, cached:number}>} */
    let entries = null;
    let writeFailed = false;

    const newestFirst = (a, b) => b.at - a.at;

    const load = () => {
        if (entries) {
            return entries;
        }
        entries = [];
        let raw;
        try {
            raw = fs.readFileSync(filePath, 'utf8');
        } catch (error) {
            if (error && error.code !== 'ENOENT') {
                console.error('[ai-usage] could not read the usage file:', error);
            }
            return entries;
        }
        const cutoff = now() - maxAgeDays * DAY_MS;
        for (const line of raw.split('\n')) {
            if (!line.trim()) {
                continue;
            }
            let parsed;
            try {
                parsed = JSON.parse(line);
            } catch {
                continue;
            }
            if (!parsed || typeof parsed !== 'object' || typeof parsed.at !== 'number' || parsed.at < cutoff) {
                continue;
            }
            const total = tokenCount(parsed.total);
            if (!total) {
                continue;
            }
            entries.push({
                at: parsed.at,
                task: typeof parsed.task === 'string' ? parsed.task : 'unknown',
                provider: typeof parsed.provider === 'string' ? parsed.provider : 'unknown',
                model: typeof parsed.model === 'string' ? parsed.model : '',
                prompt: tokenCount(parsed.prompt),
                completion: tokenCount(parsed.completion),
                total,
                cached: tokenCount(parsed.cached),
            });
        }
        entries.sort(newestFirst);
        return entries;
    };

    const appendLine = (line) => {
        try {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.appendFileSync(filePath, `${line}\n`, 'utf8');
        } catch (error) {
            if (!writeFailed) {
                writeFailed = true;
                console.error('[ai-usage] could not append to the usage file:', error);
            }
        }
    };

    /**
   * Writes down one answered request. Returns the stored row, or null when the provider reported no
   * counts (nothing to write, and the average must not be pulled down by a zero).
   */
    const record = ({ task, provider, model, usage, at = now() }) => {
        const counts = normalizeUsage(usage);
        if (!counts) {
            return null;
        }
        const entry = {
            at: Math.round(at),
            task: typeof task === 'string' && task ? task : 'unknown',
            provider: typeof provider === 'string' && provider ? provider : 'unknown',
            model: typeof model === 'string' ? model : '',
            ...counts,
        };
        load().unshift(entry);
        appendLine(JSON.stringify(entry));
        return entry;
    };

    const sumSince = (startAt) => {
        const bucket = EMPTY_BUCKET();
        for (const entry of load()) {
            if (entry.at < startAt) {
                continue;
            }
            bucket.calls += 1;
            bucket.prompt += entry.prompt;
            bucket.completion += entry.completion;
            bucket.total += entry.total;
            bucket.cached += entry.cached;
        }
        return bucket;
    };

    /** The four windows plus the per-task breakdown the settings page shows. */
    const summary = ({ at = now() } = {}) => {
        const atMs = at instanceof Date ? at.getTime() : Number(at);
        const date = new Date(atMs);
        const tasks = [];
        const byTask = new Map();
        for (const entry of load()) {
            if (entry.at < startOfYear(date)) {
                continue;
            }
            let task = byTask.get(entry.task);
            if (!task) {
                task = { task: entry.task, calls: 0, total: 0, prompt: 0, completion: 0, cached: 0 };
                byTask.set(entry.task, task);
                tasks.push(task);
            }
            task.calls += 1;
            task.total += entry.total;
            task.prompt += entry.prompt;
            task.completion += entry.completion;
            task.cached += entry.cached;
        }
        tasks.sort((a, b) => b.total - a.total);
        const totalSince = (startAt) => sumSince(startAt).total;
        return {
            day: totalSince(startOfDay(date)),
            week: totalSince(startOfWeek(date)),
            month: totalSince(startOfMonth(date)),
            year: totalSince(startOfYear(date)),
            /** Per link: how many calls, and what one call costs on average. */
            tasks: tasks.map(task => ({
                task: task.task,
                calls: task.calls,
                total: task.total,
                average: task.calls > 0 ? Math.round(task.total / task.calls) : 0,
                prompt: task.prompt,
                completion: task.completion,
                cached: task.cached,
            })),
            updatedAt: new Date(atMs).toISOString(),
        };
    };

    return {
        filePath,
        record,
        summary,
        /** Tokens recorded for the local day `at` falls in. */
        todayTokens: (at = now()) => sumSince(startOfDay(new Date(at))).total,
    };
}

module.exports = {
    MAX_AGE_DAYS,
    aiDailyLimitState,
    createAiUsageLedger,
    normalizeUsage,
    startOfDay,
    startOfMonth,
    startOfWeek,
    startOfYear,
};
