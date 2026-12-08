import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../types';
import { appDatabase } from '../../services/appDatabase';
import { artistBioOf, artistPhotoUrl, artistPhotosOf } from '../../services/artistInfo';
import { useArtistInfoVersion } from '../../services/useArtistInfo';
import { useLocalSongRecord } from './useLocalSongRecord';

// src/components/panelTab/ArtistTab.tsx
// 「歌手」：正在放这首歌的那位歌手的一张照片和一段简介，只读。
//
// 一首歌可能挂着好几位歌手，这里只认第一位——面板是给「这首歌是谁唱的」这个问题用的，不是给
// 歌手页做清单。照片一次只放一张，左右翻；简介在照片下面自己滚，两者都有上限，所以这一页不会
// 把面板撑高。数据全走元数据工作台那条链路（services/artistInfo.ts），这里不写任何东西。

type ArtistTabProps = {
    currentSong: UnifiedSong;
    isDaylight: boolean;
};

const STEP_STYLE = ({ side }: { side: 'left' | 'right' }): React.CSSProperties => ({
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    [side]: 6,
    width: 26,
    height: 26,
    display: 'grid',
    placeItems: 'center',
    borderRadius: 999,
    border: '1px solid rgb(255 255 255 / 22%)',
    background: 'rgb(0 0 0 / 55%)',
    color: '#fff',
    cursor: 'pointer',
});

/** 没有照片时的占位高度。 */
const PHOTO_BOX = 210;
/** 有照片时按照片比例算高度，但再高的竖图也最多占这么高（剩下的交给 contain + 虚化底）。 */
const PHOTO_BOX_MAX = 440;
const BIO_BOX = 168;

const ArtistTab: React.FC<ArtistTabProps> = ({ currentSong, isDaylight }) => {
    const { t } = useTranslation();
    const record = useLocalSongRecord(currentSong);
    const songId = record.songId;
    // 卸载后不再 setState：用取值函数读状态，免得闭包里被收窄成常量。

    const [entityId, setEntityId] = useState<string | null>(null);
    const [artistName, setArtistName] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        const isActive = () => active;
        setEntityId(null);
        setArtistName(null);
        if (!songId) return undefined;
        void (async () => {
            const assignment = await appDatabase.local_library_assignments.get(songId);
            const first = assignment?.artistEntityIds.at(0) ?? null;
            if (!isActive()) return;
            setEntityId(first);
            if (!first) return;
            const entity = await appDatabase.local_library_entities.get(first);
            if (isActive()) setArtistName(entity?.displayName ?? null);
        })();
        return () => { active = false; };
    }, [songId]);

    // 版本号只用于照片/简介保存后触发重渲染；两个值都从 store 现读，缓存反而会读到旧值。
    useArtistInfoVersion();
    const photos = entityId ? artistPhotosOf(entityId) : [];
    const bio = entityId ? artistBioOf(entityId) : null;

    const [index, setIndex] = useState(0);
    useEffect(() => { setIndex(0); }, [entityId]);
    // 照片的原始比例（宽 / 高）：容器按它定高，图才不会被裁。换图先清空，等 onLoad 再填。
    const [photoRatio, setPhotoRatio] = useState<number | null>(null);
    const photo = photos.length > 0 ? photos[Math.min(index, photos.length - 1)] : null;
    const photoUrl = entityId && photo ? artistPhotoUrl(entityId, photo.file, 720) : null;
    useEffect(() => { setPhotoRatio(null); }, [photoUrl]);

    const step = (delta: number) => {
        if (photos.length < 2) return;
        setIndex(current => (current + delta + photos.length) % photos.length);
    };

    if (!record.isLocal) {
        return (
            <p data-daylight={isDaylight} style={{ padding: '12px 16px', fontSize: 13, color: 'var(--st-t3)' }}>
                {t('panel.artistLocalOnly')}
            </p>
        );
    }

    return (
        <div
            data-daylight={isDaylight}
            data-panel-artist={entityId ?? 'none'}
            style={{ padding: '10px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}
        >
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minHeight: 18 }}>
                <User size={13} style={{ color: 'var(--st-t3)', flex: 'none' }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--st-t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {artistName ?? t('panel.artistUnknown')}
                </span>
                {photos.length > 1 && (
                    <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--st-t3)', flex: 'none' }}>
                        {Math.min(index, photos.length - 1) + 1} / {photos.length}
                    </span>
                )}
            </div>

            <div
                data-panel-artist-photo-box={photoRatio ? 'ratio' : 'fixed'}
                style={{
                    position: 'relative',
                    width: '100%',
                    // 有比例就跟着比例长高，最高到 PHOTO_BOX_MAX；没照片时退回占位高度。
                    ...(photoRatio
                        ? { aspectRatio: photoRatio, maxHeight: PHOTO_BOX_MAX }
                        : { height: PHOTO_BOX }),
                    borderRadius: 12,
                    overflow: 'hidden',
                    background: 'rgb(255 255 255 / 8%)',
                    flex: 'none',
                }}
            >
                {photoUrl ? (
                    <>
                        {/* 同一张图铺满当底，虚化：比例对不上时上下留的边也是这张图的颜色，不是一块灰。 */}
                        <img
                            src={photoUrl}
                            alt=""
                            aria-hidden
                            style={{
                                position: 'absolute',
                                inset: 0,
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                filter: 'blur(18px) saturate(1.15) brightness(0.82)',
                                transform: 'scale(1.12)',
                                display: 'block',
                            }}
                        />
                        <img
                            src={photoUrl}
                            alt={artistName ?? ''}
                            data-panel-artist-photo={photo?.id}
                            onLoad={event => {
                                const element = event.currentTarget;
                                if (element.naturalWidth > 0 && element.naturalHeight > 0) {
                                    setPhotoRatio(element.naturalWidth / element.naturalHeight);
                                }
                            }}
                            style={{
                                position: 'relative',
                                width: '100%',
                                height: '100%',
                                objectFit: 'contain',
                                display: 'block',
                            }}
                        />
                    </>
                ) : (
                    <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 16, textAlign: 'center', fontSize: 12.5, lineHeight: 1.6, color: 'var(--st-t3)' }}>
                        {t('panel.artistNoPhoto')}
                    </div>
                )}
                {photos.length > 1 && (
                    <>
                        <button
                            type="button"
                            aria-label={t('panel.artistPrevious')}
                            onClick={() => step(-1)}
                            style={STEP_STYLE({ side: 'left' })}
                        >
                            <ChevronLeft size={16} />
                        </button>
                        <button
                            type="button"
                            aria-label={t('panel.artistNext')}
                            onClick={() => step(1)}
                            style={STEP_STYLE({ side: 'right' })}
                        >
                            <ChevronRight size={16} />
                        </button>
                    </>
                )}
            </div>

            <p
                data-panel-artist-bio
                style={{
                    margin: 0,
                    maxHeight: BIO_BOX,
                    overflowY: 'auto',
                    fontSize: 13,
                    lineHeight: 1.65,
                    color: 'var(--st-t2)',
                    whiteSpace: 'pre-wrap',
                }}
            >
                {bio ?? t('panel.artistNoBio')}
            </p>
        </div>
    );
};

export default ArtistTab;
