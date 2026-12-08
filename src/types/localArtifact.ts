// src/types/localArtifact.ts
// One row per physical artifact on disk. Covers, lyric timelines and stems share
// this shape so a single sweep can find files no song points at any more.

export type LocalArtifactKind = 'cover' | 'lyrics' | 'stems';

export interface LocalArtifact {
    /** Content address: `sha256:<hex>`. The file name on disk is the hex part. */
    id: string;
    kind: LocalArtifactKind;
    mimeType: string;
    /** Bytes on disk, as measured when the artifact was written. */
    size: number;
    createdAt: number;
    /**
     * Which engine produced these bytes (for example the separation model
     * version). When the engine changes, rows with an older producer can be
     * regenerated instead of kept forever.
     */
    producer?: string;
    /** Legacy cover records carried these while moving blobs out of IndexedDB. */
    backend?: 'electron' | 'opfs';
    migratedAt?: number;
    blob?: Blob;
}

/** Fields a caller must supply when recording a new artifact. */
export type NewLocalArtifact = Omit<LocalArtifact, 'createdAt' | 'kind'> & {
    kind: LocalArtifactKind;
    createdAt?: number;
};
