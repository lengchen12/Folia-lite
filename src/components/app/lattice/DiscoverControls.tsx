import { Play, RefreshCw } from 'lucide-react';

// src/components/app/lattice/DiscoverControls.tsx
// The smart playlist page's own controls, on top of the wall: 「换一批」 which draws another batch,
// and 「播放这批」 which replaces the play queue with what is on screen. They sit where the queue
// wall's buttons sit, so the wall's camera and back button do not move between the two walls.
//
// The page used to ask which of three questions it was (熟悉 / 陌生 / 随机) with a row of chips.
// That question is now the playlist dropdown beside these two buttons (SmartPlaylistPicker).

export type DiscoverControlsProps = {
    canReroll: boolean;
    /** False while there is no batch to play (the first read is still running, or the library is empty). */
    hasBatch: boolean;
    labels: { reroll: string; playBatch: string };
    onReroll: () => void;
    onPlayBatch: () => void;
};

export default function DiscoverControls({
    canReroll,
    hasBatch,
    labels,
    onReroll,
    onPlayBatch,
}: DiscoverControlsProps) {
    return (
        <>
            {/* `aria-disabled` and not `disabled`: a disabled button cannot hold the focus, and these
                are reached from the keyboard like any other control on the wall. */}
            <button type="button" className="lattice-back lattice-refresh" aria-disabled={!canReroll}
                onMouseDown={event => event.preventDefault()}
                onClick={() => { if (canReroll) onReroll(); }}
                aria-label={labels.reroll} title={labels.reroll}>
                <RefreshCw size={18} />
            </button>
            <button type="button" className="lattice-back lattice-refresh lattice-batch" aria-disabled={!hasBatch}
                onMouseDown={event => event.preventDefault()}
                onClick={() => { if (hasBatch) onPlayBatch(); }}
                aria-label={labels.playBatch} title={labels.playBatch}>
                <Play size={18} fill="currentColor" />
            </button>
        </>
    );
}
