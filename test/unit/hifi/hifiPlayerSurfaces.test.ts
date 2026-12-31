// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stores read localStorage at import time; see foliumUiRegistries.test.ts.
const storage = vi.hoisted(() => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => { items.set(key, String(value)); },
            removeItem: (key: string) => { items.delete(key); },
            clear: () => items.clear(),
            key: (index: number) => Array.from(items.keys())[index] ?? null,
            get length() { return items.size; },
        },
    });
    return items;
});

// The sheet is drawn in a layer of the app shell; here it is its title, header actions, content and note, in place, while open.
vi.mock('@/components/shared/Sheet', () => ({
    default: ({ isOpen, title, headerActions, children, footerNote }: {
        isOpen: boolean;
        title: string;
        headerActions?: React.ReactNode;
        children?: React.ReactNode;
        footerNote?: React.ReactNode;
    }) => (isOpen ? React.createElement('div', { role: 'dialog', 'aria-label': title }, headerActions, children, footerNote) : null),
}));

import i18n from '@/i18n/config';
import type { HifiEngineState, HifiMpvAudioParams, HifiSourceSpec } from '@/types/hifi';
import type { HifiLoadState } from '@/services/hifi/hifiTrackStore';
import HifiBadge, { HifiProgressRow } from '@/components/hifi/HifiBadge';
import HifiSignalPathPanel from '@/components/hifi/HifiSignalPathPanel';
import { closeHifiSignalPath, openHifiSignalPath, useHifiPanelStore } from '@/components/hifi/hifiPanelStore';
import AudioEqualizerDialog from '@/components/panelTab/AudioEqualizerDialog';
import ReplayGainControl from '@/components/panelTab/ReplayGainControl';
import SoundTiles from '@/components/panelTab/controls/SoundTiles';
import { PanelSlider } from '@/components/panelTab/controls/PanelSlider';
import { useHifiEngineStore } from '@/services/hifi/hifiEngineStore';
import { useHifiTrackStore } from '@/services/hifi/hifiTrackStore';
import { useAudioSettingsStore } from '@/stores/useAudioSettingsStore';
import { useHifiSettingsStore } from '@/stores/useHifiSettingsStore';
import { setPlaybackRoute } from '@/stores/usePlaybackStore';
import { resolveAudioEqualizerSettings } from '@/utils/audioEqualizer';

// test/unit/hifi/hifiPlayerSurfaces.test.ts
// The player surfaces on the HiFi route, drawn in jsdom with the real stores: the badge (and the progress row
// it shares with the bar) and the sheet it opens, the controls tab tiles, the slider's out-of-reach
// state, the audio effects window and the ReplayGain row. On the web route every one of them
// looks as it did before HiFi.

const params = (format: string, samplerate: number): HifiMpvAudioParams => ({ format, samplerate, channelCount: 2, channels: 'stereo' });

const spec: HifiSourceSpec = {
    origin: 'local',
    codec: 'FLAC',
    container: 'FLAC',
    bitDepth: 24,
    sampleRate: 96000,
    channels: 2,
    lossless: true,
    isDsd: false,
    dsdRate: null,
    bitrate: null,
};

const engineState = (trackKey: string): HifiEngineState => ({
    status: 'playing',
    processRunning: true,
    trackKey,
    songKey: 'local:1',
    sourceKind: 'local',
    localSourceKey: 'source-1',
    durationSec: 200,
    positionSec: 12,
    paused: false,
    loopFile: false,
    audioParams: params('s32', 96000),
    audioOutParams: params('s32', 96000),
    currentAo: 'wasapi',
    audioDevice: 'wasapi/{d10}',
    exclusive: true,
    spdif: null,
    nativeProcessing: { audioGain: false, equalizer: false, effects: false },
    appliedAf: '',
    volume: 100,
    track: { codec: 'flac', codecDesc: null, decoder: 'flac', demuxSamplerate: 96000, demuxChannelCount: 2, demuxBitrate: null, formatName: 'flac' },
    next: null,
    errorCode: null,
    circuitOpen: false,
    seq: 3,
});

/** The song mpv plays: the track store's current entry and the engine state for the same trackKey. */
const playOnHifi = (engineTrackKey = 'local:1#a', loadState: HifiLoadState = 'ready') => {
    act(() => {
        useHifiTrackStore.setState({
            current: {
                trackKey: 'local:1#a',
                songKey: 'local:1',
                origin: 'local',
                song: { id: 1, name: 'Track One', artists: [], album: { id: 1, name: 'Album' }, durationMs: 200000 } as never,
                localSourceKey: 'source-1',
                sourceChannels: 2,
                stillWanted: () => true,
            },
            loadState,
            loadError: null,
            sourceSpec: spec,
        });
        useHifiEngineStore.setState({ engine: engineState(engineTrackKey) });
        setPlaybackRoute('hifi');
    });
};

const initialAudio = useAudioSettingsStore.getState();
const initialHifiSettings = useHifiSettingsStore.getState();

describe('the HiFi player surfaces', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (element: React.ReactElement) => {
        act(() => root.render(element));
    };
    const press = (element: Element) => act(() => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const sliders = () => Array.from(place.querySelectorAll<HTMLElement>('[role="slider"]'));

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('en');
        storage.clear();
        useAudioSettingsStore.setState(initialAudio, true);
        useHifiSettingsStore.setState(initialHifiSettings, true);
        useHifiTrackStore.setState({ current: null, loadState: 'idle', loadError: null, sourceSpec: null });
        useHifiEngineStore.setState({ engine: null });
        setPlaybackRoute('web');
        closeHifiSignalPath();
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        setPlaybackRoute('web');
        delete (window as { electron?: unknown }).electron;
    });

    describe('the badge', () => {
        it('draws the Chromium mark on the web route instead of a HiFi verdict', () => {
            draw(React.createElement(HifiBadge));
            const badge = place.querySelector('button')!;
            // 2026-11-19：牌子统一了，Web 引擎不再"没有牌子"，而是换成一枚 Chromium 三轮辐。
            expect(badge.getAttribute('data-hifi-tone')).toBe('web');
            expect(badge.querySelector('svg')!.getAttribute('data-signal-mode')).toBe('web');
            expect(badge.getAttribute('data-hifi-rate')).toBe('—');
            expect(badge.getAttribute('aria-label')).toContain(i18n.t('hifi.player.badgeWeb'));
            // 紫色的 Web 档不写 HiFi：四个字母换成 WEB，其余（读数、记号）照旧。
            expect(badge.getAttribute('data-hifi-tier')).toBe('web');
            const wordmark = badge.querySelector('svg [data-wordmark]')!;
            expect(wordmark.textContent).toBe('WEB');
        });

        it('writes OUT on the external route, so the three engines never share a wordmark', () => {
            act(() => setPlaybackRoute('external'));
            draw(React.createElement(HifiBadge));
            const badge = place.querySelector('button')!;
            expect(badge.getAttribute('data-hifi-tier')).toBe('external');
            expect(badge.querySelector('svg [data-wordmark]')!.textContent).toBe('OUT');
        });

        it('opens the signal path without the click reaching the capsule', () => {
            playOnHifi();
            const capsuleClick = vi.fn();
            draw(React.createElement('div', { onClick: capsuleClick }, React.createElement(HifiBadge)));
            const badge = place.querySelector('button')!;
            expect(badge.getAttribute('aria-haspopup')).toBe('dialog');
            // Rate from the output, bit depth from the file (mpv decodes this 24-bit FLAC as s32).
            expect(badge.getAttribute('data-hifi-rate')).toBe('96k');
            expect(badge.getAttribute('data-hifi-depth')).toBe('24');
            const text = i18n.t('hifi.player.badgeWithFormat', {
                verdict: i18n.t('hifi.signal.verdictShort.bitPerfect'),
                format: `${i18n.t('hifi.signal.sampleRate', { value: '96' })} / ${i18n.t('hifi.signal.bitDepth', { bits: 24 })}`,
            });
            expect(badge.getAttribute('aria-label')).toBe(i18n.t('hifi.player.badgeAria', { badge: text }));
            // The badge carries the short token; the full sentence lives in the title.
            expect(badge.getAttribute('title')).toBe(text);
            expect(badge.getAttribute('data-hifi-rate')).toBe('96k');
            expect(badge.getAttribute('data-hifi-depth')).toBe('24');
            expect(badge.getAttribute('data-hifi-verdict')).toBe('bit-perfect');
            press(badge);
            expect(useHifiPanelStore.getState().isSignalPathOpen).toBe(true);
            expect(capsuleClick).not.toHaveBeenCalled();
        });

        it('puts each verdict on its own tier, so the row reads the chain at a glance', () => {
            playOnHifi();
            draw(React.createElement(HifiBadge));
            const badge = place.querySelector('button')!;
            // 最高等级（原生直通 / 原生 DSD）：premium 金红皇冠。
            expect(badge.getAttribute('data-hifi-tier')).toBe('premium');
            // 途中经过转换：converted 钢蓝循环记号。
            act(() => {
                useHifiEngineStore.setState({ engine: { ...engineState('local:1#a'), audioOutParams: params('float', 96000) } });
            });
            expect(badge.getAttribute('data-hifi-verdict')).toBe('converted');
            expect(badge.getAttribute('data-hifi-tier')).toBe('converted');
            // 等级只跟判定走：记号（音柱 / 靶心 / 循环 / 问号 / 屏幕 / 皇冠）由 tier 决定。
            expect(badge.querySelector('svg')!.getAttribute('data-hifi-ornament')).toBe('converted');
        });

        it('gives native processing with the equalizer the gold crown with its own EQ mark', () => {
            act(() => useAudioSettingsStore.setState({
                audioEqualizerSettings: resolveAudioEqualizerSettings({ enabled: true, gains: [3, 2, 1, 0, 0, 0, 0, 0, 0, 0] }),
                audioEqualizerModCurve: null,
                audioEqualizerModCurveSuspended: false,
            }));
            playOnHifi();
            act(() => {
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({
                    engine: { ...engine, nativeProcessing: { audioGain: false, equalizer: true, effects: false }, appliedAf: 'lavfi=[equalizer=f=31:t=q:w=1.4:g=3]' },
                });
            });
            draw(React.createElement(HifiBadge));
            const badge = place.querySelector('button')!;
            expect(badge.getAttribute('data-hifi-verdict')).toBe('native-processed');
            expect(badge.getAttribute('data-hifi-tier')).toBe('equalized');
            expect(badge.getAttribute('data-hifi-tone')).toBe('gold');
            expect(badge.querySelector('svg')!.getAttribute('data-hifi-ornament')).toBe('equalized');
        });

        it('shows a note, not a warning, when the only change keeps every value, and the same in the sheet', () => {
            playOnHifi();
            const withOutput = (format: string) => act(() => {
                useHifiEngineStore.setState({ engine: { ...engineState('local:1#a'), audioOutParams: params(format, 96000) } });
            });
            // The 24-bit FLAC decoded as s32 goes out as float: every value kept, still "converted".
            withOutput('float');
            draw(React.createElement(React.Fragment, null, React.createElement(HifiBadge), React.createElement(HifiSignalPathPanel)));
            const badge = place.querySelector('button')!;
            expect(badge.getAttribute('data-hifi-verdict')).toBe('converted');
            // Converted takes the depth from the output, so the float stream reads as 32f.
            expect(badge.getAttribute('data-hifi-rate')).toBe('96k');
            expect(badge.getAttribute('data-hifi-depth')).toBe('32f');
            expect(badge.querySelector('svg')!.getAttribute('data-signal-attachment')).toBe('equals');
            expect(badge.getAttribute('data-hifi-tone')).toBe('bronze');
            act(() => openHifiSignalPath());
            const status = document.querySelector('[role="status"]')!;
            expect(status.textContent).toBe(i18n.t('hifi.signal.verdict.converted'));
            expect(status.closest('section')!.querySelector('svg')!.getAttribute('class')).toContain('lucide-badge-info');
            act(() => closeHifiSignalPath());

            // Narrowed to 16 bit: precision lost, the warning stays.
            withOutput('s16');
            expect(badge.querySelector('svg')!.getAttribute('data-signal-attachment')).toBe('merge');
            expect(badge.getAttribute('data-hifi-tone')).toBe('bronze');
        });

        it('stays out of reach while the controls are', () => {
            playOnHifi();
            draw(React.createElement(HifiBadge, { disabled: true }));
            press(place.querySelector('button')!);
            expect(useHifiPanelStore.getState().isSignalPathOpen).toBe(false);
        });

        it('keeps one height and one ornament slot, so a change of state never nudges the row', () => {
            playOnHifi();
            draw(React.createElement(HifiBadge));
            const badge = place.querySelector('button')!;
            // 整块牌子的图形都在一枚 SVG 里：HiFi 字标、两行读数、记号同处一个设计空间，
            // 定宽 84×27，四种形态靠 scale 等比缩放；状态切换时宽度与高度都不会跳。
            const art = badge.querySelector('svg')!;
            expect(Array.from(art.querySelectorAll('text')).map(node => node.textContent)).toEqual(['HiFi', '96k', '24']);
            expect(art.getAttribute('viewBox')).toBe('0 0 84 27');
            expect(badge.style.width).toBe('84px');
            expect(badge.style.height).toBe('27px');
            expect(badge.style.borderRadius).toBe('13.5px');
            expect(badge.className.split(' ')).toContain('shrink-0');
        });

        it('keeps the progress bar at a usable width in the row it shares with the badge', () => {
            playOnHifi();
            draw(React.createElement(HifiProgressRow, { className: 'col-span-3 w-full px-2', children: React.createElement('div', { 'data-bar': '' }) }));
            const row = place.firstElementChild as HTMLElement;
            expect(row.className.split(' ')).toEqual(expect.arrayContaining(['col-span-3', 'w-full', 'px-2', 'flex']));
            const bar = place.querySelector('[data-bar]')!.parentElement!;
            // 10rem: both time labels (88 px) and at least 72 px of bar.
            expect(bar.className.split(' ')).toEqual(expect.arrayContaining(['min-w-40', 'flex-1']));
            expect(row.querySelector('button')).not.toBeNull();
        });

        it('says only HiFi for a restored track mpv has not loaded yet, even beside an engine state with its key', () => {
            playOnHifi('local:1#a', 'deferred');
            draw(React.createElement(HifiBadge));
            const badge = place.querySelector('button')!;
            expect(badge.getAttribute('aria-label')).toBe(i18n.t('hifi.player.badgeAria', { badge: i18n.t('hifi.player.badgeChip') }));
            expect(badge.getAttribute('data-hifi-pending')).toBe('');
            expect(badge.getAttribute('data-hifi-rate')).toBe('—');
            expect(badge.getAttribute('data-hifi-depth')).toBe('—');
            // 虚线圆 + 问号：表示"还没量出来"，不是"出了问题"。
            const mark = badge.querySelector('svg')!;
            expect(mark.getAttribute('data-signal-mode')).toBe('dashed');
            expect(mark.getAttribute('data-signal-attachment')).toBeNull();
        });
    });

    describe('the signal path sheet', () => {
        it('lists the five stages and switches to Web Audio when the playback route changes', () => {
            playOnHifi();
            openHifiSignalPath();
            draw(React.createElement(HifiSignalPathPanel));
            const dialog = place.querySelector('[role="dialog"]')!;
            expect(dialog.getAttribute('aria-label')).toBe(i18n.t('hifi.signal.title'));
            expect(dialog.querySelector('[role="status"]')!.textContent).toBe(i18n.t('hifi.signal.verdict.bitPerfect'));
            expect(dialog.querySelectorAll('ol > li')).toHaveLength(5);
            expect(dialog.textContent).toContain(i18n.t('hifi.signal.bypassedNote'));

            act(() => setPlaybackRoute('web'));
            expect(useHifiPanelStore.getState().isSignalPathOpen).toBe(true);
            expect(place.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(i18n.t('hifi.web.title'));
            expect(place.querySelector('[role="status"]')?.textContent).toBe(i18n.t('hifi.route.webEngine'));
            expect(place.querySelector('ol')).toBeNull();
        });

        it('does not compare against the engine state of another track', () => {
            playOnHifi('local:0#old');
            openHifiSignalPath();
            draw(React.createElement(HifiSignalPathPanel));
            expect(place.querySelector('[role="status"]')!.textContent).toBe(i18n.t('hifi.signal.verdict.unknown'));
        });

        it('says a restored track is checked once it plays', () => {
            playOnHifi('local:1#a', 'deferred');
            openHifiSignalPath();
            draw(React.createElement(HifiSignalPathPanel));
            expect(place.querySelector('[role="status"]')!.textContent).toBe(i18n.t('hifi.signal.verdict.unknown'));
            expect(place.textContent).toContain(i18n.t('hifi.signal.verdictDesc.notLoaded'));
        });

    });

    describe('the controls tab', () => {
        const tiles = () => React.createElement(SoundTiles);

        it('keeps the automix, effects and karaoke tiles on the web route', () => {
            draw(tiles());
            expect(place.querySelectorAll('button')).toHaveLength(3);
        });

        it('puts one signal path tile over three columns in place of automix, effects and karaoke on HiFi', () => {
            playOnHifi();
            draw(tiles());
            const buttons = place.querySelectorAll('button');
            expect(buttons).toHaveLength(1);
            expect(place.querySelector('[data-ponder="audio-equalizer"]')).toBeNull();
            expect(buttons[0].closest('.col-span-3')).not.toBeNull();
            // Lit: the path is bit-perfect.
            expect(buttons[0].className).toContain('bg-[var(--st-raise)]');
            press(buttons[0]);
            expect(useHifiPanelStore.getState().isSignalPathOpen).toBe(true);
        });
    });

    describe('the slider out of reach', () => {
        it('moves for no key and no press, and commits nothing', () => {
            const onPreview = vi.fn();
            const onCommit = vi.fn();
            draw(React.createElement(PanelSlider, { value: 0.5, onPreview, onCommit, label: 'Volume', valueText: '50%', disabled: true }));
            const slider = sliders()[0];
            expect(slider.className).toContain('opacity-40');
            act(() => {
                slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
                slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp', bubbles: true }));
                // jsdom has no PointerEvent; React takes a mouse event of that type all the same.
                slider.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true }));
                slider.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            });
            expect(onPreview).not.toHaveBeenCalled();
            expect(onCommit).not.toHaveBeenCalled();
        });

        it('still moves for a key when in reach', () => {
            const onPreview = vi.fn();
            draw(React.createElement(PanelSlider, { value: 0.5, onPreview, onCommit: vi.fn(), label: 'Volume', valueText: '50%' }));
            act(() => {
                sliders()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
            });
            expect(onPreview).toHaveBeenCalledWith(0.55);
        });
    });

    describe('the audio effects window', () => {
        beforeEach(() => {
            useAudioSettingsStore.getState().openAudioEqualizer();
        });

        it('says it is bypassed on HiFi, keeps the equalizer switch, presets and supported effects in reach and Web-only effects out of reach', () => {
            playOnHifi();
            draw(React.createElement(AudioEqualizerDialog, { isDaylight: false }));
            expect(place.querySelector('[role="note"]')!.textContent).toContain(i18n.t('hifi.player.bypassNoticeTitle'));
            expect((place.querySelector('[role="switch"]') as HTMLButtonElement).disabled).toBe(false);
            const inReach = sliders().filter(slider => slider.closest('[inert]') === null);
            const outOfReach = sliders().filter(slider => slider.closest('[inert]') !== null);
            // Ten equalizer bands and the four native HiFi effects (highpass, lowpass, width, punch);
            // the other five effect controls stay Web-only.
            expect(inReach.length).toBe(14);
            expect(outOfReach.length).toBe(5);
            const preset = Array.from(place.querySelectorAll('button')).find(button => button.textContent === i18n.t('ui.equalizerPreset.lofi'));
            expect(preset?.closest('[inert]')).toBeNull();
            expect((preset as HTMLButtonElement).disabled).toBe(false);
            expect(Array.from(place.querySelectorAll('button')).some(button => button.textContent === i18n.t('ui.equalizerPreset.flat'))).toBe(false);
        });

        it('leaves width out of reach until a stereo source channel count is known', () => {
            playOnHifi();
            act(() => {
                useHifiTrackStore.setState(state => ({
                    current: state.current ? { ...state.current, sourceChannels: null } : null,
                }));
            });
            draw(React.createElement(AudioEqualizerDialog, { isDaylight: false }));
            const widthSlider = sliders().find(slider => slider.getAttribute('aria-label') === i18n.t('ui.equalizerEffect.width'));
            expect(widthSlider).toBeDefined();
            expect(widthSlider!.closest('[inert]')).not.toBeNull();
        });

        it('uses the active notice when the heard equalizer curve actually boosts or cuts a band', () => {
            act(() => {
                useAudioSettingsStore.setState(state => ({
                    audioEqualizerSettings: {
                        ...state.audioEqualizerSettings,
                        enabled: true,
                        gains: state.audioEqualizerSettings.gains.map((gain, index) => (index === 0 ? 3 : gain)),
                    },
                }));
            });
            playOnHifi();
            act(() => {
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({
                    engine: { ...engine, nativeProcessing: { audioGain: false, equalizer: true, effects: false }, appliedAf: 'lavfi=[equalizer=f=31:t=q:w=1.4:g=3]' },
                });
            });
            draw(React.createElement(AudioEqualizerDialog, { isDaylight: false }));
            expect(place.querySelector('[role="note"]')!.textContent).toContain(i18n.t('hifi.player.bypassNoticeTitleList', {
                items: i18n.t('hifi.player.bypassNoticeItemEqualizer'),
            }));
            expect(place.querySelector('[role="note"]')!.textContent).toContain(i18n.t('hifi.player.bypassNoticeBodyEqualizer'));
            expect(place.querySelector('[role="note"]')!.textContent).not.toContain(i18n.t('hifi.player.bypassNoticeTitle'));
        });

        it('names only the native stages that are actually processing', () => {
            playOnHifi();
            act(() => {
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({
                    engine: { ...engine, nativeProcessing: { audioGain: true, equalizer: false, effects: true }, appliedAf: 'lavfi=[volume=0.5]' },
                });
            });
            draw(React.createElement(AudioEqualizerDialog, { isDaylight: false }));
            const note = place.querySelector('[role="note"]')!.textContent ?? '';
            expect(note).toContain(i18n.t('hifi.player.bypassNoticeTitleList', {
                items: [
                    i18n.t('hifi.player.bypassNoticeItemAudioGain'),
                    i18n.t('hifi.player.bypassNoticeItemEffects'),
                ].join(i18n.t('hifi.player.bypassNoticeListSeparator')),
            }));
            expect(note).toContain(i18n.t('hifi.player.bypassNoticeBodyEffects'));
            expect(note).not.toContain(i18n.t('hifi.player.bypassNoticeItemEqualizer'));
            expect(note).not.toContain(i18n.t('hifi.player.bypassNoticeBodyEqualizer'));
        });

        it('does not claim the equalizer is active when only effects run', () => {
            playOnHifi();
            act(() => {
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({
                    engine: { ...engine, nativeProcessing: { audioGain: false, equalizer: false, effects: true }, appliedAf: 'lavfi=[stereotools=width=1.2]' },
                });
            });
            draw(React.createElement(AudioEqualizerDialog, { isDaylight: false }));
            const note = place.querySelector('[role="note"]')!.textContent ?? '';
            expect(note).toContain(i18n.t('hifi.player.bypassNoticeTitleList', {
                items: i18n.t('hifi.player.bypassNoticeItemEffects'),
            }));
            expect(note).not.toContain(i18n.t('hifi.player.bypassNoticeItemEqualizer'));
        });

        it('does not claim the equalizer is active on a DoP DSD track, where mpv clears af', () => {
            playOnHifi();
            act(() => {
                useAudioSettingsStore.setState(state => ({
                    audioEqualizerSettings: {
                        ...state.audioEqualizerSettings,
                        enabled: true,
                        gains: state.audioEqualizerSettings.gains.map((gain, index) => (index === 0 ? 3 : gain)),
                    },
                }));
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({
                    engine: {
                        ...engine,
                        spdif: 'dsd',
                        audioParams: params('s32', 176400),
                        audioOutParams: params('s32', 176400),
                    },
                });
                useHifiTrackStore.setState({ sourceSpec: { ...spec, isDsd: true, bitDepth: 1, dsdRate: 2822400 } });
            });
            draw(React.createElement(AudioEqualizerDialog, { isDaylight: false }));
            const note = place.querySelector('[role="note"]')!.textContent;
            expect(note).toContain(i18n.t('hifi.player.bypassNoticeTitle'));
            expect(note).not.toContain(i18n.t('hifi.player.bypassNoticeTitleList', {
                items: i18n.t('hifi.player.bypassNoticeItemEqualizer'),
            }));
        });

        it('has no notice and nothing out of reach on the web route', () => {
            draw(React.createElement(AudioEqualizerDialog, { isDaylight: false }));
            expect(place.querySelector('[role="note"]')).toBeNull();
            expect((place.querySelector('[role="switch"]') as HTMLButtonElement).disabled).toBe(false);
            expect(place.querySelector('[inert]')).toBeNull();
        });
    });

    describe('the ReplayGain row', () => {
        const row = (
            values: { trackGain?: number; albumGain?: number } = { trackGain: -6.2 },
            mode: 'off' | 'auto' | 'track' | 'album' = 'track',
        ) => React.createElement(ReplayGainControl, { values, mode, onChangeMode: vi.fn() });

        it('shows the fixed gain applied by HiFi, beside the measured gain', () => {
            playOnHifi();
            act(() => {
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({ engine: { ...engine, audioGainDb: -6.2 } });
            });
            draw(row());
            expect(place.textContent).toContain(`${i18n.t('hifi.player.audioGainApplied', { gain: '-6.2 dB' })} · ${i18n.t('localMusic.replayGainTrack')} -6.2 dB`);
        });

        it('shows pending until the engine reports a gain for the play', () => {
            playOnHifi();
            act(() => {
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({ engine: { ...engine, trackKey: 'local:2#other' } });
            });
            draw(row());
            expect(place.textContent).toContain(i18n.t('hifi.player.audioGainPending'));
            expect(place.textContent).not.toContain(i18n.t('hifi.player.audioGainApplied', { gain: '-6.2 dB' }));
        });

        it('shows the applied 0.0 dB when the song has no ReplayGain tags', () => {
            playOnHifi();
            draw(row({}, 'auto'));
            expect(place.textContent).toContain(i18n.t('hifi.player.audioGainApplied', { gain: '0.0 dB' }));
            expect(place.textContent).not.toContain(i18n.t('hifi.player.audioGainPending'));
        });

        it('shows unavailable for a fixed mode without tags once the engine reports', () => {
            playOnHifi();
            draw(row({}, 'track'));
            expect(place.textContent).toContain(i18n.t('localMusic.replayGainUnavailable'));
            expect(place.textContent).not.toContain(i18n.t('hifi.player.audioGainPending'));
        });

        it('shows off without waiting for the engine', () => {
            playOnHifi();
            draw(row({ trackGain: -6.2 }, 'off'));
            expect(place.textContent).toContain(i18n.t('hifi.player.audioGainOff'));
            expect(place.textContent).not.toContain(i18n.t('hifi.player.audioGainPending'));
        });

        it('says fixed gain is bypassed in DoP instead of applied or pending', () => {
            playOnHifi();
            act(() => {
                useHifiSettingsStore.setState({ dsdMode: 'dop' });
                useHifiTrackStore.setState({ sourceSpec: { ...spec, isDsd: true, bitDepth: 1, dsdRate: 2822400 } });
                const engine = useHifiEngineStore.getState().engine!;
                useHifiEngineStore.setState({
                    engine: {
                        ...engine,
                        spdif: 'dsd',
                        audioParams: params('s32', 176400),
                        audioOutParams: params('s32', 176400),
                        audioGainDb: -6.2,
                    },
                });
            });
            draw(row());
            expect(place.textContent).toContain(i18n.t('hifi.player.audioGainBypassedDop'));
            expect(place.textContent).not.toContain(i18n.t('hifi.player.audioGainApplied', { gain: '-6.2 dB' }));
        });

        it('shows only the measured gain on the web route', () => {
            draw(row());
            expect(place.textContent).not.toContain(i18n.t('hifi.player.audioGainApplied', { gain: '-6.2 dB' }));
        });
    });
});
