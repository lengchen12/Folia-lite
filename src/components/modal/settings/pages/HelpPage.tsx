import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PRIMARY_MODIFIER_LABEL } from '../../../../utils/platform';
import { HELP_KEY_SECTIONS, type HelpChord } from '../../helpContent';
import { HELP_PROBLEMS } from '../../helpProblems';
import { Button, CopyButton, Group, Keys, Row, type SettingsGroupDef } from '../kit';
import { openOutsideLink } from '../../../../utils/system/outsideLink';
import { TUTORIAL_CHAPTERS, type TutorialChapterId } from '../../../../utils/help/tutorialContent';
import TutorialReader from '../help/TutorialReader';

// src/components/modal/settings/pages/HelpPage.tsx
// The 帮助 page: every key this build answers to, grouped by where you press it; the problems the
// fork can actually answer, unfolded where they are read; and the version with the two project
// links — this fork's own GitHub repo, and the upstream it was forked from. It is not a settings
// category, so it is not in pages/index.ts and the search does not list it; the settings window
// mounts it itself and hands it the click counter behind the cat.
//
// The release notes are gone with the upstream changelog they quoted, and so is the "ask an AI"
// dialog: it opened the upstream documentation site, which describes an app with online providers.

const UPSTREAM_URL = 'https://github.com/chthollyphile/folia-major';
const UPSTREAM_NAME = 'chthollyphile/folia-major';
const PROJECT_URL = 'https://github.com/lengchen12/Folia-lite';
const PROJECT_NAME = 'lengchen12/Folia-lite';
// 发布包的版本行只写版本号；分支与提交哈希是给开发版看的，别让用户拿 dev/380023ad1 当版本。
const VERSION_INFO = [
    `folia-lite v${__APP_VERSION__}`,
    import.meta.env.DEV ? __DOCKER_STACK_VERSION__ ? `Stack ${__DOCKER_STACK_VERSION__}` : '' : '',
    import.meta.env.DEV ? __GIT_BRANCH__ : '',
    import.meta.env.DEV ? __COMMIT_HASH__ : '',
].filter(Boolean).join(' · ');

const PROBLEMS: SettingsGroupDef = { id: 'helpProblems', titleKey: 'help.troubleshooting' };
const ABOUT: SettingsGroupDef = { id: 'helpAbout', titleKey: 'help.version' };
const TUTORIAL: SettingsGroupDef = { id: 'helpTutorial', titleKey: 'help.tutorial' };

/** A chord as key caps: `primary` is the platform's Ctrl or Command, the other modifiers are named. */
const chordCaps = (chord: HelpChord): string[] => chord.map(token => {
    if (token === 'primary') return PRIMARY_MODIFIER_LABEL;
    if (token === 'shift') return 'Shift';
    if (token === 'alt') return 'Alt';
    return token;
});

/** A compact row of a card: what a shortcut does, and its key caps. */
const KeyRow: React.FC<{ label: string; chord: HelpChord }> = ({ label, chord }) => (
    <div className="relative flex min-h-11 items-center justify-between gap-4 px-4 py-2 text-sm leading-5 text-[color:var(--st-t1)] before:absolute before:left-4 before:right-0 before:top-0 before:h-px before:bg-[var(--st-line)] first:before:hidden">
        <span className="min-w-0">{label}</span>
        <span className="inline-flex shrink-0 items-center gap-1">
            <Keys keys={chordCaps(chord)} />
        </span>
    </div>
);

type HelpPageProps = {
    /** A click on the upstream project label; the settings window counts them and shows the cat. */
    onProjectLabelClick: () => void;
};

const HelpPage: React.FC<HelpPageProps> = ({ onProjectLabelClick }) => {
    const { t } = useTranslation();
    const [openProblem, setOpenProblem] = useState<string | null>(null);
    const [chapter, setChapter] = useState<TutorialChapterId | null>(null);

    // A chapter takes the whole page: the tutorial is prose to read, and the shortcut cards beside
    // it would pull the eye off the paragraph. Back returns to the list.
    if (chapter) return <TutorialReader chapterId={chapter} onNavigate={setChapter} />;

    return (
        <>
            <Group def={TUTORIAL} foot={t('help.tutorialFoot')}>
                {TUTORIAL_CHAPTERS.map(entry => (
                    <Row
                        key={entry.id}
                        label={entry.title}
                        hint={entry.summary}
                        onClick={() => setChapter(entry.id)}
                    />
                ))}
            </Group>

            {/* Cards in two columns, each one packed as tight as its own rows allow. A grid would
                line the four cards up in rows and leave a hole under the short one — 任何位置 has three
                rows, 播放页 has eight, and the gap between them read as a missing card. Columns let
                every card hug its neighbour instead. */}
            <div className="mt-5 columns-2 [column-gap:12px] max-[880px]:columns-1">
                {HELP_KEY_SECTIONS.map(section => (
                    <div key={section.def.id} className="mb-3 break-inside-avoid [&>div]:mt-0">
                        <Group def={section.def}>
                            {section.rows.map(row => (
                                <KeyRow key={row.id} label={t(row.labelKey)} chord={row.chord} />
                            ))}
                        </Group>
                    </div>
                ))}
            </div>

            <Group def={PROBLEMS} foot={t('help.problemsFoot')}>
                {HELP_PROBLEMS.map(problem => {
                    const isOpen = openProblem === problem.id;
                    return (
                        <Row
                            key={problem.id}
                            label={t(problem.titleKey)}
                            onClick={() => setOpenProblem(current => (current === problem.id ? null : problem.id))}
                            below={isOpen ? (
                                <ol className="ml-5 list-decimal space-y-1 text-xs leading-[19px] text-[color:var(--st-t2)]">
                                    {problem.stepKeys.map(stepKey => (
                                        <li key={stepKey}>{t(stepKey)}</li>
                                    ))}
                                </ol>
                            ) : undefined}
                        />
                    );
                })}
            </Group>

            <Group def={ABOUT} bare>
                <Row label={t('help.version')}>
                    {/* One piece of the row: a version too long for its line breaks inside itself and keeps the button beside it. */}
                    <span className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 select-text text-right font-mono text-xs text-[color:var(--st-t2)] [overflow-wrap:anywhere]">{VERSION_INFO}</span>
                        <CopyButton text={VERSION_INFO} />
                    </span>
                </Row>
                <Row sub notice={t('help.basedOnUpstream')} />
                <Row label={t('help.thisProject')}>
                    <Button variant="quiet" onClick={() => void openOutsideLink(PROJECT_URL)}>
                        {PROJECT_NAME}
                        <ExternalLink size={12} />
                    </Button>
                </Row>
                <Row
                    label={(
                        // The settings window counts the clicks and shows the cat at the seventh.
                        <button type="button" onClick={onProjectLabelClick} className="cursor-default">{t('help.upstreamProject')}</button>
                    )}
                >
                    <Button variant="quiet" onClick={() => void openOutsideLink(UPSTREAM_URL)}>
                        {UPSTREAM_NAME}
                        <ExternalLink size={12} />
                    </Button>
                </Row>
            </Group>
        </>
    );
};

export default HelpPage;
