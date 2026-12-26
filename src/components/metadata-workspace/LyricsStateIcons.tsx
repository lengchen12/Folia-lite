import React from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, FileAudio, FileText } from 'lucide-react';
import type { MetadataLyricsState } from '../../services/metadata/metadataWorkspace';

// src/components/metadata-workspace/LyricsStateIcons.tsx
// 三态歌词图标：曲库/内嵌/侧车各自独立亮起。元数据工作台与 AMLL 选歌表共用，
// 状态口径统一走 metadataWorkspace.lyricsStateOf。
const LyricsIcon: React.FC<{ on: boolean; tone: string; title: string; source: string; children: React.ReactNode }> = ({
    on,
    tone,
    title,
    source,
    children,
}) => (
    <span
        data-lyrics-source={source}
        data-on={on ? 'true' : 'false'}
        title={title}
        className={`flex w-[30px] justify-center ${on ? tone : 'text-[color:var(--st-line)]'}`}
    >
        {children}
    </span>
);

export const LyricsStateIcons: React.FC<{ lyrics: MetadataLyricsState }> = ({ lyrics }) => {
    const { t } = useTranslation();
    return (
        <>
            <LyricsIcon source="library" on={lyrics.library} tone="text-[color:var(--st-ok)]" title={t('metadataWorkspace.lyricsLibrary')}>
                <BookOpen size={14} />
            </LyricsIcon>
            <LyricsIcon source="embedded" on={lyrics.embedded} tone="text-[color:var(--st-t1)]" title={t('metadataWorkspace.lyricsEmbedded')}>
                <FileAudio size={14} />
            </LyricsIcon>
            <LyricsIcon source="sidecar" on={lyrics.sidecar} tone="text-[color:var(--st-t2)]" title={t('metadataWorkspace.lyricsSidecar')}>
                <FileText size={14} />
            </LyricsIcon>
        </>
    );
};

export default LyricsStateIcons;
