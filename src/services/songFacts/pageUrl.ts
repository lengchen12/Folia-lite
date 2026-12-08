// src/services/songFacts/pageUrl.ts
//
// A platform used to be able to offer a web page for a song. Local files have none, so this answers
// nothing and the two call sites keep their shape until the panels that show it are rewritten.

import type { SongResult } from '../../types';
import type { OnlineProviderId } from '../../types/onlineMusic';

export const getProviderSongPageUrl = (
    _song: SongResult | null | undefined,
    _providerId?: OnlineProviderId,
): string | null => null;
