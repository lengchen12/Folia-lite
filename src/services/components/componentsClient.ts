// src/services/components/componentsClient.ts
// The renderer's half of the external components page (M3-22): ask the main process what weights and
// runtimes are on disk, and where the folder a person drops them into lives.
//
// Nothing here decides where a component comes from: the main process picks the folder (import), or
// fetches the addresses the manifest names (download). This layer only asks and reports.
//
// The browser build has no main process, so every call names that answer instead of pretending the
// components are missing — a missing feature and a missing file are different sentences on the page.

export type ComponentStatus = 'ready' | 'missing' | 'invalid' | 'mismatch';

export interface ComponentEntry {
    id: string;
    name: string;
    kind: 'file' | 'directory';
    place: 'models' | 'runtime';
    bytes: number;
    license: string;
    upstream: string;
    enables: string;
    archive: string | null;
    urls: string[];
    status: ComponentStatus;
    source: 'components' | 'bundled' | null;
    path: string | null;
    detail: string | null;
}

export interface ComponentsSnapshot {
    root: string;
    modelsRoot: string;
    bundledModelsDir: string | null;
    manifestFile: string;
    bundledNames: string[];
    missingManifest?: string;
    entries: ComponentEntry[];
}

export interface ComponentCheck {
    ok: boolean;
    status: string;
    reason?: string;
    detail?: string | null;
}

/** Whether this build can answer at all: false in the browser build, where the page says so. */
export const componentsAvailable = (): boolean =>
    typeof window !== 'undefined' && typeof window.electron?.listComponents === 'function';

/** The component list. `verify` hashes every present file, so it is only for the explicit check. */
export const listComponents = async (options?: { verify?: boolean }): Promise<ComponentsSnapshot | null> => {
    if (typeof window === 'undefined' || typeof window.electron?.listComponents !== 'function') return null;
    try {
        return await window.electron.listComponents(options);
    } catch (error) {
        console.error('[components] the list could not be read:', error);
        return null;
    }
};

export const verifyComponent = async (id: string): Promise<ComponentCheck> => {
    if (typeof window === 'undefined' || typeof window.electron?.verifyComponent !== 'function') {
        return { ok: false, status: 'unsupported', reason: 'unsupported' };
    }
    try {
        return await window.electron.verifyComponent(id);
    } catch (error) {
        console.error('[components] the check could not run:', error);
        return { ok: false, status: 'error', reason: 'error' };
    }
};

/**
 * Asks the user for one component's file or folder and copies it in. The picker runs in the main
 * process, so the renderer never names a source path: it only says which component.
 */
export type ComponentImportResult = {
    ok: boolean;
    status: 'ready' | 'invalid' | 'failed' | 'cancelled';
    reason: string | null;
    detail: { message?: string; missing?: string[]; mismatched?: string[] } | null;
    path: string | null;
};

export const importComponent = async (id: string): Promise<ComponentImportResult> => {
    if (!componentsAvailable() || typeof window.electron?.importComponent !== 'function') {
        return { ok: false, status: 'failed', reason: 'unsupported', detail: null, path: null };
    }
    try {
        return await window.electron.importComponent(id);
    } catch (error) {
        console.error('[components] the import could not run:', error);
        return { ok: false, status: 'failed', reason: 'failed', detail: null, path: null };
    }
};

export type ComponentDownloadProgress = {
    id: string;
    phase: 'connecting' | 'downloading' | 'installing';
    received: number;
    total: number;
    url?: string;
};

export type ComponentDownloadResult = {
    ok: boolean;
    status: 'ready' | 'invalid' | 'failed';
    reason: string | null;
    detail: { message?: string; missing?: string[]; mismatched?: string[] } | null;
    path: string | null;
    url?: string;
};

/**
 * Downloads one component from the mirrors the manifest names. This is the app's only self-initiated
 * request to the network; the address is never typed by a person, it comes from
 * shared/modelManifest.json, and the bytes must match the manifest before they land.
 */
export const downloadComponent = async (id: string): Promise<ComponentDownloadResult> => {
    if (!componentsAvailable() || typeof window.electron?.downloadComponent !== 'function') {
        return { ok: false, status: 'failed', reason: 'unsupported', detail: null, path: null };
    }
    try {
        return await window.electron.downloadComponent(id);
    } catch (error) {
        console.error('[components] the download could not run:', error);
        return { ok: false, status: 'failed', reason: 'failed', detail: null, path: null };
    }
};

/** Subscribes to download progress; returns the unsubscribe function (a no-op in the browser build). */
export const onComponentDownloadProgress = (
    listener: (progress: ComponentDownloadProgress) => void,
): (() => void) => {
    if (typeof window === 'undefined' || typeof window.electron?.onComponentDownloadProgress !== 'function') {
        return () => {};
    }
    return window.electron.onComponentDownloadProgress(listener);
};

/** Opens components/ or the folder a given component belongs in. Returns false when it cannot. */
export const openComponentFolder = async (target: { scope: 'root' | 'component'; id?: string }): Promise<boolean> => {
    if (typeof window === 'undefined' || typeof window.electron?.openComponentFolder !== 'function') return false;
    try {
        const result = await window.electron.openComponentFolder(target);
        if (result.opened) {
            console.error('[components] the folder could not be opened:', result.opened);
            return false;
        }
        return true;
    } catch (error) {
        console.error('[components] the folder could not be opened:', error);
        return false;
    }
};

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/** "182.5 MB": the size a person reads, not the byte count the manifest keeps. */
export const formatComponentBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '—';
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const digits = unit === 0 ? 0 : value >= 100 ? 0 : 1;
    return `${value.toFixed(digits)} ${UNITS[unit]}`;
};
