import { LyricData } from '../../../types';
import { LyricAdapter } from '../LyricAdapter';
import { LyricProcessingOptions, RawLocalFileLyric } from '../types';
import { parseLyricsAsync } from '../workerClient';
import { splitCombinedTimeline } from '../timelineSplitter';
import { detectExplicitTimedLyricFormatFromContent, detectTimedLyricFormat } from '../formatDetection';
import { extractAwlrcContainer } from '../awlrcContainer';
import { parseFoliaLyricDocument } from '../foliaLyricDocument';
import { withPlainTextFallback } from '../untimedLyricText';

export class LocalFileLyricAdapter implements LyricAdapter<RawLocalFileLyric> {
    async parse(source: RawLocalFileLyric, options: LyricProcessingOptions = {}): Promise<LyricData | null> {
        if (!source.lrcContent) return null;

        // Folia 自己导出的 `.fia` 已经是解析好的 LyricData，直接加载，不再过解析器。
        const foliaLyrics = parseFoliaLyricDocument(source.lrcContent);
        if (foliaLyrics) return foliaLyrics;

        // 酷狗/洛雪导出的 LRC 把权威数据放在末尾的 `[awlrc:...]` 容器里，正文的分块布局只是冗余显示层。
        // 命中容器时直接取容器，跳过 splitCombinedTimeline 与格式嗅探。
        const container = extractAwlrcContainer(source.lrcContent);
        if (container?.awlrc || container?.lrc) {
            const translation = source.tLrcContent || container.tlrc || '';
            const romanization = source.rLrcContent || container.rlrc || '';
            return withPlainTextFallback(
                container.awlrc
                    ? parseLyricsAsync('awlrc', container.awlrc, translation, options, romanization)
                    : parseLyricsAsync('lrc', container.lrc!, translation, options, romanization),
                container.awlrc || container.lrc || '',
            );
        }

        let mainLrc = source.lrcContent;
        let transLrc = source.tLrcContent || '';
        let romanizationLrc = source.rLrcContent || '';
        // 扩展名说 `.lrc` 但正文其实是 YRC/QRC/KRC（网易云/QQ/酷狗下载后改名）时，按内容认格式。
        let format = source.formatHint
            ?? detectExplicitTimedLyricFormatFromContent(mainLrc)
            ?? detectTimedLyricFormat(mainLrc);

        // 平台逐字格式的正文与 LRC 的「合并时间轴」不同构，不参与拆分。
        const explicitWordFormat = format === 'yrc' || format === 'qrc' || format === 'krc';
        if (format !== 'ttml' && !explicitWordFormat) {
            const { main, trans, romanization } = splitCombinedTimeline(mainLrc);
            mainLrc = main;
            transLrc ||= trans;
            romanizationLrc ||= romanization;
            format = source.formatHint
                ?? detectExplicitTimedLyricFormatFromContent(mainLrc)
                ?? detectTimedLyricFormat(mainLrc);
        }

        return withPlainTextFallback(
            parseLyricsAsync(format, mainLrc, transLrc, options, romanizationLrc),
            mainLrc,
        );
    }
}
