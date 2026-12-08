import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { AI_TASKS } from '../../../shared/ai/aiTasks.mjs';

// test/unit/electron/aiTextClientTaskGate.test.ts
// Every ask the app can send has to be on the client's own list of JSON tasks. That list is a
// second copy of AI_TASKS: 'romanize' was added to the shared budgets but not to this copy, so
// step 2's reading button failed with "Unknown AI task: romanize" before a single byte was sent,
// on every provider, for a day. The gate is checked here against the shared list so the next ask
// cannot be forgotten.

const client = createRequire(import.meta.url)('../../../electron/aiTextClient.cjs');

const store = {
    get: (key: string) => ({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'test-key' } as Record<string, unknown>)[key],
};

/** A fake fetch that answers with a JSON object and counts how many requests reached it. */
const answered = () => {
    let calls = 0;
    const customFetch = async () => {
        calls += 1;
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] });
    };
    return { customFetch, calls: () => calls };
};

describe('the AI task gate', () => {
    it('accepts every task the app can ask for', async () => {
        for (const task of AI_TASKS) {
            // The connection test builds its own request and never goes through this path.
            if (task === 'test') continue;
            const fetch = answered();
            const answer = await client.runAiJsonCompletion({
                store,
                task,
                systemPrompt: 'sys',
                sourcePrompt: 'src',
                customFetch: fetch.customFetch,
                answerTokens: 512,
            });
            expect(answer, task).toBeTypeOf('string');
            expect(fetch.calls(), task).toBe(1);
        }
    });

    it('still refuses a task nobody registered', async () => {
        const fetch = answered();
        await expect(client.runAiJsonCompletion({
            store,
            task: 'not-a-task',
            systemPrompt: 'sys',
            sourcePrompt: 'src',
            customFetch: fetch.customFetch,
            answerTokens: 512,
        })).rejects.toThrow('Unknown AI task: not-a-task');
    });
});
