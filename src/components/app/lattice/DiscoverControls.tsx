import { RefreshCw } from 'lucide-react';

// src/components/app/lattice/DiscoverControls.tsx
// The smart playlist page's own control, on top of the wall: 「换一批」 which draws another batch.
// It sits where the queue wall's refresh sits, so the wall's camera and back button do not move
// between the two walls. 「播放这批」 used to sit beside it and has been removed: the wall's sections
// each carry their own 「播放这些歌」, so a second page-wide play button only competed with them.
//
// The page used to ask which of three questions it was (熟悉 / 陌生 / 随机) with a row of chips.
// That question is now the playlist dropdown beside this button (SmartPlaylistPicker), and the
// five sections of the library sit after it (LatticeNavCluster).
//
// bare：放进 LatticeChromeBar 时这颗钮只剩图标，底纹与定位由那一条提供。

export type DiscoverControlsProps = {
    canReroll: boolean;
    labels: { reroll: string };
    onReroll: () => void;
    /** 由外层的 LatticeChromeBar 供玻璃：这时钮本身不再画底纹。 */
    bare?: boolean;
};

export default function DiscoverControls({
    canReroll,
    labels,
    onReroll,
    bare = false,
}: DiscoverControlsProps) {
    return (
        /* `aria-disabled` and not `disabled`: a disabled button cannot hold the focus, and these
           are reached from the keyboard like any other control on the wall. */
        <button type="button" className={`lattice-back lattice-refresh${bare ? ' is-bare' : ''}`}
            aria-disabled={!canReroll}
            data-bare={bare ? 'true' : undefined}
            onMouseDown={event => event.preventDefault()}
            onClick={() => { if (canReroll) onReroll(); }}
            aria-label={labels.reroll} title={labels.reroll}>
            <RefreshCw size={18} />
        </button>
    );
}
