import { useMemo } from 'react';

// src/components/command-palette/globalShortcuts/modShortcutCommands.ts
// 模组系统已删：这里保留形状（一个空的命令集合与空的命令描述），让全局快捷键与设置页不必知道模组曾经存在。

export type ModShortcutCommand = {
    readonly id: string;
    readonly modName: string;
    readonly title: string;
};

export type MissingModShortcutCommand = {
    readonly reason: 'mod-inactive' | 'mod-missing';
    readonly modName: string;
    readonly name: string;
};

/** 没有模组，也就没有模组注册的快捷键命令。 */
const NO_COMMAND_IDS: ReadonlySet<string> = Object.freeze(new Set<string>());
const NO_COMMANDS: readonly ModShortcutCommand[] = Object.freeze([]);

export const getFoliumGlobalShortcutCommandIds = (): ReadonlySet<string> => NO_COMMAND_IDS;

export const useFoliumGlobalShortcutCommandIds = (): ReadonlySet<string> => NO_COMMAND_IDS;

export const useFoliumGlobalShortcutCommands = (_language: string): {
    commands: readonly ModShortcutCommand[];
    describeMissing: (commandId: string) => MissingModShortcutCommand | null;
} => useMemo(() => ({ commands: NO_COMMANDS, describeMissing: () => null }), []);
