import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Pencil } from 'lucide-react';
import type { LocalSong } from '../../types';
import type { LocalLibraryArtistAssignmentMode, LocalLibrarySplitTarget } from '../../types/localLibrary';
import {
    mergeEntities,
    setEntityDisplayName,
    splitArtistEntityToTargets,
} from '../../services/localLibraryEntityMutations';
import { loadArtistMemberSongs } from '../../services/metadata/artistWorkspace';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../../services/localMusicService';
import { filterEntityMemberSongs } from './entityEditorModel';
import { Btn, Hint } from './ui';
import { CustomSelect } from '../shared/CustomSelect';

// src/components/metadata-workspace/ArtistIdentityEditor.tsx
// 歌手的三件「身份」操作：改名、合并、把选中的歌拆给别的（或新的）歌手。
// 这三件事原本在「实体信息」对话框里——那个面板的上游样式全用 Tailwind，而本仓没装 Tailwind，
// 渲染出来是一堆裸字号与死类名。功能搬到这里，用工作台自己的 --st-* 变量重画。

export type ArtistIdentityOption = { id: string; name: string };

type Props = {
    entityId: string;
    artistName: string;
    /** 除当前这位之外的所有歌手，做合并/拆分的目标。 */
    otherArtists: readonly ArtistIdentityOption[];
    onChanged: () => Promise<void> | void;
};

type Notice = { kind: 'ok' | 'error'; text: string } | null;

const inputClass = 'min-w-0 flex-1 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2 py-1 text-[12px] text-[color:var(--st-t1)] outline-none';

const ArtistIdentityEditor: React.FC<Props> = ({ entityId, artistName, otherArtists, onChanged }) => {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [open, setOpen] = useState(false);
    const [notice, setNotice] = useState<Notice>(null);

    const [nameDraft, setNameDraft] = useState(artistName);
    const [mergeQuery, setMergeQuery] = useState('');
    const [mergeTargetId, setMergeTargetId] = useState<string>('');
    const [mergeDirection, setMergeDirection] = useState<'into' | 'from'>('into');

    const [splitOpen, setSplitOpen] = useState(false);
    const [splitQuery, setSplitQuery] = useState('');
    const [members, setMembers] = useState<LocalSong[] | null>(null);
    const [selectedSongIds, setSelectedSongIds] = useState<string[]>([]);
    const [splitTargetId, setSplitTargetId] = useState<string>('');
    const [splitNewName, setSplitNewName] = useState('');
    const [splitMode, setSplitMode] = useState<LocalLibraryArtistAssignmentMode>('replace');

    useEffect(() => {
        setNameDraft(artistName);
        setNotice(null);
        setOpen(false);
        setMergeQuery('');
        setMergeTargetId('');
        setSplitOpen(false);
        setSelectedSongIds([]);
        setSplitTargetId('');
        setSplitNewName('');
    }, [artistName, entityId]);

    const run = useCallback(async (action: () => Promise<string>) => {
        setBusy(true);
        try {
            const message = await action();
            setNotice({ kind: 'ok', text: message });
            // 实体目录活在 App 那一层：换名字/合并/拆分之后广播一次，卡片墙与歌手页才会重读，
            // 否则要等到下一次扫描才看见新名字。
            window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT));
            await onChanged();
        } catch (error) {
            setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
        } finally {
            setBusy(false);
        }
    }, [onChanged]);

    const rename = () => {
        const next = nameDraft.trim();
        if (!next || next === artistName) return;
        void run(async () => {
            await setEntityDisplayName(entityId, next);
            return t('metadataWorkspace.artistRenamed', { name: next });
        });
    };

    const mergeCandidates = useMemo(() => {
        const needle = mergeQuery.trim().toLowerCase();
        return otherArtists
            .filter(artist => !needle || artist.name.toLowerCase().includes(needle))
            .slice(0, 8);
    }, [mergeQuery, otherArtists]);

    const merge = () => {
        const targetId = mergeTargetId || mergeCandidates[0]?.id;
        if (!targetId) return;
        const target = otherArtists.find(artist => artist.id === targetId);
        void run(async () => {
            if (mergeDirection === 'into') await mergeEntities(targetId, [entityId]);
            else await mergeEntities(entityId, [targetId]);
            return t('metadataWorkspace.artistMerged', { name: target?.name ?? '' });
        });
    };

    useEffect(() => {
        if (!splitOpen || members) return;
        let cancelled = false;
        void loadArtistMemberSongs(entityId).then((songs) => {
            if (!cancelled) setMembers(songs);
        });
        return () => { cancelled = true; };
    }, [entityId, members, splitOpen]);

    const visibleMembers = useMemo(
        () => (members ? filterEntityMemberSongs(members, splitQuery) : []),
        [members, splitQuery],
    );

    const toggleSong = (songId: string) => {
        setSelectedSongIds(current => (
            current.includes(songId) ? current.filter(id => id !== songId) : [...current, songId]
        ));
    };

    const split = () => {
        if (selectedSongIds.length === 0 || busy) return;
        const destination: LocalLibrarySplitTarget = splitTargetId
            ? { entityId: splitTargetId, displayName: otherArtists.find(artist => artist.id === splitTargetId)?.name ?? '' }
            : { displayName: splitNewName.trim() };
        if (!destination.entityId && !destination.displayName) return;
        void run(async () => {
            await splitArtistEntityToTargets(entityId, selectedSongIds, [destination], splitMode);
            setSelectedSongIds([]);
            setSplitNewName('');
            setMembers(null);
            return t('metadataWorkspace.artistSplitDone', { count: selectedSongIds.length });
        });
    };

    return (
        <div data-artist-identity="" className="mt-3 flex flex-col gap-2">
            {/* 改名/合并/拆分使用频率很低，默认收起，免得把简介挤到看不见的地方。 */}
            <button
                type="button"
                onClick={() => setOpen(value => !value)}
                data-artist-identity-toggle=""
                data-open={open ? 'true' : 'false'}
                className="flex items-center gap-1 self-start rounded-lg px-1.5 py-1 text-[11.5px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill1)]"
            >
                <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                {t('metadataWorkspace.artistIdentityToggle')}
            </button>
            {open ? (
                <div
                    data-artist-identity-body=""
                    className="flex flex-col gap-2 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] p-2.5"
                >
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Pencil size={12} className="shrink-0 text-[color:var(--st-t3)]" />
                        <span className="shrink-0 text-[11.5px] text-[color:var(--st-t3)]">{t('metadataWorkspace.artistRename')}</span>
                        <input
                            value={nameDraft}
                            onChange={(event) => setNameDraft(event.target.value)}
                            onKeyDown={(event) => { if (event.key === 'Enter') rename(); }}
                            className={`${inputClass} max-w-[320px]`}
                            data-artist-name-input=""
                        />
                        <Btn
                            tone="primary"
                            onClick={rename}
                            disabled={busy || !nameDraft.trim() || nameDraft.trim() === artistName}
                            testId="artist-rename"
                        >
                            {t('metadataWorkspace.artistRenameSave')}
                        </Btn>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="shrink-0 text-[11.5px] text-[color:var(--st-t3)]">{t('metadataWorkspace.artistMerge')}</span>
                        <input
                            value={mergeQuery}
                            onChange={(event) => { setMergeQuery(event.target.value); setMergeTargetId(''); }}
                            placeholder={t('metadataWorkspace.artistMergePlaceholder')}
                            className={`${inputClass} max-w-[220px]`}
                            data-artist-merge-input=""
                        />
                        <div className="w-[200px]">
                            <CustomSelect
                                value={mergeTargetId || mergeCandidates[0]?.id || ''}
                                onChange={setMergeTargetId}
                                options={mergeCandidates.length === 0
                                    ? [{ value: '', label: t('metadataWorkspace.artistNoCandidate') }]
                                    : mergeCandidates.map(artist => ({ value: artist.id, label: artist.name }))}
                                ariaLabel={t('metadataWorkspace.artistMerge')}
                                size="compact"
                            />
                        </div>
                        <div className="w-[104px]">
                            <CustomSelect
                                value={mergeDirection}
                                onChange={next => setMergeDirection(next === 'from' ? 'from' : 'into')}
                                options={[
                                    { value: 'into', label: t('metadataWorkspace.artistMergeInto') },
                                    { value: 'from', label: t('metadataWorkspace.artistMergeFrom') },
                                ]}
                                ariaLabel={t('metadataWorkspace.artistMerge')}
                                size="compact"
                            />
                        </div>
                        <Btn onClick={merge} disabled={busy || mergeCandidates.length === 0} testId="artist-merge">
                            {t('metadataWorkspace.artistMergeApply')}
                        </Btn>
                    </div>

                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            onClick={() => setSplitOpen(open => !open)}
                            data-artist-split-toggle=""
                            data-open={splitOpen ? 'true' : 'false'}
                            className="flex items-center gap-1 self-start rounded-lg px-1.5 py-1 text-[11.5px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill2)]"
                        >
                            <ChevronDown size={12} className={`transition-transform ${splitOpen ? 'rotate-180' : ''}`} />
                            {t('metadataWorkspace.artistSplit')}
                            {selectedSongIds.length > 0 ? ` · ${t('metadataWorkspace.artistSplitPicked', { count: selectedSongIds.length })}` : ''}
                        </button>
                        {splitOpen ? (
                            <div className="flex flex-col gap-2 rounded-lg border border-[color:var(--st-line)] p-2" data-artist-split="">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <input
                                        value={splitQuery}
                                        onChange={(event) => setSplitQuery(event.target.value)}
                                        placeholder={t('metadataWorkspace.artistSplitSearch')}
                                        className={`${inputClass} max-w-[220px]`}
                                        data-artist-split-search=""
                                    />
                                    <div className="w-[200px]">
                                        <CustomSelect
                                            value={splitTargetId}
                                            onChange={setSplitTargetId}
                                            options={[
                                                { value: '', label: t('metadataWorkspace.artistSplitNew') },
                                                ...otherArtists.map(artist => ({ value: artist.id, label: artist.name })),
                                            ]}
                                            ariaLabel={t('metadataWorkspace.artistSplit')}
                                            size="compact"
                                        />
                                    </div>
                                    {splitTargetId ? null : (
                                        <input
                                            value={splitNewName}
                                            onChange={(event) => setSplitNewName(event.target.value)}
                                            placeholder={t('metadataWorkspace.artistSplitNewPlaceholder')}
                                            className={`${inputClass} max-w-[180px]`}
                                            data-artist-split-new=""
                                        />
                                    )}
                                    <div className="w-[104px]">
                                        <CustomSelect
                                            value={splitMode}
                                            onChange={next => setSplitMode(next === 'append' ? 'append' : 'replace')}
                                            options={[
                                                { value: 'replace', label: t('metadataWorkspace.artistSplitReplace') },
                                                { value: 'append', label: t('metadataWorkspace.artistSplitAppend') },
                                            ]}
                                            ariaLabel={t('metadataWorkspace.artistSplit')}
                                            size="compact"
                                        />
                                    </div>
                                    <Btn
                                        tone="primary"
                                        onClick={split}
                                        disabled={busy || selectedSongIds.length === 0 || (!splitTargetId && !splitNewName.trim())}
                                        testId="artist-split"
                                    >
                                        {t('metadataWorkspace.artistSplitApply')}
                                    </Btn>
                                </div>
                                <div className="max-h-[220px] overflow-y-auto rounded-lg border border-[color:var(--st-line)]">
                                    {members === null ? (
                                        <div className="px-3 py-4 text-center text-[11.5px] text-[color:var(--st-t3)]">
                                            {t('metadataWorkspace.artistSplitLoading')}
                                        </div>
                                    ) : visibleMembers.length === 0 ? (
                                        <div className="px-3 py-4 text-center text-[11.5px] text-[color:var(--st-t3)]">
                                            {t('metadataWorkspace.artistSplitEmpty')}
                                        </div>
                                    ) : visibleMembers.map(song => (
                                        <label
                                            key={song.id}
                                            className="flex cursor-pointer items-center gap-2 border-b border-[color:var(--st-line)] px-2 py-1 last:border-b-0 hover:bg-[var(--st-fill1)]"
                                        >
                                            <input
                                                type="checkbox"
                                                checked={selectedSongIds.includes(song.id)}
                                                onChange={() => toggleSong(song.id)}
                                                data-artist-split-song={song.id}
                                            />
                                            <span className="min-w-0 flex-1 truncate text-[12px] text-[color:var(--st-t1)]">{song.title}</span>
                                            <span className="shrink-0 text-[11px] text-[color:var(--st-t3)]">{song.importedMetadata.albumName}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                    </div>

                    {notice ? (
                        <span
                            data-artist-identity-notice={notice.kind}
                            className={`text-[11.5px] ${notice.kind === 'error' ? 'text-[color:var(--st-danger,#e5484d)]' : 'text-[color:var(--st-t3)]'}`}
                        >
                            {notice.text}
                        </span>
                    ) : (
                        <Hint>{t('metadataWorkspace.artistIdentityHint')}</Hint>
                    )}
                </div>
            ) : null}
        </div>
    );
};

export default ArtistIdentityEditor;
