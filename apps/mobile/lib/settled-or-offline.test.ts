import { afterEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryObserver, onlineManager } from '@tanstack/react-query';
import { settledOrOffline } from './settled-or-offline';

afterEach(() => onlineManager.setOnline(true));

describe('settledOrOffline', () => {
  it('waits for the refetch, whether it succeeds or fails', async () => {
    await expect(settledOrOffline(Promise.resolve(1))).resolves.toBeUndefined();
    await expect(settledOrOffline(Promise.reject(new Error('x')))).resolves.toBeUndefined();
  });

  it('lets go of a refetch that is paused when the token runs out', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 1 } } });
    let fail: (error: Error) => void = () => {};
    const observer = new QueryObserver<string[]>(client, {
      queryKey: ['tasks'],
      queryFn: () => new Promise<string[]>((_, reject) => (fail = reject)),
      initialData: ['saved'],
      staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => {});
    const refetch = observer.refetch();
    let refetchSettled = false;
    void refetch.then(() => (refetchSettled = true));
    const spinner = settledOrOffline(refetch);

    // What going offline does: pause the queries, then fail the request.
    onlineManager.setOnline(false);
    fail(new Error('JWT expired'));
    await spinner;
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The refetch itself is still waiting, and the saved rows are intact. A
    // `success` status is also what keeps the list in the saved snapshot.
    expect(refetchSettled).toBe(false);
    expect(observer.getCurrentResult()).toMatchObject({
      data: ['saved'],
      status: 'success',
      fetchStatus: 'paused',
    });
    unsubscribe();
    client.clear();
  });
});
