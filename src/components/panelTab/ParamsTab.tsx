import React, { useEffect, useState } from 'react';
import { FileAudio } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { UnifiedSong } from '../../types';
import type { LocalSongAudioFormat } from '../../types/localLibrary';
import { ensureLocalSongAudioFormat } from '../../services/localMusicService';
import { FactList, type Fact } from './shell/FactList';
import { GroupLine } from './shell/GroupLine';
import { EmptyState } from './shell/EmptyState';
import { useLocalSongRecord } from './useLocalSongRecord';
import AffinityRow from './AffinityRow';

// src/components/panelTab/ParamsTab.tsx
// 「参数」：这首歌的文件与音频规格。采样率/位深/声道/无损只在文件头里，早先导入的记录没存过，
// 所以缺这几项时在这里补读一次（拿句柄 → 解析 → 回写），读不到就说清楚是读不到，而不是「没有」。

type ParamsTabProps = {
    currentSong: UnifiedSong;
    isDaylight: boolean;
};

type BackfillState = 'idle' | 'reading' | 'failed';

const formatBytes = (bytes: number): string => {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const index = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${parseFloat((bytes / Math.pow(1024, index)).toFixed(2))} ${units[index]}`;
};

const formatDuration = (ms: number): string => {
    const totalSeconds = Math.round(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const formatSampleRate = (hertz: number | undefined): string | null => {
    if (!hertz) return null;
    const kilo = hertz / 1000;
    return `${Number.isInteger(kilo) ? kilo : kilo.toFixed(1)} kHz`;
};

// 一次会话里每首歌只试一次：读不到就是读不到，别每次点回来都重读一遍文件。
const attemptedSongs = new Set<string>();

const ParamsTab: React.FC<ParamsTabProps> = ({ currentSong, isDaylight }) => {
    const { t } = useTranslation();
    const record = useLocalSongRecord(currentSong);
    const unknown = t('localMusic.paramUnknown');

    const storedSongId = record.data?.id;
    const storedFormat = record.data?.audioFormat;
    const [backfilled, setBackfilled] = useState<LocalSongAudioFormat | null>(null);
    const [backfill, setBackfill] = useState<BackfillState>('idle');

    useEffect(() => {
        if (!storedSongId || storedFormat || attemptedSongs.has(storedSongId)) return;
        attemptedSongs.add(storedSongId);
        let cancelled = false;
        setBackfill('reading');
        void ensureLocalSongAudioFormat(storedSongId).then(next => {
            if (cancelled) return;
            if (next) {
                setBackfilled(next);
                setBackfill('idle');
                return;
            }
            setBackfill('failed');
        });
        return () => {
            cancelled = true;
        };
    }, [storedSongId, storedFormat]);

    if (!record.isLocal) return null;
    if (record.songId && record.loading && !record.data) return <div aria-busy="true" />;
    if (!record.data) {
        return (
            <EmptyState icon={<FileAudio size={28} />}>
                {t('status.localSongNotInLibrary')}
            </EmptyState>
        );
    }

    const song = record.data;
    const format = song.audioFormat ?? backfilled ?? undefined;
    const extension = song.fileName.includes('.')
        ? (song.fileName.split('.').at(-1) ?? '').toUpperCase()
        : null;
    const container = format?.container ?? extension;
    const estimatedBitrate = song.duration > 0 ? Math.round((song.fileSize * 8) / (song.duration / 1000) / 1000) : null;
    const bitrate = song.bitrate ? Math.round(song.bitrate / 1000) : estimatedBitrate;
    const channels = format?.channels
        ? (format.channels === 1 ? t('localMusic.paramMono') : format.channels === 2 ? t('localMusic.paramStereo') : `${format.channels} ${t('localMusic.paramChannelsUnit')}`)
        : null;

    const facts: Fact[] = [
        { label: t('localMusic.filename'), value: song.fileName },
        { label: t('localMusic.size'), value: formatBytes(song.fileSize) },
        { label: t('localMusic.paramDuration'), value: formatDuration(song.duration) },
        { label: t('localMusic.paramContainer'), value: container ?? unknown },
        { label: t('localMusic.paramCodec'), value: format?.codec ?? song.mimeType },
        {
            label: t('localMusic.paramBitrate'),
            value: bitrate
                ? `${bitrate} kbps${song.bitrate ? '' : ` (${t('localMusic.paramEstimated')})`}`
                : unknown,
        },
        { label: t('localMusic.paramSampleRate'), value: formatSampleRate(format?.sampleRate) ?? unknown },
        { label: t('localMusic.paramBitDepth'), value: format?.bitsPerSample ? `${format.bitsPerSample} bit` : unknown },
        { label: t('localMusic.paramChannels'), value: channels ?? unknown },
        {
            label: t('localMusic.paramLossless'),
            value: typeof format?.lossless === 'boolean'
                ? (format.lossless ? t('localMusic.paramYes') : t('localMusic.paramNo'))
                : unknown,
        },
    ];

    if (song.releaseYear) facts.push({ label: t('localMusic.paramYear'), value: String(song.releaseYear) });
    if (song.trackNumber) facts.push({ label: t('localMusic.paramTrack'), value: String(song.trackNumber) });
    if (song.discNumber) facts.push({ label: t('localMusic.paramDisc'), value: String(song.discNumber) });

    const trackGain = song.replayGainTrackGain ?? song.replayGain;
    const gainFacts: Fact[] = [];
    if (typeof trackGain === 'number') {
        const peak = song.replayGainTrackPeak;
        gainFacts.push({
            label: t('localMusic.paramTrackGain'),
            value: `${trackGain > 0 ? '+' : ''}${trackGain.toFixed(1)} dB${typeof peak === 'number' ? ` · peak ${peak.toFixed(3)}` : ''}`,
        });
    }
    if (typeof song.replayGainAlbumGain === 'number') {
        const peak = song.replayGainAlbumPeak;
        gainFacts.push({
            label: t('localMusic.paramAlbumGain'),
            value: `${song.replayGainAlbumGain > 0 ? '+' : ''}${song.replayGainAlbumGain.toFixed(1)} dB${typeof peak === 'number' ? ` · peak ${peak.toFixed(3)}` : ''}`,
        });
    }

    return (
        <div
            inert={record.loading}
            data-daylight={isDaylight}
            data-params-scan-state={format ? 'scanned' : 'legacy'}
        >
            <FactList facts={facts} />
            {backfill !== 'idle' && (
                <p className="mt-2 px-1 text-[12px] leading-4 text-[color:var(--st-t3)]">
                    {backfill === 'reading' ? t('localMusic.paramReading') : t('localMusic.paramUnreadable')}
                </p>
            )}
            {gainFacts.length > 0 && (
                <>
                    <GroupLine />
                    <FactList facts={gainFacts} />
                </>
            )}
            {record.songId && (
                <>
                    <GroupLine />
                    <AffinityRow songId={record.songId} />
                </>
            )}
        </div>
    );
};

export default ParamsTab;
