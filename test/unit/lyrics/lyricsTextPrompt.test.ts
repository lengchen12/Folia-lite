import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as esm from '../../../shared/lyricsTextPrompt.mjs';

// test/unit/lyrics/lyricsTextPrompt.test.ts
// The same prompts exist twice: an .mjs for ESM callers and a .cjs for Electron's main process.
// Drift between them means the desktop build asks the model for something subtly different from
// anything else that uses this module, so parity is asserted here the way the polish prompt does it:
// by comparing outputs, not file text.

const cjs = createRequire(import.meta.url)('../../../shared/lyricsTextPrompt.cjs');

const LINES = ['我想要说的话', 'Hello, world', '世界。'];

describe('lyric text prompt parity', () => {
    it('produces an identical lookup prompt in both module formats', () => {
        expect(cjs.buildLookupSystemPrompt()).toBe(esm.buildLookupSystemPrompt());
        const meta = { title: '夜曲', artist: '周杰伦', durationMs: 227000 };
        expect(cjs.buildLookupSourcePrompt(meta)).toBe(esm.buildLookupSourcePrompt(meta));
    });

    it('produces an identical translate prompt in both module formats', () => {
        expect(cjs.buildTranslateSystemPrompt('English')).toBe(esm.buildTranslateSystemPrompt('English'));
        expect(cjs.buildTranslateSourcePrompt(LINES, 'English')).toBe(esm.buildTranslateSourcePrompt(LINES, 'English'));
        const context = { title: 'Катюша', artist: 'Русский хор', album: 'Песни' };
        expect(cjs.buildTranslateSystemPrompt('Chinese', context))
            .toBe(esm.buildTranslateSystemPrompt('Chinese', context));
        expect(cjs.buildTranslateSourcePrompt(LINES, 'Chinese', context))
            .toBe(esm.buildTranslateSourcePrompt(LINES, 'Chinese', context));
    });

    it('asks the model to identify non-English source languages', () => {
        for (const prompt of [
            esm.buildTranslateSystemPrompt('Chinese', { title: 'Катюша' }),
            cjs.buildTranslateSystemPrompt('Chinese', { title: 'Катюша' }),
        ]) {
            const flat = prompt.replace(/\s+/g, ' ');
            expect(flat).toContain('Russian, Indonesian');
            expect(flat).toContain('never assume a Latin-script line is English');
            expect(flat).toContain('Identify the source language from the lyrics themselves');
        }
        expect(esm.buildTranslateSourcePrompt(LINES, 'Chinese', { title: 'Катюша' }).replace(/\s+/g, ' '))
            .toContain('Identify the source language from the lyrics themselves');
    });

    it('shares the schemas and the token budget', () => {
        expect(cjs.LOOKUP_JSON_SCHEMA).toEqual(esm.LOOKUP_JSON_SCHEMA);
        expect(cjs.LOOKUP_GEMINI_SCHEMA).toEqual(esm.LOOKUP_GEMINI_SCHEMA);
        expect(cjs.TRANSLATE_JSON_SCHEMA).toEqual(esm.TRANSLATE_JSON_SCHEMA);
        expect(cjs.TRANSLATE_GEMINI_SCHEMA).toEqual(esm.TRANSLATE_GEMINI_SCHEMA);
        expect(cjs.TEXT_MAX_OUTPUT_TOKENS).toBe(esm.TEXT_MAX_OUTPUT_TOKENS);
    });
});

describe('parseLookupResponse', () => {
    it('accepts a plausible answer and normalizes the lines', () => {
        const lines = Array.from({ length: 60 }, (_, index) => `${index + 1}. 第 ${index} 句`);
        const parsed = esm.parseLookupResponse(
            { found: true, confidence: 'high', lines },
            { durationMs: 240000 },
        );
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.lines[0]).toBe('第 0 句');
        expect(parsed.confidence).toBe('high');
    });

    it('treats "found: false" as not-found rather than a failure to parse', () => {
        const parsed = esm.parseLookupResponse({ found: false, confidence: 'low', lines: [] });
        expect(parsed).toEqual({ ok: false, failure: 'not-found' });
    });

    it('unwraps a fenced JSON answer', () => {
        const parsed = esm.parseLookupResponse('```json\n{"found": false, "confidence": "low", "lines": []}\n```');
        expect(parsed).toEqual({ ok: false, failure: 'not-found' });
    });

    it('rejects text whose line count cannot match the duration', () => {
        const parsed = esm.parseLookupResponse(
            { found: true, confidence: 'high', lines: ['one', 'two'] },
            { durationMs: 240000 },
        );
        expect(parsed).toEqual({ ok: false, failure: 'unusable' });
    });

    it('keeps a low-confidence answer so the UI can warn about it', () => {
        const lines = Array.from({ length: 80 }, (_, index) => `line ${index}`);
        const parsed = esm.parseLookupResponse({ found: true, confidence: 'low', lines }, { durationMs: 240000 });
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.confidence).toBe('low');
    });

    it('drops answers that are not usable text at all', () => {
        expect(esm.parseLookupResponse('not json at all')).toEqual({ ok: false, failure: 'unusable' });
        expect(esm.parseLookupResponse({ found: true, confidence: 'high', lines: ['only one'] }))
            .toEqual({ ok: false, failure: 'not-found' });
    });
});

describe('parseTranslateResponse', () => {
    it('pairs translations with the lines they came from', () => {
        const parsed = esm.parseTranslateResponse({ translations: ['a', 'b', 'c'] }, LINES);
        expect(parsed).toEqual({ ok: true, translations: ['a', 'b', 'c'] });
    });

    it('rejects a shifted or truncated answer', () => {
        expect(esm.parseTranslateResponse({ translations: ['a', 'b'] }, LINES))
            .toEqual({ ok: false, failure: 'unusable' });
    });

    it('allows an empty translation for a silent line', () => {
        const parsed = esm.parseTranslateResponse({ translations: ['a', '', 'c'] }, LINES);
        expect(parsed).toEqual({ ok: true, translations: ['a', '', 'c'] });
    });
});

describe('bilingual split prompt', () => {
    it('keeps the prompt and schema identical in both module formats', () => {
        expect(cjs.buildBilingualSplitSystemPrompt('zh')).toBe(esm.buildBilingualSplitSystemPrompt('zh'));
        expect(cjs.buildBilingualSplitSystemPrompt('ru')).toBe(esm.buildBilingualSplitSystemPrompt('ru'));
        expect(cjs.buildBilingualSplitSourcePrompt(LINES)).toBe(esm.buildBilingualSplitSourcePrompt(LINES));
        expect(cjs.SPLIT_BILINGUAL_JSON_SCHEMA).toEqual(esm.SPLIT_BILINGUAL_JSON_SCHEMA);
        expect(cjs.SPLIT_BILINGUAL_GEMINI_SCHEMA).toEqual(esm.SPLIT_BILINGUAL_GEMINI_SCHEMA);
    });

    it('tells the model not to judge the source language by script alone', () => {
        const prompt = esm.buildBilingualSplitSystemPrompt('zh');
        expect(prompt).toContain('Chinese');
        expect(prompt).toContain('information lines');
        expect(prompt).toContain('kind');
        expect(prompt).toContain('not by script alone');
        expect(prompt).toContain('Japanese lyrics contain kanji and kana');
        expect(prompt).toContain('Never translate, rewrite, invent');
        expect(esm.buildBilingualSplitSourcePrompt(LINES)).toContain('all 3 rows of this song');
    });

    it('parses split rows and rejects a shifted count', () => {
        expect(esm.parseBilingualSplitResponse({
            rows: [
                { kind: 'lyric', source: '水面に散った 琥珀の枯れ葉を', translation: '若能抵达你身边' },
                { kind: 'info', source: '作词：某人', translation: '' },
            ],
        }, ['水面に散った 琥珀の枯れ葉を若能抵达你身边', '作词：某人'])).toEqual({
            ok: true,
            rows: [
                { kind: 'lyric', source: '水面に散った 琥珀の枯れ葉を', translation: '若能抵达你身边' },
                { kind: 'info', source: '作词：某人', translation: '' },
            ],
        });
        expect(esm.parseBilingualSplitResponse({ rows: [{ kind: 'lyric', source: 'a', translation: 'b' }] }, ['a', 'b']))
            .toEqual({ ok: false, failure: 'unusable' });
        expect(esm.parseBilingualSplitResponse({ rows: [{ source: 'a', translation: 'b' }] }, ['a']))
            .toEqual({ ok: false, failure: 'unusable' });
        expect(esm.parseBilingualSplitResponse('not json', ['a']))
            .toEqual({ ok: false, failure: 'unusable' });
    });
});
