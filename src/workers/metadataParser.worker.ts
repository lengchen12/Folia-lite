import { parseBlob } from 'music-metadata';
import { repairFlacMetadata } from '../utils/flacMetadataRepair';
import { hasLegacyId3Tags, repairLatin1DecodedGbkText } from '../utils/legacyTagTextRepair';
import { formatLrcTimestamp } from '../utils/lyrics/lrcTimestamp';
import { withMetadataParserTypeHint } from '../utils/metadataParserTypeHint';
import { readVorbisTags } from '../utils/vorbisTags';

interface ParsedLyricLine {
    text?: string;
    timestamp?: number;
}

interface ParsedLyricTag {
    id?: string;
    value?: unknown;
    text?: string;
    language?: string;
    descriptor?: string;
    syncText?: ParsedLyricLine[];
    timeStampFormat?: number;
}

interface LyricCandidate {
    text: string;
    isTranslation: boolean;
    hasTimeline: boolean;
}

interface EmbeddedMetadataResult {
    title?: string;
    artist?: string;
    artists?: string[];
    album?: string;
    /** 元数据备注（ID3 comment / Vorbis COMMENT）。没有标签就不带这个字段。 */
    comment?: string;
    /** 流派标签（ID3 TCON / Vorbis GENRE），原样保留，一首可以有多条。 */
    genres?: string[];
    year?: number;
    trackNumber?: number;
    discNumber?: number;
    cover?: Blob;
    coverAssetId?: string;
    bitrate?: number;
    /** 文件头里的音频规格，参数页要显示的那几个数。 */
    audioFormat?: {
        codec?: string;
        container?: string;
        sampleRate?: number;
        bitsPerSample?: number;
        channels?: number;
        lossless?: boolean;
    };
    lyrics?: string;
    translationLyrics?: string;
    replayGain?: number;
    replayGainTrackGain?: number;
    replayGainTrackPeak?: number;
    replayGainAlbumGain?: number;
    replayGainAlbumPeak?: number;
    duration?: number;
}

const toHex = (bytes: Uint8Array): string => Array.from(bytes)
    .map(value => value.toString(16).padStart(2, '0'))
    .join('');

async function hashCoverBytes(bytes: BufferSource): Promise<string | undefined> {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return `sha256:${toHex(new Uint8Array(digest))}`;
}

function syncTextToLrc(syncText: ParsedLyricLine[] | undefined, timeStampFormat?: number): string | undefined {
    if (!syncText || syncText.length === 0) {
        return undefined;
    }

    if (timeStampFormat && timeStampFormat !== 2) {
        return undefined;
    }

    const lines = syncText.flatMap(line => {
        const { timestamp, text } = line;
        if (typeof timestamp !== 'number' || typeof text !== 'string') return [];
        const trimmed = text.trim();
        return trimmed ? [`${formatLrcTimestamp(timestamp)}${trimmed}`] : [];
    });

    return lines.length > 0 ? `${lines.join('\n')}\n` : undefined;
}

function hasTimelineMarkers(text: string): boolean {
    return /\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(text);
}

function normalizeLyricCandidateText(text: string): string {
    return text
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .trim();
}

function hasEnhancedWordTimeline(text: string): boolean {
    return /<\d{2}:\d{2}[.:]\d{2,3}>/.test(text)
        || /(?:^|\n)\s*\[\d{2}:\d{2}[.:]\d{2,3}\][^\[\]\n]+(?:\[\d{2}:\d{2}[.:]\d{2,3}\][^\[\]\n]*)+/m.test(text);
}

function chooseBestLyricCandidate(candidates: LyricCandidate[]): LyricCandidate | undefined {
    if (candidates.length === 0) {
        return undefined;
    }

    return candidates.find(candidate => hasEnhancedWordTimeline(candidate.text)) || candidates[0];
}

function isTranslationLyricTag(tag: ParsedLyricTag): boolean {
    const language = tag.language?.toLowerCase();
    const descriptor = tag.descriptor?.toLowerCase() || '';
    const id = tag.id?.toLowerCase() || '';

    return language === 'chi' ||
        language === 'zho' ||
        descriptor.includes('translation') ||
        descriptor.includes('trans') ||
        descriptor.includes('译') ||
        id.includes('translation') ||
        id.includes('trans');
}

function extractLyricText(tag: ParsedLyricTag): { text?: string; hasTimeline: boolean } {
    const directSyncText = syncTextToLrc(tag.syncText, tag.timeStampFormat);
    if (directSyncText) {
        return { text: directSyncText, hasTimeline: true };
    }

    const value = tag.value as ParsedLyricTag | string | undefined;
    if (typeof value === 'string' && value.trim()) {
        return { text: value, hasTimeline: hasTimelineMarkers(value) };
    }

    if (value && typeof value === 'object') {
        const nestedSyncText = syncTextToLrc(value.syncText, value.timeStampFormat);
        if (nestedSyncText) {
            return { text: nestedSyncText, hasTimeline: true };
        }

        if (typeof value.text === 'string' && value.text.trim()) {
            return { text: value.text, hasTimeline: hasTimelineMarkers(value.text) };
        }
    }

    if (typeof tag.text === 'string' && tag.text.trim()) {
        return { text: tag.text, hasTimeline: hasTimelineMarkers(tag.text) };
    }

    return { text: undefined, hasTimeline: false };
}

function getDurationFromParsedMetadata(durationSeconds?: number): number {
    if (typeof durationSeconds !== 'number' || !isFinite(durationSeconds) || durationSeconds <= 0) {
        return 0;
    }

    return Math.round(durationSeconds * 1000);
}

/**
 * The one human-written note the file carries: ID3v2 COMM, Vorbis COMMENT, MP4 ©cmt.
 * music-metadata hands them over as { language, description, text }; the first non-empty
 * text wins, because the extra ones are usually the encoder's own bookkeeping.
 */
function readCommentText(parsed: { common: { comment?: Array<{ text?: string } | string> } }): string | undefined {
    const entries = parsed.common.comment;
    if (!Array.isArray(entries)) return undefined;
    for (const entry of entries) {
        const text = typeof entry === 'string' ? entry : entry.text;
        if (typeof text === 'string' && text.trim()) return text.trim();
    }
    return undefined;
}

async function extractEmbeddedMetadata(file: File, includeCover = false): Promise<EmbeddedMetadataResult> {
    const parsingInput = withMetadataParserTypeHint(await repairFlacMetadata(file, includeCover), file.name);
    const parsed = await parseBlob(parsingInput, includeCover ? undefined : { skipCovers: true });

    let originalLyric: string | undefined;
    let translationLyric: string | undefined;

    const collectLyricCandidates = (tags: ParsedLyricTag[]): LyricCandidate[] => {
        const lyricCandidates: LyricCandidate[] = [];

        const addLyricCandidate = (tag: ParsedLyricTag) => {
            const { text, hasTimeline } = extractLyricText(tag);
            if (typeof text === 'string' && text.trim()) {
                const normalizedText = normalizeLyricCandidateText(text);
                if (lyricCandidates.some(c => c.text === normalizedText)) return;
                lyricCandidates.push({
                    text: normalizedText,
                    isTranslation: isTranslationLyricTag(tag),
                    hasTimeline
                });
            }
        };

        tags.forEach(tag => addLyricCandidate(tag));
        return lyricCandidates;
    };

    const commonCandidates = collectLyricCandidates(parsed.common.lyrics || []);

    let lyricCandidates = commonCandidates;
    if (lyricCandidates.length === 0) {
        const nativeLyricTags: ParsedLyricTag[] = [];
        for (const tags of Object.values(parsed.native)) {
            (tags as ParsedLyricTag[]).forEach(tag => {
                const id = tag.id?.toLowerCase() || '';
                if (id.includes('lyric') || id.includes('uslt') || id.includes('sylt')) {
                    nativeLyricTags.push(tag);
                }
            });
        }
        lyricCandidates = collectLyricCandidates(nativeLyricTags);
    }

    if (lyricCandidates.length > 0) {
        const withTimeline = lyricCandidates.filter(c => c.hasTimeline);
        const source = withTimeline.length > 0 ? withTimeline : lyricCandidates;
        const translationCandidates = source.filter(c => c.isTranslation);
        const originalCandidates = source.filter(c => !c.isTranslation);

        const bestOriginal = chooseBestLyricCandidate(originalCandidates) || chooseBestLyricCandidate(source);
        const bestTranslation = chooseBestLyricCandidate(
            translationCandidates.filter(candidate => candidate.text !== bestOriginal?.text)
        );

        originalLyric = bestOriginal?.text;
        translationLyric = bestTranslation?.text;
    }

    const replayGainTrackTag = parsed.common.replaygain_track_gain;
    const replayGainTrackPeakTag = parsed.common.replaygain_track_peak;
    const replayGainAlbumTag = parsed.common.replaygain_album_gain;
    const replayGainAlbumPeakTag = parsed.common.replaygain_album_peak;

    const replayGainTrackDb = typeof replayGainTrackTag?.dB === 'number'
        ? replayGainTrackTag.dB
        : parsed.format.trackGain;
    const replayGainTrackPeak = typeof replayGainTrackPeakTag?.ratio === 'number'
        ? replayGainTrackPeakTag.ratio
        : parsed.format.trackPeakLevel;
    const replayGainAlbumDb = typeof replayGainAlbumTag?.dB === 'number'
        ? replayGainAlbumTag.dB
        : parsed.format.albumGain;
    const replayGainAlbumPeak = typeof replayGainAlbumPeakTag?.ratio === 'number'
        ? replayGainAlbumPeakTag.ratio
        : undefined;

    const picture = includeCover ? parsed.common.picture?.[0] : undefined;
    const cover = picture
        ? new Blob([picture.data as any], { type: picture.format })
        : undefined;
    const coverAssetId = picture ? await hashCoverBytes(Uint8Array.from(picture.data)) : undefined;

    const repairTagText = hasLegacyId3Tags(parsed.format.tagTypes)
        ? (text: string | undefined) => (text ? repairLatin1DecodedGbkText(text) : text)
        : (text: string | undefined) => text;

    const vorbis = readVorbisTags(parsed.native);

    return {
        title: repairTagText(vorbis?.title ?? parsed.common.title),
        artist: repairTagText(vorbis?.artist ?? parsed.common.artist),
        artists: vorbis?.artists ?? parsed.common.artists?.map(artist => repairTagText(artist) ?? artist),
        album: repairTagText(vorbis?.album ?? parsed.common.album),
        genres: parsed.common.genre
            ?.map(genre => repairTagText(genre)?.trim())
            .filter((genre): genre is string => Boolean(genre)),
        comment: repairTagText(vorbis?.comment ?? readCommentText(parsed)),
        year: vorbis?.year ?? parsed.common.year ?? undefined,
        trackNumber: vorbis?.trackNumber ?? parsed.common.track.no ?? undefined,
        discNumber: vorbis?.discNumber ?? parsed.common.disk.no ?? undefined,
        cover,
        coverAssetId,
        bitrate: parsed.format.bitrate,
        audioFormat: {
            codec: parsed.format.codec ?? parsed.format.codecProfile ?? undefined,
            container: parsed.format.container ?? undefined,
            sampleRate: parsed.format.sampleRate ?? undefined,
            bitsPerSample: parsed.format.bitsPerSample ?? undefined,
            channels: parsed.format.numberOfChannels ?? undefined,
            lossless: parsed.format.lossless ?? undefined,
        },
        lyrics: originalLyric,
        translationLyrics: translationLyric,
        replayGain: replayGainTrackDb,
        replayGainTrackGain: replayGainTrackDb,
        replayGainTrackPeak,
        replayGainAlbumGain: replayGainAlbumDb,
        replayGainAlbumPeak,
        duration: getDurationFromParsedMetadata(parsed.format.duration)
    };
}

self.onmessage = async (e: MessageEvent) => {
    const { type, file, cover, includeCover, requestId } = e.data as {
        type: string;
        file?: File;
        cover?: Blob;
        includeCover?: boolean;
        requestId: string;
    };

    if (type !== 'parse-metadata' && type !== 'hash-cover') {
        self.postMessage({ type: 'error', message: 'Unknown message type', requestId });
        return;
    }

    try {
        if (type === 'hash-cover') {
            if (!(cover instanceof Blob) || cover.size === 0 || !cover.type.startsWith('image/')) {
                throw new Error('Invalid local cover payload');
            }
            const coverAssetId = await hashCoverBytes(await cover.arrayBuffer());
            if (!coverAssetId) throw new Error('Web Crypto SHA-256 is unavailable');
            self.postMessage({ type: 'result', data: { cover, coverAssetId }, requestId });
            return;
        }

        if (!(file instanceof File)) throw new Error('Missing metadata file');
        const data = await extractEmbeddedMetadata(file, Boolean(includeCover));
        self.postMessage({ type: 'result', data, requestId });
    } catch (err) {
        self.postMessage({ type: 'error', message: String(err), requestId });
    }
};
