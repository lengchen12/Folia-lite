import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Theme, UnifiedSong } from '../../../types';
import LyricFileButton from '../LyricFileButton';
import LyricTimelineOffsetControl from '../LyricTimelineOffsetControl';
import { EditLyricsButton } from '../../fiaEditor/EditLyricsButton';
import { GroupLine } from '../shell/GroupLine';
import { PanelRow } from '../shell/PanelRow';
import { Segments } from '../shell/Segments';
import { useLocalSongRecord } from '../useLocalSongRecord';
import LyricsTab from './LyricsTab';

// src/components/panelTab/lyrics/LyricsPanelTab.tsx
// 歌词页签：上面是分词编辑器，下面是这首歌的歌词从哪来 —— 来源一行、时间轴偏移、导入/导出。
// 两件事曾经分住在「本地」页与命令面板的两处，合成一页之后，改歌词和改歌词来源在同一个地方。

type LyricsPanelTabProps = {
    currentSong: UnifiedSong;
    isDaylight: boolean;
    theme: Theme;
    onChangeLyricsSource: (source: 'local' | 'embedded') => void;
    onUpdateLocalLyrics: (content: string, isTranslation: boolean, fileName?: string) => Promise<boolean>;
    lyricTimelineOffsetMs: number;
    onLyricTimelineOffsetChange: (offsetMs: number) => void;
};

const LyricsPanelTab = ({
    currentSong,
    isDaylight,
    theme,
    onChangeLyricsSource,
    onUpdateLocalLyrics,
    lyricTimelineOffsetMs,
    onLyricTimelineOffsetChange,
}: LyricsPanelTabProps) => {
    const { t } = useTranslation();
    const record = useLocalSongRecord(currentSong);
    const sources = record.lyricSources;
    const shiftedWarning = record.activeLyricSource === 'local'
        && record.lyricFileIssues.includes('translation-shifted-to-end-time');

    return (
        <div inert={record.loading}>
            <LyricsTab isDaylight={isDaylight} theme={theme} />
            {record.isLocal && record.data && (
                <>
                    <GroupLine />
                    {shiftedWarning && (
                        <div
                            role="alert"
                            className={`mx-1 mb-2 space-y-1.5 rounded-[10px] px-3 py-2.5 text-xs leading-relaxed ${isDaylight ? 'bg-amber-500/15 text-amber-800' : 'bg-amber-400/10 text-amber-200'}`}
                        >
                            <div className="flex items-center gap-1.5 font-semibold">
                                <TriangleAlert size={13} className="shrink-0" />
                                {t('localMusic.lyricFileIssueShiftedTitle')}
                            </div>
                            <p className="opacity-90">{t('localMusic.lyricFileIssueShiftedBody')}</p>
                            <p className="opacity-90">{t('localMusic.lyricFileIssueShiftedFix')}</p>
                        </div>
                    )}
                    <PanelRow label={t('localMusic.lyrics')}>
                        {sources.length > 1 ? (
                            <Segments<'local' | 'embedded' | ''>
                                fill
                                value={record.activeLyricSource ?? ''}
                                onChange={source => {
                                    if (source !== '') onChangeLyricsSource(source);
                                }}
                                options={sources.map(source => ({ value: source.key, label: source.label }))}
                            />
                        ) : (
                            <span className="truncate text-[13px] text-[color:var(--st-t2)]">
                                {sources[0]?.label ?? t('localMusic.statusNone')}
                            </span>
                        )}
                        <EditLyricsButton apply={(content, name) => onUpdateLocalLyrics(content, false, name)} />
                    </PanelRow>
                    <LyricTimelineOffsetControl
                        offsetMs={lyricTimelineOffsetMs}
                        onOffsetChange={onLyricTimelineOffsetChange}
                    />
                    <div className="flex flex-wrap gap-2 px-1 py-2">
                        <LyricFileButton
                            isDaylight={isDaylight}
                            onImportLyrics={(content, fileName) => onUpdateLocalLyrics(content, false, fileName)}
                        />
                    </div>
                </>
            )}
        </div>
    );
};

export default LyricsPanelTab;
