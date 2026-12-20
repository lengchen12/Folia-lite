import { describe, expect, it } from 'vitest';
import { resolveWindowCornerRadius } from '../../../src/components/app/AppShell';

// test/unit/app/windowCornerRadius.test.ts
// 透明播放窗口的圆角半径跟 Windows 11 原生窗口一致：8px。

describe('resolveWindowCornerRadius', () => {
    it('uses 8px to match the Windows 11 native window radius', () => {
        expect(resolveWindowCornerRadius()).toBe('8px');
    });
});
