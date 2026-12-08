import type { HifiRuntimeSource, HifiRuntimeStatus } from '../../../../../types/hifi';

// src/components/modal/settings/pages/hifi/runtimeState.ts
// Where mpv stands, as the HiFi page shows it: the one line naming the mpv in use (or why there is
// none). The page and the palette commands ask the same function, so they never disagree.

/** A translator taking `{{name}}` values; the page passes i18next's t, the palette fills its own. */
export type RuntimeTranslate = (key: string, values?: Record<string, string>) => string;

export type RuntimeLine = { tone?: 'ok' | 'warn' | 'error'; text: string };

const SOURCE_KEYS: Record<HifiRuntimeSource, string> = {
    manual: 'hifi.settings.sourceManual',
    downloaded: 'hifi.settings.sourceDownloaded',
    system: 'hifi.settings.sourceSystem',
};

/** The one line that says which mpv is in use, or why there is none. */
export const runtimeLine = (runtime: HifiRuntimeStatus | null, t: RuntimeTranslate): RuntimeLine => {
    if (!runtime) {
        return { text: t('hifi.settings.runtimeChecking') };
    }
    if (runtime.available) {
        const source = runtime.source ? t(SOURCE_KEYS[runtime.source]) : '';
        return { tone: 'ok', text: t('hifi.settings.runtimeFound', { version: runtime.version ?? '', source }) };
    }
    if (runtime.errorCode === 'MPV_TOO_OLD') {
        return { tone: 'warn', text: t('hifi.settings.runtimeTooOld', { version: runtime.version ?? '' }) };
    }
    return { tone: 'warn', text: t('hifi.settings.runtimeNotFound') };
};
