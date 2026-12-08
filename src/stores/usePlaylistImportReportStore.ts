import { create } from 'zustand';
import type { LibraryHomePlaylistImportReport } from '../library/core/home/homeModel.contract';

// src/stores/usePlaylistImportReportStore.ts
// The "what happened to your playlist import" sheet (M3-09). It is a decision about an import, not
// about the home page, so the open state outlives the suite component that started it and the report
// survives the library refresh that follows the import.
//
// The store only holds the report the host built; the sheet's writes (accept a candidate, drop a grey
// row, undo the import) go through the host, which owns the services and the refresh.

type PlaylistImportReportState = {
    report: LibraryHomePlaylistImportReport | null;
    open: (report: LibraryHomePlaylistImportReport) => void;
    close: () => void;
};

export const usePlaylistImportReportStore = create<PlaylistImportReportState>((set) => ({
    report: null,
    open: report => set({ report }),
    close: () => set({ report: null }),
}));

export const openPlaylistImportReport = (report: LibraryHomePlaylistImportReport): void => {
    usePlaylistImportReportStore.getState().open(report);
};
