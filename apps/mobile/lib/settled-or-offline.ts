import { onlineManager } from '@tanstack/react-query';

/**
 * Wait for a refetch, but not past the moment queries are paused.
 *
 * The token can run out during a pull-to-refresh with no network. The queries
 * are then paused (`query-persist.ts`), and a paused refetch does not settle
 * until the token is refreshed. The spinner waiting on it would stay up for as
 * long as the phone is offline.
 */
export function settledOrOffline(
  work: Promise<unknown>,
  online: Pick<typeof onlineManager, 'isOnline' | 'subscribe'> = onlineManager
): Promise<void> {
  if (!online.isOnline()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = online.subscribe((isOnline) => {
      if (!isOnline) done();
    });
    const done = () => {
      stop();
      resolve();
    };
    // A failed refresh settles too. The list reports the failure itself.
    work.then(done, done);
  });
}
