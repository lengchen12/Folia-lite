// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IssuesSection from '@/components/metadata-workspace/IssuesSection';
import {
    annotateAlbumCoverMismatch,
    annotateArtistVariants,
    annotateDuplicates,
    type MetadataRow,
} from '@/services/metadata/metadataWorkspace';

// test/unit/components/metadata-workspace/IssuesSection.test.tsx
// 筛查页的分组视图：同一专辑的封面不一致 / 歌手名多种写法 / 疑似重复 这三类按「一组相关的歌」展示，
// 按组翻页；其余问题保持逐首列出。点的是 jsdom 里的真实下拉按钮（Select 组件），不是真应用。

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

const row = (overrides: Partial<MetadataRow> & { songId: string }): MetadataRow => ({
    title: 'Song',
    artists: ['A'],
    artistDisplay: 'A',
    album: null,
    year: null,
    comment: null,
    durationMs: 200000,
    addedAt: 0,
    modifiedAt: 0,
    coverUrl: null,
    coverAssetId: null,
    lyrics: { library: false, embedded: false, sidecar: false },
    lyricsOutdated: false,
    artifacts: { cover: false, lyrics: false, stems: false },
    issues: [],
    format: 'FLAC',
    fileSizeBytes: null,
    duplicateCount: 0,
    artistVariants: [],
    genres: [],
    instrumentalGenre: null,
    bitrateKbps: null,
    lossless: null,
    qualityTier: 'unknown',
    qualitySpec: '',
    rating: null,
    ...overrides,
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const renderSection = async (rows: MetadataRow[]) => {
    await act(async () => {
        root!.render(
            <IssuesSection
                rows={rows}
                loading={false}
                measuring={false}
                measured={false}
                onMeasureCovers={() => undefined}
            />,
        );
    });
};

const pickFilter = async (value: string) => {
    const trigger = container!.querySelector(
        '[data-metadata-workspace-select="issue-kind"]',
    ) as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    await act(async () => { trigger!.click(); });
    const option = container!.querySelector(
        `[data-metadata-workspace-select-option="${value}"]`,
    ) as HTMLButtonElement | null;
    expect(option).not.toBeNull();
    await act(async () => { option!.click(); });
};

const groupIds = () => Array.from(container!.querySelectorAll('[data-metadata-issue-group]'))
    .map(element => element.getAttribute('data-metadata-issue-group-kind'));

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

describe('IssuesSection 分组视图', () => {
    it('全部问题与单曲问题也按专辑分组', async () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Abbey Road', coverAssetId: 'cover-1', issues: ['no-cover'] }),
            row({ songId: 'b', album: 'Abbey Road', coverAssetId: 'cover-2' }),
        ]);
        await renderSection(rows);
        expect(container!.querySelector('[data-metadata-issue-grouped="true"]')).not.toBeNull();
        expect(groupIds()).toEqual(['album']);
        expect(container!.textContent).toContain('Abbey Road');
        expect(container!.textContent).toContain('metadataWorkspace.groupMetaAlbum');
        await pickFilter('no-cover');
        expect(container!.querySelector('[data-metadata-issue-grouped="true"]')).not.toBeNull();
        expect(groupIds()).toEqual(['album']);
        expect(container!.querySelectorAll('[data-metadata-issue-row]').length).toBe(1);
    });

    it('其余问题统一按专辑分组，专辑名升序，无专辑排最后', async () => {
        const rows = [
            row({ songId: 'z', album: 'Zeta', issues: ['fake-lossless'] }),
            row({ songId: 'a', album: 'Alpha', issues: ['fake-lossless'] }),
            row({ songId: 'm', album: null, issues: ['fake-lossless'] }),
        ];
        await renderSection(rows);
        await pickFilter('fake-lossless');
        expect(groupIds()).toEqual(['album', 'album', 'album']);
        const groups = Array.from(container!.querySelectorAll('[data-metadata-issue-group]'));
        expect(groups.map(group => (group.querySelector('span')?.textContent ?? '').trim())).toEqual([
            'Alpha',
            'Zeta',
            'metadataWorkspace.noAlbum',
        ]);
        expect(container!.textContent).toContain('metadataWorkspace.groupMetaAlbum');
    });

    it('同一专辑的封面不一致按专辑分组，并显示歌数与封面数', async () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Abbey Road', artists: ['The Beatles'], artistDisplay: 'The Beatles', coverAssetId: 'cover-1' }),
            row({ songId: 'b', album: 'abbey road!', artists: ['The Beatles'], artistDisplay: 'The Beatles', coverAssetId: 'cover-2' }),
            row({ songId: 'c', album: 'Abbey Road', artists: ['The Beatles'], artistDisplay: 'The Beatles', coverAssetId: 'cover-1' }),
            row({ songId: 'x', album: 'Other Album', artists: ['Someone'], artistDisplay: 'Someone', coverAssetId: 'cover-3' }),
            row({ songId: 'y', album: 'Other Album', artists: ['Someone'], artistDisplay: 'Someone', coverAssetId: 'cover-4' }),
        ]);
        await renderSection(rows);
        await pickFilter('album-cover-mismatch');

        expect(groupIds()).toEqual(['album-cover-mismatch', 'album-cover-mismatch']);
        const groupElements = Array.from(container!.querySelectorAll('[data-metadata-issue-group]'));
        expect(groupElements).toHaveLength(2);
        const first = groupElements[0];
        expect(first.textContent).toContain('Abbey Road · The Beatles');
        expect(first.textContent).toContain('metadataWorkspace.groupMetaAlbumCover');
        expect(first.querySelectorAll('[data-metadata-issue-row]')).toHaveLength(3);
        const second = groupElements[1];
        expect(second.textContent).toContain('Other Album · Someone');
        expect(second.querySelectorAll('[data-metadata-issue-row]')).toHaveLength(2);
        expect(container!.querySelector('[data-metadata-issue-groups="2"]')).not.toBeNull();
    });

    it('歌手名多种写法按变体簇分组', async () => {
        const rows = annotateArtistVariants([
            row({ songId: 'a', artists: ['Beyond'], artistDisplay: 'Beyond' }),
            row({ songId: 'b', artists: ['beyond'], artistDisplay: 'beyond' }),
            row({ songId: 'c', artists: ['Adele'], artistDisplay: 'Adele' }),
        ]);
        await renderSection(rows);
        await pickFilter('artist-variant');

        expect(groupIds()).toEqual(['artist-variant']);
        const group = container!.querySelector('[data-metadata-issue-group]') as HTMLElement;
        expect(group.querySelectorAll('[data-metadata-issue-row]')).toHaveLength(2);
        expect(group.textContent).toContain('metadataWorkspace.groupMetaArtistVariant');
        expect(container!.textContent).not.toContain('Adele');
    });

    it('疑似重复按重复簇分组', async () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 200000 }),
            row({ songId: 'b', title: 'faded', artistDisplay: 'alan walker', durationMs: 201500 }),
            row({ songId: 'c', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 320000 }),
        ]);
        await renderSection(rows);
        await pickFilter('duplicate');

        expect(groupIds()).toEqual(['duplicate']);
        const group = container!.querySelector('[data-metadata-issue-group]') as HTMLElement;
        expect(group.querySelectorAll('[data-metadata-issue-row]')).toHaveLength(2);
        expect(group.textContent).toContain('Faded');
        expect(group.textContent).toContain('metadataWorkspace.groupMetaDuplicate');
        expect(container!.querySelector('[data-metadata-issue-group="c"]')).toBeNull();
    });

    it('筛出四星以上且音质低于最高档的歌曲', async () => {
        const rows = [
            row({ songId: 'low', title: 'Low Quality', album: 'Album', rating: 5, qualityTier: 'cd', issues: [] }),
            row({ songId: 'top', title: 'Top Quality', album: 'Album', rating: 5, qualityTier: 'cd-plus-plus', issues: [] }),
            row({ songId: 'three', title: 'Three Stars', album: 'Album', rating: 3, qualityTier: 'lossy', issues: [] }),
        ];
        await renderSection(rows);
        await pickFilter('high-rated-low-quality');

        expect(container!.querySelectorAll('[data-metadata-issue-row]')).toHaveLength(1);
        expect(container!.querySelector('[data-metadata-issue-row="low"]')).not.toBeNull();
        expect(container!.textContent).toContain('Low Quality');
        expect(container!.textContent).not.toContain('Top Quality');
        expect(container!.textContent).not.toContain('Three Stars');
        expect(container!.textContent).toContain('metadataWorkspace.issue-high-rated-low-quality');
    });

    it('分组按行数预算翻页：一页尽量塞满，组不拆开', async () => {
        const rows = annotateAlbumCoverMismatch(
            Array.from({ length: 6 }, (_unused, albumIndex) => [
                row({
                    songId: `album-${albumIndex}-a`,
                    album: `Album ${albumIndex}`,
                    artists: ['A'],
                    artistDisplay: 'A',
                    coverAssetId: `${albumIndex}-cover-a`,
                }),
                row({
                    songId: `album-${albumIndex}-b`,
                    album: `Album ${albumIndex}`,
                    artists: ['A'],
                    artistDisplay: 'A',
                    coverAssetId: `${albumIndex}-cover-b`,
                }),
            ]).flat(),
        );
        await renderSection(rows);
        await pickFilter('album-cover-mismatch');

        expect(container!.querySelectorAll('[data-metadata-issue-group]')).toHaveLength(5);
        expect(container!.querySelector('[data-metadata-page-indicator]')?.textContent)
            .toBe('metadataWorkspace.pageIndicator {"page":1,"total":2}');
        expect(container!.textContent).toContain('metadataWorkspace.groupPageSize {"n":10}');

        const next = container!.querySelector('[data-metadata-workspace-button="issue-page-next"]') as HTMLButtonElement;
        await act(async () => { next.click(); });
        expect(container!.querySelectorAll('[data-metadata-issue-group]')).toHaveLength(1);
        expect(container!.querySelectorAll('[data-metadata-issue-row]')).toHaveLength(2);
        expect(container!.querySelector('[data-metadata-page-indicator]')?.textContent)
            .toBe('metadataWorkspace.pageIndicator {"page":2,"total":2}');
    });
});
