import type { SongResult } from '../types';

// Shared contracts for renderer recovery ownership.

export type PlaybackRepresentationKind = 'original' | 'transcoded';

export interface PlaybackRepresentation {
    songKey: string;
    sourceRevision: string;
    representationId: string;
    kind: PlaybackRepresentationKind;
    url: string;
    mimeType: string;
    timelineOffsetSec: number;
}

export type PlaybackRecoveryDeckRole = 'active' | 'warm' | 'tail';

export interface PlaybackRecoveryTarget {
    deck: 'A' | 'B';
    role: PlaybackRecoveryDeckRole;
    song: SongResult | null;
    source: string | null;
}
