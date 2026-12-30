import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const prompts = require('../../../electron/yearReviewPrompts.cjs') as {
    buildYearReviewLinesSystemPrompt: (scope?: string) => string;
    buildYearReviewLetterSystemPrompt: (scope?: string) => string;
    buildYearReviewAnthemSystemPrompt: (scope?: string) => string;
    buildYearReviewUnheardSystemPrompt: (scope?: string) => string;
    buildYearReviewSourcePrompt: (input: Record<string, unknown>) => string;
};

// 年度盘点的“年度”和“生涯”共用同一套 prompt 构建器，最容易漏改的就是残留的 this year / all year。
describe('year review prompts: scope wording', () => {
    it('开篇/页面提示区分年度与生涯', () => {
        const year = prompts.buildYearReviewLinesSystemPrompt('year');
        const career = prompts.buildYearReviewLinesSystemPrompt('career');
        expect(year).toContain('yearly listening review');
        expect(year).toContain('the whole year');
        expect(career).toContain('whole-career listening review');
        expect(career).not.toContain('yearly listening review');
        expect(career).not.toContain('the whole year');
    });

    it('信与“没听过的歌”不混用年度措辞', () => {
        const letter = prompts.buildYearReviewLetterSystemPrompt('career');
        const unheard = prompts.buildYearReviewUnheardSystemPrompt('career');
        expect(letter).toContain('whole-career');
        expect(letter).not.toContain('all year');
        expect(unheard).toContain('whole-career');
        expect(unheard).not.toContain('all year');
        expect(prompts.buildYearReviewLetterSystemPrompt('year')).toContain('all year');
        expect(prompts.buildYearReviewUnheardSystemPrompt('year')).toContain('all year');
    });

    it('年度之歌在生涯模式下改成 all time 且不再说 all year', () => {
        const year = prompts.buildYearReviewAnthemSystemPrompt('year');
        const career = prompts.buildYearReviewAnthemSystemPrompt('career');
        expect(year).toContain('song of the year');
        expect(year).toContain('all year');
        expect(career).toContain('most played song of all time');
        expect(career).toContain('listening history');
        expect(career).not.toContain('song of the year');
        expect(career).not.toContain('all year');
    });

    it('source prompt 按 scope 传全年/生涯事实与 anthem 标签', () => {
        const pages = [{ key: 'span', facts: '100 plays' }];
        const year = prompts.buildYearReviewSourcePrompt({
            scope: 'year', year: 2024, pages, songs: [], part: 'pages', wantOpening: true,
        });
        expect(year).toContain('Year: 2024');
        expect(year).not.toContain('Scope: career');
        expect(year).toContain('Opening: one line for the year');
        expect(year).toContain('Page "span": 100 plays');

        const day = Date.UTC(2026, 0, 1) / 86400000;
        const career = prompts.buildYearReviewSourcePrompt({
            scope: 'career', throughDay: day, pages, songs: [], part: 'pages', wantOpening: false,
        });
        expect(career).toContain('Scope: career (all time through 2026-01-01)');
        expect(career).not.toContain('Year: ');
        expect(career).toContain('not needed this time');
        expect(prompts.buildYearReviewSourcePrompt({
            scope: 'career', pages: [], songs: [], part: 'anthem',
            song: { title: 'Alpha', artist: 'Ann' }, lyrics: 'line',
        })).toContain('Most played song of all time: "Alpha" - Ann');
        expect(prompts.buildYearReviewSourcePrompt({
            scope: 'year', year: 2024, pages: [], songs: [], part: 'anthem',
            song: { title: 'Alpha', artist: 'Ann' }, lyrics: 'line',
        })).toContain('Song of the year: "Alpha" - Ann');
        expect(prompts.buildYearReviewSourcePrompt({
            scope: 'career', pages: [], songs: [], part: 'unheard', facts: 'Artist (3 plays)',
        })).toContain('Artist (3 plays)');
    });
});
