import React from 'react';
import { useTranslation } from 'react-i18next';
import { buildBackupArchive } from '../../../../services/backup/backupExport';
import { importBackupArchive, type BackupImportSummary } from '../../../../services/backup/backupImport';
import { importFolder } from '../../../../services/localMusicService';
import { triggerBlobDownload } from '../../../../services/lyricExport/lyricExportFiles';
import { Button, Group, Row, Value, type SettingsOptionDef } from '../kit';
import ConfigTransferRows from './storage/ConfigTransferRows';
import { BACKUP, O } from './storage/options';

// src/components/modal/settings/pages/BackupPage.tsx
// 备份与迁移: one zip out of the app and back in again — the library, the playlists, the play
// history and every setting — plus the config code that carries the look alone. The import asks
// nothing up front; what it found is reported under the row that started it.

export const OPTIONS: SettingsOptionDef[] = Object.values(O).filter(row => [
    'backupExport', 'backupImport', 'backupImportResult', 'backupRebind', 'backupConfigTransfer',
].includes(row.id));

/** 导入被拒绝时按原因回一句：不给用户看「哪里不对」以外的内部门道。 */
const IMPORT_FAILURE_KEYS: Record<string, string> = {
    unreadable: 'options.backupImportFailureUnreadable',
    'not-a-backup': 'options.backupImportFailureNotABackup',
    version: 'options.backupImportFailureVersion',
    checksum: 'options.backupImportFailureChecksum',
};

const BackupPage: React.FC = () => {
    const { t } = useTranslation();
    // 备份：M3-03。导出一个 zip；导入只合并不覆盖，同名的歌单补后缀。
    const [backup, setBackup] = React.useState<'idle' | 'exporting' | 'importing' | 'rebind'>('idle');
    // 导入完成之后留在页面上，告诉用户带进来多少，失败时说原因。
    const [importSummary, setImportSummary] = React.useState<BackupImportSummary | null>(null);
    const [importFailure, setImportFailure] = React.useState<string | null>(null);
    // 包里的根目录逐个重绑，一次只让用户选一个，避免把 picker 叠在一起。
    const [rebindBusy, setRebindBusy] = React.useState<string | null>(null);
    const fileInputRef = React.useRef<HTMLInputElement | null>(null);

    const exportBackup = async () => {
        setBackup('exporting');
        try {
            const archive = await buildBackupArchive();
            triggerBlobDownload(archive.blob, archive.fileName);
        } catch (error) {
            console.error('[Backup] the backup could not be written:', error);
        } finally {
            setBackup('idle');
        }
    };

    const importBackup = async (file: File) => {
        setBackup('importing');
        setImportFailure(null);
        try {
            const result = await importBackupArchive(new Uint8Array(await file.arrayBuffer()));
            if (!result.ok) {
                console.error('[Backup] the backup was refused:', result.reason, result.message);
                setImportFailure(result.reason);
                setBackup('idle');
                return;
            }
            setImportSummary(result.summary);
            // 文件里带的句柄在这台机器上无效：这些根目录要各选一次，所以停在这一步等用户重绑。
            setBackup(result.summary.needsRebind ? 'rebind' : 'idle');
        } catch (error) {
            console.error('[Backup] the backup could not be read:', error);
            setImportFailure('unreadable');
            setBackup('idle');
        }
    };

    /**
     * 重绑一个根目录：`importFolder(root)` 会重扫同一个根，同名的歌不会再加 `(2)`，
     * 顺序进库并沿用原来的 id，所以歌单与播放历史都还能对上。
     */
    const rebindRoot = async (root: string) => {
        setRebindBusy(root);
        try {
            await importFolder(root);
            setImportSummary(previous => (previous
                ? { ...previous, rebindRoots: previous.rebindRoots.filter(entry => entry !== root) }
                : previous));
        } catch (error) {
            console.error('[Backup] the folder could not be rebound:', error);
        } finally {
            setRebindBusy(null);
        }
    };

    return (
        <Group def={BACKUP}>
            <Row option={O.backupExport} note={t('options.backupExportNote')}>
                <Button onClick={() => void exportBackup()} disabled={backup === 'exporting'}>
                    {backup === 'exporting' ? t('options.cacheClearing') : t('options.backupExport')}
                </Button>
            </Row>
            <Row option={O.backupImport} note={backup === 'rebind' ? t('options.backupRebindNote') : t('options.backupImportNote')}>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={event => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void importBackup(file);
                    }}
                />
                <Button onClick={() => fileInputRef.current?.click()} disabled={backup === 'importing'}>
                    {backup === 'importing' ? t('options.cacheClearing') : t('options.backupImport')}
                </Button>
            </Row>
            {importSummary && (
                <Row option={O.backupImportResult} note={t('options.backupImportResultNote')}>
                    <Value>
                        {t('options.backupImportResultValue', {
                            songs: importSummary.songsAdded,
                            playlists: importSummary.playlistsAdded,
                            plays: importSummary.historyEventsAdded,
                        })}
                    </Value>
                </Row>
            )}
            {importFailure && (
                <Row option={O.backupImportResult}>
                    <Value>{t(IMPORT_FAILURE_KEYS[importFailure] ?? 'options.backupImportFailureUnreadable')}</Value>
                </Row>
            )}
            {backup === 'rebind' && importSummary && (
                <Row
                    option={O.backupRebind}
                    note={t('options.backupRebindPending', { count: importSummary.rebindRoots.length })}
                >
                    {importSummary.rebindRoots.length === 0
                        ? (
                            <Button onClick={() => window.location.reload()}>
                                {t('options.backupRebindDone')}
                            </Button>
                        )
                        : importSummary.rebindRoots.map(root => (
                            <Button
                                key={root}
                                onClick={() => void rebindRoot(root)}
                                disabled={rebindBusy !== null}
                            >
                                {rebindBusy === root
                                    ? t('options.cacheClearing')
                                    : t('options.backupRebindPick', { root })}
                            </Button>
                        ))}
                </Row>
            )}
            <ConfigTransferRows />
        </Group>
    );
};

export default BackupPage;
