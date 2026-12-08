// src/types/playerLayout.ts
// Geometry the player exposes to overlays. Formerly part of the mod contract
// (src/mods/folium/contract.ts); mods are gone, the shapes live on so the
// overlay layout code keeps its vocabulary.

export interface FoliumLayoutRect {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

export interface FoliumPlayerObstacle {
    readonly role: 'navigation' | 'window' | 'playback' | 'now-playing' | 'panel' | 'notification' | (string & {});
    readonly kind: 'control' | 'reveal-area';
    readonly rect: FoliumLayoutRect;
}

export interface FoliumPlayerLayout {
    readonly bounds: FoliumLayoutRect;
    readonly insets: Readonly<{ top: number; right: number; bottom: number; left: number }>;
    readonly obstacles: readonly FoliumPlayerObstacle[];
}
