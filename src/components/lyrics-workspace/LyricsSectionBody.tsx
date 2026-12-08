import React from 'react';
import { useLyricsWorkspaceStore } from '../../stores/useLyricsWorkspaceStore';
import SourceSection from './sections/SourceSection';
import ContentSection from './sections/ContentSection';
import TimingSection from './sections/TimingSection';
import TestSection from './sections/TestSection';
import StyleSection from './sections/StyleSection';
import BatchSection from './sections/BatchSection';
import PipelineHeader from './PipelineHeader';

// src/components/lyrics-workspace/LyricsSectionBody.tsx
// 只画当前分区。切分区时另一块直接不挂载——工作台里每一块都读自己的数据，
// 不挂载的那块不会订阅、不会跑计时器（批量处理是例外：它的运行状态活在服务层，
// 切走再回来还在跑，进度不丢）。
// 上面那行「目标歌 + 步骤条」不属于任何分区：它一直挂着，因为每一步都要知道自己在给哪首歌做。
const LyricsSectionBody: React.FC = () => {
    const section = useLyricsWorkspaceStore(state => state.section);
    const body = section === 'source'
        ? <SourceSection />
        : section === 'content'
            ? <ContentSection />
            : section === 'timing'
                ? <TimingSection />
                : section === 'test'
                    ? <TestSection />
                    : section === 'batch'
                        ? <BatchSection />
                        : <StyleSection />;

    // 时间轴与测试页自己就是纵向滚动区（页面内的条固定、时间轴单独滚），外层再套一个
    // `overflow-y-auto` 会出现两根滚动条，所以这两种分区让外层只做裁剪。
    const scrolls = section !== 'timing' && section !== 'test';

    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <PipelineHeader />
            <div
                data-lyrics-workspace-body={section}
                className={`min-h-0 flex-1 pl-1 pt-1 ${scrolls ? 'overflow-y-auto' : 'overflow-hidden'}`}
            >
                {body}
            </div>
        </div>
    );
};

export default LyricsSectionBody;
