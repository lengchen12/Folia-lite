import type SettingsModal from '../../modal/SettingsModal';
import type ConfirmDialog from '../../shared/ConfirmDialog';
import type { StatusMessage, SongResult } from '../../../types';

// src/components/app/dialogs/buildAppDialogsModel.ts

type SettingsDialogProps = React.ComponentProps<typeof SettingsModal>;
type ConfirmDialogProps = React.ComponentProps<typeof ConfirmDialog>;

export type AppStatusToast = StatusMessage & {
    isDaylight: boolean;
    toastKey: string;
};

export type AppDialogsModel = {
    statusToast?: AppStatusToast | null;
    settingsDialog?: SettingsDialogProps | null;
    wallpaperEntryConfirmDialog?: ConfirmDialogProps | null;
};

// What this file can read for itself, so the caller never names it. See useAppDialogsModel below.
type AppDialogsAmbient = {
    statusMsg: StatusMessage | null;
    isDaylight: boolean;
    currentSong: SongResult | null;
    wallpaperEntryConfirmDialog: ConfirmDialogProps;
};

export type AppDialogsDeps = {
    settingsDialog?: SettingsDialogProps | null;
};

type BuildAppDialogsModelParams = AppDialogsAmbient & AppDialogsDeps;

// Builds the centralized dialog model: the status toast, the settings sheet, and the wallpaper entry
// confirmation. The lyric-matching and unavailable-song windows are gone with the services that
// could answer them.
export const buildAppDialogsModel = ({
    statusMsg,
    isDaylight,
    wallpaperEntryConfirmDialog,
    settingsDialog = null,
}: BuildAppDialogsModelParams): AppDialogsModel => ({
    statusToast: statusMsg
        ? {
            ...statusMsg,
            isDaylight,
            toastKey: statusMsg.activityId !== undefined ? `activity:${statusMsg.activityId}` : `${statusMsg.type}:${statusMsg.text}:${statusMsg.nonce ?? 0}`,
        }
        : null,
    settingsDialog,
    wallpaperEntryConfirmDialog,
});
