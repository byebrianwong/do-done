import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REQUEST_TIMEOUT_MS,
  STORAGE_TIMEOUT_MS,
  fetchWithTimeout,
  requestTimeoutMs,
} from './fetch-timeout';

/** A fetch that never answers unless its signal aborts. */
function hangingFetch() {
  const calls: AbortSignal[] = [];
  const fn = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init!.signal!;
    calls.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe('requestTimeoutMs', () => {
  it('gives storage requests the longer limit', () => {
    expect(
      requestTimeoutMs('https://x.supabase.co/storage/v1/object/task-attachments/a/b.wav')
    ).toBe(STORAGE_TIMEOUT_MS);
  });

  it('gives database and auth requests the ordinary limit', () => {
    expect(requestTimeoutMs('https://x.supabase.co/rest/v1/tasks')).toBe(REQUEST_TIMEOUT_MS);
    expect(
      requestTimeoutMs('https://x.supabase.co/auth/v1/token?grant_type=refresh_token')
    ).toBe(REQUEST_TIMEOUT_MS);
  });
});

describe('fetchWithTimeout', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fails a request that never answers once its limit passes', async () => {
    const { fn } = hangingFetch();
    const wrapped = fetchWithTimeout(fn, () => 1000);
    const result = wrapped('https://x.supabase.co/rest/v1/tasks').then(
      () => 'resolved',
      () => 'rejected'
    );
    await vi.advanceTimersByTimeAsync(999);
    let settled: string | undefined;
    void result.then((r) => (settled = r));
    await Promise.resolve();
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe('rejected');
  });

  it('passes an answer through and clears its timer', async () => {
    const ok = new Response('[]');
    const base = vi.fn(async () => ok) as unknown as typeof fetch;
    const wrapped = fetchWithTimeout(base, () => 1000);
    await expect(wrapped('https://x.supabase.co/rest/v1/tasks')).resolves.toBe(ok);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still aborts when the caller aborts its own signal', async () => {
    const { fn, calls } = hangingFetch();
    const wrapped = fetchWithTimeout(fn, () => 60_000);
    const caller = new AbortController();
    const result = wrapped('https://x.supabase.co/rest/v1/tasks', {
      signal: caller.signal,
    }).catch(() => 'rejected');
    caller.abort();
    expect(await result).toBe('rejected');
    expect(calls[0].aborted).toBe(true);
  });

  it('keeps the other request options', async () => {
    const base = vi.fn(async () => new Response('{}')) as unknown as typeof fetch;
    const wrapped = fetchWithTimeout(base, () => 1000);
    await wrapped('https://x.supabase.co/rest/v1/tasks', {
      method: 'POST',
      body: '{"title":"milk"}',
    });
    const init = (base as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"title":"milk"}');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
