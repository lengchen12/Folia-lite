// src/components/song-dockets/SongMatchDialog.tsx
// 「匹配旧歌曲」面板：左边只放数据库里的旧条目——已删除的档案（SongDocket）与文件缺失
// 但仍在库里的行，右边放选中条目的详情、可能对应的曲库文件，以及认领预演。曲库本身不占
// 一列——用户是从旧条目出发找文件，不是把两个列表并排比对。
//
// 认领是唯一的写库动作，要过三步：选中候选 → 预演（previewSongMatch）→ 点确认
// （matchSongToDocket）。缺失行走对应的 previewSongToMissingRow / matchSongToMissingRow。
// 删除档案走 ConfirmDialog；删除失败只报错并重读，不在本地假装删掉。缺失行没有删除按钮。
import React from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalSongs } from '../../services/db';
import type { LocalSong } from '../../types';
import {
    deleteSongDocket,
    listSongDockets,
    matchSongToDocket,
    matchSongToMissingRow,
    previewSongMatch,
    previewSongToMissingRow,
    type SongDocket,
    type SongMatchPreview,
    type SongMatchResult,
} from '../../services/library/songDockets';
import { FIELD_CLASS } from '../modal/settings/kit/TextField';
import { settingsTokens } from '../modal/settings/kit/kitTheme';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { useGlassDaylight } from '../glass/useGlassDaylight';
import ConfirmDialog from '../shared/ConfirmDialog';
import { CandidateRow, Column, ColumnSearch, OldEntryDetail, OldEntryRow, type TFn } from './SongMatchRows';
import {
    haystack,
    oldEntryFromDocket,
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
    failed: 'text-[#ffb4b4]',
    'delete-failed': 'text-[#ffb4b4]',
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
    const [dockets, setDockets] = React.useState<SongDocket[] | null>(null);
    const [missingSongs, setMissingSongs] = React.useState<LocalSong[] | null>(null);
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
    const [pendingDelete, setPendingDelete] = React.useState<SongDocket | null>(null);
    const [deleting, setDeleting] = React.useState(false);
    const claimingRef = React.useRef(false);

    const load = React.useCallback(async () => {
        setLoading(true);
        setLoadFailed(false);
        try {
            const [library, archive] = await Promise.all([
                getLocalSongs({ includeMissing: true }),
                listSongDockets(),
            ]);
            const nextSongs = library.filter(song => song.availability !== 'missing')
                .sort((a, b) => b.addedAt - a.addedAt);
            const nextMissing = library.filter(song => song.availability === 'missing')
                .sort((a, b) => (b.missingDetectedAt ?? b.addedAt) - (a.missingDetectedAt ?? a.addedAt));
            const nextDockets = [...archive].sort((a, b) => b.deletedAt - a.deletedAt);
            setSongs(nextSongs);
            setDockets(nextDockets);
            setMissingSongs(nextMissing);
            return { songs: nextSongs, dockets: nextDockets, missingSongs: nextMissing };
        } catch {
            setLoadFailed(true);
            return null;
        } finally {
            setLoading(false);
        }
    }, []);

    // 每次打开都重新读：别的地方可能已经认领/删过档案。
    React.useEffect(() => {
        if (!isOpen) return;
        setEntryId(null);
        setSongId(null);
        setDocketQuery('');
        setCandidateQuery('');
        setStatus(null);
        setPendingDelete(null);
        setPreview(IDLE_PREVIEW);
        claimingRef.current = false;
        void load();
    }, [isOpen, load]);

    const oldEntries = React.useMemo(() => {
        if (dockets === null || missingSongs === null) return null;
        return [
            ...dockets.map(oldEntryFromDocket),
            ...missingSongs.map(oldEntryFromMissingSong),
        ].sort((a, b) => (b.lostAt ?? b.addedAt ?? 0) - (a.lostAt ?? a.addedAt ?? 0));
    }, [dockets, missingSongs]);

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

    const candidates = React.useMemo(() => {
        if (activeEntry === null || songs === null) return [];
        if (activeEntry.kind === 'docket') {
            const docket = dockets?.find(entry => entry.id === activeEntry.id);
            return docket ? rankDocketCandidates(songs, docket, songId) : [];
        }
        const missing = missingSongs?.find(song => song.id === activeEntry.id);
        return missing ? rankMissingCandidates(songs, missing, songId) : [];
    }, [activeEntry, dockets, missingSongs, songs, songId]);

    // Top candidates can miss a row when the rename was deep (title + album + featured artist).
    // Searching is the deterministic fallback: it covers the whole present library, not the top 6.
    const candidateSearch = React.useMemo(() => {
        const needle = candidateQuery.trim().toLocaleLowerCase();
        if (needle === '' || songs === null) return [];
        return songs
            .filter(song => `${haystack(songParts(song))} ${song.fileName.toLocaleLowerCase()}`.includes(needle))
            .slice(0, 60)
            .map(song => ({ song, score: null as number | null, pinned: false }));
    }, [candidateQuery, songs]);
    const searchingCandidates = candidateQuery.trim() !== '';
    const displayedCandidates: { song: LocalSong; score: number | null; pinned: boolean }[] = searchingCandidates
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
        if (activeEntry === null || songId === null || !previewReady || claimingRef.current) return;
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
        if (target === null || deleting) return;
        setDeleting(true);
        try {
            const ok = await deleteSongDocket(target.id);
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
                <p className="shrink-0 px-1 text-[10.5px] leading-[15px] text-[color:var(--st-t3)]">
                    {t('settings.matchSongs.note')}
                </p>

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
                            {filteredEntries.map(entry => (
                                <OldEntryRow
                                    key={entry.id}
                                    entry={entry}
                                    selected={entry.id === entryId}
                                    locale={locale}
                                    t={translate}
                                    onSelect={selectEntry}
                                    onDelete={entry.kind === 'docket' ? selected => {
                                        const docket = dockets?.find(item => item.id === selected.id);
                                        if (docket) setPendingDelete(docket);
                                    } : undefined}
                                />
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
                                    disabled={!previewReady || busy}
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
            </div>

            <ConfirmDialog
                isOpen={pendingDelete !== null}
                title={t('settings.matchSongs.deleteDocketTitle')}
                description={
                    pendingDelete
                        ? t('settings.matchSongs.deleteDocketNote', { title: oldEntryFromDocket(pendingDelete).title })
                        : undefined
                }
                confirmText={t('settings.matchSongs.deleteDocket')}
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
