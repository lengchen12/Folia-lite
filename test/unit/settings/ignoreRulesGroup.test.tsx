// @vitest-environment jsdom
// 忽略规则分组：有预算时先弹确认，= 0 时直接写；确认框不是装饰，它挡住的那次写入必须真的没发生。
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as IgnoreFilesModule from '../../../src/services/localLibraryIgnoreFiles';

const io = vi.hoisted(() => ({
    listIgnoreRoots: vi.fn(),
    readIgnoreFile: vi.fn(),
    loadIgnoreSongSnapshot: vi.fn(),
    writeIgnoreFile: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('../../../src/components/modal/settings/pages/settingsPageContext', () => ({
    useSettingsPage: () => ({ isElectron: true }),
}));
vi.mock('../../../src/components/shared/ConfirmDialog', () => ({
    default: ({ isOpen, onConfirm, title }: { isOpen: boolean; onConfirm: () => void; title: string }) => (
        isOpen ? <button data-testid="confirm" onClick={onConfirm}>{title}</button> : null
    ),
}));
vi.mock('../../../src/services/localLibraryIgnoreFiles', async importOriginal => {
    const actual = await importOriginal<typeof IgnoreFilesModule>();
    return {
        ...actual,
        listIgnoreRoots: io.listIgnoreRoots,
        readIgnoreFile: io.readIgnoreFile,
        loadIgnoreSongSnapshot: io.loadIgnoreSongSnapshot,
        writeIgnoreFile: io.writeIgnoreFile,
    };
});

import { describeFoliaIgnoreRules } from '../../../src/utils/foliaIgnore';
import IgnoreRulesGroup from '../../../src/components/modal/settings/pages/storage/IgnoreRulesGroup';

const { listIgnoreRoots, readIgnoreFile, loadIgnoreSongSnapshot, writeIgnoreFile } = io;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const TEXT = 'cache/\n';

const buttonWith = (label: string): HTMLButtonElement => {
    const button = Array.from(container.querySelectorAll('button'))
        .find(candidate => candidate.textContent === label);
    if (!button) throw new Error(`button not found: ${label}`);
    return button;
};

const openEditor = async () => {
    await act(async () => {
        buttonWith('options.ignoreRulesEdit').click();
    });
};

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    listIgnoreRoots.mockResolvedValue([
        { rootFolderName: '歌曲', rootPath: 'D:\\lib\\歌曲', exists: true, ruleCount: 1 },
    ]);
    readIgnoreFile.mockResolvedValue({
        rootFolderName: '歌曲',
        exists: true,
        text: TEXT,
        rules: describeFoliaIgnoreRules(TEXT),
    });
    writeIgnoreFile.mockResolvedValue(undefined);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
});

describe('IgnoreRulesGroup', () => {
    it('预算为 0 时保存直接写盘，不弹确认', async () => {
        loadIgnoreSongSnapshot.mockResolvedValue([{ filePath: '歌曲/a.flac' }]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();

        expect(container.querySelector('textarea')).not.toBeNull();
        await act(async () => {
            buttonWith('options.ignoreRulesSave').click();
        });

        expect(container.querySelector('[data-testid="confirm"]')).toBeNull();
        expect(writeIgnoreFile).toHaveBeenCalledTimes(1);
        expect(writeIgnoreFile).toHaveBeenCalledWith('歌曲', TEXT);
    });

    it('有歌会被移出时先弹确认，确认后才写', async () => {
        loadIgnoreSongSnapshot.mockResolvedValue([{ filePath: '歌曲/cache/a.flac' }]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();

        await act(async () => {
            buttonWith('options.ignoreRulesSave').click();
        });
        expect(container.querySelector('[data-testid="confirm"]')).not.toBeNull();
        expect(writeIgnoreFile).not.toHaveBeenCalled();

        await act(async () => {
            (container.querySelector('[data-testid="confirm"]') as HTMLButtonElement).click();
        });
        expect(writeIgnoreFile).toHaveBeenCalledWith('歌曲', TEXT);
    });

    it('新建时先读磁盘上的文件，不用空模板盖掉已有内容', async () => {
        listIgnoreRoots.mockResolvedValue([
            { rootFolderName: '歌曲', rootPath: 'D:\\lib\\歌曲', exists: false, ruleCount: 0 },
        ]);
        readIgnoreFile.mockResolvedValue({
            rootFolderName: '歌曲',
            exists: true,
            text: 'disk/\n',
            rules: describeFoliaIgnoreRules('disk/\n'),
        });
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await act(async () => {
            buttonWith('options.ignoreRulesCreate').click();
        });

        const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
        expect(textarea).not.toBeNull();
        expect(textarea.value).toBe('disk/\n');
    });

    it('保存失败在分组里报错，不显示已保存', async () => {
        loadIgnoreSongSnapshot.mockResolvedValue([{ filePath: '歌曲/a.flac' }]);
        writeIgnoreFile.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();

        await act(async () => {
            buttonWith('options.ignoreRulesSave').click();
        });

        expect(container.textContent).toContain('options.ignoreRulesSaveFailed');
        expect(container.textContent).not.toContain('options.ignoreRulesSaved');
    });
});
