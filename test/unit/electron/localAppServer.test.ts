import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createLocalAppServer, resolveRequestPath } = require('../../../electron/localAppServer.cjs') as {
    createLocalAppServer: (options: {
        distDir: string;
        port?: number;
        host?: string;
        logger?: { warn: (...args: unknown[]) => void };
    }) => {
        start: () => Promise<void>;
        stop: () => Promise<void>;
        port: number;
        running: boolean;
    };
    resolveRequestPath: (distDir: string, rawUrl: string) => string | null;
};

const servers: Array<{ stop: () => Promise<void> }> = [];

function fixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-local-app-'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>folia</title>');
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
    return dir;
}

afterEach(async () => {
    while (servers.length > 0) await servers.pop()!.stop();
});

async function start(distDir: string) {
    const server = createLocalAppServer({ distDir, port: 0, logger: { warn: () => undefined } });
    await server.start();
    servers.push(server);
    return server;
}

describe('localAppServer', () => {
    it('serves files with the right type and no caching', async () => {
        const dir = fixture();
        const server = await start(dir);
        const response = await fetch(`http://127.0.0.1:${String(server.port)}/assets/index-abc.js`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/javascript');
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.text()).toBe('console.log(1)');
    });

    it('falls back to index.html for extensionless routes but 404s unknown files', async () => {
        const dir = fixture();
        const server = await start(dir);
        const page = await fetch(`http://127.0.0.1:${String(server.port)}/some/route`);
        expect(page.status).toBe(200);
        expect(await page.text()).toContain('folia');

        const missing = await fetch(`http://127.0.0.1:${String(server.port)}/assets/missing.js`);
        expect(missing.status).toBe(404);
    });

    it('rejects traversal, bad encodings and non-GET methods', async () => {
        const dir = fixture();
        const server = await start(dir);
        const base = `http://127.0.0.1:${String(server.port)}`;
        expect((await fetch(`${base}/..%2fsecret`)).status).toBe(400);
        expect((await fetch(`${base}/%ZZ`)).status).toBe(400);
        expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(405);
    });

    it('reports a busy port instead of silently picking another one', async () => {
        const first = await start(fixture());
        const second = createLocalAppServer({
            distDir: fixture(),
            port: first.port,
            host: '127.0.0.1',
            logger: { warn: () => undefined },
        });
        await expect(second.start()).rejects.toMatchObject({ code: 'EADDRINUSE' });
        await first.stop();
    });

    it('resolves paths inside dist and rejects the rest', () => {
        const dist = path.resolve('D:/app/dist');
        expect(resolveRequestPath(dist, '/a/b.js?v=1')).toBe(path.join(dist, 'a', 'b.js'));
        expect(resolveRequestPath(dist, '/..%2fescape')).toBeNull();
        expect(resolveRequestPath(dist, '/a%00b')).toBeNull();
    });
});
