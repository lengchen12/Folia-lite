'use strict';

const path = require('path');
const {
    PLATFORM_PACKAGE,
    RUNTIME_DIR_ENV,
    SHELL_DIR_ENV,
    SHELL_PACKAGE,
    ensureSherpaShell,
    readPackageVersion,
} = require('../components/sherpaShell.cjs');

// electron/analysis/sherpaNode.cjs
// Loads sherpa-onnx-node from the component copy beside its platform package first
// (<userData>/components/sherpa/node_modules), then the plain npm dependency (a dev checkout).
//
// The shell ships with the app but the ~23 MB platform package does not - it comes from the
// components page. The shell is copied in from the app's own copy when it is missing or its version
// moved on (an upgrade); a shell/platform version pair that does not match is refused rather than
// handed to the addon.

const loadSherpa = () => {
    const runtimeDir = process.env[RUNTIME_DIR_ENV];
    if (runtimeDir) {
        const platformDir = path.join(runtimeDir, PLATFORM_PACKAGE);
        if (readPackageVersion(platformDir)) {
            const shellSourceDir = process.env[SHELL_DIR_ENV];
            if (shellSourceDir) ensureSherpaShell({ runtimeDir, shellSourceDir });
            const shellDir = path.join(runtimeDir, SHELL_PACKAGE);
            const shellVersion = readPackageVersion(shellDir);
            if (!shellVersion) {
                throw new Error(`the sherpa shell is missing in ${runtimeDir}; reinstall the speech runtime component`);
            }
            const platformVersion = readPackageVersion(platformDir);
            if (shellVersion !== platformVersion) {
                throw new Error(`sherpa runtime version mismatch: shell ${shellVersion}, platform ${platformVersion}`);
            }
            return require(shellDir);
        }
    }
    return require('sherpa-onnx-node');
};

module.exports = { loadSherpa };
