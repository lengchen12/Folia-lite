// src/components/command-palette/paletteCommandAction.ts
// What pressing a command row actually does.
//
// Three shapes exist and they are not interchangeable: a command that takes input needs the input
// line, a command that draws its own panel is a place to go rather than work to run, and everything
// else is just work. Running `execute` on the middle shape did nothing, which is why those rows
// looked dead.

export type PaletteCommandAction = 'input' | 'surface' | 'execute';

export interface PaletteCommandActionShape {
    requiresInput?: boolean;
    surface?: unknown;
}

/**
 * `input` wins over `surface`: a command that needs a query is asked for one first, and its panel
 * (when it has one) is drawn from the input line.
 */
export const paletteCommandAction = (command: PaletteCommandActionShape): PaletteCommandAction => {
    if (command.requiresInput) return 'input';
    if (command.surface) return 'surface';
    return 'execute';
};
