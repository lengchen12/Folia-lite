import { Captions } from 'lucide-react';
import { createSettingsAnchorCommand } from '../commandFactories';
import type { CommandPaletteCommand } from '../types';

// src/components/command-palette/commands/subtitleSettingsCommand.ts
// One place for the subtitles while a song plays: the bottom subtitle's rows and what each row shows,
// its backdrop, and the 副字幕. Replaces cycling 副字幕内容 as the subtitle button above the player bar:
// that mode no longer drives the bottom subtitle most styles show, so cycling it often changed nothing.

export const subtitleSettingsCommand: CommandPaletteCommand = createSettingsAnchorCommand(
    'settings-subtitles',
    'Subtitles',
    'Bottom subtitle rows and what each row shows, its backdrop, size and blur, and the secondary subtitle',
    [
        'subtitle settings', 'subtitle layout', 'subtitle rows', 'captions',
        'subtitle size', 'subtitle blur',
        '字幕设置', '字幕调节', '字幕行数', '三行字幕', '字幕大小', '字幕尺寸', '字幕模糊',
    ],
    'subtitleSettings',
    { icon: Captions },
);
