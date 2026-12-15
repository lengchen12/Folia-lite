// dev/perf/app/args.mjs
// The command line of run.mjs, on its own so that the unit tests can call it without starting a run.

/** `--name value`, `--name` booleans, repeatable `--set-setting key=value`; camelCase keys. */
export const parseArgs = (argv) => {
    const args = {};
    for (let index = 0; index < argv.length; index += 1) {
        const name = argv[index];
        if (!name.startsWith('--')) {
            throw new Error(`unexpected argument "${name}"`);
        }
        const key = name.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        if (['baseline', 'trial', 'truth', 'recorder', 'plan', 'noBuild', 'quick', 'allowDisturbed'].includes(key)) {
            args[key] = true;
        } else if (key === 'setSetting') {
            const value = argv[index + 1];
            if (value === undefined || value.startsWith('--')) {
                throw new Error('--set-setting needs key=value');
            }
            (args.setSetting ??= []).push(value);
            index += 1;
        } else if (key === 'check') {
            const next = argv[index + 1];
            if (next === undefined || next.startsWith('--')) {
                args.check = true;
            } else {
                args.check = next;
                index += 1;
            }
        } else {
            args[key] = argv[index + 1];
            index += 1;
        }
    }
    return args;
};

/** `--set-setting key=value` (repeatable) into one object of strings for localStorage. */
export const parseSettings = (pairs) => {
    const settings = {};
    for (const pair of pairs ?? []) {
        const at = String(pair).indexOf('=');
        if (at <= 0) {
            throw new Error(`--set-setting needs key=value, not "${pair}"`);
        }
        settings[String(pair).slice(0, at)] = String(pair).slice(at + 1);
    }
    return settings;
};
