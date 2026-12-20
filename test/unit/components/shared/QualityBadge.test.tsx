// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QualityBadge from '@/components/shared/QualityBadge';
import type { AudioQualityTier } from '@/utils/audioQuality';

// test/unit/components/shared/QualityBadge.test.tsx
// 音质徽标：档位 → 核心 icon + 角标符号 + 分档颜色；unknown 在胶囊通过 hideUnknown 隐藏。

const { tMock } = vi.hoisted(() => ({
    tMock: (key: string, params?: Record<string, unknown>) => (
        params ? `${key} ${JSON.stringify(params)}` : key
    ),
}));

vi.mock('react-i18next', async () => {
    const actual = (await vi.importActual('react-i18next')) as Record<string, unknown>;
    return {
        ...actual,
        useTranslation: () => ({
            t: tMock,
            i18n: { language: 'zh-CN' },
        }),
    };
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const renderBadge = async (props: React.ComponentProps<typeof QualityBadge>) => {
    await act(async () => {
        root!.render(<QualityBadge {...props} />);
    });
};

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    container = null;
    root = null;
});

describe('QualityBadge', () => {
    it.each<[AudioQualityTier, string, string]>([
        ['cd-plus-plus', 'H', 'qualityBadge.tierCdPlusPlus'],
        ['cd-plus', '+', 'qualityBadge.tierCdPlus'],
        ['cd', '', 'qualityBadge.tierCd'],
        ['lossy-plus', '+', 'qualityBadge.tierLossyPlus'],
        ['lossy', '', 'qualityBadge.tierLossy'],
        ['lossy-minus', '\u2212', 'qualityBadge.tierLossyMinus'],
        ['unknown', '', 'qualityBadge.tierUnknown'],
    ])('档位 %s 渲染对应角标 %j 与标题', async (tier, marker, labelKey) => {
        await renderBadge({ tier, spec: 'FLAC · 16bit · 44.1kHz' });
        const badge = container!.querySelector(`[data-quality-tier="${tier}"]`) as HTMLElement;
        expect(badge).not.toBeNull();
        expect(badge.getAttribute('data-quality-marker')).toBe(marker);
        expect(badge.getAttribute('role')).toBe('img');
        expect(badge.getAttribute('aria-label')).toBe(labelKey);
        expect(badge.getAttribute('title')).toBe(
            `${labelKey} · FLAC · 16bit · 44.1kHz${tier === 'unknown' ? ' · qualityBadge.unknownHint' : ''}`,
        );
        expect(badge.querySelector('svg')).not.toBeNull();
    });

    it.each<[AudioQualityTier, string, string]>([
        ['cd-plus-plus', 'rgb(215, 169, 59)', 'rgb(154, 106, 10)'],
        ['cd-plus', 'rgb(215, 169, 59)', 'rgb(154, 106, 10)'],
        ['cd', 'rgb(215, 169, 59)', 'rgb(154, 106, 10)'],
        ['lossy-plus', 'rgb(90, 162, 255)', 'rgb(47, 111, 219)'],
        ['lossy', 'rgb(155, 207, 255)', 'rgb(91, 155, 213)'],
        ['lossy-minus', 'rgb(156, 163, 173)', 'rgb(124, 130, 140)'],
    ])('档位 %s 使用分档颜色 %s（日间 %s）', async (tier, nightColor, dayColor) => {
        await renderBadge({ tier });
        let badge = container!.querySelector(`[data-quality-tier="${tier}"]`) as HTMLElement;
        expect(badge.style.color).toBe(nightColor);

        await renderBadge({ tier, isDaylight: true });
        badge = container!.querySelector(`[data-quality-tier="${tier}"]`) as HTMLElement;
        expect(badge.style.color).toBe(dayColor);
    });

    it('CD++ 的 H 角标使用单字符尺寸，未知档位保持低调中性色', async () => {
        await renderBadge({ tier: 'cd-plus-plus' });
        const marker = container!.querySelector('[data-quality-tier="cd-plus-plus"] > span')!;
        expect(marker.textContent).toBe('H');
        expect(marker.className).toContain('text-[9px]');

        await renderBadge({ tier: 'unknown' });
        const unknown = container!.querySelector('[data-quality-tier="unknown"]') as HTMLElement;
        expect(unknown.style.color).toBe('');
        expect(unknown.className).toContain('opacity-70');
    });

    it('hideUnknown 只在胶囊里隐藏 unknown，其它档位不受影响', async () => {
        await renderBadge({ tier: 'unknown', hideUnknown: true });
        expect(container!.querySelector('[data-quality-tier]')).toBeNull();

        await renderBadge({ tier: 'cd', hideUnknown: true });
        expect(container!.querySelector('[data-quality-tier="cd"]')).not.toBeNull();
    });

    it('unknown 的 tooltip 追加无需规格说明', async () => {
        await renderBadge({ tier: 'unknown', spec: '' });
        expect(container!.querySelector('[data-quality-tier="unknown"]')!.getAttribute('title')).toBe(
            'qualityBadge.tierUnknown · qualityBadge.unknownHint',
        );
    });
});
