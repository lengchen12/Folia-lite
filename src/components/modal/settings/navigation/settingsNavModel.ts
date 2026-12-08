import type { SettingsSectionId } from '../../../../utils/settingsSectionIds';
import {
    Keyboard,
    Archive,
    Package,
    Contrast,
    Gauge,
    HardDrive,
    Heart,
    LayoutGrid,
    MonitorSmartphone,
    PictureInPicture2,
    ListMusic,
    PlayCircle,
    SlidersHorizontal,
    Sparkles,
    Star,
    Terminal,
    TextAlignStart,
    Volume2,
    Waves,
    type LucideIcon,
} from 'lucide-react';
// src/components/modal/settings/navigation/settingsNavModel.ts
// Single source of truth for the settings categories: their order in the side list, their grouping,
// icons and names. Four groups — what you look at, what you hear, the app around it, the tools behind
// it — and inside each group the pages you can click. A page's own cards are its anchor line, not
// another level of nav: the left list is the only place a page is chosen.

export type { SettingsSectionId } from '../../../../utils/settingsSectionIds';

type Translate = (key: string) => string;

export interface SettingsNavItem {
    id: SettingsSectionId;
    icon: LucideIcon;
    label: string;
}

export interface SettingsNavGroup {
    id: string;
    label: string;
    items: SettingsNavItem[];
}

interface SectionSpec {
    id: SettingsSectionId;
    labelKey: string;
    icon: LucideIcon;
    /** Sections that only exist on the desktop build. */
    electronOnly?: boolean;
}

interface GroupSpec {
    id: string;
    labelKey: string;
    sections: SectionSpec[];
}

export const SETTINGS_NAV_GROUP_SPECS: GroupSpec[] = [
    {
        id: 'interface',
        labelKey: 'options.settingsGroupInterface',
        sections: [
            { id: 'appearance', icon: Contrast, labelKey: 'options.settingsPageAppearance' },
            { id: 'player', icon: PlayCircle, labelKey: 'options.settingsPagePlayer' },
            { id: 'home', icon: LayoutGrid, labelKey: 'options.settingsPageHome' },
            { id: 'graphics', icon: Gauge, labelKey: 'options.settingsPageGraphics' },
        ],
    },
    {
        id: 'music',
        labelKey: 'options.settingsGroupMusic',
        sections: [
            { id: 'engine', icon: Volume2, labelKey: 'options.settingsPageEngine' },
            { id: 'transition', icon: Waves, labelKey: 'options.settingsPageTransition' },
            { id: 'behavior', icon: ListMusic, labelKey: 'options.settingsPageBehavior' },
            { id: 'taste', icon: Heart, labelKey: 'options.settingsPageTaste' },
            { id: 'playlists', icon: Star, labelKey: 'options.settingsPagePlaylists' },
            { id: 'lyrics', icon: TextAlignStart, labelKey: 'options.settingsPageLyrics' },
        ],
    },
    {
        id: 'app',
        labelKey: 'options.settingsGroupApp',
        sections: [
            { id: 'app', icon: SlidersHorizontal, labelKey: 'options.settingsPageApp' },
            { id: 'shortcuts', icon: Keyboard, labelKey: 'options.settingsPageShortcuts' },
            { id: 'wallpaper', icon: PictureInPicture2, labelKey: 'options.settingsPageWallpaper' },
            { id: 'remote', icon: MonitorSmartphone, labelKey: 'options.settingsPageRemote' },
            { id: 'storage', icon: HardDrive, labelKey: 'options.settingsPageStorage' },
            { id: 'backup', icon: Archive, labelKey: 'options.settingsPageBackup' },
        ],
    },
    {
        id: 'advanced',
        labelKey: 'options.settingsGroupAdvanced',
        sections: [
            // 外部组件: the weights and runtimes that are not in the installer. The rows are read from
            // the main process, so on web there is nothing to show.
            { id: 'assets', icon: Package, labelKey: 'options.settingsPageAssets', electronOnly: true },
            // The loader only exists in the desktop main process; on web there is nothing to switch on.
            { id: 'ai', icon: Sparkles, labelKey: 'options.settingsPageAi', electronOnly: true },
            { id: 'developer', icon: Terminal, labelKey: 'options.settingsPageDeveloper' },
        ],
    },
];

/** The categories this dialog used to have. Links and commands written against them still land. */
export { LEGACY_SECTION_IDS, resolveSettingsSectionId } from '../../../../utils/settingsSectionIds';

/** Resolves the grouping into translated nav items, dropping desktop-only sections (and groups left empty) on web. */
export const buildSettingsNavGroups = (t: Translate, options: { isElectron: boolean }): SettingsNavGroup[] => (
    SETTINGS_NAV_GROUP_SPECS
        .map(group => ({
            id: group.id,
            label: t(group.labelKey),
            items: group.sections
                .filter(section => !section.electronOnly || options.isElectron)
                .map(section => ({
                    id: section.id,
                    icon: section.icon,
                    label: t(section.labelKey),
                })),
        }))
        .filter(group => group.items.length > 0)
);

export const flattenSettingsNavItems = (groups: SettingsNavGroup[]): SettingsNavItem[] => (
    groups.flatMap(group => group.items)
);

export const findSettingsNavItem = (groups: SettingsNavGroup[], id: SettingsSectionId): SettingsNavItem | undefined => (
    flattenSettingsNavItems(groups).find(item => item.id === id)
);
