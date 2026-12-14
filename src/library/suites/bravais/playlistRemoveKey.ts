// src/library/suites/bravais/playlistRemoveKey.ts
// 歌单「批量移除」模式的键盘规则（纯函数，便于单测）：Delete 进入、Esc 退出。
//
// 守卫（用户拍板）：
// - 只在歌单视图、且这一层是前台时生效；
// - 焦点在 input / textarea / select / 内容可编辑元素上时 Delete 不触发（正在写字）；
// - 有文字被选中时 Delete 不触发（那是「删掉选中的文字」，不是进入移除模式）；
// - 模式里再按 Delete 不重复进入（执行只认「移除所选」那颗按钮，避免误删）；
// - 按住不放的重复事件不理会。

export type PlaylistRemoveKeyInput = {
    key: string;
    repeat?: boolean;
    /** 已经处于移除模式。 */
    active: boolean;
    /** 当前这层是歌单视图（不是首页目录、专辑、歌手、搜索）。 */
    isPlaylistView: boolean;
    /** 焦点元素的 tagName（没有焦点给 null）。 */
    focusTag: string | null;
    /** 焦点元素内容可编辑（contenteditable）。 */
    focusEditable: boolean;
    /** 页面上有选中的文字。 */
    hasTextSelection: boolean;
};

export type PlaylistRemoveKeyAction = 'enter' | 'exit' | 'none';

const FORM_TAGS = new Set(['input', 'textarea', 'select']);

export const resolvePlaylistRemoveKey = (input: PlaylistRemoveKeyInput): PlaylistRemoveKeyAction => {
    if (input.repeat) return 'none';
    if (input.key === 'Escape') return input.active ? 'exit' : 'none';
    if (input.key !== 'Delete') return 'none';
    if (input.active || !input.isPlaylistView) return 'none';
    if (input.hasTextSelection || input.focusEditable) return 'none';
    if (FORM_TAGS.has((input.focusTag ?? '').toLowerCase())) return 'none';
    return 'enter';
};
