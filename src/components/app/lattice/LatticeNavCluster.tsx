import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, DiscAlbum, Folder, Library, MicVocal, type LucideIcon } from 'lucide-react';
import { useGlassSurface } from '../../glass/useGlassSurface';
import { useGlassDaylight } from '../../glass/useGlassDaylight';
import type { HomeSectionRow } from '../../../library/app/homeSectionRequest';
import './LatticeNavCluster.css';

// src/components/app/lattice/LatticeNavCluster.tsx
//
// 探索墙左上角的五个板块入口（目录 / 歌手 / 专辑 / 歌单 / 历史）。它们排在两个歌单下拉菜单后面，
// 一颗一颗点：曲库的五个面，从探索页也能一步跳过去，不必先退回首页。
//
// 图标与标签跟中间控制栏保持一致（`MiddleBarNav.ICONS` 用的是同一批 lucide 图标、
// 同一套两个字叫法），所以这里不另起一套。
//
// bare：这个组件平时自己带一块玻璃；放进 LatticeChromeBar 时传 bare，底纹与定位都交给那条，
// 自己不再开折射面（墙的预算只有四块，见 LatticeChromeBar.tsx 顶上的注释）。
export type LatticeNavKey = 'folders' | 'artists' | 'albums' | 'playlists' | 'history';

const ITEMS: ReadonlyArray<{ key: LatticeNavKey; row: HomeSectionRow; icon: LucideIcon; labelKey: string }> = [
    { key: 'folders', row: 0, icon: Folder, labelKey: 'home.wallNavFolders' },
    // 行号只认 LOCAL_HOME_SECTIONS（localHomeModel.ts:265）：0 目录、1 专辑、2 歌手、3 歌单、4 历史。
    // 图标顺序与它不同（用户要的是目录 / 歌手 / 专辑 / 歌单 / 历史），所以这里是两张表，别按位置对齐。
    { key: 'artists', row: 2, icon: MicVocal, labelKey: 'home.wallNavArtists' },
    { key: 'albums', row: 1, icon: DiscAlbum, labelKey: 'home.wallNavAlbums' },
    { key: 'playlists', row: 3, icon: Library, labelKey: 'home.wallNavPlaylists' },
    { key: 'history', row: 4, icon: BarChart3, labelKey: 'home.wallNavHistory' },
];

type LatticeNavClusterProps = {
    /** 选中的那颗（探索页面对应某一行时高亮）；不传就都不亮。 */
    active?: LatticeNavKey | null;
    /** 点了就走：由宿主决定「回首页 + 切到这一行」。 */
    onGo: (row: HomeSectionRow) => void;
    /** 由外层的 LatticeChromeBar 供玻璃：这时不再自己开一块。 */
    bare?: boolean;
};

export default function LatticeNavCluster({ active = null, onGo, bare = false }: LatticeNavClusterProps) {
    const { t } = useTranslation();
    const daylight = useGlassDaylight();
    const plateRef = useRef<HTMLDivElement | null>(null);
    // bare 时把 targetRef 指向一个永远不挂载的节点：useGlassSurface 量到 0×0，
    // 既不占预算也不写内联样式（glassBudget 里面积为 0 的面板不登记）。
    const inertRef = useRef<HTMLDivElement | null>(null);
    const glass = useGlassSurface({ preset: 'overlay-panel', targetRef: bare ? inertRef : plateRef, daylight });

    return (
        <div
            ref={bare ? undefined : plateRef}
            className={`lattice-nav-cluster${bare ? ' is-bare' : ''}`}
            data-glass={glass.on ? 'on' : 'off'}
            data-daylight={daylight ? 'true' : 'false'}
            style={bare ? undefined : { ...glass.style, borderRadius: 999 }}
            role="group"
            aria-label={t('home.latticeSections')}
        >
            {bare ? null : glass.defs}
            {ITEMS.map(item => {
                const Icon = item.icon;
                const label = t(item.labelKey);
                return (
                    <button
                        key={item.key}
                        type="button"
                        className="lattice-nav-cluster__key"
                        data-lattice-nav={item.key}
                        data-active={active === item.key ? 'true' : 'false'}
                        aria-label={label}
                        title={label}
                        onMouseDown={event => event.preventDefault()}
                        onClick={() => onGo(item.row)}
                    >
                        <Icon size={16} strokeWidth={1.7} aria-hidden="true" />
                    </button>
                );
            })}
        </div>
    );
}
