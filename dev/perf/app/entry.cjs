'use strict';

// dev/perf/app/entry.cjs
// The script dev/perf/app/launch.mjs starts Electron with. It puts the guard in place
// (dev/perf/app/guard.cjs) and only then loads the app's own main script, electron/main.cjs. The
// order is the point: main.cjs can never run without the guard, because this file is the only
// thing that loads it, and it ends the process instead when the guard could not be put in place.

let guard;
try {
    guard = require('./guard.cjs');
} catch (error) {
    try {
        require('node:fs').writeSync(1, `[perf-app] ${JSON.stringify({ kind: 'abort', t: Date.now(), reason: `the guard could not be put in place: ${String(error?.stack ?? error).slice(0, 600)}` })}\n`);
    } catch {
        // Nothing to write to.
    }
    process.exit(97);
}

guard.say('main-script-started');

// The packaged app serves its built page from http://localhost:3000 with the app's own local
// static server (electron/localAppServer.cjs), started by main.cjs only when app.isPackaged.
// This harness starts electron/main.cjs through the Electron entry script (app.isPackaged is
// false), so start the same server here, in the main process, before the app loads its page.
try {
    const path = require('node:path');
    const root = path.join(__dirname, '..', '..', '..');
    const electronDir = path.join(root, 'electron');
    const { createLocalAppServer } = require(path.join(electronDir, 'localAppServer.cjs'));
    const { APP_PORT, APP_BIND_HOST } = require(path.join(electronDir, 'appOrigin.cjs'));
    const appServer = createLocalAppServer({
        distDir: path.join(root, 'dist'),
        port: APP_PORT,
        host: APP_BIND_HOST,
    });
    appServer.start().catch((error) => {
        guard.say('abort', { reason: `the local app server could not start: ${String(error?.message ?? error).slice(0, 300)}` });
        process.exit(96);
    });
} catch (error) {
    guard.say('abort', { reason: `the local app server could not be put in place: ${String(error?.message ?? error).slice(0, 300)}` });
    process.exit(96);
}

const began = performance.now();
require(guard.MAIN_SCRIPT);
guard.say('main-script-evaluated', {
    ms: Number((performance.now() - began).toFixed(1)),
    // The slowest of the require() calls written in main.cjs itself.
    requires: [...guard.requireTimes].sort((left, right) => right.ms - left.ms).slice(0, 12),
});
