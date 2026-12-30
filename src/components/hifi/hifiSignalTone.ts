import type { HifiSignalPath } from '../../types/hifi';
import type { SignalMarkAttachment, SignalMarkMode } from './hifiSignalMark';
import { isValuePreservingPath } from './hifiSignalText';

// src/components/hifi/hifiSignalTone.ts
// 牌子的专用色表与「判决 → 印记」映射。这套颜色只服务信号链路的读数，不跟随专辑封面的强调色走，
// 否则「金色 = 直连」会被封面颜色冲掉。色值取自 docs/plans/hifi-badge.md §八，日间主题另压深一档。

export type SignalTone = 'gold' | 'bronze' | 'green' | 'steel' | 'slate' | 'pale' | 'web' | 'purple';

type TonePair = { day: string; night: string };

export const SIGNAL_TONE_COLORS: Record<SignalTone, TonePair> = {
    gold: { night: '#c08a1e', day: '#6f4a08' },
    bronze: { night: '#d9b95f', day: '#8a6a12' },
    green: { night: '#79b98a', day: '#3f7a4f' },
    steel: { night: '#9db6c9', day: '#4a6473' },
    slate: { night: '#8f9fb5', day: '#4b5c72' },
    pale: { night: '#8a8c93', day: '#6b6d74' },
    web: { night: '#8ea6bb', day: '#3b6b8c' },
    purple: { night: '#a98bc9', day: '#6b4f8f' },
};

export const signalToneColor = (tone: SignalTone, isDaylight: boolean): string => (
    SIGNAL_TONE_COLORS[tone][isDaylight ? 'day' : 'night']
);

export type SignalMarkSpec = {
    tone: SignalTone;
    mode: SignalMarkMode;
    attachment?: SignalMarkAttachment;
};

const ATTACHMENT_VERDICTS: Record<string, SignalMarkAttachment> = {
    dop: 'dots',
    'rate-passthrough': 'dash',
    'shared-mixer': 'merge',
    unknown: 'question',
};

/**
 * HiFi 判决 → 印记。金色只给真正的直连（逐位、DoP），别的级别一律空心圆：
 * 速率直通是绿、被改过是钢蓝、混音是蓝灰、说不清是淡灰。
 */
/** 印记只看判决、与主题无关；第二个参数留着是为了调用方签名一致，未使用。 */
export const signalMarkForPath = (path: HifiSignalPath, _isDaylight?: boolean): SignalMarkSpec => {
    if (path.verdict === 'bit-perfect' || path.verdict === 'dop') {
        return {
            tone: 'gold',
            mode: 'solid',
            attachment: ATTACHMENT_VERDICTS[path.verdict],
        };
    }
    if (path.verdict === 'rate-passthrough') {
        return { tone: 'green', mode: 'ring', attachment: 'dash' };
    }
    if (path.verdict === 'native-processed') {
        return { tone: 'gold', mode: 'solid' };
    }
    if (path.verdict === 'converted') {
        return {
            tone: 'bronze',
            mode: 'ring',
            attachment: isValuePreservingPath(path) ? 'equals' : 'merge',
        };
    }
    if (path.verdict === 'shared-mixer') {
        return { tone: 'slate', mode: 'ring', attachment: 'merge' };
    }
    // unknown 与「恢复出来还没载入」都画虚线圆，后者更淡见 data-hifi-pending。
    return { tone: 'pale', mode: 'dashed', attachment: 'question' };
};

export const pendingMarkSpec = (): SignalMarkSpec => ({ tone: 'pale', mode: 'dashed' });

export const webMarkSpec = (transcoded: boolean): SignalMarkSpec => ({
    tone: 'web',
    mode: transcoded ? 'web-faint' : 'web',
});

export const externalMarkSpec = (): SignalMarkSpec => ({ tone: 'purple', mode: 'external' });
