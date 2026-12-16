import { appDatabase, type AppDatabase } from '../appDatabase';
import type { LocalArtifact, LocalArtifactKind, NewLocalArtifact } from '../../types/localArtifact';
import type { LocalSong } from '../../types';

const now = (): number => Date.now();
/** 分批读表的批大小：足够摊薄单批时间，又不至于为一件小事排太多轮。 */
const ORPHAN_CHUNK_SIZE = 500;

export interface ArtifactRepository {
    put(artifact: NewLocalArtifact): Promise<LocalArtifact>;
    get(id: string): Promise<LocalArtifact | undefined>;
    list(kind?: LocalArtifactKind): Promise<LocalArtifact[]>;
    forget(id: string): Promise<void>;
    /** `songs`：调用方已经读出来的曲库摘要行；给了就不再整张扫 `local_music`。 */
    findOrphans(songs?: readonly LocalSong[]): Promise<string[]>;
    forgetOrphans(): Promise<string[]>;
}

/**
 * Artifact rows live in the library database; the bytes live on disk. The two
 * are tied only by the content address, so this module never touches files —
 * it answers "which rows exist" and "which of them nobody points at".
 */
export const createArtifactRepository = (database: AppDatabase = appDatabase): ArtifactRepository => {
    const put = async (artifact: NewLocalArtifact): Promise<LocalArtifact> => {
        const record: LocalArtifact = {
            id: artifact.id,
            kind: artifact.kind,
            mimeType: artifact.mimeType,
            size: artifact.size,
            producer: artifact.producer,
            createdAt: artifact.createdAt ?? now(),
        };
        await database.local_artifacts.put(record);
        return record;
    };

    const get = (id: string): Promise<LocalArtifact | undefined> => database.local_artifacts.get(id);

    const list = (kind?: LocalArtifactKind): Promise<LocalArtifact[]> => (
        kind
            ? database.local_artifacts.where('kind').equals(kind).toArray()
            : database.local_artifacts.toArray()
    );

    const forget = (id: string): Promise<void> => database.local_artifacts.delete(id);

    /**
     * Walks the songs instead of keeping a reference count: the three references
     * already live on the song row, and a rescan that rebuilds songs cannot
     * leave a counter drifting.
     */
    /**
     * 分批读两张大表：一万首歌的 `toArray` 会在主线程上摊成一大段，把帧卡掉；
     * 每批之间让出一个宏任务，书墙和播放的帧就能插进来。
     */
    const readInChunks = async <Row>(read: (offset: number, limit: number) => Promise<Row[]>, visit: (rows: Row[]) => void): Promise<void> => {
        for (let offset = 0; ; offset += ORPHAN_CHUNK_SIZE) {
            const rows = await read(offset, ORPHAN_CHUNK_SIZE);
            if (rows.length === 0) return;
            visit(rows);
            if (rows.length < ORPHAN_CHUNK_SIZE) return;
            await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
    };

    const findOrphans = async (songs?: readonly LocalSong[]): Promise<string[]> => {
        const referenced = new Set<string>();
        const visit = (list: readonly LocalSong[]) => {
            for (const song of list) {
                if (song.localCoverAssetId) referenced.add(song.localCoverAssetId);
                if (song.localLyricsAssetId) referenced.add(song.localLyricsAssetId);
                if (song.localStemsAssetId) referenced.add(song.localStemsAssetId);
            }
        };
        if (songs) {
            visit(songs);
        } else {
            await readInChunks(
                (offset, limit) => database.local_music.offset(offset).limit(limit).toArray(),
                visit,
            );
        }
        const orphans: string[] = [];
        await readInChunks(
            (offset, limit) => database.local_artifacts.offset(offset).limit(limit).toArray(),
            artifacts => {
                for (const artifact of artifacts) {
                    if (!referenced.has(artifact.id)) orphans.push(artifact.id);
                }
            },
        );
        return orphans;
    };

    /**
     * Rows go first: a file left behind is dead weight, a row without bytes is a
     * broken player. Returns the ids whose bytes the caller should delete.
     */
    const forgetOrphans = async (): Promise<string[]> => {
        const orphans = await findOrphans();
        if (orphans.length === 0) return orphans;
        await database.local_artifacts.bulkDelete(orphans);
        return orphans;
    };

    return { put, get, list, forget, findOrphans, forgetOrphans };
};

export const artifactRepository = createArtifactRepository();
