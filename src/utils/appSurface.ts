// src/utils/appSurface.ts
// Which root this window mounts, decided once from the URL. bootstrap.tsx picks the React root with
// it; features that only make sense in the main app window (the video layer, mod clients) read the
// same answer instead of re-parsing the URL.

const searchParams = typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search);

export const isRemoteControlSurface = searchParams.get('remote') === '1';

export const isMainAppSurface = typeof window !== 'undefined' && !isRemoteControlSurface;
