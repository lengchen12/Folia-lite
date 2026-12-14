// test/unit/services/localLibraryIgnoreFiles.test.ts
// .foliaignore 的读写、解析与预算：预算按扫描的走法判（目录规则剪掉整棵子树），
// 读永远以磁盘为准，写失败如实抛错并保住旧内容。
import { describe, expect, it, vi } from 'vitest';
import {
    IgnoreFileError,
    countIgnoredSongs,
    ignoreFailureOf,
    isIgnoredByScan,
    listIgnoreRoots,
    loadIgnoreSongSnapshot,
    planIgnorePreview,
    readIgnoreFile,
    removeIgnoreRuleFromText,
    rootIsIgnoredBy,
    writeIgnoreFile,
    type IgnoreFilesDeps,
    type IgnoreSongSnapshot,
} from '../../../src/services/localLibraryIgnoreFiles';
import { createFoliaIgnoreMatcher } from '../../../src/utils/foliaIgnore';

type FakeOptions = { failRead?: unknown; failWrite?: unknown };

const failing = (name: string) => {
    const error = new Error(name);
    error.name = name;
    return error;
};

/** One library root as a directory handle, holding only its .foliaignore. */
const fakeRoot = (text: string | null, options: FakeOptions = {}) => {
    const files = new Map<string, string>();
    if (text !== null) files.set('.foliaignore', text);
    const abort = vi.fn();
    const handle = {
        getFileHandle: async (name: string, openOptions?: { create?: boolean }) => {
            if (!files.has(name)) {
                if (!openOptions?.create) throw failing('NotFoundError');
                files.set(name, '');
            }
            return {
                getFile: async () => {
                    if (options.failRead) throw options.failRead;
                    return { text: async () => files.get(name) ?? '' };
                },
                createWritable: async () => {
                    if (options.failWrite) throw options.failWrite;
                    let buffer = '';
                    return {
                        write: async (value: string) => {
                            buffer += value;
                        },
                        close: async () => {
                            files.set(name, buffer);
                        },
                        abort,
                    };
                },
            };
        },
    };
    return { handle: handle as unknown as FileSystemDirectoryHandle, files, abort };
};

const depsFor = (
    roots: Record<string, string | null>,
    songs: readonly IgnoreSongSnapshot[] = [],
    options: FakeOptions = {},
): IgnoreFilesDeps => {
    const handles: Record<string, FileSystemDirectoryHandle> = {};
    for (const [name, text] of Object.entries(roots)) handles[name] = fakeRoot(text, options).handle;
    return {
        getDirHandles: async () => handles,
        getLocalSongs: async () => songs,
        folderRootFor: name => (name in roots ? `D:\\lib\\${name}` : null),
    };
};

const songsOf = (...paths: string[]): IgnoreSongSnapshot[] => paths.map(filePath => ({ filePath }));

describe('planIgnorePreview', () => {
    it('每条规则都报出形态，并按扫描的走法数出会被移出的歌', () => {
        const text = [
            '# 注释行不算规则',
            'cache/',
            '*.tmp',
            '!keep.tmp',
            '/build/out',
            '',
        ].join('\n');
        const preview = planIgnorePreview(text, songsOf(
            '歌曲/cache/a.flac',
            '歌曲/loose.tmp',
            '歌曲/keep.tmp',
            '歌曲/build/out/b.flac',
            '歌曲/ok.flac',
        ), '歌曲');

        expect(preview.ruleCount).toBe(4);
        expect(preview.rules.map(rule => rule.text)).toEqual(['cache/', '*.tmp', '!keep.tmp', '/build/out']);
        expect(preview.rules[0].directoryOnly).toBe(true);
        expect(preview.rules[1].glob).toBe(true);
        expect(preview.rules[2].negated).toBe(true);
        expect(preview.rules[3].anchored).toBe(true);
        expect(preview.removed).toBe(3);
    });

    it('目录规则剪掉整棵子树，里面的取反规则挖不回来', () => {
        const preview = planIgnorePreview('cache/\n!cache/keep.flac\n', songsOf('歌曲/cache/keep.flac'), '歌曲');
        expect(preview.removed).toBe(1);
    });

    it('不属于该根目录的歌不计入预算', () => {
        const preview = planIgnorePreview('cache/\n', songsOf('另一个根/cache/a.flac'), '歌曲');
        expect(preview.removed).toBe(0);
    });
});

describe('isIgnoredByScan 与 countIgnoredSongs', () => {
    it('目录在走查时按目录判定，文件行按文件判定', () => {
        const matcher = createFoliaIgnoreMatcher('build/\n*.log\n');
        expect(isIgnoredByScan('build/x.txt', matcher)).toBe(true);
        expect(isIgnoredByScan('a/run.log', matcher)).toBe(true);
        expect(isIgnoredByScan('a/b.txt', matcher)).toBe(false);
        expect(countIgnoredSongs(songsOf('歌曲/build/x.txt', '歌曲/a.txt'), '歌曲', matcher)).toBe(1);
    });
});

describe('removeIgnoreRuleFromText', () => {
    it('按行号只去掉那一条，注释与空行留在原地', () => {
        const text = '# 说明\ncache/\n\n*.tmp\n';
        expect(removeIgnoreRuleFromText(text, 2)).toBe('# 说明\n\n*.tmp\n');
        expect(removeIgnoreRuleFromText(text, 4)).toBe('# 说明\ncache/\n\n');
    });

    it('CRLF 文本删行后仍是 CRLF，越界行号原样返回', () => {
        expect(removeIgnoreRuleFromText('a/\r\nb/\r\n', 1)).toBe('b/\r\n');
        expect(removeIgnoreRuleFromText('a/\n', 9)).toBe('a/\n');
    });
});

describe('rootIsIgnoredBy', () => {
    it('外层根的忽略规则罩住里层根时返回 true', () => {
        expect(rootIsIgnoredBy('歌曲/sub', '歌曲', 'sub/\n')).toBe(true);
        expect(rootIsIgnoredBy('歌曲/sub2', '歌曲', 'sub/\n')).toBe(false);
        expect(rootIsIgnoredBy('别的根', '歌曲', 'sub/\n')).toBe(false);
    });
});

describe('readIgnoreFile', () => {
    it('读磁盘上的整份文本，规则同时解析出来', async () => {
        const content = await readIgnoreFile('歌曲', depsFor({ 歌曲: 'cache/\n\n# 注释\n!a/b\n' }));
        expect(content.exists).toBe(true);
        expect(content.text).toBe('cache/\n\n# 注释\n!a/b\n');
        expect(content.rules.map(rule => rule.text)).toEqual(['cache/', '!a/b']);
    });

    it('没有文件时读成空文本，exists 为 false', async () => {
        const content = await readIgnoreFile('歌曲', depsFor({ 歌曲: null }));
        expect(content).toEqual({ rootFolderName: '歌曲', exists: false, text: '', rules: [] });
    });

    it('读不出来时按原因抛 IgnoreFileError', async () => {
        const deps = depsFor({ 歌曲: 'cache/\n' }, [], { failRead: failing('NotAllowedError') });
        await expect(readIgnoreFile('歌曲', deps)).rejects.toBeInstanceOf(IgnoreFileError);
        await expect(readIgnoreFile('歌曲', deps)).rejects.toMatchObject({ code: 'permission' });
    });
});

describe('writeIgnoreFile', () => {
    it('整份写入，文件不存在时创建', async () => {
        const root = fakeRoot(null);
        const deps: IgnoreFilesDeps = {
            getDirHandles: async () => ({ 歌曲: root.handle }),
            getLocalSongs: async () => [],
            folderRootFor: () => null,
        };
        await writeIgnoreFile('歌曲', 'cache/\n', deps);
        expect(root.files.get('.foliaignore')).toBe('cache/\n');
    });

    it('写入失败抛错、旧内容不动', async () => {
        const root = fakeRoot('旧内容\n', { failWrite: failing('NoModificationAllowedError') });
        const deps: IgnoreFilesDeps = {
            getDirHandles: async () => ({ 歌曲: root.handle }),
            getLocalSongs: async () => [],
            folderRootFor: () => null,
        };
        await expect(writeIgnoreFile('歌曲', '新内容\n', deps)).rejects.toMatchObject({ code: 'busy' });
        expect(root.files.get('.foliaignore')).toBe('旧内容\n');
    });
});

describe('listIgnoreRoots', () => {
    it('按名字排序，报出是否已有文件与规则数', async () => {
        const entries = await listIgnoreRoots(depsFor({ 乙: 'a/\n', 甲: null }));
        expect(entries.map(entry => entry.rootFolderName)).toEqual(['乙', '甲'].sort((a, b) => a.localeCompare(b)));
        expect(entries.find(entry => entry.rootFolderName === '乙')).toMatchObject({ exists: true, ruleCount: 1 });
        expect(entries.find(entry => entry.rootFolderName === '甲')).toMatchObject({ exists: false, ruleCount: 0 });
    });

    it('被外层忽略目录罩住的根不列出', async () => {
        const entries = await listIgnoreRoots(depsFor({ 歌曲: 'sub/\n', '歌曲/sub': 'x/\n' }));
        expect(entries.map(entry => entry.rootFolderName)).toEqual(['歌曲']);
    });

    it('读不到的根仍然列出，并带上原因', async () => {
        const handles: Record<string, FileSystemDirectoryHandle> = { 歌曲: fakeRoot('a/\n', { failRead: failing('SecurityError') }).handle };
        const entries = await listIgnoreRoots({
            getDirHandles: async () => handles,
            getLocalSongs: async () => [],
            folderRootFor: () => 'D:\\lib\\歌曲',
        });
        expect(entries).toEqual([{ rootFolderName: '歌曲', rootPath: 'D:\\lib\\歌曲', exists: false, ruleCount: 0, failure: 'permission' }]);
    });
});

describe('loadIgnoreSongSnapshot', () => {
    it('返回曲库现成的快照，不触发扫描', async () => {
        const songs = songsOf('歌曲/a.flac', '歌曲/b.flac');
        const getLocalSongs = vi.fn(async () => songs);
        await expect(loadIgnoreSongSnapshot({ ...depsFor({ 歌曲: '' }), getLocalSongs })).resolves.toBe(songs);
        expect(getLocalSongs).toHaveBeenCalledTimes(1);
    });
});

describe('ignoreFailureOf', () => {
    it('把文件系统异常的名字翻成页面要用的原因', () => {
        expect(ignoreFailureOf(failing('NotAllowedError'))).toBe('permission');
        expect(ignoreFailureOf(failing('InvalidStateError'))).toBe('busy');
        expect(ignoreFailureOf(failing('NotReadableError'))).toBe('readonly');
        expect(ignoreFailureOf(failing('NotFoundError'))).toBe('missing');
        expect(ignoreFailureOf(new Error('boom'))).toBe('unknown');
        expect(ignoreFailureOf(null)).toBe('unknown');
    });
});
