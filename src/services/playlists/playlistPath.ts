// src/services/playlists/playlistPath.ts
// Path normalization shared by the M3U parser and the layered matcher. It lives on its own so the
// matcher can import it without the parser importing the matcher back (dedicatus D301 rejects cycles).

export const stripWrappingQuotes = (value: string): string => {
    const trimmed = value.trim();
    if (trimmed.length >= 2 && (
        (trimmed.startsWith('"') && trimmed.endsWith('"'))
        || (trimmed.startsWith("'") && trimmed.endsWith("'"))
    )) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
};

const decodePath = (value: string): string => {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
};

// Converts file URLs, Windows paths, and relative paths into one slash-separated comparison form.
export const normalizeM3uPath = (rawPath: string): string | null => {
    let path = stripWrappingQuotes(rawPath).replace(/^\uFEFF/, '');
    if (!path) return null;

    if (/^file:\/\//i.test(path)) {
        try {
            path = new URL(path).pathname;
        } catch {
            path = path.replace(/^file:\/\/+?/i, '');
        }
    } else if (/^[a-z][a-z\d+.-]*:\/\//i.test(path)) {
        return null;
    }

    path = decodePath(path).replace(/\\/g, '/').replace(/^\/[a-z]:\//i, '').replace(/^[a-z]:\//i, '');
    const segments: string[] = [];
    path.split('/').forEach(segment => {
        const trimmed = segment.trim();
        if (!trimmed || trimmed === '.') return;
        if (trimmed === '..') {
            segments.pop();
            return;
        }
        segments.push(trimmed);
    });

    return segments.length > 0 ? segments.join('/') : null;
};

/** Drops the first segment (the imported library root) so two libraries can be compared. */
export const stripImportedRoot = (path: string): string => {
    const separatorIndex = path.indexOf('/');
    return separatorIndex >= 0 ? path.slice(separatorIndex + 1) : path;
};
