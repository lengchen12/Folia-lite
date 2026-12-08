import { defineCommand } from '../commandFactories';
import { openMetadataWorkspace, type MetadataWorkspaceSection } from '../../../stores/useMetadataWorkspaceStore';

// src/components/command-palette/commands/metadataWorkspaceCommands.ts
// 元数据工作台：一条总入口加三个分区深链。命令只负责打开到某个分区，
// 筛选、排序、量封面这些动作都留在分区里，不占命令位。
const SECTION_KEYWORDS: Record<MetadataWorkspaceSection, string[]> = {
    overview: ['metadata', 'tags', 'album', 'year', 'comment', '元数据', '标签', '专辑', '年份', '备注'],
    issues: ['missing metadata', 'cover size', 'fix', '缺失', '封面分辨率', '筛查', '待修'],
    artists: ['artist', 'photo', 'biography', 'bio', '歌手', '照片', '简介', '艺人'],
};

const openSection = (section?: MetadataWorkspaceSection) => () => {
    openMetadataWorkspace(section);
    return true;
};

const sectionCommand = (section: MetadataWorkspaceSection, title: string, description: string) => defineCommand({
    id: `metadata-open-${section}`,
    group: 'panel',
    title,
    description,
    keywords: [...SECTION_KEYWORDS[section], 'metadata workspace', '元数据工作台'],
    execute: openSection(section),
});

export const metadataWorkspaceCommands = [
    defineCommand({
        id: 'metadata-open',
        group: 'panel',
        title: 'Metadata workspace',
        description: 'See the tags, the three lyric sources and the stored artifacts of every song',
        keywords: ['metadata', 'tags', 'lyrics sources', 'cover', '元数据工作台', '元数据', '标签', '封面'],
        execute: openSection(),
    }),
    sectionCommand('overview', 'Metadata: overview', 'Browse every song by playlist, artist and year'),
    sectionCommand('issues', 'Metadata: what needs fixing', 'Find songs with a small cover, unsplit artists or missing tags'),
    sectionCommand('artists', 'Metadata: artists', 'Photos and biographies for every local artist'),
];
