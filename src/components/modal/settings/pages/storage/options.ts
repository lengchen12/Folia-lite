import { isLocalLibraryAutoScanSupported } from '../../../../../services/localLibraryAutoScan';
import { option, type SettingsGroupDef } from '../../kit';

// src/components/modal/settings/pages/storage/options.ts
// The groups and options of the 应用数据 page. Two cards answer two different questions: what the app
// can rebuild on its own (caches) and what it cannot (the listener's own data). The group ids are what
// other code opens the settings on, so they keep their names even when the copy changes.

export const CACHES: SettingsGroupDef = {
    id: 'cacheDetails',
    titleKey: 'options.cacheDetails',
};
export const USER_DATA: SettingsGroupDef = {
    id: 'userData',
    titleKey: 'options.userData',
};
// Drawn only where the browser can watch a folder (FolderWatchGroup).
export const WATCH: SettingsGroupDef = {
    id: 'localLibraryWatch',
    titleKey: 'options.localLibraryWatch',
    available: isLocalLibraryAutoScanSupported,
};
export const BACKUP: SettingsGroupDef = {
    id: 'importExportTitle',
    titleKey: 'options.importExportTitle',
};

/**
 * What the app keeps on disk that it can throw away and make again, one row each, in the order they
 * are drawn. Covers come first because they are the largest. The sizes of the four tables come from
 * `cacheSizes`; the covers are files in userData, so that row measures the directory instead.
 */
export const CACHE_ROWS = [
    { category: 'cover', option: option(CACHES, 'cacheCover', 'options.covers') },
    { category: 'lyrics', option: option(CACHES, 'cacheLyrics', 'options.lyrics') },
    { category: 'analysis', option: option(CACHES, 'cacheAnalysis', 'options.analysisData') },
    { category: 'volumeBalance', option: option(CACHES, 'cacheVolumeBalance', 'options.volumeBalanceData') },
] as const;

export const O = {
    // 应用缓存：全部可重新生成。
    clearAppCaches: option(CACHES, 'clearAppCaches', 'options.clearCaches'),
    usageChromium: option(CACHES, 'usageChromium', 'options.usageChromium'),
    usageSpectrum: option(CACHES, 'usageSpectrum', 'options.usageSpectrum'),
    usageLogs: option(CACHES, 'usageLogs', 'options.usageLogs'),
    usageArtifacts: option(CACHES, 'usageArtifacts', 'options.usageArtifacts'),
    orphanSweep: option(CACHES, 'orphanSweep', 'options.orphanSweep'),
    // 用户数据：删了就是删了。
    historyDetail: option(USER_DATA, 'cacheHistoryDetail', 'options.historyDetail'),
    userPlaylists: option(USER_DATA, 'userPlaylists', 'options.userPlaylists'),
    userFavorites: option(USER_DATA, 'userFavorites', 'options.userFavorites'),
    userStats: option(USER_DATA, 'userStats', 'options.userStats'),
    userTaste: option(USER_DATA, 'userTaste', 'options.userTaste'),
    rebuildMetadata: option(USER_DATA, 'rebuildMetadata', 'options.rebuildMetadata'),
    rebuildLyrics: option(USER_DATA, 'rebuildLyrics', 'options.rebuildLyrics'),
    resetAppData: option(USER_DATA, 'resetUserData', 'options.resetAppData'),
    backupExport: option(BACKUP, 'backupExport', 'options.backupExport'),
    backupImport: option(BACKUP, 'backupImport', 'options.backupImport'),
    backupImportResult: option(BACKUP, 'backupImportResult', 'options.backupImportResult'),
    backupRebind: option(BACKUP, 'backupRebind', 'options.backupRebind'),
    autoScan: option(WATCH, 'localLibraryAutoScan', 'options.localLibraryAutoScan'),
    exportConfig: option(BACKUP, 'exportConfig', 'options.exportThemeLabel'),
    importConfig: option(BACKUP, 'importConfig', 'options.importBtn'),
};
