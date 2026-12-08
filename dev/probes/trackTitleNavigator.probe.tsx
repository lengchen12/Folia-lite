import React, { useCallback, useRef, useState } from 'react';
import { motionValue } from 'framer-motion';
import FloatingPlayerControls from '../../src/components/FloatingPlayerControls';
import { PlayerState } from '../../src/types';
import { DEFAULT_PLAYER_CONTROL_SLOTS } from '../../src/types/playerControlSlots';
import type { ProbeDefinition } from './definition';
// dev/probes/trackTitleNavigator.probe.tsx

const QUEUE = ['Alpha Song', '至少还有你（Live）', 'Charlie Song', 'Delta Song'];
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

const TrackTitleNavigatorProbe: React.FC = () => {
    const [index, setIndex] = useState(1);
    const timerRef = useRef<number | null>(null);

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
                playMode="list-loop"
                currentSong={{
                    name: QUEUE[index],
                    // 副标题只读备注字段：带 comment 才有副标题可画（队首/队尾告示必须把它隐去）。
                    comment: REMARKS[index] ?? undefined,
                    artists: [{ name: 'Probe Artist' }],
                    album: { name: 'Probe Album' },
                }}
                playerState={PlayerState.PLAYING}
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
                trackNavigation={{
                    currentTrackKey: `probe:${index}`,
                    onPrev: () => scheduleSwitch(-1),
                    onNext: () => scheduleSwitch(1),
                    canPrev: index > 0,
                    canNext: index < QUEUE.length - 1,
                    prevTitle: QUEUE[index - 1] ?? null,
                    nextTitle: QUEUE[index + 1] ?? null,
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
