import React from 'react';

// src/components/lyrics-workspace/ui.tsx
// 工作台里共用的小零件。设置窗口那套 kit 的类名（st-*、--st-* 变量）由面板提供，
// 这里只写结构，不自己定颜色，免得跟两个主题里的样式打架。
export const SectionTitle: React.FC<{ children: React.ReactNode; hint?: React.ReactNode }> = ({ children, hint }) => (
    <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-[color:var(--st-t1)]">{children}</h3>
        {hint ? <span className="text-[11px] text-[color:var(--st-t3)]">{hint}</span> : null}
    </div>
);

export const Group: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] p-3">{children}</div>
);

// 页面顶部的操作条：按钮和一句说明都在这个圆角盒子里，盒子本身不随下面的时间轴滚动，
// 所以「改到哪、按哪个键」永远同时可见。高一点就会抢走时间轴的纵向空间，所以只放两行。
export const Bar: React.FC<{ children: React.ReactNode; testId?: string }> = ({ children, testId }) => (
    <div
        data-lyrics-workspace-bar={testId}
        className="sticky top-0 z-30 shrink-0 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] px-2.5 py-2 backdrop-blur-sm"
    >
        {children}
    </div>
);

// 填色按钮的 hover 不能再换一层底色：`--st-track` 是滑杆轨道那种淡色，换上去等于把底纹擦掉，
// 看着就是「鼠标放上去反而没有 hover」（2026-12-11 用户第 3 条）。所以保留底色、只提亮一点。
export const Btn: React.FC<{
    children: React.ReactNode;
    onClick: () => void;
    disabled?: boolean;
    tone?: 'primary' | 'plain';
    testId?: string;
}> = ({ children, onClick, disabled, tone = 'plain', testId }) => (
    <button
        type="button"
        data-lyrics-workspace-button={testId}
        onClick={onClick}
        disabled={disabled}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] leading-4 transition-[background-color,filter,color] disabled:opacity-45 ${
            tone === 'primary'
                ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)] hover:brightness-[1.28] active:brightness-95'
                : 'text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]'
        }`}
    >
        {children}
    </button>
);

export const Hint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <p className="text-[11.5px] leading-[17px] text-[color:var(--st-t3)]">{children}</p>
);

// 细线进度条：3 px 高，只回答「走到哪了」，不跟文字抢注意力。
// 批量跑一首歌要几分钟，纯文本的 x/y 看不出是一动不动还是快好了，所以给它一根线。
export const ThinBar: React.FC<{ value: number; testId?: string; label?: string }> = ({ value, testId, label }) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
    return (
        <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(clamped * 100)}
            aria-label={label}
            data-lyrics-workspace-thin-bar={testId}
            className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--st-fill2)]"
        >
            <div
                className="h-full rounded-full bg-[var(--st-t2)] transition-[width] duration-300 ease-out"
                style={{ width: `${clamped * 100}%` }}
            />
        </div>
    );
};
