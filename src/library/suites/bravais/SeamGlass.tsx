// src/library/suites/bravais/SeamGlass.tsx
//
// 二级信息条（列表 / 专辑 / 歌手 …那一层）的统一「玻璃底」：
// 用首页那两种条同一套素材——正在播放的封面（没有就按天从当前层挑一张）、
// 纵向/横向渐变遮罩、以及设置里的「始终透明 / 材质 / 模糊」三档开关。
//
// 它只负责「底」，不碰旧信息条里的任何内容：铺在 .bravais-seam 里最下面一层，
// 内容自己在上面对齐。首页那条（我们自己的面板）自带玻璃，会被 CSS 的 :has() 隐掉。

import { useMemo, useRef } from 'react';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLibraryWallLookStore } from '../../../stores/useLibraryWallLookStore';
import { useCoverTone } from './middleBar/useCoverTone';
import type { BravaisLayer } from './bravaisLayer';
import { useGlassSurface } from '../../../components/glass/useGlassSurface';
import { useGlassDaylight } from '../../../components/glass/useGlassDaylight';

export const SeamGlass: React.FC<{ layer: BravaisLayer | null; row: boolean }> = ({ layer, row }) => {
    const playingCover = usePlaybackStore(state => state.cachedCoverUrl);
    const seamClear = useLibraryWallLookStore(state => state.seamClear);
    const seamStyle = useLibraryWallLookStore(state => state.seamStyle);
    const seamBlur = useLibraryWallLookStore(state => state.backdropBlur);
    const seamOpacity = useLibraryWallLookStore(state => state.seamOpacity);
    const seamBlurPx = useLibraryWallLookStore(state => state.seamBlurPx);

    const fallbackCover = useMemo(() => {
        const covers = (layer?.items ?? []).map(item => item.coverUrl).filter((url): url is string => Boolean(url));
        if (covers.length === 0) return null;
        const day = Math.floor(Date.now() / 86_400_000);
        return covers[(day * 2_654_435_761 >>> 0) % covers.length];
    }, [layer]);

    const seamRef = useRef<HTMLDivElement | null>(null);
    const glass = useGlassSurface({
        preset: 'seam-bar',
        targetRef: seamRef,
        daylight: useGlassDaylight(),
    });

    const coverUrl = playingCover ?? fallbackCover;
    const tone = useCoverTone(coverUrl);

    return (
        <div
            ref={seamRef}
            data-glass={glass.on ? 'on' : 'off'}
            className="mb-seam-glass"
            data-cover-tone={tone ?? undefined}
            data-mb-clear={seamClear ? 'true' : 'false'}
            data-mb-material={seamStyle}
            data-mb-blur={seamBlur ? 'true' : 'false'}
            data-mb-axis={row ? 'y' : 'x'}
            style={{
                ['--bravais-seam-opacity' as string]: `${seamOpacity}%`,
                ['--bravais-seam-blur' as string]: `${seamBlurPx}px`,
            }}
            aria-hidden
        >
            {coverUrl ? <img className="mb-seam-glass__cover" src={coverUrl} alt="" /> : null}
            <span className="mb-seam-glass__scrim" />
        </div>
    );
};

export default SeamGlass;
