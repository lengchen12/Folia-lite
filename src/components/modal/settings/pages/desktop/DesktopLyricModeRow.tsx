import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmDialog from '../../../../shared/ConfirmDialog';
import { Row, Toggle, useSettingsKitTheme, type SettingsOptionDef } from '../../kit';

// src/components/modal/settings/pages/desktop/DesktopLyricModeRow.tsx
// 桌面歌词那一行。它不是独立开关：主进程那边它就是四个窗口开关同时为真的组合
// （点击穿透 + 置顶 + 播放背景透明 + 跳过任务栏），所以这里只读它报上来的状态、只请它一次性应用。
//
// 三件事必须在这一行里讲清楚：
//   1. 进去之前先确认——进去以后整窗点击穿透，这一页自己就点不到了；
//   2. 开着的时候怎么出来（托盘菜单 / 标题栏右端的锁），这是唯一的自救入口；
//   3. 壁纸模式优先，得先退壁纸（退壁纸要 relaunch，只在托盘那条路上自动做）。

export const DesktopLyricModeRow: React.FC<{ option: SettingsOptionDef }> = ({ option }) => {
    const { t } = useTranslation();
    const { isDaylight } = useSettingsKitTheme();
    const [state, setState] = useState<ElectronDesktopLyricModeState | null>(null);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [devBlocked, setDevBlocked] = useState(false);

    useEffect(() => {
        const bridge = window.electron;
        if (!bridge?.getDesktopLyricModeState) {
            return undefined;
        }
        let alive = true;
        void bridge.getDesktopLyricModeState().then((next) => {
            if (alive && next) {
                setState(next);
            }
        });
        // 托盘改它、标题栏解锁退它，都从这里回来。
        const off = bridge.onDesktopLyricModeChanged?.((next) => {
            if (alive) {
                setState(next);
            }
        });
        return () => {
            alive = false;
            off?.();
        };
    }, []);

    if (!window.electron || !state) {
        return null;
    }

    const apply = (next: boolean) => {
        const bridge = window.electron;
        if (!bridge?.setDesktopLyricMode) {
            return;
        }
        void bridge.setDesktopLyricMode(next).then((result) => {
            setState(result.state);
            // 开发版会被主进程拒掉，得说明白为什么按了没反应。
            setDevBlocked(!result.applied && result.reason === 'dev');
        });
    };

    const note = state.active
        ? t('options.desktopLyricModeActiveNotice')
        : state.wallpaperActive
            ? t('options.desktopLyricModeWallpaperNotice')
            : devBlocked
                ? t('options.desktopLyricModeDevNotice')
                : undefined;

    return (
        <>
            <Row
                option={option}
                hint={(
                    <>
                        <span className="block">{t('options.desktopLyricModeDesc')}</span>
                        <span className="block">{t('options.desktopLyricModeExitHint')}</span>
                    </>
                )}
                note={note}
            >
                <Toggle
                    checked={state.active}
                    disabled={state.active || state.wallpaperActive || !state.supported}
                    onChange={(next) => {
                        if (next) {
                            setConfirmOpen(true);
                        } else {
                            apply(false);
                        }
                    }}
                />
            </Row>
            <ConfirmDialog
                isOpen={confirmOpen}
                isDaylight={isDaylight}
                title={t('options.desktopLyricModeConfirmTitle')}
                description={t('options.desktopLyricModeConfirmBody')}
                confirmText={t('options.desktopLyricModeConfirmAccept')}
                onConfirm={() => {
                    setConfirmOpen(false);
                    apply(true);
                }}
                onClose={() => setConfirmOpen(false)}
            />
        </>
    );
};

export default DesktopLyricModeRow;
