import React from 'react';
import { useTranslation } from 'react-i18next';
import { GridLocateButton } from '../../../components/app/playing-song-locator/GridLocateButton';
import { useRegisterWallLocate } from '../../../components/app/playing-song-locator/useRegisterWallLocate';
import WallBackButton from '../../../components/wall/WallBackButton';
import WallToolsButton from '../../../components/wall/WallToolsButton';
import { usePlayingSongLocatorStore } from '../../../stores/usePlayingSongLocatorStore';
import type { BravaisBackStep } from './bravaisBack';

// src/library/suites/bravais/BravaisStageChrome.tsx
// bravais 墙上的两颗浮层控件（实测反馈 1，设计稿 §7.5「浮层控件」），与 Lattice 共用 components/wall 的同一套：
// - 左上角隐藏式返回（WallBackButton concealed）：做什么由 stage 按 bravaisBack 定——不在首页根层时与缝里的 ‹ 同一个返回
//   （先关面板 / 表单，再退层），可访问名「返回」；首页根层有歌时回到播放页（「回到播放页」），没有歌时不画。
//   z-index 在缝之下：缝正好开在左上角时让缝的按钮在上面。
// - 右下角的命令面板按钮（WallToolsButton）：与 Lattice 同一颗，点按打开命令面板；上方是定位按钮（GridLocateButton，
//   与网格集合页、Lattice 的同一颗；按下走外观动作 locate-playing）。原来齿轮那一半打开的工具面板（墙面透光、前往 Lattice、
//   帮助）已按 capsule-slot-bar §2.1 删除：透光搬成命令 wall-look-cycle（commands/wallCommands.ts），前往 Lattice 本来就有
//   首页工具格与 ⌘B，帮助随面板一起走。不碰相机与显示。

type BravaisStageChromeProps = {
    isDaylight: boolean;
    /** 左上角返回此刻的去处（null：不画）；run 在点击时按最新状态再判一次。 */
    back: { step: BravaisBackStep; run: () => void } | null;
    /**
     * 定位按钮（null：不画，没有歌在放，或首页层上没有这首）：run 是外观动作 locate-playing，isHere 是歌在这一层里
     * （按钮亮起），pageKey 是这一层被定位器问的页键（问着时按钮转圈；首页层没有）。
     */
    locatePlaying: { run: () => void; isHere: boolean; pageKey: string | null } | null;
    /** 进入 Lattice（stage 契约的 onOpenLattice）。面板里的「前往 Lattice」格随面板删除后，这里不再有它的入口。 */
    onOpenLattice?: () => void;
    /**
     * 工具按钮（右下角那颗 ⌘ 圆钮）此刻在这里：墙显示着（首页层可交互、当前层归 bravais），或正在交接里离开（Lattice
     * 后挂上、盖在上面，按钮不闪）。工具面板删掉后 dock 没了，这个值只再交给墙的定位登记。
     */
    toolsClaimed?: boolean;
};

const BravaisStageChrome: React.FC<BravaisStageChromeProps> = ({
    isDaylight,
    back,
    locatePlaying,
    toolsClaimed = true,
}) => {
    const { t } = useTranslation();

    // 定位器正在问这一层（按钮转圈，与网格定位按钮的「正在找」同一个意思）。
    const isLocateAsked = usePlayingSongLocatorStore(state => (
        locatePlaying?.pageKey != null && state.request?.collectionKey === locatePlaying.pageKey
    ));

    // 紧凑档里工具按钮上方的定位按钮不画，定位由进度条胶囊的封面按（progress-bar v3）；墙不显示时撤回。
    useRegisterWallLocate('bravais', locatePlaying ? {
        run: locatePlaying.run,
        isHere: locatePlaying.isHere,
        isSeeking: isLocateAsked,
        title: t('playlist.locatePlaying'),
    } : null, toolsClaimed);

    return (
        <>
            {back && (
                <WallBackButton
                    label={back.step === 'player' ? t('libraryBravaisHome.backToPlayer') : t('libraryBravais.seamBack')}
                    onBack={back.run}
                    concealed
                />
            )}
            <WallToolsButton
                idPrefix="bravais-tools"
                label={t('libraryBravais.tools')}
                isDaylight={isDaylight}
                above={locatePlaying ? (
                    <GridLocateButton
                        isDaylight={isDaylight}
                        accentColor="var(--text-accent)"
                        isHere={locatePlaying.isHere}
                        isSeeking={isLocateAsked}
                        title={t('playlist.locatePlaying')}
                        onLocate={locatePlaying.run}
                    />
                ) : undefined}
            />
        </>
    );
};

export default React.memo(BravaisStageChrome);
