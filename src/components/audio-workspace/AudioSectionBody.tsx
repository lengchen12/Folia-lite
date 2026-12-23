import React from 'react';
import { useAudioWorkspaceStore } from '../../stores/useAudioWorkspaceStore';
import ListeningSection from './sections/ListeningSection';
import LoudnessSection from './sections/LoudnessSection';
import RemixSection from './sections/RemixSection';
import FlowSection from './sections/FlowSection';
import InspectSection from './sections/InspectSection';
import OutputSection from './sections/OutputSection';
import BatchInstrumentalSection from './sections/BatchInstrumentalSection';

// src/components/audio-workspace/AudioSectionBody.tsx
// 只画当前分区。切分区时另一块直接不挂载——工作台里每一块都读自己的 store，
// 不挂载的那块不会订阅、不会跑计时器、不会画频谱。

const AudioSectionBody: React.FC = () => {
    const section = useAudioWorkspaceStore(state => state.section);
    const body = section === 'listening'
        ? <ListeningSection active />
        : section === 'loudness'
            ? <LoudnessSection />
            : section === 'remix'
                ? <RemixSection active />
                : section === 'flow'
                    ? <FlowSection active />
                    : section === 'inspect'
                        ? <InspectSection active />
                        : section === 'output'
                            ? <OutputSection active />
                            : <BatchInstrumentalSection />;

    return (
        <div
            data-audio-workspace-body={section}
            className="st-t-move min-h-0 flex-1 overflow-y-auto pt-3"
        >
            {body}
        </div>
    );
};

export default AudioSectionBody;
