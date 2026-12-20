import { defineCommand } from '../commandFactories';
import { openAudioWorkspace } from '../../../stores/useAudioWorkspaceStore';
import type { AudioWorkspaceSection } from '../../../stores/useAudioWorkspaceStore';

// src/components/command-palette/commands/audioWorkspaceCommands.ts
// 音频处理工作台：一条总入口加七条分区深链。命令只负责「把工作台打开到某个分区」，
// 不代替用户改设置——分区里的每个开关都由那个分区自己承担。

const SECTION_KEYWORDS: Record<AudioWorkspaceSection, string[]> = {
    listening: ['listening', 'equalizer', 'preset', 'sound', '听感', '均衡', '预设', '音效'],
    loudness: ['loudness', 'replaygain', 'replay gain', 'volume balance', '响度', '音量平衡', '响度模式'],
    remix: ['remix', 'stems', 'stem mixer', 'karaoke', 'vocals', 'scene sound', '改造', '分轨', '伴奏', '人声', '声线追踪'],
    flow: ['handover', 'transition', 'crossfade', 'automix', 'fade', '衔接', '过渡', '交叉淡化', '淡入淡出'],
    inspect: ['inspect', 'spectrum', 'beat grid', 'analysis', 'alignment', '看这首', '频谱', '拍点', '分析', '对齐'],
    output: ['output', 'device', 'exclusive', 'dsd', 'hifi', '输出', '设备', '独占', 'DSD', 'HiFi'],
    batch: ['batch', 'accompaniment', 'instrumental', 'playlist', '批量', '伴奏', '歌单', '导出'],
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
        description: 'Open the audio workspace: equalizer, loudness, stem separation, handover, this song and output',
        keywords: ['audio workspace', 'audio processing', 'equalizer', 'loudness', 'stems', 'hifi', '音频处理', '工作台', '音效', '均衡', '响度', 'yinpin'],
        execute: openSection(),
    }),
    sectionCommand('listening', 'Audio processing: equalizer', 'Equalizer bands, effects and sound presets'),
    sectionCommand('loudness', 'Audio processing: loudness', 'Loudness modes, auto volume balance and leaving loudness commands in track controls'),
    sectionCommand('remix', 'Audio processing: stem separation', 'Stems, scene sound tracing and beat-driven motion'),
    sectionCommand('flow', 'Audio processing: handover', 'Smart transition, crossfade, transition preview and playback fade'),
    sectionCommand('inspect', 'Audio processing: this song', 'Live spectrum, beat grid and word alignment, read-only'),
    sectionCommand('output', 'Audio processing: output', 'Engine route, device, exclusive mode, DSD and software volume'),
    sectionCommand('batch', 'Audio processing: batch accompaniment', 'Generate vocal-free WAV accompaniment for every song in a playlist'),
];
