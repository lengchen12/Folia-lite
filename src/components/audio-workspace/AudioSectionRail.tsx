import React from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, ArrowLeftRight, Ear, ListMusic, SlidersHorizontal, Volume1, Volume2 } from 'lucide-react';
import {
    AUDIO_WORKSPACE_SECTIONS,
    useAudioWorkspaceStore,
    type AudioWorkspaceSection,
} from '../../stores/useAudioWorkspaceStore';

// src/components/audio-workspace/AudioSectionRail.tsx
// 工作台左侧的分区导航：七个分区各一行，图标 + 名字，当前分区高亮。
// 只是导航——所有读写都在分区自己身上，rail 不碰任何 store。

const SECTION_ICONS: Record<AudioWorkspaceSection, typeof Ear> = {
    listening: Ear,
    loudness: Volume1,
    remix: SlidersHorizontal,
    flow: ArrowLeftRight,
    inspect: Activity,
    output: Volume2,
    batch: ListMusic,
};

const SECTION_LABEL_KEYS: Record<AudioWorkspaceSection, string> = {
    listening: 'audioWorkspace.sectionsListening',
    loudness: 'audioWorkspace.sectionsLoudness',
    remix: 'audioWorkspace.sectionsRemix',
    flow: 'audioWorkspace.sectionsFlow',
    inspect: 'audioWorkspace.sectionsInspect',
    output: 'audioWorkspace.sectionsOutput',
    batch: 'audioWorkspace.sectionsBatch',
};

const AudioSectionRail: React.FC = () => {
    const { t } = useTranslation();
    const section = useAudioWorkspaceStore(state => state.section);
    const setSection = useAudioWorkspaceStore(state => state.setSection);

    return (
        <nav
            aria-label={t('audioWorkspace.railLabel')}
            className="flex w-[9.5rem] shrink-0 flex-col gap-1 pr-3"
        >
            {AUDIO_WORKSPACE_SECTIONS.map(id => {
                const Icon = SECTION_ICONS[id];
                const active = id === section;
                return (
                    <button
                        key={id}
                        type="button"
                        data-audio-workspace-section={id}
                        data-active={active ? '' : undefined}
                        aria-current={active ? 'true' : undefined}
                        onClick={() => setSection(id)}
                        className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] leading-[18px] transition-colors ${
                            active
                                ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                : 'text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]'
                        }`}
                    >
                        <Icon size={15} strokeWidth={1.9} className="shrink-0" />
                        <span className="truncate">{t(SECTION_LABEL_KEYS[id])}</span>
                    </button>
                );
            })}
        </nav>
    );
};

export default AudioSectionRail;
