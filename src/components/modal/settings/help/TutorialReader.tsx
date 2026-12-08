// src/components/modal/settings/help/TutorialReader.tsx
// One tutorial chapter, opened from the 帮助 page. A chapter is a document, not a setting, so this
// keeps its own little header (back / previous / next) instead of leaning on the settings shell's
// page header: the reader is reached from inside 帮助 and should feel like reading, not like
// navigating a settings tree.

import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft } from 'lucide-react';
import { Button } from '../kit';
import {
    TUTORIAL_CHAPTERS,
    tutorialChapterById,
    type TutorialChapterId,
} from '../../../../utils/help/tutorialContent';
import MarkdownArticle from './MarkdownArticle';

type TutorialReaderProps = {
    chapterId: TutorialChapterId;
    onNavigate: (id: TutorialChapterId | null) => void;
};

const TutorialReader: React.FC<TutorialReaderProps> = ({ chapterId, onNavigate }) => {
    const { t, i18n } = useTranslation();
    const chapter = tutorialChapterById(chapterId);
    if (!chapter) return null;

    const index = TUTORIAL_CHAPTERS.findIndex(entry => entry.id === chapter.id);
    const previous = index > 0 ? TUTORIAL_CHAPTERS[index - 1] : null;
    const next = index >= 0 && index < TUTORIAL_CHAPTERS.length - 1 ? TUTORIAL_CHAPTERS[index + 1] : null;
    const chinese = i18n.language.toLowerCase().startsWith('zh');

    return (
        <div className="mt-5">
            <div className="flex items-center justify-between gap-3">
                <Button variant="quiet" icon={ChevronLeft} onClick={() => onNavigate(null)}>
                    {t('help.tutorialBack')}
                </Button>
                <span className="shrink-0 text-xs tabular-nums text-[color:var(--st-t2)]">
                    {t('help.tutorialPosition', { index: index + 1, total: TUTORIAL_CHAPTERS.length })}
                </span>
            </div>

            {chinese ? null : (
                <p className="mt-4 rounded-xl border border-[var(--st-line)] px-3 py-2 text-xs leading-[18px] text-[color:var(--st-t2)]">
                    {t('help.tutorialChineseOnly')}
                </p>
            )}

            <div className="mt-4 rounded-xl bg-[var(--st-card)] p-5 shadow-[0_0_0_1px_var(--st-line)]">
                <MarkdownArticle source={chapter.body} onNavigate={onNavigate} />
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
                {previous ? (
                    <Button variant="quiet" icon={ChevronLeft} onClick={() => onNavigate(previous.id)}>
                        {previous.title}
                    </Button>
                ) : (
                    <span />
                )}
                {next ? (
                    <Button variant="quiet" onClick={() => onNavigate(next.id)}>
                        {next.title}
                    </Button>
                ) : (
                    <span />
                )}
            </div>
        </div>
    );
};

export default TutorialReader;
