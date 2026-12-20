import React, { useEffect, useState } from 'react';
import { Palette, Pin, PinOff, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { REMOTE_NO_DRAG_STYLE } from './remoteWindowBridge';

// src/components/remote/RemoteWindowTools.tsx
// The remote window's own three tools, top right: background, keep on top, close.
// They show with the pointer in the window, and never when the title bar is switched off.

export type RemoteBackgroundMode = 'default' | 'cover' | 'aura' | 'transparent';

const BACKGROUND_LABEL_KEYS: Record<RemoteBackgroundMode, string> = {
    default: 'remote.backgroundDefault',
    cover: 'remote.backgroundCover',
    aura: 'remote.backgroundAura',
    transparent: 'remote.backgroundTransparent',
};

type RemoteWindowToolsProps = {
    backgroundMode: RemoteBackgroundMode;
    onCycleBackgroundMode: () => void;
};

const RemoteWindowTools: React.FC<RemoteWindowToolsProps> = ({ backgroundMode, onCycleBackgroundMode }) => {
    const { t } = useTranslation();
    const [alwaysOnTop, setAlwaysOnTop] = useState(false);
    const pinned = alwaysOnTop;
    const pinLabel = alwaysOnTop ? t('remote.unpin') : t('remote.pinToFront');

    useEffect(() => {
        let mounted = true;
        void window.electron?.getRemoteControlAlwaysOnTop?.().then(nextAlwaysOnTop => {
            if (mounted) {
                setAlwaysOnTop(Boolean(nextAlwaysOnTop));
            }
        });
        return () => {
            mounted = false;
        };
    }, []);

    const handleToggleAlwaysOnTop = () => {
        const nextAlwaysOnTop = !alwaysOnTop;
        setAlwaysOnTop(nextAlwaysOnTop);
        void window.electron?.setRemoteControlAlwaysOnTop?.(nextAlwaysOnTop).then(actualAlwaysOnTop => {
            setAlwaysOnTop(Boolean(actualAlwaysOnTop));
        }).catch(() => {
            setAlwaysOnTop(!nextAlwaysOnTop);
        });
    };

    return (
        <div className="remote-tools remote-lit" style={REMOTE_NO_DRAG_STYLE}>
            <button
                type="button"
                aria-label={t(BACKGROUND_LABEL_KEYS[backgroundMode])}
                className="remote-tool"
                onClick={onCycleBackgroundMode}
            >
                <Palette size={13} />
            </button>
            <button
                type="button"
                aria-label={pinLabel}
                aria-pressed={pinned}
                className="remote-tool"
                onClick={handleToggleAlwaysOnTop}
            >
                {pinned ? <Pin size={13} /> : <PinOff size={13} />}
            </button>
            <button
                type="button"
                aria-label={t('remote.close')}
                className="remote-tool"
                onClick={() => void window.electron?.closeRemoteControl?.()}
            >
                <X size={13} />
            </button>
        </div>
    );
};

export default RemoteWindowTools;
