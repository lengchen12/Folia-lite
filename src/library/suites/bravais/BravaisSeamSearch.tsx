import React, { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
    ArrowUpDown,
    ArrowDownWideNarrow,
    CalendarArrowDown,
    CalendarArrowUp,
    CalendarPlus,
    Disc3,
    FileMusic,
    House,
    Layers,
    LayoutGrid,
    List,
    Music2,
    Search,
    TextQuote,
    UserRound,
    Users,
    X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BravaisLayer } from './bravaisLayer';
import BravaisListPanel, { type BravaisPanelActions } from './BravaisListPanel';
import BravaisListHead from './BravaisListHead';
import { setBravaisLinkedKey } from './bravaisUiStore';
import { useBravaisSeamStore } from './bravaisSeamLevel';
import { setBravaisSearchOpen } from './bravaisHomeUiStore';
import {
    setBravaisSearchLyrics,
    setBravaisSearchMode,
    setBravaisSearchSort,
    setBravaisSearchView,
    submitBravaisSearch,
    useStateBravaisSearch,
} from './bravaisSearchStore';
import { SEARCH_LIMITS, type SearchMode, type SearchSort, type SearchView } from '../../search/searchLocalLibrary';

// src/library/suites/bravais/BravaisSeamSearch.tsx
// 首页缝里的全局搜索：⌕ 或 `/` 把窄缝临时展开成完整宽度，输入框拿焦点。
// 墙态：只有三段——[ 🔍 | 输入 | ✕ ] 一行，下面一行四颗圆形图标按钮（范围 · 排序 · 视图 · 回首页）。
// 列表态（本版）：顶部不再重复一个搜索框，改成大字「关键词 + N 个结果」，下面同一行四颗图标，
// 再一条细分割线，然后就是歌曲列表——字头与专辑 / 歌手的列表面板共用 BravaisListHead，几何完全一致。
// 输入框非受控：打字不经过层描述；Enter 提交，Esc 关闭，空串不搜。
// 与当前页过滤（BravaisSeamFilterField）明确区分：过滤是漏斗 + 下划线，只收窄当前墙、不发请求。

type SearchScope = SearchMode;
type SortMode = SearchSort;
type ResultView = SearchView;

const SCOPES: readonly { key: SearchScope; label: string; Icon: typeof Search }[] = [
    { key: 'all', label: '全部', Icon: Layers },
    { key: 'track', label: '单曲', Icon: Music2 },
    { key: 'album', label: '专辑', Icon: Disc3 },
    { key: 'artist', label: '艺术家', Icon: UserRound },
    { key: 'fileName', label: '文件名', Icon: FileMusic },
];

const SORTS: readonly { key: SortMode; label: string; Icon: typeof Search }[] = [
    { key: 'default', label: '默认排序', Icon: ArrowDownWideNarrow },
    { key: 'title', label: '名称', Icon: ArrowUpDown },
    { key: 'artist', label: '艺术家', Icon: Users },
    { key: 'album', label: '专辑', Icon: Disc3 },
    { key: 'year', label: '年代 · 新→旧', Icon: CalendarArrowDown },
    { key: 'yearAsc', label: '年代 · 旧→新', Icon: CalendarArrowUp },
    { key: 'addedAt', label: '添加时间', Icon: CalendarPlus },
];

const VIEWS: readonly { key: ResultView; label: string; Icon: typeof Search }[] = [
    { key: 'wall', label: '图片墙', Icon: LayoutGrid },
    { key: 'list', label: '列表', Icon: List },
];

const BravaisSeamSearch: React.FC<{ layer: BravaisLayer }> = ({ layer }) => {
    const { t } = useTranslation();
    const inputRef = useRef<HTMLInputElement>(null);
    const search = layer.seam.search ?? layer.seam.home?.search;
    const [draft, setDraft] = useState(search?.initialQuery ?? '');
    const mode = useStateBravaisSearch(state => state.mode);
    const sort = useStateBravaisSearch(state => state.sort);
    const view = useStateBravaisSearch(state => state.view);
    const lyrics = useStateBravaisSearch(state => state.lyrics);
    const submitted = useStateBravaisSearch(state => state.submitted);
    const results = useStateBravaisSearch(state => state.results);
    const showList = view === 'list' && submitted !== null;
    useEffect(() => {
        // 列表态没有输入框，焦点交回文档（Esc 仍由宿主 / 舞台接）。
        if (showList) return;
        inputRef.current?.focus({ preventScroll: true });
    }, [showList]);
    const close = () => {
        // 退出搜索要连地址一起退（宿主把它压进历史了）；但宿主只在地址确实停在 #search/… 时动得了，
        // 还没提交（地址仍是首页）或宿主没接时必须自己收套件状态，否则 home 钮与 Esc 会安静地失效。
        search?.onExit?.();
        setBravaisSearchOpen(false);
        submitBravaisSearch('');
    };
    /**
     * 改范围 / 排序之后要重查一遍。只改 store 里的范围不会让墙换内容——墙读的是「提交过的那一组」，
     * 所以在结果态下改这两项必须重新提交一次，否则界面只换了个图标。
     */
    const requery = (query: string) => {
        if (submitted === null || !query || !search) return;
        search.onSubmit(query);
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        const query = inputRef.current?.value.trim() ?? '';
        if (!query) return;
        // 回车才查：同一个词 + 同一组范围 / 排序不重算。搜索框留在结果态，不关。
        // 词与范围交给宿主：它写 #search/…，再让墙按地址重算（刷新、后退也认这一条）。
        search?.onSubmit(query);
    };
    // Esc 阶梯（M2-08 C）：列表先收回墙，墙再退出搜索。
    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (showList) {
            setBravaisSearchView('wall');
            return;
        }
        close();
    };
    // 列表：复用集合面板的行、排序、双击播放与墙↔列表联动（悬停行高亮墙、悬停墙滚行）。
    const panelActions: BravaisPanelActions = {
        close: () => setBravaisSearchView('wall'),
        locate: key => setBravaisLinkedKey(key),
        play: key => layer.onPlayItem?.(key),
        open: key => layer.onOpenItem?.(key),
        home: close,
        fold: () => useBravaisSeamStore.getState().setLevel('hidden'),
    };
    // 关键词拆成胶囊：空格分词与查询层的分词规则一致（按空白切），所以「两个胶囊」
    // 与「命中率按 AND 叠加」在界面上是同一件事。
    const keywords = (submitted?.query ?? '').trim().split(/\s+/).filter(Boolean);
    // 命中数是精确的；被截断时另有说明写「显示前 N 条」，数字后面不加「+」——
    // 「302+ 个结果」读起来像「至少 302 条还没数完」，与实际相反。
    const resultCount = String(results?.matchedTotal ?? 0);
    const shownCount = layer.items.filter(item => !item.key.startsWith('filler:')).length;
    // 占位卡只属于墙面：列表按行读 items，30 张空行会把真结果淹掉。
    const listLayer = useMemo(
        () => ({ ...layer, items: layer.items.filter(item => !item.key.startsWith('filler:')) }),
        [layer],
    );
    const scope = SCOPES.find(entry => entry.key === mode) ?? SCOPES[0];
    const lyricsAvailable = mode === 'all' || mode === 'track';
    const sortEntry = SORTS.find(entry => entry.key === sort) ?? SORTS[0];
    const viewEntry = VIEWS.find(entry => entry.key === view) ?? VIEWS[0];
    if (!search) return null;
    // 范围 · 排序 · 视图 · 回首页：墙态与列表态共用同一行，AABA（home 让开一格）。
    const tools = (
        <div className="bravais-search-tools">
            <button
                type="button"
                className="bravais-search-tool is-on"
                data-tip={`搜索范围：${scope.label}`}
                aria-label={`搜索范围：${scope.label}`}
                data-bravais-seam-action="search-scope"
                onClick={() => {
                    const next = SCOPES[(SCOPES.findIndex(entry => entry.key === mode) + 1) % SCOPES.length].key;
                    setBravaisSearchMode(next);
                    requery(submitted?.query ?? '');
                }}
            >
                <scope.Icon aria-hidden />
            </button>
            <button
                type="button"
                className="bravais-search-tool"
                data-tip={`排序：${sortEntry.label}`}
                aria-label={`排序：${sortEntry.label}`}
                data-bravais-seam-action="search-sort"
                onClick={() => {
                    const next = SORTS[(SORTS.findIndex(entry => entry.key === sort) + 1) % SORTS.length].key;
                    setBravaisSearchSort(next);
                    requery(submitted?.query ?? '');
                }}
            >
                <sortEntry.Icon aria-hidden />
            </button>
            <button
                type="button"
                className="bravais-search-tool"
                data-tip={`视图：${viewEntry.label}`}
                aria-label={`视图：${viewEntry.label}`}
                data-bravais-seam-action="search-view"
                onClick={() => {
                    setBravaisSearchView(view === 'wall' ? 'list' : 'wall');
                    // 呈现方式是地址的一部分：不进地址的话，后退回来永远是上一次的墙 / 列表，
                    // 而从专辑页退回搜索结果时看到的形状就和离开时不一样了。
                    if (submitted) search.onSubmit(submitted.query);
                }}
            >
                <viewEntry.Icon aria-hidden />
            </button>
            <button
                type="button"
                className={lyrics && lyricsAvailable ? 'bravais-search-tool is-on' : 'bravais-search-tool'}
                data-tip={lyricsAvailable ? t('libraryBravais.searchLyrics') : t('libraryBravais.searchLyricsScopeOnly')}
                aria-label={lyricsAvailable ? t('libraryBravais.searchLyrics') : t('libraryBravais.searchLyricsScopeOnly')}
                aria-pressed={lyrics && lyricsAvailable}
                disabled={!lyricsAvailable}
                data-bravais-seam-action="search-lyrics"
                onClick={() => {
                    const next = !lyrics;
                    setBravaisSearchLyrics(next);
                    // 与范围 / 排序同一套规矩：改了就重查一次，否则墙还是上一次的结果。
                    requery(submitted?.query ?? '');
                }}
            >
                <TextQuote aria-hidden />
            </button>
            <button
                type="button"
                className="bravais-search-tool bravais-search-tool--home"
                data-tip={t('libraryBravais.backToHome')}
                aria-label={t('libraryBravais.backToHome')}
                data-bravais-seam-action="close-search"
                onClick={close}
            >
                <House aria-hidden />
            </button>
        </div>
    );
    const meta = submitted && keywords.length > 0 ? (
        <div className="bravais-search-meta" data-bravais-search-meta>
            {keywords.map(keyword => (
                <span key={keyword} className="bravais-search-token">{keyword}</span>
            ))}
            <span className="bravais-search-count">{t('libraryBravais.searchMeta', { count: resultCount })}</span>
        </div>
    ) : null;
    const truncatedNote = submitted && keywords.length > 0 && shownCount > 0 && results?.truncated
        ? t('libraryBravais.searchTruncated', { count: SEARCH_LIMITS[mode === 'all' ? 'total' : mode] })
        : undefined;
    return (
        <div className={`bravais-seam-search${showList ? ' is-list' : ''}`} data-bravais-search data-bravais-input-kind="search">
            {showList ? null : (
                <div className="bravais-search-head">
                    <form className="bravais-search-form" role="search" onSubmit={submit}>
                        <Search aria-hidden />
                        <input
                            ref={inputRef}
                            name="bravais-search"
                            type="search"
                            defaultValue={search.initialQuery}
                            placeholder={search.placeholder}
                            aria-label={search.title}
                            autoComplete="off"
                            spellCheck={false}
                            onChange={event => setDraft(event.currentTarget.value)}
                            onKeyDown={onKeyDown}
                        />
                        {draft ? (
                            <button
                                type="button"
                                className="bravais-search-clear"
                                aria-label={t('libraryBravais.searchClear')}
                                data-tip={t('libraryBravais.searchClear')}
                                onClick={() => {
                                    if (inputRef.current) inputRef.current.value = '';
                                    setDraft('');
                                    inputRef.current?.focus({ preventScroll: true });
                                }}
                            >
                                <X aria-hidden />
                            </button>
                        ) : null}
                    </form>
                    {tools}
                    {meta}
                </div>
            )}
            {showList ? (
                <div className="bravais-search-list" data-bravais-search-list>
                    <BravaisListPanel
                        layer={listLayer}
                        depth={0}
                        actions={panelActions}
                        head={(
                            <BravaisListHead
                                title={(
                                    <h2 className="bravais-list-head__title" data-bravais-search-title>
                                        <span className="bravais-list-head__query">{keywords.join(' ')}</span>
                                        <span className="bravais-list-head__count">{t('libraryBravais.searchMeta', { count: resultCount })}</span>
                                    </h2>
                                )}
                                note={truncatedNote}
                                tools={tools}
                            />
                        )}
                    />
                </div>
            ) : null}
        </div>
    );
};

export default BravaisSeamSearch;
