// electron/localAppServer.cjs
// 打包版把 dist/ 用本地 HTTP 服务喂给渲染层，origin 与开发版一致（electron/appOrigin.cjs）。
//
// 为什么不用 file://（2026-12-05）：
//   file:// 是另一个 origin，localStorage / IndexedDB 全部另开一套；而且 file:// 下
//   fetch / worker / 模块脚本的行为与 http 不同，开发版和打包版跑的不是同一条路径。
//   docs/plans/release-contract.md 的 I2 / D1。
//
// 约束（同契约 R2 / T4）：
//   - 只绑 127.0.0.1（APP_BIND_HOST），不暴露到局域网；
//   - 不换端口：端口被占就带着 EADDRINUSE 抛上去，由 main.cjs 弹框退出；
//   - 入口不缓存：index.html 每次启动都读磁盘上的最新文件，覆盖升级后不会拿到旧页面；
//     带内容哈希的 assets/*（vite 产物 `[name]-[hash].js/css`）可以长缓存，启动时直接命中
//     Chromium HTTP 缓存，省掉重新取 4 MB 级首屏脚本的网络+解析往返（冷启动 A1）；
//   - 路径先归一化再落盘：`..%2f`、NUL、绝对路径一律 400；
//   - 没有扩展名的路径回 index.html（前端路由），有扩展名的未知文件 404。
//
// 这是本地静态服务，不联网（check-offline 记它为「本机服务」）。

const fs = require('fs');
const http = require('http');
const path = require('path');

const DEFAULT_MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.wasm': 'application/wasm',
    '.txt': 'text/plain; charset=utf-8',
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.glb': 'model/gltf-binary',
    '.bin': 'application/octet-stream',
};

/**
 * 把请求路径解析成 distDir 里的真实文件路径；任何越界或非法编码都返回 null。
 * @param {string} distDir
 * @param {string} rawUrl 形如 `/assets/index-abc.js?v=1`
 */
function resolveRequestPath(distDir, rawUrl) {
    let pathname;
    try {
        pathname = new URL(rawUrl, 'http://localhost').pathname;
    } catch {
        return null;
    }
    let decoded;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return null;
    }
    if (decoded.includes('\0')) return null;
    const relative = decoded.replace(/^[/\\]+/u, '');
    const dist = path.resolve(distDir);
    const resolved = path.resolve(dist, relative);
    if (resolved !== dist && !resolved.startsWith(dist + path.sep)) return null;
    return resolved;
}

function isFile(fsLike, target) {
    try {
        return fsLike.statSync(target).isFile();
    } catch {
        return false;
    }
}

/**
 * vite 产物 `assets/[name]-[hash].js` / `assets/[name]-[hash][extname]`（含 folium-icons/）
 * 文件名里带 8 位内容哈希，内容变了文件名一定变，可以放心 immutable 长缓存。
 * dist 根下 public/ 拷来的文件（index.html、runtime-config.js、icon.svg、licenses/…）没有哈希，不能长缓存。
 * @param {string} relativePath 相对于 distDir 的 posix 路径
 */
function isHashedAsset(relativePath) {
    const normalized = relativePath.replace(/\\/gu, '/');
    if (!normalized.startsWith('assets/')) return false;
    const base = normalized.slice(normalized.lastIndexOf('/') + 1);
    // 形如 index-abc12345.js / index-abc12345.css / font-abc12345.woff2
    return /-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/u.test(base);
}

/**
 * @param {{
 *   distDir: string,
 *   port?: number,
 *   host?: string,
 *   mime?: Record<string, string>,
 *   fsLike?: typeof fs,
 *   httpLike?: typeof http,
 *   logger?: Pick<Console, 'warn'>,
 * }} options
 */
function createLocalAppServer({
    distDir,
    port = 3000,
    host = '127.0.0.1',
    mime = DEFAULT_MIME,
    fsLike = fs,
    httpLike = http,
    logger = console,
}) {
    let server = null;
    let boundPort = null;

    function sendText(res, status, text) {
        const body = Buffer.from(text, 'utf8');
        res.writeHead(status, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Length': String(body.length),
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        });
        res.end(body);
    }

    function handle(req, res) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.setHeader('Allow', 'GET, HEAD');
            sendText(res, 405, 'Method not allowed');
            return;
        }
        const requested = resolveRequestPath(distDir, req.url || '/');
        if (!requested) {
            sendText(res, 400, 'Bad request');
            return;
        }
        let target = requested;
        let isFallbackEntry = false;
        if (!isFile(fsLike, target)) {
            const hasExtension = path.extname(target) !== '';
            if (hasExtension) {
                sendText(res, 404, 'Not found');
                return;
            }
            target = path.join(path.resolve(distDir), 'index.html');
            isFallbackEntry = true;
            if (!isFile(fsLike, target)) {
                sendText(res, 404, 'Not found');
                return;
            }
        }
        const extension = path.extname(target).toLowerCase();
        const type = mime[extension] || 'application/octet-stream';
        let size;
        try {
            size = fsLike.statSync(target).size;
        } catch {
            sendText(res, 404, 'Not found');
            return;
        }
        const relativeTarget = path.relative(path.resolve(distDir), target).replace(/\\/gu, '/');
        const cacheControl = !isFallbackEntry && isHashedAsset(relativeTarget)
            ? 'public, max-age=31536000, immutable'
            : 'no-store';
        res.writeHead(200, {
            'Content-Type': type,
            'Content-Length': String(size),
            'Cache-Control': cacheControl,
            // 本地服务，但保持和线上一致的浏览器保护，免得某天渲染层依赖了宽松策略。
            'X-Content-Type-Options': 'nosniff',
        });
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        // 打包版 dist 在 app.asar 里；Electron 的 fs.createReadStream 读 asar 路径会报
        // ENOENT（stat/readFile 正常），所以直接在内存里读再发，绕开流式 asar 兼容问题。
        fsLike.readFile(target, (error, body) => {
            if (error) {
                logger.warn('[local-app] read failed', target, error && error.message);
                if (!res.headersSent) sendText(res, 500, 'Read failed');
                else res.destroy();
                return;
            }
            res.end(body);
        });
    }

    return {
        get url() {
            return `http://${host === '127.0.0.1' ? 'localhost' : host}:${boundPort || port}`;
        },
        get port() {
            return boundPort;
        },
        get running() {
            return server !== null;
        },
        /** 起服务；端口被占时 err.code === 'EADDRINUSE'。 */
        async start() {
            if (server) return;
            server = httpLike.createServer(handle);
            server.on('connection', (socket) => socket.setNoDelay(true));
            await new Promise((resolve, reject) => {
                const onError = (error) => {
                    server.removeListener('listening', onListening);
                    server = null;
                    reject(error);
                };
                const onListening = () => {
                    server.removeListener('error', onError);
                    const address = server.address();
                    boundPort = typeof address === 'object' && address ? address.port : port;
                    resolve();
                };
                server.once('error', onError);
                server.once('listening', onListening);
                server.listen(port, host);
            });
        },
        async stop() {
            if (!server) return;
            const closing = server;
            server = null;
            await new Promise((resolve) => {
                closing.close(() => resolve());
                // keep-alive 连接会把 close 一直吊着；退出时不等它们，直接关掉。
                closing.closeAllConnections?.();
            });
        },
    };
}

module.exports = {
    DEFAULT_MIME,
    createLocalAppServer,
    isHashedAsset,
    resolveRequestPath,
};
