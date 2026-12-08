import type { LocalSong } from '../../types';
import type { SmartPlaylistId } from '../../types/localDiscover';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import type { SongAffinity } from '../../types/taste';
import { getLocalSongs } from '../db';
import { dayOf } from '../history/historyDay';
import { loadPlayDaily, loadPlayEventsSince } from '../history/historyStats';
import { affinityWeight } from '../taste/affinityModel';
import { readAffinityMap } from '../taste/affinityStore';
import { readAffinityOptions, useAffinitySettingsStore } from '../../stores/useAffinitySettingsStore';
import type { DiscoverWeights } from './familiarity';
import { DISCOVER_UNFINISHED_WINDOW_MS } from './sections';
import { DEFAULT_SMART_PLAYLIST_ID } from './smartPlaylists';

// src/services/discover/loadDiscover.ts
// The one database read the discovery page makes. The page's draw is pure (`sections.ts`), so this
// only has to bring back its inputs and the moment they were read: 「换一批」 rebuilds the blocks
// from the same snapshot instead of hitting the database again.
//
// 熟悉 needs the day rows (`play_daily`) to answer "played twice inside the last 30 days" exactly;
// the other modes do not read that table. The taste weights are read once here too: the pure
// builders take a function, so a page of 90 tiles costs one map lookup per song.

export type DiscoverData = {
    songs: LocalSong[];
    /** Play rows from the window 没听完的 reads: `startedAt` is the indexed column. */
    events: PlayEvent[];
    /** Day rows, read for 熟悉 only (empty otherwise). */
    daily: PlayDaily[];
    /** Taste weight per song, or undefined when the model is off or has learned nothing yet. */
    weights?: DiscoverWeights;
    /** Songs inside a mute window ("not this one"), kept off the stranger blocks. */
    mutedIds: ReadonlySet<string>;
    /** The read moment; the day of the seeded batch is the day of this snapshot. */
    now: number;
};

export const loadDiscoverData = async ({ now, playlist = DEFAULT_SMART_PLAYLIST_ID }: { now: number; playlist?: SmartPlaylistId }): Promise<DiscoverData> => {
    const [songs, events, daily] = await Promise.all([
        getLocalSongs(),
        loadPlayEventsSince(now - DISCOVER_UNFINISHED_WINDOW_MS),
        playlist === 'familiar' ? loadPlayDaily() : Promise.resolve([] as PlayDaily[]),
    ]);
    const settings = useAffinitySettingsStore.getState();
    const rows: ReadonlyMap<string, SongAffinity> = settings.enabled
        ? await readAffinityMap()
        : new Map<string, SongAffinity>();
    const options = readAffinityOptions();
    const today = dayOf(now);
    const basis = Math.min(1, Math.max(0, settings.tasteBasis / 100));
    const weights: DiscoverWeights | undefined = settings.enabled && rows.size > 0
        ? songId => {
            const row = rows.get(songId);
            return row ? affinityWeight(row, today, options, basis) : null;
        }
        : undefined;
    const mutedIds = new Set<string>();
    for (const [songId, row] of rows) {
        if (row.mutedUntil && row.mutedUntil > now) mutedIds.add(songId);
    }
    return { songs, events, daily, weights, mutedIds, now };
};
