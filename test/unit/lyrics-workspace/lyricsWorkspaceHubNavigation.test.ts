import { afterEach, describe, expect, it } from 'vitest';
import { lyricsWorkspaceCommands } from '@/components/command-palette/commands/lyricsWorkspaceCommands';
import {
    openAmllSource,
    openBatchExport,
    returnToLyricsHub,
    useLyricsWorkspaceStore,
} from '@/stores/useLyricsWorkspaceStore';

// test/unit/lyrics-workspace/lyricsWorkspaceHubNavigation.test.ts
// 「歌词工作台」总入口打开卡片导航；AMLL 与批量导出是互斥子浮窗；分区深链继续打开原工作台。

const resetStore = () => {
    useLyricsWorkspaceStore.setState({
        open: false,
        hubOpen: false,
        amllSourceOpen: false,
        batchExportOpen: false,
        mode: 'timing',
        section: 'source',
        timingMode: 'auto',
        translationSong: null,
    });
};

afterEach(resetStore);

describe('lyrics workspace hub navigation', () => {
    it('opens the hub from the lyrics-open command without opening the old workspace', () => {
        resetStore();
        const command = lyricsWorkspaceCommands.find(entry => entry.id === 'lyrics-open');
        expect(command).toBeDefined();
        expect(command!.execute({} as never, {} as never)).toBe(true);
        expect(useLyricsWorkspaceStore.getState()).toMatchObject({
            open: false,
            hubOpen: true,
            amllSourceOpen: false,
            batchExportOpen: false,
        });
    });

    it('keeps hub child panels mutually exclusive and returns to the hub', () => {
        resetStore();
        openAmllSource();
        expect(useLyricsWorkspaceStore.getState()).toMatchObject({
            open: false,
            hubOpen: false,
            amllSourceOpen: true,
            batchExportOpen: false,
        });
        openBatchExport();
        expect(useLyricsWorkspaceStore.getState()).toMatchObject({
            open: false,
            hubOpen: false,
            amllSourceOpen: false,
            batchExportOpen: true,
        });
        returnToLyricsHub();
        expect(useLyricsWorkspaceStore.getState()).toMatchObject({
            open: false,
            hubOpen: true,
            amllSourceOpen: false,
            batchExportOpen: false,
        });
        useLyricsWorkspaceStore.getState().closeLyricsHub();
        expect(useLyricsWorkspaceStore.getState()).toMatchObject({
            open: false,
            hubOpen: false,
            amllSourceOpen: false,
            batchExportOpen: false,
        });
    });

    it('keeps section deep links opening the workspace directly', () => {
        resetStore();
        const command = lyricsWorkspaceCommands.find(entry => entry.id === 'lyrics-open-timing');
        expect(command).toBeDefined();
        expect(command!.execute({} as never, {} as never)).toBe(true);
        expect(useLyricsWorkspaceStore.getState()).toMatchObject({
            open: true,
            hubOpen: false,
            mode: 'timing',
            section: 'timing',
        });
    });

    it('does not expose removed proofread and test sections as standalone commands', () => {
        expect(lyricsWorkspaceCommands.some(entry => entry.id === 'lyrics-open-content')).toBe(false);
        expect(lyricsWorkspaceCommands.some(entry => entry.id === 'lyrics-open-test')).toBe(false);
    });
});
