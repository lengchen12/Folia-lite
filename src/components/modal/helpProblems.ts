// src/components/modal/helpProblems.ts
// The 遇到问题 topics this build can actually answer. They are local: each one names a symptom the
// fork really produces and the rows that fix it, because the upstream documentation site describes
// a build with online providers and a release cadence that this one does not have.

export type HelpProblem = {
    id: string;
    titleKey: string;
    /** What to do, in the order the reader should do it. */
    stepKeys: ReadonlyArray<string>;
};

export const HELP_PROBLEMS: ReadonlyArray<HelpProblem> = [
    {
        id: 'stuck',
        titleKey: 'help.problemStuck',
        stepKeys: ['help.problemStuckStep1', 'help.problemStuckStep2', 'help.problemStuckStep3'],
    },
    {
        id: 'missing',
        titleKey: 'help.problemMissing',
        stepKeys: ['help.problemMissingStep1', 'help.problemMissingStep2', 'help.problemMissingStep3'],
    },
    {
        id: 'covers',
        titleKey: 'help.problemCovers',
        stepKeys: ['help.problemCoversStep1', 'help.problemCoversStep2', 'help.problemCoversStep3'],
    },
    {
        id: 'empty',
        titleKey: 'help.problemEmpty',
        stepKeys: ['help.problemEmptyStep1', 'help.problemEmptyStep2', 'help.problemEmptyStep3'],
    },
    {
        id: 'backup',
        titleKey: 'help.problemBackup',
        stepKeys: ['help.problemBackupStep1', 'help.problemBackupStep2', 'help.problemBackupStep3'],
    },
    {
        id: 'lyrics',
        titleKey: 'help.problemLyrics',
        stepKeys: ['help.problemLyricsStep1', 'help.problemLyricsStep2', 'help.problemLyricsStep3'],
    },
];
