'use strict';

// 上一次运行留下的 mpv 进程：F5 / 崩溃重建主进程时，Electron 走了，mpv 还活着并且可能仍然
// 独占着声卡。它的空闲退出是 45 s（mpvSession.cjs 的 idleExitMs），新会话第一首诗正好撞上
// 「设备被占用」——表现是静默几秒才出声。这里在启动时把上次记下的那个 pid 收掉。
//
// 只认自己写下的 pid，并且要求 tasklist 确认镜像名就是 mpv.exe：pid 会被系统复用，光凭
// 一个数字就去 kill 别人的进程是不允许的。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MPV_IMAGE = 'mpv.exe';
const PID_FILE = 'mpv.pid.json';

const createMpvPidStore = ({
    getDir,
    platform = process.platform,
    runTasklist = args => execFileSync('tasklist', args, { encoding: 'utf8', windowsHide: true }),
    killPid = pid => process.kill(pid),
    logInfo = () => {},
    logWarn = () => {},
} = {}) => {
    if (typeof getDir !== 'function') throw new TypeError('mpv pid store needs getDir');
    const pidPath = () => path.join(getDir(), PID_FILE);

    const clear = () => {
        try {
            fs.rmSync(pidPath(), { force: true });
        } catch (error) {
            logWarn('[HiFi] could not clear the mpv pid file', error);
        }
    };

    const record = pid => {
        if (!Number.isSafeInteger(pid) || pid <= 0) return;
        try {
            fs.mkdirSync(getDir(), { recursive: true });
            fs.writeFileSync(pidPath(), JSON.stringify({ pid, at: Date.now() }), 'utf8');
        } catch (error) {
            logWarn('[HiFi] could not record the mpv pid', error);
        }
    };

    const reap = () => {
        if (platform !== 'win32') return null;
        let pid;
        try {
            pid = Number(JSON.parse(fs.readFileSync(pidPath(), 'utf8')).pid);
        } catch {
            return null;
        }
        if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) {
            clear();
            return null;
        }
        let image;
        try {
            image = String(runTasklist(['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']));
        } catch (error) {
            logWarn('[HiFi] could not look up the recorded mpv pid', error);
            clear();
            return null;
        }
        if (!image.toLowerCase().includes(MPV_IMAGE)) {
            // 进程已经不在了（或 pid 被别人复用）：别动它，清掉记录就行。
            if (!image.trim() || !/\d/.test(image)) clear();
            return null;
        }
        try {
            killPid(pid);
            logInfo(`[HiFi] stopped the mpv process left over from the last run (pid ${pid})`);
        } catch (error) {
            logWarn('[HiFi] could not stop the leftover mpv process', error);
        }
        clear();
        return pid;
    };

    return { record, clear, reap };
};

module.exports = { createMpvPidStore, MPV_IMAGE, PID_FILE };
