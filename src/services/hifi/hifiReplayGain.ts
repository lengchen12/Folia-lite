import type { LocalSong, ReplayGainInfo, ReplayGainMode, SongResult } from '../../types';
import type { HifiAudioGainConfig } from '../../types/hifi';
import { calculateReplayGain, toFiniteNumber } from '../../utils/replayGain';
import { getTrackProfile } from '../automix/profileService';
import { programIsWholeTrack } from '../automix/trackProfile';
import { getBalanceRecord, typicalGains } from '../volumeBalance/balanceRecords';
import { chooseBalance, typicalGainDb } from '../volumeBalance/balanceRules';

// HiFi 音频增益（ReplayGain）的固定读数：不挂实时 meter，不在播放中微调，也不写整曲播放记录。
// 智能平衡用当前已知的整曲读数/标签给一个固定增益；单曲、专辑直接走 calculateReplayGain。

const AUDIO_GAIN_MIN_DB = -60;
const AUDIO_GAIN_MAX_DB = 24;

const clampGainDb = (gainDb: number) => Math.max(AUDIO_GAIN_MIN_DB, Math.min(AUDIO_GAIN_MAX_DB, gainDb));

type HifiGainSong = SongResult & { localRef?: { songId: string } };

export const replayGainInfoForHifi = (
    song: HifiGainSong | null | undefined,
    localSong: LocalSong | null | undefined,
): ReplayGainInfo | undefined => {
    if (localSong) {
        return {
            trackGain: typeof localSong.replayGainTrackGain === 'number'
                ? localSong.replayGainTrackGain
                : localSong.replayGain,
            trackPeak: localSong.replayGainTrackPeak,
            albumGain: localSong.replayGainAlbumGain,
            albumPeak: localSong.replayGainAlbumPeak,
        };
    }
    return song?.replayGain;
};

/** 当前曲目在 HiFi 下应使用的固定音频增益；关闭或没有有效读数时为 null。 */
export const resolveHifiAudioGain = (
    song: HifiGainSong | null | undefined,
    localSong: LocalSong | null | undefined,
    mode: ReplayGainMode,
): HifiAudioGainConfig | null => {
    if (mode === 'off' || (!song && !localSong)) return null;
    const info = replayGainInfoForHifi(song, localSong);
    let gainDb = 0;
    if (mode === 'auto') {
        if (song) {
            const record = getBalanceRecord(song);
            const profile = getTrackProfile(song);
            const program = typeof profile?.programLoudness === 'number' ? profile.programLoudness : null;
            const wholeProfile = program !== null && programIsWholeTrack(profile);
            const trackGain = toFiniteNumber(info?.trackGain);
            const choice = chooseBalance({
                file: record?.file,
                played: record?.played,
                profile: wholeProfile ? { loudness: program, peak: profile.peak } : null,
                tag: trackGain !== undefined
                    ? { gainDb: trackGain, peak: toFiniteNumber(info?.trackPeak) }
                    : null,
                head: wholeProfile ? null : program,
                platformDb: null,
                live: null,
                typicalDb: typicalGainDb(typicalGains()),
            });
            gainDb = choice.effectiveGainDb;
        }
    } else {
        gainDb = calculateReplayGain(info, mode).effectiveGainDb;
    }
    if (!Number.isFinite(gainDb)) gainDb = 0;
    return { enabled: true, gainDb: clampGainDb(gainDb) };
};

/** 从曲库快照里找当前播放曲目对应的本地歌曲（用于重新下发配置时算增益）。 */
export const localSongForHifiSong = (
    song: HifiGainSong | null | undefined,
    localSongs: readonly LocalSong[] | null | undefined,
): LocalSong | undefined => {
    const songId = song?.localRef?.songId;
    if (!songId || !localSongs) return undefined;
    return localSongs.find(candidate => candidate.id === songId);
};
