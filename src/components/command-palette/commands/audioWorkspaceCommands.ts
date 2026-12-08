import { defineCommand } from '../commandFactories';
import { openAudioWorkspace } from '../../../stores/useAudioWorkspaceStore';
import type { AudioWorkspaceSection } from '../../../stores/useAudioWorkspaceStore';

// src/components/command-palette/commands/audioWorkspaceCommands.ts
// 音频处理工作台：一条总入口加五条分区深链。命令只负责「把工作台打开到某个分区」，
// 不代替用户改设置——分区里的每个开关都由那个分区自己承担。

const SECTION_KEYWORDS: Record<AudioWorkspaceSection, string[]> = {
    listening: ['listening', 'equalizer', 'preset', 'sound', '听感', '均衡', '预设', '音效'],
    remix: ['remix', 'stems', 'stem mixer', 'karaoke', 'vocals', 'scene sound', '改造', '分轨', '伴奏', '人声', '声线追踪'],
    flow: ['handover', 'transition', 'crossfade', 'automix', 'fade', '衔接', '过渡', '交叉淡化', '淡入淡出'],
    inspect: ['inspect', 'spectrum', 'beat grid', 'analysis', 'alignment', '看这首', '频谱', '拍点', '分析', '对齐'],
    output: ['output', 'device', 'exclusive', 'dsd', 'hifi', '输出', '设备', '独占', 'DSD', 'HiFi'],
};

const openSection = (section?: AudioWorkspaceSection) => () => {
    openAudioWorkspace(section);
    return true;
};

const sectionCommand = (section: AudioWorkspaceSection, title: string, description: string) => defineCommand({
    id: `audio-open-${section}`,
    group: 'panel',
    title,
    description,
    keywords: [...SECTION_KEYWORDS[section], 'audio workspace', '音频处理', 'yinpin'],
    execute: openSection(section),
});

export const audioWorkspaceCommands = [
    defineCommand({
        id: 'audio-open',
        group: 'panel',
        title: 'Audio processing',
        description: 'Open the audio workspace: listening, reshape, handover, this song, output',
        keywords: ['audio workspace', 'audio processing', 'equalizer', 'stems', 'hifi', '音频处理', '工作台', '音效', '均衡', 'yinpin'],
        execute: openSection(),
    }),
    sectionCommand('listening', 'Audio processing: listening', 'Equalizer bands, effects, presets and replay gain'),
    sectionCommand('remix', 'Audio processing: reshape this song', 'Stems, scene sound tracing and beat-driven motion'),
    sectionCommand('flow', 'Audio processing: handover', 'Smart transition, crossfade, transition preview and playback fade'),
    sectionCommand('inspect', 'Audio processing: this song', 'Live spectrum, beat grid and word alignment, read-only'),
    sectionCommand('output', 'Audio processing: output', 'Engine route, device, exclusive mode, DSD and software volume'),
];
