// src/services/builtinPlaylists.ts
// The playlists this build ships with: the five heart shelves (5 = the old favourite, then 4–1).
//
// 评级就是「这首歌在哪一档心」：5 心是原来的收藏歌单（`kind === 'favorite'`），另外四档是四个
// `builtinStars` 货架。它们互斥，归一逻辑在 `songRating.ts`；这个文件只负责「把五个货架准备好」。
//
// 标题直接用不带颜色的心（U+2665，文本样式，不会按 emoji 配色渲染）：`♥♥♥♥♥` … `♥`。
// 以前标题是本地化文字，改成图标后才和「评级」这件事对上号。

import { getStoredBoolean, setStoredBoolean } from '../stores/storagePrimitives';
import type { SongRating } from './ratingNames';
import { ratingShelfName } from './ratingNames';
import { createLocalPlaylist, getLocalPlaylists, updateLocalPlaylist } from './localPlaylistService';

/** Written once the four star shelves exist (or were deliberately removed). */
export const BUILTIN_PLAYLISTS_SEEDED_KEY = 'builtin_playlists_seeded';

export type BuiltinStarPlaylist = {
    readonly id: string;
    /** How many hearts the shelf claims (1–4). The fifth heart lives on the favourite playlist. */
    readonly stars: number;
    readonly nameKey: string;
};

/** Highest first: the shelves are meant to be read top-down. */
export const BUILTIN_STAR_PLAYLISTS: readonly BuiltinStarPlaylist[] = [
    { id: 'four-stars', stars: 4, nameKey: 'localMusic.builtinFourStars' },
    { id: 'three-stars', stars: 3, nameKey: 'localMusic.builtinThreeStars' },
    { id: 'two-stars', stars: 2, nameKey: 'localMusic.builtinTwoStars' },
    { id: 'one-star', stars: 1, nameKey: 'localMusic.builtinOneStar' },
];

/**
 * Names older builds stored the shelves under, per star count. Renaming only touches rows that still
 * wear one of these (or that are already marked built-in), so a shelf the user renamed is theirs.
 */
const LEGACY_SHELF_NAMES: Record<number, readonly string[]> = {
    4: ['四星', 'Four stars', 'Bintang empat'],
    3: ['三星', 'Three stars', 'Bintang tiga'],
    2: ['二星', 'Two stars', 'Bintang dua'],
    1: ['一星', 'One star', 'Bintang satu'],
};

/**
 * Shelves seeded before the flag existed are plain manual playlists, so they were deletable. Mark
 * the ones still wearing a built-in name; a shelf the user renamed is left alone.
 */
const markShelvesBuiltIn = async (
    playlists: Awaited<ReturnType<typeof getLocalPlaylists>>,
    translate: (key: string) => string,
): Promise<void> => {
    for (const spec of BUILTIN_STAR_PLAYLISTS) {
        const name = ratingShelfName(spec.stars as SongRating);
        const shelf = playlists.find(playlist => playlist.builtinStars === spec.stars)
            ?? playlists.find(playlist => playlist.name === name)
            ?? playlists.find(playlist => playlist.name === translate(spec.nameKey))
            ?? playlists.find(playlist => (LEGACY_SHELF_NAMES[spec.stars] ?? []).includes(playlist.name));
        if (!shelf) {
            continue;
        }
        if (!shelf.builtin || shelf.builtinStars !== spec.stars || shelf.name !== name) {
            await updateLocalPlaylist(shelf.id, playlist => ({
                ...playlist,
                name,
                builtin: true,
                builtinStars: spec.stars,
            }));
        }
    }
};

/**
 * Brings the built-in playlist set up to date: renames the favourite to five hearts, marks and
 * renames the four star shelves, seeds them the first time it runs, then makes sure no song sits on
 * two shelves at once.
 *
 * `translate` is passed in rather than imported so this module stays free of the i18n runtime and
 * can be unit-tested with a plain lookup table.
 */
export const ensureBuiltinPlaylists = async (translate: (key: string) => string): Promise<void> => {
    const playlists = await getLocalPlaylists();
    const favoriteName = ratingShelfName(5);
    const favorite = playlists.find(playlist => playlist.isFavorite || playlist.kind === 'favorite');

    // 五档心的标题就是心本身，不再保留「用户可改名的收藏歌单」——名字是评级的一部分。
    if (favorite && (favorite.name !== favoriteName || favorite.builtinStars !== 5 || !favorite.builtin)) {
        await updateLocalPlaylist(favorite.id, playlist => ({
            ...playlist,
            name: favoriteName,
            builtin: true,
            builtinStars: 5,
        }));
    }

    await markShelvesBuiltIn(playlists, translate);

    if (!getStoredBoolean(BUILTIN_PLAYLISTS_SEEDED_KEY, false)) {
        const takenNames = new Set(playlists.map(playlist => playlist.name.trim()));
        for (const spec of BUILTIN_STAR_PLAYLISTS) {
            const name = ratingShelfName(spec.stars as 1 | 2 | 3 | 4);
            if (takenNames.has(name)) {
                continue;
            }

            await createLocalPlaylist(name, [], [], { builtin: true, builtinStars: spec.stars });
        }

        setStoredBoolean(BUILTIN_PLAYLISTS_SEEDED_KEY, true);
    }
};
