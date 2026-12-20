// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist, LocalPlaylistUnresolvedEntry } from '../../../src/types';

const service = vi.hoisted(() => ({
    getLocalPlaylists: vi.fn(),
    updateLocalPlaylist: vi.fn(),
    deleteLocalPlaylist: vi.fn(),
    LOCAL_PLAYLISTS_UPDATED_EVENT: 'folia-local-playlists-updated',
}));

vi.mock('../../../src/services/localPlaylistService', () => service);
vi.mock('../../../src/services/localMusicService', () => ({
    LOCAL_MUSIC_UPDATED_EVENT: 'folia-local-music-updated',
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
        i18n: { language: 'zh-CN' },
    }),
}));
vi.mock('../../../src/components/shared/TextInputDialog', () => ({
    default: ({
        isOpen,
        title,
        description,
        initialValue,
        confirmLabel,
        onClose,
        onConfirm,
    }: {
        isOpen: boolean;
        title: string;
        description?: string;
        initialValue?: string;
        confirmLabel?: string;
        onClose: () => void;
        onConfirm: (value: string) => Promise<void> | void;
    }) => (
        isOpen ? (
            <div data-testid="rename-dialog" data-title={title} data-description={description}>
                <input data-testid="rename-input" defaultValue={initialValue ?? ''} />
                <button
                    type="button"
                    data-testid="rename-confirm"
                    onClick={() => {
                        const input = document.querySelector('[data-testid="rename-input"]') as HTMLInputElement;
                        void Promise.resolve(onConfirm(input.value)).then(onClose, () => undefined);
                    }}
                >
                    {confirmLabel}
                </button>
                <button type="button" data-testid="rename-cancel" onClick={onClose}>cancel</button>
            </div>
        ) : null
    ),
}));
vi.mock('../../../src/components/shared/ConfirmDialog', () => ({
    default: ({
        isOpen,
        title,
        description,
        confirmText,
        confirmVariant,
        onConfirm,
        onClose,
    }: {
        isOpen: boolean;
        title: string;
        description?: string;
        confirmText?: string;
        confirmVariant?: string;
        onConfirm: () => void;
        onClose: () => void;
    }) => (
        isOpen ? (
            <div
                data-testid="delete-dialog"
                data-title={title}
                data-description={description}
                data-variant={confirmVariant}
            >
                <button type="button" data-testid="delete-confirm" onClick={onConfirm}>{confirmText}</button>
                <button type="button" data-testid="delete-cancel" onClick={onClose}>cancel</button>
            </div>
        ) : null
    ),
}));

import { PlaylistsPage } from '../../../src/components/modal/settings/pages/PlaylistsPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const unresolvedEntry = (path: string): LocalPlaylistUnresolvedEntry => ({
    path,
    durationSec: null,
    artist: null,
    title: null,
    addedAt: 1,
});

const playlist = (patch: Partial<LocalPlaylist> & Pick<LocalPlaylist, 'id' | 'name'>): LocalPlaylist => ({
    songIds: [],
    createdAt: Date.UTC(2026, 10, 1),
    updatedAt: Date.UTC(2026, 11, 10),
    kind: 'manual',
    ...patch,
});

const favorite = playlist({ id: 'favorite', name: 'Liked Songs', kind: 'favorite', isFavorite: true });
const builtinStar = playlist({ id: 'star-5', name: '5 Stars', builtin: true, builtinStars: 5 });

let store: LocalPlaylist[] = [];
let container: HTMLDivElement;
let root: Root;
let libraryEventCount = 0;
let playlistEventCount = 0;

const dispatchRecorded = () => {
    libraryEventCount += 1;
};

const dispatchPlaylistsRecorded = () => {
    playlistEventCount += 1;
};

const flush = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

const renderPage = async () => {
    await act(async () => {
        root.render(<PlaylistsPage />);
    });
    await flush();
};

const rowFor = (name: string): HTMLElement => {
    const row = Array.from(container.querySelectorAll<HTMLElement>('.st-row'))
        .find(candidate => candidate.textContent?.includes(name));
    if (!row) {
        throw new Error(`row not found: ${name}`);
    }
    return row;
};

const buttonWith = (scope: ParentNode, text: string): HTMLButtonElement | undefined => (
    Array.from(scope.querySelectorAll('button')).find(button => button.textContent?.trim() === text)
);

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    libraryEventCount = 0;
    playlistEventCount = 0;
    store = [favorite, builtinStar];
    service.getLocalPlaylists.mockImplementation(async () => store.map(item => ({ ...item, songIds: [...item.songIds] })));
    service.updateLocalPlaylist.mockImplementation(async (playlistId: string, updater: (current: LocalPlaylist) => LocalPlaylist) => {
        const index = store.findIndex(item => item.id === playlistId);
        if (index < 0) {
            return null;
        }
        store[index] = { ...updater(store[index]), updatedAt: Date.UTC(2026, 11, 11) };
        return store[index];
    });
    service.deleteLocalPlaylist.mockImplementation(async (playlistId: string) => {
        store = store.filter(item => item.id !== playlistId);
    });
    window.addEventListener('folia-local-music-updated', dispatchRecorded);
    window.addEventListener('folia-local-playlists-updated', dispatchPlaylistsRecorded);
});

afterEach(async () => {
    await act(async () => {
        root.unmount();
    });
    container.remove();
    window.removeEventListener('folia-local-music-updated', dispatchRecorded);
    window.removeEventListener('folia-local-playlists-updated', dispatchPlaylistsRecorded);
    vi.clearAllMocks();
});

describe('PlaylistsPage user playlists card', () => {
    it('always shows the user playlist card, with an empty state and no delete/rename on built-ins', async () => {
        await renderPage();

        expect(container.querySelector('#settings-myPlaylists')).not.toBeNull();
        expect(container.textContent).toContain('options.myPlaylists');
        expect(container.textContent).toContain('options.noUserPlaylists');
        expect(container.textContent).toContain('options.playlistOwnCaption');

        const builtinRow = rowFor('5 Stars');
        expect(buttonWith(builtinRow, 'localMusic.rename')).toBeUndefined();
        expect(buttonWith(builtinRow, 'localMusic.delete')).toBeUndefined();
        expect(builtinRow.querySelector('[role="switch"]')).not.toBeNull();
    });

    it('lists song count, unresolved entries, updated date and the hidden tag', async () => {
        const roadTrip = playlist({
            id: 'road-trip',
            name: 'Road Trip',
            songIds: ['s1', 's2', 's3'],
            unresolved: [unresolvedEntry('D:/missing.flac')],
        });
        const hiddenEmpty = playlist({
            id: 'hidden-empty',
            name: 'Quiet List',
            hidden: true,
            updatedAt: Date.UTC(2026, 9, 5),
        });
        store = [favorite, builtinStar, roadTrip, hiddenEmpty];

        await renderPage();

        const tripText = rowFor('Road Trip').textContent ?? '';
        expect(tripText).toContain('options.playlistOwnHint:{"count":3}');
        expect(tripText).toContain('options.playlistUnresolved:{"count":1}');
        expect(tripText).toContain('options.playlistUpdatedAt');
        expect(tripText).not.toContain('options.playlistHiddenTag');

        const emptyText = rowFor('Quiet List').textContent ?? '';
        expect(emptyText).toContain('options.playlistOwnHint:{"count":0}');
        expect(emptyText).toContain('options.playlistEmpty');
        expect(emptyText).toContain('options.playlistHiddenTag');
        expect(container.textContent).toContain('options.playlistOwnCount:{"count":2}');
    });

    it('renames a user playlist through the input dialog and notifies the library', async () => {
        const roadTrip = playlist({ id: 'road-trip', name: 'Road Trip', songIds: ['s1'] });
        store = [favorite, roadTrip];
        await renderPage();

        const renameButton = buttonWith(rowFor('Road Trip'), 'localMusic.rename');
        expect(renameButton).toBeDefined();
        await act(async () => {
            renameButton!.click();
        });

        const dialog = container.querySelector('[data-testid="rename-dialog"]') as HTMLElement;
        expect(dialog.dataset.title).toBe('localMusic.renameTitle');
        expect(dialog.dataset.description).toBe('options.renamePlaylistDesc');
        const input = container.querySelector('[data-testid="rename-input"]') as HTMLInputElement;
        expect(input.defaultValue).toBe('Road Trip');
        input.value = 'Night Drive';

        await act(async () => {
            (container.querySelector('[data-testid="rename-confirm"]') as HTMLButtonElement).click();
        });
        await flush();

        expect(service.updateLocalPlaylist).toHaveBeenCalledTimes(1);
        expect(service.updateLocalPlaylist).toHaveBeenCalledWith('road-trip', expect.any(Function));
        expect(service.deleteLocalPlaylist).not.toHaveBeenCalled();
        expect(container.querySelector('[data-testid="rename-dialog"]')).toBeNull();
        expect(rowFor('Night Drive').textContent).toContain('options.playlistOwnHint:{"count":1}');
        expect(playlistEventCount).toBe(1);
        expect(libraryEventCount).toBe(0);
    });

    it('hides a user playlist with the switch and notifies the library', async () => {
        const roadTrip = playlist({ id: 'road-trip', name: 'Road Trip', songIds: ['s1'] });
        store = [favorite, roadTrip];
        await renderPage();

        const row = rowFor('Road Trip');
        const toggle = row.querySelector('[role="switch"]') as HTMLButtonElement;
        expect(toggle.getAttribute('aria-checked')).toBe('true');

        await act(async () => {
            toggle.click();
        });
        await flush();

        expect(service.updateLocalPlaylist).toHaveBeenCalledWith('road-trip', expect.any(Function));
        expect(store[1].hidden).toBe(true);
        expect(rowFor('Road Trip').textContent).toContain('options.playlistHiddenTag');
        expect(playlistEventCount).toBe(1);
        expect(libraryEventCount).toBe(0);
    });

    it('asks before deleting: cancelling keeps the playlist, confirming removes it', async () => {
        const roadTrip = playlist({ id: 'road-trip', name: 'Road Trip', songIds: ['s1'] });
        store = [favorite, roadTrip];
        await renderPage();

        await act(async () => {
            buttonWith(rowFor('Road Trip'), 'localMusic.delete')!.click();
        });

        const dialog = container.querySelector('[data-testid="delete-dialog"]') as HTMLElement;
        expect(dialog.dataset.title).toBe('localMusic.deletePlaylist');
        expect(dialog.dataset.description).toContain('options.deletePlaylistConfirm');
        expect(dialog.dataset.description).toContain('Road Trip');
        expect(dialog.dataset.variant).toBe('danger');
        expect(service.deleteLocalPlaylist).not.toHaveBeenCalled();

        await act(async () => {
            (container.querySelector('[data-testid="delete-cancel"]') as HTMLButtonElement).click();
        });
        expect(container.querySelector('[data-testid="delete-dialog"]')).toBeNull();
        expect(rowFor('Road Trip')).not.toBeNull();
        expect(service.deleteLocalPlaylist).not.toHaveBeenCalled();

        await act(async () => {
            buttonWith(rowFor('Road Trip'), 'localMusic.delete')!.click();
        });
        await act(async () => {
            (container.querySelector('[data-testid="delete-confirm"]') as HTMLButtonElement).click();
        });
        await flush();

        expect(service.deleteLocalPlaylist).toHaveBeenCalledTimes(1);
        expect(service.deleteLocalPlaylist).toHaveBeenCalledWith('road-trip');
        expect(container.querySelector('[data-testid="delete-dialog"]')).toBeNull();
        expect(container.textContent).not.toContain('Road Trip');
        expect(container.textContent).toContain('options.noUserPlaylists');
        expect(playlistEventCount).toBe(1);
        expect(libraryEventCount).toBe(0);
    });

    it('reports a failed save in the group foot instead of closing silently', async () => {
        const roadTrip = playlist({ id: 'road-trip', name: 'Road Trip', songIds: ['s1'] });
        store = [favorite, roadTrip];
        service.updateLocalPlaylist.mockRejectedValueOnce(new Error('quota'));
        await renderPage();

        const toggle = rowFor('Road Trip').querySelector('[role="switch"]') as HTMLButtonElement;
        await act(async () => {
            toggle.click();
        });
        await flush();

        const alert = container.querySelector('[role="alert"]');
        expect(alert?.textContent).toContain('status.playlistSaveFailed');
        expect(store[1].hidden).not.toBe(true);
        expect(libraryEventCount).toBe(0);
        expect(playlistEventCount).toBe(0);
        expect(toggle.disabled).toBe(false);
    });

    it('keeps the rename dialog open with an error when the rename save fails', async () => {
        const roadTrip = playlist({ id: 'road-trip', name: 'Road Trip', songIds: ['s1'] });
        store = [favorite, roadTrip];
        service.updateLocalPlaylist.mockRejectedValueOnce(new Error('quota'));
        await renderPage();

        await act(async () => {
            buttonWith(rowFor('Road Trip'), 'localMusic.rename')!.click();
        });
        const input = container.querySelector('[data-testid="rename-input"]') as HTMLInputElement;
        input.value = 'Night Drive';

        await act(async () => {
            (container.querySelector('[data-testid="rename-confirm"]') as HTMLButtonElement).click();
        });
        await flush();

        expect(container.querySelector('[data-testid="rename-dialog"]')).not.toBeNull();
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('status.playlistSaveFailed');
        expect(rowFor('Road Trip')).not.toBeNull();
        expect(playlistEventCount).toBe(0);
        expect(libraryEventCount).toBe(0);
    });

    it('reports a failed load in the group foot', async () => {
        service.getLocalPlaylists.mockRejectedValueOnce(new Error('read failed'));
        await renderPage();

        expect(container.querySelector('[role="alert"]')?.textContent).toContain('status.playlistLoadFailed');
        expect(container.textContent).toContain('options.myPlaylists');
    });
});
