// src/utils/help/tutorialContent.ts
// The ten tutorial articles in `docs/help/` are the single source of truth: they are written for
// the repository and imported here as text (`?raw`), so editing the Markdown changes the help page
// with no second copy to keep in sync. The one image the articles use is imported as an asset URL so
// it keeps working in the packaged build, where `docs/` is not next to the executable.
//
// The articles are written in Chinese. The UI is not: English and Indonesian readers get the same
// Chinese article plus a note saying so, rather than a machine translation nobody reviewed.

import start from '../../../docs/help/01-start.md?raw';
import library from '../../../docs/help/02-library.md?raw';
import playback from '../../../docs/help/03-playback.md?raw';
import lyrics from '../../../docs/help/04-lyrics.md?raw';
import search from '../../../docs/help/05-search.md?raw';
import settings from '../../../docs/help/06-settings.md?raw';
import advanced from '../../../docs/help/07-advanced.md?raw';
import hifi from '../../../docs/help/08-hifi.md?raw';
import metadata from '../../../docs/help/09-metadata.md?raw';
import audio from '../../../docs/help/10-audio.md?raw';
import yearReview from '../../../docs/help/11-year-review.md?raw';
import hifiBadges from '../../../docs/help/images/hifi-badges.webp';

import { firstHeading } from './markdown';

export type TutorialChapterId =
    | 'start'
    | 'library'
    | 'playback'
    | 'lyrics'
    | 'search'
    | 'settings'
    | 'advanced'
    | 'hifi'
    | 'metadata'
    | 'audio'
    | 'year-review';

export type TutorialChapter = {
    id: TutorialChapterId;
    /** The file name the articles link to each other by. */
    file: string;
    /** The article's own level-1 heading, so a renamed chapter renames itself. */
    title: string;
    /** One line for the list; kept in the same Chinese as the article. */
    summary: string;
    body: string;
};

const CHAPTERS: readonly Omit<TutorialChapter, 'title'>[] = [
    {
        id: 'start',
        file: '01-start.md',
        summary: '解压、导入第一首歌、认清界面上的几个区域。',
        body: start,
    },
    {
        id: 'library',
        file: '02-library.md',
        summary: '首页那面墙怎么滑、七个页签、五颗心与智能歌单。',
        body: library,
    },
    {
        id: 'playback',
        file: '03-playback.md',
        summary: '底部胶囊、播放模式、队列、迷你播放器与睡眠定时。',
        body: playback,
    },
    {
        id: 'lyrics',
        file: '04-lyrics.md',
        summary: '歌词从哪来、逐字、翻译，以及歌词工作台怎么用。',
        body: lyrics,
    },
    {
        id: 'search',
        file: '05-search.md',
        summary: '两个搜索入口、范围页签、也搜歌词。',
        body: search,
    },
    {
        id: 'settings',
        file: '06-settings.md',
        summary: '四组十九个设置页各管什么，以及全部快捷键。',
        body: settings,
    },
    {
        id: 'advanced',
        file: '07-advanced.md',
        summary: 'ReplayGain、音频工作台、外部组件、日志、数据目录、常见问题。',
        body: advanced,
    },
    {
        id: 'hifi',
        file: '08-hifi.md',
        summary: '牌子上七档颜色各是什么意思，什么时候会掉档。',
        body: hifi,
    },
    {
        id: 'metadata',
        file: '09-metadata.md',
        summary: '一张表看清缺歌词、缺封面、重复、歌手名混乱，并能批量清理。',
        body: metadata,
    },
    {
        id: 'audio',
        file: '10-audio.md',
        summary: '均衡器、分轨、接歌过渡、拍点频谱与输出，都在一个窗口里。',
        body: audio,
    },
    {
        id: 'year-review',
        file: '11-year-review.md',
        summary: '把这一年的听歌记录翻成九页，最后写一封信。',
        body: yearReview,
    },
];

export const TUTORIAL_CHAPTERS: readonly TutorialChapter[] = CHAPTERS.map(chapter => ({
    ...chapter,
    title: firstHeading(chapter.body) ?? chapter.file,
}));

/** Image files the articles reference, resolved to bundled asset URLs. */
export const TUTORIAL_IMAGES: Readonly<Record<string, string>> = {
    'images/hifi-badges.webp': hifiBadges,
};

export const tutorialChapterById = (id: TutorialChapterId | null): TutorialChapter | null =>
    id ? TUTORIAL_CHAPTERS.find(chapter => chapter.id === id) ?? null : null;

/** `[曲库与墙](02-library.md)` and `02-library.md` both name a chapter. */
export const tutorialChapterForHref = (href: string): TutorialChapter | null => {
    const file = href.replace(/^\.\//, '').split('#')[0];
    return TUTORIAL_CHAPTERS.find(chapter => chapter.file === file) ?? null;
};
