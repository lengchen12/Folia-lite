import React from 'react';
import { SignalBadgeView } from '../../src/components/hifi/HifiBadge';
import type { ProbeDefinition } from './definition';

// dev/probes/hifiBadge.probe.tsx
// 播放胶囊行尾那枚「信号牌子」的全部形态：一枚胶囊，两行读数（速率 / 位深），右下角一枚分级记号
// （皇冠=直连金标、音柱=采样率直通、靶心=系统混音、循环=已转换、问号=未确认、屏幕=Web 引擎）。
// 这块牌子由 SignalBadgeView 画，和胶囊里那一份是同一份实现：在这里量宽度、看字形、比日夜两套颜色。
// 每个状态下面写的是它对应的真实结论，最后一组把它放回一条模拟胶囊里看比例。

type Spec = React.ComponentProps<typeof SignalBadgeView>['spec'];
type Tier = React.ComponentProps<typeof SignalBadgeView>['tier'];

const ROWS: Array<{ label: string; note: string; spec: Spec; tier: Tier; rate: string; depth: string }> = [
    { label: '直连', note: '独占输出、源采样率、绕过滤镜与软件音量', spec: { mode: 'solid', tone: 'gold' }, tier: 'premium', rate: '96k', depth: '24' },
    { label: '直连 · 44.1k', note: '同一级，只是速率不同', spec: { mode: 'solid', tone: 'gold' }, tier: 'premium', rate: '44k', depth: '16' },
    { label: '原生 DSD', note: 'DoP，右下角是皇冠，1 bit 写在第二行', spec: { mode: 'solid', attachment: 'dots', tone: 'gold' }, tier: 'premium', rate: 'D256', depth: '1bit' },
    { label: '原生独占 + EQ', note: '独占输出、均衡器在 mpv 内处理；金红皇冠左上角带 EQ', spec: { mode: 'solid', tone: 'gold' }, tier: 'equalized', rate: '96k', depth: '24' },
    { label: '采样率直通', note: '设备支持这个速率，但经过系统混音器；金色靠音柱记号与直连区分', spec: { mode: 'ring', attachment: 'dash', tone: 'green' }, tier: 'native', rate: '48k', depth: '24' },
    { label: '已转换 · 重采样', note: '44.1k 源送到 48k 设备，数值变了', spec: { mode: 'ring', attachment: 'slash', tone: 'steel' }, tier: 'converted', rate: '48k', depth: '32f' },
    { label: '已转换 · 数值不变', note: '只换表示（s32→float），一个数都没丢', spec: { mode: 'ring', attachment: 'equals', tone: 'steel' }, tier: 'converted', rate: '48k', depth: '32f' },
    { label: '已转换 · 位深变浅', note: '24bit 被降到 16bit', spec: { mode: 'ring', attachment: 'slash', tone: 'steel' }, tier: 'converted', rate: '48k', depth: '16' },
    { label: '系统混音', note: '被别的程序占用，汇入系统混音器', spec: { mode: 'ring', attachment: 'merge', tone: 'slate' }, tier: 'standard', rate: '48k', depth: '32f' },
    { label: '未确认', note: '拿不到端点信息（蓝牙 / 虚拟声卡），虚线胶囊 + 问号', spec: { mode: 'dashed', attachment: 'question', tone: 'pale' }, tier: 'unknown', rate: '—', depth: '—' },
    { label: '等待载入', note: '切歌后 mpv 还没报格式', spec: { mode: 'dashed', tone: 'pale' }, tier: 'unknown', rate: '—', depth: '—' },
    { label: 'Web 引擎', note: 'Chromium 解码 + Web Audio，唯一紫色的一套', spec: { mode: 'web', tone: 'web' }, tier: 'web', rate: '—', depth: '32f' },
    { label: 'Web · 转码副本', note: 'HiFi 回落到 Web 时由 FFmpeg 生成的副本（整枚褪色）', spec: { mode: 'web-faint', tone: 'web' }, tier: 'web', rate: '—', depth: '32f' },
    { label: '外部播放器', note: '声音不经过 Folia，参数不在我们手里；钢蓝 + 外链记号', spec: { mode: 'external', tone: 'purple' }, tier: 'external', rate: '—', depth: '—' },
];


const SHAPES: Array<{ title: string; note: string; rowHeight: number; scale: number; isCompact: boolean }> = [
    { title: '展开', note: '3 行网格，中间那行是进度 + 牌子', rowHeight: 72, scale: 1, isCompact: false },
    { title: '快捷', note: '同一枚胶囊多一行图标，牌子仍 1×', rowHeight: 104, scale: 1, isCompact: false },
    { title: '紧凑胶囊', note: '窄于 944px 时换成这套皮肤，牌子 0.85×', rowHeight: 56, scale: 0.85, isCompact: true },
    { title: '收起细条', note: '只有 32px 高的一条进度，牌子 0.72×', rowHeight: 32, scale: 0.72, isCompact: true },
];

const Section: React.FC<{ title: string; isDaylight: boolean }> = ({ title, isDaylight }) => (
    <div className={`rounded-2xl p-5 ${isDaylight ? 'bg-[#f4f2ee] text-zinc-900' : 'bg-[#111114] text-zinc-100'}`}>
        <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-bold">{title}</h2>
            <span className={`text-[11px] ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>牌子基准 92×30 · 四种形态按 scale 缩放</span>
        </div>
        <div className="flex flex-col gap-2.5">
            {ROWS.map(row => (
                <div key={row.label} className="flex items-center gap-4">
                    <div className="w-[9rem] shrink-0">
                        <div className="text-xs font-semibold">{row.label}</div>
                        <div className={`text-[10px] leading-tight ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>{row.note}</div>
                    </div>
                    <SignalBadgeView
                        spec={row.spec}
                        tier={row.tier}
                        rate={row.rate}
                        depth={row.depth}
                        text={row.label}
                        isDaylight={isDaylight}
                        interactive={false}
                    />
                </div>
            ))}
        </div>
        <div className="mt-6">
            <div className={`mb-2 text-[11px] ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>放回胶囊行尾（进度条 + 两种牌子）</div>
            <div className={`flex w-[32rem] flex-col gap-3 rounded-full px-3 py-2 ${isDaylight ? 'bg-white/70' : 'bg-white/5'}`}>
                {[ROWS[0], ROWS[10]].map(row => (
                    <div key={row.label} className="flex items-center gap-2">
                        <span className={`w-8 text-right text-[10px] tabular-nums ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>01:24</span>
                        <div className={`h-[3px] flex-1 rounded-full ${isDaylight ? 'bg-black/15' : 'bg-white/15'}`}>
                            <div className={`h-full w-1/3 rounded-full ${isDaylight ? 'bg-black/40' : 'bg-white/40'}`} />
                        </div>
                        <span className={`w-8 text-[10px] tabular-nums ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>03:49</span>
                        <SignalBadgeView spec={row.spec}
                            tier={row.tier} rate={row.rate} depth={row.depth} text={row.label} isDaylight={isDaylight} interactive={false} />
                    </div>
                ))}
            </div>
        </div>
        <div className="mt-6">
            <div className={`mb-2 text-[11px] ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>四种形态里的高度（scale 1 / 1 / 0.85 / 0.72）</div>
            <div className="flex flex-col gap-3">
                {SHAPES.map(shape => (
                    <div key={shape.title} className="flex items-center gap-4">
                        <div className="w-[9rem] shrink-0">
                            <div className="text-xs font-semibold">{shape.title}</div>
                            <div className={`text-[10px] leading-tight ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>{shape.note}</div>
                        </div>
                        <div
                            className={`flex items-center gap-2 overflow-hidden rounded-full px-3 ${isDaylight ? 'bg-white/70' : 'bg-white/5'}`}
                            style={{ height: shape.rowHeight, width: shape.isCompact ? 300 : 380 }}
                        >
                            <span className={`w-8 shrink-0 text-right text-[10px] tabular-nums ${isDaylight ? 'text-zinc-500' : 'text-zinc-500'}`}>01:24</span>
                            <div className={`h-[3px] flex-1 rounded-full ${isDaylight ? 'bg-black/15' : 'bg-white/15'}`}>
                                <div className={`h-full w-1/3 rounded-full ${isDaylight ? 'bg-black/40' : 'bg-white/40'}`} />
                            </div>
                            <SignalBadgeView
                                spec={ROWS[0].spec}
                                tier={ROWS[0].tier}
                                rate={ROWS[0].rate}
                                depth={ROWS[0].depth}
                                text={ROWS[0].label}
                                isDaylight={isDaylight}
                                interactive={false}
                                scale={shape.scale}
                            />
                        </div>
                    </div>
                ))}
            </div>
        </div>
    </div>
);

const HifiBadgeProbe: React.FC = () => (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-8 font-sans">
        <Section title="夜间" isDaylight={false} />
        <Section title="日间" isDaylight />
    </div>
);

const definition: ProbeDefinition = {
    id: 'hifiBadge',
    title: 'HiFi 信号牌子',
    description: '胶囊行尾那枚牌子的全部形态：印记分级、两格定长文本、日夜两套颜色，以及放回进度行的比例。',
    Component: HifiBadgeProbe,
};

export default definition;
