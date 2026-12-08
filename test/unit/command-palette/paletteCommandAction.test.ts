import { describe, expect, it } from 'vitest';
import { paletteCommandAction } from '../../../src/components/command-palette/paletteCommandAction';

// The palette runs a command row one of three ways. This pins the choice: a surface command that
// fell through to `execute` did nothing at all, so its row looked dead.

describe('paletteCommandAction', () => {
    it('asks for input when the command needs a query', () => {
        expect(paletteCommandAction({ requiresInput: true })).toBe('input');
    });

    it('opens the panel for a command that draws one', () => {
        expect(paletteCommandAction({ surface: {} })).toBe('surface');
        expect(paletteCommandAction({ surface: { onSubmit: () => null } })).toBe('surface');
    });

    it('runs everything else', () => {
        expect(paletteCommandAction({})).toBe('execute');
        expect(paletteCommandAction({ requiresInput: false })).toBe('execute');
    });

    it('prefers the input line when a command wants both', () => {
        expect(paletteCommandAction({ requiresInput: true, surface: {} })).toBe('input');
    });
});
