// src/components/shared/iconTokens.ts
//
// 图标契约（唯一出口）。新代码要图标先来这里取，不要再从 'lucide-react' 直接 import，
// 否则「同一个动作两种符号」会一批一批地长回来（Settings/Settings2、MoreHorizontal/Ellipsis、
// Disc/DiscAlbum 就是这么来的）。
//
// 三条规矩：
// 1. 尺寸只有四档：xs 14 / sm 16 / md 19 / lg 24。要 13、15、17、20 这种就去改设计，不要临时加档。
// 2. 描边默认 ICON_STROKE_WIDTH（1.7）。只有 24 栅格里的大号装饰图（海报、图表）才允许另写，
//    并且必须写在同一处注释里说明为什么。
// 3. fill 只表达两种状态：选中 / 正在播放。别的场合一律线性（fill="none"，lucide 默认）。
//
// 例外（有意保留，不算漂移）：
// - 圆盘三个模式字形是「实心圆盘 + 挖掉 lucide 字形」（middleBar/art.tsx），孔的形状仍来自 lucide；
// - 可视化模块的 modeGlyphs / LoadingBars 是内容示意图，不是 UI 图标；
// - 插画类 SVG（问候下划线、海报、等化器）属于装饰，不进本表。
import {
    CassetteTape,
    CircleHelp,
    Disc3,
    DiscAlbum,
    Ellipsis,
    Folder,
    Heart,
    Library,
    ListEnd,
    ListMusic,
    ListPlus,
    MicVocal,
    Search,
    Settings,
    Shuffle,
    Star,
    type LucideIcon,
} from 'lucide-react';

/** 四档尺寸。命名跟 Tailwind 的 xs/sm/md/lg 一致，方便和间距对齐。 */
export const ICON_SIZE = {
    xs: 14,
    sm: 16,
    md: 19,
    lg: 24,
} as const;

export type IconTokenSize = keyof typeof ICON_SIZE;

/** 默认描边。lucide 自己默认 2，我们全站用 1.7（更细、更贴深色玻璃）。 */
export const ICON_STROKE_WIDTH = 1.7;

/**
 * 概念 → 图标。一个概念只准有一个名字，改这张表就等于全站改。
 * 键名用「动作/对象」而不是图标名，方便以后换字形。
 */
export const ICON = {
    /** 本地曲库的文件夹视图 */
    folder: Folder,
    /** 歌手 / 艺术家 */
    artist: MicVocal,
    /** 专辑（不要在别处再用 Disc / Disc3 表示专辑） */
    album: DiscAlbum,
    /** 歌单 */
    playlist: Library,
    /** 播放队列 */
    queue: ListMusic,
    /** 加入队列（把歌放进队列，插在末尾/当前之后） */
    addToQueue: ListPlus,
    /**
     * 把队列里已有的曲目移到末尾。
     * 和 addToQueue 必须区分开：这两个动作并排出现时，长得一样就等于没有图标。
     */
    queueMoveToEnd: ListEnd,
    /** 搜索 */
    search: Search,
    /** 打开设置（不要在别处再用 Settings2） */
    settings: Settings,
    /** 更多操作（lucide 里 MoreHorizontal 是 Ellipsis 的旧名，统一用新名） */
    more: Ellipsis,
    /** 喜欢 / 赞当前这首歌 */
    like: Heart,
    /** 收藏夹 / 订阅（不是「赞」） */
    favorite: Star,
    /** 随机播放 / 随机模式（圆盘与窄条共用同一个字形） */
    shuffle: Shuffle,
    /** 圆盘「熟悉」模式；与 like 同字形，但语义不同，别互相顶替 */
    modeFamiliar: Heart,
    /** 圆盘「陌生」模式 */
    modeStranger: CircleHelp,
    /** 音质 CD 系（CD++ / CD+ / CD）；不是「专辑」概念（专辑固定用 album = DiscAlbum） */
    qualityCd: Disc3,
    /** 音质有损系（有损+ / 有损 / 有损-） */
    qualityLossy: CassetteTape,
    /** 音质未知 / 缺规格；与 modeStranger 同字形、语义不同，不得互相顶替 */
    qualityUnknown: CircleHelp,
} as const satisfies Record<string, LucideIcon>;
