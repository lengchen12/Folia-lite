/*
 * 「ao-reload 到底算不算重建」——直接问 mpv。
 * 起一个真 mpv（独占 wasapi），用 --log-file 收集 AO debug 日志，走 load → seek → ao-reload，
 * 看 AO 是否 Destroy/Reinit、audio-out-params 是否先消失再出现。
 * 用法：node dev/perf/app/probe-ao-reload.cjs "<音频文件>" [reload-after-seek]
 */
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');

const MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';
const file = process.argv[2];
if (!file || !fs.existsSync(file)) throw new Error('需要音频文件路径');
const stamp = Date.now();
const pipe = `\\\\.\\pipe\\folia-ao-probe-${process.pid}-${stamp}`;
const OUT_DIR = path.join(path.resolve(__dirname, '../../..'), 'data', 'artifacts', 'ao-logs');
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
const logFile = path.join(OUT_DIR, `ao-reload-${stamp}.log`);
const eventsFile = path.join(OUT_DIR, `ao-reload-${stamp}.events.json`);

const args = [
    '--no-config',
    '--no-video',
    '--idle=yes',
    '--ao=wasapi',
    '--audio-exclusive=yes',
    '--volume=100',
    '--mute=yes',
    '--msg-level=all=info,ao=debug',
    `--log-file=${logFile}`,
    `--input-ipc-server=${pipe}`,
];

const child = spawn(MPV, args, { windowsHide: true });
const marks = [];
const events = [];
const mark = label => marks.push({ at: Date.now(), label });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const connect = () => new Promise((resolve, reject) => {
    const socket = net.connect(pipe);
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
});

const main = async () => {
    let socket = null;
    for (let attempt = 0; attempt < 60 && !socket; attempt += 1) {
        try {
            socket = await connect();
        } catch {
            await sleep(100);
        }
    }
    if (!socket) throw new Error('连不上 mpv 的 IPC 管道');
    let buffer = '';
    socket.on('data', chunk => {
        buffer += String(chunk);
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, index);
            buffer = buffer.slice(index + 1);
            try {
                const message = JSON.parse(line);
                if (message.event) events.push({ at: Date.now(), ...message });
            } catch { /* 不是 JSON 的行是 mpv 的普通日志，跳过 */ }
        }
    });
    const send = command => socket.write(JSON.stringify({ command }) + '\n');
    send(['observe_property', 1, 'audio-out-params']);
    send(['observe_property', 2, 'audio-params']);
    send(['observe_property', 3, 'audio-ao']);

    mark('loadfile');
    send(['loadfile', file, 'replace']);
    await sleep(2500);
    mark('seek');
    send(['seek', 12, 'absolute']);
    const mode = process.argv[3] ?? 'seek-only';
    if (mode === 'reload-after-seek') {
        // 关键对照：seek 之后立刻重建输出（不退回共享），看能不能保住独占。
        await sleep(80);
        mark('ao-reload');
        send(['ao-reload']);
        await sleep(4000);
        mark('quit');
        send(['quit']);
    } else {
        await sleep(2500);
        mark('ao-reload');
        send(['ao-reload']);
        await sleep(3500);
        mark('quit');
        send(['quit']);
    }
    await sleep(800);
    try {
        socket.destroy();
    } catch { /* socket 可能已经没了，destroy 失败无所谓 */ }

    const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean);
    const interesting = /(Destroy|Reinit|wasapi|AO|audio-out-params|audio-ao|ao-reload|exclusive|Under-run|Device delay|Uninit)/i;
    const relevant = lines.filter(line => interesting.test(line));
    fs.writeFileSync(eventsFile, JSON.stringify({ marks, events }, null, 2), 'utf8');
    const base = marks[0].at;
    console.log(`marks: ${marks.map(item => `${item.label}@+${item.at - base}ms`).join(' -> ')}`);
    console.log(`log: ${logFile} (${lines.length} lines, ${relevant.length} relevant)`);
    console.log(`events: ${eventsFile} (${events.length})`);
    for (const line of relevant.slice(0, 80)) console.log(line.slice(0, 200));
};

main()
    .catch(error => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => {
        try {
            child.kill();
        } catch { /* 进程可能已经退出，kill 失败无所谓 */ }
    });
