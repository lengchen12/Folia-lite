import React from 'react';
import type { SongRating } from '../../services/ratingNames';

// src/components/ui/RatingHeart.tsx
// The rating mark: an empty heart when a song has no rating, and a filled heart with the number
// knocked out of it when it has one. It is inline SVG on purpose — the rating shows up in the
// player panel, in a song row and in a playlist title, so subscription to an icon font or a sprite
// would cost a request we do not make.
//
// The digit is a mask, not a second colour: the hole has to let the button underneath show
// through, which is what makes the mark read as "carved out of the heart" rather than "stamped on
// top of it".

/** The heart outline, same box as lucide's own heart so the swap keeps the row's metrics. */
const HEART_PATH =
    'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';

type RatingHeartProps = {
    /** `null` draws the empty heart: the song is not on any shelf. */
    rating: SongRating | null;
    size?: number;
    className?: string;
};

export const RatingHeart: React.FC<RatingHeartProps> = ({ rating, size = 20, className }) => {
    // Unique per instance: a page can hold many hearts and two SVGs sharing a mask id fight over it.
    const maskId = `rating-heart-${React.useId().replace(/:/g, '')}`;

    if (rating === null) {
        return (
            <svg
                viewBox="0 0 24 24"
                width={size}
                height={size}
                className={className}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                data-rating="none"
            >
                <path d={HEART_PATH} />
            </svg>
        );
    }

    return (
        <svg
            viewBox="0 0 24 24"
            width={size}
            height={size}
            className={className}
            aria-hidden="true"
            data-rating={rating}
            data-rating-digit={rating}
        >
            <defs>
                <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
                    <path d={HEART_PATH} fill="#fff" />
                    {/* The full-width digits sit low in the heart; y and size are tuned so 1 and 4
                        both stay inside the lobes from 18 px up. */}
                    <text
                        x="12"
                        y="14.6"
                        textAnchor="middle"
                        fontSize="10.6"
                        fontWeight="800"
                        fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif"
                        fill="#000"
                    >
                        {rating}
                    </text>
                </mask>
            </defs>
            <rect width="24" height="24" fill="currentColor" mask={`url(#${maskId})`} />
        </svg>
    );
};

/**
 * A row of filled hearts, for a shelf's title (`♥♥♥` drawn as icons instead of glyphs, so the
 * title matches the mark on the songs and does not fall back to an emoji heart on some systems).
 */
export const RatingHearts: React.FC<{ count: number; size?: number; className?: string }> = ({ count, size = 15, className }) => (
    <span className={className ? `inline-flex items-center gap-[2px] ${className}` : 'inline-flex items-center gap-[2px]'} data-rating-hearts={count}>
        {Array.from({ length: count }, (_, index) => (
            <svg
                key={index}
                viewBox="0 0 24 24"
                width={size}
                height={size}
                fill="currentColor"
                aria-hidden="true"
            >
                <path d={HEART_PATH} />
            </svg>
        ))}
    </span>
);

export default RatingHeart;
