// src/components/song-dockets/SongMatchDialog.tsx
// 「匹配旧歌曲」面板：左边只放数据库里的旧条目——已删除的档案（SongDocket）与文件缺失
// 但仍在库里的行，右边放选中条目的详情、可能对应的曲库文件，以及认领预演。曲库本身不占
// 一列——用户是从旧条目出发找文件，不是把两个列表并排比对。
//
// 认领是唯一的写库动作，要过三步：选中候选 → 预演（previewSongMatch）→ 点确认
// （matchSongToDocket）。缺失行走对应的 previewSongToMissingRow / matchSongToMissingRow。
// 删除档案/缺失行/隐藏行走 ConfirmDialog；删除失败只报错并重读，不在本地假装删掉。
import React from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalSongs } from '../../services/db';
import type { LocalSong } from '../../types';
import { getLocalPlaylists } from '../../services/localPlaylistService';
import { collectSongRatings, type SongRating } from '../../services/songRating';
import {
    adoptUniqueFingerprintMissingRows,
    deleteOldEntry,
    listSongDockets,
    matchSongToDocket,
    matchSongToMissingRow,
    mergeSongGroup,
    previewAutomaticFingerprintAdoption,
    previewMergeSongGroup,
    previewOldEntryDelete,
    previewSongMatch,
    previewSongToMissingRow,
    type MergeSongsGroupPreview,
    type OldEntryDeletePreview,
    type SongDocket,
    type SongMatchPreview,
    type SongMatchResult,
} from '../../services/library/songDockets';
import { runLocalFolderMutation } from '../../services/localLibraryFolderIgnore';
import { detectSongDuplicates, type SongDuplicateGroup } from '../../services/library/songDuplicates';
import { FIELD_CLASS } from '../modal/settings/kit/TextField';
import { settingsTokens } from '../modal/settings/kit/kitTheme';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { useGlassDaylight } from '../glass/useGlassDaylight';
import ConfirmDialog from '../shared/ConfirmDialog';
import { CandidateRow, Column, ColumnSearch, OldEntryDetail, OldEntryRow, type TFn } from './SongMatchRows';
import {
    haystack,
    oldEntryFromDocket,
    oldEntryFromHiddenSong,
    oldEntryFromMissingSong,
    pathsMatchSong,
    previewLine,
    rankDocketCandidates,
    rankMissingCandidates,
    songParts,
    statusText,
    type MatchStatus,
    type OldEntryView,
} from './songMatchText';

type SongMatchDialogProps = {
    isOpen: boolean;
    onClose: () => void;
};

interface PreviewState {
    status: 'idle' | 'loading' | 'ready' | 'missing';
    data: SongMatchPreview | null;
    /** 这份预演对应哪一对选择：换选之后旧结果不能拿来点亮确认按钮。 */
    songId: string | null;
    entryId: string | null;
}

interface MergePreviewState {
    status: 'idle' | 'loading' | 'ready' | 'missing';
    data: MergeSongsGroupPreview | null;
    keepId: string | null;
    groupId: string | null;
}

const IDLE_MERGE_PREVIEW: MergePreviewState = {
    status: 'idle', data: null, keepId: null, groupId: null,
};

const previewSignature = (preview: MergeSongsGroupPreview): string => JSON.stringify([
    preview.keptFilePath, preview.keptFileSize, preview.keptDurationMs,
    preview.absorbedFiles.map(file => [file.id, file.filePath, file.fileName, file.durationMs]),
    preview.playCount, preview.addedAt,
    preview.historyEvents, preview.playlistEntries,
    preview.completedCount, preview.skipCount, preview.totalHeardMs,
    preview.ratingBefore, preview.ratingAfter, preview.keptFileName,
    preview.absorbedCount, preview.absorbedIds,
]);

const groupKey = (group: SongDuplicateGroup): string => group.songs.map(song => song.id).sort().join('|');

const IDLE_PREVIEW: PreviewState = { status: 'idle', data: null, songId: null, entryId: null };

/** 服务层不该抛；真抛了也当成可报的失败，不让面板停在一个永远转的按钮上。 */
const matchSongForEntry = async (
    songId: string,
    entry: OldEntryView,
): Promise<SongMatchResult | { ok: false; reason: 'error' }> => {
    try {
        return entry.kind === 'docket'
            ? await matchSongToDocket(songId, entry.id)
            : await matchSongToMissingRow(songId, entry.id);
    } catch {
        return { ok: false, reason: 'error' };
    }
};

// 实底深色面板：玻璃壳只负责圆角与阴影，这里的文字一律用固定深色底上的浅色 token，
// 不跟设置窗的主题变量走（面板可能在设置窗外面单独打开）。
const SURFACE_STYLE: CSSProperties = {
    ...settingsTokens(false),
    '--text-primary': '#f4f1fa',
} as CSSProperties;

const STATUS_TONE: Record<MatchStatus['kind'], string> = {
    done: 'text-[color:var(--st-accent)]',
    adopted: 'text-[color:var(--st-accent)]',
    'adopt-none': 'text-[color:var(--st-t3)]',
    'adopt-failed': 'text-[#ffb4b4]',
    failed: 'text-[#ffb4b4]',
    'delete-failed': 'text-[#ffb4b4]',
    stale: 'text-[#ffd08a]',
    'pick-selected': 'text-[color:var(--st-accent)]',
    'pick-missing': 'text-[#ffd08a]',
    'pick-unavailable': 'text-[color:var(--st-t3)]',
    'pick-failed': 'text-[#ffb4b4]',
};

const SongMatchDialog: React.FC<SongMatchDialogProps> = ({ isOpen, onClose }) => {
    const { t, i18n } = useTranslation();
    const translate = t as unknown as TFn;
    const locale = i18n.language;
    const isDaylight = useGlassDaylight();
    const canPickFile = typeof window.electron?.pickSongDocketFile === 'function';

    const [songs, setSongs] = React.useState<LocalSong[] | null>(null);
    const [allSongs, setAllSongs] = React.useState<LocalSong[] | null>(null);
    const [dockets, setDockets] = React.useState<SongDocket[] | null>(null);
    const [missingSongs, setMissingSongs] = React.useState<LocalSong[] | null>(null);
    const [hiddenSongs, setHiddenSongs] = React.useState<LocalSong[] | null>(null);
    const [songRatings, setSongRatings] = React.useState<Map<string, SongRating>>(() => new Map());
    const [tab, setTab] = React.useState<'match' | 'duplicates'>('match');
    const [groups, setGroups] = React.useState<SongDuplicateGroup[] | null>(null);
    const [groupId, setGroupId] = React.useState<string | null>(null);
    const [keepId, setKeepId] = React.useState<string | null>(null);
    const [mergePreview, setMergePreview] = React.useState<MergePreviewState>(IDLE_MERGE_PREVIEW);
    const [mergeBusy, setMergeBusy] = React.useState(false);
    const mergingRef = React.useRef(false);
    const [loading, setLoading] = React.useState(false);
    const [loadFailed, setLoadFailed] = React.useState(false);
    const [docketQuery, setDocketQuery] = React.useState('');
    const [candidateQuery, setCandidateQuery] = React.useState('');
    const [entryId, setEntryId] = React.useState<string | null>(null);
    const [songId, setSongId] = React.useState<string | null>(null);
    const [preview, setPreview] = React.useState<PreviewState>(IDLE_PREVIEW);
    const [busy, setBusy] = React.useState(false);
    const [picking, setPicking] = React.useState(false);
    const [status, setStatus] = React.useState<MatchStatus | null>(null);
    const [pendingDelete, setPendingDelete] = React.useState<OldEntryDeletePreview | null>(null);
    const [deleting, setDeleting] = React.useState(false);
    const [adopting, setAdopting] = React.useState(false);
    const claimingRef = React.useRef(false);

    const loadBase = React.useCallback(async (showLoading = true) => {
        if (showLoading) setLoading(true);
        setLoadFailed(false);
        try {
            const [library, archive, playlists] = await Promise.all([
                getLocalSongs({ includeMissing: true }),
                listSongDockets(),
                getLocalPlaylists(),
            ]);
            const nextSongs = library.filter(song => song.availability !== 'missing' && !song.hiddenByUser && !song.mergedIntoId)
                .sort((a, b) => b.addedAt - a.addedAt);
            const nextHidden = library.filter(song => song.hiddenByUser === true && !song.mergedIntoId)
                .sort((a, b) => (b.missingDetectedAt ?? b.addedAt) - (a.missingDetectedAt ?? a.addedAt));
            const nextMissing = library.filter(song => song.availability === 'missing' && !song.hiddenByUser && !song.mergedIntoId)
                .sort((a, b) => (b.missingDetectedAt ?? b.addedAt) - (a.missingDetectedAt ?? a.addedAt));
            const nextDockets = [...archive].sort((a, b) => b.deletedAt - a.deletedAt);
            const nextGroups = detectSongDuplicates(library, {
                includeMissing: false,
                includeHidden: false,
                limit: library.length,
            }).groups;
            const nextRatings = collectSongRatings(playlists);
            setAllSongs(library);
            setSongs(nextSongs);
            setDockets(nextDockets);
            setMissingSongs(nextMissing);
            setHiddenSongs(nextHidden);
            setGroups(nextGroups);
            setSongRatings(nextRatings);
            return { songs: nextSongs, dockets: nextDockets, missingSongs: nextMissing, hiddenSongs: nextHidden, ratings: nextRatings };
        } catch {
            setLoadFailed(true);
            return null;
        } finally {
            if (showLoading) setLoading(false);
        }
    }, []);

    const load = React.useCallback(async () => loadBase(), [loadBase]);

    // 自动认领是显式动作：只统计当前真正能唯一认领的旧条目，不读库、不写库。
    const adoptableCount = React.useMemo(
        () => (allSongs === null ? 0 : previewAutomaticFingerprintAdoption(allSongs).adopted.length),
        [allSongs],
    );

    const adoptMissing = async () => {
        if (
            adopting || adoptableCount === 0 || busy || deleting || pendingDelete !== null
            || claimingRef.current || mergingRef.current
        ) return;
        setAdopting(true);
        setStatus(null);
        try {
            const adoption = await runLocalFolderMutation(() => adoptUniqueFingerprintMissingRows());
            setStatus(adoption.adopted.length > 0
                ? { kind: 'adopted', count: adoption.adopted.length }
                : { kind: 'adopt-none' });
        } catch (error) {
            console.warn('[SongMatch] Auto-adopt failed', error);
            setStatus({ kind: 'adopt-failed' });
        } finally {
            setAdopting(false);
            await load();
        }
    };

    // 每次打开都重新读：别的地方可能已经认领/删过档案。
    React.useEffect(() => {
        if (!isOpen) return;
        setEntryId(null);
        setSongId(null);
        setDocketQuery('');
        setCandidateQuery('');
        setTab('match');
        setGroupId(null);
        setKeepId(null);
        setMergePreview(IDLE_MERGE_PREVIEW);
        setStatus(null);
        setPendingDelete(null);
        setPreview(IDLE_PREVIEW);
        claimingRef.current = false;
        void load();
    }, [isOpen, load]);

    const oldEntries = React.useMemo(() => {
        if (dockets === null || missingSongs === null || hiddenSongs === null) return null;
        return [
            ...dockets.map(oldEntryFromDocket),
            ...missingSongs.map(oldEntryFromMissingSong),
            ...hiddenSongs.map(oldEntryFromHiddenSong),
        ].sort((a, b) => (b.lostAt ?? b.addedAt ?? 0) - (a.lostAt ?? a.addedAt ?? 0));
    }, [dockets, hiddenSongs, missingSongs]);

    const activeEntry = oldEntries?.find(entry => entry.id === entryId) ?? null;

    // 选中一对就预演，换选立刻作废上一份：旧结果不能点亮确认按钮。
    React.useEffect(() => {
        if (!isOpen || songId === null || activeEntry === null) {
            setPreview(IDLE_PREVIEW);
            return;
        }
        let cancelled = false;
        setPreview({ status: 'loading', data: null, songId, entryId: activeEntry.id });
        const request = activeEntry.kind === 'docket'
            ? previewSongMatch(songId, activeEntry.id)
            : previewSongToMissingRow(songId, activeEntry.id);
        request
            .then(result => {
                if (cancelled) return;
                setPreview(
                    result
                        ? { status: 'ready', data: result, songId, entryId: activeEntry.id }
                        : { status: 'missing', data: null, songId, entryId: activeEntry.id },
                );
            })
            .catch(() => {
                if (cancelled) return;
                setPreview(IDLE_PREVIEW);
                setStatus({ kind: 'failed', reason: 'error' });
            });
        return () => {
            cancelled = true;
        };
    }, [isOpen, songId, activeEntry]);

    const candidateSong = songs?.find(song => song.id === songId) ?? null;

    const filteredEntries = React.useMemo(() => {
        if (oldEntries === null) return [];
        const needle = docketQuery.trim().toLocaleLowerCase();
        if (needle === '') return oldEntries;
        return oldEntries.filter(entry => haystack({
            title: entry.title,
            artists: entry.artists,
            album: entry.album,
        }).includes(needle));
    }, [oldEntries, docketQuery]);

    const groupedEntries = React.useMemo(() => ([
        { kind: 'missing' as const, entries: filteredEntries.filter(entry => entry.kind === 'missing') },
        { kind: 'hidden' as const, entries: filteredEntries.filter(entry => entry.kind === 'hidden') },
        { kind: 'docket' as const, entries: filteredEntries.filter(entry => entry.kind === 'docket') },
    ].filter(group => group.entries.length > 0)), [filteredEntries]);

    const candidates = React.useMemo(() => {
        if (activeEntry === null || songs === null) return [];
        if (activeEntry.kind === 'docket') {
            const docket = dockets?.find(entry => entry.id === activeEntry.id);
            return docket ? rankDocketCandidates(songs, docket, songId) : [];
        }
        const target = activeEntry.kind === 'hidden'
            ? hiddenSongs?.find(song => song.id === activeEntry.id)
            : missingSongs?.find(song => song.id === activeEntry.id);
        return target ? rankMissingCandidates(songs, target, songId) : [];
    }, [activeEntry, dockets, hiddenSongs, missingSongs, songs, songId]);

    // Top candidates can miss a row when the rename was deep (title + album + featured artist).
    // Searching is the deterministic fallback: it covers the whole present library, not the top 6.
    const candidateSearch = React.useMemo(() => {
        const needle = candidateQuery.trim().toLocaleLowerCase();
        if (needle === '' || songs === null) return [];
        return songs
            .filter(song => `${haystack(songParts(song))} ${song.fileName.toLocaleLowerCase()}`.includes(needle))
            .slice(0, 60)
            .map(song => ({ song, score: null as number | null, pinned: false, fingerprint: false }));
    }, [candidateQuery, songs]);
    const searchingCandidates = candidateQuery.trim() !== '';
    const displayedCandidates: { song: LocalSong; score: number | null; pinned: boolean; fingerprint: boolean }[] = searchingCandidates
        ? candidateSearch
        : candidates;

    const previewReady =
        preview.status === 'ready' && preview.songId === songId && preview.entryId === entryId && preview.data !== null;
    const previewText =
        preview.data && candidateSong && activeEntry
            ? previewLine(preview.data, candidateSong, activeEntry, locale, translate)
            : null;
    const statusLine =
        statusText(status, translate) ?? (canPickFile ? null : t('settings.matchSongs.pickFileUnavailable'));

    const selectEntry = (entry: OldEntryView) => {
        setEntryId(entry.id);
        setSongId(null);
        setCandidateQuery('');
        setStatus(null);
    };

    const selectCandidate = (id: string) => {
        setSongId(id);
        setCandidateQuery('');
        setStatus(null);
    };

    const confirm = async () => {
        if (
            activeEntry === null || songId === null || !previewReady || claimingRef.current
            || adopting || busy || deleting || pendingDelete !== null || mergingRef.current
        ) return;
        const claimedTitle = activeEntry.title;
        claimingRef.current = true;
        setBusy(true);
        setStatus(null);
        try {
            const result = await matchSongForEntry(songId, activeEntry);
            if (!result.ok) {
                setStatus({ kind: 'failed', reason: result.reason });
                return;
            }
            setStatus({ kind: 'done', title: claimedTitle });
            setEntryId(null);
            setSongId(null);
            setPreview(IDLE_PREVIEW);
        } finally {
            claimingRef.current = false;
            setBusy(false);
            await load();
        }
    };

    const confirmDelete = async () => {
        const target = pendingDelete;
        if (target === null || deleting || adopting || busy || claimingRef.current || mergingRef.current) return;
        setDeleting(true);
        try {
            const ok = await deleteOldEntry(target.kind, target.id);
            if (!ok) {
                setStatus({ kind: 'delete-failed' });
                return;
            }
            if (entryId === target.id) {
                setEntryId(null);
                setSongId(null);
                setPreview(IDLE_PREVIEW);
            }
            setStatus(null);
        } catch {
            setStatus({ kind: 'delete-failed' });
        } finally {
            // 失败也要重读：本地不留一个“看起来删掉了”的列表。
            setPendingDelete(null);
            setDeleting(false);
            await load();
        }
    };

    const duplicateGroup = groups?.find(group => groupKey(group) === groupId) ?? null;
    const duplicateMembers = React.useMemo(() => {
        if (duplicateGroup === null) return [];
        return duplicateGroup.songs;
    }, [duplicateGroup]);

    React.useEffect(() => {
        if (
            tab !== 'duplicates'
            || keepId === null
            || duplicateGroup === null
            || duplicateGroup.songs.length < 2
            || !duplicateGroup.songs.some(song => song.id === keepId)
        ) {
            setMergePreview(IDLE_MERGE_PREVIEW);
            return;
        }
        const key = groupKey(duplicateGroup);
        const mergeIds = duplicateGroup.songs.filter(song => song.id !== keepId).map(song => song.id);
        let cancelled = false;
        setMergePreview({ status: 'loading', data: null, keepId, groupId: key });
        previewMergeSongGroup({ keepId, mergeIds })
            .then(data => {
                if (cancelled) return;
                setMergePreview({
                    status: data ? 'ready' : 'missing',
                    data,
                    keepId,
                    groupId: key,
                });
            })
            .catch(() => {
                if (cancelled) return;
                setMergePreview({ status: 'missing', data: null, keepId, groupId: key });
                setStatus({ kind: 'failed', reason: 'error' });
            });
        return () => {
            cancelled = true;
        };
    }, [tab, keepId, duplicateGroup]);

    const mergePreviewReady =
        mergePreview.status === 'ready' &&
        mergePreview.data !== null &&
        mergePreview.keepId === keepId &&
        mergePreview.groupId === groupId;
    const previewData = mergePreviewReady ? mergePreview.data : null;

    const confirmMerge = async () => {
        if (
            !previewData || keepId === null || duplicateGroup === null || mergingRef.current
            || adopting || busy || deleting || claimingRef.current
        ) return;
        const mergeIds = duplicateGroup.songs.filter(song => song.id !== keepId).map(song => song.id);
        if (mergeIds.length === 0) return;
        const shown = previewData;
        mergingRef.current = true;
        setMergeBusy(true);
        setStatus(null);
        try {
            const fresh = await previewMergeSongGroup({ keepId, mergeIds });
            if (fresh === null) {
                setStatus({ kind: 'stale' });
                setMergePreview({ status: 'missing', data: null, keepId, groupId: groupId });
                return;
            }
            if (previewSignature(fresh) !== previewSignature(shown)) {
                setStatus({ kind: 'stale' });
                setMergePreview({ status: 'ready', data: fresh, keepId, groupId: groupId });
                return;
            }
            const result = await mergeSongGroup({ keepId, mergeIds });
            if (!result.ok) {
                setStatus({ kind: 'failed', reason: result.reason });
            } else {
                setStatus({ kind: 'done', title: shown.keptFileName || shown.keptFilePath });
            }
            setGroupId(null);
            setKeepId(null);
            setMergePreview(IDLE_MERGE_PREVIEW);
        } catch {
            setStatus({ kind: 'failed', reason: 'error' });
        } finally {
            mergingRef.current = false;
            setMergeBusy(false);
            await load();
        }
    };

    const selectDuplicateGroup = (group: SongDuplicateGroup) => {
        const suggested = group.songs.find(song => song.id === group.suggestedKeepId) ?? group.songs[0];
        setGroupId(groupKey(group));
        setKeepId(suggested.id);
        setMergePreview(IDLE_MERGE_PREVIEW);
        setStatus(null);
    };

    const switchTab = (next: 'match' | 'duplicates') => {
        setTab(next);
        setStatus(null);
        if (next === 'duplicates' && groups && groups.length > 0 && groupId === null) {
            selectDuplicateGroup(groups[0]);
        }
    };

    const pickFile = async () => {
        if (picking) return;
        const pick = window.electron?.pickSongDocketFile;
        if (typeof pick !== 'function') {
            setStatus({ kind: 'pick-unavailable' });
            return;
        }
        setPicking(true);
        setStatus(null);
        try {
            const picked = await pick();
            if (!picked || typeof picked.path !== 'string' || picked.path.trim() === '') {
                setStatus({ kind: 'pick-failed' });
                return;
            }
            const matched = songs?.find(song => pathsMatchSong(picked.path, song)) ?? null;
            if (matched === null) {
                setStatus({ kind: 'pick-missing' });
                return;
            }
            setSongId(matched.id);
            setCandidateQuery('');
            setStatus({ kind: 'pick-selected', name: matched.fileName || matched.title });
        } catch {
            setStatus({ kind: 'pick-failed' });
        } finally {
            setPicking(false);
        }
    };

    return (
        <FloatingPanelFrame
            id="song-match"
            open={isOpen}
            onClose={onClose}
            isDaylight={isDaylight}
            label={t('settings.matchSongs.title')}
            testId="song-match-dialog"
            className="w-[1120px] h-[min(86vh,760px)] gap-2 p-0"
        >
            {/* 实底：.fpf 自己的 0.82 玻璃会让壁纸透上来，叠字就出在这里。 */}
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -z-10 rounded-[13px] bg-[rgba(22,20,28,0.95)]"
            />
            <div
                className="relative flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3"
                style={SURFACE_STYLE}
                data-song-match-surface=""
            >
                <FloatingPanelHeader
                    title={t('settings.matchSongs.title')}
                    onClose={onClose}
                    closeLabel={t('ui.close')}
                />
                <div className="flex shrink-0 items-center gap-2 px-1">
                    <p className="flex-1 text-[10.5px] leading-[15px] text-[color:var(--st-t3)]">
                        {t('settings.matchSongs.note')}
                    </p>
                    <button
                        type="button"
                        onClick={() => void adoptMissing()}
                        disabled={adopting || allSongs === null || adoptableCount === 0}
                        className="shrink-0 rounded-md border border-[color:var(--st-line)] px-2.5 py-1 text-[11px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] disabled:cursor-not-allowed disabled:opacity-40"
                        data-song-match-adopt=""
                    >
                        {adopting
                            ? t('settings.matchSongs.autoAdoptBusy')
                            : t('settings.matchSongs.autoAdopt', { count: adoptableCount })}
                    </button>
                </div>
                <div className="flex shrink-0 gap-1 rounded-lg border border-[color:var(--st-line)] p-1" role="tablist">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'match'}
                        onClick={() => switchTab('match')}
                        className={`flex-1 rounded-md px-3 py-1.5 text-[11.5px] ${tab === 'match' ? 'bg-[var(--st-fill)] text-[color:var(--st-t1)]' : 'text-[color:var(--st-t3)]'}`}
                        data-song-match-tab="match"
                    >
                        {t('settings.matchSongs.tabMatch')}
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'duplicates'}
                        onClick={() => switchTab('duplicates')}
                        className={`flex-1 rounded-md px-3 py-1.5 text-[11.5px] ${tab === 'duplicates' ? 'bg-[var(--st-fill)] text-[color:var(--st-t1)]' : 'text-[color:var(--st-t3)]'}`}
                        data-song-match-tab="duplicates"
                    >
                        {t('settings.matchSongs.tabDuplicates')}
                    </button>
                </div>

                {tab === 'duplicates' ? (
                    <div className="flex min-h-0 flex-1 gap-2" data-song-match-duplicates="">
                        <Column title={t('settings.matchSongs.duplicatesColumn')} count={groups?.length ?? 0} className="w-[300px] shrink-0" testId="duplicate-groups">
                            <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
                                {groups === null && loading ? (
                                    <p className="px-2 py-3 text-center text-[11px] text-[color:var(--st-t3)]">{t('settings.matchSongs.loading')}</p>
                                ) : null}
                                {groups !== null && groups.length === 0 ? (
                                    <p className="px-2 py-3 text-center text-[11px] leading-[17px] text-[color:var(--st-t3)]">{t('settings.matchSongs.noDuplicates')}</p>
                                ) : null}
                                {groups?.map((group, index) => (
                                    <button
                                        key={groupKey(group)}
                                        type="button"
                                        onClick={() => selectDuplicateGroup(group)}
                                        className={`mb-1 w-full rounded-md px-2 py-2 text-left text-[11px] ${groupKey(group) === groupId ? 'bg-[var(--st-fill)] text-[color:var(--st-t1)]' : 'text-[color:var(--st-t2)]'}`}
                                        data-song-dup-group={groupKey(group)}
                                    >
                                        <div className="font-medium">{t('settings.matchSongs.groupLabel', { n: index + 1 })} · {group.songs.length}</div>
                                        <div className="truncate text-[color:var(--st-t3)]">{group.songs[0]?.title || t('settings.matchSongs.untitled')}</div>
                                        <div className="text-[10px] text-[color:var(--st-t3)]">{t(`settings.matchSongs.dupConfidence.${group.confidence}`)}</div>
                                    </button>
                                ))}
                            </div>
                        </Column>
                        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
                            {duplicateGroup === null ? (
                                <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg border border-dashed border-[color:var(--st-line)] px-8 text-center text-[11.5px] leading-[18px] text-[color:var(--st-t3)]">
                                    {t('settings.matchSongs.selectDuplicateHint')}
                                </div>
                            ) : (
                                <>
                                    <p className="shrink-0 text-[10.5px] leading-[15px] text-[color:var(--st-t3)]">{t('settings.matchSongs.duplicatesNote')}</p>
                                    {duplicateGroup.hasIndirectPairs ? (
                                        <p className="shrink-0 text-[10.5px] leading-[15px] text-[#ffd08a]" data-song-dup-indirect="">
                                            {t('settings.matchSongs.dupIndirectHint')}
                                        </p>
                                    ) : null}
                                    {duplicateGroup.pairs.length > 0 ? (
                                        <div className="max-h-24 shrink-0 overflow-y-auto rounded-lg border border-[color:var(--st-line)] px-2 py-1 text-[10.5px] leading-[15px] text-[color:var(--st-t3)]" data-song-dup-pairs="">
                                            {duplicateGroup.pairs.map(pair => {
                                                const left = duplicateMembers.find(song => song.id === pair.leftId);
                                                const right = duplicateMembers.find(song => song.id === pair.rightId);
                                                return (
                                                    <div key={`${pair.leftId}|${pair.rightId}`} data-song-dup-pair={`${pair.leftId}|${pair.rightId}`}>
                                                        {left?.title || t('settings.matchSongs.untitled')}
                                                        {' ↔ '}
                                                        {right?.title || t('settings.matchSongs.untitled')}
                                                        {' · '}
                                                        {pair.evidence.map(reason => t(`settings.matchSongs.dupEvidence.${reason}`)).join(' / ')}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : null}
                                    <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-[color:var(--st-line)] p-2">
                                        {duplicateMembers.map(song => {
                                            const parts = songParts(song);
                                            const isKept = keepId === song.id;
                                            return (
                                                <div key={song.id} className={`mb-2 rounded-md border p-2 text-[11px] ${isKept ? 'border-[color:var(--st-accent)]' : 'border-[color:var(--st-line)]'}`} data-song-dup-member={song.id}>
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="truncate font-medium text-[color:var(--st-t1)]">{parts.title || t('settings.matchSongs.untitled')}</span>
                                                        <div className="flex shrink-0 gap-1">
                                                            <button
                                                                type="button"
                                                                data-song-dup-keep={song.id}
                                                                onClick={() => {
                                                                    setKeepId(song.id);
                                                                    setMergePreview(IDLE_MERGE_PREVIEW);
                                                                    setStatus(null);
                                                                }}
                                                                className={`rounded px-2 py-0.5 ${isKept ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]' : 'border border-[color:var(--st-line)] text-[color:var(--st-t2)]'}`}
                                                            >
                                                                {t('settings.matchSongs.keepThis')}
                                                            </button>
                                                        </div>
                                                    </div>
                                                    <div className="mt-1 text-[color:var(--st-t2)]">{[parts.artists, parts.album].filter(Boolean).join(' · ') || t('settings.matchSongs.noArtist')}</div>
                                                    <div className="mt-1 break-all text-[10.5px] text-[color:var(--st-t3)]">{song.filePath}</div>
                                                    <div className="mt-1 text-[10.5px] text-[color:var(--st-t3)]">
                                                        {t('settings.matchSongs.dupMeta', {
                                                            duration: Math.round(song.duration / 1000),
                                                            size: Math.round(song.fileSize / 1048576 * 10) / 10,
                                                            plays: song.playCount ?? 0,
                                                            rating: songRatings.get(song.id) ?? '—',
                                                        })}
                                                    </div>
                                                    {!isKept ? (
                                                        <div className="mt-1 text-[10px] text-[color:var(--st-t3)]">
                                                            {t('settings.matchSongs.willBeMerged')}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div className="shrink-0 rounded-lg border border-[color:var(--st-line)] px-3 py-2" data-song-merge-preview={mergePreview.status}>
                                        <p className="text-[11px] leading-[17px] text-[color:var(--st-t2)]">
                                            {mergePreview.status === 'loading'
                                                ? t('settings.matchSongs.mergePreviewLoading')
                                                : previewData !== null
                                                    ? t('settings.matchSongs.mergePreviewLine', {
                                                        kept: previewData.keptFileName,
                                                        count: previewData.absorbedCount,
                                                        plays: previewData.playCount,
                                                        playlists: previewData.playlistEntries,
                                                        history: previewData.historyEvents,
                                                        ratings: previewData.ratingAfter.join(', ') || t('settings.matchSongs.none'),
                                                    })
                                                    : t('settings.matchSongs.mergePreviewMissing')}
                                        </p>
                                    </div>
                                    <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[color:var(--st-line)] pt-2">
                                        <button
                                            type="button"
                                            onClick={() => void confirmMerge()}
                                            disabled={!mergePreviewReady || mergeBusy || adopting}
                                            className="rounded-md bg-[var(--st-accent)] px-3 py-1 text-[11px] font-medium text-[color:var(--st-on-accent)] disabled:cursor-not-allowed disabled:opacity-40"
                                            data-song-merge-confirm=""
                                        >
                                            {mergeBusy ? t('settings.matchSongs.confirming') : t('settings.matchSongs.mergeConfirm')}
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                ) : (
                    <div className="flex min-h-0 flex-1 gap-2">
                        <Column
                            title={t('settings.matchSongs.docketsColumn')}
                            count={oldEntries?.length ?? 0}
                            note={loadFailed ? t('settings.matchSongs.loadFailed') : undefined}
                            className="w-[360px] shrink-0"
                            testId="dockets"
                        >
                            <ColumnSearch
                                value={docketQuery}
                                placeholder={t('settings.matchSongs.searchDockets')}
                                scope="dockets"
                                className={FIELD_CLASS}
                                onChange={setDocketQuery}
                            />
                            <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2" data-song-match-dockets="">
                                {oldEntries === null && loading ? (
                                    <p className="px-2 py-3 text-center text-[11px] text-[color:var(--st-t3)]">
                                        {t('settings.matchSongs.loading')}
                                    </p>
                                ) : null}
                                {oldEntries !== null && oldEntries.length === 0 ? (
                                    <p className="px-2 py-3 text-center text-[11px] leading-[17px] text-[color:var(--st-t3)]">
                                        {t('settings.matchSongs.emptyDockets')}
                                    </p>
                                ) : null}
                                {oldEntries !== null && oldEntries.length > 0 && filteredEntries.length === 0 ? (
                                    <p className="px-2 py-3 text-center text-[11px] text-[color:var(--st-t3)]">
                                        {t('settings.matchSongs.emptySearch')}
                                    </p>
                                ) : null}
                                {groupedEntries.map(group => (
                                    <div key={group.kind} data-song-match-group={group.kind}>
                                        <p className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--st-t3)]">
                                            {t(`settings.matchSongs.oldKind.${group.kind}`)}
                                        </p>
                                        {group.entries.map(entry => (
                                            <OldEntryRow
                                                key={entry.id}
                                                entry={entry}
                                                selected={entry.id === entryId}
                                                locale={locale}
                                                t={translate}
                                                onSelect={selectEntry}
                                                onDelete={selected => {
                                                    void previewOldEntryDelete(selected.kind, selected.id)
                                                        .then(preview => { if (preview) setPendingDelete(preview); })
                                                        .catch(() => setStatus({ kind: 'delete-failed' }));
                                                }}
                                            />
                                        ))}
                                    </div>
                                ))}
                            </div>
                        </Column>

                        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
                            {activeEntry === null ? (
                                <div
                                    className="flex min-h-0 flex-1 items-center justify-center rounded-lg border border-dashed border-[color:var(--st-line)] px-8 text-center text-[11.5px] leading-[18px] text-[color:var(--st-t3)]"
                                    data-song-match-empty=""
                                >
                                    {t('settings.matchSongs.selectDocketHint')}
                                </div>
                            ) : (
                                <>
                                    <OldEntryDetail entry={activeEntry} locale={locale} t={translate} />

                                    <section
                                        className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[color:var(--st-line)]"
                                        data-song-match-candidates=""
                                    >
                                        <div className="flex shrink-0 items-baseline justify-between px-3 pt-2 pb-1">
                                            <span className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--st-t3)]">
                                                {t('settings.matchSongs.candidatesTitle')}
                                            </span>
                                        </div>
                                        <ColumnSearch
                                            value={candidateQuery}
                                            placeholder={t('settings.matchSongs.searchCandidates')}
                                            scope="candidates"
                                            className={FIELD_CLASS}
                                            onChange={setCandidateQuery}
                                        />
                                        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                                            {displayedCandidates.length === 0 ? (
                                                <p className="px-1 py-3 text-[11px] leading-[17px] text-[color:var(--st-t3)]">
                                                    {searchingCandidates
                                                        ? t('settings.matchSongs.searchCandidatesEmpty', { query: candidateQuery.trim() })
                                                        : t('settings.matchSongs.candidatesNone')}
                                                </p>
                                            ) : (
                                                displayedCandidates.map(entry => (
                                                    <CandidateRow
                                                        key={entry.song.id}
                                                        song={entry.song}
                                                        score={entry.score}
                                                        pinned={entry.pinned}
                                                        fingerprint={entry.fingerprint}
                                                        selected={entry.song.id === songId}
                                                        locale={locale}
                                                        t={translate}
                                                        onSelect={selectCandidate}
                                                    />
                                                ))
                                            )}
                                        </div>
                                    </section>

                                    <div
                                        className="shrink-0 rounded-lg border border-[color:var(--st-line)] px-3 py-2"
                                        data-song-match-preview=""
                                    >
                                        <p className="text-[11px] leading-[17px] text-[color:var(--st-t2)]" data-song-match-preview-text={preview.status}>
                                            {preview.status === 'loading'
                                                ? t('settings.matchSongs.previewLoading')
                                                : preview.status === 'missing'
                                                    ? t('settings.matchSongs.previewMissing')
                                                    : (previewText ?? t('settings.matchSongs.previewIdle'))}
                                        </p>
                                        {activeEntry.kind === 'hidden' ? (
                                            <p className="mt-1 text-[10.5px] leading-[15px] text-[#ffd08a]" data-song-match-hidden-warning="">
                                                {t('settings.matchSongs.hiddenMergeWarning')}
                                            </p>
                                        ) : null}
                                    </div>
                                </>
                            )}

                            <div className="flex shrink-0 flex-col gap-1.5 border-t border-[color:var(--st-line)] pt-2">
                                <p
                                    className={`min-h-[16px] text-[11px] leading-[16px] ${
                                        status ? STATUS_TONE[status.kind] : 'text-[color:var(--st-t3)]'
                                    }`}
                                    data-song-match-status=""
                                >
                                    {statusLine ?? ''}
                                </p>
                                <div className="flex items-center justify-end gap-2">
                                    <button
                                        type="button"
                                        onClick={() => void pickFile()}
                                        disabled={!canPickFile || picking || activeEntry === null || songs === null}
                                        className="rounded-md border border-[color:var(--st-line)] px-2.5 py-1 text-[11px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] disabled:cursor-not-allowed disabled:opacity-40"
                                        data-song-match-pick=""
                                    >
                                        {picking ? t('settings.matchSongs.pickFileBusy') : t('settings.matchSongs.pickFile')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={onClose}
                                        className="rounded-md px-2.5 py-1 text-[11px] text-[color:var(--st-t3)] transition-colors hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                                    >
                                        {t('ui.close')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void confirm()}
                                        disabled={!previewReady || busy || adopting}
                                        className="rounded-md bg-[var(--st-accent)] px-3 py-1 text-[11px] font-medium text-[color:var(--st-on-accent)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                                        data-song-match-confirm=""
                                    >
                                        {busy ? t('settings.matchSongs.confirming') : t('settings.matchSongs.confirm')}
                                    </button>
                                </div>
                                <p className="text-[10px] leading-[14px] text-[color:var(--st-t3)]">
                                    {t('settings.matchSongs.confirmNote')}
                                </p>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            <ConfirmDialog
                isOpen={pendingDelete !== null}
                title={t('settings.matchSongs.deleteEntryTitle')}
                description={
                    pendingDelete
                        ? t('settings.matchSongs.deleteEntryNote', {
                            title: pendingDelete.title,
                            kind: t(`settings.matchSongs.oldKind.${pendingDelete.kind}`),
                            plays: pendingDelete.playEvents,
                            playlists: pendingDelete.playlistEntries,
                            ratings: pendingDelete.ratingShelves.join(', ') || t('settings.matchSongs.none'),
                            hidden: pendingDelete.isHiddenByUser ? t('settings.matchSongs.hiddenTag') : t('settings.matchSongs.none'),
                        })
                        : undefined
                }
                confirmText={t('settings.matchSongs.deleteEntry')}
                confirmVariant="danger"
                isDaylight={isDaylight}
                onConfirm={() => void confirmDelete()}
                onClose={() => {
                    if (!deleting) setPendingDelete(null);
                }}
            />
        </FloatingPanelFrame>
    );
};

export default SongMatchDialog;
