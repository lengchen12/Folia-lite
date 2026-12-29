// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OverviewSection from '@/components/metadata-workspace/OverviewSection';
import type { MetadataRow } from '@/services/metadata/metadataWorkspace';

// test/unit/components/metadata-workspace/OverviewSection.test.tsx
// 总览表：表头与数据行共用同一份 9 列网格，标题后紧跟「音质」列，unknown 在工作台照常显示。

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

vi.mock('@/services/analysis/keyBpmAnalysis', () => ({
    readKeyBpmCache: () => ({}),
    analyzeMissingKeyBpm: async () => undefined,
}));

const row = (overrides: Partial<MetadataRow> & { songId: string }): MetadataRow => ({
    title: 'Song',
    artists: ['A'],
    artistDisplay: 'A',
    album: null,
    year: null,
    comment: null,
    durationMs: 200000,
    addedAt: 0,
    coverUrl: null,
    coverAssetId: null,
    lyrics: { library: false, embedded: false, sidecar: false },
    lyricsOutdated: false,
    artifacts: { cover: false, lyrics: false, stems: false },
    issues: [],
    format: 'FLAC',
    fileSizeBytes: 42 * 1024 * 1024,
    duplicateCount: 0,
    artistVariants: [],
    genres: [],
    instrumentalGenre: null,
    bitrateKbps: null,
    lossless: true,
    qualityTier: 'cd',
    qualitySpec: 'FLAC · 16bit · 44.1kHz',
    rating: null,
    ...overrides,
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const renderSection = async (rows: MetadataRow[]) => {
    await act(async () => {
        root!.render(
            <OverviewSection rows={rows} playlists={[]} loading={false} />,
        );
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

describe('OverviewSection 音质列', () => {
    it('表头 9 列，音质列紧跟在标题列后，数据行显示档位徽标与规格 tooltip', async () => {
        await renderSection([
            row({ songId: 'a', title: 'Alpha', qualityTier: 'cd-plus-plus', qualitySpec: 'FLAC · 24bit · 192kHz · 4.8Mbps' }),
        ]);

        const header = container!.querySelector('[data-metadata-header]')!;
        expect(header.children).toHaveLength(9);
        expect(Array.from(header.children).map(child => child.textContent)).toEqual([
            '',
            'metadataWorkspace.headerTitle',
            'metadataWorkspace.columnQuality',
            'metadataWorkspace.headerAlbum',
            'metadataWorkspace.headerComment',
            'metadataWorkspace.headerKeyBpm',
            expect.stringContaining('metadataWorkspace.headerLyricsLibrary'),
            expect.stringContaining('metadataWorkspace.headerArtifactCover'),
            'metadataWorkspace.headerIssues',
        ]);

        const dataRow = container!.querySelector('[data-metadata-row="a"]')!;
        expect(dataRow.children).toHaveLength(9);
        const qualityCell = dataRow.children[2] as HTMLElement;
        expect(qualityCell.getAttribute('data-metadata-quality')).toBe('cd-plus-plus');
        const badge = qualityCell.querySelector('[data-quality-tier="cd-plus-plus"]')!;
        expect(badge.getAttribute('data-quality-marker')).toBe('H');
        expect(badge.getAttribute('title')).toBe(
            'qualityBadge.tierCdPlusPlus · FLAC · 24bit · 192kHz · 4.8Mbps',
        );
    });

    it('unknown 在工作台照常显示并给出未知与提示文案', async () => {
        await renderSection([row({ songId: 'old', qualityTier: 'unknown', qualitySpec: '' })]);

        const qualityCell = container!.querySelector('[data-metadata-quality="unknown"]')!;
        const badge = qualityCell.querySelector('[data-quality-tier="unknown"]')!;
        expect(badge.getAttribute('data-quality-marker')).toBe('');
        expect(badge.getAttribute('title')).toBe(
            'qualityBadge.tierUnknown · qualityBadge.unknownHint',
        );
    });
});
