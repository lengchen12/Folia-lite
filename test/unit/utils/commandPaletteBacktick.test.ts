// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isCommandPaletteBacktick } from '../../../src/utils/keyboardTargets';

// test/unit/utils/commandPaletteBacktick.test.ts
// 命令面板的第二个入口：没有一个修饰键的 `。
//
// 与 Ctrl+K 的关键差别只有一条：它必须让文字输入先行。一个裸键在输入框里就是一个字符，
// 在那里把它当快捷键会让人打不出 `。

type KeyInit = { key?: string; code?: string; target?: EventTarget | null; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean };

const press = ({ key = '`', code = 'Backquote', target = null, ctrlKey = false, metaKey = false, altKey = false, shiftKey = false }: KeyInit = {}) => ({
    key,
    code,
    target,
    ctrlKey,
    metaKey,
    altKey,
    shiftKey,
}) as unknown as KeyboardEvent;

describe('isCommandPaletteBacktick', () => {
    it('opens on the bare key', () => {
        expect(isCommandPaletteBacktick(press())).toBe(true);
    });

    it('reads the physical key, so a layout that types something else still opens it', () => {
        expect(isCommandPaletteBacktick(press({ key: '~' }))).toBe(true);
    });

    it('stays out of the way when any modifier is held', () => {
        expect(isCommandPaletteBacktick(press({ ctrlKey: true }))).toBe(false);
        expect(isCommandPaletteBacktick(press({ metaKey: true }))).toBe(false);
        expect(isCommandPaletteBacktick(press({ altKey: true }))).toBe(false);
        expect(isCommandPaletteBacktick(press({ shiftKey: true }))).toBe(false);
    });

    it('ignores every other key', () => {
        expect(isCommandPaletteBacktick(press({ key: 'k', code: 'KeyK' }))).toBe(false);
    });

    it('lets a text field have the character', () => {
        const input = document.createElement('input');
        const textarea = document.createElement('textarea');
        expect(isCommandPaletteBacktick(press({ target: input }))).toBe(false);
        expect(isCommandPaletteBacktick(press({ target: textarea }))).toBe(false);
    });

    it('fires on a plain element', () => {
        expect(isCommandPaletteBacktick(press({ target: document.body }))).toBe(true);
    });
});
