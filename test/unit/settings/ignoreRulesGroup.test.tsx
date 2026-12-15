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
    default: ({ isOpen, onConfirm, onClose, title }: { isOpen: boolean; onConfirm: () => void; onClose: () => void; title: string }) => (
        isOpen
            ? (
                <>
                    <button data-testid="confirm" onClick={onConfirm}>{title}</button>
                    <button data-testid="cancel" onClick={onClose}>cancel</button>
                </>
            )
            : null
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
    const buttons = Array.from(container.querySelectorAll('button'));
    const button = buttons.find(candidate => candidate.textContent === label);
    if (!button) throw new Error(`button not found: ${label}`);
    return button;
};

const buttonsWith = (label: string): HTMLButtonElement[] => (
    Array.from(container.querySelectorAll('button')).filter(candidate => candidate.textContent === label)
);

const typeIntoTextarea = async (value: string) => {
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
        setValue.call(textarea, value);
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
};

const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

const musicRoot = (rootFolderName: string) => ({
    rootFolderName,
    rootPath: `D:\\lib\\${rootFolderName}`,
    exists: true,
    ruleCount: 1,
});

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

    it('有未保存修改时切换到另一个根目录先确认，取消则保留修改', async () => {
        listIgnoreRoots.mockResolvedValue([musicRoot('歌曲'), musicRoot('备份')]);
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();
        await typeIntoTextarea('changed/\n');

        await act(async () => {
            buttonsWith('options.ignoreRulesEdit')[1].click();
        });
        expect(container.textContent).toContain('options.ignoreRulesDiscardTitle');
        expect(readIgnoreFile).toHaveBeenCalledTimes(1);
        expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('changed/\n');

        await act(async () => {
            (container.querySelector('[data-testid="cancel"]') as HTMLButtonElement).click();
        });
        expect(readIgnoreFile).toHaveBeenCalledTimes(1);
        expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('changed/\n');
    });

    it('确认放弃修改后才切换到另一个根目录', async () => {
        listIgnoreRoots.mockResolvedValue([musicRoot('歌曲'), musicRoot('备份')]);
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        readIgnoreFile.mockImplementation(async (rootFolderName: string) => ({
            rootFolderName,
            exists: true,
            text: rootFolderName === '备份' ? 'other/\n' : TEXT,
            rules: [],
        }));
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();
        await typeIntoTextarea('changed/\n');

        await act(async () => {
            buttonsWith('options.ignoreRulesEdit')[1].click();
        });
        await act(async () => {
            (container.querySelector('[data-testid="confirm"]') as HTMLButtonElement).click();
        });

        expect(readIgnoreFile).toHaveBeenLastCalledWith('备份');
        expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('other/\n');
    });

    it('有未保存修改时重新读取先确认，确认后才读磁盘', async () => {
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();
        await typeIntoTextarea('changed/\n');

        await act(async () => {
            buttonWith('options.ignoreRulesReload').click();
        });
        expect(container.textContent).toContain('options.ignoreRulesDiscardTitle');
        expect(readIgnoreFile).toHaveBeenCalledTimes(1);

        await act(async () => {
            (container.querySelector('[data-testid="confirm"]') as HTMLButtonElement).click();
        });
        expect(readIgnoreFile).toHaveBeenCalledTimes(2);
        expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe(TEXT);
    });

    it('有未保存修改时关闭编辑器先确认，取消则保持打开', async () => {
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();
        await typeIntoTextarea('changed/\n');

        await act(async () => {
            buttonWith('options.ignoreRulesCancel').click();
        });
        expect(container.textContent).toContain('options.ignoreRulesDiscardTitle');
        expect(container.querySelector('textarea')).not.toBeNull();

        await act(async () => {
            (container.querySelector('[data-testid="confirm"]') as HTMLButtonElement).click();
        });
        expect(container.querySelector('textarea')).toBeNull();
    });

    it('没有修改时切换根目录、重读与关闭都不问', async () => {
        listIgnoreRoots.mockResolvedValue([musicRoot('歌曲'), musicRoot('备份')]);
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();

        await act(async () => {
            buttonWith('options.ignoreRulesReload').click();
        });
        expect(container.querySelector('[data-testid="confirm"]')).toBeNull();
        expect(readIgnoreFile).toHaveBeenCalledTimes(2);

        await act(async () => {
            buttonsWith('options.ignoreRulesEdit')[1].click();
        });
        expect(container.querySelector('[data-testid="confirm"]')).toBeNull();

        await act(async () => {
            buttonWith('options.ignoreRulesCancel').click();
        });
        expect(container.querySelector('textarea')).toBeNull();
    });

    it('只认最后一次读取：早先的读取晚到失败不会关掉后打开的编辑器', async () => {
        listIgnoreRoots.mockResolvedValue([musicRoot('歌曲'), musicRoot('备份')]);
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        const first = deferred<{ rootFolderName: string; exists: boolean; text: string; rules: [] }>();
        readIgnoreFile.mockImplementation((rootFolderName: string) => (
            rootFolderName === '歌曲'
                ? first.promise
                : Promise.resolve({ rootFolderName, exists: true, text: 'other/\n', rules: [] })
        ));
        await act(async () => { root.render(<IgnoreRulesGroup />); });

        await act(async () => {
            buttonsWith('options.ignoreRulesEdit')[0].click();
        });
        await act(async () => {
            buttonsWith('options.ignoreRulesEdit')[1].click();
        });
        expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('other/\n');

        await act(async () => {
            first.reject(new Error('gone'));
        });
        expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('other/\n');
        expect(container.textContent).not.toContain('options.ignoreRulesReadFailed');
    });

    it('只认最后一次列表读取：先发出的晚返回不会盖掉新的', async () => {
        loadIgnoreSongSnapshot.mockResolvedValue([]);
        listIgnoreRoots.mockResolvedValue([musicRoot('歌曲')]);
        await act(async () => { root.render(<IgnoreRulesGroup />); });
        await openEditor();

        const older = deferred<ReturnType<typeof musicRoot>[]>();
        const newer = deferred<ReturnType<typeof musicRoot>[]>();
        listIgnoreRoots.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

        await act(async () => {
            buttonWith('options.ignoreRulesSave').click();
        });
        await act(async () => {
            buttonWith('options.ignoreRulesSave').click();
        });
        await act(async () => {
            newer.resolve([musicRoot('新')]);
        });
        await act(async () => {
            older.resolve([musicRoot('旧')]);
        });

        expect(container.textContent).toContain('新');
        expect(container.textContent).not.toContain('旧');
    });
});
