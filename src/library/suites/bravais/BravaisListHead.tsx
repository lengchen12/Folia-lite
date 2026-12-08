import React from 'react';
import './bravaisListHead.css';

// src/library/suites/bravais/BravaisListHead.tsx
// 列表页共用的顶部（搜索结果页与专辑 / 艺术家 / 歌单的列表面板用同一套）：
// 大字标题（关键词 + 结果数 / 集合名） → 一行 38px 圆形图标 → 一条细分割线。
// 只有几何在这里：图标行由调用方给（搜索结果四颗、集合页三颗 + 一个空位），这样两边的高度、
// 间距、分割线位置永远一致。

export type BravaisListHeadProps = {
    /** 大字标题：搜索结果给「关键词」+「N 个结果」两段，集合页给集合名（允许换行）。 */
    title: React.ReactNode;
    /** 标题下面那行小字（集合页的「N 首」、搜索被截断时的说明）。没有就不占位。 */
    note?: React.ReactNode;
    /** 图标行。里面的按钮用 .bravais-list-head__tool，home 那颗加 .is-home 留出 AABA 的空位。 */
    tools?: React.ReactNode;
};

const BravaisListHead: React.FC<BravaisListHeadProps> = ({ title, note, tools }) => (
    <header className="bravais-list-head" data-bravais-list-head>
        {title}
        {note ? <p className="bravais-list-head__note">{note}</p> : null}
        {tools ? <div className="bravais-list-head__tools">{tools}</div> : null}
        <span className="bravais-list-head__rule" aria-hidden />
    </header>
);

export default BravaisListHead;
