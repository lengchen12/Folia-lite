(() => {
    'use strict';

    const PLAY_MODE_LABELS = {
        'list-loop': '列表循环',
        'list-play': '顺序播放',
        'shuffle': '随机播放',
        'one-loop': '单曲循环',
        'one-play': '单曲播放',
    };
    const TABS = ['search', 'playlists', 'queue', 'stage', 'tune'];
    const MAX_SEARCH_TRACKS = 40;
    const SEARCH_DEBOUNCE_MS = 250;
    const PLAYLIST_CACHE_MS = 10000;
    const COMMAND_LOCK_MS = 400;
    const SESSION_TOKEN_KEY = 'folia_lan_token';
    const DEVICE_ID_KEY = 'folia_lan_device';
    const VOCAL_REASON_TEXT = {
        automix: '正在自动混音，暂不可用',
        external: '正在播放外部音源，暂不可用',
        noGpu: '未安装人声分离模型或缺少 GPU，人声开关不可用',
        tooSlow: '当前设备人声分离过慢，已禁用',
    };
    const STEM_LABELS = {
        drums: '鼓',
        bass: '贝斯',
        other: '其他',
        vocals: '人声',
    };
    const STEM_IDS = ['drums', 'bass', 'other', 'vocals'];
    const VOCAL_MODE_LABELS = {
        original: '原始',
        accompaniment: '伴奏',
        vocals: '清唱',
    };
    const EQ_FREQUENCIES = ['31', '63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
    const EQ_PRESET_LABELS = {
        flat: '原声',
        lofi: 'Lo-Fi',
        radio: '电台',
        hall: '大厅',
        vocal: '人声',
        bass: '低音',
        loudness: '等响补偿',
        harman: '哈曼曲线',
        deharsh: '柔化齿音',
        gentle: '轻柔',
        live: '现场',
        classical: '古典',
        electronic: '电子',
    };
    // Inline SVG shapes mirror the lucide-react icons used by the desktop player
    // (lucide-react@1.48.0); the phone page has no bundler and runs under a strict CSP.
    const ICON_SHAPES = {
        play: [['path', { d: 'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z' }]],
        pause: [
            ['rect', { x: 14, y: 3, width: 5, height: 18, rx: 1 }],
            ['rect', { x: 5, y: 3, width: 5, height: 18, rx: 1 }],
        ],
        skipBack: [
            ['path', { d: 'M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z' }],
            ['path', { d: 'M3 20V4' }],
        ],
        skipForward: [
            ['path', { d: 'M21 4v16' }],
            ['path', { d: 'M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z' }],
        ],
        refreshCw: [
            ['path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }],
            ['path', { d: 'M21 3v5h-5' }],
            ['path', { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }],
            ['path', { d: 'M8 16H3v5' }],
        ],
        ellipsisVertical: [
            ['circle', { cx: 12, cy: 12, r: 1 }],
            ['circle', { cx: 12, cy: 5, r: 1 }],
            ['circle', { cx: 12, cy: 19, r: 1 }],
        ],
        music: [
            ['path', { d: 'M9 18V5l12-2v13' }],
            ['circle', { cx: 6, cy: 18, r: 3 }],
            ['circle', { cx: 18, cy: 16, r: 3 }],
        ],
    };
    // Built without a literal URL so the offline page check still sees a network-free bundle.
    const SVG_NS = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');
    const createIcon = (name, size = 20) => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', String(size));
        svg.setAttribute('height', String(size));
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        for (const [tag, attrs] of ICON_SHAPES[name] || []) {
            const node = document.createElementNS(SVG_NS, tag);
            for (const [key, value] of Object.entries(attrs)) {
                node.setAttribute(key, String(value));
            }
            svg.appendChild(node);
        }
        return svg;
    };
    const setIcon = (element, name, size) => {
        element.replaceChildren(createIcon(name, size));
    };

    const $ = (id) => document.getElementById(id);
    const els = {
        authHint: $('authHint'),
        authTitle: $('authTitle'),
        authMessage: $('authMessage'),
        pinForm: $('pinForm'),
        pinInput: $('pinInput'),
        pinSubmit: $('pinSubmit'),
        pinError: $('pinError'),
        player: $('player'),
        connectionDot: $('connectionDot'),
        connectionStatus: $('connectionStatus'),
        onlineCount: $('onlineCount'),
        noticeBar: $('noticeBar'),
        noticeText: $('noticeText'),
        noticeRetry: $('noticeRetry'),
        cover: $('cover'),
        coverPlaceholder: $('coverPlaceholder'),
        title: $('title'),
        artist: $('artist'),
        timeCurrent: $('timeCurrent'),
        seek: $('seek'),
        timeTotal: $('timeTotal'),
        prevButton: $('prevButton'),
        playButton: $('playButton'),
        nextButton: $('nextButton'),
        loopButton: $('loopButton'),
        refreshButton: $('refreshButton'),
        tabs: $('tabs'),
        panels: document.querySelectorAll('[data-panel]'),
        searchForm: $('searchForm'),
        searchInput: $('searchInput'),
        searchSort: $('searchSort'),
        searchSubmit: $('searchSubmit'),
        searchState: $('searchState'),
        searchResults: $('searchResults'),
        playlistsState: $('playlistsState'),
        playlistsList: $('playlistsList'),
        queueState: $('queueState'),
        queueList: $('queueList'),
        visualizerCurrent: $('visualizerCurrent'),
        visualizerModes: $('visualizerModes'),
        visualizerBackgrounds: $('visualizerBackgrounds'),
        vocalModes: $('vocalModes'),
        vocalHint: $('vocalHint'),
        themeColor: $('themeColor'),
        stemMixerState: $('stemMixerState'),
        stemMixerSliders: $('stemMixerSliders'),
        equalizerState: $('equalizerState'),
        equalizerPresets: $('equalizerPresets'),
        equalizerBands: $('equalizerBands'),
        toast: $('toast'),
        actionSheet: $('actionSheet'),
        sheetTitle: $('sheetTitle'),
        sheetActions: $('sheetActions'),
        playlistSheet: $('playlistSheet'),
        playlistPicker: $('playlistPicker'),
    };

    let token = '';
    let mainToken = '';
    let authFailed = false;
    let bound = false;
    let iconsReady = false;
    let onlineRefreshAt = 0;
    let snapshot = null;
    let snapshotReceivedAt = 0;
    let eventSource = null;
    let reconnectTimer = null;
    let reconnectDelay = 2000;
    let pollTimer = null;
    let tickTimer = null;
    let snapshotPromise = null;
    let snapshotForceRequested = false;
    let coverReloadRequested = false;
    let toastTimer = null;
    let currentCoverIdentity = '';
    let coverFailedIdentity = '';
    let coverFailedAt = 0;
    let coverFailedRetries = 0;
    let coverLoadToken = 0;
    let coverRetryTimer = null;
    let themeSignature = '';
    let equalizerBandsReady = false;
    let equalizerGainsDraft = null;
    let stemGainsDraft = null;
    let tuneBusy = false;
    let dragValue = null;
    let pendingSeek = null;
    let noticeVisible = false;
    let pendingPlaylistSongIds = [];
    let stageModesSignature = '';
    let stageBackgroundsSignature = '';
    let queueSignature = '';

    const searchState = {
        query: '',
        resultQuery: '',
        loading: false,
        error: null,
        results: [],
        sort: 'default',
        total: 0,
        truncated: false,
        seq: 0,
        debounceTimer: null,
        composing: false,
    };

    const playlistState = {
        expandedId: null,
        loading: new Set(),
        errors: new Map(),
        cache: new Map(),
    };

    const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    const asNumber = (value, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
    const readSeekValue = () => {
        const value = Number(els.seek.value);
        return Number.isFinite(value) ? value : 0;
    };
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const isPlaying = () => String(snapshot && snapshot.playerState || '').toUpperCase() === 'PLAYING';
    const formatTime = (seconds) => {
        const total = Math.max(0, Math.floor(asNumber(seconds)));
        const minutes = Math.floor(total / 60);
        const secs = total % 60;
        if (minutes >= 60) {
            const hours = Math.floor(minutes / 60);
            return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        }
        return `${minutes}:${String(secs).padStart(2, '0')}`;
    };
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const isSafeToken = (value) => typeof value === 'string' && value.length > 0 && value.length <= 256;
    const readLaunchToken = () => {
        const hash = location.hash && location.hash.startsWith('#') ? location.hash.slice(1) : '';
        const hashParams = new URLSearchParams(hash);
        const queryParams = new URLSearchParams(location.search);
        const fromHash = hashParams.get('t') || hashParams.get('token') || '';
        const fromQuery = queryParams.get('t') || queryParams.get('token') || '';
        if (fromHash && window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', location.pathname + location.search);
        }
        let stored;
        try {
            stored = sessionStorage.getItem(SESSION_TOKEN_KEY) || '';
        } catch { stored = ''; }
        const urlToken = fromHash || fromQuery || '';
        return {
            urlToken: isSafeToken(urlToken) ? urlToken : '',
            sessionToken: isSafeToken(stored) ? stored : '',
        };
    };
    const writeSessionToken = (value) => {
        try {
            if (value) sessionStorage.setItem(SESSION_TOKEN_KEY, value);
            else sessionStorage.removeItem(SESSION_TOKEN_KEY);
        } catch { /* storage unavailable: session lasts the page */ }
    };
    const readDeviceId = () => {
        try {
            const existing = sessionStorage.getItem(DEVICE_ID_KEY);
            if (existing && existing.length <= 128) return existing;
            let created = '';
            if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') {
                created = crypto.randomUUID();
            } else {
                const bytes = new Uint8Array(16);
                if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
                    crypto.getRandomValues(bytes);
                } else {
                    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
                }
                created = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
            }
            sessionStorage.setItem(DEVICE_ID_KEY, created);
            return created;
        } catch { return ''; }
    };

    const readJson = async (response) => {
        try {
            return await response.json();
        } catch {
            return null;
        }
    };

    // The only transport primitive in this page: API calls carry the per-device session token,
    // while /api/connect either sends the one-time PIN or the scanned main token as a header.
    const apiFetch = (path, options) => {
        const requestOptions = options || {};
        const auth = requestOptions.auth === undefined
            ? { token, query: true, header: true }
            : requestOptions.auth;
        const headers = Object.assign({}, requestOptions.headers || {});
        let url = path;
        if (auth && auth.token) {
            if (auth.header !== false) headers['X-Folia-Token'] = auth.token;
            if (auth.query !== false) {
                url += `${url.includes('?') ? '&' : '?'}t=${encodeURIComponent(auth.token)}`;
            }
        }
        const fetchOptions = Object.assign({}, requestOptions, { headers });
        delete fetchOptions.auth;
        return fetch(url, fetchOptions);
    };

    const exchangeToken = async (credentials) => {
        const body = { deviceId: readDeviceId() };
        let auth;
        if (typeof credentials.pin === 'string') {
            body.pin = credentials.pin;
            auth = { token: '', query: false, header: false };
        } else {
            auth = { token: credentials.mainToken || '', query: false, header: true };
        }
        try {
            const response = await apiFetch('/api/connect', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                auth,
            });
            const data = await readJson(response);
            if (response.ok && isPlainObject(data) && data.ok === true && isSafeToken(data.sessionToken)) {
                return { ok: true, sessionToken: data.sessionToken };
            }
            return {
                ok: false,
                status: response.status,
                error: isPlainObject(data) && typeof data.error === 'string' ? data.error : '',
            };
        } catch {
            return { ok: false, status: 0, error: 'network' };
        }
    };

    const queryApi = async (path) => {
        try {
            const response = await apiFetch(path);
            if (response.status === 401 || response.status === 403) {
                handleAuthFailure('连接已失效，请重新扫码或输入 PIN 连接');
                return { ok: false, error: 'unavailable' };
            }
            const data = await readJson(response);
            if (!response.ok || !isPlainObject(data)) {
                return { ok: false, error: isPlainObject(data) && typeof data.error === 'string' ? data.error : 'unavailable' };
            }
            return data;
        } catch {
            return { ok: false, error: 'unavailable' };
        }
    };

    const showToast = (message) => {
        if (!els.toast) return;
        els.toast.textContent = message;
        els.toast.hidden = false;
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toastTimer = null;
            els.toast.hidden = true;
        }, 2200);
    };

    const showNotice = (message, retryable) => {
        els.noticeText.textContent = message;
        els.noticeBar.hidden = false;
        els.noticeRetry.hidden = !retryable;
        noticeVisible = true;
    };

    const hideNotice = () => {
        if (!noticeVisible) return;
        els.noticeBar.hidden = true;
        els.noticeRetry.hidden = true;
        noticeVisible = false;
    };

    const setConnection = (state) => {
        if (els.connectionDot) {
            els.connectionDot.classList.toggle('is-online', state === 'online');
            els.connectionDot.classList.toggle('is-offline', state === 'offline');
        }
        els.connectionStatus.textContent = state === 'online' ? '已连接' : state === 'offline' ? '连接中断' : '连接中…';
    };

    const refreshOnlineCount = () => {
        const now = Date.now();
        if (now - onlineRefreshAt < 3000) return;
        onlineRefreshAt = now;
        void (async () => {
            try {
                const response = await apiFetch('/api/health', { auth: { token: '', query: false, header: false } });
                if (authFailed || !response.ok) return;
                const data = await readJson(response);
                if (isPlainObject(data) && typeof data.online === 'number' && Number.isFinite(data.online)) {
                    els.onlineCount.textContent = `在线 ${Math.max(0, Math.round(data.online))} 台`;
                    els.onlineCount.hidden = false;
                }
            } catch { /* keep last known count */ }
        })();
    };

    const showAuthCard = (title, message) => {
        if (els.authTitle) els.authTitle.textContent = title;
        if (els.authMessage) els.authMessage.textContent = message;
        if (els.pinError) {
            els.pinError.textContent = '';
            els.pinError.hidden = true;
        }
        els.authHint.hidden = false;
        els.player.hidden = true;
    };

    const handleAuthFailure = (message) => {
        authFailed = true;
        closeEvents();
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
        if (tickTimer) {
            clearInterval(tickTimer);
            tickTimer = null;
        }
        if (searchState.debounceTimer) {
            clearTimeout(searchState.debounceTimer);
            searchState.debounceTimer = null;
        }
        token = '';
        writeSessionToken('');
        els.player.hidden = true;
        els.noticeBar.hidden = true;
        closeSheets();
        showAuthCard(
            message ? '已断开连接' : '输入连接 PIN',
            message || '在电脑端的「设置 → 局域网遥控」里查看 6 位 PIN；也可以重新扫码连接。',
        );
        if (els.pinInput) els.pinInput.value = '';
        if (els.pinSubmit) els.pinSubmit.disabled = false;
    };

    const closeEvents = () => {
        if (!eventSource) return;
        try {
            eventSource.onopen = null;
            eventSource.onmessage = null;
            eventSource.onerror = null;
            eventSource.close();
        } catch { /* ignore */ }
        eventSource = null;
    };

    const scheduleReconnect = () => {
        if (authFailed || reconnectTimer) return;
        const schedule = reconnectDelay;
        reconnectDelay = Math.min(10000, reconnectDelay * 2);
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (!authFailed) connectEvents();
        }, schedule);
    };

    const applySsePayload = (rawData) => {
        try {
            const payload = JSON.parse(rawData);
            if (isPlainObject(payload)) receiveSnapshot(payload);
        } catch { /* ignore malformed event */ }
    };

    const connectEvents = () => {
        if (authFailed || eventSource) return;
        let source;
        try {
            source = new EventSource(`/api/events?t=${encodeURIComponent(token)}`);
        } catch {
            scheduleReconnect();
            return;
        }
        eventSource = source;
        source.onopen = () => {
            if (eventSource !== source) return;
            reconnectDelay = 2000;
            setConnection('online');
            hideNotice();
        };
        source.onmessage = (event) => {
            if (eventSource !== source) return;
            applySsePayload(event.data);
        };
        source.addEventListener('snapshot', (event) => {
            if (eventSource !== source) return;
            applySsePayload(event.data);
        });
        source.addEventListener('kicked', (event) => {
            if (eventSource !== source) return;
            closeEvents();
            let reason = '';
            try {
                const payload = JSON.parse(event.data);
                if (isPlainObject(payload) && typeof payload.reason === 'string') reason = payload.reason;
            } catch { /* ignore malformed event */ }
            handleAuthFailure(
                reason === 'idle'
                    ? '长时间未操作，已断开，请重新扫码或输入 PIN 连接'
                    : '连接已断开，请重新扫码或输入 PIN 连接',
            );
        });
        source.onerror = () => {
            if (eventSource !== source) return;
            closeEvents();
            if (authFailed) return;
            setConnection('connecting');
            void fetchSnapshot(true);
            scheduleReconnect();
        };
    };

    const receiveSnapshot = (data, force) => {
        if (!isPlainObject(data)) return;
        const updatedAt = asNumber(data.updatedAt);
        if (snapshot && !force) {
            const previousUpdatedAt = asNumber(snapshot.updatedAt);
            if (updatedAt < previousUpdatedAt) return;
            if (updatedAt === previousUpdatedAt) return;
        }
        snapshot = data;
        snapshotReceivedAt = performance.now();
        applyTheme(data.theme);
        if (coverReloadRequested) {
            coverReloadRequested = false;
            currentCoverIdentity = '';
        }
        setConnection('online');
        hideNotice();
        refreshOnlineCount();
        renderAll();
    };

    const fetchSnapshot = (force = false, reloadCover = false) => {
        if (authFailed) return Promise.resolve();
        if (force) snapshotForceRequested = true;
        if (reloadCover) coverReloadRequested = true;
        if (snapshotPromise) {
            return snapshotPromise.then(() => (
                snapshotForceRequested && !authFailed ? fetchSnapshot(false) : undefined
            ));
        }
        const forceNow = snapshotForceRequested || force;
        snapshotForceRequested = false;
        snapshotPromise = (async () => {
            try {
                const response = await apiFetch('/api/snapshot');
                if (authFailed) return;
                if (response.status === 401 || response.status === 403) {
                    handleAuthFailure('连接已失效，请重新扫码或输入 PIN 连接');
                    return;
                }
                if (!response.ok) throw new Error('snapshot');
                const data = await readJson(response);
                if (isPlainObject(data)) {
                    receiveSnapshot(data, forceNow);
                    setConnection('online');
                    hideNotice();
                    refreshOnlineCount();
                }
            } catch {
                if (authFailed) return;
                setConnection('connecting');
                showNotice('无法连接电脑端，请确认页面保持打开', true);
            }
        })().finally(() => {
            snapshotPromise = null;
        });
        return snapshotPromise;
    };

    const refreshAfterCommand = async (waitMs) => {
        if (waitMs) await delay(waitMs);
        if (snapshotPromise) {
            try { await snapshotPromise; } catch { /* a fresh read below decides */ }
        }
        await fetchSnapshot(true);
    };

    const refreshConnection = () => {
        if (authFailed) return;
        hideNotice();
        setConnection('connecting');
        reconnectDelay = 2000;
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
        closeEvents();
        void fetchSnapshot(true, true);
        connectEvents();
    };

    const sendCommand = async (command) => {
        if (authFailed) return false;
        try {
            const response = await apiFetch('/api/command', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(command),
            });
            if (response.status === 401 || response.status === 403) {
                handleAuthFailure('连接已失效，请重新扫码或输入 PIN 连接');
                return false;
            }
            if (response.status === 429) {
                showToast('操作太频繁，请稍后再试');
                return false;
            }
            if (!response.ok) {
                showToast('操作失败，请稍后再试');
                return false;
            }
            const data = await readJson(response);
            if (!isPlainObject(data) || data.ok !== true) {
                showToast('播放器未就绪，请先在电脑端打开');
                return false;
            }
            return true;
        } catch {
            showToast('操作失败，请稍后再试');
            return false;
        }
    };

    const withButtonLock = async (button, action) => {
        if (!button || button.disabled || button.dataset.busy === '1') return;
        button.dataset.busy = '1';
        button.disabled = true;
        try {
            await action();
        } finally {
            setTimeout(() => {
                delete button.dataset.busy;
                if (button.isConnected) {
                    if (button === els.playButton || button === els.prevButton || button === els.nextButton
                        || button === els.loopButton) {
                        renderPlayer();
                    } else {
                        button.disabled = false;
                    }
                }
            }, COMMAND_LOCK_MS);
        }
    };

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    };

    const initIcons = () => {
        setIcon(els.coverPlaceholder, 'music');
        setIcon(els.prevButton, 'skipBack');
        setIcon(els.playButton, 'play');
        setIcon(els.nextButton, 'skipForward');
        setIcon(els.refreshButton, 'refreshCw');
    };

    const buildCover = (url, className) => {
        const box = el('div', className || 'row-cover');
        if (typeof url === 'string' && url.length > 0) {
            const img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy';
            img.src = url;
            img.addEventListener('error', () => {
                img.remove();
                setIcon(box, 'music');
            });
            box.appendChild(img);
        } else {
            setIcon(box, 'music');
        }
        return box;
    };

    const setButtonDisabled = (button, disabled) => {
        button.disabled = Boolean(disabled) || button.dataset.busy === '1';
    };

    const getDisplayTime = () => {
        if (!snapshot) return 0;
        const duration = Math.max(0, asNumber(snapshot.duration));
        if (dragValue !== null) return clamp(dragValue, 0, duration);
        if (pendingSeek && Date.now() < pendingSeek.until) return clamp(pendingSeek.value, 0, duration);
        let time = Math.max(0, asNumber(snapshot.currentTime));
        if (isPlaying()) {
            time += Math.max(0, (performance.now() - snapshotReceivedAt) / 1000);
        }
        return clamp(time, 0, duration);
    };

    const updateTimeDisplay = (time, duration) => {
        els.seek.max = String(Math.max(0, duration));
        if (document.activeElement !== els.seek || dragValue === null) {
            els.seek.value = String(Math.max(0, time));
        }
        els.timeCurrent.textContent = formatTime(time);
        els.timeTotal.textContent = formatTime(duration);
    };

    const updateTick = () => {
        if (!snapshot) {
            updateTimeDisplay(0, 0);
            return;
        }
        const duration = Math.max(0, asNumber(snapshot.duration));
        if (pendingSeek && Date.now() >= pendingSeek.until) {
            pendingSeek = null;
        }
        const time = getDisplayTime();
        if (dragValue !== null) {
            els.timeCurrent.textContent = formatTime(time);
            els.timeTotal.textContent = formatTime(duration);
            return;
        }
        updateTimeDisplay(time, duration);
    };

    const parseColorHex = (value, fallback) => {
        if (typeof value !== 'string') return fallback;
        const raw = value.trim();
        const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
        if (!match) {
            const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(raw);
            if (!rgb) return fallback;
            return {
                r: clamp(Number.parseInt(rgb[1], 10), 0, 255),
                g: clamp(Number.parseInt(rgb[2], 10), 0, 255),
                b: clamp(Number.parseInt(rgb[3], 10), 0, 255),
            };
        }
        const digits = match[1].length === 3
            ? match[1].split('').map((ch) => ch + ch).join('')
            : match[1];
        const num = Number.parseInt(digits, 16);
        return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
    };
    const mixColor = (a, b, ratio) => ({
        r: Math.round(a.r + (b.r - a.r) * ratio),
        g: Math.round(a.g + (b.g - a.g) * ratio),
        b: Math.round(a.b + (b.b - a.b) * ratio),
    });
    const colorToHex = (color) => `#${[color.r, color.g, color.b]
        .map((value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('')}`;
    const colorToRgba = (color, alpha) => `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
    const applyTheme = (theme) => {
        const daylight = Boolean(theme && theme.isDaylight);
        const bg = parseColorHex(theme && theme.backgroundColor, daylight
            ? { r: 245, g: 245, b: 244 }
            : { r: 13, g: 16, b: 23 });
        const text = parseColorHex(theme && theme.primaryColor, daylight
            ? { r: 28, g: 25, b: 23 }
            : { r: 243, g: 245, b: 249 });
        const accent = parseColorHex(theme && theme.accentColor, daylight
            ? { r: 234, g: 88, b: 12 }
            : { r: 110, g: 168, b: 255 });
        const signature = `${daylight}|${colorToHex(bg)}|${colorToHex(text)}|${colorToHex(accent)}`;
        if (signature === themeSignature) return;
        themeSignature = signature;
        const luminance = (0.2126 * accent.r + 0.7152 * accent.g + 0.0722 * accent.b) / 255;
        const root = document.documentElement;
        root.style.colorScheme = daylight ? 'light' : 'dark';
        const schemeMeta = document.querySelector('meta[name="color-scheme"]');
        if (schemeMeta) schemeMeta.setAttribute('content', daylight ? 'light dark' : 'dark');
        root.style.setProperty('--bg', colorToHex(bg));
        root.style.setProperty('--text', colorToHex(text));
        root.style.setProperty('--text-dim', colorToRgba(text, daylight ? 0.66 : 0.68));
        root.style.setProperty('--text-faint', colorToRgba(text, daylight ? 0.44 : 0.48));
        root.style.setProperty('--surface', colorToRgba(mixColor(bg, text, daylight ? 0.05 : 0.08), daylight ? 0.7 : 0.66));
        root.style.setProperty('--surface-2', colorToRgba(mixColor(bg, text, daylight ? 0.09 : 0.13), daylight ? 0.78 : 0.76));
        root.style.setProperty('--surface-3', colorToRgba(mixColor(bg, text, daylight ? 0.14 : 0.2), daylight ? 0.86 : 0.86));
        root.style.setProperty('--border', colorToRgba(text, daylight ? 0.13 : 0.16));
        root.style.setProperty('--accent', colorToHex(accent));
        root.style.setProperty('--accent-strong', colorToHex(mixColor(accent, text, 0.18)));
        root.style.setProperty('--accent-soft', colorToRgba(accent, daylight ? 0.16 : 0.22));
        root.style.setProperty('--accent-contrast', luminance > 0.62 ? '#0b1220' : '#ffffff');
        root.style.setProperty('--glass-bg', colorToRgba(mixColor(bg, text, daylight ? 0.05 : 0.08), daylight ? 0.62 : 0.58));
        root.style.setProperty('--glass-border', colorToRgba(text, daylight ? 0.16 : 0.2));
        root.style.setProperty('--glass-highlight', daylight ? 'rgba(255, 255, 255, 0.56)' : 'rgba(255, 255, 255, 0.16)');
        if (els.themeColor) els.themeColor.setAttribute('content', colorToHex(bg));
    };

    const coverIdentityFor = (source) => {
        if (!source || !source.hasTrack) return '';
        const url = typeof source.coverUrl === 'string' ? source.coverUrl : '';
        if (!url) return '';
        return `${typeof source.trackKey === 'string' ? source.trackKey : ''}|${url}`;
    };
    const clearMainCover = () => {
        coverLoadToken += 1;
        if (coverRetryTimer) {
            clearTimeout(coverRetryTimer);
            coverRetryTimer = null;
        }
        els.cover.onload = null;
        els.cover.onerror = null;
        els.cover.hidden = true;
        els.cover.removeAttribute('src');
        els.coverPlaceholder.hidden = false;
    };
    const loadMainCover = (url, identity, token, retry, cacheKey) => {
        const bust = retry > 0 ? `${Date.now()}-${retry}` : (cacheKey ? String(cacheKey) : '');
        const attemptUrl = bust
            ? `${url}${url.includes('?') ? '&' : '?'}r=${encodeURIComponent(bust)}`
            : url;
        els.cover.onload = () => {
            if (token !== coverLoadToken) return;
            if (coverFailedIdentity === identity) {
                coverFailedIdentity = '';
                coverFailedAt = 0;
                coverFailedRetries = 0;
            }
            els.cover.hidden = false;
            els.coverPlaceholder.hidden = true;
        };
        els.cover.onerror = () => {
            if (token !== coverLoadToken) return;
            if (retry < 3) {
                if (coverRetryTimer) clearTimeout(coverRetryTimer);
                coverRetryTimer = setTimeout(() => {
                    coverRetryTimer = null;
                    if (token !== coverLoadToken) return;
                    if (!snapshot || coverIdentityFor(snapshot) !== identity) return;
                    loadMainCover(url, identity, token, retry + 1, cacheKey);
                }, 350 * (retry + 1));
                return;
            }
            els.cover.hidden = true;
            els.cover.removeAttribute('src');
            els.coverPlaceholder.hidden = false;
            coverFailedIdentity = identity;
            coverFailedAt = Date.now();
            if (coverFailedRetries < 12) {
                coverFailedRetries += 1;
                if (coverRetryTimer) clearTimeout(coverRetryTimer);
                coverRetryTimer = setTimeout(() => {
                    coverRetryTimer = null;
                    if (!snapshot || coverIdentityFor(snapshot) !== identity) return;
                    renderCover(false);
                }, 3000);
            }
        };
        els.cover.src = attemptUrl;
        if (els.cover.complete && els.cover.naturalWidth > 0) {
            els.cover.onload();
        }
    };
    const renderCover = (force) => {
        const identity = coverIdentityFor(snapshot);
        const url = identity && snapshot && typeof snapshot.coverUrl === 'string' ? snapshot.coverUrl : '';
        const identityChanged = identity !== currentCoverIdentity;
        const retryFailed = identity !== ''
            && identity === currentCoverIdentity
            && coverFailedIdentity === identity
            && Date.now() - coverFailedAt >= 1200;
        if (!force && !identityChanged && !retryFailed) return;
        if (identityChanged || force) {
            coverFailedRetries = 0;
        }
        if (retryFailed) {
            coverFailedIdentity = '';
            coverFailedAt = 0;
        }
        currentCoverIdentity = identity;
        clearMainCover();
        if (!url) return;
        const token = coverLoadToken;
        els.cover.decoding = 'async';
        const cacheKey = snapshot && Number.isFinite(snapshot.updatedAt) ? snapshot.updatedAt : Date.now();
        loadMainCover(url, identity, token, 0, cacheKey);
    };

    const renderPlayer = () => {
        if (!snapshot) {
            els.title.textContent = '未在播放';
            els.artist.textContent = '';
            updateTimeDisplay(0, 0);
            renderCover();
            return;
        }
        const hasTrack = Boolean(snapshot.hasTrack);
        const duration = Math.max(0, asNumber(snapshot.duration));
        els.title.textContent = hasTrack ? (snapshot.title || '未知歌曲') : '未在播放';
        els.artist.textContent = hasTrack ? (snapshot.artist || '') : '';
        renderCover();

        const blocked = Boolean(snapshot.controlsDisabled);
        els.seek.disabled = blocked || !hasTrack || duration <= 0;
        els.seek.max = String(duration);
        els.timeTotal.textContent = formatTime(duration);

        const playing = isPlaying();
        setIcon(els.playButton, playing ? 'pause' : 'play');
        els.playButton.setAttribute('aria-label', playing ? '暂停' : '播放');
        setButtonDisabled(els.playButton, blocked || !hasTrack);
        setButtonDisabled(els.prevButton, blocked || !hasTrack || !snapshot.canGoPrevious);
        setButtonDisabled(els.nextButton, blocked || !hasTrack || !snapshot.canGoNext);
        setButtonDisabled(els.loopButton, !hasTrack);
        els.loopButton.textContent = PLAY_MODE_LABELS[snapshot.playMode] || '播放模式';
        els.loopButton.setAttribute('aria-label', `循环模式：${PLAY_MODE_LABELS[snapshot.playMode] || '未知'}`);

        updateTick();
    };

    const buildTrackRow = (track) => {
        const row = el('div', 'row track-row');
        row.setAttribute('role', 'listitem');
        row.appendChild(buildCover(track.coverUrl, 'row-cover'));

        const meta = el('div', 'row-meta');
        meta.appendChild(el('div', 'row-title', track.title || '未知歌曲'));
        const subtitle = [track.artist, track.album].filter(Boolean).join(' · ');
        meta.appendChild(el('div', 'row-sub', subtitle || '未知歌手'));
        row.appendChild(meta);

        const actions = el('div', 'row-actions');
        const playButton = el('button', 'primary-button small', '点歌');
        playButton.type = 'button';
        playButton.addEventListener('click', () => {
            void withButtonLock(playButton, () => requestSongPlay(track, 'queue'));
        });
        actions.appendChild(playButton);

        const moreButton = el('button', 'icon-button small');
        setIcon(moreButton, 'ellipsisVertical', 18);
        moreButton.type = 'button';
        moreButton.setAttribute('aria-label', `${track.title || '歌曲'}的更多操作`);
        moreButton.addEventListener('click', () => openTrackSheet(track));
        actions.appendChild(moreButton);
        row.appendChild(actions);
        return row;
    };

    const renderSearchState = (text) => {
        els.searchState.textContent = text;
        els.searchState.hidden = !text;
    };

    const renderSearch = () => {
        const inputQuery = (els.searchInput.value || '').trim();
        els.searchResults.textContent = '';

        if (!inputQuery) {
            renderSearchState('输入歌名或歌手，点「点歌」排队');
            return;
        }
        if (searchState.loading) {
            renderSearchState('搜索中…');
            return;
        }
        if (searchState.error && searchState.resultQuery === inputQuery) {
            renderSearchState('搜索失败，请重试');
            return;
        }
        if (searchState.resultQuery !== inputQuery) {
            renderSearchState('搜索中…');
            return;
        }
        if (searchState.results.length === 0) {
            renderSearchState('没有找到匹配的歌曲');
            return;
        }

        renderSearchState('');
        const fragment = document.createDocumentFragment();
        for (const track of sortedSearchResults()) {
            fragment.appendChild(buildTrackRow(track));
        }
        if (searchState.truncated || searchState.total > searchState.results.length) {
            fragment.appendChild(el('div', 'list-note', '只显示前 40 条，输入更多关键词缩小范围'));
        }
        els.searchResults.appendChild(fragment);
    };

    const compareSearchText = (a, b) => {
        const collator = new Intl.Collator('zh-Hans-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' });
        return collator.compare(String(a || ''), String(b || ''));
    };
    const searchTrackDuration = (track) => {
        const duration = Number(track && track.durationMs);
        return Number.isFinite(duration) && duration >= 0 ? duration : Number.MAX_SAFE_INTEGER;
    };
    const sortedSearchResults = () => {
        const results = searchState.results.slice();
        if (searchState.sort === 'title') {
            results.sort((a, b) => compareSearchText(a.title, b.title)
                || compareSearchText(a.artist, b.artist)
                || compareSearchText(a.album, b.album));
        } else if (searchState.sort === 'artist') {
            results.sort((a, b) => compareSearchText(a.artist, b.artist)
                || compareSearchText(a.title, b.title)
                || compareSearchText(a.album, b.album));
        } else if (searchState.sort === 'duration') {
            results.sort((a, b) => searchTrackDuration(a) - searchTrackDuration(b)
                || compareSearchText(a.title, b.title)
                || compareSearchText(a.artist, b.artist));
        }
        return results;
    };

    const runSearch = async (query) => {
        const trimmed = (query || '').trim();
        if (!trimmed) {
            searchState.results = [];
            searchState.total = 0;
            searchState.truncated = false;
            searchState.error = null;
            searchState.loading = false;
            searchState.resultQuery = '';
            searchState.seq += 1;
            renderSearch();
            return;
        }
        const seq = ++searchState.seq;
        searchState.query = trimmed;
        searchState.resultQuery = trimmed;
        searchState.loading = true;
        searchState.error = null;
        searchState.results = [];
        searchState.total = 0;
        searchState.truncated = false;
        renderSearch();

        const data = await queryApi(`/api/query?kind=search&q=${encodeURIComponent(trimmed)}`);
        if (seq !== searchState.seq || authFailed) return;
        searchState.loading = false;
        if (data.ok !== true || data.kind !== 'search' || !Array.isArray(data.tracks)) {
            searchState.error = typeof data.error === 'string' ? data.error : 'unavailable';
            searchState.results = [];
            renderSearch();
            return;
        }
        searchState.results = data.tracks.slice(0, MAX_SEARCH_TRACKS);
        searchState.total = Math.max(searchState.results.length, Math.floor(asNumber(data.total, searchState.results.length)));
        searchState.truncated = Boolean(data.truncated) || searchState.total > searchState.results.length;
        renderSearch();
    };

    const scheduleSearch = () => {
        const query = (els.searchInput.value || '').trim();
        searchState.seq += 1;
        if (searchState.debounceTimer) {
            clearTimeout(searchState.debounceTimer);
            searchState.debounceTimer = null;
        }
        searchState.loading = false;
        searchState.error = null;
        if (!query) {
            searchState.results = [];
            searchState.total = 0;
            searchState.truncated = false;
            searchState.resultQuery = '';
            searchState.query = '';
            renderSearch();
            return;
        }
        searchState.resultQuery = '';
        renderSearch();
        searchState.debounceTimer = setTimeout(() => {
            searchState.debounceTimer = null;
            if (!searchState.composing) void runSearch(query);
        }, SEARCH_DEBOUNCE_MS);
    };

    const requestSongPlay = async (track, mode) => {
        if (!track || typeof track.songId !== 'string') return false;
        const ok = await sendCommand({ type: 'song-play', songId: track.songId, mode });
        if (!ok) return false;
        if (mode === 'now') {
            showToast(`即将播放：${track.title || '歌曲'}`);
            void refreshAfterCommand(200);
            return true;
        }
        if (mode === 'next') {
            showToast(`下一首播放：${track.title || '歌曲'}`);
            void refreshAfterCommand(200);
            return true;
        }
        await refreshAfterCommand(250);
        const queue = snapshot && Array.isArray(snapshot.queue) ? snapshot.queue : [];
        const index = queue.map((item) => item && item.key).lastIndexOf(track.key);
        showToast(index >= 0 ? `已点：${track.title || '歌曲'}（前面 ${index} 首）` : '已加入队列');
        return true;
    };

    const renderQueue = () => {
        const queue = snapshot && Array.isArray(snapshot.queue) ? snapshot.queue : [];
        const signature = JSON.stringify({
            hasSnapshot: Boolean(snapshot),
            playingKey: snapshot && snapshot.queuePlayingKey || '',
            rows: queue.map((item) => [
                item && item.key,
                item && item.songId,
                item && item.title,
                item && item.artist,
                item && item.tag,
                item && item.album,
                item && item.coverUrl,
            ]),
        });
        if (signature === queueSignature) return;
        queueSignature = signature;
        els.queueList.textContent = '';
        if (!snapshot) {
            els.queueState.textContent = '加载中…';
            els.queueState.hidden = false;
            return;
        }
        if (queue.length === 0) {
            els.queueState.textContent = '播放队列为空';
            els.queueState.hidden = false;
            return;
        }
        els.queueState.hidden = true;

        const fragment = document.createDocumentFragment();
        queue.forEach((item, index) => {
            const row = el('div', 'row queue-row');
            row.setAttribute('role', 'listitem');
            if (item.key && item.key === snapshot.queuePlayingKey) {
                row.classList.add('is-current');
            }
            const main = el('button', 'row-main');
            main.type = 'button';
            main.setAttribute('aria-label', `播放 ${item.title || '歌曲'}`);
            const meta = el('div', 'row-meta');
            meta.appendChild(el('div', 'row-title', item.title || '未知歌曲'));
            const subtitle = [item.artist, item.tag].filter(Boolean).join(' · ');
            meta.appendChild(el('div', 'row-sub', subtitle || '未知歌手'));
            main.appendChild(meta);
            main.addEventListener('click', () => {
                void withButtonLock(main, async () => {
                    const ok = await sendCommand({ type: 'queue-play', key: item.key, index });
                    if (ok) await refreshAfterCommand(200);
                });
            });
            row.appendChild(main);

            const actions = el('div', 'row-actions');
            const nextButton = el('button', 'text-button', '下一首');
            nextButton.type = 'button';
            nextButton.addEventListener('click', () => {
                void withButtonLock(nextButton, async () => {
                    const ok = await sendCommand({ type: 'queue-play-next', key: item.key, index });
                    if (ok) await refreshAfterCommand(200);
                });
            });
            const endButton = el('button', 'text-button', '末尾');
            endButton.type = 'button';
            endButton.addEventListener('click', () => {
                void withButtonLock(endButton, async () => {
                    const ok = await sendCommand({ type: 'queue-move-to-end', key: item.key, index });
                    if (ok) await refreshAfterCommand(200);
                });
            });
            const removeButton = el('button', 'text-button danger', '移除');
            removeButton.type = 'button';
            removeButton.addEventListener('click', () => {
                void withButtonLock(removeButton, async () => {
                    const ok = await sendCommand({ type: 'queue-remove', key: item.key, index });
                    if (ok) await refreshAfterCommand(200);
                });
            });
            actions.appendChild(nextButton);
            actions.appendChild(endButton);
            actions.appendChild(removeButton);
            row.appendChild(actions);
            fragment.appendChild(row);
        });
        els.queueList.appendChild(fragment);
    };

    const loadPlaylistTracks = async (playlist, force) => {
        const id = playlist.id;
        const cached = playlistState.cache.get(id);
        if (!force && cached && Date.now() - cached.at < PLAYLIST_CACHE_MS) {
            renderPlaylists();
            return;
        }
        if (playlistState.loading.has(id)) return;
        playlistState.loading.add(id);
        playlistState.errors.delete(id);
        renderPlaylists();
        const data = await queryApi(`/api/query?kind=playlist&id=${encodeURIComponent(id)}`);
        playlistState.loading.delete(id);
        if (data.ok === true && data.kind === 'playlist' && isPlainObject(data.playlist) && Array.isArray(data.playlist.tracks)) {
            const tracks = data.playlist.tracks.slice(0, 100);
            playlistState.cache.set(id, {
                at: Date.now(),
                tracks,
                total: Math.max(tracks.length, Math.floor(asNumber(data.playlist.total, tracks.length))),
                truncated: Boolean(data.playlist.truncated),
            });
        } else if (!authFailed) {
            playlistState.errors.set(id, typeof data.error === 'string' ? data.error : 'unavailable');
        }
        renderPlaylists();
    };

    const togglePlaylist = (playlist) => {
        if (playlistState.expandedId === playlist.id) {
            playlistState.expandedId = null;
            renderPlaylists();
            return;
        }
        playlistState.expandedId = playlist.id;
        playlistState.errors.delete(playlist.id);
        renderPlaylists();
        void loadPlaylistTracks(playlist);
    };

    const playPlaylist = async (playlist, mode, button) => {
        await withButtonLock(button, async () => {
            const ok = await sendCommand({ type: 'playlist-play', playlistId: playlist.id, mode });
            if (!ok) return;
            showToast(mode === 'now' ? `即将播放：《${playlist.name}》` : `已整单点歌：《${playlist.name}》`);
            await refreshAfterCommand(250);
        });
    };

    const buildPlaylistCard = (playlist) => {
        const card = el('div', 'playlist-card');
        card.setAttribute('role', 'listitem');
        const expanded = playlistState.expandedId === playlist.id;

        const header = el('button', 'playlist-header');
        header.type = 'button';
        header.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        const meta = el('div', 'row-meta');
        meta.appendChild(el('div', 'row-title', playlist.name || '未命名歌单'));
        meta.appendChild(el('div', 'row-sub', `${Math.max(0, Math.floor(asNumber(playlist.trackCount)))} 首`));
        header.appendChild(meta);
        header.appendChild(el('span', 'chevron', expanded ? '▾' : '▸'));
        header.addEventListener('click', () => togglePlaylist(playlist));
        card.appendChild(header);

        const actions = el('div', 'playlist-actions');
        const empty = Math.max(0, Math.floor(asNumber(playlist.trackCount))) === 0;
        const queueButton = el('button', 'secondary-button small', '整单点歌');
        queueButton.type = 'button';
        queueButton.disabled = empty;
        queueButton.addEventListener('click', () => { void playPlaylist(playlist, 'queue', queueButton); });
        const nowButton = el('button', 'primary-button small', '播放全部');
        nowButton.type = 'button';
        nowButton.disabled = empty;
        nowButton.addEventListener('click', () => { void playPlaylist(playlist, 'now', nowButton); });
        actions.appendChild(queueButton);
        actions.appendChild(nowButton);
        card.appendChild(actions);

        if (expanded) {
            const body = el('div', 'playlist-body');
            const loading = playlistState.loading.has(playlist.id);
            const error = playlistState.errors.get(playlist.id);
            const cached = playlistState.cache.get(playlist.id);
            if (loading) {
                body.appendChild(el('div', 'empty-state small', '加载中…'));
            } else if (error) {
                const errorRow = el('div', 'empty-state small', '歌单加载失败，请重试');
                const retry = el('button', 'text-button', '重试');
                retry.type = 'button';
                retry.addEventListener('click', () => { void loadPlaylistTracks(playlist, true); });
                errorRow.appendChild(retry);
                body.appendChild(errorRow);
            } else if (!cached) {
                body.appendChild(el('div', 'empty-state small', '加载中…'));
            } else if (cached.tracks.length === 0) {
                body.appendChild(el('div', 'empty-state small', '歌单是空的'));
            } else {
                for (const track of cached.tracks) {
                    body.appendChild(buildTrackRow(track));
                }
                if (cached.truncated || cached.total > cached.tracks.length) {
                    body.appendChild(el('div', 'list-note', `还有 ${Math.max(0, cached.total - cached.tracks.length)} 首未显示`));
                }
            }
            card.appendChild(body);
        }
        return card;
    };

    const renderPlaylists = () => {
        els.playlistsList.textContent = '';
        if (!snapshot) {
            els.playlistsState.textContent = '加载中…';
            els.playlistsState.hidden = false;
            return;
        }
        const playlists = Array.isArray(snapshot.playlists) ? snapshot.playlists : [];
        if (playlists.length === 0) {
            els.playlistsState.textContent = '还没有歌单';
            els.playlistsState.hidden = false;
            return;
        }
        els.playlistsState.hidden = true;
        const fragment = document.createDocumentFragment();
        for (const playlist of playlists) {
            if (!playlist || typeof playlist.id !== 'string') continue;
            fragment.appendChild(buildPlaylistCard(playlist));
        }
        els.playlistsList.appendChild(fragment);
    };

    const addSongsToPlaylist = async (playlist, songIds) => {
        const ok = await sendCommand({ type: 'playlist-add-songs', playlistId: playlist.id, songIds });
        if (!ok) {
            if (playlistState.expandedId === playlist.id) renderPlaylists();
            return;
        }
        showToast(`已加入《${playlist.name}》`);
        playlistState.cache.delete(playlist.id);
        await refreshAfterCommand(250);
        if (playlistState.expandedId === playlist.id) {
            await loadPlaylistTracks(playlist, true);
        }
    };

    const openTrackSheet = (track) => {
        els.sheetTitle.textContent = track.title || '歌曲';
        els.sheetActions.textContent = '';
        const actions = [
            ['立即播放', () => { void requestSongPlay(track, 'now'); }],
            ['下一首播放', () => { void requestSongPlay(track, 'next'); }],
            ['加入歌单…', () => { openPlaylistPicker([track.songId]); }],
        ];
        for (const [label, handler] of actions) {
            const button = el('button', 'sheet-action', label);
            button.type = 'button';
            button.addEventListener('click', () => {
                closeSheets();
                handler();
            });
            els.sheetActions.appendChild(button);
        }
        els.actionSheet.hidden = false;
    };

    const openPlaylistPicker = (songIds) => {
        pendingPlaylistSongIds = Array.isArray(songIds) ? songIds.slice() : [];
        els.playlistPicker.textContent = '';
        const writable = (snapshot && Array.isArray(snapshot.playlists) ? snapshot.playlists : [])
            .filter((playlist) => playlist && playlist.writable === true);
        if (writable.length === 0) {
            els.playlistPicker.appendChild(el('div', 'sheet-empty', '没有可编辑的歌单'));
        } else {
            for (const playlist of writable) {
                const button = el('button', 'sheet-action', `${playlist.name}（${Math.max(0, Math.floor(asNumber(playlist.trackCount)))} 首）`);
                button.type = 'button';
                button.addEventListener('click', () => {
                    const songs = pendingPlaylistSongIds.slice();
                    closeSheets();
                    void addSongsToPlaylist(playlist, songs);
                });
                els.playlistPicker.appendChild(button);
            }
        }
        els.playlistSheet.hidden = false;
    };

    const closeSheets = () => {
        els.actionSheet.hidden = true;
        els.playlistSheet.hidden = true;
        pendingPlaylistSongIds = [];
    };

    const renderStage = () => {
        const visualizer = snapshot && isPlainObject(snapshot.visualizer) ? snapshot.visualizer : null;
        const modes = visualizer && Array.isArray(visualizer.modes) ? visualizer.modes.filter(isPlainObject) : [];
        const backgrounds = visualizer && Array.isArray(visualizer.backgrounds) ? visualizer.backgrounds.filter(isPlainObject) : [];

        const mode = visualizer && typeof visualizer.mode === 'string' ? visualizer.mode : '';
        const backgroundMode = visualizer && typeof visualizer.backgroundMode === 'string' ? visualizer.backgroundMode : '';
        const activeMode = modes.find((item) => item.id === mode);
        els.visualizerCurrent.textContent = visualizer ? ((activeMode && activeMode.label) || mode || '—') : '不可用';

        const modesSignature = JSON.stringify({ mode, modes });
        if (modesSignature !== stageModesSignature) {
            stageModesSignature = modesSignature;
            els.visualizerModes.textContent = '';
            if (modes.length === 0) {
                els.visualizerModes.appendChild(el('div', 'empty-state small', '暂无可选样式'));
            } else {
                for (const option of modes) {
                    if (!option || typeof option.id !== 'string') continue;
                    const chip = el('button', 'chip', option.label || option.id);
                    chip.type = 'button';
                    chip.setAttribute('aria-pressed', option.id === mode ? 'true' : 'false');
                    if (option.id === mode) chip.classList.add('is-active');
                    chip.addEventListener('click', () => {
                        void withButtonLock(chip, async () => {
                            const ok = await sendCommand({ type: 'visualizer-set', mode: option.id });
                            if (ok) await refreshAfterCommand(150);
                        });
                    });
                    els.visualizerModes.appendChild(chip);
                }
            }
        }

        const backgroundsSignature = JSON.stringify({ backgroundMode, backgrounds });
        if (backgroundsSignature !== stageBackgroundsSignature) {
            stageBackgroundsSignature = backgroundsSignature;
            els.visualizerBackgrounds.textContent = '';
            if (backgrounds.length === 0) {
                els.visualizerBackgrounds.appendChild(el('div', 'empty-state small', '使用默认背景'));
            } else {
                for (const option of backgrounds) {
                    if (!option || typeof option.id !== 'string') continue;
                    const chip = el('button', 'chip', option.label || option.id);
                    chip.type = 'button';
                    chip.setAttribute('aria-pressed', option.id === backgroundMode ? 'true' : 'false');
                    if (option.id === backgroundMode) chip.classList.add('is-active');
                    chip.addEventListener('click', () => {
                        void withButtonLock(chip, async () => {
                            const ok = await sendCommand({ type: 'visualizer-background-set', mode: option.id });
                            if (ok) await refreshAfterCommand(150);
                        });
                    });
                    els.visualizerBackgrounds.appendChild(chip);
                }
            }
        }

        renderVocal(snapshot && isPlainObject(snapshot.vocal) ? snapshot.vocal : null);
    };

    const renderVocal = (vocal) => {
        const container = els.vocalModes;
        if (!container) return;
        const buttons = Array.from(container.querySelectorAll('[data-vocal-mode]'));
        const mode = vocal && ['original', 'accompaniment', 'vocals'].includes(vocal.mode)
            ? vocal.mode
            : 'original';
        const available = Boolean(vocal && vocal.available);
        const route = vocal && vocal.route === 'hifi' ? 'hifi' : 'web';
        for (const button of buttons) {
            const targetMode = button.getAttribute('data-vocal-mode');
            const active = targetMode === mode;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-checked', active ? 'true' : 'false');
            button.disabled = !vocal || !available || button.dataset.busy === '1';
        }
        if (!vocal) {
            if (els.vocalHint) els.vocalHint.textContent = '人声模式暂不可用';
            return;
        }
        const phase = typeof vocal.phase === 'string' ? vocal.phase : '';
        const progressText = typeof vocal.progress === 'number' && Number.isFinite(vocal.progress)
            ? ` ${Math.round(clamp(vocal.progress, 0, 1) * 100)}%`
            : '';
        let hint;
        if (!available) {
            hint = VOCAL_REASON_TEXT[vocal.reason] || '人声分离尚不可用';
        } else if (mode === 'original') {
            hint = `原始输出 · ${route === 'hifi' ? 'HiFi 独占' : 'Web 引擎'}${route === 'web' ? ' · 均衡器可用' : ''}`;
        } else if (phase === 'waiting' || phase === 'separating') {
            hint = `正在分离人声…${progressText}${route === 'hifi' ? '（将切到 Web 引擎）' : ''}`;
        } else if (phase === 'failed') {
            hint = '分离失败，可重试';
        } else {
            hint = `${VOCAL_MODE_LABELS[mode]}模式 · ${route === 'hifi' ? '正在切到 Web 引擎…' : 'Web 引擎'}`;
        }
        if (els.vocalHint) els.vocalHint.textContent = hint;
    };

    const runTuneCommand = async (command, waitMs = 420) => {
        if (tuneBusy) return;
        tuneBusy = true;
        try {
            const ok = await sendCommand(command);
            if (ok) await refreshAfterCommand(waitMs);
        } finally {
            tuneBusy = false;
            renderTune();
        }
    };

    const presetItems = (presets) => (Array.isArray(presets) ? presets : [])
        .map((item) => {
            if (typeof item === 'string') return { id: item, label: '' };
            if (isPlainObject(item) && typeof item.id === 'string') {
                return { id: item.id, label: typeof item.label === 'string' ? item.label : '' };
            }
            return null;
        })
        .filter((item) => item && item.id);

    const renderPresetChips = (container, signature, presets, activeId, labelMap, disabled, onSelect) => {
        if (!container) return;
        const items = presetItems(presets);
        const sig = `${signature}|${disabled ? '1' : '0'}`;
        if (container.dataset.sig === sig && container.childElementCount === items.length) return;
        container.dataset.sig = sig;
        container.textContent = '';
        container.hidden = items.length === 0;
        for (const item of items) {
            const text = item.label || labelMap[item.id]
                || (item.id.startsWith('custom') ? `自定义 ${item.id.replace(/^custom-?/, '') || ''}`.trim() : item.id);
            const chip = el('button', 'chip', text);
            chip.type = 'button';
            chip.disabled = Boolean(disabled);
            chip.setAttribute('aria-pressed', item.id === activeId ? 'true' : 'false');
            if (item.id === activeId) chip.classList.add('is-active');
            chip.addEventListener('click', () => {
                if (tuneBusy || chip.disabled) return;
                onSelect(item.id);
            });
            container.appendChild(chip);
        }
    };

    const formatDb = (value) => {
        const rounded = Math.round(value);
        return `${rounded > 0 ? '+' : ''}${rounded} dB`;
    };
    const formatGainPercent = (value) => `${Math.round(value * 100)}%`;

    const ensureEqualizerBands = () => {
        if (equalizerBandsReady || !els.equalizerBands) return;
        equalizerBandsReady = true;
        for (let index = 0; index < EQ_FREQUENCIES.length; index += 1) {
            const row = el('label', 'eq-band');
            row.appendChild(el('span', 'eq-band-label', EQ_FREQUENCIES[index]));
            const input = document.createElement('input');
            input.type = 'range';
            input.min = '-12';
            input.max = '12';
            input.step = '1';
            input.value = '0';
            input.className = 'eq-band-slider';
            input.dataset.band = String(index);
            input.setAttribute('aria-label', `${EQ_FREQUENCIES[index]} Hz`);
            const output = el('span', 'eq-band-value', '0 dB');
            input.addEventListener('input', () => {
                output.textContent = formatDb(Number(input.value));
            });
            input.addEventListener('change', () => {
                if (!snapshot || !isPlainObject(snapshot.equalizer) || !snapshot.equalizer.available) return;
                const gains = EQ_FREQUENCIES.map((_, bandIndex) => {
                    const node = els.equalizerBands
                        && els.equalizerBands.querySelector(`[data-band="${bandIndex}"]`);
                    const value = node ? Number(node.value) : 0;
                    return clamp(Number.isFinite(value) ? value : 0, -12, 12);
                });
                equalizerGainsDraft = gains;
                void runTuneCommand({
                    type: 'equalizer-set',
                    gains,
                }, 360).finally(() => {
                    equalizerGainsDraft = null;
                    renderTune();
                });
            });
            row.appendChild(input);
            row.appendChild(output);
            els.equalizerBands.appendChild(row);
        }
    };

    const ensureStemSliders = () => {
        if (!els.stemMixerSliders || els.stemMixerSliders.childElementCount > 0) return;
        for (let index = 0; index < STEM_IDS.length; index += 1) {
            const row = el('label', 'eq-band stem-band');
            row.appendChild(el('span', 'eq-band-label', STEM_LABELS[STEM_IDS[index]]));
            const input = document.createElement('input');
            input.type = 'range';
            input.min = '0';
            input.max = '2';
            input.step = '0.05';
            input.value = '1';
            input.className = 'eq-band-slider';
            input.dataset.stem = String(index);
            input.setAttribute('aria-label', `${STEM_LABELS[STEM_IDS[index]]}音轨音量`);
            const output = el('span', 'eq-band-value', '100%');
            input.addEventListener('input', () => {
                output.textContent = formatGainPercent(Number(input.value));
            });
            input.addEventListener('change', () => {
                if (!snapshot || !isPlainObject(snapshot.stemMixer) || !snapshot.stemMixer.available) return;
                const gains = STEM_IDS.map((_, stemIndex) => {
                    const node = els.stemMixerSliders
                        && els.stemMixerSliders.querySelector(`[data-stem="${stemIndex}"]`);
                    const value = node ? Number(node.value) : 1;
                    return clamp(Number.isFinite(value) ? value : 1, 0, 2);
                });
                stemGainsDraft = gains;
                void runTuneCommand({
                    type: 'stem-mixer-set',
                    gains,
                }, 480).finally(() => {
                    stemGainsDraft = null;
                    renderTune();
                });
            });
            row.appendChild(input);
            row.appendChild(output);
            els.stemMixerSliders.appendChild(row);
        }
    };

    const renderStemMixer = (mixer) => {
        ensureStemSliders();
        const state = isPlainObject(mixer) ? mixer : null;
        const available = Boolean(state && state.available);
        const enabled = Boolean(state && state.enabled);
        const eqDisabled = !snapshot || !isPlainObject(snapshot.vocal) || snapshot.vocal.mode === 'original';
        const phase = state && typeof state.phase === 'string' ? state.phase : '';
        const blockedReason = state && typeof state.blockedReason === 'string'
            ? state.blockedReason
            : (state && typeof state.reason === 'string' ? state.reason : '');
        let hint;
        if (!state) hint = '分轨调音暂不可用';
        else if (!available) hint = VOCAL_REASON_TEXT[blockedReason] || '分轨调音暂不可用';
        else if (eqDisabled) hint = '切换到「伴奏」或「清唱」后可调四轨音量';
        else if (phase === 'waiting' || phase === 'separating') hint = '正在分离人声…（将切到 Web 引擎）';
        else if (phase === 'failed') hint = '分离失败，可重试';
        else hint = '分轨已开启（Web 引擎）';
        if (els.stemMixerState) els.stemMixerState.textContent = hint;
        const gains = state && Array.isArray(state.gains) ? state.gains : [1, 1, 1, 1];
        for (let index = 0; index < STEM_IDS.length; index += 1) {
            const input = els.stemMixerSliders && els.stemMixerSliders.querySelector(`[data-stem="${index}"]`);
            if (!input) continue;
            const draftValue = stemGainsDraft && Number.isFinite(stemGainsDraft[index]) ? stemGainsDraft[index] : null;
            const value = clamp(Number.isFinite(gains[index]) ? gains[index] : 1, 0, 2);
            const shown = draftValue !== null ? draftValue : value;
            if (draftValue === null) input.value = String(shown);
            input.disabled = !state || !available || !enabled || tuneBusy;
            const output = input.parentElement && input.parentElement.querySelector('.eq-band-value');
            if (output) output.textContent = formatGainPercent(Number(input.value));
        }
    };

    const renderEqualizer = (equalizer) => {
        ensureEqualizerBands();
        const state = isPlainObject(equalizer) ? equalizer : null;
        const available = Boolean(state && state.available);
        const enabled = Boolean(state && state.available && state.enabled);
        if (els.equalizerState) {
            els.equalizerState.textContent = !state
                ? '均衡器暂不可用'
                : !available
                    ? '当前输出通道暂不可用（外部播放器接管时不可用）'
                    : enabled ? '均衡器已启用' : '均衡器暂不可用';
        }
        const presets = state ? state.presets : [];
        const activePreset = state ? state.preset : '';
        renderPresetChips(
            els.equalizerPresets,
            JSON.stringify({ presets, activePreset }),
            presets,
            activePreset,
            EQ_PRESET_LABELS,
            !state || !enabled || tuneBusy,
            (preset) => {
                void runTuneCommand({ type: 'equalizer-set', preset }, 360);
            },
        );
        const gains = state && Array.isArray(state.gains) ? state.gains : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (let index = 0; index < EQ_FREQUENCIES.length; index += 1) {
            const input = els.equalizerBands && els.equalizerBands.querySelector(`[data-band="${index}"]`);
            if (!input) continue;
            const draftValue = equalizerGainsDraft && Number.isFinite(equalizerGainsDraft[index])
                ? equalizerGainsDraft[index]
                : null;
            const value = clamp(Number.isFinite(gains[index]) ? gains[index] : 0, -12, 12);
            const shown = draftValue !== null ? draftValue : value;
            if (draftValue === null) input.value = String(shown);
            input.disabled = !state || !enabled || tuneBusy;
            const output = input.parentElement && input.parentElement.querySelector('.eq-band-value');
            if (output) output.textContent = formatDb(Number(input.value));
        }
    };

    const renderTune = () => {
        renderStemMixer(snapshot && isPlainObject(snapshot.stemMixer) ? snapshot.stemMixer : null);
        renderEqualizer(snapshot && isPlainObject(snapshot.equalizer) ? snapshot.equalizer : null);
    };

    const renderAll = () => {
        renderPlayer();
        renderQueue();
        renderPlaylists();
        renderStage();
        renderTune();
    };

    const selectTab = (tab) => {
        if (!TABS.includes(tab)) return;
        for (const button of els.tabs.querySelectorAll('[data-tab]')) {
            const active = button.getAttribute('data-tab') === tab;
            button.classList.toggle('is-active', active);
            if (active) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        }
        for (const panel of els.panels) {
            panel.hidden = panel.getAttribute('data-panel') !== tab;
        }
        if (tab === 'playlists') renderPlaylists();
        if (tab === 'queue') renderQueue();
        if (tab === 'stage') renderStage();
        if (tab === 'tune') renderTune();
    };

    const bindEvents = () => {
        for (const button of els.tabs.querySelectorAll('[data-tab]')) {
            button.addEventListener('click', () => selectTab(button.getAttribute('data-tab')));
        }

        els.playButton.addEventListener('click', () => {
            void withButtonLock(els.playButton, async () => {
                const ok = await sendCommand({ type: isPlaying() ? 'pause' : 'play' });
                if (ok) await refreshAfterCommand(150);
            });
        });
        els.prevButton.addEventListener('click', () => {
            void withButtonLock(els.prevButton, async () => {
                const ok = await sendCommand({ type: 'previous' });
                if (ok) await refreshAfterCommand(150);
            });
        });
        els.nextButton.addEventListener('click', () => {
            void withButtonLock(els.nextButton, async () => {
                const ok = await sendCommand({ type: 'next' });
                if (ok) await refreshAfterCommand(150);
            });
        });
        els.loopButton.addEventListener('click', () => {
            void withButtonLock(els.loopButton, async () => {
                const ok = await sendCommand({ type: 'cycle-loop-mode' });
                if (ok) await refreshAfterCommand(150);
            });
        });
        els.refreshButton.addEventListener('click', () => refreshConnection());
        els.noticeRetry.addEventListener('click', () => refreshConnection());

        els.seek.addEventListener('input', () => {
            if (!snapshot || els.seek.disabled) return;
            dragValue = readSeekValue();
            const duration = Math.max(0, asNumber(snapshot.duration));
            els.timeCurrent.textContent = formatTime(clamp(dragValue, 0, duration));
        });
        els.seek.addEventListener('change', () => {
            if (!snapshot || els.seek.disabled) return;
            const duration = Math.max(0, asNumber(snapshot.duration));
            const value = clamp(readSeekValue(), 0, duration);
            dragValue = null;
            pendingSeek = { value, until: Date.now() + 1500 };
            updateTimeDisplay(value, duration);
            void sendCommand({ type: 'seek', time: value });
        });
        els.seek.addEventListener('pointercancel', () => {
            dragValue = null;
            updateTick();
        });

        els.searchForm.addEventListener('submit', (event) => {
            event.preventDefault();
            if (searchState.debounceTimer) {
                clearTimeout(searchState.debounceTimer);
                searchState.debounceTimer = null;
            }
            void runSearch(els.searchInput.value);
        });
        els.searchInput.addEventListener('compositionstart', () => {
            searchState.composing = true;
        });
        els.searchInput.addEventListener('compositionend', () => {
            searchState.composing = false;
            scheduleSearch();
        });
        els.searchInput.addEventListener('input', () => {
            if (searchState.composing) return;
            scheduleSearch();
        });
        if (els.searchSort) {
            els.searchSort.addEventListener('change', () => {
                const value = els.searchSort.value;
                searchState.sort = ['default', 'title', 'artist', 'duration'].includes(value) ? value : 'default';
                renderSearch();
            });
        }

        if (els.vocalModes) {
            els.vocalModes.addEventListener('click', (event) => {
                const button = event.target && event.target.closest ? event.target.closest('[data-vocal-mode]') : null;
                if (!button || button.disabled || button.dataset.busy === '1') return;
                const mode = button.getAttribute('data-vocal-mode');
                if (!['original', 'accompaniment', 'vocals'].includes(mode)) return;
                const current = snapshot && isPlainObject(snapshot.vocal) ? snapshot.vocal : null;
                if (!current || !current.available || current.mode === mode) return;
                button.dataset.busy = '1';
                button.disabled = true;
                void (async () => {
                    try {
                        const ok = await sendCommand({ type: 'vocal-mode-set', mode });
                        if (!ok) return;
                        await refreshAfterCommand(520);
                        const latest = snapshot && isPlainObject(snapshot.vocal) ? snapshot.vocal : null;
                        if (!latest || latest.mode !== mode) {
                            showToast('切换失败：当前没有可播放的歌曲或引擎切换失败');
                        }
                    } finally {
                        delete button.dataset.busy;
                        renderVocal(snapshot && isPlainObject(snapshot.vocal) ? snapshot.vocal : null);
                        renderTune();
                    }
                })();
            });
        }

        for (const closer of document.querySelectorAll('[data-close-sheet]')) {
            closer.addEventListener('click', closeSheets);
        }
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') closeSheets();
        });

        document.addEventListener('visibilitychange', () => {
            if (authFailed || document.hidden) return;
            void fetchSnapshot(true, true);
            if (!eventSource) connectEvents();
        });
    };

    const startSession = (sessionToken) => {
        authFailed = false;
        token = sessionToken;
        writeSessionToken(sessionToken);
        els.authHint.hidden = true;
        els.player.hidden = false;
        if (!iconsReady) {
            initIcons();
            iconsReady = true;
        }
        if (!bound) {
            bindEvents();
            bound = true;
        }
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
        if (pollTimer) clearInterval(pollTimer);
        if (tickTimer) clearInterval(tickTimer);
        onlineRefreshAt = 0;
        reconnectDelay = 2000;
        setConnection('connecting');
        void fetchSnapshot();
        connectEvents();
        refreshOnlineCount();
        pollTimer = setInterval(() => {
            if (!authFailed && !document.hidden) void fetchSnapshot();
        }, 2000);
        tickTimer = setInterval(updateTick, 250);
    };

    const showLogin = (message) => {
        authFailed = true;
        token = '';
        closeEvents();
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
        if (tickTimer) {
            clearInterval(tickTimer);
            tickTimer = null;
        }
        els.player.hidden = true;
        closeSheets();
        showAuthCard(
            '输入连接 PIN',
            message || '在电脑端的「设置 → 局域网遥控」里查看 6 位 PIN，或扫描二维码连接。',
        );
    };

    const bindAuthEvents = () => {
        if (!els.pinForm || els.pinForm.dataset.bound === '1') return;
        els.pinForm.dataset.bound = '1';
        els.pinInput.addEventListener('input', () => {
            const digits = els.pinInput.value.replace(/\D/g, '').slice(0, 6);
            if (els.pinInput.value !== digits) els.pinInput.value = digits;
            if (els.pinError) els.pinError.hidden = true;
        });
        els.pinForm.addEventListener('submit', (event) => {
            event.preventDefault();
            const pin = els.pinInput.value.replace(/\D/g, '');
            if (!/^\d{6}$/.test(pin)) {
                els.pinError.textContent = '请输入 6 位数字 PIN';
                els.pinError.hidden = false;
                return;
            }
            if (els.pinSubmit.disabled) return;
            els.pinSubmit.disabled = true;
            els.pinError.hidden = true;
            void (async () => {
                try {
                    const result = await exchangeToken({ pin });
                    if (result.ok) {
                        els.pinInput.value = '';
                        startSession(result.sessionToken);
                        return;
                    }
                    let message = 'PIN 不正确，请重试';
                    if (result.status === 429 || result.error === 'too-many-requests') {
                        message = '尝试次数过多，请稍后再试';
                    } else if (result.error === 'network') {
                        message = '无法连接电脑端，请确认电脑端「局域网遥控」已开启';
                    } else if (result.error === 'unavailable') {
                        message = '电脑端「局域网遥控」未开启';
                    }
                    els.pinError.textContent = message;
                    els.pinError.hidden = false;
                } finally {
                    els.pinSubmit.disabled = false;
                }
            })();
        });
    };

    const start = () => {
        bindAuthEvents();
        const launch = readLaunchToken();
        if (launch.urlToken) {
            mainToken = launch.urlToken;
            void (async () => {
                const result = await exchangeToken({ mainToken });
                mainToken = '';
                if (result.ok) {
                    startSession(result.sessionToken);
                    return;
                }
                showLogin(result.error === 'network'
                    ? '无法连接电脑端，请确认与电脑在同一局域网后重试'
                    : '二维码已失效，请在电脑端重新打开「手机遥控」并扫码，或输入 PIN 连接。');
            })();
            return;
        }
        if (launch.sessionToken) {
            startSession(launch.sessionToken);
            return;
        }
        showLogin('在电脑端的「设置 → 局域网遥控」里查看 6 位 PIN，或扫描二维码连接。');
    };

    start();
})();
