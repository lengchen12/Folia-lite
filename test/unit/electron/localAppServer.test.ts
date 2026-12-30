import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createLocalAppServer, isHashedAsset, resolveRequestPath } = require('../../../electron/localAppServer.cjs') as {
    createLocalAppServer: (options: {
        distDir: string;
        port?: number;
        host?: string;
        fsLike?: typeof fs;
        logger?: { warn: (...args: unknown[]) => void };
    }) => {
        start: () => Promise<void>;
        stop: () => Promise<void>;
        port: number;
        running: boolean;
    };
    resolveRequestPath: (distDir: string, rawUrl: string) => string | null;
    isHashedAsset: (relativePath: string) => boolean;
};

const servers: Array<{ stop: () => Promise<void> }> = [];

function fixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-local-app-'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>folia</title>');
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dir, 'assets', 'index-AbCd1234.js'), 'console.log(2)');
    fs.writeFileSync(path.join(dir, 'runtime-config.js'), 'window.__RUNTIME__ = {}');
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
    it('serves hashed assets with immutable caching and everything else with no-store', async () => {
        const dir = fixture();
        const server = await start(dir);
        const base = `http://127.0.0.1:${String(server.port)}`;
        const response = await fetch(`${base}/assets/index-AbCd1234.js`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/javascript');
        expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
        expect(await response.text()).toBe('console.log(2)');

        // 未带哈希的文件（public/ 原样拷来的、或名字像 assets/index-abc.js 的短名）不能长缓存
        for (const pathname of ['/', '/index.html', '/assets/index-abc.js', '/runtime-config.js', '/some/route']) {
            const res = await fetch(`${base}${pathname}`);
            expect(res.status, pathname).toBe(200);
            expect(res.headers.get('cache-control'), pathname).toBe('no-store');
        }
    });

    it('reads files without createReadStream (asar paths fail streaming in packaged Electron)', async () => {
        const dir = fixture();
        const fsLike = {
            ...fs,
            createReadStream: () => {
                throw new Error('createReadStream should not be used');
            },
        };
        const server = createLocalAppServer({ distDir: dir, port: 0, fsLike, logger: { warn: () => undefined } });
        await server.start();
        servers.push(server);
        const response = await fetch(`http://127.0.0.1:${String(server.port)}/index.html`);
        expect(response.status).toBe(200);
        expect(await response.text()).toContain('folia');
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

    it('stop() resolves even with an idle keep-alive connection open', async () => {
        const http = await import('node:http');
        const server = await start(fixture());
        const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
        await new Promise<void>((resolve, reject) => {
            const request = http.get({ host: '127.0.0.1', port: server.port, path: '/', agent }, (response) => {
                response.resume();
                response.on('end', () => resolve());
            });
            request.on('error', reject);
        });
        await Promise.race([
            server.stop(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('stop() hung on a keep-alive socket')), 1000)),
        ]);
        agent.destroy();
    });

    it('resolves paths inside dist and rejects the rest', () => {
        const dist = path.resolve('D:/app/dist');
        expect(resolveRequestPath(dist, '/a/b.js?v=1')).toBe(path.join(dist, 'a', 'b.js'));
        expect(resolveRequestPath(dist, '/..%2fescape')).toBeNull();
        expect(resolveRequestPath(dist, '/a%00b')).toBeNull();
    });

    it('only treats content-hashed files under assets/ as immutable', () => {
        expect(isHashedAsset('assets/index-AbCd1234.js')).toBe(true);
        expect(isHashedAsset('assets/folium-icons/Star-AbCd1234.js')).toBe(true);
        expect(isHashedAsset('assets/index-AbCd1234.css')).toBe(true);
        expect(isHashedAsset('assets/index-abc.js')).toBe(false);
        expect(isHashedAsset('assets/logo.png')).toBe(false);
        expect(isHashedAsset('index-AbCd1234.js')).toBe(false);
        expect(isHashedAsset('runtime-config.js')).toBe(false);
    });
});
