import type { LocalSong } from '../types';
import { isValidLocalCoverAssetId } from './localCoverBinaryStore';
import { getSizedCoverUrl } from '../utils/coverUrl';

// src/services/localCoverAssetUrl.ts
// Resolves content-addressed local covers to stable Electron protocol URLs.

const hasElectronCoverProtocol = (): boolean => (
  typeof window !== 'undefined' && typeof window.electron?.hasLocalCoverAsset === 'function'
);

export const getLocalCoverAssetUrl = (assetId: string | undefined, size?: number): string | null => {
  if (!isValidLocalCoverAssetId(assetId) || !hasElectronCoverProtocol()) return null;
  const url = `folia-cover://asset/${encodeURIComponent(assetId)}`;
  return size ? getSizedCoverUrl(url, size) : url;
};

export const isLocalCoverAssetUrl = (url: string | null | undefined): url is string => (
  typeof url === 'string' && url.startsWith('folia-cover://asset/')
);

export const getPreferredLocalSongCoverUrl = (song: LocalSong): string | null => {
  const localCoverUrl = getLocalCoverAssetUrl(song.localCoverAssetId, 1024);
  return song.useOnlineCover
    ? song.onlineMetadata?.coverUrl || localCoverUrl
    : localCoverUrl || song.onlineMetadata?.coverUrl || null;
};
