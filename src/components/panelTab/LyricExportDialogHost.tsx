import React from 'react';
import LyricExportDialog from './LyricExportDialog';
import { closeLyricExportDialog, useLyricExportDialogOpen } from '../../stores/useLyricExportDialogStore';

// src/components/panelTab/LyricExportDialogHost.tsx
// The one mounted instance of the batch lyric export window. Mounted in the app rather than inside
// the panel: the storage settings page and the palette command open it too, and both live above the
// panel - a copy per entry point would let two of them open at once.

type LyricExportDialogHostProps = {
    isDaylight: boolean;
    /** A hex colour, so the selected cards can tint it. */
    accent: string;
};

const LyricExportDialogHost: React.FC<LyricExportDialogHostProps> = ({ isDaylight, accent }) => {
    const isOpen = useLyricExportDialogOpen();
    if (!isOpen) return null;
    return <LyricExportDialog isOpen onClose={closeLyricExportDialog} isDaylight={isDaylight} accent={accent} />;
};

export default LyricExportDialogHost;
