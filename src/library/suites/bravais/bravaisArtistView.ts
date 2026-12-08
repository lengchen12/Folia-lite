import type { BravaisArtistViewMode } from './bravaisLayer';

// src/library/suites/bravais/bravaisArtistView.ts
// 歌手页墙面的三种排法（缝顶那颗图标循环切换，海报与列表面板是同一个开关）：
//   mixed  —— 热门歌曲 + 专辑混排（原来的样子，默认）
//   songs  —— 忽略专辑那一层，把这位歌手的歌全铺开
//   albums —— 只有专辑，每张各占一格
// 文案键与循环顺序只写在这一处，两个入口不会各说各话。

/** 循环顺序：单曲 + 专辑 → 所有歌曲 → 所有专辑 → 回到开头。 */
export const BRAVAIS_ARTIST_VIEW_CYCLE: readonly BravaisArtistViewMode[] = ['mixed', 'songs', 'albums'];

/** 当前排法的文案键（已翻译的文字由调用方 t() 取）。 */
export const BRAVAIS_ARTIST_VIEW_LABEL: Record<BravaisArtistViewMode, string> = {
    mixed: 'libraryBravaisArtist.viewMixed',
    songs: 'libraryBravaisArtist.viewSongs',
    albums: 'libraryBravaisArtist.viewAlbums',
};

export const nextBravaisArtistViewMode = (mode: BravaisArtistViewMode): BravaisArtistViewMode => {
    const index = BRAVAIS_ARTIST_VIEW_CYCLE.indexOf(mode);
    return BRAVAIS_ARTIST_VIEW_CYCLE[(index + 1) % BRAVAIS_ARTIST_VIEW_CYCLE.length] ?? 'mixed';
};
