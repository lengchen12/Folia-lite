import { PlayerState } from '../../../types';
import { useEffectsPanelStore } from '../../../stores/useEffectsPanelStore';
import { Heart, ListX, Pause, Piano, Play, Repeat, SkipBack, SkipForward, Star, Volume1, Volume2, VolumeX } from 'lucide-react';
import { queueCommand } from './queueCommand';
import { volumeCommand } from './volumeCommand';
import { isHifiVolumeFixed, tellHifiVolumeFixed } from '../hifiVolume';
import type { CommandPaletteCommand, CommandPaletteContext } from '../types';
import { createToggleCommand, createReplayGainCommand, createSoundPresetCommand, defineCommand } from '../commandFactories';

// src/components/command-palette/commands/playbackCommands.ts
// Commands in the `playback` group: transport, queue, volume, Personal FM mode, ReplayGain, and
// sound presets.

/** One press of volume up or down, as a fraction of full volume. */
const VOLUME_STEP = 0.05;

/** Volume up and down: on HiFi without software volume the DAC or amplifier sets the level, so they say so instead. */
const stepVolumeUnlessFixed = (context: CommandPaletteContext, delta: number) => {
    if (isHifiVolumeFixed(context)) {
        tellHifiVolumeFixed(context);
        return;
    }
    context.playback.stepVolume(delta);
};

/** 满音量与半音量：同样是「DAC 说了算」时只说一声，不去改一个不起作用的数。 */
const setVolumeUnlessFixed = (context: CommandPaletteContext, volume: number) => {
    if (isHifiVolumeFixed(context)) {
        tellHifiVolumeFixed(context);
        return;
    }
    context.playback.setVolume(volume);
};

export const playbackCommands: CommandPaletteCommand[] = [
    queueCommand,
    createToggleCommand(
        'queue-keep-open',
        'playback',
        'Keep queue palette open',
        'Toggle keeping the command palette open after choosing a queue song',
        ['stay open', 'keep queue open', '切歌不关闭', '队列保持打开'],
        context => context.playback.setQueuePaletteKeepOpen(!context.playback.queuePaletteKeepOpen),
    ),
    volumeCommand,
    createReplayGainCommand('off', 'Disable ReplayGain', 'Play audio without ReplayGain adjustment', ['replaygain off', 'audio gain off', '关闭音频增益', '关闭 replaygain', 'gbyyzy']),
    createReplayGainCommand('track', 'ReplayGain: Track mode', 'Apply per-track ReplayGain adjustment', ['replaygain track', 'track gain', 'single track gain', '单曲增益', '单曲 replaygain']),
    createReplayGainCommand('album', 'ReplayGain: Album mode', 'Apply album ReplayGain adjustment', ['replaygain album', 'album gain', '专辑增益', '专辑 replaygain']),
    createReplayGainCommand('auto', 'ReplayGain: Smart balance', 'Measure each song’s loudness and turn the loud ones down to match', ['volume balance', 'loudness normalization', 'replaygain auto', '智能平衡', '音量平衡', '响度平衡']),
    {
        id: 'playback-equalizer',
        // 均衡器在歌词可视化浮层里，任何视图都能开，所以不需要 player-surface。
        scope: 'player-surface',
        executeShortcut: 'e',
        group: 'playback',
        title: 'Audio effects',
        description: 'Open the equalizer and effect chain',
        keywords: ['equalizer', 'audio equalizer', 'eq', '10 band eq', 'effect chain', '均衡器', '音频均衡器', '十段均衡器', '音效', '效果器', 'jhh', 'ypjhh'],
        execute: (_input, context) => {
            useEffectsPanelStore.getState().openEffectsPanel();
            context.playback.openAudioEqualizer();
            return true;
        },
    },
    createSoundPresetCommand('lofi', 'Sound: Lo-Fi', 'Filtered, crushed and wobbly with vinyl noise', ['lofi', 'lo-fi', 'low fidelity', '低保真']),
    createSoundPresetCommand('radio', 'Sound: Radio', 'Narrow band, nearly mono broadcast tone', ['radio', 'am radio', 'telephone', '收音机', '广播']),
    createSoundPresetCommand('hall', 'Sound: Hall', 'Wide stereo image with reverb space', ['hall', 'reverb', 'space', '大厅', '混响', '空间', 'daating']),
    createSoundPresetCommand('vocal', 'Sound: Vocal', 'Lift the voice range and tighten dynamics', ['vocal', 'voice', '人声']),
    createSoundPresetCommand('bass', 'Sound: Bass boost', 'Heavier low end with extra punch', ['bass boost', 'bass', '低音增强', '重低音']),
    createSoundPresetCommand('loudness', 'Sound: Loudness', 'Compensate for hearing at low volume', ['loudness', 'equal loudness', 'fletcher munson', 'iso 226', '等响', '响度补偿']),
    createSoundPresetCommand('harman', 'Sound: Harman curve', 'Harman-style bass shelf with gentle presence', ['harman', 'harman target', 'headphone', '哈曼']),
    createSoundPresetCommand('deharsh', 'Sound: Soften sibilance', 'Reduce harsh sibilance around 4–8 kHz', ['deharsh', 'sibilance', 'de-ess', '齿音', '柔化齿音']),
    createSoundPresetCommand('custom1', 'Sound: Custom 1', 'Apply the first saved custom sound', ['custom 1', 'custom sound 1', '自定义 1', '自定义音效1', 'zidingyi1', 'zdy1']),
    createSoundPresetCommand('custom2', 'Sound: Custom 2', 'Apply the second saved custom sound', ['custom 2', 'custom sound 2', '自定义 2', '自定义音效2', 'zidingyi2', 'zdy2']),
    createSoundPresetCommand('custom3', 'Sound: Custom 3', 'Apply the third saved custom sound', ['custom 3', 'custom sound 3', '自定义 3', '自定义音效3', 'zidingyi3', 'zdy3']),
    createSoundPresetCommand('custom4', 'Sound: Custom 4', 'Apply the fourth saved custom sound', ['custom 4', 'custom sound 4', '自定义 4', '自定义音效4', 'zidingyi4', 'zdy4']),
    createSoundPresetCommand('custom5', 'Sound: Custom 5', 'Apply the fifth saved custom sound', ['custom 5', 'custom sound 5', '自定义 5', '自定义音效5', 'zidingyi5', 'zdy5']),
    // Folium 1.7: offered only while a mod's equalizer curve is kept, playing or on hold.
    defineCommand({
        id: 'playback-sound-mod-curve-release',
        group: 'playback',
        title: 'Sound: Back to my own',
        description: 'Take off the equalizer curve a mod put in place',
        keywords: ['mod curve', 'restore sound', 'my sound', '模组曲线', '换回音效', '我的音效'],
        isAvailable: context => context?.playback.hasModEqualizerCurve() ?? false,
        execute: (_input, context) => {
            context.playback.releaseModEqualizerCurve();
            return true;
        },
    }),
    {
        id: 'playback-play',
        group: 'playback',
        title: 'Play',
        description: 'Start playback when paused',
        keywords: ['播放'],
        icon: Play,
        execute: (_input, context) => {
            if (context.shared.playerState !== PlayerState.PLAYING) {
                context.playback.togglePlay();
            }
            return true;
        },
    },
    {
        id: 'playback-pause',
        group: 'playback',
        title: 'Pause',
        description: 'Pause current playback',
        keywords: ['暂停'],
        icon: Pause,
        execute: (_input, context) => {
            if (context.shared.playerState === PlayerState.PLAYING) {
                context.playback.togglePlay();
            }
            return true;
        },
    },
    createToggleCommand(
        'playback-toggle',
        'playback',
        'Play / Pause',
        'Pause when playing, play when paused',
        ['play pause', 'toggle playback', 'resume', '播放暂停', '暂停播放', '继续播放'],
        context => context.playback.togglePlay(),
        { icon: Play },
    ),
    createToggleCommand('playback-next', 'playback', 'Next track', 'Play the next track', ['next', '下一首'], context => context.playback.next(), { icon: SkipForward, executeShortcut: 'n' }),
    createToggleCommand('playback-prev', 'playback', 'Previous track', 'Play the previous track', ['prev', 'previous', '上一首'], context => context.playback.prev(), { icon: SkipBack, executeShortcut: 'b' }),
    createToggleCommand('playback-loop', 'playback', 'Toggle loop', 'Change loop mode', ['loop', '循环'], context => context.playback.toggleLoop(), { icon: Repeat, executeShortcut: 'l' }),
    createToggleCommand(
        'playback-like',
        'playback',
        'Like current song',
        'Add the current song to your favourites, or take it back out',
        ['like', 'unlike', 'favourite', 'favorite', 'star', '喜欢', '收藏', '取消收藏'],
        context => { void context.playback.toggleSongLike(); },
        {
            icon: Heart,
            // Whether it likes or unlikes is the one thing the static title cannot say.
            isAvailable: context => (context ? Boolean(context.shared.currentSong) : true),
        },
    ),
    createToggleCommand(
        'playback-add-to-playlist',
        'playback',
        'Add to a playlist',
        'Put the current song in one of your playlists',
        ['add to playlist', 'playlist', 'collect', '添加到歌单', '收藏到歌单', '加入歌单'],
        context => context.playback.openAddToPlaylist(),
        {
            icon: Star,
            isAvailable: context => (context ? context.playback.canAddCurrentSongToPlaylist : true),
        },
    ),
    createToggleCommand(
        'playback-mute',
        'playback',
        'Mute',
        'Silence playback, or bring the sound back',
        ['unmute', 'silence', '静音', '取消静音'],
        context => context.playback.toggleMute(),
        { icon: VolumeX },
    ),
    createToggleCommand(
        'playback-volume-up',
        'playback',
        'Volume up',
        'Raise the volume by 5%',
        ['louder', 'increase volume', '音量加', '调大音量', '大声'],
        context => stepVolumeUnlessFixed(context, VOLUME_STEP),
        { icon: Volume2 },
    ),
    createToggleCommand(
        'playback-volume-down',
        'playback',
        'Volume down',
        'Lower the volume by 5%',
        ['quieter', 'decrease volume', '音量减', '调小音量', '小声'],
        context => stepVolumeUnlessFixed(context, -VOLUME_STEP),
        { icon: Volume1 },
    ),
    createToggleCommand(
        'playback-volume-max',
        'playback',
        'Volume: full',
        'Turn the volume all the way up',
        ['max volume', 'full volume', '音量最大', '满音量', '开到最大'],
        context => setVolumeUnlessFixed(context, 1),
        { icon: Volume2 },
    ),
    createToggleCommand(
        'playback-volume-half',
        'playback',
        'Volume: half',
        'Set the volume to 50%',
        ['half volume', 'fifty percent', '一半音量', '半音量'],
        context => setVolumeUnlessFixed(context, 0.5),
        { icon: Volume1 },
    ),
    {
        id: 'playback-clear-queue',

        group: 'playback',
        title: 'Clear queue',
        description: 'Remove all songs from the current play queue',
        keywords: ['empty queue', 'clear playlist', 'remove all songs', '清空队列', '清空播放队列', '清除队列'],
        icon: ListX,
        disabledReason: context => (context && context.playback.queue.length === 0 ? 'palette.disabled.queueEmpty' : null),
        execute: (_input, context) => {
            if (context.playback.queue.length === 0) {
                return false;
            }
            context.playback.clearQueue();
            return true;
        },
    },
    {
        id: 'playback-toggle-pure-music',
        // 只对本地歌曲有意义，与两个歌词匹配窗口里的「标记为纯音乐」是同一个开关。
        isAvailable: context => (context ? context.playback.canToggleCurrentSongPureMusicMark : true),
        group: 'playback',
        title: 'Mark or unmark as instrumental',
        description: 'Mark the current local song as instrumental so its lyrics are no longer matched automatically; run again to unmark',
        keywords: ['instrumental', 'pure music', 'no lyrics', '纯音乐', '标记纯音乐', '取消纯音乐', '无歌词'],
        icon: Piano,
        execute: (_input, context) => context.playback.toggleCurrentSongPureMusicMark(),
    }
];
