import React from 'react';
import { useTranslation } from 'react-i18next';
import { Info, X } from 'lucide-react';
import { FloatingPanelFrame } from '../../../floating-base/FloatingPanelFrame';
import { useSectionWhyStore } from '../../../../stores/useSectionWhyStore';
import { useSectionWhyData, type SectionWhyRow } from './useSectionWhyData';
import './sectionWhyPanel.css';

// src/components/app/overlays/section-why/SectionWhyPanel.tsx
//
// 智能歌单页的每个区域都有一个「为什么看到这些歌」。它不按歌单定制，回答的是同一组问题：
// 这首歌在这份歌单里靠什么排到这里 —— 打分（口味模型或熟悉度）、播放次数、播完次数、
// 累计听时、最后一次播放、入库时间。
//
// 一列数字就是它全部的内容，所以它不该常驻在墙面上；它是从标题上的一颗 info 打开的浮层，
// 读完 Esc 关掉。谁被哪份歌单选中，由调用方（墙面）在打开时一并交给 store。

type SectionWhyPanelProps = {
    isDaylight: boolean;
};

const minutesOf = (heardMs: number) => Math.round(heardMs / 60_000);

const SectionWhyPanel: React.FC<SectionWhyPanelProps> = ({ isDaylight }) => {
    const { t } = useTranslation();
    const songs = useSectionWhyStore(state => state.songs);
    const playlistTitle = useSectionWhyStore(state => state.playlistTitle);
    const note = useSectionWhyStore(state => state.note);
    const close = useSectionWhyStore(state => state.closeSectionWhy);
    const { loading, rows } = useSectionWhyData(songs);

    // 一列日期要窄到不撑开表格：`2026-11-15` 在三种语言里等宽，也不占掉歌名的地方。
    const dateOf = (value: number) => (value > 0
        ? new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(value)
        : '—');

    const scoreOf = (row: SectionWhyRow) => {
        if (row.scoreSource === 'none') return '—';
        return String(row.score);
    };

    return (
        <FloatingPanelFrame
            id="section-why"
            open={songs !== null}
            onClose={close}
            isDaylight={isDaylight}
            label={t('home.sectionWhy')}
            className="swp"
            testId="section-why-panel"
        >
            <header className="swp__head">
                <span className="swp__title">
                    <Info size={14} />
                    {t('home.sectionWhy')}
                </span>
                {playlistTitle && <span className="swp__playlist">{playlistTitle}</span>}
                <button
                    type="button"
                    className="swp__button"
                    onClick={close}
                    aria-label={t('home.sectionWhyClose')}
                    title={t('home.sectionWhyClose')}
                >
                    <X size={15} />
                </button>
            </header>

            {/* The section's own text, in full: what the heading card can only show the top of. */}
            {note && (
                <div className="swp__essay" data-section-why-note>
                    {note.split(/\n+/).map(paragraph => paragraph.trim()).filter(Boolean).map((paragraph, index) => (
                        <p key={index}>{paragraph}</p>
                    ))}
                </div>
            )}

            <div className="swp__body">
                {loading && <p className="swp__empty">{t('home.sectionWhyLoading')}</p>}
                {!loading && rows.length === 0 && <p className="swp__empty">{t('home.sectionWhyEmpty')}</p>}
                {!loading && rows.length > 0 && (
                    <table className="swp__table">
                        <thead>
                            <tr>
                                <th scope="col">{t('home.sectionWhySong')}</th>
                                <th scope="col">{t('home.sectionWhyScore')}</th>
                                <th scope="col">{t('home.sectionWhyPlays')}</th>
                                <th scope="col">{t('home.sectionWhyCompleted')}</th>
                                <th scope="col">{t('home.sectionWhyHeard')}</th>
                                <th scope="col">{t('home.sectionWhyLastPlayed')}</th>
                                <th scope="col">{t('home.sectionWhyAdded')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr key={row.id}>
                                    <td className="swp__song">
                                        <span className="swp__name">{row.title}</span>
                                        {row.artist && <span className="swp__artist">{row.artist}</span>}
                                    </td>
                                    <td
                                        className="swp__num"
                                        data-source={row.scoreSource}
                                        title={row.scoreSource === 'taste'
                                            ? t('home.sectionWhyScoreTaste')
                                            : row.scoreSource === 'familiarity'
                                                ? t('home.sectionWhyScoreFamiliarity')
                                                : undefined}
                                    >
                                        {scoreOf(row)}
                                    </td>
                                    <td className="swp__num">{row.plays}</td>
                                    <td className="swp__num">{row.completed}</td>
                                    <td className="swp__num">{row.heardMs > 0 ? `${minutesOf(row.heardMs)}′` : '—'}</td>
                                    <td className="swp__num">{dateOf(row.lastPlayedAt)}</td>
                                    <td className="swp__num">{dateOf(row.addedAt)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </FloatingPanelFrame>
    );
};

export default SectionWhyPanel;
