// src/components/modal/settings/help/MarkdownArticle.tsx
// Renders one tutorial article from the small Markdown subset in `src/utils/help/markdown.ts`.
// It sits inside the settings window, so it borrows the settings kit's `--st-*` tokens instead of
// defining a second set of colours, and a link that names another article becomes a button that
// switches chapters in place rather than anything that leaves the window.

import React from 'react';
import { inlineOf, parseMarkdown, type MdBlock, type MdInline } from '../../../../utils/help/markdown';
import { TUTORIAL_IMAGES, tutorialChapterForHref, type TutorialChapterId } from '../../../../utils/help/tutorialContent';
import { openOutsideLink } from '../../../../utils/system/outsideLink';

const EXTERNAL = /^https?:\/\//i;

type MarkdownArticleProps = {
    source: string;
    onNavigate: (id: TutorialChapterId) => void;
};

const Inline: React.FC<{ spans: readonly MdInline[]; onNavigate: MarkdownArticleProps['onNavigate'] }> = ({ spans, onNavigate }) => (
    <>
        {spans.map((span, index) => {
            if (span.kind === 'bold') {
                return <strong key={index} className="font-semibold text-[color:var(--st-t1)]">{span.text}</strong>;
            }
            if (span.kind === 'code') {
                return (
                    <code key={index} className="rounded bg-[var(--st-fill2)] px-1 py-0.5 font-mono text-[0.92em] text-[color:var(--st-t1)]">
                        {span.text}
                    </code>
                );
            }
            if (span.kind === 'link') {
                const chapter = tutorialChapterForHref(span.href);
                if (chapter) {
                    return (
                        <button
                            key={index}
                            type="button"
                            onClick={() => onNavigate(chapter.id)}
                            className="cursor-pointer text-[color:var(--st-t1)] underline decoration-[var(--st-line)] underline-offset-2 hover:decoration-[var(--st-t1)]"
                        >
                            {span.text}
                        </button>
                    );
                }
                if (EXTERNAL.test(span.href)) {
                    return (
                        <button
                            key={index}
                            type="button"
                            onClick={() => void openOutsideLink(span.href)}
                            className="cursor-pointer text-[color:var(--st-t1)] underline decoration-[var(--st-line)] underline-offset-2 hover:decoration-[var(--st-t1)]"
                        >
                            {span.text}
                        </button>
                    );
                }
                return <span key={index} className="text-[color:var(--st-t2)]">{span.text}</span>;
            }
            return <span key={index}>{span.text}</span>;
        })}
    </>
);

const Block: React.FC<{ block: MdBlock; onNavigate: MarkdownArticleProps['onNavigate'] }> = ({ block, onNavigate }) => {
    if (block.kind === 'heading') {
        if (block.level === 1) {
            return (
                <h2 className="mb-3 mt-1 text-base font-semibold leading-6 text-[color:var(--st-t1)]">
                    {block.text}
                </h2>
            );
        }
        const cls = block.level === 2
            ? 'mb-2 mt-6 text-sm font-semibold leading-5 text-[color:var(--st-t1)]'
            : 'mb-1.5 mt-5 text-[13px] font-semibold leading-5 text-[color:var(--st-t1)]';
        return <h3 className={cls}>{block.text}</h3>;
    }

    if (block.kind === 'paragraph') {
        return (
            <p className="my-2 text-[13px] leading-[22px] text-[color:var(--st-t2)]">
                <Inline spans={inlineOf(block.text)} onNavigate={onNavigate} />
            </p>
        );
    }

    if (block.kind === 'list') {
        return (
            <ul className={block.ordered ? 'my-2 ml-5 list-decimal space-y-1' : 'my-2 ml-5 list-disc space-y-1'}>
                {block.items.map((item, index) => (
                    <li
                        key={index}
                        className={`text-[13px] leading-[21px] text-[color:var(--st-t2)] ${item.depth > 0 ? 'ml-4 list-[circle]' : ''}`}
                    >
                        <Inline spans={inlineOf(item.text)} onNavigate={onNavigate} />
                    </li>
                ))}
            </ul>
        );
    }

    if (block.kind === 'table') {
        return (
            <div className="my-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-[12.5px] leading-[20px] text-[color:var(--st-t2)]">
                    <thead>
                        <tr>
                            {block.header.map((cell, index) => (
                                <th key={index} className="border-b border-[var(--st-line)] px-2 py-1.5 font-semibold text-[color:var(--st-t1)]">
                                    <Inline spans={inlineOf(cell)} onNavigate={onNavigate} />
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {block.rows.map((row, rowIndex) => (
                            <tr key={rowIndex} className="border-b border-[var(--st-line)] last:border-0">
                                {row.map((cell, cellIndex) => (
                                    <td key={cellIndex} className="px-2 py-1.5 align-top">
                                        <Inline spans={inlineOf(cell)} onNavigate={onNavigate} />
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        );
    }

    if (block.kind === 'quote') {
        return (
            <blockquote className="my-3 border-l-2 border-[var(--st-line)] pl-3 text-[12.5px] leading-[20px] text-[color:var(--st-t2)]">
                <Inline spans={inlineOf(block.text)} onNavigate={onNavigate} />
            </blockquote>
        );
    }

    const src = TUTORIAL_IMAGES[block.src] ?? '';
    if (!src) return null;
    return (
        <figure className="my-4">
            <img src={src} alt={block.alt} className="max-w-full rounded-xl border border-[var(--st-line)]" />
            {block.alt ? (
                <figcaption className="mt-1.5 text-center text-xs leading-4 text-[color:var(--st-t2)]">{block.alt}</figcaption>
            ) : null}
        </figure>
    );
};

const MarkdownArticle: React.FC<MarkdownArticleProps> = ({ source, onNavigate }) => (
    <article className="max-w-[46rem]">
        {parseMarkdown(source).map((block, index) => (
            <Block key={index} block={block} onNavigate={onNavigate} />
        ))}
    </article>
);

export default MarkdownArticle;
