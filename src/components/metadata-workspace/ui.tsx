import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

// src/components/metadata-workspace/ui.tsx
// 元数据工作台共用的小零件。和歌词工作台那一套同一个形状（--st-* 变量由面板提供），
// 但 data 属性前缀不同：两层工作台都可能同时挂在树上，测试要能分清是谁的按钮。
export const SectionTitle: React.FC<{ children: React.ReactNode; hint?: React.ReactNode }> = ({ children, hint }) => (
    <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-[color:var(--st-t1)]">{children}</h3>
        {hint ? <span className="text-[11px] text-[color:var(--st-t3)]">{hint}</span> : null}
    </div>
);

export const Group: React.FC<{ children: React.ReactNode; testId?: string }> = ({ children, testId }) => (
    <div data-metadata-workspace-group={testId} className="rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] p-3">
        {children}
    </div>
);

/** 顶部操作条：筛选、排序、计数都留在这里，不跟着列表滚走。 */
export const Bar: React.FC<{ children: React.ReactNode; testId?: string }> = ({ children, testId }) => (
    <div
        data-metadata-workspace-bar={testId}
        className="sticky top-0 z-30 shrink-0 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] px-2.5 py-2 backdrop-blur-sm"
    >
        {children}
    </div>
);

export const Btn: React.FC<{
    children: React.ReactNode;
    onClick: () => void;
    disabled?: boolean;
    tone?: 'primary' | 'plain' | 'outline';
    testId?: string;
    title?: string;
    /** 可选前导图标（lucide 组件），只占位不改变按钮语义。 */
    icon?: React.ComponentType<{ size?: number; className?: string }>;
}> = ({ children, onClick, disabled, tone = 'plain', testId, title, icon: Icon }) => (
    <button
        type="button"
        data-metadata-workspace-button={testId}
        onClick={onClick}
        disabled={disabled}
        title={title}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] leading-4 transition-colors disabled:opacity-45 ${
            tone === 'primary'
                ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)] hover:bg-[var(--st-fill3)]'
                : tone === 'outline'
                    ? 'border border-[color:var(--st-line)] bg-[var(--st-fill)] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]'
                    : 'text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]'
        }`}
    >
        {Icon ? <Icon size={13} /> : null}
        {children}
    </button>
);

export const Hint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <p className="text-[11.5px] leading-[17px] text-[color:var(--st-t3)]">{children}</p>
);

export type SelectOption = { value: string; label: string };

/**
 * 搜索框：和搜索页那颗输入框同一个形状（左放大镜、右清除），颜色走 `--st-*`。
 *
 * 只做「输入」这件事，匹配交给调用方（总览用 `matchMetadataRows`，口径和搜索页一致）。
 * Esc 清空、Enter 不提交（这里是即时筛选，没有「提交」这一步）。
 */
export const SearchInput: React.FC<{
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    testId?: string;
}> = ({ value, onChange, placeholder, testId }) => (
    <div
        data-metadata-workspace-search-field={testId}
        className="flex min-w-[190px] flex-1 items-center gap-1.5 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2 py-1 text-[color:var(--st-t3)] focus-within:border-[color:var(--st-line2)]"
    >
        <Search size={13} className="shrink-0" />
        <input
            data-metadata-workspace-search={testId}
            type="text"
            value={value}
            placeholder={placeholder}
            onChange={event => onChange(event.target.value)}
            onKeyDown={event => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                onChange('');
            }}
            className="min-w-0 flex-1 bg-transparent text-[12px] leading-4 text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)]"
        />
        {value ? (
            <button
                type="button"
                title={placeholder}
                data-metadata-workspace-search-clear={testId}
                onClick={() => onChange('')}
                className="shrink-0 rounded p-0.5 text-[color:var(--st-t3)] hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]"
            >
                <X size={12} />
            </button>
        ) : null}
    </div>
);

/**
 * 下拉：不用原生 `<select>`。
 *
 * 原生 select 的弹层是系统画在窗口外面的，我们的深色主题管不到它 —— 深色界面里点开是
 * 一片白底黑字（2026-12-03 用户验收时贴图指出）。所以这里自己画：按钮 + 绝对定位的列表，
 * 颜色全部来自 `--st-*`，和面板是一套。
 */
export const Select: React.FC<{
    value: string;
    onChange: (value: string) => void;
    options: SelectOption[];
    label?: string;
    testId?: string;
    disabled?: boolean;
}> = ({ value, onChange, options, label, testId, disabled }) => {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const current = options.find(option => option.value === value)?.label ?? '';

    useEffect(() => {
        if (!open) return undefined;
        // 点别处、按 Esc 都收起；用 capture 阶段，免得被列表里的按钮先吃掉。
        const onPointerDown = (event: MouseEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
        };
        window.addEventListener('mousedown', onPointerDown, true);
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.removeEventListener('mousedown', onPointerDown, true);
            window.removeEventListener('keydown', onKeyDown, true);
        };
    }, [open]);

    return (
        <div
            ref={rootRef}
            data-metadata-workspace-select-field={testId}
            className="relative inline-flex min-w-0 items-center gap-1.5 text-[11.5px] text-[color:var(--st-t3)]"
        >
            {label ? <span className="shrink-0">{label}</span> : null}
            <button
                type="button"
                data-metadata-workspace-select={testId}
                data-open={open ? 'true' : 'false'}
                disabled={disabled}
                onClick={() => setOpen(value => !value)}
                className="flex min-w-0 max-w-[240px] items-center gap-1.5 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2 py-1 text-[12px] text-[color:var(--st-t1)] outline-none hover:border-[color:var(--st-line2)] disabled:opacity-45"
            >
                <span className="truncate">{current}</span>
                <ChevronDown size={12} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open ? (
                <div
                    role="listbox"
                    data-metadata-workspace-select-menu={testId}
                    className="absolute left-0 top-full z-50 mt-1 max-h-[300px] w-max min-w-full max-w-[320px] overflow-y-auto rounded-xl border border-[color:var(--st-line)] bg-[var(--st-menu)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.28)]"
                >
                    {options.map(option => {
                        const active = option.value === value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                role="option"
                                aria-selected={active}
                                data-metadata-workspace-select-option={option.value}
                                onClick={() => {
                                    onChange(option.value);
                                    setOpen(false);
                                }}
                                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] leading-4 ${
                                    active
                                        ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                        : 'text-[color:var(--st-t2)] hover:bg-[var(--st-fill1)]'
                                }`}
                            >
                                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                                {active ? <Check size={12} className="shrink-0" /> : null}
                            </button>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
};
