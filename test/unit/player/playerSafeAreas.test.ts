import { describe, expect, it } from 'vitest';
import {
    PLAYER_SAFE_BOTTOM_GAP_PX,
    PLAYER_SAFE_TOP_PX,
    capsuleHeightPx,
    playerSafeAreas,
    resolveSubtitleSafeEdges,
    type PlayerCapsuleState,
} from '@/utils/playerSafeAreas';
import { COMPACT_CAPSULE_HEIGHT_PX, PLAYER_SUBTITLE_BOTTOM_PX } from '@/utils/playerBottomBarLayout';

// 播放页安全区：两个数（上下各让出多少）加上「当前胶囊多高」的映射。
// 这些值决定了歌词能不能压到胶囊、会不会顶到标题栏，所以逐个钉死，别让它们悄悄漂。

describe('capsuleHeightPx', () => {
    it('reads the four desktop capsule heights straight from the capsule skin', () => {
        expect(capsuleHeightPx('rest')).toBe(32);
        expect(capsuleHeightPx('expanded')).toBe(72);
        expect(capsuleHeightPx('quick')).toBe(104);
    });

    it('has no height when the capsule is not there', () => {
        expect(capsuleHeightPx('none')).toBe(0);
    });

    it('is the one compact height the compact dock actually draws', () => {
        // 紧凑档只有一颗收起的胶囊；展开与时间线在那一档不存在，但算安全区时也得给同一个数，
        // 否则窄屏上状态切换会让歌词跳一下。
        expect(capsuleHeightPx('rest', 'compact')).toBe(COMPACT_CAPSULE_HEIGHT_PX);
        expect(capsuleHeightPx('expanded', 'compact')).toBe(COMPACT_CAPSULE_HEIGHT_PX);
        expect(capsuleHeightPx('none', 'compact')).toBe(0);
    });
});

describe('playerSafeAreas', () => {
    it('keeps the top for the titlebar in every state', () => {
        const states: PlayerCapsuleState[] = ['none', 'rest', 'expanded', 'quick'];
        for (const state of states) {
            expect(playerSafeAreas(state).top).toBe(PLAYER_SAFE_TOP_PX);
        }
    });

    it('puts the bottom at the capsule plus the gap, not at the capsule alone', () => {
        expect(playerSafeAreas('rest').bottom).toBe(32 + PLAYER_SAFE_BOTTOM_GAP_PX);
        expect(playerSafeAreas('expanded').bottom).toBe(72 + PLAYER_SAFE_BOTTOM_GAP_PX);
        expect(playerSafeAreas('quick').bottom).toBe(104 + PLAYER_SAFE_BOTTOM_GAP_PX);
    });

    it('leaves only the gap when nothing is docked', () => {
        expect(playerSafeAreas('none').bottom).toBe(PLAYER_SAFE_BOTTOM_GAP_PX);
    });

    it('follows the compact capsule in the narrow layout', () => {
        expect(playerSafeAreas('rest', 'compact').bottom).toBe(COMPACT_CAPSULE_HEIGHT_PX + PLAYER_SAFE_BOTTOM_GAP_PX);
    });

    it('never lets the bottom grow between a hidden capsule and a resting one', () => {
        expect(playerSafeAreas('none').bottom).toBeLessThan(playerSafeAreas('rest').bottom);
        expect(playerSafeAreas('rest').bottom).toBeLessThan(playerSafeAreas('expanded').bottom);
        expect(playerSafeAreas('expanded').bottom).toBeLessThan(playerSafeAreas('quick').bottom);
    });
});

describe('resolveSubtitleSafeEdges', () => {
    it('leaves the previews and the OBS overlay exactly as they were', () => {
        const edges = resolveSubtitleSafeEdges({ onPlayerPage: false, capsuleHeightPx: 104, currentBottomPx: 112 });
        // 预览没有布局层：不给上界，底下也不许被胶囊抬走。
        expect(edges.top).toBeNull();
        expect(edges.bottom).toBe(112);
    });

    it('takes the larger of the subtitle’s own bottom and the capsule top', () => {
        // 字幕自己的 112 已经含了桌面胶囊的净空，胶囊矮于它时不该再抬。
        expect(resolveSubtitleSafeEdges({ onPlayerPage: true, capsuleHeightPx: 32, currentBottomPx: PLAYER_SUBTITLE_BOTTOM_PX }).bottom)
            .toBe(PLAYER_SUBTITLE_BOTTOM_PX);
        expect(resolveSubtitleSafeEdges({ onPlayerPage: true, capsuleHeightPx: 72, currentBottomPx: PLAYER_SUBTITLE_BOTTOM_PX }).bottom)
            .toBe(PLAYER_SUBTITLE_BOTTOM_PX);
    });

    it('does not add the capsule height on top of the subtitle’s own clearance', () => {
        const capsule = 72;
        const edges = resolveSubtitleSafeEdges({ onPlayerPage: true, capsuleHeightPx: capsule, currentBottomPx: PLAYER_SUBTITLE_BOTTOM_PX });
        // 相加会得到 112 + 104 = 216，那是歌词凭空跳起来一截。
        expect(edges.bottom).toBe(PLAYER_SUBTITLE_BOTTOM_PX);
        expect(edges.bottom).toBeLessThan(PLAYER_SUBTITLE_BOTTOM_PX + capsule + PLAYER_SAFE_BOTTOM_GAP_PX);
    });

    it('lifts the subtitles only when the capsule is taller than their own clearance', () => {
        const edges = resolveSubtitleSafeEdges({ onPlayerPage: true, capsuleHeightPx: 210, currentBottomPx: PLAYER_SUBTITLE_BOTTOM_PX });
        expect(edges.bottom).toBe(210 + PLAYER_SAFE_BOTTOM_GAP_PX);
        expect(edges.bottom).toBeGreaterThan(PLAYER_SUBTITLE_BOTTOM_PX);
    });

    it('holds the top edge for the titlebar on the player page', () => {
        const states: PlayerCapsuleState[] = ['none', 'rest', 'expanded', 'quick'];
        for (const state of states) {
            const edges = resolveSubtitleSafeEdges({
                onPlayerPage: true,
                capsuleHeightPx: capsuleHeightPx(state),
                currentBottomPx: PLAYER_SUBTITLE_BOTTOM_PX,
            });
            expect(edges.top).toBe(PLAYER_SAFE_TOP_PX);
        }
    });
});
