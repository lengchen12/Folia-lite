import { appDatabase, type AppDatabase } from '../appDatabase';
import type { LocalArtifact, LocalArtifactKind, NewLocalArtifact } from '../../types/localArtifact';

const now = (): number => Date.now();

export interface ArtifactRepository {
    put(artifact: NewLocalArtifact): Promise<LocalArtifact>;
    get(id: string): Promise<LocalArtifact | undefined>;
    list(kind?: LocalArtifactKind): Promise<LocalArtifact[]>;
    forget(id: string): Promise<void>;
    findOrphans(): Promise<string[]>;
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
    const findOrphans = async (): Promise<string[]> => {
        const songs = await database.local_music.toArray();
        const referenced = new Set<string>();
        for (const song of songs) {
            if (song.localCoverAssetId) referenced.add(song.localCoverAssetId);
            if (song.localLyricsAssetId) referenced.add(song.localLyricsAssetId);
            if (song.localStemsAssetId) referenced.add(song.localStemsAssetId);
        }
        const artifacts = await database.local_artifacts.toArray();
        return artifacts.filter(artifact => !referenced.has(artifact.id)).map(artifact => artifact.id);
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
