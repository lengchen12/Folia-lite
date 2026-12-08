// electron/dataVersion.cjs
// 用户数据目录的版本闸门：写进 `<数据根>/config.json`（electron-store）的 DATA_VERSION。
//
// 契约（docs/plans/release-contract.md 的 I4 / D4）：
//   - 版本只升不降：新程序打开旧数据 → 依次跑 migrations；旧程序打开新数据 → 直接退出，
//     不许「读一半写一半」。
//   - 每个迁移幂等：只看 DATA_VERSION 决定跑不跑，失败就整体中止，不把 DATA_VERSION 写脏。
//   - 迁移失败不删源：由调用方决定提示什么，本模块只回报失败原因。
//
// 这里是纯函数，不碰 electron 与文件系统，便于单测（T3）。

const DATA_VERSION_KEY = 'DATA_VERSION';
/** 第一次发布写 1；加迁移时 +1，并往 MIGRATIONS 里加一项。 */
const APP_DATA_VERSION = 1;

/**
 * @typedef {{ to: number, what: string, run: () => void }} DataMigration
 */

/**
 * 第一版没有旧结构要改，但要给「全新数据目录」一个可运行的步骤：stored=0 时靠这一步把键写成 1。
 * 以后加表/改列时，往这里追加 { to: 2, what: '...', run() {} }，并同时升 APP_DATA_VERSION。
 * @type {DataMigration[]}
 */
const MIGRATIONS = [{ to: 1, what: '首版：采纳已有数据，没有旧结构要改', run: () => {} }];

/** 读出已是整数的 DATA_VERSION；没有或非法返回 0。 */
function readDataVersion(store) {
    const raw = store.get(DATA_VERSION_KEY);
    return Number.isInteger(raw) && raw >= 0 ? raw : 0;
}

/**
 * @param {{
 *   store: { get: (key: string) => unknown, set: (key: string, value: unknown) => void },
 *   appVersion?: number,
 *   migrations?: DataMigration[],
 *   logger?: Pick<Console, 'warn' | 'info'>,
 * }} options
 * @returns {{ ok: true, stored: number, version: number, applied: number }
 *   | { ok: false, stored: number, reason: 'data-from-newer-app', version: number }
 *   | { ok: false, stored: number, reason: 'migration-failed', version: number, to: number, error: unknown }}
 */
function checkDataVersion({ store, appVersion = APP_DATA_VERSION, migrations = MIGRATIONS, logger = console }) {
    const stored = readDataVersion(store);
    if (stored > appVersion) {
        return { ok: false, stored, reason: 'data-from-newer-app', version: appVersion };
    }
    let current = stored;
    for (const migration of migrations) {
        if (migration.to <= current || migration.to > appVersion) continue;
        try {
            migration.run();
        } catch (error) {
            return { ok: false, stored, reason: 'migration-failed', version: current, to: migration.to, error };
        }
        logger.info?.(`[data-version] migrated to ${migration.to}: ${migration.what}`);
        current = migration.to;
    }
    if (current !== stored) store.set(DATA_VERSION_KEY, current);
    return { ok: true, stored, version: current, applied: current - stored };
}

/** 给弹框用的说明：让用户知道该怎么做，而不是只看到「打不开」。 */
function dataVersionMessage({ reason, stored, version, to, error }) {
    if (reason === 'data-from-newer-app') {
        return [
            `这份数据来自更新的 Folia（数据版本 ${stored}，当前程序只到 ${version}）。`,
            `请改用生成这份数据的新版本打开；旧版本打开会写坏曲库与歌词。`,
            '',
            `This data belongs to a newer Folia (data version ${stored}; this build supports ${version}).`,
            'Open it with the newer build; running an older one here would corrupt the library.',
        ].join('\n');
    }
    const detail = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
    return [
        `数据升级到第 ${to} 步时失败（${detail}），已停在版本 ${version}，没有删除任何文件。`,
        '请先备份 data 目录，再把日志里的这段错误发给开发者。',
        '',
        `The data migration to step ${to} failed (${detail}) at version ${version}; nothing was deleted.`,
        'Back up the data folder and send the error in the log to the developer.',
    ].join('\n');
}

module.exports = {
    APP_DATA_VERSION,
    DATA_VERSION_KEY,
    MIGRATIONS,
    checkDataVersion,
    dataVersionMessage,
    readDataVersion,
};
