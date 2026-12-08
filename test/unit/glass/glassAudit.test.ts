// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { auditGlassHost } from '@/components/glass/glassAudit';

// src/../test/unit/glass/glassAudit.test.ts
// 玻璃失效的「为什么」：祖先破坏 backdrop 采样根时，audit 必须说得出是哪一层、因为什么。
const mount = (childMarkup: string, ancestorStyle = ''): HTMLElement => {
    document.body.innerHTML = '';
    const ancestor = document.createElement('div');
    ancestor.setAttribute('style', ancestorStyle);
    ancestor.className = 'ancestor';
    ancestor.innerHTML = childMarkup;
    document.body.appendChild(ancestor);
    return ancestor.querySelector<HTMLElement>('.surface')!;
};

describe('glass host audit', () => {
    it('passes a clean host', () => {
        const surface = mount('<div class="surface"></div>');
        expect(auditGlassHost(surface)).toEqual({ blocked: false, reason: null, ancestor: null });
    });

    it('blames an ancestor transform', () => {
        const surface = mount('<div class="surface"></div>', 'transform: translateY(0)');
        expect(auditGlassHost(surface)).toEqual({ blocked: true, reason: 'ancestor-transform', ancestor: 'div.ancestor' });
    });

    it('blames an ancestor with partial opacity', () => {
        const surface = mount('<div class="surface"></div>', 'opacity: 0.5');
        expect(auditGlassHost(surface).reason).toBe('ancestor-opacity');
    });

    it('blames an ancestor filter', () => {
        const surface = mount('<div class="surface"></div>', 'filter: blur(2px)');
        expect(auditGlassHost(surface).reason).toBe('ancestor-filter');
    });

    it('reports a hidden surface itself', () => {
        const surface = mount('<div class="surface" hidden></div>');
        surface.style.display = 'none';
        expect(auditGlassHost(surface)).toMatchObject({ blocked: true, reason: 'hidden' });
    });

    it('is safe without an element', () => {
        expect(auditGlassHost(null)).toEqual({ blocked: false, reason: null, ancestor: null });
    });
});
