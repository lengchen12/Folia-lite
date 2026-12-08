// src/utils/prevTrackRestart.ts
// 「上一首」按下去之后是切到上一首，还是回到本曲开头。
//
// 默认是切到上一首；只有两种情况才回本曲开头，而这两种都要先过了三秒：
//   - 队列里没有上一首（第一首），切无可切；
//   - 设置项「上一首回到本曲开头」打开（prev_restarts_track，旧手感）。
// 三秒以内一律当「切歌」，因为刚开播就按上一首的人想要的是上一首，不是原地重来。
//
// 这里是纯规则，播放器（src/player/usePlayerCore.ts）把位置、开关和有没有上一首交给它，
// 用例在 test/unit/playback/prevTrackRestart.test.ts。三秒写进设置项的说明文字里
// （i18n `options.prevRestartsTrackHint`），改这里要一起改。

/** 过了这个秒数，才谈得上「回本曲开头」。 */
export const PREV_RESTART_SECONDS = 3;

export const shouldRestartTrackOnPrev = (positionSec: number, restartsTrack: boolean, hasPrevious: boolean): boolean =>
    positionSec > PREV_RESTART_SECONDS && (restartsTrack || !hasPrevious);
