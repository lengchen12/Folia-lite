import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The afterPack check that fails a package whose electronLanguages pruned a locale "follow system" needs.
const require = createRequire(import.meta.url);
type Context = {
    electronPlatformName: string;
    appOutDir: string;
    packager: {
        getResourcesDir: (out: string) => string;
    };
};
const { verifyBundledLocales } = require('../../../build/afterPack.cjs') as {
    verifyBundledLocales: (context: Context) => Promise<void>;
};
const directories: string[] = [];
const pakLocales = ['en-US', 'zh-CN', 'zh-TW', 'id'];

afterEach(async () => {
    await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

/** A packed Windows app with every locale electron-builder should have kept. */
async function bundle() {
    const appOutDir = await mkdtemp(path.join(os.tmpdir(), 'folia-locales-'));
    directories.push(appOutDir);
    const resources = path.join(appOutDir, 'Folia.app', 'Contents', 'Resources');
    const context: Context = {
        electronPlatformName: 'win32',
        appOutDir,
        packager: { getResourcesDir: () => resources },
    };
    const files = pakLocales.map(locale => path.join(appOutDir, 'locales', `${locale}.pak`));
    for (const file of files) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, 'locale fixture');
    }
    return { context };
}

describe('verifyBundledLocales', () => {
    it('accepts a complete win32 bundle', async () => {
        const { context } = await bundle();
        await expect(verifyBundledLocales(context)).resolves.toBeUndefined();
    });

    it('rejects a win32 bundle without zh-CN.pak', async () => {
        const { context } = await bundle();
        await rm(path.join(context.appOutDir, 'locales', 'zh-CN.pak'));
        await expect(verifyBundledLocales(context)).rejects.toThrow('zh-CN.pak');
    });
});
