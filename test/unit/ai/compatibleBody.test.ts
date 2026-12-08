import { describe, expect, it } from 'vitest';
import { buildCompatibleBody } from '../../../shared/ai/compatibleBody.mjs';

// Plain JSON mode (`response_format: { type: 'json_object' }`) is refused by DeepSeek and other
// compatible endpoints unless the prompt says "json". The body builder adds that reminder itself,
// so a task whose prompt forgets it still works on those providers.

const adapter = { tokenField: 'max_tokens', temperature: { min: 0, max: 2 } };

const ask = (systemPrompt: string) => buildCompatibleBody(adapter as never, {
    task: 'today-review',
    model: 'deepseek-chat',
    attempt: { params: {} },
    systemPrompt,
    sourcePrompt: '1. "song" — artist',
    schema: { type: 'object' },
    schemaName: 'today_review',
});

describe('a request in plain JSON mode', () => {
    it('says json itself when the prompt never does', () => {
        const body = ask('Write one short essay about the songs of the day.');

        expect(body.response_format).toEqual({ type: 'json_object' });
        expect(body.messages[0]).toEqual({
            role: 'system',
            content: 'Write one short essay about the songs of the day.\nReply with a single JSON object.',
        });
    });

    it('leaves a prompt that already mentions json alone', () => {
        const prompt = 'Write one essay.\nReply with JSON only: {"review": "..."}.';
        const body = ask(prompt);
        const sent = body.messages[0] as { role: string; content: string };

        expect(sent.content).toBe(prompt);
        expect(sent.content).not.toContain('Reply with a single JSON object.');
    });

    it('counts the user prompt too, and the bare test task sends no format at all', () => {
        const body = buildCompatibleBody(adapter as never, {
            task: 'today-review',
            model: 'deepseek-chat',
            attempt: { params: {} },
            systemPrompt: 'Write one essay.',
            sourcePrompt: 'Answer as json: {"review": "..."}',
        });
        expect((body.messages[0] as { content: string }).content).toBe('Write one essay.');

        const bare = buildCompatibleBody(adapter as never, {
            task: 'test',
            model: 'deepseek-chat',
            attempt: { params: {} },
            sourcePrompt: 'hello',
        });
        expect(bare.response_format).toBeUndefined();
        expect(bare.messages).toEqual([{ role: 'user', content: 'hello' }]);
    });
});
