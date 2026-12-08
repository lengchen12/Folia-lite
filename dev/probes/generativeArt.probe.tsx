import { useMemo, useState } from 'react';

import GenerativeArt from '../../src/components/art/generative/GenerativeArt';
import { GENERATIVE_ART_RATIOS } from '../../src/components/art/generative/aspect';
import { GENERATIVE_ART_RECIPES } from '../../src/components/art/generative/recipes';
import type { GenerativeArtRatio, GenerativeArtTone } from '../../src/components/art/generative/types';
import '../../src/components/art/generative/generativeArt.css';
import type { ProbeDefinition } from './definition';

const SEEDS = ['song:alpha', 'album:beta', 'artist:gamma', 'playlist:delta', 'folder:epsilon', 'song:zeta'];
const TONES: GenerativeArtTone[] = ['ink', 'paper'];

// The five frames a real card can be, all reading the same seed: if one ratio looks empty or
// cropped past recognition here, it will look that way on the wall too.
function box(ratio: GenerativeArtRatio): { width: number; height: number } {
    const [w, h] = ratio.split(':').map(Number);
    const scale = 180 / Math.max(w, h);
    return { width: w * scale, height: h * scale };
}

function GenerativeArtProbe() {
    const [tone, setTone] = useState<GenerativeArtTone>('ink');
    const rows = useMemo(
        () => GENERATIVE_ART_RECIPES.map(recipe => ({ recipe, seeds: SEEDS.slice(0, 3) })),
        [],
    );

    return (
        <div style={{ padding: 24, display: 'grid', gap: 24, background: tone === 'ink' ? '#0d0d0d' : '#f3f1ec', minHeight: '100vh' }}>
            <div style={{ display: 'flex', gap: 8 }}>
                {TONES.map(next => (
                    <button
                        key={next}
                        type="button"
                        data-probe-tone={next}
                        onClick={() => setTone(next)}
                        style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #666', background: tone === next ? '#888' : 'transparent', color: tone === 'ink' ? '#ddd' : '#222' }}
                    >
                        {next}
                    </button>
                ))}
            </div>
            {rows.map(({ recipe, seeds }) => (
                <div key={recipe.id} data-probe-recipe={recipe.id} style={{ display: 'grid', gap: 10 }}>
                    <strong style={{ color: tone === 'ink' ? '#ddd' : '#222', font: '600 13px/1.4 system-ui' }}>{recipe.id}</strong>
                    <div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                        {GENERATIVE_ART_RATIOS.map(ratio => (
                            <div key={ratio} style={{ display: 'grid', gap: 6 }}>
                                <span style={{ color: tone === 'ink' ? '#888' : '#555', font: '11px/1 system-ui' }}>{ratio}</span>
                                <div
                                    className="generative-art-frame"
                                    data-probe-cell={`${recipe.id}:${ratio}`}
                                    style={{ ...box(ratio), border: '1px solid rgba(128,128,128,0.35)' }}
                                >
                                    <GenerativeArt seed={seeds[GENERATIVE_ART_RATIOS.indexOf(ratio) % seeds.length]} ratio={ratio} tone={tone} recipeId={recipe.id} />
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            ))}
        </div>
    );
}

export default {
    id: 'generativeArt',
    title: 'Generative cover art',
    description: 'Each recipe across all five ratios in both tones; empty cells mean a recipe that cannot fill its frame.',
    Component: GenerativeArtProbe,
} satisfies ProbeDefinition;
