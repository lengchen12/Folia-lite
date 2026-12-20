import React from 'react';
import { Palette } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { openEffectsPanel } from '../../../stores/useEffectsPanelStore';
import { Btn, Group, Hint, SectionTitle } from '../ui';

// src/components/lyrics-workspace/sections/StyleSection.tsx
// 「样式」：不在这里重做一套 18 宫格（拍板②只放跳转）。样式和歌词动画归「歌词可视化」面板，
// 这里给出入口并说明去哪儿改，避免出现第三份样式设置。
const StyleSection: React.FC = () => {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3" data-lyrics-workspace-style="">
            <SectionTitle>{t('lyricsWorkspace.styleTitle')}</SectionTitle>
            <Group>
                <div className="flex flex-wrap items-center gap-2">
                    <Btn tone="primary" testId="open-effects" onClick={() => openEffectsPanel()}>
                        <Palette size={14} strokeWidth={1.9} />
                        {t('lyricsWorkspace.styleOpen')}
                    </Btn>
                </div>
                <div className="mt-2">
                    <Hint>{t('lyricsWorkspace.styleHint')}</Hint>
                </div>
            </Group>
            <Hint>{t('lyricsWorkspace.styleWhere')}</Hint>
        </div>
    );
};

export default StyleSection;
