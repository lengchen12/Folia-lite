import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { applyDevDataPaths } = require('../../../electron/portable.cjs') as {
    applyDevDataPaths: (options: {
        app: {
            isPackaged: boolean;
            getAppPath: () => string;
            getPath: (name: string) => string;
            setPath: (name: string, value: string) => void;
        };
    }) => { userData: string; migratedFrom: string | null; liftedFrom: string | null } | null;
};

function fakeApp(root: string, appData: string) {
    const paths: Record<string, string> = { appData, userData: path.join(appData, 'Folia') };
    return {
        isPackaged: false,
        getAppPath: () => root,
        getPath: (name: string) => paths[name] ?? '',
        setPath: (name: string, value: string) => { paths[name] = value; },
        paths,
    };
}

function tempRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-data-root-'));
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    const appData = path.join(root, 'appdata');
    fs.mkdirSync(appData, { recursive: true });
    return { root, appData };
}

describe('applyDevDataPaths', () => {
    it('puts dev data in <repo>/data and migrates the old data/dev up one level', () => {
        const { root, appData } = tempRoot();
        const legacy = path.join(root, 'data', 'dev');
        fs.mkdirSync(legacy, { recursive: true });
        fs.writeFileSync(path.join(legacy, 'config.json'), '{"songs":[1,2,3]}');
        fs.mkdirSync(path.join(legacy, 'session'));
        fs.writeFileSync(path.join(legacy, 'session', 'state'), 'x');

        const app = fakeApp(root, appData);
        const result = applyDevDataPaths({ app });

        expect(result?.userData).toBe(path.join(root, 'data'));
        expect(result?.liftedFrom).toBe(legacy);
        expect(fs.existsSync(path.join(root, 'data', 'config.json'))).toBe(true);
        expect(fs.existsSync(path.join(root, 'data', 'session', 'state'))).toBe(true);
        expect(fs.existsSync(legacy)).toBe(false);
        expect(app.paths.userData).toBe(path.join(root, 'data'));
        expect(app.paths.sessionData).toBe(path.join(root, 'data', 'session'));
    });

    it('is idempotent: a second run changes nothing and never deletes the live config', () => {
        const { root, appData } = tempRoot();
        const dataRoot = path.join(root, 'data');
        fs.writeFileSync(path.join(dataRoot, 'config.json'), '{"keep":true}');
        const legacy = path.join(dataRoot, 'dev');
        fs.mkdirSync(legacy, { recursive: true });
        fs.writeFileSync(path.join(legacy, 'config.json'), '{"stale":true}');

        const app = fakeApp(root, appData);
        const first = applyDevDataPaths({ app });
        const second = applyDevDataPaths({ app });

        expect(first?.liftedFrom).toBeNull();
        expect(second?.liftedFrom).toBeNull();
        expect(fs.readFileSync(path.join(dataRoot, 'config.json'), 'utf8')).toBe('{"keep":true}');
        expect(fs.existsSync(legacy)).toBe(true);
    });

    it('merges the old %APPDATA%/Folia-dev into data/ once', () => {
        const { root, appData } = tempRoot();
        const legacy = path.join(appData, 'Folia-dev');
        fs.mkdirSync(legacy, { recursive: true });
        fs.writeFileSync(path.join(legacy, 'config.json'), '{"from":"appdata"}');

        const app = fakeApp(root, appData);
        const result = applyDevDataPaths({ app });

        expect(result?.migratedFrom).toBe(legacy);
        expect(fs.readFileSync(path.join(root, 'data', 'config.json'), 'utf8')).toBe('{"from":"appdata"}');
        expect(fs.existsSync(legacy)).toBe(false);
    });

    it('returns null when running packaged', () => {
        const app = { ...fakeApp('D:/nowhere', 'D:/nowhere'), isPackaged: true };
        expect(applyDevDataPaths({ app })).toBeNull();
    });
});
