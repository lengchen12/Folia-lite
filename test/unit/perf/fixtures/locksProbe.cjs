'use strict';

// test/unit/perf/fixtures/locksProbe.cjs
// Runs in its own node process: installs the perf guard's module locks (dev/perf/app/locks.cjs)
// and reports what they do. It has to be a separate process because the locks patch node's own
// modules in place and must not touch the vitest worker.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installLocks } = require('../../../../dev/perf/app/locks.cjs');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-locks-'));
const inside = path.join(profile, 'inside.txt');
const outside = path.join(os.tmpdir(), `folia-locks-outside-${process.pid}.txt`);
const notes = [];
const say = (kind, data) => notes.push({ kind, ...data });

const helpers = installLocks({ profile, say });
const result = {};

// Files: writes inside the run's folder are allowed; anything outside is refused before touching disk.
fs.writeFileSync(inside, 'ok');
result.insideWritten = fs.readFileSync(inside, 'utf8') === 'ok';
result.isInsideProfile = { self: helpers.isInsideProfile(profile), child: helpers.isInsideProfile(inside) };
result.isInsideOutside = helpers.isInsideProfile(outside);
try {
    fs.writeFileSync(outside, 'no');
    result.outsideWrite = 'allowed';
} catch (error) {
    result.outsideWrite = { code: error.code, message: error.message };
}
result.outsideExists = fs.existsSync(outside);

try {
    fs.openSync(outside, 'w');
    result.outsideOpen = 'allowed';
} catch (error) {
    result.outsideOpen = error.code;
}

// Child processes: none. spawnSync reports the refusal; execSync throws it; spawn gives a dead child.
const childProcess = require('node:child_process');
const sync = childProcess.spawnSync(process.execPath, ['-v']);
result.spawnSync = { status: sync.status, error: sync.error?.code, errorPath: sync.error?.path };
try {
    childProcess.execSync(process.execPath + ' -v');
    result.execSync = 'allowed';
} catch (error) {
    result.execSync = error.code;
}
const child = childProcess.spawn(process.execPath, ['-v']);
result.spawnEvents = new Promise((resolve) => {
    const seen = [];
    child.on('error', error => seen.push('error:' + error.code));
    child.on('exit', code => {
        seen.push('exit:' + code);
        resolve(seen);
    });
});

// The network: loopback is allowed, everything else is refused.
result.isLoopback = {
    localhost: helpers.isLoopback('localhost'),
    v6: helpers.isLoopback('::1'),
    v4: helpers.isLoopback('127.0.0.1'),
    name: helpers.isLoopback('example.com'),
    any: helpers.isLoopback('0.0.0.0'),
};

const dns = require('node:dns');
result.dns = new Promise((resolve) => {
    dns.lookup('example.com', (error) => resolve(error?.code ?? 'allowed'));
});

const net = require('node:net');
result.socket = new Promise((resolve) => {
    const socket = net.connect({ host: 'example.com', port: 443 });
    socket.on('error', error => resolve(error.code));
    socket.on('connect', () => {
        socket.destroy();
        resolve('allowed');
    });
});

// Servers listen on loopback only: asking for every address binds 127.0.0.1 instead.
result.server = new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '0.0.0.0', () => {
        const address = server.address().address;
        server.close(() => resolve(address));
    });
});

Promise.all([result.spawnEvents, result.dns, result.socket, result.server]).then(([spawnEvents, dns, socket, serverAddress]) => {
    result.spawnEvents = spawnEvents;
    result.dns = dns;
    result.socket = socket;
    result.serverAddress = serverAddress;
    result.notes = notes.map(note => note.kind);
    result.say = notes;
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* best effort */ }
    process.stdout.write('LOCKSPROBE ' + JSON.stringify(result) + '\n');
    process.exit(0);
});
