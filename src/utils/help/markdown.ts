// src/utils/help/markdown.ts
// The tutorial articles under `docs/help/` are plain Markdown, written for both the repository and
// the in-app help page. The app has no Markdown dependency and is not going to take one just for
// this, so this is the small subset the articles actually use: ATX headings, paragraphs, ordered and
// unordered lists (one level of nesting), pipe tables, block quotes, images, and inline bold, code
// and links. Anything else is kept as text instead of being dropped — a tutorial that silently loses
// a sentence is worse than one that shows its asterisks.

export type MdInline =
    | { kind: 'text'; text: string }
    | { kind: 'bold'; text: string }
    | { kind: 'code'; text: string }
    | { kind: 'link'; text: string; href: string };

export type MdListItem = { text: string; depth: number };

export type MdBlock =
    | { kind: 'heading'; level: 1 | 2 | 3; text: string }
    | { kind: 'paragraph'; text: string }
    | { kind: 'list'; ordered: boolean; items: MdListItem[] }
    | { kind: 'table'; header: string[]; rows: string[][] }
    | { kind: 'quote'; text: string }
    | { kind: 'image'; alt: string; src: string };

const HEADING = /^(#{1,3})\s+(.*)$/;
const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const IMAGE = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/;
const QUOTE = /^>\s?(.*)$/;

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/g;

/** Whether a character reads better without a space before the next one. */
const CJK = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;

const joinLines = (lines: readonly string[]): string => {
    let out = '';
    for (const line of lines) {
        if (!out) {
            out = line;
            continue;
        }
        const left = out.slice(-1);
        const right = line.slice(0, 1);
        out += CJK.test(left) && CJK.test(right) ? line : ` ${line}`;
    }
    return out;
};

const splitCells = (row: string): string[] => {
    const cells = row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
    return cells.map(cell => cell.trim());
};

/** Inline spans: bold, code, links, and the text between them. */
export function inlineOf(text: string): MdInline[] {
    const spans: MdInline[] = [];
    let at = 0;
    for (const match of text.matchAll(INLINE)) {
        const index = match.index;
        if (index > at) spans.push({ kind: 'text', text: text.slice(at, index) });
        if (match[1]) spans.push({ kind: 'bold', text: match[1] });
        else if (match[2]) spans.push({ kind: 'code', text: match[2] });
        else if (match[3] && match[4]) {
            spans.push({ kind: 'link', text: match[3], href: match[4] });
        }
        at = index + match[0].length;
    }
    if (at < text.length) spans.push({ kind: 'text', text: text.slice(at) });
    return spans;
}

/**
 * The chapter title: the first level-1 heading, or — if an article lost its `#` line — the first
 * heading of any level, so a list entry never turns into a file name just because someone edited it.
 */
export function firstHeading(source: string): string | null {
    for (const line of source.split('\n')) {
        const match = HEADING.exec(line.trim());
        if (!match) continue;
        if (match[1].length === 1) return match[2].trim();
    }
    for (const line of source.split('\n')) {
        const match = HEADING.exec(line.trim());
        if (match) return match[2].trim();
    }
    return null;
}

export function parseMarkdown(source: string): MdBlock[] {
    const lines = source.replace(/\r\n/g, '\n').split('\n');
    const blocks: MdBlock[] = [];
    let at = 0;

    while (at < lines.length) {
        const line = lines[at];
        const trimmed = line.trim();
        if (!trimmed) {
            at += 1;
            continue;
        }

        const heading = HEADING.exec(trimmed);
        if (heading) {
            blocks.push({ kind: 'heading', level: heading[1].length as 1 | 2 | 3, text: heading[2].trim() });
            at += 1;
            continue;
        }

        const image = IMAGE.exec(trimmed);
        if (image) {
            blocks.push({ kind: 'image', alt: image[1], src: image[2].trim() });
            at += 1;
            continue;
        }

        if (TABLE_ROW.test(line)) {
            const rows: string[] = [];
            while (at < lines.length && TABLE_ROW.test(lines[at])) {
                rows.push(lines[at]);
                at += 1;
            }
            const header = splitCells(rows[0]);
            const body = rows.slice(1).filter(row => !TABLE_RULE.test(row)).map(splitCells);
            blocks.push({ kind: 'table', header, rows: body });
            continue;
        }

        const quote = QUOTE.exec(trimmed);
        if (quote) {
            const parts: string[] = [];
            while (at < lines.length) {
                const next = QUOTE.exec(lines[at].trim());
                if (!next) break;
                parts.push(next[1].trim());
                at += 1;
            }
            blocks.push({ kind: 'quote', text: joinLines(parts) });
            continue;
        }

        const item = LIST_ITEM.exec(line);
        if (item) {
            const ordered = /\d/.test(item[2]);
            const items: MdListItem[] = [];
            while (at < lines.length) {
                const next = LIST_ITEM.exec(lines[at]);
                if (!next) break;
                if (/\d/.test(next[2]) !== ordered) break;
                items.push({ text: next[3].trim(), depth: Math.min(1, Math.floor(next[1].length / 2)) });
                at += 1;
            }
            blocks.push({ kind: 'list', ordered, items });
            continue;
        }

        const parts: string[] = [];
        while (at < lines.length) {
            const next = lines[at].trim();
            if (!next || HEADING.test(next) || LIST_ITEM.test(lines[at]) || TABLE_ROW.test(lines[at]) || QUOTE.test(next) || IMAGE.test(next)) break;
            parts.push(next);
            at += 1;
        }
        if (parts.length > 0) blocks.push({ kind: 'paragraph', text: joinLines(parts) });
    }

    return blocks;
}
