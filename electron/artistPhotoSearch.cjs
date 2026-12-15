// electron/artistPhotoSearch.cjs
// 歌手照片的联网检索：问四个来源（Wikipedia 主图、Commons 搜索结果、Bing 图片、Google 图片），
// 返回的是「候选」——落盘与否由用户在界面上逐张勾选。
//
// 为什么 stuck 在这里而不是渲染层：出网只允许主进程发起（AGENTS 约束 #1），渲染层只经 IPC 拿结果。
// fetchImpl 由 main.cjs 注入（复用同一个系统代理开关），这样这个模块在单测里可以用假 fetch。
//
// 两条经验：
//  1. Wikimedia 的原图动辄 6000×4000，一次勾七八张必然被 429。所以一律先要 1024 的缩略图
//     （`iiurlwidth` / `pithumbsize`），缩略图走 CDN 缓存、体积小一个数量级，也仍然远超
//     落盘时要求的 400 px 短边。
//  2. Bing / Google 只给「图片地址」，宽高要么在 HTML 里、要么根本没有；尺寸不实的候选一律
//     先放行，由下载后的解码结果决定去留（artistImages.write 会拒掉短边不足的图）。

const WIKIMEDIA_USER_AGENT = 'folia-lite/0.1 (local music player; artist photo picker)';
// Bing / Google 会按浏览器 UA 决定给不给结果页。
const BROWSER_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const MAX_CANDIDATES = 12;
const MAX_DOWNLOAD_BYTES = 12 * 1024 * 1024;
// 列表里的下限更严：知道宽高的候选（维基、DuckDuckGo）短边不足 600 px 就别拿出来占位，
// 否则「能搜到但太小」还是会浪费用户一次勾选。
const SEARCH_MIN_EDGE = 600;
const MAX_ASPECT = 3;
const THUMB_WIDTH = 1024;
// 一次勾选好几张图时，图片站会直接回 429。等一会儿再试比当场失败更有用。
const DOWNLOAD_RETRY_DELAYS_MS = [1200, 3000, 7000];
const RETRY_AFTER_CAP_MS = 8000;
// 搜索页本身也可能被限流，一次就够，不必把用户的点击卡住太久。
const SEARCH_RETRY_DELAYS_MS = [600];
// 每个来源最多占几个坑位。维基的图最稳（有许可、有作者），但同一个歌手翻来覆去就那几张，
// 所以它只占一半；另一半留给 Bing / Google，否则「每次搜出来都一样」永远治不好。
const PROVIDER_QUOTA = { wikimedia: 0.5, bing: 0.25, duckduckgo: 0.25 };

const FILE_EXTENSION = /\.(jpe?g|png)(\?|$)/i;
// 只放行公网 https：本机、内网、链路本地一律拒绝，避免被候选地址当成跳板。
const PRIVATE_HOST = /^(?:localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?)|\.local$/i;
// 每一次请求都要有上限。没有信号时，一个不回包的 CDN 会让「找图」按钮一直转圈。
const REQUEST_TIMEOUT_MS = 12_000;
// 重定向最多跟这么多跳；每一跳都要重新过 https / 私网检查。
const MAX_REDIRECTS = 5;

const stripHtml = (value) => String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const decodeEntities = (value) => String(value ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\\u002F/g, '/')
    .replace(/\\\//g, '/');

const normalizedLanguage = (value) => {
    const raw = String(value ?? '').toLowerCase();
    if (raw.startsWith('zh')) return 'zh';
    if (raw.startsWith('ja')) return 'ja';
    if (raw.startsWith('ko')) return 'ko';
    if (raw.startsWith('en')) return 'en';
    return 'en';
};

const createArtistPhotoSearch = ({ fetchImpl, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), requestTimeoutMs = REQUEST_TIMEOUT_MS } = {}) => {
    /** 只放行公网 https；`URL` 解析会先拆掉 userinfo 与端口，避免 `https://a@127.0.0.1/` 这类写法骗过检查。 */
    const assertPublicHttps = (raw) => {
        const target = String(raw ?? '');
        let parsed;
        try {
            parsed = new URL(target);
        } catch {
            throw new Error('That photo address is not a URL');
        }
        if (parsed.protocol !== 'https:') throw new Error('Only https URLs are supported');
        const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (!host || PRIVATE_HOST.test(host) || host.endsWith('.local')) {
            throw new Error('That host is not reachable from here');
        }
        return { target, host };
    };

    /**
     * 手动跟重定向，每一跳都重新检查。`fetch` 默认会自己跟，等于只校验了第一跳：
     * 一个公网地址 302 到 `http://127.0.0.1:8080` 时，检查当场失效。
     * 拿不到 `Location`（`opaqueredirect`）时直接失败，不猜。
     */
    const fetchChecked = async (raw, init) => {
        let { target } = assertPublicHttps(raw);
        for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
            const response = await fetchImpl(target, {
                ...init,
                redirect: 'manual',
                signal: AbortSignal.timeout(requestTimeoutMs),
            });
            const redirected = response.status >= 300 && response.status < 400;
            const location = redirected ? response.headers.get('location') : null;
            if (!redirected) return { response, target };
            if (!location) throw new Error('That address redirects somewhere unreadable');
            if (hop === MAX_REDIRECTS) throw new Error('Too many redirects');
            ({ target } = assertPublicHttps(new URL(location, target).toString()));
        }
        throw new Error('Too many redirects');
    };

    const requestJson = async (url) => {
        const { response } = await fetchChecked(url, {
            headers: { 'User-Agent': WIKIMEDIA_USER_AGENT, Accept: 'application/json' },
        });
        if (response.status < 200 || response.status >= 300) throw new Error(`Wikimedia answered ${response.status}`);
        return response.json();
    };

    const requestText = async (url, accept, delays) => {
        let lastError = null;
        for (let attempt = 0; attempt <= delays.length; attempt += 1) {
            const { response } = await fetchChecked(url, {
                headers: {
                    'User-Agent': BROWSER_USER_AGENT,
                    Accept: accept,
                    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                },
            });
            if (response.status >= 200 && response.status < 300) return response.text();
            lastError = new Error(`Search answered ${response.status}`);
            if (response.status !== 429 && response.status !== 503 && response.status !== 502) break;
            if (attempt === delays.length) break;
            await wait(delays[attempt]);
        }
        throw lastError ?? new Error('Search failed');
    };

    /** Wikipedia 的页面主图：对「歌手名」最像的一张。要缩略图，不要原图。 */
    const searchWikipediaPortrait = async (artistName, language) => {
        const base = `https://${language}.wikipedia.org/w/api.php`;
        const searchUrl = `${base}?action=query&format=json&list=search&srlimit=3&srsearch=${encodeURIComponent(artistName)}`;
        const search = await requestJson(searchUrl).catch(() => null);
        const titles = search?.query?.search?.map(item => item.title).filter(Boolean) ?? [];
        if (titles.length === 0) return [];
        const pagesUrl = `${base}?action=query&format=json&prop=pageimages&piprop=original|name|thumbnail`
            + `&pithumbsize=${THUMB_WIDTH}&titles=${encodeURIComponent(titles.join('|'))}`;
        const pages = await requestJson(pagesUrl).catch(() => null);
        const candidates = [];
        for (const page of Object.values(pages?.query?.pages ?? {})) {
            const thumbnail = page?.thumbnail;
            const original = page?.original;
            const source = thumbnail?.source && FILE_EXTENSION.test(thumbnail.source)
                ? thumbnail.source
                : original?.source && FILE_EXTENSION.test(original.source) ? original.source : null;
            if (!source) continue;
            const sized = thumbnail?.source ? thumbnail : original;
            candidates.push({
                title: page.title,
                url: source,
                width: Number(sized?.width) || 0,
                height: Number(sized?.height) || 0,
                credit: 'Wikipedia',
                sourceUrl: `https://${language}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`,
                provider: 'wikipedia',
            });
        }
        return candidates;
    };

    /** Commons 里以歌手名为关键词的图片（专辑封面、现场照等），带作者与许可信息。 */
    const searchCommons = async (artistName, limit) => {
        const url = `${COMMONS_API}?action=query&format=json&generator=search`
            + `&gsrsearch=${encodeURIComponent(artistName)}&gsrnamespace=6&gsrlimit=${limit}`
            + `&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=${THUMB_WIDTH}`;
        const payload = await requestJson(url).catch(() => null);
        const candidates = [];
        for (const page of Object.values(payload?.query?.pages ?? {})) {
            const info = page?.imageinfo?.[0];
            if (!info?.url || !FILE_EXTENSION.test(info.url)) continue;
            const metadata = info.extmetadata ?? {};
            const credit = stripHtml(metadata.Artist?.value) || stripHtml(metadata.Credit?.value) || 'Wikimedia Commons';
            const thumb = typeof info.thumburl === 'string' && FILE_EXTENSION.test(info.thumburl) ? info.thumburl : null;
            candidates.push({
                title: String(page.title ?? '').replace(/^File:/, ''),
                url: thumb || info.url,
                width: Number(thumb ? info.thumbwidth : info.width) || 0,
                height: Number(thumb ? info.thumbheight : info.height) || 0,
                credit,
                sourceUrl: info.descriptionurl || info.url,
                provider: 'commons',
            });
        }
        return candidates;
    };

    /**
     * Bing 图片：结果页里每条都带一段 `m="{&quot;murl&quot;:…,&quot;turl&quot;:…}"`，
     * `murl` 是原图地址，`turl` 是缩略图（只用来做预览，不落盘）。
     * `qft=+filterui:imagesize-large` 让 Bing 自己先筛掉小图。
     */
    const searchBing = async (artistName, language) => {
        const query = encodeURIComponent(`${artistName}`);
        const url = `https://www.bing.com/images/async?q=${query}&first=1&count=35&adlt=off`
            + `&qft=+filterui:imagesize-large&mmasync=1&setlang=${normalizedLanguage(language)}`;
        const html = await requestText(url, 'text/html,application/xhtml+xml', SEARCH_RETRY_DELAYS_MS).catch(() => '');
        if (!html) return [];
        const candidates = [];
        const pattern = /m="\{([^"]+)\}"/g;
        let match;
        while ((match = pattern.exec(html)) !== null) {
            const raw = decodeEntities(match[1]);
            const murl = /"murl":"(.*?)"/.exec(raw)?.[1];
            if (!murl || !FILE_EXTENSION.test(murl)) continue;
            candidates.push({
                title: `${artistName} · Bing`,
                url: murl,
                width: 0,
                height: 0,
                credit: 'Bing 图片',
                sourceUrl: /"purl":"(.*?)"/.exec(raw)?.[1] || murl,
                provider: 'bing',
            });
        }
        return candidates;
    };

    /**
     * DuckDuckGo 图片：先要一次结果页拿 `vqd`，再要一次 JSON。
     * 它是目前唯一「免 key、还能给出宽高」的一路，所以拿它替掉 Google —— Google 的无 key
     * 结果页已是脚本壳（实测 200 / 95 KB / 0 个图片地址），官方 Custom Search 要 key。
     */
    const searchDuckDuckGo = async (artistName, language) => {
        const query = encodeURIComponent(`${artistName} 歌手`);
        const page = await requestText(
            `https://duckduckgo.com/?q=${query}&iax=images&ia=images`,
            'text/html,application/xhtml+xml',
            SEARCH_RETRY_DELAYS_MS,
        ).catch(() => '');
        const vqd = /vqd=["']?([\d-]+)["']?/.exec(page)?.[1];
        if (!vqd) return [];
        const url = `https://duckduckgo.com/i.js?l=${normalizedLanguage(language)}&o=json&q=${query}&vqd=${vqd}&f=,,,,,&p=1`;
        const body = await requestText(url, 'application/json', SEARCH_RETRY_DELAYS_MS, 'https://duckduckgo.com/').catch(() => '');
        if (!body) return [];
        let payload;
        try {
            payload = JSON.parse(body);
        } catch {
            return [];
        }
        const rows = Array.isArray(payload?.results) ? payload.results : [];
        const candidates = [];
        const seen = new Set();
        for (const row of rows) {
            const url0 = String(row?.image ?? '').trim();
            if (!/^https?:\/\//i.test(url0) || !FILE_EXTENSION.test(url0)) continue;
            const key = url0.replace(/^https?:/, '');
            if (seen.has(key)) continue;
            seen.add(key);
            candidates.push({
                title: String(row?.title ?? `${artistName} · DuckDuckGo`).slice(0, 120),
                url: url0,
                width: Number(row?.width) || 0,
                height: Number(row?.height) || 0,
                credit: 'DuckDuckGo 图片',
                sourceUrl: String(row?.url ?? url0),
                provider: 'duckduckgo',
            });
            if (candidates.length >= 40) break;
        }
        return candidates;
    };

    const acceptable = (candidate) => {
        if (!candidate.url) return false;
        // 尺寸未知的候选先放行：Bing 不给宽高，落盘时还会按解码结果再筛一次。
        if (!candidate.width || !candidate.height) return true;
        if (Math.min(candidate.width, candidate.height) < SEARCH_MIN_EDGE) return false;
        const longest = Math.max(candidate.width, candidate.height);
        const shortest = Math.min(candidate.width, candidate.height);
        return longest / shortest <= MAX_ASPECT;
    };

    /**
     * 搜索候选：四路各占一份配额，轮流取，避免维基一家把十二个坑位全吃掉。
     * `language` 影响维基语种、Bing 的 setlang 与 DuckDuckGo 的 `l`。
     */
    const search = async ({ artistName, language, limit = MAX_CANDIDATES } = {}) => {
        const name = String(artistName ?? '').trim();
        if (!name) return [];
        const wiki = normalizedLanguage(language);
        const wanted = Math.min(MAX_CANDIDATES, Math.max(1, limit));
        const [portraits, commons, bing, duck] = await Promise.all([
            searchWikipediaPortrait(name, wiki).catch(() => []),
            searchCommons(name, Math.max(6, wanted)).catch(() => []),
            searchBing(name, wiki).catch(() => []),
            searchDuckDuckGo(name, wiki).catch(() => []),
        ]);
        const groups = [
            { quota: Math.max(1, Math.round(wanted * PROVIDER_QUOTA.wikimedia)), items: [...portraits, ...commons] },
            { quota: Math.max(1, Math.round(wanted * PROVIDER_QUOTA.bing)), items: bing },
            { quota: Math.max(1, Math.round(wanted * PROVIDER_QUOTA.duckduckgo)), items: duck },
        ];
        const seen = new Set();
        const merged = [];
        const take = (candidate) => {
            if (merged.length >= wanted) return false;
            if (!acceptable(candidate)) return false;
            const key = String(candidate.url).replace(/^https?:/, '');
            if (seen.has(key)) return false;
            seen.add(key);
            // 下载层只认 https，而 Bing / DuckDuckGo 经常给 http 地址；同主机基本都支持升级。
            merged.push({ ...candidate, url: String(candidate.url).replace(/^http:/, 'https:') });
            return true;
        };
        const used = groups.map(() => 0);
        let progressed = true;
        while (merged.length < wanted && progressed) {
            progressed = false;
            for (const [index, group] of groups.entries()) {
                if (used[index] >= group.quota) continue;
                while (group.items.length > 0) {
                    const candidate = group.items.shift();
                    used[index] += 1;
                    if (take(candidate)) {
                        progressed = true;
                        break;
                    }
                }
            }
        }
        // 还有坑位就谁有给谁：一家被限流时，别让用户只看到三张图。
        if (merged.length < wanted) {
            for (const group of groups) {
                for (const candidate of group.items) {
                    if (merged.length >= wanted) break;
                    take(candidate);
                }
            }
        }
        return merged;
    };

    // 同一主机同时只发一条请求。图站对并发的容忍度很低，而我们要的只是几张静态图，
    // 排队慢一点，比成排 429 再重试要快。
    const hostChains = new Map();
    const queueForHost = (host, task) => {
        const previous = hostChains.get(host) ?? Promise.resolve();
        const run = previous.catch(() => undefined).then(task);
        hostChains.set(host, run.catch(() => undefined));
        return run;
    };

    /** 等待一段带抖动的退避时间：多个请求错开，不会在同一毫秒一起重试。 */
    const backoff = (ms) => wait(Math.round(ms * (0.75 + Math.random() * 0.5)));

    const retryAfterMs = (response) => {
        const seconds = Number(response.headers.get('retry-after'));
        if (!Number.isFinite(seconds) || seconds <= 0) return 0;
        return Math.min(RETRY_AFTER_CAP_MS, Math.round(seconds * 1000));
    };

    /** 下载一张候选图的原字节；体积上限与 Content-Type 都要过一遍。被限流时等一会儿再试。 */
    const download = async (url) => {
        const { target, host } = assertPublicHttps(url);
        return queueForHost(host, () => fetchImage(target, host));
    };

    const fetchImage = async (target, host) => {
        let lastError = null;
        for (let attempt = 0; attempt <= DOWNLOAD_RETRY_DELAYS_MS.length; attempt += 1) {
            const { response } = await fetchChecked(target, {
                headers: { 'User-Agent': WIKIMEDIA_USER_AGENT, Accept: 'image/jpeg,image/png', Referer: `https://${host}/` },
            });
            const throttled = response.status === 429 || response.status === 503 || response.status === 502;
            if (throttled) {
                lastError = new Error(`Download failed with ${response.status}`);
                if (attempt === DOWNLOAD_RETRY_DELAYS_MS.length) break;
                await (retryAfterMs(response) > 0 ? wait(retryAfterMs(response)) : backoff(DOWNLOAD_RETRY_DELAYS_MS[attempt]));
                continue;
            }
            if (response.status < 200 || response.status >= 300) throw new Error(`Download failed with ${response.status}`);
            const mimeType = String(response.headers.get('content-type') ?? '').toLowerCase();
            if (!mimeType.startsWith('image/')) throw new Error('That URL is not an image');
            const declared = Number(response.headers.get('content-length')) || 0;
            if (declared > MAX_DOWNLOAD_BYTES) throw new Error('That image is too large');
            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.byteLength === 0) throw new Error('Empty image');
            if (bytes.byteLength > MAX_DOWNLOAD_BYTES) throw new Error('That image is too large');
            return { bytes, mimeType };
        }
        throw lastError ?? new Error('Download failed');
    };

    return { search, download };
};

module.exports = { MAX_CANDIDATES, createArtistPhotoSearch };
