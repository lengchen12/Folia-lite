import { describe, expect, it } from 'vitest';
import {
    toSimplifiedChineseByChar,
    toSimplifiedChineseTtml,
} from '@/services/amll/chineseScript';

describe('chineseScript', () => {
    it('converts traditional glyphs one by one without regional word replacement', () => {
        expect(toSimplifiedChineseByChar('地鐵 捷運 記憶體 滑鼠 軟體 這個 裡面 頭髮'))
            .toBe('地铁 捷运 记忆体 滑鼠 软体 这个 里面 头发');
        expect(toSimplifiedChineseByChar('ABC, 123！')).toBe('ABC, 123！');
    });

    it('only converts TTML text nodes and CDATA content', () => {
        const raw = [
            '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Line">',
            '<body><div><p begin="00:01.000" end="00:03.000" data-note="遇見">遇見 記憶體 &amp; <span>這個</span></p>',
            '<p begin="00:04.000" end="00:06.000"><![CDATA[還沒]]></p></div></body></tt>',
        ].join('');

        const converted = toSimplifiedChineseTtml(raw);
        expect(converted).toContain('itunes:timing="Line"');
        expect(converted).toContain('data-note="遇見"');
        expect(converted).toContain('begin="00:01.000" end="00:03.000"');
        expect(converted).toContain('>遇见 记忆体 &amp; <span>这个</span></p>');
        expect(converted).toContain('<![CDATA[还没]]>');
    });
});
