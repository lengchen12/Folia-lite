import React from 'react';
import { Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconSwap } from './IconSwap';
import { PanelIconButton } from './PanelIconButton';
import { RatingHeart } from '../../ui/RatingHeart';
import type { SongRating } from '../../../services/ratingNames';

// src/components/panelTab/shell/LikeButton.tsx
// The heart of the playing song. The panel shows it in three places: on the song's one line, on
// every tab; in the row under the title on the cover tab; and, larger, among the radio's controls.

/** Whether the playing song is liked, the action, and whether it is out of reach and why. */
export type SongLike = {
    isLiked: boolean;
    onLike: () => void;
    disabled: boolean;
    disabledReason?: string;
    /**
     * How many hearts the song is rated, or `null` for unrated. Omitted by callers that only know
     * "liked or not" — those keep the plain heart. When it is present the mark is the rating one:
     * an empty heart for unrated, a heart with the number carved out otherwise.
     */
    rating?: SongRating | null;
};

type LikeButtonProps = {
    like: SongLike;
    filled?: boolean;
    /** l: the large button of the radio's controls. */
    size?: 'm' | 'l';
    /** Where it sits. */
    className?: string;
};

export const LikeButton: React.FC<LikeButtonProps> = ({ like, filled, size = 'm', className }) => {
    const { t } = useTranslation();

    return (
        <PanelIconButton
            label={like.disabledReason || (like.isLiked ? t('player.unlike') : t('player.like'))}
            size={size}
            filled={filled}
            pressed={like.isLiked}
            disabled={like.disabled}
            onClick={like.onLike}
            className={className}
            style={like.isLiked ? { color: 'var(--pn-like)' } : undefined}
        >
            {/* The heart that was just filled or emptied comes in a little small. */}
            {like.rating === undefined ? (
                <IconSwap name={String(like.isLiked)} speed="move">
                    <Heart size={size === 'l' ? 22 : 20} fill={like.isLiked ? 'currentColor' : 'none'} />
                </IconSwap>
            ) : (
                <IconSwap name={`rating-${like.rating ?? 'none'}`} speed="move">
                    <RatingHeart rating={like.rating} size={size === 'l' ? 22 : 20} />
                </IconSwap>
            )}
        </PanelIconButton>
    );
};

export default LikeButton;
