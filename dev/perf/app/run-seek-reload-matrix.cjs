/*
 * 「seek 之后立刻 ao-reload」跨参数压测：每种采样率 / 位深各跑 3 次，
 * 量三件事：seek 到 AO 重新进入 dispatch loop 的断口、重建前的 under-run 条数、重建后的 under-run 条数。
 * 用法：node dev/perf/app/run-seek-reload-matrix.cjs
 */
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');

const MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';
const OUT = path.join(__dirname, 'seek-reload-matrix.json');
const REPEATS = Number(process.env.REPEATS ?? 3);
const FILES = [
    { label: 'flac 44.1/16', file: 'D:\\音乐\\歌曲\\Beyond\\Beyond - 曾是拥有.flac' },
    { label: 'flac 44.1/24', file: 'D:\\音乐\\歌曲\\Beyond\\Beyond - 大地.flac' },
    { label: 'flac 48/16', file: 'D:\\音乐\\歌曲\\Bertie Higgins\\Bertie Higgins - Casablanca.flac' },
    { label: 'flac 48/24', file: 'D:\\音乐\\歌曲\\DNF原声精选专辑\\天空之海-浅海 (TheMiddle Ocean) - Neople、DNF 地下城与勇士 - hires.flac' },
    { label: 'flac 96/24', file: 'D:\\音乐\\歌曲\\日语\\GARNiDELiA - 極楽浄土.flac' },
    { label: 'flac 192/24', file: 'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 海阔天空.flac' },
    { label: 'ape 44.1/16', file: 'D:\\音乐\\歌曲\\许冠杰\\许冠杰 - 沧海一声笑.ape' },
];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const stampOf = line => {
    const match = /^\[\s*([\d.]+)\]/.exec(line);
    return match ? Number(match[1]) : null;
};

const once = async ({ label, file }) => {
    if (!fs.existsSync(file)) return { label, skip: true };
    const id = `${process.pid}-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    const pipe = `\\\\.\\pipe\\folia-sr-${id}`;
    const logFile = path.join(__dirname, `seek-reload-${id}.log`);
    const child = spawn(MPV, [
        '--no-config', '--no-video', '--idle=yes',
        '--ao=wasapi', '--audio-exclusive=yes', '--volume=100', '--mute=yes',
        '--msg-level=all=info,ao=debug', `--log-file=${logFile}`, `--input-ipc-server=${pipe}`,
    ], { windowsHide: true });

    const socket = await (async () => {
        for (let attempt = 0; attempt < 80; attempt += 1) {
            try {
                return await new Promise((resolve, reject) => {
                    const candidate = net.connect(pipe);
                    candidate.once('connect', () => resolve(candidate));
                    candidate.once('error', reject);
                });
            } catch {
                await sleep(75);
            }
        }
        throw new Error('connect timeout');
    })();
    const send = command => socket.write(JSON.stringify({ command }) + '\n');
    send(['loadfile', file, 'replace']);
    await sleep(1800);
    const seekAt = Date.now();
    send(['seek', 12, 'absolute']);
    await sleep(80);
    const reloadAt = Date.now();
    send(['ao-reload']);
    await sleep(3200);
    send(['quit']);
    await sleep(600);
    try {
        socket.destroy();
    } catch { /* socket 可能已经没了，destroy 失败无所谓 */ }
    try {
        child.kill();
    } catch { /* 进程可能已经退出，kill 失败无所谓 */ }

    const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean);
    const findAt = pattern => {
        const hit = lines.find(line => pattern.test(line));
        return hit ? stampOf(hit) : null;
    };
    const seekLogAt = findAt(/Run command: seek,/);
    const reloadLogAt = findAt(/Run command: ao-reload/);
    const uninitAt = findAt(/Uninit wasapi$/);
    const dispatchAt = lines
        .filter(line => /Entering dispatch loop/.test(line))
        .map(stampOf)
        .filter(value => value !== null && value > (reloadLogAt ?? 0))
        .sort((left, right) => left - right)[0] ?? null;
    const underrunsAt = at => lines
        .filter(line => /Under-run/.test(line))
        .map(stampOf)
        .filter(value => value !== null && at !== null && value >= at);
    const before = reloadLogAt === null ? [] : underrunsAt(seekLogAt).filter(value => value <= reloadLogAt);
    const after = reloadLogAt === null ? [] : underrunsAt(reloadLogAt);
    const result = {
        label,
        file,
        seekToReloadMs: reloadLogAt !== null && seekLogAt !== null ? Math.round((reloadLogAt - seekLogAt) * 1000) : null,
        aoDownMs: dispatchAt !== null && uninitAt !== null ? Math.round((dispatchAt - uninitAt) * 1000) : null,
        seekToReadyMs: dispatchAt !== null && seekLogAt !== null ? Math.round((dispatchAt - seekLogAt) * 1000) : null,
        underrunsBefore: before.length,
        underrunsAfter: after.length,
        wallSeekToReload: reloadAt - seekAt,
    };
    fs.unlinkSync(logFile);
    return result;
};

const main = async () => {
    const rows = [];
    for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
        for (const sample of FILES) {
            try {
                const row = await once(sample);
                rows.push({ ...row, repeat });
                console.log(`${row.label} #${repeat}  seek→reload=${row.seekToReloadMs ?? 'n/a'}ms  AO down=${row.aoDownMs ?? 'n/a'}ms  seek→ready=${row.seekToReadyMs ?? 'n/a'}ms  underruns ${row.underrunsBefore}→${row.underrunsAfter}`);
            } catch (error) {
                console.log(`${sample.label} #${repeat}  failed: ${error.message}`);
            }
        }
    }
    fs.writeFileSync(OUT, JSON.stringify(rows, null, 2), 'utf8');
    console.log(`\n写盘：${OUT}`);
};

void main();
