// src/types/localCover.ts
// Defines content-addressed local cover records independently from local-song metadata.

// 'none' is a verdict, not a source: the file was read once and carried no art, so the wall paints
// the generated poster and stops asking the disk for this song until its file revision changes.
export type LocalCoverSourceKind = 'folder' | 'embedded' | 'none';

export type LocalCoverAssetBackend = 'electron' | 'opfs';

export interface LocalCoverAsset {
  id: string;
  mimeType: string;
  size: number;
  createdAt: number;
  backend?: LocalCoverAssetBackend;
  migratedAt?: number;
  blob?: Blob; // Legacy v0.9 migration input; new writes never persist this field.
}

export interface LocalCoverPayload {
  assetId: string;
  blob: Blob;
}
