import React, { useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'framer-motion';
import SettingsModal from '../../modal/SettingsModal';
import ConfirmDialog from '../../shared/ConfirmDialog';
import type { SettingsDialogDeps } from './buildSettingsDialogModel';
import { useSettingsDialogModel } from './useSettingsDialogModel';
import { useAppDialogsModel } from './useAppDialogsModel';
import { StatusToast } from './StatusToast';
import { countRender } from '../../../dev/renderCount';

// Centralized app-level dialog and toast renderer for the player shell.
type AppDialogsProps = {
    settingsDeps: SettingsDialogDeps;
};

const AppDialogs: React.FC<AppDialogsProps> = ({ settingsDeps }) => {
    countRender('AppDialogs');
    // These read their stores here instead of App.tsx: opening settings (or a song change that
    // touches the dialog model) re-renders this small host, not App's tree.
    const settingsDialogProps = useSettingsDialogModel(settingsDeps);
    const model = useAppDialogsModel({ settingsDialog: settingsDialogProps });
    const { statusToast, settingsDialog, wallpaperEntryConfirmDialog } = model;
    // The settings window is the largest tree the app mounts at a click. Read deferred, it is
    // rendered in slices between frames rather than in the click's own task, which held every frame
    // (the panel closing, the picture) until all of it was built. Closing is not deferred: the
    // window leaves with the click.
    const isSettingsShown = useDeferredValue(settingsDialog != null);

    return (
        <>
            {createPortal(
                <div className="pointer-events-none fixed inset-x-0 bottom-[176px] z-[210] grid justify-items-center px-4">
                    <AnimatePresence>
                        {statusToast && <StatusToast key={statusToast.toastKey} toast={statusToast} />}
                    </AnimatePresence>
                </div>,
                document.body,
            )}

            {wallpaperEntryConfirmDialog && <ConfirmDialog {...wallpaperEntryConfirmDialog} />}
            <AnimatePresence>
                {isSettingsShown && settingsDialog && <SettingsModal {...settingsDialog} />}
            </AnimatePresence>
        </>
    );
};

export default React.memo(AppDialogs);
