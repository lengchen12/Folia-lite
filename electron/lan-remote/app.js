(function () {
    'use strict';

    var TOKEN_HEADER = 'X-Folia-Token';
    var SAVE_LOCK_MS = 300;
    var TICK_MS = 250;

    var PLAY_MODE_LABELS = {
        'list-loop': '列表循环',
        'list-play': '顺序播放',
        'shuffle': '随机播放',
        'one-loop': '单曲循环',
        'one-play': '单曲播放'
    };

    var els = {
        connection: document.getElementById('connection'),
        notice: document.getElementById('notice'),
        player: document.getElementById('player'),
        cover: document.getElementById('cover'),
        coverFallback: document.getElementById('coverFallback'),
        title: document.getElementById('title'),
        artist: document.getElementById('artist'),
        likeBtn: document.getElementById('likeBtn'),
        seek: document.getElementById('seek'),
        timeCurrent: document.getElementById('timeCurrent'),
        timeTotal: document.getElementById('timeTotal'),
        prevBtn: document.getElementById('prevBtn'),
        playBtn: document.getElementById('playBtn'),
        playIcon: document.getElementById('playIcon'),
        pauseIcon: document.getElementById('pauseIcon'),
        nextBtn: document.getElementById('nextBtn'),
        loopBtn: document.getElementById('loopBtn'),
        refreshBtn: document.getElementById('refreshBtn'),
        lyricsSection: document.getElementById('lyricsSection'),
        lyrics: document.getElementById('lyrics'),
        queueDetails: document.getElementById('queueDetails'),
        queueSummary: document.getElementById('queueSummary'),
        queueList: document.getElementById('queueList'),
        queueEmpty: document.getElementById('queueEmpty'),
        toast: document.getElementById('toast')
    };

    var state = {
        token: null,
        invalidated: false,
        snapshot: null,
        receivedAt: 0,
        lastUpdatedAt: NaN,
        queue: [],
        queueSignature: '',
        lyricElements: [],
        lyricSignature: '',
        lastLyricActive: -2,
        seeking: false,
        seekLockUntil: 0,
        seekTarget: 0,
        sseActive: false,
        eventSource: null,
        pollTimer: null,
        reconnectTimer: null,
        tickTimer: null,
        failureCount: 0,
        coverUrl: null,
        toastTimer: null
    };

    function parseToken() {
        var hash = window.location.hash || '';
        var match = /(?:^#|&)(?:t|token)=([^&]+)/.exec(hash);
        if (!match) {
            return null;
        }
        var value = match[1];
        try {
            value = decodeURIComponent(value);
        } catch {
            // keep the raw value
        }
        try {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch {
            // some browsers refuse replaceState for local pages; the token stays in memory
        }
        return value.length > 0 ? value : null;
    }

    function apiFetch(path, options) {
        return fetch(path, options || {});
    }

    function showToast(text) {
        els.toast.textContent = text;
        els.toast.hidden = false;
        if (state.toastTimer) {
            clearTimeout(state.toastTimer);
        }
        state.toastTimer = setTimeout(function () {
            state.toastTimer = null;
            els.toast.hidden = true;
        }, 2000);
    }

    function setConnection(kind, text) {
        els.connection.setAttribute('data-state', kind);
        els.connection.textContent = text;
    }

    function invalidate() {
        if (state.invalidated) {
            return;
        }
        state.invalidated = true;
        state.sseActive = false;
        closeEvents();
        stopPolling();
        if (state.reconnectTimer) {
            clearTimeout(state.reconnectTimer);
            state.reconnectTimer = null;
        }
        if (state.tickTimer) {
            clearInterval(state.tickTimer);
            state.tickTimer = null;
        }
        setConnection('invalid', '链接已失效，请重新扫码');
        els.notice.textContent = '链接已失效，请在电脑端重新生成二维码后重新扫码';
        els.notice.hidden = false;
        els.player.hidden = true;
    }

    function closeEvents() {
        if (state.eventSource) {
            var source = state.eventSource;
            state.eventSource = null;
            try {
                source.close();
            } catch {
                // ignore
            }
        }
    }

    function stopPolling() {
        if (state.pollTimer) {
            clearTimeout(state.pollTimer);
            state.pollTimer = null;
        }
    }

    function nextRetryDelay() {
        var base = 2000;
        var exponent = Math.max(0, Math.min(state.failureCount - 1, 3));
        return Math.min(10000, base * Math.pow(2, exponent));
    }

    function pollDelay() {
        if (state.failureCount > 0) {
            return nextRetryDelay();
        }
        return 2000;
    }

    function ensurePolling() {
        if (state.invalidated || state.sseActive || state.pollTimer) {
            return;
        }
        state.pollTimer = setTimeout(function () {
            state.pollTimer = null;
            if (state.invalidated) {
                return;
            }
            fetchSnapshot();
        }, pollDelay());
    }

    function scheduleReconnect() {
        if (state.invalidated || state.reconnectTimer) {
            return;
        }
        var delay = state.failureCount > 0 ? nextRetryDelay() : 2000;
        state.reconnectTimer = setTimeout(function () {
            state.reconnectTimer = null;
            if (state.invalidated || state.sseActive) {
                return;
            }
            connectEvents();
        }, delay);
    }

    function onNetworkFailure() {
        if (state.invalidated) {
            return;
        }
        state.failureCount += 1;
        if (!state.snapshot || state.failureCount >= 2) {
            setConnection('offline', '无法连接电脑，请确认手机与电脑在同一网络且电脑端已开启遥控');
        } else {
            setConnection('reconnecting', '重连中…');
        }
        ensurePolling();
    }

    function handleAuthFailure(response) {
        if (response.status === 401 || response.status === 403) {
            invalidate();
            return true;
        }
        return false;
    }

    function fetchSnapshot() {
        if (!state.token || state.invalidated) {
            return Promise.resolve();
        }
        return apiFetch('/api/snapshot', {
            method: 'GET',
            headers: (function () {
                var headers = {};
                headers[TOKEN_HEADER] = state.token;
                return headers;
            })(),
            cache: 'no-store'
        }).then(function (response) {
            if (handleAuthFailure(response)) {
                return;
            }
            if (!response.ok) {
                throw new Error('snapshot-request-failed');
            }
            return response.json().then(function (data) {
                state.failureCount = 0;
                if (!state.sseActive) {
                    setConnection('connected', '已连接');
                }
                receiveSnapshot(data);
                ensurePolling();
            });
        }).catch(function () {
            onNetworkFailure();
        });
    }

    function connectEvents() {
        if (!state.token || state.invalidated) {
            return;
        }
        closeEvents();
        var source = new EventSource('/api/events?t=' + encodeURIComponent(state.token));
        state.eventSource = source;
        var opened = false;
        source.onopen = function () {
            if (state.eventSource !== source) {
                return;
            }
            opened = true;
            state.sseActive = true;
            state.failureCount = 0;
            stopPolling();
            setConnection('connected', '已连接');
        };
        source.addEventListener('snapshot', function (event) {
            if (state.eventSource !== source) {
                return;
            }
            state.failureCount = 0;
            if (!state.snapshot) {
                setConnection('connected', '已连接');
            }
            try {
                receiveSnapshot(JSON.parse(event.data));
            } catch {
                // ignore malformed frame
            }
        });
        source.onerror = function () {
            if (state.eventSource !== source) {
                return;
            }
            state.sseActive = false;
            closeEvents();
            if (state.invalidated) {
                return;
            }
            state.failureCount += 1;
            if (state.snapshot) {
                setConnection('reconnecting', '重连中…');
            }
            ensurePolling();
            scheduleReconnect();
            if (opened && state.failureCount > 3) {
                showToast('连接已断开，正在重试');
            }
        };
    }

    function refreshConnection() {
        if (state.invalidated) {
            return;
        }
        stopPolling();
        if (state.reconnectTimer) {
            clearTimeout(state.reconnectTimer);
            state.reconnectTimer = null;
        }
        closeEvents();
        state.sseActive = false;
        state.failureCount = 0;
        setConnection('connecting', '连接中…');
        fetchSnapshot().then(function () {
            if (!state.invalidated) {
                connectEvents();
            }
        });
    }

    function sendCommand(command) {
        if (!state.token || state.invalidated) {
            return;
        }
        var headers = { 'Content-Type': 'application/json' };
        headers[TOKEN_HEADER] = state.token;
        apiFetch('/api/command', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(command)
        }).then(function (response) {
            if (handleAuthFailure(response)) {
                return;
            }
            if (!response.ok) {
                showToast('操作失败，请稍后再试');
                return;
            }
            return response.json().then(function (data) {
                if (data && data.ok === false) {
                    showToast('播放器未就绪，请先在电脑端打开');
                }
            }, function () {
                // body is optional
            });
        }).catch(function () {
            showToast('操作失败，请检查连接');
        });
    }

    function receiveSnapshot(data) {
        if (!data || typeof data !== 'object') {
            return;
        }
        var updatedAt = Number(data.updatedAt);
        if (isFinite(updatedAt) && updatedAt > 0) {
            if (isFinite(state.lastUpdatedAt) && updatedAt < state.lastUpdatedAt) {
                return;
            }
            state.lastUpdatedAt = updatedAt;
        }
        if (Object.prototype.hasOwnProperty.call(data, 'queue') && Array.isArray(data.queue)) {
            state.queue = data.queue;
        }
        state.receivedAt = Date.now();
        state.snapshot = data;
        render();
        updateTick();
    }

    function clamp(value, min, max) {
        if (!isFinite(value)) {
            return min;
        }
        if (value < min) {
            return min;
        }
        if (value > max) {
            return max;
        }
        return value;
    }

    function formatTime(seconds) {
        var total = Math.floor(Math.max(0, isFinite(seconds) ? seconds : 0));
        var hours = Math.floor(total / 3600);
        var minutes = Math.floor((total % 3600) / 60);
        var secs = total % 60;
        var two = function (n) { return n < 10 ? '0' + n : String(n); };
        if (hours > 0) {
            return String(hours) + ':' + two(minutes) + ':' + two(secs);
        }
        return String(minutes) + ':' + two(secs);
    }

    function isPlaying(snapshot) {
        return String(snapshot.playerState || '').toUpperCase() === 'PLAYING';
    }

    function durationOf(snapshot) {
        var duration = Number(snapshot.duration);
        return isFinite(duration) && duration > 0 ? duration : 0;
    }

    function displayTime() {
        var snapshot = state.snapshot;
        if (!snapshot) {
            return 0;
        }
        var duration = durationOf(snapshot);
        if (Date.now() < state.seekLockUntil) {
            return clamp(state.seekTarget, 0, duration);
        }
        var base = Number(snapshot.currentTime);
        if (!isFinite(base) || base < 0) {
            base = 0;
        }
        if (isPlaying(snapshot)) {
            base += Math.max(0, (Date.now() - state.receivedAt) / 1000);
        }
        return clamp(base, 0, duration > 0 ? duration : base);
    }

    function setText(el, text) {
        if (el.textContent !== text) {
            el.textContent = text;
        }
    }

    function renderCover(url) {
        if (!url) {
            state.coverUrl = null;
            els.cover.hidden = true;
            els.cover.removeAttribute('src');
            els.coverFallback.hidden = false;
            return;
        }
        if (state.coverUrl === url) {
            return;
        }
        state.coverUrl = url;
        els.coverFallback.hidden = false;
        els.cover.hidden = false;
        els.cover.src = url;
    }

    function renderLyrics(snapshot) {
        var lyrics = snapshot.lyrics;
        var lines = lyrics && Array.isArray(lyrics.lines) ? lyrics.lines : [];
        if (lines.length === 0) {
            state.lyricSignature = '';
            state.lyricElements = [];
            state.lastLyricActive = -2;
            els.lyrics.textContent = '';
            els.lyricsSection.hidden = true;
            return;
        }
        var first = lines[0] ? (lines[0].fullText || '') : '';
        var last = lines[lines.length - 1] ? (lines[lines.length - 1].fullText || '') : '';
        var signature = String(snapshot.trackKey || '') + '|' + lines.length + '|' + first + '|' + last;
        if (signature !== state.lyricSignature) {
            state.lyricSignature = signature;
            state.lastLyricActive = -2;
            while (els.lyrics.firstChild) {
                els.lyrics.removeChild(els.lyrics.firstChild);
            }
            state.lyricElements = lines.map(function (line) {
                var row = document.createElement('div');
                row.className = 'lyric-line';
                row.hidden = true;
                var main = document.createElement('span');
                main.textContent = typeof line.fullText === 'string' ? line.fullText : '';
                row.appendChild(main);
                if (typeof line.translation === 'string' && line.translation.length > 0) {
                    var translation = document.createElement('span');
                    translation.className = 'lyric-translation';
                    translation.textContent = line.translation;
                    row.appendChild(translation);
                }
                els.lyrics.appendChild(row);
                return row;
            });
        }
        els.lyricsSection.hidden = false;
    }

    function updateLyricHighlight() {
        var snapshot = state.snapshot;
        var lines = snapshot && snapshot.lyrics && Array.isArray(snapshot.lyrics.lines) ? snapshot.lyrics.lines : [];
        if (lines.length === 0 || state.lyricElements.length !== lines.length) {
            return;
        }
        var offsetSec = (Number(snapshot.lyricOffsetMs) || 0) / 1000;
        var time = displayTime() - offsetSec;
        var active = -1;
        for (var i = 0; i < lines.length; i += 1) {
            var start = Number(lines[i].startTime);
            if (isFinite(start) && time >= start) {
                active = i;
            } else if (isFinite(start)) {
                break;
            }
        }
        if (active === state.lastLyricActive) {
            return;
        }
        state.lastLyricActive = active;
        for (var j = 0; j < state.lyricElements.length; j += 1) {
            var near = active < 0 ? j <= 1 : Math.abs(j - active) <= 2;
            var el = state.lyricElements[j];
            el.hidden = !near;
            el.className = 'lyric-line' + (j === active ? ' is-current' : (near ? ' is-near' : ''));
        }
    }

    function renderQueue(snapshot) {
        var queue = state.queue;
        var controlsDisabled = Boolean(snapshot.controlsDisabled);
        var currentKey = snapshot.queuePlayingKey || snapshot.trackKey || null;
        var signature = (controlsDisabled ? '1' : '0') + '|' + (currentKey === null ? '' : String(currentKey)) + '|';
        for (var i = 0; i < queue.length; i += 1) {
            var item = queue[i];
            signature += String(item && item.key) + '\u001f' + String(item && item.title) + '\u001f'
                + String(item && item.artist) + '\u001f' + String(item && item.tag) + '\u001e';
        }
        if (signature !== state.queueSignature) {
            state.queueSignature = signature;
            while (els.queueList.firstChild) {
                els.queueList.removeChild(els.queueList.firstChild);
            }
            for (var index = 0; index < queue.length; index += 1) {
                els.queueList.appendChild(createQueueRow(queue[index], index, currentKey, controlsDisabled));
            }
        }
        setText(els.queueSummary, '播放队列（' + queue.length + '）');
        els.queueEmpty.hidden = queue.length > 0;
        els.queueList.hidden = queue.length === 0;
    }

    function createQueueRow(item, index, currentKey, controlsDisabled) {
        var key = item && typeof item.key === 'string' ? item.key : '';
        var title = item && typeof item.title === 'string' ? item.title : '';
        var artist = item && typeof item.artist === 'string' ? item.artist : '';
        var tag = item && typeof item.tag === 'string' ? item.tag : '';
        var row = document.createElement('div');
        row.className = 'queue-row' + (currentKey !== null && key === currentKey ? ' is-current' : '');

        var main = document.createElement('button');
        main.type = 'button';
        main.className = 'queue-main';
        main.disabled = controlsDisabled;
        main.setAttribute('aria-label', '播放 ' + (title || '未知歌曲'));
        var titleEl = document.createElement('span');
        titleEl.className = 'queue-title';
        titleEl.textContent = (title || '未知歌曲') + (tag ? ' · ' + tag : '');
        var artistEl = document.createElement('span');
        artistEl.className = 'queue-artist';
        artistEl.textContent = artist || '';
        main.appendChild(titleEl);
        main.appendChild(artistEl);
        main.addEventListener('click', function () {
            sendCommand({ type: 'queue-play', key: key, index: index });
        });
        row.appendChild(main);

        var actions = document.createElement('div');
        actions.className = 'queue-actions';
        actions.appendChild(createQueueAction('下首', '下一首播放', function () {
            sendCommand({ type: 'queue-play-next', key: key, index: index });
        }, controlsDisabled));
        actions.appendChild(createQueueAction('到底', '移到底部', function () {
            sendCommand({ type: 'queue-move-to-end', key: key, index: index });
        }, controlsDisabled));
        actions.appendChild(createQueueAction('移除', '从队列移除', function () {
            sendCommand({ type: 'queue-remove', key: key, index: index });
        }, controlsDisabled));
        row.appendChild(actions);
        return row;
    }

    function createQueueAction(label, ariaLabel, onClick, disabled) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'queue-action';
        button.textContent = label;
        button.setAttribute('aria-label', ariaLabel);
        button.disabled = Boolean(disabled);
        button.addEventListener('click', onClick);
        return button;
    }

    function render() {
        var snapshot = state.snapshot;
        if (!snapshot) {
            return;
        }
        var controlsDisabled = Boolean(snapshot.controlsDisabled);
        var hasTrack = Boolean(snapshot.hasTrack);
        setText(els.title, hasTrack ? (snapshot.title || '未知歌曲') : '未在播放');
        setText(els.artist, hasTrack ? (snapshot.artist || '') : '请用电脑端播放歌曲');
        renderCover(hasTrack && typeof snapshot.coverUrl === 'string' && snapshot.coverUrl ? snapshot.coverUrl : null);
        els.cover.alt = hasTrack ? ((snapshot.title || '') + ' 封面') : '歌曲封面';

        var liked = Boolean(snapshot.isLiked);
        els.likeBtn.setAttribute('aria-pressed', liked ? 'true' : 'false');
        els.likeBtn.setAttribute('aria-label', liked ? '取消喜欢' : '喜欢');
        els.likeBtn.disabled = !hasTrack || controlsDisabled || snapshot.canLike !== true;

        var duration = durationOf(snapshot);
        els.seek.max = String(duration > 0 ? duration : 0);
        els.seek.disabled = !hasTrack || controlsDisabled || duration <= 0;
        if (!state.seeking && Date.now() >= state.seekLockUntil) {
            var value = String(Math.floor(displayTime()));
            if (els.seek.value !== value) {
                els.seek.value = value;
            }
        }

        els.prevBtn.disabled = !hasTrack || controlsDisabled || !snapshot.canGoPrevious;
        els.nextBtn.disabled = !hasTrack || controlsDisabled || !snapshot.canGoNext;
        els.playBtn.disabled = !hasTrack || controlsDisabled;
        var playing = isPlaying(snapshot);
        els.playIcon.hidden = playing;
        els.pauseIcon.hidden = !playing;
        els.playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
        els.loopBtn.disabled = !hasTrack || controlsDisabled;
        setText(els.loopBtn, '循环：' + (PLAY_MODE_LABELS[snapshot.playMode] || '未知'));

        renderLyrics(snapshot);
        renderQueue(snapshot);
    }

    function updateTick() {
        var snapshot = state.snapshot;
        if (!snapshot) {
            return;
        }
        var duration = durationOf(snapshot);
        var time;
        if (state.seeking) {
            time = Number(els.seek.value);
        } else {
            time = displayTime();
        }
        if (!state.seeking && Date.now() >= state.seekLockUntil && !els.seek.disabled) {
            var sliderValue = String(Math.floor(time));
            if (els.seek.value !== sliderValue) {
                els.seek.value = sliderValue;
            }
        }
        setText(els.timeCurrent, formatTime(time));
        setText(els.timeTotal, formatTime(duration));
        updateLyricHighlight();
    }

    function bindEvents() {
        els.cover.addEventListener('load', function () {
            if (!els.cover.hidden) {
                els.coverFallback.hidden = true;
            }
        });
        els.cover.addEventListener('error', function () {
            els.cover.hidden = true;
            els.coverFallback.hidden = false;
        });

        els.likeBtn.addEventListener('click', function () {
            sendCommand({ type: 'toggle-like' });
        });
        els.playBtn.addEventListener('click', function () {
            sendCommand({ type: 'play-pause' });
        });
        els.prevBtn.addEventListener('click', function () {
            sendCommand({ type: 'previous' });
        });
        els.nextBtn.addEventListener('click', function () {
            sendCommand({ type: 'next' });
        });
        els.loopBtn.addEventListener('click', function () {
            sendCommand({ type: 'cycle-loop-mode' });
        });
        els.refreshBtn.addEventListener('click', refreshConnection);

        els.seek.addEventListener('input', function () {
            if (els.seek.disabled) {
                return;
            }
            state.seeking = true;
            setText(els.timeCurrent, formatTime(Number(els.seek.value)));
        });
        els.seek.addEventListener('change', function () {
            var snapshot = state.snapshot;
            if (els.seek.disabled || !snapshot) {
                state.seeking = false;
                return;
            }
            var target = clamp(Number(els.seek.value), 0, durationOf(snapshot));
            state.seeking = false;
            state.seekTarget = target;
            state.seekLockUntil = Date.now() + SAVE_LOCK_MS;
            els.seek.value = String(Math.floor(target));
            setText(els.timeCurrent, formatTime(target));
            sendCommand({ type: 'seek', time: target });
        });
        document.addEventListener('visibilitychange', function () {
            if (document.hidden || !state.token || state.invalidated) {
                return;
            }
            if (!state.sseActive && !state.pollTimer && !state.reconnectTimer) {
                fetchSnapshot();
                scheduleReconnect();
            }
        });
    }

    function boot() {
        bindEvents();
        state.token = parseToken();
        if (!state.token) {
            els.connection.hidden = true;
            els.notice.textContent = '请用手机扫描电脑端设置里的二维码打开本页';
            els.notice.hidden = false;
            els.player.hidden = true;
            return;
        }
        state.tickTimer = setInterval(updateTick, TICK_MS);
        fetchSnapshot().then(function () {
            if (!state.invalidated) {
                connectEvents();
            }
        });
    }

    boot();
})();
