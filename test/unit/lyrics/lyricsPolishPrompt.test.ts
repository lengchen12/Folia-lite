import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as esm from '../../../shared/lyricsPolishPrompt.mjs';

// test/unit/lyrics/lyricsPolishPrompt.test.ts
// The same prompt exists twice: an .mjs for ESM callers and a .cjs for Electron's main process.
// Drift between them means the desktop build asks the model for something subtly different from
// anything else that uses this module, so parity is asserted here the way the segmentation prompt
// does it: by comparing outputs, not file text.

const cjs = createRequire(import.meta.url)('../../../shared/lyricsPolishPrompt.cjs');

const LINES = ['我想要说的话', 'Hello, world', '世界。'];

describe('lyrics polish prompt parity', () => {
    it('produces an identical system prompt in both module formats', () => {
        expect(cjs.buildPolishSystemPrompt()).toBe(esm.buildPolishSystemPrompt());
    });

    it('produces an identical source prompt in both module formats', () => {
        const meta = { title: '夜曲', artist: '周杰伦' };
        expect(cjs.buildPolishSourcePrompt(LINES, meta)).toBe(esm.buildPolishSourcePrompt(LINES, meta));
    });

    it('shares one schema and token budget', () => {
        expect(cjs.POLISH_JSON_SCHEMA).toEqual(esm.POLISH_JSON_SCHEMA);
        expect(cjs.POLISH_GEMINI_SCHEMA).toEqual(esm.POLISH_GEMINI_SCHEMA);
        expect(cjs.POLISH_SCHEMA_NAME).toBe(esm.POLISH_SCHEMA_NAME);
        expect(cjs.POLISH_MAX_OUTPUT_TOKENS).toBe(esm.POLISH_MAX_OUTPUT_TOKENS);
    });

    it('parses the same answer the same way', () => {
        const answer = JSON.stringify({ lines: ['我想要说的话。', 'Hello, world', '世界。'] });
        expect(cjs.parsePolishResponse(answer, LINES)).toEqual(esm.parsePolishResponse(answer, LINES));
    });

    it('plans the same chunks', () => {
        expect(cjs.planPolishChunks(130)).toEqual(esm.planPolishChunks(130));
    });
});

describe('buildPolishSourcePrompt', () => {
    it('states the line count twice and numbers every line', () => {
        const prompt = esm.buildPolishSourcePrompt(LINES, { title: '夜曲', artist: '周杰伦' });
        expect(prompt).toContain('Song: 夜曲 — 周杰伦');
        expect(prompt).toContain('exactly 3 strings');
        expect(prompt).toContain('1. 我想要说的话');
        expect(prompt).toContain('3. 世界。');
    });

    it('copes with a missing title or artist', () => {
        expect(esm.buildPolishSourcePrompt(LINES)).toContain('Song: (title unknown)');
        expect(esm.buildPolishSourcePrompt(LINES, { title: '夜曲' })).toContain('Song: 夜曲');
        expect(esm.buildPolishSourcePrompt(LINES, { title: '  ', artist: '  ' })).toContain('Song: (title unknown)');
    });
});

describe('parsePolishResponse', () => {
    it('trims lines, drops wrapping quotes and counts only real edits', () => {
        const raw = { lines: ['　我想要说的话。 ', '"Hello, world"', '世界。'] };
        const result = esm.parsePolishResponse(raw, ['我想要说的话', 'Hello, world', '世界。']);
        expect(result.lines).toEqual(['我想要说的话。', 'Hello, world', '世界。']);
        expect(result.changed).toBe(1);
        expect(result.rejections).toEqual([]);
    });

    it('unwraps a fenced JSON answer', () => {
        const raw = '```json\n{"lines": ["一", "二"]}\n```';
        expect(esm.parsePolishResponse(raw, ['一', '二']).lines).toEqual(['一', '二']);
    });

    it('finds the object when the model prefixes a sentence', () => {
        const raw = 'Here you go: {"lines": ["一", "二"]}';
        expect(esm.parsePolishResponse(raw, ['一', '二']).lines).toEqual(['一', '二']);
    });

    it('refuses a wrong line count instead of guessing', () => {
        expect(() => esm.parsePolishResponse({ lines: ['一'] }, ['一', '二']))
            .toThrow(/expected 2, got 1/);
    });

    it('keeps the original line when one answer is not usable', () => {
        const result = esm.parsePolishResponse({ lines: ['一', '', 42] }, ['一', '二', '三']);
        expect(result.lines).toEqual(['一', '二', '三']);
        expect(result.changed).toBe(0);
        expect(result.rejections).toEqual(['line 2: empty', 'line 3: not a string']);
    });

    it('refuses a response with no array at all', () => {
        expect(() => esm.parsePolishResponse({ text: 'nope' }, ['一'])).toThrow(/no lines array/);
        expect(() => esm.parsePolishResponse('not json', ['一'])).toThrow(/not JSON/);
    });
});

describe('planPolishChunks', () => {
    it('splits into runs that cover every line exactly once', () => {
        expect(esm.planPolishChunks(130)).toEqual([
            { start: 0, end: 60 },
            { start: 60, end: 120 },
            { start: 120, end: 130 },
        ]);
        expect(esm.planPolishChunks(0)).toEqual([]);
    });
});
