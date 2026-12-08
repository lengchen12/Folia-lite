'use strict';

const { spawn } = require('child_process');

// Windows 上独占输出端点在初始化时报 AUDCLNT_E_ENDPOINT_CREATE_FAILED：端点客户端根本建不出来，
// 而不是「被别的程序占着」（那是 AUDCLNT_E_DEVICE_IN_USE）。这时音频服务和端点构建器往往已经进了坏状态，
// 把这两项服务重启一遍能把端点重挂回来，不用重启系统。这台机器 2026-11-18 遇到过：Folia 内外都一样失败。
const AUDIO_SERVICES = Object.freeze(['Audiosrv', 'AudioEndpointBuilder']);
const DEFAULT_TIMEOUT_MS = 90000;
// 服务控制需要管理员：外层 PowerShell 自己不提权，用 Start-Process -Verb RunAs 让系统弹一次 UAC。
const RESTART_SCRIPT = '$ErrorActionPreference = \'Stop\'; Start-Process -FilePath \'cmd.exe\' '
    + '-ArgumentList \'/c\',\'net stop Audiosrv /y && net start Audiosrv && net start AudioEndpointBuilder\' '
    + '-Verb RunAs -Wait -WindowStyle Hidden';
// 用户在 UAC 上点了「否」：PowerShell 会把异常写进 stderr。
// 只有「用户在上 UAC 上点了否」才算取消；'Access is denied' 这类是失败，要分开报。
const CANCELLED_PATTERN = /the operation was canceled|canceled by the user|operation cancelled|用户取消|已取消/i;
const MAX_DETAIL_CHARS = 300;

const finishDetail = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_DETAIL_CHARS);

/**
 * 重启 Windows 音频服务。返回 { ok, reason: 'ok' | 'unsupported' | 'cancelled' | 'failed' | 'timeout', detail }。
 * 只做这一件事，不碰播放引擎：调用方负责重启后重新载入。
 */
const restartAudioServices = ({ platform = process.platform, spawnFn = spawn, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
    if (platform !== 'win32') {
        return Promise.resolve({ ok: false, reason: 'unsupported', detail: '' });
    }
    return new Promise((resolve) => {
        let settled = false;
        let output = '';
        let child = null;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
        };
        const timer = setTimeout(() => {
            try { child?.kill(); } catch { /* 已经退出 */ }
            finish({ ok: false, reason: 'timeout', detail: '' });
        }, timeoutMs);
        try {
            child = spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', RESTART_SCRIPT], { windowsHide: true });
        } catch (error) {
            finish({ ok: false, reason: 'failed', detail: finishDetail(error?.message) });
            return;
        }
        const collect = (chunk) => {
            output += chunk.toString('utf8');
            if (output.length > 4000) output = output.slice(-4000);
        };
        child.stdout?.on('data', collect);
        child.stderr?.on('data', collect);
        child.once('error', (error) => finish({ ok: false, reason: 'failed', detail: finishDetail(error?.message) }));
        child.once('close', (code) => {
            const detail = finishDetail(output);
            if (code === 0) finish({ ok: true, reason: 'ok', detail });
            else if (CANCELLED_PATTERN.test(detail)) finish({ ok: false, reason: 'cancelled', detail });
            else finish({ ok: false, reason: 'failed', detail });
        });
    });
};

module.exports = {
    AUDIO_SERVICES,
    restartAudioServices,
};
