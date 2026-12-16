import { describe, expect, it } from 'vitest';
import { firstHeading, inlineOf, parseMarkdown } from '../../../src/utils/help/markdown';

describe('inlineOf', () => {
    it('leaves plain text in one piece', () => {
        expect(inlineOf('纯文本')).toEqual([{ kind: 'text', text: '纯文本' }]);
    });

    it('reads bold, code and links in the order they appear', () => {
        const spans = inlineOf('按下 **空格** 或 `Space`，见 [第二章](02-library.md)。');
        expect(spans.map(span => span.kind)).toEqual(['text', 'bold', 'text', 'code', 'text', 'link', 'text']);
        expect(spans[1]).toEqual({ kind: 'bold', text: '空格' });
        expect(spans[3]).toEqual({ kind: 'code', text: 'Space' });
        expect(spans[5]).toEqual({ kind: 'link', text: '第二章', href: '02-library.md' });
    });

    it('keeps an unmatched asterisk as text instead of swallowing it', () => {
        expect(inlineOf('2 * 3 = 6')).toEqual([{ kind: 'text', text: '2 * 3 = 6' }]);
    });
});

describe('parseMarkdown', () => {
    it('reads the three heading levels', () => {
        const blocks = parseMarkdown('# 标题\n\n正文\n\n## 小节\n\n### 更小\n');
        expect(blocks[0]).toEqual({ kind: 'heading', level: 1, text: '标题' });
        expect(blocks[1]).toEqual({ kind: 'paragraph', text: '正文' });
        expect(blocks[2]).toEqual({ kind: 'heading', level: 2, text: '小节' });
        expect(blocks[3]).toEqual({ kind: 'heading', level: 3, text: '更小' });
    });

    it('joins wrapped Chinese lines without a space and Latin lines with one', () => {
        expect(parseMarkdown('这是一句\n被折行的中文\n')).toEqual([{ kind: 'paragraph', text: '这是一句被折行的中文' }]);
        expect(parseMarkdown('one line\nand another\n')).toEqual([{ kind: 'paragraph', text: 'one line and another' }]);
    });

    it('keeps list nesting as depth and split ordered from unordered', () => {
        const blocks = parseMarkdown('- 一\n  - 一之下\n- 二\n\n1. 第一\n2. 第二\n');
        expect(blocks[0]).toEqual({
            kind: 'list',
            ordered: false,
            items: [
                { text: '一', depth: 0 },
                { text: '一之下', depth: 1 },
                { text: '二', depth: 0 },
            ],
        });
        expect(blocks[1]).toEqual({
            kind: 'list',
            ordered: true,
            items: [
                { text: '第一', depth: 0 },
                { text: '第二', depth: 0 },
            ],
        });
    });

    it('reads a pipe table and drops the separator row', () => {
        const blocks = parseMarkdown('| 键 | 用途 |\n| --- | --- |\n| Ctrl+S | 保存 |\n');
        expect(blocks).toEqual([{
            kind: 'table',
            header: ['键', '用途'],
            rows: [['Ctrl+S', '保存']],
        }]);
    });

    it('reads a quote and an image, and keeps the image path relative', () => {
        const blocks = parseMarkdown('> 一句提醒\n\n![七档信号牌](images/hifi-badges.webp)\n');
        expect(blocks[0]).toEqual({ kind: 'quote', text: '一句提醒' });
        expect(blocks[1]).toEqual({ kind: 'image', alt: '七档信号牌', src: 'images/hifi-badges.webp' });
    });

    it('keeps a line it does not understand as text rather than dropping it', () => {
        const blocks = parseMarkdown('```\n不是围栏\n```\n');
        expect(JSON.stringify(blocks)).toContain('不是围栏');
    });

    it('finds the first level-1 heading for a chapter title', () => {
        expect(firstHeading('\n\n# 从第一首歌开始\n\n正文\n')).toBe('从第一首歌开始');
        expect(firstHeading('## 只有二级标题\n')).toBe('只有二级标题');
        expect(firstHeading('没有标题\n')).toBeNull();
    });
});
