import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FloatingPanelFrame } from '../../../floating-base/FloatingPanelFrame';
import { closeSearchBox, useSearchBoxStore } from '../../../../stores/useSearchBoxStore';
import type { SearchRouteInput } from '../../../../library/search/searchRoute';
import './searchBox.css';

// src/components/app/overlays/search-box/SearchBox.tsx
//
// 双击 Ctrl 呼出的搜索框：只负责「收一个词」，回车交给宿主的 navigateToSearch，
// 于是结果落在首页的搜索态（墙上那张结果视图），和从命令面板搜索走的是同一条路。
//
// 容器用 floating-base 的基类：居中、幕布、玻璃、Esc 关闭、点幕布关闭都由它提供，
// 这里只有一行输入与一行提示。
type Props = {
    isDaylight: boolean;
    /** 提交一次搜索；由 App 注入 `navigateToSearch`。 */
    onSearch: (input: SearchRouteInput) => void;
};

export const SearchBox: React.FC<Props> = ({ isDaylight, onSearch }) => {
    const { t } = useTranslation();
    const open = useSearchBoxStore(state => state.open);
    const [query, setQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);

    // 每次打开都从空开始：上一次的词留着，下次呼出会让人以为已经输入过。
    useEffect(() => {
        if (!open) {
            setQuery('');
            return;
        }
        const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
        return () => window.clearTimeout(timer);
    }, [open]);

    const submit = useCallback(() => {
        const trimmed = query.trim();
        if (!trimmed) {
            return;
        }
        onSearch({ query: trimmed, mode: 'track' });
        closeSearchBox();
    }, [onSearch, query]);

    const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
        }
    }, [submit]);

    return (
        <FloatingPanelFrame
            id="search"
            open={open}
            onClose={closeSearchBox}
            isDaylight={isDaylight}
            label={t('searchBox.label')}
            className="search-box"
            testId="search-box"
        >
            <div className="search-box__row">
                <Search size={18} className="search-box__icon" aria-hidden="true" />
                <input
                    ref={inputRef}
                    className="search-box__input"
                    type="text"
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={t('searchBox.placeholder')}
                    aria-label={t('searchBox.label')}
                    spellCheck={false}
                    autoComplete="off"
                />
            </div>
            <p className="search-box__hint">
                <CornerDownLeft size={12} aria-hidden="true" />
                <span>{t('searchBox.hint')}</span>
            </p>
        </FloatingPanelFrame>
    );
};

export default SearchBox;
