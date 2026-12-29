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
import { readDiscoverSnapshot, saveDiscoverSnapshot, type DiscoverSnapshot } from '../../../services/discover/discoverSnapshot';
import { smartPlaylistOf } from '../../../services/discover/smartPlaylists';
import { DISCOVER_SECTION_FILL } from '../../../services/discover/limits';
import type { TodayPick } from '../../../services/discover/todayPicks';

import {
    ensureTodayReview,
    readTodayReviewPreview,
    todayReviewSignature,
} from '../../../services/discover/todayReview';
import { dayKeyOf } from '../../../services/discover/seededDraw';
import { useSmartPlaylistSettingsStore } from '../../../stores/useSmartPlaylistSettingsStore';
import { markStartupOnce } from '../../../services/debug/startupTrace';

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
    /** 墙上的区块来自上次落盘的快照，真库还在读（A3）；真库一到就替换。 */
    stale: boolean;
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
    const [snapshot, setSnapshot] = useState<DiscoverSnapshot | null>(null);
    // 读库失败时 data 会被填成空墙，此时不能把空墙写回快照，否则下次启动先看到一张假的空墙。
    const [readFailed, setReadFailed] = useState(false);
    const reviewEnabled = useSmartPlaylistSettingsStore(state => state.todayReviewEnabled);
    const [review, setReview] = useState<{ key: string; text: string } | null>(null);

    // 快照：先读上次落盘的那张墙（只认同歌单/同 nonce/同一天），让首屏不空白，不等整库和播放历史读完。
    useEffect(() => {
        if (!isOn) return undefined;
        let cancelled = false;
        void readDiscoverSnapshot(playlist, { nonce })
            .then(next => {
                if (!cancelled && next) setSnapshot(next);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [isOn, playlist, nonce]);

    useEffect(() => {
        if (!isOn) return undefined;
        let cancelled = false;
        const read = () => {
            void loadDiscoverData({ now: Date.now(), playlist })
                .then(next => {
                    markStartupOnce('discoverDataReady');
                    if (!cancelled) {
                        setReadFailed(false);
                        setData(next);
                    }
                })
                .catch(() => {
                    markStartupOnce('discoverDataReady', 'failed');
                    // A read that failed (a closed database, a broken row) is an empty page, never a
                    // spinner: the wall says the library has nothing to show and the way back works.
                    if (!cancelled) {
                        setReadFailed(true);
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

    const liveDiscoverSections = useMemo<DiscoverSection[] | null>(() => (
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
            : null
    ), [data, playlist, nonce]);
    const snapshotSections = isOn && snapshot && snapshot.playlist === playlist && snapshot.nonce === nonce
        ? snapshot.sections
        : null;
    const discoverSections = liveDiscoverSections ?? snapshotSections ?? NO_DISCOVER_SECTIONS;

    // D1：墙真正画出第一帧（区块出现后的下一帧）。快照顶上也走这里，标记成 stale 也算画过。
    useEffect(() => {
        if (!isOn || discoverSections.length === 0) return undefined;
        if (typeof requestAnimationFrame !== 'function') {
            markStartupOnce('wallPainted');
            return undefined;
        }
        const frame = requestAnimationFrame(() => markStartupOnce('wallPainted'));
        return () => cancelAnimationFrame(frame);
    }, [isOn, discoverSections]);

    // 真库读完后把这张墙落盘：下次启动先拿它顶首屏。稍等一下再写，别和首屏挂载抢。
    useEffect(() => {
        if (!isOn || data === null || readFailed) return undefined;
        const timer = window.setTimeout(() => {
            void saveDiscoverSnapshot({
                playlist,
                nonce,
                day: dayKeyOf(data.now),
                sections: discoverSections,
            }).catch(() => undefined);
        }, 1200);
        return () => window.clearTimeout(timer);
    }, [isOn, data, playlist, nonce, discoverSections, readFailed]);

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
        // 先显示上一次的评语（哪怕还是换一批/昨天的），等新评语回来再替换；否则冷启动遇到慢请求时
        // 标题卡会空几十秒。缓存读取失败不打扰主流程。
        void readTodayReviewPreview()
            .then(preview => {
                if (!cancelled && preview) {
                    setReview(previous => previous?.text === preview ? previous : { key: signature, text: preview });
                }
            })
            .catch(() => undefined);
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
        canReroll: isOn && (data === null
            ? (snapshotSections?.some(section => section.songs.length > 0) ?? false)
            : data.songs.length > 1),
        emptyText: !isOn || (data === null && snapshotSections === null)
            ? null
            : sections.length === 0 ? smartPlaylistOf(playlist).emptyKey : null,
        // 冷启动要等历史库读完（几百毫秒到几秒）。这段时间说「加载曲库中」，不说「曲库还没有歌」。
        loading: isOn && data === null && snapshotSections === null,
        stale: isOn && data === null && snapshotSections !== null,
        notes: isOn ? notes : NO_NOTES,
        totals: isOn ? totals : NO_TOTALS,
    };
};
