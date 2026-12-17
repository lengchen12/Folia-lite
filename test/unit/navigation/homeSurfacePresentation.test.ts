import { describe, expect, it } from 'vitest';
import { buildHomeSurfacePresentation } from '../../../src/components/app/presentation/buildHomeSurfacePresentation';

// test/unit/navigation/homeSurfacePresentation.test.ts

describe('buildHomeSurfacePresentation', () => {
    it('shows Home only on an unobstructed home view', () => {
        expect(buildHomeSurfacePresentation({
            currentView: 'home',
            isPanelOpen: false,
        })).toEqual({
            shouldKeepHomeMounted: true,
            shouldShowHomeSurface: true,
            shouldRevealHomeSurface: true,
        });
    });

    it('does not remount Home behind player panel overlays', () => {
        expect(buildHomeSurfacePresentation({
            currentView: 'player',
            isPanelOpen: true,
        })).toEqual({
            shouldKeepHomeMounted: false,
            shouldShowHomeSurface: false,
            shouldRevealHomeSurface: false,
        });
    });

    it('does not reveal Home while player view waits for delayed unmount', () => {
        expect(buildHomeSurfacePresentation({
            currentView: 'player',
            isPanelOpen: false,
        })).toEqual({
            shouldKeepHomeMounted: false,
            shouldShowHomeSurface: false,
            shouldRevealHomeSurface: false,
        });
    });

    it('hides Home while the player panel covers it', () => {
        expect(buildHomeSurfacePresentation({
            currentView: 'home',
            isPanelOpen: true,
        })).toEqual({
            shouldKeepHomeMounted: true,
            shouldShowHomeSurface: false,
            shouldRevealHomeSurface: false,
        });
    });

    it('keeps Home mounted and visible, but not interactive, while a wall handoff lands Lattice on it', () => {
        expect(buildHomeSurfacePresentation({
            currentView: 'lattice',
            isPanelOpen: false,
            keepsHomeForHandoff: true,
        })).toEqual({
            shouldKeepHomeMounted: true,
            shouldShowHomeSurface: false,
            shouldRevealHomeSurface: true,
        });
    });
});
