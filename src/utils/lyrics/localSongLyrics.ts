import type { ActiveLocalLyricsSource, LocalLyricsPriority, LocalSong, LyricData } from '../../types';
import { LyricParserFactory } from './LyricParserFactory';
import { readLocalSongLyricInventory, type LocalSongLyricInventoryKey } from './localSongLyricInventory';
import { DEFAULT_LYRICS_SOURCE_ORDER, NO_LYRICS_STATUS, deriveLyricsProvenance, granularityOfLyrics, rankLyricsCandidates, type LyricsCandidateKind, type LyricsStatus } from './lyricsStatus';
import { readStoredLyricsSourceOrder, readStoredLyricsWordFirst } from '../../services/lyrics/lyricsSelectionSettings';

// src/utils/lyrics/localSongLyrics.ts
// 歌词解析的唯一入口：先看数据库里存着的正文，再按设置里的「优先」在内嵌与外挂之间取舍。
// 2026-11-21 的口径：没有「在线」这一类来源了（在线搜索已经移除），设置里的「优先」只决定
// 「内嵌标签」和「同名 .lrc 外挂文件」同时存在时先用哪一份。数据库里两份正文都没有时，
// 由设置页的「重构元数据」重新读一遍文件来补齐，解析路径本身不再去猜。

export type ResolvedLocalSongLyrics = {
    lyrics: LyricData | null;
    source: ActiveLocalLyricsSource | null;
    /** 这一份的粒度与来源，给角标用；没有歌词时是 NO_LYRICS_STATUS。 */
    status: LyricsStatus;
};

/** 这首歌在数据库里存着的那一份正文还在不在（首屏快照只有标志位，正文按曲补读）。 */
const hasStoredContent = (song: LocalSong, source: ActiveLocalLyricsSource): boolean => {
    if (source === 'online') return Boolean(song.matchedLyrics || song.matchedIsPureMusic);
    if (source === 'local') return Boolean(song.hasLocalLyrics || song.localLyricsContent);
    return Boolean(song.hasEmbeddedLyrics || song.embeddedLyricsContent);
};

/** 旧的「在线」优先档：在线搜索已经移除，读到时按内嵌处理，别让老设置把歌曲变成无歌词。 */
const normalizePriority = (priority: LocalLyricsPriority): 'local' | 'embedded' => (
    priority === 'local' ? 'local' : 'embedded'
);

/**
 * 手动钉过的来源已经没正文了（外挂 .lrc 被删、标签被重写）：这种行以前会永久解析成「无歌词」，
 * 现在先摘掉这个钉，再走正常的优先链。
 */
export const hasStaleLyricsSelection = (song: LocalSong): boolean => {
    if (!song.lyricsSource) return false;
    return !hasStoredContent(song, song.lyricsSource);
};

/**
 * 数据库优先的选源：手动钉住的来源若仍有正文就用它；否则按「优先」在内嵌与外挂之间取舍。
 * 没有「在线」这一类，也不在解析时读磁盘——磁盘上的东西由导入/重构元数据写进数据库。
 */
export const selectLocalSongLyricsSource = (
    song: LocalSong,
    priority: LocalLyricsPriority,
): ActiveLocalLyricsSource | null => {
    const pinned = song.lyricsSource;
    if (pinned && hasStoredContent(song, pinned)) return pinned;
    if (song.markedPureMusic) return null;

    const preferred = normalizePriority(priority);
    const order: ActiveLocalLyricsSource[] = preferred === 'local'
        ? ['local', 'embedded']
        : ['embedded', 'local'];
    for (const candidate of order) {
        if (hasStoredContent(song, candidate)) return candidate;
    }
    return null;
};

const hasText = (value: string | undefined): value is string => Boolean(value && value.trim());

const payloadOf = (song: LocalSong, source: ActiveLocalLyricsSource) => (
    source === 'local' ? song.localLyricsContent : song.embeddedLyricsContent
);

/**
 * 首屏快照里没有正文时，按曲补读完整记录；记录里也没有正文时，当场从音频文件修一次。
 *
 * 第二步是 2026-11-21 加的：库里出现「标志位说有、正文是空」这种坏行时（被摘要写回擦掉过），
 * 不该要求用户去设置里重扫一遍才能听歌词——播放到这一首就该自愈。
 */
const withLyricPayload = async (
    song: LocalSong,
    source: ActiveLocalLyricsSource,
): Promise<LocalSong> => {
    let fullSong = song;
    if (!hasText(payloadOf(song, source))) {
        const { getLocalSong } = await import('../../services/db');
        fullSong = (await getLocalSong(song.id)) ?? song;
    }
    if (hasText(payloadOf(fullSong, source))) return fullSong;
    if (source === 'local') return fullSong;
    const { repairLocalSongLyrics } = await import('../../services/localMusicService');
    return (await repairLocalSongLyrics(fullSong.id)) ?? fullSong;
};

const describeForLog = (song: LocalSong) => ({
    id: song.id,
    title: song.title,
    lyricsSource: song.lyricsSource,
    hasLocalLyrics: Boolean(song.hasLocalLyrics),
    hasEmbeddedLyrics: Boolean(song.hasEmbeddedLyrics),
    markedPureMusic: Boolean(song.markedPureMusic),
});

/** Dev-only breadcrumb: one line per song that ends up without lyrics, with the fields it turned on. */
const logMissingLyrics = (song: LocalSong, priority: LocalLyricsPriority, reason: string) => {
    if (!import.meta.env.DEV) return;
    console.warn(`[Lyrics] ${reason}`, describeForLog(song), 'priority', priority);
};

/**
 * Drops a pinned source that no longer exists, once, so the row stops reading as "no lyrics".
 * Reads the full record first: the in-memory snapshot may be a summary without the payloads, and
 * writing that back would erase the very lyric we are trying to keep.
 */
const dropStaleLyricsSelection = (song: LocalSong) => {
    if (!hasStaleLyricsSelection(song)) return;
    logMissingLyrics(song, 'local', 'dropping a lyrics source that no longer exists');
    void (async () => {
        try {
            const { getLocalSong, saveLocalSong } = await import('../../services/db');
            const fullSong = await getLocalSong(song.id);
            if (!fullSong) return;
            await saveLocalSong({ ...fullSong, lyricsSource: undefined, hasManualLyricSelection: false });
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[Lyrics] could not drop the stale source', error);
        }
    })();
};

/** Parses the payload selected by the explicit source or the configured priority. */
type LyricsCandidate = {
    kind: LyricsCandidateKind;
    content: string;
    translation?: string;
    format?: LocalSong['localLyricsFormat'];
    source: ActiveLocalLyricsSource;
};

const parseCandidate = async (candidate: LyricsCandidate): Promise<LyricData | null> => {
    if (candidate.kind === 'embedded') {
        return LyricParserFactory.parse({
            type: 'embedded',
            textContent: candidate.content,
            translationContent: candidate.translation,
        });
    }
    return LyricParserFactory.parse({
        type: 'local',
        lrcContent: candidate.content,
        tLrcContent: candidate.translation,
        formatHint: candidate.format,
    });
};

/**
 * 把「库里同时存在的正文」列成三个候选：
 *   app     = 本应用生成/校对过的那一份（工作台写库的 folia 文档）
 *   sidecar = 外挂（写在 local 槽位的 sidecar 正文，或上传后仍保留的外挂镜像）
 *   embedded = 文件自带标签
 *
 * 只有数量 ≥ 2 时才值得走排序：一份正文没什么可选的，走老路径更快。
 */
const candidatePayloads = (song: LocalSong): LyricsCandidate[] => {
    const candidates: LyricsCandidate[] = [];
    const localContent = song.localLyricsContent;
    if (hasText(localContent)) {
        const fromSidecarSlot = song.localLyricsOrigin === 'sidecar';
        const provenance = deriveLyricsProvenance(song);
        candidates.push({
            kind: fromSidecarSlot || provenance === 'external' ? 'sidecar' : 'app',
            content: localContent,
            translation: song.localTranslationLyricsContent,
            format: song.localLyricsFormat,
            source: 'local',
        });
        // 用户上传/写库之后，外挂文件本身仍在旁边；镜像就是它的正文，独立参与排序。
        if (hasText(song.localSidecarLyricsContent)) {
            candidates.push({
                kind: 'sidecar',
                content: song.localSidecarLyricsContent,
                format: song.localSidecarLyricsFormat,
                source: 'local',
            });
        }
    }
    if (hasText(song.embeddedLyricsContent)) {
        candidates.push({
            kind: 'embedded',
            content: song.embeddedLyricsContent,
            translation: song.embeddedTranslationLyricsContent,
            source: 'embedded',
        });
    }
    return candidates;
};

/** Parses the payload selected by the explicit source, the user's order, or the configured priority. */
export const resolveLocalSongLyrics = async (
    song: LocalSong,
    priority: LocalLyricsPriority,
): Promise<ResolvedLocalSongLyrics> => {
    dropStaleLyricsSelection(song);

    const pinned = song.lyricsSource;
    const pinnedUsable = Boolean(pinned && hasStoredContent(song, pinned));
    const candidates = song.markedPureMusic ? [] : candidatePayloads(song);

    // 手动钉住的来源是用户显式选择，永远第一；没有钉住且同时有多份正文时，按「逐字优先 + 用户排序」挑。
    if (candidates.length >= 2 && !pinnedUsable) {
        // 设置里的「内嵌 / 外挂优先」开关已经折进「来源顺序」；旧字段只留给导出路径，不再改播放
        // 选源——用户改不了的旋钮不该继续生效（评审 §13.2）。没有显式顺序就用固定默认：外挂优先。
        const order = readStoredLyricsSourceOrder() ?? DEFAULT_LYRICS_SOURCE_ORDER;
        const lyricsWordFirst = readStoredLyricsWordFirst();
        const parsed: Array<LyricsCandidate & { lyrics: LyricData }> = [];
        for (const candidate of candidates) {
            const lyrics = await parseCandidate(candidate);
            if (lyrics && lyrics.lines.length > 0) parsed.push({ ...candidate, lyrics });
        }
        const ranked = rankLyricsCandidates(
            parsed.map(entry => ({ entry, kind: entry.kind, granularity: granularityOfLyrics(entry.lyrics) })),
            order,
            lyricsWordFirst,
        );
        // 数组下标在类型上是 T（没开 noUncheckedIndexedAccess），先显式判长度，if (best) 才不是恒真。
        const best = ranked.length > 0 ? ranked[0].entry : undefined;
        if (best) {
            return {
                lyrics: best.lyrics,
                source: best.source,
                status: {
                    granularity: granularityOfLyrics(best.lyrics),
                    provenance: best.kind === 'app' ? 'app' : 'external',
                },
            };
        }
    }

    const source = selectLocalSongLyricsSource(song, priority);
    if (source === 'local') {
        const fullSong = await withLyricPayload(song, source);
        if (!hasText(fullSong.localLyricsContent)) {
            logMissingLyrics(song, priority, 'the local lyric payload is missing');
            return { lyrics: null, source: null, status: NO_LYRICS_STATUS };
        }
        const lyrics = await LyricParserFactory.parse({
            type: 'local',
            lrcContent: fullSong.localLyricsContent,
            tLrcContent: fullSong.localTranslationLyricsContent,
            formatHint: fullSong.localLyricsFormat,
        });
        return {
            lyrics,
            source,
            status: {
                granularity: granularityOfLyrics(lyrics),
                provenance: deriveLyricsProvenance(fullSong),
            },
        };
    }
    if (source === 'embedded') {
        const fullSong = await withLyricPayload(song, source);
        if (!hasText(fullSong.embeddedLyricsContent)) {
            logMissingLyrics(song, priority, 'the embedded lyric payload is missing');
            return { lyrics: null, source: null, status: NO_LYRICS_STATUS };
        }
        const lyrics = await LyricParserFactory.parse({
            type: 'embedded',
            textContent: fullSong.embeddedLyricsContent,
            translationContent: fullSong.embeddedTranslationLyricsContent,
        });
        return {
            lyrics,
            source,
            status: { granularity: granularityOfLyrics(lyrics), provenance: 'external' },
        };
    }
    logMissingLyrics(song, priority, 'no lyrics source at all');
    return { lyrics: null, source: null, status: NO_LYRICS_STATUS };
};

/**
 * 列出这首歌**同时存在**的每一种本地歌词（内嵌 / 外挂 / 系统），各解析各的。
 *
 * 和 `resolveLocalSongLyrics` 的区别：那条是「播放该用哪一份」，会被手动钉住的 `lyricsSource`
 * 和工作台的「优先」设置压成一份；歌词工作台第一步要同时展示三种来源，用那条会出现
 * 「钉了 local 之后内嵌的灯永远是灭的」。这里完全不看 `lyricsSource`。
 *
 * 某个来源在库里标着有、正文却是空的（摘要行或老记录的坏行），先按曲补读整行，内嵌再当场
 * 从音频文件修一次；修不出来就返回 null（灯不亮），不猜。
 */
export type LocalSongLyricVariants = Record<LocalSongLyricInventoryKey, LyricData | null>;

export const resolveLocalSongLyricVariants = async (song: LocalSong): Promise<LocalSongLyricVariants> => {
    let fullSong = song;
    const inventoryNeedsPayload = Object.values(readLocalSongLyricInventory(song))
        .some(entry => !hasText(entry.content));
    if (inventoryNeedsPayload) {
        const { getLocalSong } = await import('../../services/db');
        fullSong = (await getLocalSong(song.id)) ?? song;
    }

    let inventory = readLocalSongLyricInventory(fullSong);
    if (inventory.embedded && !hasText(inventory.embedded.content)) {
        const { repairLocalSongLyrics } = await import('../../services/localMusicService');
        const repaired = await repairLocalSongLyrics(fullSong.id);
        if (repaired) {
            fullSong = repaired;
            inventory = readLocalSongLyricInventory(fullSong);
        }
    }

    // 内嵌与外挂是文件真值：每次解析都去读盘（只读，不写库）。
    // 「现有系统」才是库里的工作产物（用户逐字稿），两条路互不覆盖。
    try {
        const { readSongLyricsFromDisk } = await import('../../services/localMusicService');
        const disk = await readSongLyricsFromDisk(fullSong.id);
        if (disk) {
            inventory = { ...inventory };
            if (disk.embeddedLyrics) {
                inventory.embedded = { ...inventory.embedded, content: disk.embeddedLyrics, translation: disk.embeddedTranslation };
            }
            if (disk.sidecarLyrics) {
                inventory.sidecar = { ...inventory.sidecar, content: disk.sidecarLyrics, translation: disk.sidecarTranslation };
            }
        }
    } catch (error) {
        console.warn('[Lyrics] falling back to the stored lyric copies', error);
    }

    const parse = async (key: LocalSongLyricInventoryKey): Promise<LyricData | null> => {
        const entry = inventory[key];
        if (!entry || !hasText(entry.content)) return null;
        if (key === 'embedded') {
            return LyricParserFactory.parse({
                type: 'embedded',
                textContent: entry.content,
                translationContent: entry.translation,
            });
        }
        return LyricParserFactory.parse({
            type: 'local',
            lrcContent: entry.content,
            tLrcContent: entry.translation,
            formatHint: entry.format,
        });
    };

    return {
        sidecar: await parse('sidecar'),
        system: await parse('system'),
        embedded: await parse('embedded'),
    };
};
