/**
 * One query subscription shared by many components.
 *
 * `useQuery` builds an observer for each component that calls it. A task list
 * keeps over a hundred rows mounted, and each one built an observer for the
 * same project list as it scrolled into view. Here the first subscriber opens
 * one observer, the last one closes it, and everyone in between adds a
 * listener.
 *
 * Plain functions with no React in them, so the node tests cover them. The hook
 * on top is `useProjectById` in `task-queries.ts`.
 */
import {
  QueryObserver,
  type QueryClient,
  type QueryObserverOptions,
} from '@tanstack/react-query';

export interface SharedRows<T extends { id: string }> {
  /** For `useSyncExternalStore`. */
  subscribe: (listener: () => void) => () => void;
  /** The row with this id, or null. The same object until that row changes. */
  byId: (id: string | null | undefined) => T | null;
}

export function sharedRows<T extends { id: string }>(
  client: QueryClient,
  options: QueryObserverOptions<T[], Error, T[], T[], readonly unknown[]>
): SharedRows<T> {
  const listeners = new Set<() => void>();
  let close: (() => void) | null = null;
  let indexed: { rows: T[]; map: Map<string, T> } | null = null;

  return {
    subscribe(listener) {
      listeners.add(listener);
      // Opened by the first listener and closed by the last. A sign-out clears
      // the cache and unmounts every row, so the next account gets an observer
      // of its own.
      close ??= new QueryObserver(client, options).subscribe(() => {
        for (const l of [...listeners]) l();
      });
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          close?.();
          close = null;
        }
      };
    },
    byId(id) {
      if (!id) return null;
      const rows = client.getQueryData<T[]>(options.queryKey);
      if (!rows) return null;
      // Rebuilt only when the cached array is a new one.
      if (indexed?.rows !== rows) {
        indexed = { rows, map: new Map(rows.map((r) => [r.id, r])) };
      }
      return indexed.map.get(id) ?? null;
    },
  };
}
