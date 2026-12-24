import { isLocalLibraryAutoScanSupported } from '../../../../../services/localLibraryAutoScan';
import { option, type SettingsGroupDef } from '../../kit';

// src/components/modal/settings/pages/storage/options.ts
// The groups and options of the 应用数据 page. Three cards answer three different questions: what the
// app can rebuild on its own (caches), what it cannot (the listener's own data), and the maintenance
// actions that touch the library. The group ids are what other code opens the settings on, so they
// keep their names even when the copy changes.

export const CACHES: SettingsGroupDef = {
    id: 'cacheDetails',
    titleKey: 'options.cacheDetails',
};
export const USER_DATA: SettingsGroupDef = {
    id: 'userData',
    titleKey: 'options.userData',
};
// Actions that rewrite part of the library. They are not data of their own, so they get their own card.
export const MAINTENANCE: SettingsGroupDef = {
    id: 'maintenance',
    titleKey: 'options.maintenance',
};
// Drawn only where the browser can watch a folder (FolderWatchGroup).
export const WATCH: SettingsGroupDef = {
    id: 'localLibraryWatch',
    titleKey: 'options.localLibraryWatch',
    available: isLocalLibraryAutoScanSupported,
};
// 忽略规则：曲库根目录下 .foliaignore 的编辑器。只有桌面端能写盘。
export const IGNORE_RULES: SettingsGroupDef = {
    id: 'ignoreRules',
    titleKey: 'options.ignoreRules',
    electronOnly: true,
};
export const BACKUP: SettingsGroupDef = {
    id: 'importExportTitle',
    titleKey: 'options.importExportTitle',
};

/**
 * What the app keeps on disk that it can throw away and make again, one row each, in the order they
 * are drawn. Covers come first because they are the largest. The sizes of the three tables come from
 * `cacheSizes`; the covers are files in userData, so that row measures the directory instead.
 *
 * The legacy `lyric_` entries (the online provider's cache) are gone from this list on purpose: a
 * purely offline library never writes them again, so the row would read 0 B forever.
 */
export const CACHE_ROWS = [
    { category: 'cover', option: option(CACHES, 'cacheCover', 'options.covers') },
    { category: 'analysis', option: option(CACHES, 'cacheAnalysis', 'options.analysisData') },
    { category: 'volumeBalance', option: option(CACHES, 'cacheVolumeBalance', 'options.volumeBalanceData') },
] as const;

export const O = {
    // 应用缓存：全部可重新生成。
    clearAppCaches: option(CACHES, 'clearAppCaches', 'options.clearCaches'),
    usageChromium: option(CACHES, 'usageChromium', 'options.usageChromium'),
    usageSpectrum: option(CACHES, 'usageSpectrum', 'options.usageSpectrum'),
    usageLogs: option(CACHES, 'usageLogs', 'options.usageLogs'),
    clearLogs: option(CACHES, 'clearLogs', 'options.clearLogs'),
    usageArtifacts: option(CACHES, 'usageArtifacts', 'options.usageArtifacts'),
    orphanSweep: option(CACHES, 'orphanSweep', 'options.orphanSweep'),
    // 用户数据：删了就是删了；导出也放在这里，因为导出的正是这些数据。
    historyDetail: option(USER_DATA, 'cacheHistoryDetail', 'options.historyDetail'),
    userPlaylists: option(USER_DATA, 'userPlaylists', 'options.userPlaylists'),
    userFavorites: option(USER_DATA, 'userFavorites', 'options.userFavorites'),
    userStats: option(USER_DATA, 'userStats', 'options.userStats'),
    userTaste: option(USER_DATA, 'userTaste', 'options.userTaste'),
    exportLyrics: option(USER_DATA, 'exportLyrics', 'options.exportLyrics'),
    resetAppData: option(USER_DATA, 'resetUserData', 'options.resetAppData'),
    // 维护：会改写曲库里已有内容的动作。
    rebuildMetadata: option(MAINTENANCE, 'rebuildMetadata', 'options.rebuildMetadata'),
    rebuildLyrics: option(MAINTENANCE, 'rebuildLyrics', 'options.rebuildLyrics'),
    matchOldSongs: option(MAINTENANCE, 'matchOldSongs', 'options.matchOldSongs'),
    fileReconcile: option(MAINTENANCE, 'fileReconcile', 'options.fileReconcile'),
    restoreHiddenSongs: option(MAINTENANCE, 'restoreHiddenSongs', 'options.restoreHiddenSongs'),
    ignoreRules: option(IGNORE_RULES, 'ignoreRules', 'options.ignoreRules'),
    backupExport: option(BACKUP, 'backupExport', 'options.backupExport'),
    backupImport: option(BACKUP, 'backupImport', 'options.backupImport'),
    backupImportResult: option(BACKUP, 'backupImportResult', 'options.backupImportResult'),
    backupRebind: option(BACKUP, 'backupRebind', 'options.backupRebind'),
    autoScan: option(WATCH, 'localLibraryAutoScan', 'options.localLibraryAutoScan'),
    exportConfig: option(BACKUP, 'exportConfig', 'options.exportThemeLabel'),
    importConfig: option(BACKUP, 'importConfig', 'options.importBtn'),
};
