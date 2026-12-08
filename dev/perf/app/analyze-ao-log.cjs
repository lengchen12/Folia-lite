// 分析 ao-reload verbose 日志：AO 生命周期事件时间线 + under-run 分布。
const fs = require('fs');
const path = require('path');

const dir = path.join(path.resolve(__dirname, '../../..'), 'data', 'artifacts', 'ao-logs');
const log = process.argv[2]
    ? path.resolve(process.argv[2])
    : fs.readdirSync(dir)
        .filter(name => /^ao-reload-\d+\.log$/.test(name))
        .map(name => ({ name, at: fs.statSync(path.join(dir, name)).mtimeMs }))
        .sort((a, b) => b.at - a.at)[0]?.name;
if (!log) throw new Error('找不到 neovim 日志');
const file = path.isAbsolute(log) ? log : path.join(dir, log);
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
const stamp = line => {
    const match = /^\[\s*([\d.]+)\]/.exec(line);
    return match ? Number(match[1]) : null;
};

const underruns = [];
const lifecycle = [];
for (const line of lines) {
    const at = stamp(line);
    if (at === null) continue;
    if (/Under-run/.test(line)) {
        const delay = /Device delay:\s*(-?[\d.e+-]+)/.exec(line);
        underruns.push({ at, delay: delay ? Number(delay[1]) : null });
    }
    if (/(Uninit wasapi done|Uninit wasapi|Entering dispatch loop|IAudioClient::Initialize$|accepted as|Accepted as|audio-exclusive|Run command: ao-reload|Run command: seek|Trying buffer duration)/i.test(line)) {
        lifecycle.push({ at, text: line.replace(/^\[[^\]]+\]/, '').trim().slice(0, 120) });
    }
}

const windows = [];
let previous = null;
for (const item of lifecycle) {
    if (previous && item.at > previous.at) {
        const gap = underruns.filter(u => u.at >= previous.at && u.at < item.at);
        windows.push({ from: previous.at, to: item.at, mark: previous.text, underruns: gap.length, worstDelay: gap.length ? Math.min(...gap.map(u => u.delay ?? 0)) : 0 });
    }
    previous = item;
}
// 最后一段到日志结束
const lastAt = lines.map(stamp).filter(v => v !== null).pop();
if (previous && lastAt && lastAt > previous.at) {
    const gap = underruns.filter(u => u.at >= previous.at && u.at <= lastAt);
    windows.push({ from: previous.at, to: lastAt, mark: previous.text, underruns: gap.length, worstDelay: gap.length ? Math.min(...gap.map(u => u.delay ?? 0)) : 0 });
}

console.log(`log: ${path.basename(file)}  lines=${lines.length}  underruns=${underruns.length}`);
console.log('\n== AO 生命周期 ==');
for (const item of lifecycle) console.log(`+${item.at.toFixed(3)}s  ${item.text}`);
console.log('\n== under-run 按生命周期分段 ==');
for (const window of windows) {
    if (!window.underruns && !/ao-reload|seek|Uninit/i.test(window.mark)) continue;
    console.log(`+${window.from.toFixed(3)}s → +${window.to.toFixed(3)}s  underruns=${window.underruns}  worst=${window.worstDelay}ns  after: ${window.mark}`);
}
const reload = lifecycle.find(item => /ao-reload/.test(item.text));
if (reload) {
    const before = underruns.filter(u => u.at < reload.at).length;
    const after = underruns.filter(u => u.at > reload.at).length;
    const afterFirst = underruns.filter(u => u.at > reload.at).slice(0, 5);
    console.log(`\nao-reload @+${reload.at.toFixed(3)}s: underruns before=${before} after=${after}`);
    if (afterFirst.length) console.log(`after first under-runs: ${afterFirst.map(u => `+${u.at.toFixed(2)}s`).join(', ')}`);
}
