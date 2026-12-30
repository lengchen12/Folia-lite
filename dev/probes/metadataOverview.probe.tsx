import React from 'react';
import '../../src/i18n/config';
import OverviewSection from '../../src/components/metadata-workspace/OverviewSection';
import type { MetadataRow } from '../../src/services/metadata/metadataWorkspace';
import type { AudioQualityTier } from '../../src/utils/audioQuality';
import type { ProbeDefinition } from './definition';
// dev/probes/metadataOverview.probe.tsx

// 总览表的音质列布局探针：九列在 1120px 面板宽度下同排、不横向溢出，音质列紧贴标题列。
const QUALITIES: Array<[AudioQualityTier, string]> = [
    ['cd-plus-plus', 'FLAC · 24bit · 192kHz · 4.8Mbps'],
    ['cd-plus', 'FLAC · 24bit · 48kHz · 1.5Mbps'],
    ['cd', 'FLAC · 16bit · 44.1kHz · 900kbps'],
    ['lossy-plus', 'MP3 · 320kbps'],
    ['lossy', 'MP3 · 192kbps'],
    ['lossy-minus', 'MP3 · 128kbps'],
    ['unknown', ''],
];

const ROWS: MetadataRow[] = QUALITIES.map(([qualityTier, qualitySpec], index) => ({
    songId: `probe-${qualityTier}`,
    title: `Song ${index + 1} · A deliberately long title for truncation checks`,
    artists: ['Probe Artist'],
    artistDisplay: 'Probe Artist',
    album: 'An Album With A Long Name To Stress Flexible Column Widths',
    year: 2026,
    comment: 'A long comment that should truncate without widening its column',
    durationMs: 210_000,
    addedAt: 0,
    modifiedAt: 0,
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
    qualityTier,
    qualitySpec,
    rating: null,
}));

type ProbeProps = { width?: number; theme?: 'dark' | 'light' };

const Probe: React.FC<ProbeProps> = ({ width = 1120, theme = 'dark' }) => {
    const light = theme === 'light';
    return (
        <div
            data-probe-overview=""
            data-probe-width={width}
            className="flex flex-col"
            style={{
                width,
                minHeight: 600,
                fontFamily: 'Segoe UI, sans-serif',
                background: light ? '#f4f4f5' : '#1c1c1f',
                color: light ? '#18181b' : '#fafafa',
                '--st-fill': light ? '#e4e4e7' : '#2b2b30',
                '--st-fill1': light ? '#d4d4d8' : '#34343a',
                '--st-fill2': light ? '#d4d4d8' : '#3d3d44',
                '--st-line': light ? '#a1a1aa' : '#52525b',
                '--st-t1': light ? '#18181b' : '#fafafa',
                '--st-t2': light ? '#3f3f46' : '#e4e4e7',
                '--st-t3': light ? '#52525b' : '#a1a1aa',
            } as React.CSSProperties}
        >
            <div data-probe-overview-body="" className="flex h-[520px] min-h-0 flex-col p-3">
                <OverviewSection rows={ROWS} playlists={[]} loading={false} />
            </div>
        </div>
    );
};

const definition: ProbeDefinition = {
    id: 'metadataOverview',
    title: '元数据工作台 · 总览音质列',
    description: '九列网格在 1120px 面板宽度下的列位置、徽标与溢出检查。',
    Component: Probe,
};

export default definition;
