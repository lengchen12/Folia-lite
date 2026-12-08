import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, FileText, Loader2, Search, Sparkles, UserRound } from 'lucide-react';
import {
    ARTIST_WORKSPACE_FILTERS,
    filterArtistWorkspaceRows,
    loadArtistMemberSongs,
    loadArtistWorkspace,
    type ArtistWorkspaceData,
    type ArtistWorkspaceFilter,
    type ArtistWorkspaceRow,
} from '../../services/metadata/artistWorkspace';
import { pickPlausiblePhotos } from '../../services/metadata/artistBatch';
import { librarySongTitles, loadArtistSongPicks } from '../../services/metadata/artistSongPicks';
import {
    downloadArtistPhotoFor,
    saveArtistProfile,
    searchArtistPhotosFor,
} from '../../services/artistInfo';
import { useArtistInfoVersion } from '../../services/useArtistInfo';
import { useMetadataWorkspaceStore } from '../../stores/useMetadataWorkspaceStore';
import ArtistIdentityEditor from './ArtistIdentityEditor';
import ArtistInfoEditor from './ArtistInfoEditor';
import { Btn, Hint } from './ui';

// src/components/metadata-workspace/ArtistsSection.tsx
// 工作台第三区：左边是歌手清单（歌数），右边是选中那位的照片、简介，最下面是低频的身份操作。
// 批量两件事：联网找图为每位存几张、串行生成简介并逐条写入。

const FILTER_LABEL_KEYS: Record<ArtistWorkspaceFilter, string> = {
    all: 'metadataWorkspace.artistsAll',
    'without-bio': 'metadataWorkspace.artistsWithoutBio',
    'without-photo': 'metadataWorkspace.artistsWithoutPhoto',
};

/** 批量联网找图：一次两位歌手并发地「找」，但下载是串行的（见 queuedDownload）。 */
const PHOTO_SEARCH_CONCURRENCY = 2;
/** 每位歌手自动存几张。 */
const PHOTO_BATCH_LIMIT = 5;
/** 一次批量最多送几位歌手去联网找图；勾多了也只处理前几位。 */
const PHOTO_BATCH_ARTISTS = 3;
/** 一次批量最多生成几条简介；勾多了也只处理前几条。 */
const BIO_BATCH_LIMIT = 10;
/** 两次下载之间歇一下。图站（Wikimedia/Bing/DDG）对并发很敏感，串行加间隔比并行撞 429 快。 */
const DOWNLOAD_GAP_MS = 350;

/** 在「正在处理的 id 集合」里加/删一个人，返回新集合（React 只认新对象）。 */
const withMember = (current: ReadonlySet<string>, entityId: string, on: boolean): ReadonlySet<string> => {
    const next = new Set(current);
    if (on) next.add(entityId);
    else next.delete(entityId);
    return next;
};

const ArtistsSection: React.FC = () => {
    const { t, i18n } = useTranslation();
    const [data, setData] = useState<ArtistWorkspaceData | null>(null);
    const [loading, setLoading] = useState(false);
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<ArtistWorkspaceFilter>('all');
    const [selected, setSelected] = useState<string | null>(null);
    const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
    const [batchNote, setBatchNote] = useState<string | null>(null);
    const [batchBusy, setBatchBusy] = useState(false);
    // 每个歌手自己的「正在处理」标记：行上的图标要变成转圈，而不是只有底下一条总进度。
    const [photoBusyIds, setPhotoBusyIds] = useState<ReadonlySet<string>>(new Set());
    const [bioBusyIds, setBioBusyIds] = useState<ReadonlySet<string>>(new Set());
    // 所有下载排成一条队：只有上一张落盘了才发下一张。
    const downloadChain = useRef<Promise<unknown>>(Promise.resolve());
    const infoVersion = useArtistInfoVersion();
    const focusArtistId = useMetadataWorkspaceStore(state => state.focusArtistId);
    const clearFocusedArtist = useMetadataWorkspaceStore(state => state.clearFocusedArtist);

    /** silent：批量跑到一半时只换数字，不闪「重新读取」。 */
    const reload = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        try {
            const next = await loadArtistWorkspace();
            setData(next);
            setSelected(current => (current && next.rows.some(row => row.entityId === current) ? current : next.rows[0]?.entityId ?? null));
        } finally {
            if (!silent) setLoading(false);
        }
    }, []);

    // data 每次 reload 都会换新对象；放进下面那个 effect 的依赖会自激，所以用 ref 读最新值。
    const dataRef = useRef(data);
    dataRef.current = data;

    useEffect(() => {
        if (!data) void reload();
    }, [data, reload]);

    // 存了照片或简介之后行上的计数要跟着变，否则左栏一直显示旧数字。
    useEffect(() => {
        if (!dataRef.current) return;
        void reload();
        // reload 只在 infoVersion 变化时重跑；data 变化不该触发第二次。
         
    }, [infoVersion, reload]);

    // 从歌手页或集合菜单的「编辑」进来时，直接落到那位身上；筛选与搜索先清掉，
    // 否则他可能正被「缺照片」之类的条件挡在外面，看起来就是「点了没反应」。
    useEffect(() => {
        if (!focusArtistId) return;
        setSelected(focusArtistId);
        setFilter('all');
        setQuery('');
        clearFocusedArtist();
    }, [clearFocusedArtist, focusArtistId]);

    const rows = useMemo(
        () => (data ? filterArtistWorkspaceRows(data.rows, { query, filter }) : []),
        [data, filter, query],
    );
    // 选中的人可能刚刚被当前筛选排除掉（加了照片就不算「缺照片」了）。这时不能跳到别人身上，
    // 否则看起来就是「一保存，编辑的东西就没了」。所以退一步在未筛选的全表里找他。
    const pinned = selected ? data?.rows.find(row => row.entityId === selected) : undefined;
    // rows 可能一条都没有，这时 active 真的是 undefined；用 at(0) 让类型带上 undefined，下面的守卫才不是冗余的。
    const active = rows.find(row => row.entityId === selected) ?? pinned ?? rows.at(0);

    const checkedRows = useMemo(
        () => (data ? data.rows.filter(row => checked.has(row.entityId)) : []),
        [checked, data],
    );

    const toggleChecked = (entityId: string) => {
        setChecked((current) => {
            const next = new Set(current);
            if (next.has(entityId)) next.delete(entityId);
            else next.add(entityId);
            return next;
        });
    };

    /** 选中的歌手；一个都没勾就用当前这位，免得按钮点了没反应。 */
    const targets = useCallback((): ArtistWorkspaceRow[] => (
        checkedRows.length > 0 ? checkedRows : active ? [active] : []
    ), [active, checkedRows]);

    /** 串行下载：同一时刻只发一条请求，失败只是这一张没有，不影响后面的。 */
    const queuedDownload = useCallback((entityId: string, candidate: Parameters<typeof downloadArtistPhotoFor>[1]) => {
        const run = downloadChain.current.then(async () => {
            await new Promise(resolve => { setTimeout(resolve, DOWNLOAD_GAP_MS); });
            return downloadArtistPhotoFor(entityId, candidate).catch(() => null);
        });
        downloadChain.current = run.catch(() => null);
        return run;
    }, []);

    // 联网找图：只补「还没有照片」的人——已经有图的歌手不该被批量换掉，想换就手动换。
    // 候选先按分辨率与比例筛，取前几张；下载走串行队列，不再让两位歌手同时撞图站。
    const searchPhotos = useCallback(async () => {
        const list = targets().filter(row => row.photoCount === 0).slice(0, PHOTO_BATCH_ARTISTS);
        if (list.length === 0) return;
        setBatchBusy(true);
        setBatchNote(null);
        let saved = 0;
        const queue = [...list];
        const worker = async () => {
            for (;;) {
                const row = queue.shift();
                if (!row) return;
                setPhotoBusyIds(current => withMember(current, row.entityId, true));
                try {
                    const candidates = await searchArtistPhotosFor(row.name, { language: i18n.language, limit: 12 })
                        .catch(() => []);
                    const picked = pickPlausiblePhotos(candidates, { limit: PHOTO_BATCH_LIMIT });
                    for (const candidate of picked) {
                        const photo = await queuedDownload(row.entityId, candidate);
                        if (photo) saved += 1;
                    }
                } finally {
                    setPhotoBusyIds(current => withMember(current, row.entityId, false));
                }
                await reload(true);
            }
        };
        try {
            await Promise.all(Array.from({ length: PHOTO_SEARCH_CONCURRENCY }, worker));
            setBatchNote(t('metadataWorkspace.artistsBatchPhotosSaved', { count: saved }));
            await reload();
        } finally {
            setBatchBusy(false);
        }
    }, [i18n.language, queuedDownload, reload, t, targets]);

    // 生成简介：串行跑，生成一条就写一条、覆盖旧的那份；中途停下也不丢已经写完的。
    // 一次最多送 10 位：勾得再多也只跑前 10 个，免得一口气把额度与时间都吃掉。
    const generateBios = useCallback(async () => {
        const list = targets().slice(0, BIO_BATCH_LIMIT);
        if (list.length === 0) return;
        setBatchBusy(true);
        setBatchNote(null);
        let saved = 0;
        let skipped = 0;
        try {
            for (const row of list) {
                setBioBusyIds(current => withMember(current, row.entityId, true));
                try {
                    const members = await loadArtistMemberSongs(row.entityId).catch(() => []);
                    if (members.length === 0) {
                        skipped += 1;
                        continue;
                    }
                    const picks = await loadArtistSongPicks(members);
                    const result = await window.electron?.generateArtistBio?.({
                        artistName: row.name,
                        songs: picks.map(pick => ({
                            title: pick.title,
                            playCount: pick.playCount,
                            completedCount: pick.completedCount,
                            liked: pick.liked,
                        })),
                        librarySongs: librarySongTitles(members),
                        language: i18n.language,
                    }).catch(() => null);
                    if (!result?.bio) {
                        skipped += 1;
                        continue;
                    }
                    await saveArtistProfile(row.entityId, result.bio, 'ai');
                    saved += 1;
                    await reload(true);
                } finally {
                    setBioBusyIds(current => withMember(current, row.entityId, false));
                }
            }
            setBatchNote(skipped > 0
                ? `${t('metadataWorkspace.artistsBatchBioDone', { count: saved })} · ${t('metadataWorkspace.artistsBatchSkipped', { count: skipped })}`
                : t('metadataWorkspace.artistsBatchBioDone', { count: saved }));
        } finally {
            setBatchBusy(false);
        }
    }, [i18n.language, reload, t, targets]);

    return (
        <div className="flex min-h-0 flex-1 gap-3" data-metadata-artists="">
            <div className="flex w-[300px] min-w-0 shrink-0 flex-col gap-2">
                <div className="flex items-center gap-1.5">
                    <label className="flex flex-1 items-center gap-1.5 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2 py-1">
                        <Search size={13} className="text-[color:var(--st-t3)]" />
                        <input
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder={t('metadataWorkspace.artistsSearch')}
                            className="w-full bg-transparent text-[12px] text-[color:var(--st-t1)] outline-none"
                            data-artist-search=""
                        />
                    </label>
                    <Btn onClick={() => { void reload(); }} disabled={loading} testId="metadata-artists-refresh">
                        {t('metadataWorkspace.refresh')}
                    </Btn>
                </div>
                <div className="flex flex-wrap gap-1">
                    {ARTIST_WORKSPACE_FILTERS.map(id => (
                        <button
                            key={id}
                            type="button"
                            onClick={() => setFilter(id)}
                            data-active={filter === id ? 'true' : 'false'}
                            className={`rounded-md px-2 py-1 text-[11.5px] transition-colors ${
                                filter === id
                                    ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                    : 'text-[color:var(--st-t3)] hover:bg-[var(--st-fill1)]'
                            }`}
                        >
                            {t(FILTER_LABEL_KEYS[id])}
                        </button>
                    ))}
                </div>
                <div className="flex flex-col gap-1.5 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] p-1.5">
                    <div className="flex items-center gap-2">
                        <span
                            className="rounded-md bg-[var(--st-fill2)] px-1.5 py-0.5 text-[11px] text-[color:var(--st-t2)]"
                            data-artist-checked={checkedRows.length}
                        >
                            {t('metadataWorkspace.artistsSelected', { count: checkedRows.length })}
                        </span>
                        {checkedRows.length > 0 ? (
                            <button
                                type="button"
                                onClick={() => setChecked(new Set())}
                                className="text-[11px] text-[color:var(--st-t3)] hover:text-[color:var(--st-t1)]"
                                data-artist-clear-selection=""
                            >
                                {t('metadataWorkspace.artistsClearSelection')}
                            </button>
                        ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Btn
                            icon={Search}
                            tone="outline"
                            onClick={() => { void searchPhotos(); }}
                            disabled={batchBusy}
                            testId="artists-batch-search"
                        >
                            {t('metadataWorkspace.artistsBatchSearch')}
                        </Btn>
                        <Btn
                            icon={Sparkles}
                            tone="outline"
                            onClick={() => { void generateBios(); }}
                            disabled={batchBusy}
                            testId="artists-batch-bios"
                        >
                            {t('metadataWorkspace.artistsBatchBios')}
                        </Btn>
                    </div>
                    <Hint>{t('metadataWorkspace.artistsBatchLimits', { photos: PHOTO_BATCH_ARTISTS, bios: BIO_BATCH_LIMIT })}</Hint>
                </div>
                {batchNote ? <Hint>{batchNote}</Hint> : null}
                <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-[color:var(--st-line)]">
                    {rows.length === 0 ? (
                        <div className="px-3 py-6 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('metadataWorkspace.artistsEmpty')}
                        </div>
                    ) : rows.map(row => {
                        const hasPhoto = row.photoCount > 0;
                        const hasBio = Boolean(row.bioExcerpt);
                        const photoBusy = photoBusyIds.has(row.entityId);
                        const bioBusy = bioBusyIds.has(row.entityId);
                        return (
                            <div
                                key={row.entityId}
                                data-active={active?.entityId === row.entityId ? 'true' : 'false'}
                                data-artist-row={row.entityId}
                                className={`flex w-full items-center gap-2 border-b border-[color:var(--st-line)] px-2.5 py-1.5 last:border-b-0 ${
                                    active?.entityId === row.entityId ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill1)]'
                                }`}
                            >
                                <button
                                    type="button"
                                    onClick={() => toggleChecked(row.entityId)}
                                    aria-pressed={checked.has(row.entityId)}
                                    aria-label={t('metadataWorkspace.artistsSelectOne')}
                                    data-artist-check={row.entityId}
                                    data-checked={checked.has(row.entityId) ? 'true' : 'false'}
                                    className={`flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                                        checked.has(row.entityId)
                                            ? 'border-[color:var(--st-accent)] bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                            : 'border-[color:var(--st-line2)] bg-transparent text-transparent hover:border-[color:var(--st-t3)]'
                                    }`}
                                >
                                    <Check size={11} strokeWidth={3} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelected(row.entityId)}
                                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                >
                                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-[color:var(--st-t1)]">{row.name}</span>
                                    <span className="flex shrink-0 items-center gap-1.5" data-artist-badges="">
                                        {photoBusy ? (
                                            <Loader2 size={12} className="animate-spin text-[color:var(--st-accent)]" data-artist-photo-busy="" />
                                        ) : (
                                            <UserRound
                                                size={12}
                                                data-artist-photo={hasPhoto ? 'on' : 'off'}
                                                className={hasPhoto ? 'text-[color:var(--st-accent)]' : 'text-[color:var(--st-t3)] opacity-45'}
                                            />
                                        )}
                                        {bioBusy ? (
                                            <Loader2 size={12} className="animate-spin text-[color:var(--st-accent)]" data-artist-bio-busy="" />
                                        ) : (
                                            <FileText
                                                size={12}
                                                data-artist-bio={hasBio ? 'on' : 'off'}
                                                className={hasBio ? 'text-[color:var(--st-accent)]' : 'text-[color:var(--st-t3)] opacity-45'}
                                            />
                                        )}
                                    </span>
                                    <span className="shrink-0 text-[11px] text-[color:var(--st-t3)]">
                                        {t('metadataWorkspace.artistsRowSongs', { songs: row.songCount })}
                                    </span>
                                </button>
                            </div>
                        );
                    })}
                </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-lg border border-[color:var(--st-line)] p-3">
                {active ? (
                    <>
                        <div className="text-[13px] font-medium text-[color:var(--st-t1)]" data-artist-title="">{active.name}</div>
                        <ArtistInfoEditor entityId={active.entityId} artistName={active.name} />
                        <ArtistIdentityEditor
                            entityId={active.entityId}
                            artistName={active.name}
                            otherArtists={data ? data.rows
                                .filter(row => row.entityId !== active.entityId)
                                .map(row => ({ id: row.entityId, name: row.name })) : []}
                            onChanged={async () => {
                                await reload();
                            }}
                        />
                    </>
                ) : (
                    <div className="px-3 py-6 text-center text-[12px] text-[color:var(--st-t3)]">
                        {t('metadataWorkspace.artistsPickOne')}
                    </div>
                )}
            </div>
        </div>
    );
};

export default ArtistsSection;
