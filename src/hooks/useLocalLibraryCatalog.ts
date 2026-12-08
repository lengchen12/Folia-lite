import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LocalLibraryAssignment, LocalLibraryEntity } from '../types/localLibrary';
import { ensureLocalLibraryInitialized } from '../services/localLibraryCatalogService';
import { getLocalLibraryAssignments, getLocalLibraryEntities } from '../services/localLibraryEntityRepository';
import { startHistoryMaintenance } from '../services/history/historyMaintenance';

// src/hooks/useLocalLibraryCatalog.ts
// Refreshes the lightweight entity catalog whenever the owning local-song list changes.

export interface LocalLibraryCatalogSnapshot {
  entities: LocalLibraryEntity[];
  assignments: LocalLibraryAssignment[];
  ready: boolean;
  /** The catalog could not be read, and there is none from before: `ready` does not come by waiting. */
  failed: boolean;
  reload: () => Promise<void>;
}

export const useLocalLibraryCatalog = (refreshKey: unknown): LocalLibraryCatalogSnapshot => {
  const [catalog, setCatalog] = useState<Omit<LocalLibraryCatalogSnapshot, 'reload'>>({
    entities: [],
    assignments: [],
    ready: false,
    failed: false,
  });

  const reload = useCallback(async () => {
    await ensureLocalLibraryInitialized();
    const [entities, assignments] = await Promise.all([
      getLocalLibraryEntities(),
      getLocalLibraryAssignments(),
    ]);
    setCatalog({ entities, assignments, ready: true, failed: false });
  }, []);

  useEffect(() => {
    const cancelState = { cancelled: false };
    void (async () => {
      await ensureLocalLibraryInitialized();
      const [entities, assignments] = await Promise.all([
        getLocalLibraryEntities(),
        getLocalLibraryAssignments(),
      ]);
      if (!cancelState.cancelled) setCatalog({ entities, assignments, ready: true, failed: false });
      // The play history reads the record it replaces and sweeps detail older than three
      // years, once a session. It writes `local_music`, so it goes after the catalog above
      // rather than racing it; `startHistoryMaintenance` logs its own failures.
      if (!cancelState.cancelled) void startHistoryMaintenance();
    })().catch(error => {
      console.error('[LocalLibrary] Failed to load entity catalog', error);
      // A catalog read before stays the one in use.
      if (!cancelState.cancelled) setCatalog(current => (current.ready ? current : { ...current, failed: true }));
    });
    return () => {
      cancelState.cancelled = true;
    };
  }, [refreshKey, reload]);

  return useMemo(() => ({ ...catalog, reload }), [catalog, reload]);
};
