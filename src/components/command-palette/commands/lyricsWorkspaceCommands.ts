import { defineCommand } from '../commandFactories';
import {
    openLyricsHub,
    openLyricsTranslationWorkspace,
    openLyricsWorkspace,
    type LyricsWorkspaceSection,
} from '../../../stores/useLyricsWorkspaceStore';

// src/components/command-palette/commands/lyricsWorkspaceCommands.ts
// 歌词工作台：一条总入口加各分区深链。命令只负责「把工作台打开到某个分区」，
// 不代替用户改设置——分区里的每个动作都由那个分区自己承担。
const SECTION_KEYWORDS: Record<LyricsWorkspaceSection, string[]> = {
    select: ['pick song', 'translation', 'playlist', '选歌', '翻译', '歌单'],
    source: ['lyrics source', 'dictation', 'asr', 'transcribe', '歌词来源', '听写', '识别'],
    content: ['lyrics draft', 'drafts', 'review', 'edit', '草稿', '歌词正文', '校对'],
    timing: ['lyrics timing', 'word by word', 'alignment', 'offset', '逐字', '对齐', '偏移'],
    test: ['lyrics test', 'preview', 'sync', 'play along', '测试', '试听', '校验'],
    batch: ['lyrics batch', 'playlist batch', '批量', '整张歌单', '批处理'],
    style: ['lyrics style', 'visualizer', 'lyric visualization', '样式', '歌词动画', '歌词可视化'],
};

const openSection = (section?: LyricsWorkspaceSection) => () => {
    openLyricsWorkspace(section);
    return true;
};

const sectionCommand = (section: LyricsWorkspaceSection, title: string, description: string) => defineCommand({
    id: `lyrics-open-${section}`,
    group: 'panel',
    title,
    description,
    keywords: [...SECTION_KEYWORDS[section], 'lyrics workspace', '歌词工作台', 'geci'],
    execute: openSection(section),
});

export const lyricsWorkspaceCommands = [
    defineCommand({
        id: 'lyrics-open',
        group: 'panel',
        title: 'Lyrics workspace',
        description: 'Open the lyrics workspace hub: wording, translation, AMLL online source, batch export',
        keywords: ['lyrics', 'dictation', 'word by word', '歌词工作台', '歌词', '听写', '逐字'],
        execute: () => {
            openLyricsHub();
            return true;
        },
    }),
    sectionCommand('source', 'Lyrics: where they come from', 'Dictate a draft for the playing song, or see why it cannot'),
    sectionCommand('content', 'Lyrics: drafts', 'Review, accept or discard generated lyrics drafts'),
    sectionCommand('timing', 'Lyrics: timing', 'Align the lines to words and check the result'),
    sectionCommand('test', 'Lyrics: test and save', 'Play the song from the start, watch the lines light up, then write the draft into the library'),
    sectionCommand('style', 'Lyrics: style', 'Jump to the lyric visualization panel that owns lyric styling'),
    defineCommand({
        id: 'lyrics-open-translation',
        group: 'panel',
        title: 'Translation workspace',
        description: 'Open the translation workspace: generate, edit, repair bilingual lines, write to the library',
        keywords: ['translation', 'translate', '译文', '翻译', '双语', 'terjemahan'],
        execute: () => {
            openLyricsTranslationWorkspace();
            return true;
        },
    }),
];
