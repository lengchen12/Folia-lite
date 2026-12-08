import i18n from '../../i18n/config';
import type { AmllDbPlatform, LyricProviderSource, SongResult } from '../../types';
import { getLyricSource, isLyricProviderSource } from './lyricSources';

// src/utils/lyrics/lyricSourceLabels.ts

// A lyric choice stored before sources had names is NetEase's. A stored name that no source has
// is shown the same way.
const UNNAMED_CHOICE_SOURCE: LyricProviderSource = 'netease';

const getSourceName = (source: LyricProviderSource | undefined): string => (
    i18n.t(getLyricSource(isLyricProviderSource(source) ? source : UNNAMED_CHOICE_SOURCE).labelKey)
);

export const getAmllDbPlatformLabel = (platform?: AmllDbPlatform | null): string => (
    getSourceName(platform === 'qq' ? 'qq' : 'netease')
);

export const getLyricProviderLabel = (
    source: LyricProviderSource | undefined,
    platform?: AmllDbPlatform | null,
): string => {
    if (source === 'amll' && platform) {
        return `${getSourceName(source)} · ${getAmllDbPlatformLabel(platform)}`;
    }
    return getSourceName(source);
};

export const getLyricProviderPreferenceLabel = (source: LyricProviderSource): string => getSourceName(source);

/** 本地歌没有「平台自带歌词」这回事：这个函数为兼容调用方保留，恒答没有。 */
export const getSongNativeLyricProviderSource = (
    _song?: Pick<SongResult, 'sourceRef'> | null,
): LyricProviderSource | undefined => undefined;
