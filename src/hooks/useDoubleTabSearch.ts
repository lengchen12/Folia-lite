import { useEffect } from 'react';
import { toggleSearchBox } from '../stores/useSearchBoxStore';

// src/hooks/useDoubleTabSearch.ts
//
// 连按两次 Tab 呼出搜索框。
//
// 为什么不是双击 Ctrl：Ctrl 在系统层面被大量快捷键占用（输入法切换、Ctrl+空格…），
// 连按两次很容易被别的东西先吃掉。Tab 在这个应用里几乎没有全局绑定，代价可控。
//
// 但 Tab 本身是「移动焦点」的键，所以要有边界：
//   - 焦点在输入框/文本域/可编辑区里时完全不接管（那里 Tab 是换字段用的）；
//   - 带 Alt/Ctrl/Meta/Shift 的 Tab 不接管（那是别的导航语义）；
//   - 第一次按下不 preventDefault，让焦点照常走一格；只有 420 ms 内的第二次才拦下来。
//     这样即使误触，用户也只是焦点挪了一格，不会觉得键盘失灵。
const DOUBLE_PRESS_MS = 420;

const isEditableTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    if (target.isContentEditable) {
        return true;
    }
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
};

export const useDoubleTabSearch = (enabled = true): void => {
    useEffect(() => {
        if (!enabled) {
            return undefined;
        }
        let lastTabAt = 0;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Tab') {
                lastTabAt = 0;
                return;
            }
            if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
                lastTabAt = 0;
                return;
            }
            if (isEditableTarget(event.target)) {
                lastTabAt = 0;
                return;
            }
            const now = performance.now();
            if (now - lastTabAt <= DOUBLE_PRESS_MS) {
                lastTabAt = 0;
                event.preventDefault();
                event.stopPropagation();
                toggleSearchBox();
                return;
            }
            lastTabAt = now;
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [enabled]);
};
