import { describe, expect, it } from 'vitest';
import { resolvePlaylistRemoveKey, type PlaylistRemoveKeyInput } from '@/library/suites/bravais/playlistRemoveKey';

const base: PlaylistRemoveKeyInput = {
    key: 'Delete',
    active: false,
    isPlaylistView: true,
    focusTag: 'div',
    focusEditable: false,
    hasTextSelection: false,
};

describe('resolvePlaylistRemoveKey', () => {
    it('歌单视图里按 Delete 进入移除模式', () => {
        expect(resolvePlaylistRemoveKey(base)).toBe('enter');
    });

    it('模式里按 Esc 退出，再按 Delete 不重复进入', () => {
        expect(resolvePlaylistRemoveKey({ ...base, active: true, key: 'Escape' })).toBe('exit');
        expect(resolvePlaylistRemoveKey({ ...base, active: true })).toBe('none');
        expect(resolvePlaylistRemoveKey({ ...base, active: false, key: 'Escape' })).toBe('none');
    });

    it('不是歌单视图时 Delete 不响应', () => {
        expect(resolvePlaylistRemoveKey({ ...base, isPlaylistView: false })).toBe('none');
    });

    it('焦点在输入框 / 文本域 / 可编辑元素上时不响应', () => {
        expect(resolvePlaylistRemoveKey({ ...base, focusTag: 'INPUT' })).toBe('none');
        expect(resolvePlaylistRemoveKey({ ...base, focusTag: 'textarea' })).toBe('none');
        expect(resolvePlaylistRemoveKey({ ...base, focusTag: 'select' })).toBe('none');
        expect(resolvePlaylistRemoveKey({ ...base, focusEditable: true })).toBe('none');
    });

    it('有文字被选中时不响应；按住不放的重复事件也不响应', () => {
        expect(resolvePlaylistRemoveKey({ ...base, hasTextSelection: true })).toBe('none');
        expect(resolvePlaylistRemoveKey({ ...base, repeat: true })).toBe('none');
    });
});
