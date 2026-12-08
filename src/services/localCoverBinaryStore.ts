import type { LocalCoverAssetBackend } from '../types/localCover';
import { isBlob } from '../utils/blobGuards';

// src/services/localCoverBinaryStore.ts
// Persists canonical local covers outside IndexedDB with the same validated layout used by stable URLs.

const ASSET_ID_PATTERN = /^sha256:([0-9a-f]{64})$/;
const ALLOWED_MIME_TYPES = new Set([
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/heic',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface LocalCoverBinaryWriteResult {
  backend: LocalCoverAssetBackend;
  mimeType: string;
  size: number;
}

export const isValidLocalCoverAssetId = (value: unknown): value is string => (
  typeof value === 'string' && ASSET_ID_PATTERN.test(value)
);

export const normalizeLocalCoverMimeType = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const normalized = value.toLowerCase();
  return ALLOWED_MIME_TYPES.has(normalized) ? normalized : null;
};

const hasElectronBridge = (): boolean => (
  typeof window !== 'undefined'
  && typeof window.electron?.hasLocalCoverAsset === 'function'
  && typeof window.electron?.saveLocalCoverAsset === 'function'
  && typeof window.electron?.removeLocalCoverAsset === 'function'
);

export const isLocalCoverAssetRuntimeSupported = (): boolean => hasElectronBridge();

export const hasLocalCoverBinary = async (assetId: string): Promise<boolean> => {
  if (!isValidLocalCoverAssetId(assetId)) return false;
  return hasElectronBridge() ? window.electron!.hasLocalCoverAsset(assetId) : false;
};

export const writeLocalCoverBinary = async (
  assetId: string,
  value: unknown,
): Promise<LocalCoverBinaryWriteResult | null> => {
  const mimeType = isBlob(value) ? normalizeLocalCoverMimeType(value.type) : null;
  if (!isValidLocalCoverAssetId(assetId) || !isBlob(value) || value.size <= 0 || !mimeType) return null;

  if (!hasElectronBridge()) return null;
  await window.electron!.saveLocalCoverAsset(assetId, await value.arrayBuffer(), mimeType);
  return { backend: 'electron', mimeType, size: value.size };
};

export const removeLocalCoverBinary = async (assetId: string): Promise<void> => {
  if (!isValidLocalCoverAssetId(assetId) || !hasElectronBridge()) return;
  await window.electron!.removeLocalCoverAsset(assetId);
};

export const clearLocalCoverBinaries = async (): Promise<void> => {
  if (!hasElectronBridge()) return;
  await window.electron!.clearLocalCoverAssets();
};
