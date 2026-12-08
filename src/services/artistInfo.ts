import { appDatabase } from './appDatabase';
import type { ArtistPhoto, ArtistBioOrigin, ArtistPhotoOrigin, ArtistProfile } from '../types/artistInfo';
import { ARTIST_BIO_SUMMARY_CHARS, ARTIST_PHOTO_MAX_PER_ARTIST } from '../types/artistInfo';
import { pickArtistPhoto, artistRotationSalt, artistBioSummary } from './artistPhotoPick';
import { getSizedCoverUrl } from '../utils/coverUrl';

// src/services/artistInfo.ts
// 歌手简介与照片的渲染层门面：一次读库建内存索引，组件按 entityId 问它要「这一帧显示哪张图」。
// 磁盘与协议在 electron/artistImages.cjs，这里只碰 Dexie 与 URL。

export const ARTIST_INFO_CHANGED_EVENT = 'folia-artist-info-changed';

export interface ArtistInfoIndex {
    profiles: Map<string, ArtistProfile>;
    photos: Map<string, ArtistPhoto[]>;
}

let index: ArtistInfoIndex | null = null;
let loadPromise: Promise<ArtistInfoIndex> | null = null;
// 换一张图靠这个代次：切页面/重进时 +1，配合 30 s 时间片让「同一帧稳定、过一会儿换一张」。
let rotationGeneration = 0;

const listeners = new Set<() => void>();

const emptyIndex = (): ArtistInfoIndex => ({ profiles: new Map(), photos: new Map() });

const buildIndex = (profiles: ArtistProfile[], photos: ArtistPhoto[]): ArtistInfoIndex => {
    const next: ArtistInfoIndex = emptyIndex();
    for (const profile of profiles) next.profiles.set(profile.id, profile);
    for (const photo of photos) {
        const list = next.photos.get(photo.entityId);
        if (list) list.push(photo);
        else next.photos.set(photo.entityId, [photo]);
    }
    for (const list of next.photos.values()) {
        list.sort((left, right) => (right.pinned ? 1 : 0) - (left.pinned ? 1 : 0) || left.createdAt - right.createdAt);
    }
    return next;
};

export const loadArtistInfoIndex = (options: { force?: boolean } = {}): Promise<ArtistInfoIndex> => {
    if (!options.force && index) return Promise.resolve(index);
    if (!options.force && loadPromise) return loadPromise;
    loadPromise = (async () => {
        try {
            const [profiles, photos] = await Promise.all([
                appDatabase.artist_profiles.toArray(),
                appDatabase.artist_photos.toArray(),
            ]);
            index = buildIndex(profiles, photos);
        } catch (error) {
            // 库还没升到 1.6 时读不到表；当作「还没有简介与照片」，不要挡住歌手视图。
            console.warn('[ArtistInfo] Failed to load artist info', error);
            index = emptyIndex();
        } finally {
            loadPromise = null;
        }
        return index;
    })();
    return loadPromise;
};

/**
 * 换图 + 通知：所有读它的组件会重新渲染一次，拿到新的 salt 对应的那张。
 *
 * 关键是「重读之后再通知」。以前这里把 index 置空就通知，结果保存/加图/删图之后
 * 每个读者读到的都是空索引——工作台里的照片与简介看起来「一保存就没了」，
 * 卡片墙也永远拿不到新图。现在先重读库、换完索引再换代次。
 */
export const invalidateArtistInfo = (): Promise<void> => loadArtistInfoIndex({ force: true })
    .catch(() => null)
    .then(() => {
        rotationGeneration += 1;
        for (const listener of listeners) listener();
    });

export const subscribeArtistInfo = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const artistInfoGeneration = (): number => rotationGeneration;

export const artistProfileOf = (entityId: string): ArtistProfile | null => index?.profiles.get(entityId) ?? null;

export const artistPhotosOf = (entityId: string): ArtistPhoto[] => index?.photos.get(entityId) ?? [];

export const artistBioOf = (entityId: string): string | null => {
    const bio = artistProfileOf(entityId)?.bio.trim();
    return bio ? bio : null;
};

export const artistBioSummaryOf = (
    entityId: string,
    limit = ARTIST_BIO_SUMMARY_CHARS,
): string | null => artistBioSummary(artistBioOf(entityId), limit);

/** `folia-cover://artist/<entityId>/<file>?size=N`：路径自带，主进程不必查库。 */
export const artistPhotoUrl = (entityId: string, file: string, size?: number): string | null => {
    if (!entityId || !file) return null;
    const url = `folia-cover://artist/${encodeURIComponent(entityId)}/${encodeURIComponent(file)}`;
    return size ? getSizedCoverUrl(url, size) : url;
};

/**
 * 这一帧该显示哪张：没有照片返回 null（调用方回退到「名下歌曲的封面」）。
 * salt 由代次与 30 s 时间片合成，所以切 tab/重进页面会换，盯着同一张卡片不会闪。
 */
export const artistPhotoUrlOf = (entityId: string, size = 512, now = Date.now()): string | null => {
    const photos = artistPhotosOf(entityId);
    if (photos.length === 0) return null;
    const photo = pickArtistPhoto(photos, { entityId, salt: artistRotationSalt(now, rotationGeneration) });
    return photo ? artistPhotoUrl(entityId, photo.file, size) : null;
};

const createArtistPhotoId = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return `artist-photo:${crypto.randomUUID()}`;
    return `artist-photo:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export const saveArtistProfile = async (
    entityId: string,
    bio: string,
    origin: ArtistBioOrigin = 'manual',
    extra: { language?: string; model?: string; promptFingerprint?: string } = {},
): Promise<ArtistProfile | null> => {
    const trimmed = bio.trim();
    if (!trimmed) {
        await appDatabase.artist_profiles.delete(entityId);
        await invalidateArtistInfo();
        return null;
    }
    const existing = await appDatabase.artist_profiles.get(entityId);
    const profile: ArtistProfile = {
        id: entityId,
        bio: trimmed,
        bioOrigin: origin,
        updatedAt: Date.now(),
        ...(extra.language ? { language: extra.language } : {}),
        ...(extra.model ? { model: extra.model } : {}),
        ...(extra.promptFingerprint ? { promptFingerprint: extra.promptFingerprint } : {}),
        ...(origin === 'ai' ? { generatedAt: Date.now() } : {}),
        ...(existing?.generatedAt && origin !== 'ai' ? { generatedAt: existing.generatedAt } : {}),
    };
    await appDatabase.artist_profiles.put(profile);
    await invalidateArtistInfo();
    return profile;
};

/**
 * 加照片：字节交给主进程（它负责量尺寸、必要时降采样、按内容哈希命名）。
 * 同一张图重复加不会产生第二行——文件名就是内容哈希。
 */
export const addArtistPhotos = async (
    entityId: string,
    files: readonly Blob[],
): Promise<{ added: ArtistPhoto[]; skipped: number }> => {
    const bridge = typeof window !== 'undefined' ? window.electron : undefined;
    if (!bridge?.saveArtistPhoto) return { added: [], skipped: files.length };
    const existing = new Set(artistPhotosOf(entityId).map(photo => photo.file));
    const added: ArtistPhoto[] = [];
    let skipped = 0;
    for (const file of files) {
        if (existing.size + added.length >= 24) {
            skipped += 1;
            continue;
        }
        const bytes = await file.arrayBuffer();
        const stored = await bridge.saveArtistPhoto(entityId, bytes).catch(() => null);
        if (!stored) {
            skipped += 1;
            continue;
        }
        if (existing.has(stored.file)) {
            skipped += 1;
            continue;
        }
        existing.add(stored.file);
        const photo: ArtistPhoto = {
            id: createArtistPhotoId(),
            entityId,
            file: stored.file,
            mimeType: stored.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
            width: stored.width,
            height: stored.height,
            bytes: stored.bytes,
            origin: 'user',
            createdAt: Date.now(),
            ...(stored.originalWidth ? { originalWidth: stored.originalWidth, originalHeight: stored.originalHeight } : {}),
        };
        await appDatabase.artist_photos.put(photo);
        added.push(photo);
    }
    if (added.length > 0) await invalidateArtistInfo();
    return { added, skipped };
};

export const removeArtistPhoto = async (photo: ArtistPhoto): Promise<void> => {
    const bridge = typeof window !== 'undefined' ? window.electron : undefined;
    await bridge?.deleteArtistPhoto(photo.entityId, photo.file).catch(() => false);
    await appDatabase.artist_photos.delete(photo.id);
    await invalidateArtistInfo();
};

export const setArtistPhotoPinned = async (photo: ArtistPhoto, pinned: boolean): Promise<void> => {
    const existing = await appDatabase.artist_photos.get(photo.id);
    if (!existing) return;
    // 一个歌手只钉一张：钉新的先把旧的放开。
    if (pinned) {
        const photos = await appDatabase.artist_photos.where('entityId').equals(photo.entityId).toArray();
        const others = photos.filter(item => item.id !== photo.id && item.pinned);
        if (others.length > 0) {
            await appDatabase.artist_photos.bulkPut(others.map(item => ({ ...item, pinned: false })));
        }
    }
    await appDatabase.artist_photos.put({ ...existing, pinned });
    await invalidateArtistInfo();
};

/** 清掉磁盘上不在图库里的照片（含临时文件与孤儿缩略图）。只在启动后跑一次。 */
export const cleanArtistPhotoOrphans = async (): Promise<{ removed: number }> => {
    const bridge = typeof window !== 'undefined' ? window.electron : undefined;
    if (!bridge?.cleanArtistPhotos) return { removed: 0 };
    const photos = await appDatabase.artist_photos.toArray();
    const known = photos.map(photo => `${photo.entityId}/${photo.file}`);
    const result = await bridge.cleanArtistPhotos(known).catch(() => ({ removed: 0 }));
    return { removed: result.removed };
};

/** 联网检索返回的一张候选图（还没有落盘）。 */
export interface ArtistPhotoCandidate {
    title: string;
    url: string;
    width: number;
    height: number;
    credit?: string;
    sourceUrl?: string;
    provider?: 'wikipedia' | 'commons' | 'bing' | 'duckduckgo';
}

/** 只在用户明确点「联网找图」时调用；返回候选，落盘要再逐张勾选。 */
export const searchArtistPhotosFor = async (
    artistName: string,
    options: { language?: string; limit?: number } = {},
): Promise<ArtistPhotoCandidate[]> => {
    const bridge = typeof window === 'undefined' ? undefined : window.electron;
    if (!bridge?.searchArtistPhotos) return [];
    const candidates = await bridge
        .searchArtistPhotos({ artistName, language: options.language, limit: options.limit })
        .catch(() => []);
    return Array.isArray(candidates) ? candidates as ArtistPhotoCandidate[] : [];
};

/** 把用户勾选的候选下载并落盘，然后登记一行；字节只经主进程写一次。 */
export const downloadArtistPhotoFor = async (
    entityId: string,
    candidate: ArtistPhotoCandidate,
): Promise<ArtistPhoto | null> => {
    const bridge = typeof window === 'undefined' ? undefined : window.electron;
    if (!bridge?.downloadArtistPhoto) return null;
    const written = await bridge
        .downloadArtistPhoto({ entityId, url: candidate.url, credit: candidate.credit, sourceUrl: candidate.sourceUrl })
        .catch(() => null);
    if (!written?.file) return null;
    return registerArtistPhoto(entityId, written, {
        origin: 'ai-search',
        credit: written.credit ?? candidate.credit,
        sourceUrl: written.sourceUrl ?? candidate.sourceUrl,
    });
};

/** 主进程已经落好盘（下载或用户拖入且字节已在主进程写过）时，只登记数据库行。 */
export const registerArtistPhoto = async (
    entityId: string,
    written: { file: string; width: number; height: number; bytes: number; mimeType: string },
    details: { origin: ArtistPhotoOrigin; credit?: string; sourceUrl?: string },
): Promise<ArtistPhoto | null> => {
    if (!written.file) return null;
    const photos = await appDatabase.artist_photos.where('entityId').equals(entityId).toArray();
    if (photos.some(photo => photo.file === written.file)) return null;
    if (photos.length >= ARTIST_PHOTO_MAX_PER_ARTIST) throw new Error('Too many photos for this artist');
    const photo: ArtistPhoto = {
        id: `artist-photo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        entityId,
        file: written.file,
        mimeType: written.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
        width: written.width,
        height: written.height,
        bytes: written.bytes,
        origin: details.origin,
        createdAt: Date.now(),
        ...(details.credit ? { credit: details.credit } : {}),
        ...(details.sourceUrl ? { sourceUrl: details.sourceUrl } : {}),
    };
    await appDatabase.artist_photos.put(photo);
    await invalidateArtistInfo();
    return photo;
};

/** 歌手合并时把照片与简介搬到存活的那个 id 上（旧 id 上的东西一并删掉）。 */
export const moveArtistInfo = async (fromEntityId: string, toEntityId: string): Promise<void> => {
    if (!fromEntityId || !toEntityId || fromEntityId === toEntityId) return;
    const [profile, photos] = await Promise.all([
        appDatabase.artist_profiles.get(fromEntityId),
        appDatabase.artist_photos.where('entityId').equals(fromEntityId).toArray(),
    ]);
    if (profile) {
        const target = await appDatabase.artist_profiles.get(toEntityId);
        if (!target) await appDatabase.artist_profiles.put({ ...profile, id: toEntityId, updatedAt: Date.now() });
        await appDatabase.artist_profiles.delete(fromEntityId);
    }
    if (photos.length > 0) {
        await appDatabase.artist_photos.bulkPut(photos.map(photo => ({ ...photo, id: `${photo.id}:${toEntityId}`, entityId: toEntityId })));
        await Promise.all(photos.map(photo => appDatabase.artist_photos.delete(photo.id)));
    }
    if (profile || photos.length > 0) await invalidateArtistInfo();
};
