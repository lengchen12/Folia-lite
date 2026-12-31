import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motionValue } from 'framer-motion';
import FloatingPlayerControls from '../../src/components/FloatingPlayerControls';
import { PlayerState } from '../../src/types';
import { DEFAULT_PLAYER_CONTROL_SLOTS } from '../../src/types/playerControlSlots';
import { useBottomDockStore } from '../../src/stores/useBottomDockStore';
import type { ProbeDefinition } from './definition';
import type { AudioQualityInfo } from '../../src/utils/audioQuality';
// dev/probes/trackTitleNavigator.probe.tsx

const QUEUE = [
    'Alpha Song',
    '至少还有你（Live）· 一个专门用来验证长标题截断与右侧音质徽标不把箭头挤出去的歌名',
    'Charlie Song',
    'Delta Song',
];
/** 每首当前曲的音质：CD+ 显示徽标，unknown 在胶囊隐藏；切到下一首会一起换。 */
const QUALITIES: (AudioQualityInfo | null)[] = [
    { tier: 'lossy', spec: 'MP3 · 320kbps' },
    { tier: 'cd-plus', spec: 'FLAC · 24bit · 96kHz · 4.6Mbps' },
    { tier: 'unknown', spec: '' },
    { tier: 'lossy-minus', spec: 'MP3 · 128kbps' },
];
/**
 * 备注（comment）字段：副标题只念它。故意让相邻两首有的有、有的没有，
 * 这样预告切换时既能看「备注跟着换」，也能看「没有备注就不占字」。
 */
const REMARKS: (string | null)[] = ['Alpha remark', null, '六哲、陈娟儿 · 被伤过的心还可以爱谁', 'Delta remark'];
/**
 * 刻意模拟 playSong 的异步：真实应用里点箭头后 currentSong/trackKey 要晚几帧才更新。
 * 没有这段延迟，「点击后闪一下旧曲名」这个 bug 根本复现不出来。
 */
const SWITCH_LATENCY_MS = 260;

const currentTime = motionValue(42);

type ProbeProps = {
    /** 没有切歌箭头时，展开态只画普通标题，同样要挂音质徽标。 */
    plain?: boolean;
    /** 强制紧凑档胶囊，验证紧凑档无箭头时的标题行。 */
    compact?: boolean;
    initialIndex?: number;
    /** 模拟「接下来播放」预告，徽标应隐藏。 */
    nextUp?: boolean;
    /** 随机播放：悬停切歌箭头应显示「随机」。 */
    shuffle?: boolean;
};

const TrackTitleNavigatorProbe: React.FC<ProbeProps> = ({
    plain = false,
    compact = false,
    initialIndex = 1,
    nextUp = false,
    shuffle = false,
}) => {
    const [index, setIndex] = useState(initialIndex);
    const timerRef = useRef<number | null>(null);
    useEffect(() => {
        setIndex(initialIndex);
    }, [initialIndex]);
    useEffect(() => {
        useBottomDockStore.setState({ layout: compact ? 'compact' : 'desktop' });
    }, [compact]);

    const scheduleSwitch = useCallback((delta: number) => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
            setIndex(current => Math.min(QUEUE.length - 1, Math.max(0, current + delta)));
            timerRef.current = null;
        }, SWITCH_LATENCY_MS);
    }, []);

    return (
        <div className="relative h-screen" data-probe-track={QUEUE[index]} data-probe-index={index}>
            <FloatingPlayerControls
                playMode={shuffle ? 'shuffle' : 'list-loop'}
                currentSong={{
                    name: QUEUE[index],
                    // 副标题只读备注字段：带 comment 才有副标题可画（队首/队尾告示必须把它隐去）。
                    comment: REMARKS[index] ?? undefined,
                    artists: [{ name: 'Probe Artist' }],
                    album: { name: 'Probe Album' },
                }}
                songLine={{ title: QUEUE[index], artist: 'Probe Artist', album: 'Probe Album' }}
                currentQuality={QUALITIES[index] ?? null}
                playerState={PlayerState.PLAYING}
                nextUp={nextUp ? { title: 'Next Up Song', artist: 'Next Artist', coverUrl: null } : null}
                isNextUp={nextUp}
                currentTime={currentTime}
                duration={200}
                loopMode="all"
                currentView="player"
                audioSrc="probe://audio"
                canTogglePlay
                lyrics={null}
                onSeek={() => {}}
                onTogglePlay={() => {}}
                onToggleLoop={() => {}}
                onNavigateToPlayer={() => {}}
                isDaylight={false}
                slots={DEFAULT_PLAYER_CONTROL_SLOTS}
                titleSlots={['like', 'taste-like', 'taste-dislike', 'locate']}
                slotContext={{
                    onLike: () => {},
                    isLiked: false, songRating: null,
                    likeDisabled: true,
                    onTasteVote: () => {},
                    canVoteTaste: false,
                    canAddToPlaylist: false,
                    openSongInfo: () => {},
                    onAddToPlaylist: () => { },
                    invokeCommandById: () => {},
                    canInvokeCommandById: () => true,
                }}
                onCommitBottomBarOffset={() => {}}
                trackNavigation={plain ? null : {
                    currentTrackKey: `probe:${index}`,
                    onPrev: () => scheduleSwitch(-1),
                    onNext: () => scheduleSwitch(1),
                    canPrev: index > 0,
                    canNext: index < QUEUE.length - 1,
                    prevTitle: QUEUE[index - 1] ? `${QUEUE[index - 1]} - Probe Artist` : null,
                    nextTitle: QUEUE[index + 1] ? `${QUEUE[index + 1]} - Probe Artist` : null,
                    prevSubtitle: REMARKS[index - 1] ?? null,
                    nextSubtitle: REMARKS[index + 1] ?? null,
                    atQueueStart: index === 0,
                    atQueueEnd: index === QUEUE.length - 1,
                    prevLabel: 'Previous track',
                    nextLabel: 'Next track',
                }}
            />
        </div>
    );
};

const definition: ProbeDefinition = {
    id: 'trackTitleNavigator',
    title: '浮动播放条 · 标题切歌箭头',
    description: '悬浮预览相邻曲名、切歌确认窗口、箭头命中区。带 260ms 异步切歌延迟。',
    Component: TrackTitleNavigatorProbe,
};

export default definition;
