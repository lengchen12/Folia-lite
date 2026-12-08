import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocalLibraryAutoScanState } from '../../../../../hooks/useLocalLibraryAutoScan';
import { refreshAndRescanLocalLibraryRoots } from '../../../../../services/localLibraryAutoScan';
import { folderRootFor, rememberFolderRoot } from '../../../../../services/localFolderRoots';
import { useLocalLibrarySettingsStore } from '../../../../../stores/useLocalLibrarySettingsStore';
import { Button, Group, Reveal, Row, Status, Toggle } from '../../kit';
import { O, WATCH } from './options';

// src/components/modal/settings/pages/storage/FolderWatchGroup.tsx
// The folder watch group of the 存储与备份 page: the switch, and under it one row for each
// imported folder with whether it is being watched, so a folder that is silently not watched says
// so, then a row with what the watcher last did and a button that looks at the folders again.
// The group is not drawn where the browser cannot watch a folder.


// 这一行的第二个动作：告诉应用这个文件夹在磁盘上的位置。
// 目录句柄能读文件却问不出路径，而 mpv 要自己读盘就得有路径（src/services/localFolderRoots.ts）。
// 选过之后这首歌的播放改走 file:// 直读，seek 是毫秒级；没选就还是老样子。
const FolderLocation: React.FC<{ folderName: string }> = ({ folderName }) => {
    const { t } = useTranslation();
    const [root, setRoot] = useState<string | null>(() => folderRootFor(folderName));

    const pick = async (): Promise<void> => {
        const picked = await window.electron?.pickMusicFolder?.();
        if (!picked) return;
        rememberFolderRoot(folderName, picked);
        setRoot(picked);
    };

    return (
        <div className="flex items-center gap-2">
            <Status tone={root ? 'ok' : undefined}>{root ?? t('options.localLibraryLocationUnset')}</Status>
            <Button onClick={() => void pick()}>{t('options.localLibraryLocationPick')}</Button>
        </div>
    );
};

export const FolderWatchGroup: React.FC = () => {
    const { t } = useTranslation();
    const enabled = useLocalLibrarySettingsStore(state => state.autoScanEnabled);
    const setEnabled = useLocalLibrarySettingsStore(state => state.setAutoScanEnabled);
    const autoScan = useLocalLibraryAutoScanState();

    if (!autoScan.supported) {
        return null;
    }

    // One line for what the watcher is doing or last did; with no folder imported it says that instead.
    // A re-check of a folder that is already attached only refreshes the observers, so it must not
    // say "attaching": the line used to blink that word and fall back to "not scanned yet".
    const activity = autoScan.roots.length === 0
        ? autoScan.attaching
            ? t('options.localLibraryWatchAttaching')
            : t('options.localLibraryWatchNoFolders')
        : autoScan.scanning
            ? t('options.localLibraryWatchScanning')
            : autoScan.lastScanAt
                ? `${t('options.localLibraryWatchLastScan')}: ${new Date(autoScan.lastScanAt).toLocaleString()}`
                : t('options.localLibraryWatchNeverScanned');

    return (
        <Group def={WATCH}>
            <Row option={O.autoScan} hint={t('options.localLibraryAutoScanDesc')}>
                <Toggle checked={enabled} onChange={setEnabled} />
            </Row>
            <Reveal when={enabled}>
                {/* 只留数量：逐个目录的路径与状态在「库」那一侧看，存储页不该重复一遍。 */}
                <Row sub label={t('options.localLibraryWatchCount', { count: autoScan.roots.length })} />
                {/* 例外：还没选过真实路径的目录仍给一行入口——mpv 读盘要路径，这一行是可操作项，
                    不是重复信息。选过之后它就消失。 */}
                {autoScan.roots.filter(root => !folderRootFor(root.rootFolderName)).map(root => (
                    <Row key={root.rootFolderName} sub label={root.rootFolderName}>
                        <FolderLocation folderName={root.rootFolderName} />
                    </Row>
                ))}
                <Row sub label={<Status>{activity}</Status>}>
                    <Button onClick={() => void refreshAndRescanLocalLibraryRoots()} disabled={autoScan.attaching || autoScan.scanning}>
                        {t('options.localLibraryWatchRecheck')}
                    </Button>
                </Row>
                <Reveal when={Boolean(autoScan.lastError)}>
                    <Row sub label={<Status tone="error">{autoScan.lastError}</Status>} />
                </Reveal>
            </Reveal>
        </Group>
    );
};

export default FolderWatchGroup;
