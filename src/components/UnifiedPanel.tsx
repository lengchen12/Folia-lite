import React from 'react';
import {
    BarChart3,
    Disc,
    FileAudio,
    User,
    WholeWord,
} from 'lucide-react';
import { locatePlayingSong } from './app/playing-song-locator/playingSongLocator';
import { useTranslation } from 'react-i18next';
import { type Album, type Artist, type SongResult, type Theme, type PlayerState } from '../types';
import ParamsTab from './panelTab/ParamsTab';
import ArtistTab from './panelTab/ArtistTab';
import LyricsPanelTab from './panelTab/lyrics/LyricsPanelTab';
import HistoryTab from './panelTab/history/HistoryTab';
import PanelShell from './panelTab/shell/PanelShell';
import SongActions from './panelTab/shell/SongActions';
import SongCredits from './panelTab/shell/SongCredits';
import SongHeader from './panelTab/shell/SongHeader';
import TabDock from './panelTab/shell/TabDock';
import WordTimingGenerateRow from './panelTab/WordTimingGenerateRow';
import AsrLyricsDraftRow from './panelTab/AsrLyricsDraftRow';
import type { SongLike } from './panelTab/shell/LikeButton';
import type { SongRating } from '../services/ratingNames';
import { usePlayerPanelTabShortcut } from '../hooks/usePlayerPanelTabShortcut';
import { countRender } from '../dev/renderCount';
import { useAppViewStore } from '../stores/useAppViewStore';
import { usePlaybackStore } from '../stores/usePlaybackStore';

// src/components/UnifiedPanel.tsx
// The playing page's panel: which tabs there are for the playing song, and what each one is given.
// How it looks is in panelTab/shell (the frame, the song at the top, the tab row, the handle) and
// in the tabs themselves.



export type PanelTab = 'cover' | 'params' | 'artist' | 'history' | 'lyrics';

type UnifiedPanelPlaybackProps = {
    isOpen: boolean;
    onTabChange: (tab: PanelTab) => void;
    onToggle: () => void;
    onNavigateHome: () => void;
    onNavigateHomeDirect: () => void;
    coverUrl: string | null;
    currentSong: SongResult | null;
    onAlbumSelect: (song: SongResult, album: Album) => void;
    onSelectArtist: (song: SongResult, artist: Artist) => void;
    onLike: () => void;
    isLiked: boolean;
    rating?: SongRating | null;
    hasLyrics?: boolean;
    theme: Theme;
    onUpdateLocalLyrics: (content: string, isTranslation: boolean, fileName?: string) => Promise<boolean>;
    onChangeLyricsSource: (source: 'local' | 'embedded') => void;
    lyricTimelineOffsetMs: number;
    onLyricTimelineOffsetChange: (offsetMs: number) => void;
    onNextTrack: () => void;
    onPrevTrack: () => void;
    playerState: PlayerState;
    onTogglePlay: () => void;
    hideToggleButton?: boolean;
    isStageContext?: boolean;
    playbackControlsDisabled?: boolean;
    onOpenSettings?: () => void;
    onOpenCommandPalette?: () => void;
};

type UnifiedPanelQueueProps = {
    playQueue: SongResult[];
    onPlaySong: (song: SongResult, queue: SongResult[]) => void;
    queueScrollRef: React.RefObject<HTMLDivElement | null>;
    onRemoveSong: (index: number) => void;
    onMoveSongToEnd: (index: number) => void;
    onMoveSongToNext: (index: number) => void;
    onOpenLattice?: () => void;
};

type UnifiedPanelAccountProps = {
    isDaylight: boolean;
};

type UnifiedPanelLibraryProps = {
    onSaveCurrentQueueAsPlaylist: (name: string) => Promise<void>;
    onOpenCurrentLocalAlbum: () => void;
    onOpenCurrentLocalArtist: (entityId?: string) => void;
    onCopySongInfoSuccess: () => void;
};

type UnifiedPanelProps = {
    playback: UnifiedPanelPlaybackProps;
    queue: UnifiedPanelQueueProps;
    library: UnifiedPanelLibraryProps;
    account: UnifiedPanelAccountProps;
};

const UnifiedPanel: React.FC<UnifiedPanelProps> = ({
    playback,
    library,
    account,
}) => {
    countRender('UnifiedPanel');
    const { t } = useTranslation();
    // Read here and not handed down from App.tsx: a change of tab renders the panel, not the app.
    const currentTab = useAppViewStore(state => state.panelTab);
    const {
        isOpen,
        onTabChange,
        onToggle,
        onNavigateHomeDirect,
        coverUrl,
        currentSong,
        onAlbumSelect,
        onSelectArtist,
        onLike,
        isLiked,
        rating,
        theme,
        onUpdateLocalLyrics,
        onChangeLyricsSource,
        lyricTimelineOffsetMs,
        onLyricTimelineOffsetChange,
        onOpenSettings,
    } = playback;
    const {
        onOpenCurrentLocalAlbum,
        onOpenCurrentLocalArtist,
        onCopySongInfoSuccess,
    } = library;
    const { isDaylight } = account;

    const isLocal = currentSong && (((currentSong as any).isLocal === true) || Boolean((currentSong as any).localRef?.songId));
    // Nothing off-disk can be liked: the only catalogue left is the local one.
    const likeDisabled = !isLocal;
    const likeDisabledReason = isLocal ? undefined : t('panel.account');

    // 没有歌词时这一页签仍然出现：来源一行、时间轴偏移、导入歌词都在这页，歌词文件是给没有
    // 歌词的歌用的。只有既非本地、又确实没有歌词时才收起它。
    const hasLyrics = usePlaybackStore(state => (state.lyrics?.lines.length ?? 0) > 0);
    const showLyrics = Boolean(isLocal) || hasLyrics;

    const tabs: { id: PanelTab; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
        { id: 'cover', label: t('panel.cover'), icon: Disc },
        ...(isLocal ? [{ id: 'params' as PanelTab, label: t('panel.params'), icon: FileAudio }] : []),
        ...(isLocal ? [{ id: 'artist' as PanelTab, label: t('panel.artist'), icon: User }] : []),
        // 队列离开这里成了独立浮层（悬浮队列面板），面板剩下的页签是「歌曲信息」。
        { id: 'history', label: t('panel.history'), icon: BarChart3 },
        ...(showLyrics ? [{ id: 'lyrics' as PanelTab, label: t('panel.lyrics'), icon: WholeWord }] : []),
    ];

    usePlayerPanelTabShortcut({
        isOpen,
        currentTab,
        availableTabs: tabs.map(tab => tab.id),
        onTabChange,
    });

    // Theme Helper
    // const isDaylight = theme.name === 'Daylight Default'; // Deprecated
    const isCover = currentTab === 'cover';
    const like: SongLike = { isLiked, onLike, disabled: likeDisabled, disabledReason: likeDisabledReason, rating };
    const handleNavigateHome = () => {
        onToggle();
        onNavigateHomeDirect();
    };
    const handleLocatePlayingSong = () => {
        onToggle();
        locatePlayingSong();
    };

    // 关闭面板并导航回首页，同时打开设置页面
    const handleOpenSettings = () => {
        onToggle();
        onOpenSettings?.();
    };

    return (
        <PanelShell
            isOpen={isOpen}
            isCover={isCover}
            tabKey={currentTab}
            theme={theme}
            isDaylight={isDaylight}
            header={(
                <SongHeader
                    isBig={isCover}
                    currentSong={currentSong}
                    coverUrl={coverUrl}
                    onShowCover={() => onTabChange('cover')}
                >
                    <SongCredits
                        currentSong={currentSong}
                        onAlbumSelect={(song, album) => {
                            onAlbumSelect(song, album);
                            onToggle();
                        }}
                        onSelectArtist={(song, artist) => {
                            onSelectArtist(song, artist);
                            onToggle();
                        }}
                        onOpenCurrentLocalAlbum={() => {
                            onOpenCurrentLocalAlbum();
                            onToggle();
                        }}
                        onOpenCurrentLocalArtist={(entityId) => {
                            onOpenCurrentLocalArtist(entityId);
                            onToggle();
                        }}
                        onCopySongInfoSuccess={onCopySongInfoSuccess}
                    />
                    <SongActions
                        like={like}
                        onLocatePlayingSong={handleLocatePlayingSong}
                        onNavigateHome={handleNavigateHome}
                        onOpenSettings={onOpenSettings ? handleOpenSettings : undefined}
                    />
                </SongHeader>
            )}
            dock={<TabDock tabs={tabs} currentTab={currentTab} onTabChange={onTabChange} />}
        >
            {currentTab === 'params' && isLocal && (
                <ParamsTab
                    // @ts-expect-error 面板的 currentSong 是播放快照，ParamsTab 只读它的 localRef
                    currentSong={currentSong}
                    isDaylight={isDaylight}
                />
            )}
            {currentTab === 'artist' && isLocal && (
                <ArtistTab
                    // @ts-expect-error 面板的 currentSong 是播放快照，歌手页只读它指向的本地记录
                    currentSong={currentSong}
                    isDaylight={isDaylight}
                />
            )}
            {currentTab === 'history' && (
                <HistoryTab />
            )}
            {currentTab === 'lyrics' && currentSong && (
                <LyricsPanelTab
                    // @ts-expect-error 面板的 currentSong 是播放快照，歌词页只读它指向的本地记录
                    currentSong={currentSong}
                    isDaylight={isDaylight}
                    theme={theme}
                    onChangeLyricsSource={onChangeLyricsSource}
                    onUpdateLocalLyrics={onUpdateLocalLyrics}
                    lyricTimelineOffsetMs={lyricTimelineOffsetMs}
                    onLyricTimelineOffsetChange={onLyricTimelineOffsetChange}
                />
            )}
            {currentTab === 'cover' && isLocal && (
                <>
                    <AsrLyricsDraftRow
                        song={currentSong}
                        hasLyrics={hasLyrics}
                        onUpdateLocalLyrics={onUpdateLocalLyrics}
                    />
                    <WordTimingGenerateRow
                        song={currentSong}
                        onUpdateLocalLyrics={onUpdateLocalLyrics}
                    />
                </>
            )}
        </PanelShell>
    );
};

export default UnifiedPanel;
