import React from 'react';
import TranslationLibraryList from '../TranslationLibraryList';

// src/components/lyrics-workspace/sections/SelectSection.tsx
// 翻译工作台的第一步：先在曲库里挑一首。不跟着播放走，因为「翻译当前正在播放的那首」
// 本来就不是常见需求——待翻译的歌大多躺在曲库里等着被处理。筛选器在表头，点一行
// 就把这首歌交给后面几步。
const SelectSection: React.FC = () => (
    <div className="flex h-full min-h-0 flex-col" data-lyrics-select-section="">
        <TranslationLibraryList />
    </div>
);

export default SelectSection;
