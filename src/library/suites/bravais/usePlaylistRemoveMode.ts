// src/library/suites/bravais/usePlaylistRemoveMode.ts
// 歌单页的批量移除模式：进入 / 退出、选中集、键盘（Delete 进入、Esc 退出），以及「移除所选」那一次执行
// （带撤销的 toast）。只服务歌单——首页目录树的批量模式是另一份（useBravaisDirectoryPanel），两边不共用。
//
// 选中集存的是墙上的条目 key（与 layer.items / 列表行同一个键），执行时再换成 songId；
// 移除与撤销本身在 core/collection/playlistRemoval。

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalPlaylists } from '../../../services/localPlaylistService';
import { ratingOfPlaylist } from '../../../services/songRating';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { resolvePlaylistRemoveKey } from './playlistRemoveKey';
import type { PlaylistRemovalKind, PlaylistRemovalSnapshot } from '../../core/collection/playlistRemoval';
import { applyPlaylistRemoval, undoPlaylistRemoval } from './playlistRemovalRun';

const NO_SELECTION: ReadonlySet<string> = new Set();

/** 当前集合能当哪一类歌单来移除；null = 不是歌单（或歌单记录还没读到）。 */
export type PlaylistRemoveTarget = {
    playlistId: string;
    kind: PlaylistRemovalKind;
};

export type PlaylistRemoveModeArgs = {
    /** 集合页的会话键：换了就退出模式并清空选择（切换歌单不带着上一张的选择走）。 */
    sessionKey: string;
    /** 当前集合对应的本地歌单 id；不是歌单给 null。 */
    playlistId: string | null;
    /** 这一层现在是前台（不在前台时 Delete / Esc 都不响应）。 */
    isActive: boolean;
    /** 条目 key → songId；非歌曲条目或认不出时给 null。 */
    songIdOf: (itemKey: string) => string | null;
};

export type PlaylistRemoveMode = {
    /** 当前集合是本地歌单、记录也读到了：页头那颗「批量移除」才有意义。 */
    available: boolean;
    active: boolean;
    selected: ReadonlySet<string>;
    selectedCount: number;
    /** 这个条目能不能被选中（只有歌曲给勾）。 */
    selectable: (itemKey: string) => boolean;
    toggle: (itemKey: string) => void;
    enter: () => void;
    exit: () => void;
    toggleMode: () => void;
    remove: () => Promise<void>;
};

/** 键盘规则要的几样现场；全是可测的纯输入，不碰 DOM。 */
export type { PlaylistRemoveKeyInput, PlaylistRemoveKeyAction } from './playlistRemoveKey';

export const usePlaylistRemoveMode = ({
    sessionKey,
    playlistId,
    isActive,
    songIdOf,
}: PlaylistRemoveModeArgs): PlaylistRemoveMode => {
    const { t } = useTranslation();
    const [target, setTarget] = useState<PlaylistRemoveTarget | null>(null);
    const [active, setActive] = useState(false);
    const [selected, setSelected] = useState<ReadonlySet<string>>(NO_SELECTION);
    const running = useRef(false);

    // 歌单记录决定它是评分货架还是外部歌单（认法以磁盘上的 kind / builtinStars / 名字为准）。
    useEffect(() => {
        if (!playlistId) {
            setTarget(null);
            return;
        }
        let cancelled = false;
        void getLocalPlaylists().then(playlists => {
            if (cancelled) return;
            const playlist = playlists.find(entry => entry.id === playlistId);
            setTarget(playlist
                ? { playlistId: playlist.id, kind: ratingOfPlaylist(playlist) === null ? 'external' : 'rating' }
                : null);
        }).catch(() => {
            if (!cancelled) setTarget(null);
        });
        return () => { cancelled = true; };
    }, [playlistId]);

    // 切换歌单（或离开赛面）就退出并清空：选择集是按这张歌单的条目 key 记的，不能跟着走。
    useEffect(() => {
        setActive(false);
        setSelected(NO_SELECTION);
    }, [sessionKey]);

    const selectable = useCallback((itemKey: string) => Boolean(songIdOf(itemKey)), [songIdOf]);

    const enter = useCallback(() => {
        setSelected(NO_SELECTION);
        setActive(true);
    }, []);

    const exit = useCallback(() => {
        setActive(false);
        setSelected(NO_SELECTION);
    }, []);

    const toggleMode = useCallback(() => {
        setActive(current => {
            if (current) setSelected(NO_SELECTION);
            return !current;
        });
    }, []);

    const toggle = useCallback((itemKey: string) => {
        if (!songIdOf(itemKey)) return;
        setSelected(current => {
            const next = new Set(current);
            if (next.has(itemKey)) next.delete(itemKey);
            else next.add(itemKey);
            return next;
        });
    }, [songIdOf]);

    // Delete 进入 / Esc 退出：window 捕获阶段先拦，Esc 不会掉进墙自己的「离开集合」阶梯。
    useEffect(() => {
        if (!target || !isActive) return;
        const onKeyDown = (event: KeyboardEvent) => {
            const focus = document.activeElement as HTMLElement | null;
            const action = resolvePlaylistRemoveKey({
                key: event.key,
                repeat: event.repeat,
                active,
                isPlaylistView: true,
                focusTag: focus?.tagName ?? null,
                focusEditable: Boolean(focus?.isContentEditable),
                hasTextSelection: Boolean(window.getSelection()?.toString().trim()),
            });
            if (action === 'none') return;
            event.preventDefault();
            event.stopPropagation();
            if (action === 'enter') enter();
            else exit();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [active, enter, exit, isActive, target]);

    const run = useCallback(async () => {
        if (!target || !active || selected.size === 0 || running.current) return;
        const songIds = [...selected]
            .map(itemKey => songIdOf(itemKey))
            .filter((songId): songId is string => Boolean(songId));
        if (songIds.length === 0) return;

        running.current = true;
        try {
            const snapshot = await applyPlaylistRemoval(target.playlistId, songIds);
            setSelected(NO_SELECTION);
            if (!snapshot) {
                setStatusMessage({
                    type: 'info',
                    text: t('libraryBravaisCollection.removeNothing'),
                    nonce: Date.now(),
                    durationMs: 2200,
                });
                return;
            }
            setStatusMessage({
                type: 'success',
                text: t('libraryBravaisCollection.removeDone', { count: snapshot.songIds.length }),
                nonce: Date.now(),
                durationMs: 9000,
                actionLabel: t('libraryBravaisCollection.removeUndo'),
                onAction: () => {
                    void undoPlaylistRemoval(snapshot).then(() => {
                        setStatusMessage({
                            type: 'success',
                            text: t('libraryBravaisCollection.removeUndone'),
                            nonce: Date.now(),
                            durationMs: 1600,
                        });
                    }).catch(() => {
                        setStatusMessage({
                            type: 'error',
                            text: t('libraryBravaisCollection.removeUndoFailed'),
                            nonce: Date.now(),
                            durationMs: 3200,
                        });
                    });
                },
            });
        } catch {
            setStatusMessage({
                type: 'error',
                text: t('libraryBravaisCollection.removeFailed'),
                nonce: Date.now(),
                durationMs: 3200,
            });
        } finally {
            running.current = false;
        }
    }, [active, selected, songIdOf, t, target]);

    return {
        available: Boolean(target),
        active,
        selected,
        selectedCount: selected.size,
        selectable,
        toggle,
        enter,
        exit,
        toggleMode,
        remove: run,
    };
};
