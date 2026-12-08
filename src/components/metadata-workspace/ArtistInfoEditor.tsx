import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ImagePlus, Images, Loader2, Pencil, Sparkles, Star, Trash2, X } from 'lucide-react';
import { Button } from '../modal/settings/kit';
import {
    addArtistPhotos,
    artistBioOf,
    artistPhotoUrl,
    artistPhotosOf,
    artistProfileOf,
    removeArtistPhoto,
    saveArtistProfile,
    searchArtistPhotosFor,
    downloadArtistPhotoFor,
    setArtistPhotoPinned,
    type ArtistPhotoCandidate,
} from '../../services/artistInfo';
import { useArtistInfoVersion } from '../../services/useArtistInfo';
import { loadArtistMemberSongs } from '../../services/metadata/artistWorkspace';
import { librarySongTitles, loadArtistSongPicks } from '../../services/metadata/artistSongPicks';
import { ARTIST_PHOTO_MAX_PER_ARTIST, type ArtistPhoto } from '../../types/artistInfo';

// src/components/metadata-workspace/ArtistInfoEditor.tsx
// 一个歌手的简介 + 照片。工作台的「歌手」分区与「实体信息」对话框共用同一块，
// 免得同一件事有第二套编辑入口（和当初不设「编辑」分区是同一个理由）。
//
// 默认是「看」：照片可以点开预览，简介整段显示，只有一个「编辑」按钮；
// 点进编辑才出现加图 / 联网找图 / AI 写简介 / 删图 / 改简介这些动作。
// 保存成功后自动退回「看」，所以存下来的东西立刻就在眼前，不会像之前那样「存完就空了」。

type ArtistInfoEditorProps = {
    entityId: string;
    /** 用于 AI 生成：把名字与几张专辑名一起交给模型。 */
    artistName: string;
    albumNames?: readonly string[];
    /** 紧凑模式给对话框用：照片小一点、按钮排一行。 */
    compact?: boolean;
};

/** 联网下载是一串请求，中间留一点空隙，免得 Wikimedia 直接回 429。 */
// 图片站对连续请求很敏感：一张一张来，中间留够一秒；被限流时再补一次。
const DOWNLOAD_GAP_MS = 1000;
const DOWNLOAD_RETRY_GAP_MS = 2500;

const wait = (ms: number) => new Promise(resolve => { window.setTimeout(resolve, ms); });

const ArtistInfoEditor: React.FC<ArtistInfoEditorProps> = ({ entityId, artistName, albumNames, compact }) => {
    const { t, i18n } = useTranslation();
    // 版本号只用于照片/简介变更后触发重渲染；三个值都是从 store 现读，缓存反而会读到旧值。
    useArtistInfoVersion();
    const photos = artistPhotosOf(entityId);
    const profile = artistProfileOf(entityId);
    const storedBio = artistBioOf(entityId) ?? '';
    const [editing, setEditing] = useState(false);
    const [preview, setPreview] = useState<ArtistPhoto | null>(null);
    const [draft, setDraft] = useState(() => storedBio);
    const [busy, setBusy] = useState<'photos' | 'bio' | 'save' | 'search' | 'download' | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [candidates, setCandidates] = useState<ArtistPhotoCandidate[] | null>(null);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const inputRef = useRef<HTMLInputElement | null>(null);

    // 切歌手时把草稿换成那位的简介（包含「另一位没有简介」的情况），并退回「看」。
    useEffect(() => {
        setDraft(storedBio);
        setEditing(false);
        setNotice(null);
        setCandidates(null);
        setSelected(new Set());
    }, [entityId, storedBio]);

    // 预览是浮层，Esc 关掉，且不让按键继续往面板/播放器里传。
    useEffect(() => {
        if (!preview) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setPreview(null);
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [preview]);

    const pickPhotos = useCallback(async (files: FileList | null) => {
        if (!files || files.length === 0) return;
        setBusy('photos');
        try {
            const { added, skipped } = await addArtistPhotos(entityId, Array.from(files));
            setNotice(t('artistInfo.photosAdded', { count: added.length, skipped }));
        } catch (error) {
            console.warn('[ArtistInfo] Failed to add artist photos', error);
            setNotice(t('artistInfo.photosFailed'));
        } finally {
            setBusy(null);
        }
    }, [entityId, t]);

    const generateBio = useCallback(async () => {
        setBusy('bio');
        try {
            // 先取这位歌手在本地最常听的几首：模型要写「你喜欢的那几首」，不是「他有这些歌」。
            const memberSongs = await loadArtistMemberSongs(entityId).catch(() => []);
            const picks = await loadArtistSongPicks(memberSongs);
            const result = await window.electron?.generateArtistBio?.({
                artistName,
                albumNames: [...(albumNames ?? [])],
                songs: picks.map(pick => ({
                    title: pick.title,
                    playCount: pick.playCount,
                    completedCount: pick.completedCount,
                    liked: pick.liked,
                })),
                librarySongs: librarySongTitles(memberSongs),
                existingBio: draft.trim() || undefined,
                language: i18n.language,
            });
            if (result?.bio) {
                setDraft(result.bio);
                setNotice(t('artistInfo.bioGenerated'));
            } else {
                setNotice(t('artistInfo.bioUnavailable'));
            }
        } catch (error) {
            console.warn('[ArtistInfo] Failed to generate a bio', error);
            setNotice(t('artistInfo.bioFailed'));
        } finally {
            setBusy(null);
        }
    }, [albumNames, artistName, draft, entityId, i18n.language, t]);

    const saveBio = useCallback(async () => {
        setBusy('save');
        try {
            await saveArtistProfile(entityId, draft, 'manual');
            setNotice(draft.trim() ? t('artistInfo.bioSaved') : t('artistInfo.bioCleared'));
            setEditing(false);
        } catch (error) {
            console.warn('[ArtistInfo] Failed to save the artist bio', error);
            setNotice(t('artistInfo.bioFailed'));
        } finally {
            setBusy(null);
        }
    }, [draft, entityId, t]);

    // 联网检索只是拿候选：图不落盘、也不在这里渲染远端缩略图（渲染层不出网），
    // 用户勾选后逐张下载，主进程落盘成功才登记数据库行。
    const findPhotos = useCallback(async () => {
        setBusy('search');
        setNotice(null);
        try {
            const found = await searchArtistPhotosFor(artistName, { language: i18n.language, limit: 8 });
            setCandidates(found);
            setSelected(new Set());
            if (found.length === 0) setNotice(t('artistInfo.searchEmpty'));
        } catch (error) {
            console.warn('[ArtistInfo] Failed to search artist photos', error);
            setNotice(t('artistInfo.searchFailed'));
        } finally {
            setBusy(null);
        }
    }, [artistName, i18n.language, t]);

    const toggleCandidate = useCallback((url: string) => {
        setSelected((current) => {
            const next = new Set(current);
            if (next.has(url)) next.delete(url);
            else next.add(url);
            return next;
        });
    }, []);

    const saveSelected = useCallback(async () => {
        if (!candidates || selected.size === 0) return;
        setBusy('download');
        let saved = 0;
        let failed = 0;
        const queue = candidates.filter(candidate => selected.has(candidate.url));
        try {
            for (const [index, candidate] of queue.entries()) {
                if (index > 0) await wait(DOWNLOAD_GAP_MS);
                let photo = await downloadArtistPhotoFor(entityId, candidate);
                if (!photo) {
                    await wait(DOWNLOAD_RETRY_GAP_MS);
                    photo = await downloadArtistPhotoFor(entityId, candidate);
                }
                if (photo) saved += 1;
                else failed += 1;
            }
            setNotice(failed > 0
                ? t('artistInfo.searchSavedPartial', { count: saved, failed })
                : t('artistInfo.searchSaved', { count: saved }));
            setCandidates(null);
            setSelected(new Set());
        } catch (error) {
            console.warn('[ArtistInfo] Failed to download artist photos', error);
            setNotice(t('artistInfo.searchFailed'));
        } finally {
            setBusy(null);
        }
    }, [candidates, entityId, selected, t]);

    const dirty = draft.trim() !== storedBio;
    const hasBio = storedBio.trim().length > 0;

    return (
        <div className="flex flex-col gap-3" data-artist-info-editor={entityId}>
            <div className="flex items-center gap-2">
                <span className="text-[12.5px] font-medium text-[color:var(--st-t1)]">{t('artistInfo.photosTitle')}</span>
                <span className="text-[11.5px] text-[color:var(--st-t3)]">
                    {t('artistInfo.photoCount', { count: photos.length, max: ARTIST_PHOTO_MAX_PER_ARTIST })}
                </span>
                <span className="ml-auto flex items-center gap-1.5">
                    {editing ? (
                        <>
                            <Button
                                variant="quiet"
                                icon={ImagePlus}
                                onClick={() => inputRef.current?.click()}
                                disabled={busy !== null || photos.length >= ARTIST_PHOTO_MAX_PER_ARTIST}
                            >
                                {t('artistInfo.addPhotos')}
                            </Button>
                            {window.electron?.searchArtistPhotos ? (
                                <Button
                                    variant="quiet"
                                    icon={busy === 'search' ? Loader2 : Images}
                                    onClick={() => { void findPhotos(); }}
                                    disabled={busy !== null || photos.length >= ARTIST_PHOTO_MAX_PER_ARTIST}
                                >
                                    {t('artistInfo.searchPhotos')}
                                </Button>
                            ) : null}
                            <Button
                                variant="quiet"
                                icon={busy === 'bio' ? Loader2 : Sparkles}
                                onClick={() => { void generateBio(); }}
                                disabled={busy !== null}
                            >
                                {t('artistInfo.generateBio')}
                            </Button>
                            <Button
                                variant="primary"
                                icon={Check}
                                onClick={() => { setEditing(false); setCandidates(null); setSelected(new Set()); }}
                                disabled={busy !== null}
                                data-testid="artist-info-edit-done"
                            >
                                {t('artistInfo.editDone')}
                            </Button>
                        </>
                    ) : (
                        <Button
                            variant="quiet"
                            icon={Pencil}
                            onClick={() => { setEditing(true); setNotice(null); }}
                            data-testid="artist-info-edit"
                        >
                            {t('artistInfo.edit')}
                        </Button>
                    )}
                </span>
            </div>
            <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png"
                multiple
                className="hidden"
                data-artist-photo-input=""
                onChange={(event) => {
                    void pickPhotos(event.target.files);
                    event.target.value = '';
                }}
            />
            {photos.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[color:var(--st-line)] px-3 py-4 text-center text-[12px] text-[color:var(--st-t3)]">
                    {t('artistInfo.noPhotos')}
                </div>
            ) : (
                <div className={`grid gap-2 ${compact ? 'grid-cols-4' : 'grid-cols-6'}`}>
                    {photos.map((photo) => (
                        <div key={photo.id} className="group relative aspect-square overflow-hidden rounded-lg bg-[var(--st-fill1)]" data-artist-photo={photo.file}>
                            <button
                                type="button"
                                className="h-full w-full cursor-zoom-in"
                                title={t('artistInfo.previewPhoto')}
                                aria-label={t('artistInfo.previewPhoto')}
                                onClick={() => setPreview(photo)}
                                data-artist-photo-open={photo.file}
                            >
                                <img
                                    src={artistPhotoUrl(entityId, photo.file, 256) ?? undefined}
                                    alt=""
                                    className="h-full w-full object-cover"
                                    loading="lazy"
                                />
                            </button>
                            {editing ? (
                                <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1 bg-gradient-to-t from-black/70 to-transparent p-1">
                                    <button
                                        type="button"
                                        title={t('artistInfo.pin')}
                                        aria-label={t('artistInfo.pin')}
                                        data-active={photo.pinned ? 'true' : 'false'}
                                        className={`rounded p-1 ${photo.pinned ? 'text-amber-300' : 'text-white/80 hover:text-white'}`}
                                        onClick={() => { void setArtistPhotoPinned(photo, !photo.pinned); }}
                                    >
                                        <Star size={12} fill={photo.pinned ? 'currentColor' : 'none'} />
                                    </button>
                                    <button
                                        type="button"
                                        title={t('artistInfo.removePhoto')}
                                        aria-label={t('artistInfo.removePhoto')}
                                        className="rounded p-1 text-white/80 hover:text-rose-300"
                                        onClick={() => { void removeArtistPhoto(photo); }}
                                        data-artist-photo-remove={photo.file}
                                    >
                                        <Trash2 size={12} />
                                    </button>
                                </div>
                            ) : photo.pinned ? (
                                <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[10px] text-amber-300">
                                    <Star size={9} fill="currentColor" className="inline" />
                                </span>
                            ) : null}
                        </div>
                    ))}
                </div>
            )}
            {editing && candidates !== null ? (
                <div className="flex flex-col gap-2 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] p-2.5" data-artist-candidates="">
                    <div className="flex items-center gap-2">
                        <span className="text-[12px] font-medium text-[color:var(--st-t1)]">
                            {t('artistInfo.searchTitle', { count: candidates.length })}
                        </span>
                        <span className="ml-auto flex items-center gap-1.5">
                            <Button variant="quiet" onClick={() => { setCandidates(null); setSelected(new Set()); }} disabled={busy !== null}>
                                {t('artistInfo.searchDiscard')}
                            </Button>
                            <Button
                                variant="primary"
                                onClick={() => { void saveSelected(); }}
                                disabled={busy !== null || selected.size === 0}
                            >
                                {t('artistInfo.searchSave', { count: selected.size })}
                            </Button>
                        </span>
                    </div>
                    {candidates.length === 0 ? (
                        <span className="text-[11.5px] text-[color:var(--st-t3)]">{t('artistInfo.searchEmpty')}</span>
                    ) : (
                        <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                            {candidates.map((candidate) => (
                                <li key={candidate.url}>
                                    <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-[var(--st-fill2)]" data-artist-candidate={candidate.url}>
                                        <input
                                            type="checkbox"
                                            checked={selected.has(candidate.url)}
                                            onChange={() => toggleCandidate(candidate.url)}
                                        />
                                        <span className="min-w-0 flex-1 truncate text-[12px] text-[color:var(--st-t1)]">{candidate.title}</span>
                                        <span className="shrink-0 text-[11px] text-[color:var(--st-t3)]">
                                            {candidate.width > 0 ? `${candidate.width}×${candidate.height}` : '—'}
                                        </span>
                                        <span className="shrink-0 text-[11px] text-[color:var(--st-t3)]">{candidate.credit ?? candidate.provider ?? ''}</span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
                <span className="text-[12.5px] font-medium text-[color:var(--st-t1)]">{t('artistInfo.bioTitle')}</span>
                {editing ? (
                    <>
                        <textarea
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            placeholder={t('artistInfo.bioPlaceholder')}
                            rows={compact ? 4 : 6}
                            className="w-full resize-y rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2.5 py-2 text-[12.5px] leading-5 text-[color:var(--st-t1)] outline-none focus:border-[color:var(--st-t2)]"
                            data-artist-bio-input=""
                        />
                        <div className="flex items-center gap-2">
                            <Button
                                variant="primary"
                                onClick={() => { void saveBio(); }}
                                disabled={!dirty || busy !== null}
                                data-testid="artist-info-bio-save"
                            >
                                {t('artistInfo.saveBio')}
                            </Button>
                            <span className="text-[11.5px] text-[color:var(--st-t3)]">
                                {profile?.bioOrigin === 'ai' ? t('artistInfo.bioFromAi') : dirty ? t('artistInfo.bioDirty') : t('artistInfo.bioSynced')}
                            </span>
                            {hasBio ? (
                                <button
                                    type="button"
                                    className="ml-auto text-[11.5px] text-[color:var(--st-t3)] hover:text-rose-300"
                                    onClick={() => { setDraft(''); }}
                                    disabled={busy !== null}
                                    data-testid="artist-info-bio-clear"
                                >
                                    {t('artistInfo.clearBio')}
                                </button>
                            ) : null}
                            {notice ? <span className="text-[11.5px] text-[color:var(--st-t2)]" data-artist-notice="">{notice}</span> : null}
                        </div>
                    </>
                ) : (
                    <>
                        <div
                            className="whitespace-pre-wrap rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2.5 py-2 text-[12.5px] leading-5 text-[color:var(--st-t2)]"
                            data-artist-bio-view=""
                        >
                            {hasBio ? storedBio : t('artistInfo.bioEmpty')}
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-[11.5px] text-[color:var(--st-t3)]">
                                {profile?.bioOrigin === 'ai' ? t('artistInfo.bioFromAi') : hasBio ? t('artistInfo.bioSynced') : ''}
                            </span>
                            {notice ? <span className="text-[11.5px] text-[color:var(--st-t2)]" data-artist-notice="">{notice}</span> : null}
                        </div>
                    </>
                )}
            </div>
            {preview ? (
                <div
                    className="fixed inset-0 z-[130] flex items-center justify-center bg-black/80 p-8"
                    onClick={() => setPreview(null)}
                    data-artist-photo-preview={preview.file}
                    role="dialog"
                    aria-label={t('artistInfo.previewPhoto')}
                >
                    <button
                        type="button"
                        className="absolute right-4 top-4 rounded-full bg-black/50 p-2 text-white/80 hover:text-white"
                        aria-label={t('artistInfo.closePreview')}
                        onClick={() => setPreview(null)}
                    >
                        <X size={16} />
                    </button>
                    <img
                        src={artistPhotoUrl(entityId, preview.file, 1440) ?? undefined}
                        alt=""
                        className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
                        onClick={(event) => event.stopPropagation()}
                    />
                </div>
            ) : null}
        </div>
    );
};

export default ArtistInfoEditor;
