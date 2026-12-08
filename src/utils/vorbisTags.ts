/**
 * FLAC and Ogg files can carry an APEv2 tag beside their real Vorbis comments. APEv2 in those
 * containers is a legacy sidecar that most editors never update, while music-metadata merges it
 * last, so a stale APE TITLE wins over the Vorbis one the user just edited. When a Vorbis block
 * is there it is the truth: read the fields from it and let APEv2 only fill what Vorbis leaves
 * empty (that part is the caller's job).
 */

export interface ParsedVorbisTags {
    title?: string;
    artist?: string;
    artists?: string[];
    album?: string;
    comment?: string;
    year?: number;
    trackNumber?: number;
    discNumber?: number;
}

export type ParsedNativeTag = { id?: string; value?: unknown };

export const readVorbisTags = (
    native: Record<string, ParsedNativeTag[]> | undefined,
): ParsedVorbisTags | null => {
    const tags = native?.vorbis;
    if (!Array.isArray(tags)) return null;

    const read = (id: string): string | undefined => {
        for (const tag of tags) {
            if ((tag.id ?? '').toUpperCase() !== id) continue;
            const value = typeof tag.value === 'string'
                ? tag.value
                : Array.isArray(tag.value) ? tag.value.join(' / ') : '';
            const text = value.trim();
            if (text) return text;
        }
        return undefined;
    };
    const toNumber = (value: string | undefined): number | undefined => {
        if (!value) return undefined;
        const digits = value.match(/\d{1,4}/);
        if (!digits) return undefined;
        const number = Number.parseInt(digits[0], 10);
        return Number.isFinite(number) && number > 0 ? number : undefined;
    };

    const artist = read('ARTIST');
    const artists = artist
        ? artist.split(/\s*[;、]\s*/u).map(name => name.trim()).filter(Boolean)
        : undefined;

    return {
        title: read('TITLE'),
        artist,
        artists: artists && artists.length > 1 ? artists : undefined,
        album: read('ALBUM'),
        comment: read('COMMENT') ?? read('DESCRIPTION'),
        year: toNumber(read('DATE') ?? read('YEAR')),
        trackNumber: toNumber(read('TRACKNUMBER')),
        discNumber: toNumber(read('DISCNUMBER')),
    };
};
