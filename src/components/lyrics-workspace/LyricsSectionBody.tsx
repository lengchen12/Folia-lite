import React from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isSectionInMode, useLyricsWorkspaceStore } from '../../stores/useLyricsWorkspaceStore';
import SelectSection from './sections/SelectSection';
import SourceSection from './sections/SourceSection';
import TranslationSourceSection from './sections/TranslationSourceSection';
import ContentSection from './sections/ContentSection';
import TimingSection from './sections/TimingSection';
import BatchSection from './sections/BatchSection';
import TestSection from './sections/TestSection';
import TranslationPreviewSection from './sections/TranslationPreviewSection';
import StyleSection from './sections/StyleSection';
import PipelineHeader, { nextStepOf } from './PipelineHeader';
import { Btn } from './ui';

// src/components/lyrics-workspace/LyricsSectionBody.tsx
// 只画当前分区。切分区时另一块直接不挂载——工作台里每一块都读自己的数据，
// 不挂载的那块不会订阅、不会跑计时器（批量处理是例外：它的运行状态活在服务层，
// 切走再回来还在跑，进度不丢）。
// 上面那行「目标歌 + 步骤条」不属于任何分区：它一直挂着，因为每一步都要知道自己在给哪首歌做。
// 下面那条「下一步」是流水线唯一的显式出口：每一步都画一个，写清下一步叫什么。
const LyricsSectionBody: React.FC = () => {
    const { t } = useTranslation();
    const mode = useLyricsWorkspaceStore(state => state.mode);
    const stored = useLyricsWorkspaceStore(state => state.section);
    const setSection = useLyricsWorkspaceStore(state => state.setSection);
    // 切模式时如果原来那一区不存在（比如翻译模式里没有时间轴），落到稿子那一区。
    const section = isSectionInMode(mode, stored) ? stored : 'content';
    const body = section === 'select'
        ? <SelectSection />
        : section === 'source'
            ? mode === 'translation'
                ? <TranslationSourceSection />
                : <SourceSection />
            : section === 'content'
                ? <ContentSection />
                : section === 'timing'
                    ? <TimingSection />
                    : section === 'batch'
                        ? <BatchSection />
                        : section === 'test'
                            ? mode === 'translation'
                                ? <TranslationPreviewSection />
                                : <TestSection />
                            : <StyleSection />;

    // 时间轴与测试页自己就是纵向滚动区（页面内的条固定、时间轴单独滚），外层再套一个
    // `overflow-y-auto` 会出现两根滚动条，所以这两种分区让外层只做裁剪。
    // 第 2 步是一对一对的歌词，也是自己的滚动区（左右共用一条轴），同样交给它自己滚。
    // 翻译模式的第 1 步同理：那张表要撑满面板剩余高度（用户 2026-12-11 指出表格下面留一大片空），
    // 所以由表格自己滚，外层只裁剪。
    const scrolls = section !== 'timing' && section !== 'test'
        && !(mode === 'translation' && (section === 'source' || section === 'select'));
    const next = nextStepOf(mode, section);

    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <PipelineHeader />
            <div
                data-lyrics-workspace-body={section}
                data-mode={mode}
                className={`min-h-0 flex-1 pl-1 pt-1 ${scrolls ? 'overflow-y-auto' : 'overflow-hidden'}`}
            >
                {body}
            </div>
            {next ? (
                <div className="flex shrink-0 items-center justify-end pt-2" data-lyrics-workspace-next="">
                    <Btn tone="primary" onClick={() => setSection(next.section)} testId={`pipeline-next-${next.section}`}>
                        {t('lyricsWorkspace.pipelineNextTo', { step: t(next.labelKey) })}
                        <ChevronRight className="h-3.5 w-3.5" />
                    </Btn>
                </div>
            ) : null}
        </div>
    );
};

export default LyricsSectionBody;
