import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmDialog from '../shared/ConfirmDialog';
import { getLocalSong } from '../../services/db';
import type { LocalSong } from '../../types';
import {
    classifySidecarIngest,
    describeLibraryCopy,
    describeSidecarCopy,
    ingestSidecarLyrics,
    type LyricsFacts,
    type SidecarIngestVerdict,
} from '../../services/lyrics/sidecarIngest';

// src/components/lyrics-workspace/SidecarIngestDialog.tsx
//
// 「用外挂这份覆盖曲库里那份」。用户找到一份更可靠的外挂逐字稿之后，这是唯一的入口：
// 它先把两边都读一遍、各自说出「粒度 · 来源 · 行数」，再让用户决定。
// 降级（库里是逐字、外挂只有行级）默认落在取消上，按钮也是危险的红色。

export interface SidecarIngestDialogProps {
    isOpen: boolean;
    songId: string | null;
    isDaylight?: boolean;
    onClose: () => void;
    onApplied: (label: string) => void;
}

interface Preview {
    library: LyricsFacts;
    sidecar: LyricsFacts;
    verdict: SidecarIngestVerdict;
}

const VERDICT_KEY: Record<SidecarIngestVerdict, string> = {
    safe: 'lyricsWorkspace.sidecarIngestSafe',
    downgrade: 'lyricsWorkspace.sidecarIngestDowngradeWarning',
    same: 'lyricsWorkspace.sidecarIngestSame',
    'no-sidecar': 'lyricsWorkspace.sidecarIngestNoLyrics',
};

const SidecarIngestDialog: React.FC<SidecarIngestDialogProps> = ({
    isOpen,
    songId,
    isDaylight = false,
    onClose,
    onApplied,
}) => {
    const { t } = useTranslation();
    const [preview, setPreview] = useState<Preview | null>(null);
    const [applying, setApplying] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        if (!isOpen || !songId) {
            setPreview(null);
            setFailed(false);
            return;
        }
        const guard: { alive: boolean } = { alive: true };
        // 用一个函数读标志位：TS 会把对象属性的窄化带过 await，直接写 if (!guard.alive) 会被 D491 当成恒假。
        const cancelled = (): boolean => !guard.alive;
        setPreview(null);
        setFailed(false);
        void (async () => {
            const song: LocalSong | null = (await getLocalSong(songId)) ?? null;
            if (!guard.alive || !song) return;
            const [library, sidecar] = await Promise.all([
                describeLibraryCopy(song),
                describeSidecarCopy(song),
            ]);
            if (cancelled()) return;
            setPreview({ library, sidecar, verdict: classifySidecarIngest(library, sidecar) });
        })();
        return () => {
            guard.alive = false;
        };
    }, [isOpen, songId]);

    const describe = (facts: LyricsFacts): string => {
        if (facts.granularity === null) return t('lyricsWorkspace.sidecarIngestNoLyrics');
        const granularity = facts.granularity === 'word'
            ? t('lyricsWorkspace.lyricsStatusWord')
            : t('lyricsWorkspace.lyricsStatusLine');
        const provenance = facts.provenance === 'app'
            ? t('lyricsWorkspace.lyricsStatusApp')
            : t('lyricsWorkspace.lyricsStatusExternal');
        return `${granularity} · ${provenance} · ${t('lyricsWorkspace.sidecarIngestLines', { n: facts.lines })}`;
    };

    const downgrade = preview?.verdict === 'downgrade';

    const confirm = async (): Promise<void> => {
        if (!songId || applying) return;
        setApplying(true);
        setFailed(false);
        try {
            const result = await ingestSidecarLyrics(songId);
            if (!result.ok) {
                setFailed(true);
                return;
            }
            onApplied(t('lyricsWorkspace.sidecarIngestApplied'));
            onClose();
        } finally {
            setApplying(false);
        }
    };

    return (
        <ConfirmDialog
            isOpen={isOpen}
            isDaylight={isDaylight}
            title={t('lyricsWorkspace.sidecarIngestTitle')}
            confirmText={t('lyricsWorkspace.sidecarIngestApply')}
            confirmVariant={downgrade ? 'danger' : 'primary'}
            onConfirm={() => void confirm()}
            onClose={onClose}
            description={(
                <div className="flex flex-col gap-2" data-sidecar-ingest-dialog="">
                    <div className="flex flex-col gap-1">
                        <div className="text-[11px] uppercase tracking-wide opacity-60">
                            {t('lyricsWorkspace.sidecarIngestLibrary')}
                        </div>
                        <div className="text-[12.5px]" data-sidecar-ingest-library="">
                            {preview ? describe(preview.library) : '…'}
                        </div>
                    </div>
                    <div className="flex flex-col gap-1">
                        <div className="text-[11px] uppercase tracking-wide opacity-60">
                            {t('lyricsWorkspace.sidecarIngestSidecar')}
                        </div>
                        <div className="text-[12.5px]" data-sidecar-ingest-sidecar="">
                            {preview ? describe(preview.sidecar) : '…'}
                        </div>
                    </div>
                    {preview ? (
                        <div
                            className={`text-[12px] leading-5 ${downgrade ? 'text-red-400' : 'opacity-75'}`}
                            data-sidecar-ingest-verdict={preview.verdict}
                        >
                            {t(VERDICT_KEY[preview.verdict])}
                        </div>
                    ) : null}
                    {failed ? <div className="text-[12px] text-red-400">{t('lyricsWorkspace.sidecarIngestFailed')}</div> : null}
                </div>
            )}
        />
    );
};

export default SidecarIngestDialog;
