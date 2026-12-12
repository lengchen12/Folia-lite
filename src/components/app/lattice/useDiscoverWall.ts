import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../../types';
import type { DiscoverSection, SmartPlaylistId } from '../../../types/localDiscover';
import type { OmniExploreSection } from '../../../types/onlineMusic';
import { useAppViewStore } from '../../../stores/useAppViewStore';
import { HISTORY_CHANGED_EVENT } from '../../../services/history/recentListens';
import { buildLocalQueue } from '../../../services/playbackAdapters';
import {
    TODAY_PICK_REASON_KEY,
    buildSmartPlaylistSections,
    discoverBatchSongsOf,
    discoverSeedOf,
    pickTodayPicks,
} from '../../../services/discover/sections';
import { loadDiscoverData, type DiscoverData } from '../../../services/discover/loadDiscover';
import { smartPlaylistOf } from '../../../services/discover/smartPlaylists';
import { DISCOVER_SECTION_FILL } from '../../../services/discover/limits';
import type { TodayPick } from '../../../services/discover/todayPicks';

import { ensureTodayReview, todayReviewSignature } from '../../../services/discover/todayReview';
import { dayKeyOf } from '../../../services/discover/seededDraw';
import { useSmartPlaylistSettingsStore } from '../../../stores/useSmartPlaylistSettingsStore';

// src/components/app/lattice/useDiscoverWall.ts
// The smart playlist page: reads the library and the recent plays once, then builds the blocks of
// the playlist the store is on. 「换一批」 only moves the seed, so it is a pure rebuild — no database
// read, and going Back to the wall shows the same page it showed before.
//
// The playlist is a property of the page, not of the seed: switching it re-reads when the new
// playlist needs the day rows, and the blocks then say something else entirely. The wall renders
// from this; the queue itself is never touched by opening or scrolling the page.

const NO_SECTIONS: OmniExploreSection[] = [];
const NO_BATCH: UnifiedSong[] = [];
const NO_DISCOVER_SECTIONS: DiscoverSection[] = [];

export type SmartPlaylistWall = {
    /** The blocks, ready for the wall (titles resolved, songs playable). */
    sections: OmniExploreSection[];
    /** The page as a queue: 播放这批 replaces the play queue with it. */
    batch: UnifiedSong[];
    /** Which playlist the page is showing. */
    playlist: SmartPlaylistId;
    /** Ask for another one: the page re-reads, then rebuilds its blocks. */
    setPlaylist: (playlist: SmartPlaylistId) => void;
    /** Draw another batch: moves the counter the seed is made of. */
    reroll: () => void;
    canReroll: boolean;
    /** What a page without blocks says, as an i18n key; null while the first read is running. */
    emptyText: string | null;
    /** The first read of this page has not landed yet: the wall has nothing to show, but not nothing to say. */
    loading: boolean;
    /** The text of the first block's heading card, keyed by that block: a review or a note. */
    notes: ReadonlyMap<string, string>;
    /** How many entries each block really holds, when filling it repeated some songs. */
    totals: ReadonlyMap<string, number>;
};

const NO_NOTES: ReadonlyMap<string, string> = new Map();
const NO_TOTALS: ReadonlyMap<string, number> = new Map();

/**
 * `songs` repeated until there are `size` of them: a block with fewer entries than seats shows the
 * few it has again rather than standing half empty. Songs keep their order, so the repeat is a
 * pattern the eye can follow.
 */
const fillSongs = <T,>(songs: readonly T[], size: number): T[] => {
    if (songs.length === 0) return [];
    const filled: T[] = [];
    for (let index = 0; index < size; index += 1) filled.push(songs[index % songs.length]);
    return filled;
};

export const useDiscoverWall = ({ isOn }: { isOn: boolean }): SmartPlaylistWall => {
    const { t, i18n } = useTranslation();
    const playlist = useAppViewStore(state => state.discoverPlaylist);
    const nonce = useAppViewStore(state => state.discoverNonce);
    const reroll = useAppViewStore(state => state.rerollDiscover);
    const setPlaylist = useAppViewStore(state => state.setDiscoverPlaylist);
    const [data, setData] = useState<DiscoverData | null>(null);
    const reviewEnabled = useSmartPlaylistSettingsStore(state => state.todayReviewEnabled);
    const [review, setReview] = useState<{ key: string; text: string } | null>(null);

    useEffect(() => {
        if (!isOn) return undefined;
        let cancelled = false;
        const read = () => {
            void loadDiscoverData({ now: Date.now(), playlist })
                .then(next => {
                    if (!cancelled) setData(next);
                })
                .catch(() => {
                    // A read that failed (a closed database, a broken row) is an empty page, never a
                    // spinner: the wall says the library has nothing to show and the way back works.
                    if (!cancelled) {
                        setData({ songs: [], events: [], daily: [], mutedIds: new Set<string>(), now: Date.now() });
                    }
                });
        };
        read();
        // A listen that just landed changes 没听完的 without leaving the page.
        window.addEventListener(HISTORY_CHANGED_EVENT, read);
        return () => {
            cancelled = true;
            window.removeEventListener(HISTORY_CHANGED_EVENT, read);
        };
    }, [isOn, playlist]);

    const discoverSections = useMemo<DiscoverSection[]>(() => (
        data
            ? buildSmartPlaylistSections({
                songs: data.songs,
                events: data.events,
                daily: data.daily,
                now: data.now,
                playlist,
                nonce,
                weights: data.weights,
                mutedIds: data.mutedIds,
            })
            : NO_DISCOVER_SECTIONS
    ), [data, playlist, nonce]);

    // A section with fewer songs than its block has seats repeats them: a block half empty reads
    // as a bug, and the wall never claims the block holds more songs than the section built.
    const sections = useMemo<OmniExploreSection[]>(() => discoverSections.map(section => ({
        id: section.id,
        title: section.titleValues ? t(section.titleKey, section.titleValues) : t(section.titleKey),
        items: buildLocalQueue(fillSongs(section.songs, DISCOVER_SECTION_FILL))
            .map(song => ({ kind: 'song' as const, song })),
    })), [discoverSections, t]);

    const totals = useMemo<ReadonlyMap<string, number>>(() => {
        const map = new Map<string, number>();
        for (const section of discoverSections) map.set(section.id, section.songs.length);
        return map;
    }, [discoverSections]);

    const batch = useMemo<UnifiedSong[]>(() => (
        buildLocalQueue(discoverBatchSongsOf(discoverSections))
    ), [discoverSections]);

    // 今日推荐's twenty songs with the reason each one is here: the same draw the block is built
    // from (pickTodayPicks is deterministic), so the review is written over exactly what is shown.
    const picks = useMemo<TodayPick[]>(() => {
        if (playlist !== 'today' || !data) return [];
        const seed = discoverSeedOf({
            day: dayKeyOf(data.now),
            nonce,
            playlist,
            librarySize: data.songs.length,
        });
        return pickTodayPicks({
            songs: data.songs,
            events: data.events,
            daily: data.daily,
            now: data.now,
            playlist,
            nonce,
            weights: data.weights,
            mutedIds: data.mutedIds,
        }, seed);
    }, [data, playlist, nonce]);

    useEffect(() => {
        const wanted = isOn && playlist === 'today' && reviewEnabled && picks.length > 0 && data !== null;
        if (!wanted) {
            setReview(null);
            return undefined;
        }
        const signature = todayReviewSignature({ day: dayKeyOf(data.now), nonce });
        let cancelled = false;
        void ensureTodayReview({
            signature,
            picks,
            reasonOf: pick => t(TODAY_PICK_REASON_KEY[pick.reason]),
            language: i18n.language,
        })
            .then(answer => {
                if (!cancelled && answer) setReview({ key: signature, text: answer.review });
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [isOn, playlist, reviewEnabled, picks, data, nonce, t, i18n.language]);

    // Every playlist says on the heading card of its first block how it is drawn; 今日推荐 says
    // what the day sounds like instead, once the model has written it, and only when asked to.
    const notes = useMemo<ReadonlyMap<string, string>>(() => {
        const first = discoverSections.at(0);
        if (!first) return NO_NOTES;
        const text = playlist === 'today' && reviewEnabled && review
            ? review.text
            : t(smartPlaylistOf(playlist).noteKey);
        return text ? new Map([[first.id, text]]) : NO_NOTES;
    }, [discoverSections, playlist, review, reviewEnabled, t]);

    return {
        sections: isOn ? sections : NO_SECTIONS,
        batch: isOn ? batch : NO_BATCH,
        playlist,
        setPlaylist,
        reroll,
        // One song cannot be shuffled into a different batch, so there is nothing to reroll.
        canReroll: isOn && (data?.songs.length ?? 0) > 1,
        emptyText: !isOn || data === null ? null : sections.length === 0 ? smartPlaylistOf(playlist).emptyKey : null,
        // 冷启动要等历史库读完（几百毫秒到几秒）。这段时间说「加载曲库中」，不说「曲库还没有歌」。
        loading: isOn && data === null,
        notes: isOn ? notes : NO_NOTES,
        totals: isOn ? totals : NO_TOTALS,
    };
};
