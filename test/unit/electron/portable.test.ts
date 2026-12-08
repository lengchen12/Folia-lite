import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// test/unit/electron/portable.test.ts
// A packaged build keeps everything next to its own exe: no %APPDATA%, no registry, copy the folder
// and the library, settings and caches come with it. A read-only install (Program Files, a read-only
// stick) is not a fallback case any more: applyPortablePaths reports ok:false and main.cjs stops with
// an error box, so the library never quietly lands in the roaming profile.

type FsLike = {
    existsSync: (target: string) => boolean;
    accessSync?: (target: string, mode?: number) => void;
    mkdirSync?: (target: string, options?: { recursive?: boolean }) => void;
    writeFileSync?: (target: string, data: string) => void;
    unlinkSync?: (target: string) => void;
};

// The probe in canWriteDataDir creates the folder, writes a file, deletes it. A fake fs that only
// answers existsSync therefore reads as "cannot write", which is what the read-only case needs.
const writableFs = (): FsLike => ({
    existsSync: () => true,
    mkdirSync: () => undefined,
    writeFileSync: () => undefined,
    unlinkSync: () => undefined,
});

const require = createRequire(import.meta.url);

const {
    PORTABLE_MARKER_FILE,
    applyPortablePaths,
    applyDevDataPaths,
    resolvePortableRoot,
} = require('../../../electron/portable.cjs') as {
    PORTABLE_MARKER_FILE: string;
    applyPortablePaths: (input: {
        app: { isPackaged: boolean; getPath: (name: string) => string; setPath: (name: string, value: string) => void };
        exePath: string;
        env: Record<string, string | undefined>;
        fs: FsLike;
        pathModule?: { join: (...parts: string[]) => string };
    }) => { root: string; dataDir: string; source: string } | null;
    applyDevDataPaths: (input: {
        app: {
            isPackaged: boolean;
            getAppPath: () => string;
            getPath: (name: string) => string;
            setPath: (name: string, value: string) => void;
        };
        pathModule?: { join: (...parts: string[]) => string };
        fs?: {
            existsSync: (target: string) => boolean;
            mkdirSync?: (target: string, options?: { recursive?: boolean }) => void;
            renameSync?: (from: string, to: string) => void;
            copyFileSync?: (from: string, to: string) => void;
            readdirSync?: (target: string) => unknown;
            statSync?: (target: string) => unknown;
            rmSync?: (target: string, options?: { recursive?: boolean; force?: boolean }) => void;
        };
    }) => { userData: string; migratedFrom: string | null } | null;
    resolvePortableRoot: (input: {
        isPackaged: boolean;
        exePath: string;
        env: Record<string, string | undefined>;
        fs: FsLike;
        pathModule?: { join: (...parts: string[]) => string };
    }) => { root: string; source: string } | null;
};

const fsWith = (...present: string[]): FsLike => ({
    existsSync: target => present.includes(target),
    accessSync: () => undefined,
});

const readOnlyFs = (...present: string[]): FsLike => ({
    existsSync: target => present.includes(target),
    accessSync: () => {
        throw new Error('EACCES');
    },
});

// Mirrors the real thing on Windows; the module under test uses node:path, this is only for the
// strings the test expects back.
const join = (...parts: string[]) => parts.join('/').replace(/\/+/g, '/');
const dirname = (target: string) => target.slice(0, target.lastIndexOf('/')) || target;
const fakePath = { join, dirname };

describe('portable mode', () => {
    it('keeps a packaged build beside its exe even without a marker', () => {
        const resolved = resolvePortableRoot({
            isPackaged: true,
            exePath: 'D:/Folia/Folia.exe',
            env: {},
            fs: fsWith(),
            pathModule: fakePath,
        });
        expect(resolved).toEqual({ root: 'D:/Folia', source: 'beside-exe' });
    });

    it('still answers beside-exe for a read-only folder, leaving the abort to the caller', () => {
        const resolved = resolvePortableRoot({
            isPackaged: true,
            exePath: 'C:/Program Files/Folia/Folia.exe',
            env: {},
            fs: readOnlyFs(),
            pathModule: fakePath,
        });
        expect(resolved).toEqual({ root: 'C:/Program Files/Folia', source: 'beside-exe' });
    });

    it('reports the marker when the folder carries one', () => {
        const resolved = resolvePortableRoot({
            isPackaged: true,
            exePath: 'D:/Folia/Folia.exe',
            env: {},
            fs: fsWith(`D:/Folia/${PORTABLE_MARKER_FILE}`),
            pathModule: fakePath,
        });
        expect(resolved).toEqual({ root: 'D:/Folia', source: 'marker' });
    });

    it('reports an unwritable data folder instead of falling back to %APPDATA%', () => {
        const set: Record<string, string> = {};
        const applied = applyPortablePaths({
            app: {
                isPackaged: true,
                getPath: () => 'D:/Folia/Folia.exe',
                setPath: (name, value) => {
                    set[name] = value;
                },
            },
            exePath: 'D:/Folia/Folia.exe',
            env: {},
            fs: readOnlyFs(`D:/Folia/${PORTABLE_MARKER_FILE}`),
            pathModule: fakePath,
        });
        expect(applied).toEqual({
            ok: false,
            root: 'D:/Folia',
            dataDir: 'D:/Folia/data',
            source: 'marker',
            reason: 'unwritable',
        });
        expect(set).toEqual({});
    });

    it('reads electron-builder\'s PORTABLE_EXECUTABLE_DIR', () => {
        const resolved = resolvePortableRoot({
            isPackaged: true,
            exePath: 'C:/Temp/app/Folia.exe',
            env: { PORTABLE_EXECUTABLE_DIR: 'E:/green' },
            fs: fsWith('E:/green'),
            pathModule: fakePath,
        });
        expect(resolved).toEqual({ root: 'E:/green', source: 'env' });
    });

    it('lets FOLIA_PORTABLE_DIR win, so a dev run can try it without a build', () => {
        const resolved = resolvePortableRoot({
            isPackaged: false,
            exePath: 'D:/Code/Folia/node_modules/electron/dist/electron.exe',
            env: { FOLIA_PORTABLE_DIR: 'D:/green', PORTABLE_EXECUTABLE_DIR: 'E:/other' },
            fs: fsWith('D:/green', 'E:/other'),
            pathModule: fakePath,
        });
        expect(resolved).toEqual({ root: 'D:/green', source: 'explicit' });
    });

    it('ignores an override whose directory is not there', () => {
        const resolved = resolvePortableRoot({
            isPackaged: true,
            exePath: 'D:/Folia/Folia.exe',
            env: { FOLIA_PORTABLE_DIR: 'Z:/gone' },
            fs: fsWith(`D:/Folia/${PORTABLE_MARKER_FILE}`),
            pathModule: fakePath,
        });
        expect(resolved).toEqual({ root: 'D:/Folia', source: 'marker' });
    });

    it('keeps a dev run on the roaming profile', () => {
        const resolved = resolvePortableRoot({
            isPackaged: false,
            exePath: 'D:/Code/Folia/node_modules/electron/dist/electron.exe',
            env: {},
            fs: fsWith(),
            pathModule: fakePath,
        });
        expect(resolved).toBeNull();
    });

    it('moves userData, sessionData and logs under <root>/data', () => {
        const set: Record<string, string> = {};
        const applied = applyPortablePaths({
            app: {
                isPackaged: true,
                getPath: name => (name === 'exe' ? 'D:/Folia/Folia.exe' : 'C:/Users/me/AppData/Roaming/Folia'),
                setPath: (name, value) => { set[name] = value; },
            },
            exePath: 'D:/Folia/Folia.exe',
            env: {},
            fs: writableFs(),
            pathModule: fakePath,
        });

        expect(applied).toEqual({
            ok: true,
            root: 'D:/Folia',
            dataDir: 'D:/Folia/data',
            source: 'marker',
        });
        expect(set).toEqual({
            userData: 'D:/Folia/data',
            sessionData: 'D:/Folia/data/session',
            logs: 'D:/Folia/data/logs',
            crashDumps: 'D:/Folia/data/crash-dumps',
        });
    });

    it('points a dev run at the repo data folder instead of the system drive', () => {
        const set: Record<string, string> = {};
        const applied = applyDevDataPaths({
            app: {
                isPackaged: false,
                getPath: name => (name === 'appData' ? 'C:/Users/me/AppData/Roaming' : ''),
                getAppPath: () => 'D:/Code Env/Dev/folia-lite',
                setPath: (name, value) => { set[name] = value; },
            },
            pathModule: fakePath,
            fs: {
                existsSync: () => false,
                mkdirSync: () => undefined,
            },
        });

        // 开发版与打包版同一个数据根形状：<repo>/data，不再多套一层 dev/。
        expect(applied).toEqual({
            userData: 'D:/Code Env/Dev/folia-lite/data',
            migratedFrom: null,
            liftedFrom: null,
        });
        expect(set).toEqual({
            userData: 'D:/Code Env/Dev/folia-lite/data',
            sessionData: 'D:/Code Env/Dev/folia-lite/data/session',
            logs: 'D:/Code Env/Dev/folia-lite/data/logs',
            crashDumps: 'D:/Code Env/Dev/folia-lite/data/crash-dumps',
        });
    });

    it('moves an old %APPDATA% dev profile into the repo data folder once', () => {
        const set: Record<string, string> = {};
        const renamed: Array<[string, string]> = [];
        let listing = 0;
        const legacy = 'C:/Users/me/AppData/Roaming/Folia-dev';
        const applied = applyDevDataPaths({
            app: {
                isPackaged: false,
                getPath: name => (name === 'appData' ? 'C:/Users/me/AppData/Roaming' : ''),
                getAppPath: () => 'D:/Code Env/Dev/folia-lite',
                setPath: (name, value) => { set[name] = value; },
            },
            pathModule: fakePath,
            fs: {
                existsSync: target => target === legacy,
                mkdirSync: () => undefined,
                renameSync: (from, to) => { renamed.push([from, to]); },
                readdirSync: () => {
                    listing += 1;
                    return listing === 1 ? [{ name: 'config.json', isDirectory: () => false }] : [];
                },
                rmSync: () => undefined,
            },
        });

        // 合并按文件 rename：旧目录里的每一项落到 data/ 下，而不是整个文件夹搬过去。
        expect(renamed).toEqual([[
            `${legacy}/config.json`,
            'D:/Code Env/Dev/folia-lite/data/config.json',
        ]]);
        expect(applied?.migratedFrom).toBe(legacy);
        expect(set.userData).toBe('D:/Code Env/Dev/folia-lite/data');
    });

    it('leaves the packaged data path alone', () => {
        expect(applyDevDataPaths({
            app: { isPackaged: true, getAppPath: () => '', getPath: () => '', setPath: () => undefined },
            pathModule: fakePath,
        })).toBeNull();
    });
});
