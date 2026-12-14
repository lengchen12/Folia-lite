import { BookUser, House, Languages, Settings, Type } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import LatticeChromeBar from '../../../components/app/lattice/LatticeChromeBar';
import LatticeMoreMenu from '../../../components/app/lattice/LatticeMoreMenu';
import LatticeNavCluster from '../../../components/app/lattice/LatticeNavCluster';
import WallBackButton from '../../../components/wall/WallBackButton';
import type { HomeSectionRow } from '../../app/homeSectionRequest';
import { openLyricsTranslationWorkspace, openLyricsWorkspace } from '../../../stores/useLyricsWorkspaceStore';
import { openMetadataWorkspace } from '../../../stores/useMetadataWorkspaceStore';
import { openSettings } from '../../../stores/useSettingsModalStore';

// src/library/suites/bravais/BravaisPosterCapsule.tsx
//
// 历史看板海报页左上角的那条玻璃：与探索墙左上角同一套（返回 + 五颗板块 + ⋯），
// 位置、尺寸、玻璃都复用探索墙的 LatticeChromeBar，避免这里再开一套材质。
// 五颗板块按「回首页并切到那一行」处理——这一页是首页之上的一层，点一下就该回到墙上。

type Props = {
    onBack: () => void;
    onGoSection: (row: HomeSectionRow) => void;
    /** 切到别的预设（页签）时用来回首页；这一页没有自己的页签，缺省即 onBack。 */
    onGoHome?: () => void;
};

export default function BravaisPosterCapsule({ onBack, onGoSection, onGoHome }: Props) {
    const { t } = useTranslation();

    return (
        <div className="lattice-chrome-row">
            <LatticeChromeBar className="lattice-chrome-bar--nav">
                <WallBackButton label={t('home.latticeBack')} onBack={onBack} bare />
                <span className="lattice-chrome-bar__split" aria-hidden="true" />
                <LatticeNavCluster onGo={onGoSection} bare />
                <span className="lattice-chrome-bar__split" aria-hidden="true" />
                <LatticeMoreMenu
                    label={t('libraryBravaisHome.more')}
                    items={[
                        {
                            id: 'home',
                            label: t('home.backToHome'),
                            icon: House,
                            onSelect: () => (onGoHome ?? onBack)(),
                        },
                        {
                            id: 'lyrics-workspace',
                            label: t('options.openLyricsWorkspace'),
                            icon: Type,
                            onSelect: () => openLyricsWorkspace(),
                        },
                        {
                            id: 'lyrics-translation',
                            label: t('options.openLyricsWorkspaceTranslation'),
                            icon: Languages,
                            onSelect: () => openLyricsTranslationWorkspace(),
                        },
                        {
                            id: 'metadata-workspace',
                            label: t('metadataWorkspace.title'),
                            icon: BookUser,
                            onSelect: () => openMetadataWorkspace(),
                        },
                        {
                            id: 'settings',
                            label: t('options.settingsWindowName'),
                            icon: Settings,
                            onSelect: () => openSettings(),
                        },
                    ]}
                />
            </LatticeChromeBar>
        </div>
    );
}
