import React from 'react';
import { useTranslation } from 'react-i18next';

// src/components/lyrics-workspace/MachineBadge.tsx
// 「机器识别」角标：歌词是听写/对齐生成的，不是用户自己写的。拍板④要求它可见，
// 所以播放面板、工作台、歌曲信息页都用同一个角标，不各写一套文案。
const MachineBadge: React.FC<{ testId?: string }> = ({ testId }) => {
    const { t } = useTranslation();
    return (
        <span
            data-machine-lyrics=""
            data-testid={testId}
            className="inline-flex shrink-0 items-center rounded-full border border-[color:var(--st-line)] px-1.5 py-[1px] text-[10px] leading-[14px] font-medium text-[color:var(--st-t3)]"
        >
            {t('lyricsWorkspace.machineBadge')}
        </span>
    );
};

export default MachineBadge;
