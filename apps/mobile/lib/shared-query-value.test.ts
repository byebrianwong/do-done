import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sharedRows } from './shared-query-value';

type Row = { id: string; name: string };
const KEY = ['projects', 'list'] as const;

describe('sharedRows', () => {
  let client: QueryClient;
  const fetchRows = vi.fn<() => Promise<Row[]>>();

  beforeEach(() => {
    client = new QueryClient();
    fetchRows.mockReset().mockResolvedValue([{ id: 'a', name: 'Home' }]);
  });
  afterEach(() => client.clear());

  const open = () => sharedRows<Row>(client, { queryKey: KEY, queryFn: fetchRows });
  const observers = () => client.getQueryCache().find({ queryKey: KEY })?.getObserversCount() ?? 0;

  it('opens one observer however many rows subscribe, and closes it with the last', async () => {
    const rows = open();
    const offs = Array.from({ length: 100 }, () => rows.subscribe(() => {}));
    expect(observers()).toBe(1);
    await vi.waitFor(() => expect(rows.byId('a')?.name).toBe('Home'));
    expect(fetchRows).toHaveBeenCalledTimes(1);

    offs.slice(1).forEach((off) => off());
    expect(observers()).toBe(1);
    offs[0]();
    expect(observers()).toBe(0);
  });

  it('tells every listener, and a row that did not change keeps its object', async () => {
    client.setQueryData<Row[]>(KEY, [
      { id: 'a', name: 'Home' },
      { id: 'b', name: 'Work' },
    ]);
    const rows = open();
    const first = vi.fn();
    const second = vi.fn();
    rows.subscribe(first);
    rows.subscribe(second);
    const work = rows.byId('b');

    client.setQueryData<Row[]>(KEY, (old) =>
      old!.map((r) => (r.id === 'a' ? { ...r, name: 'House' } : r))
    );
    await vi.waitFor(() => expect(first).toHaveBeenCalled());
    expect(second).toHaveBeenCalled();
    expect(rows.byId('a')?.name).toBe('House');
    expect(rows.byId('b')).toBe(work);
  });

  it('answers null for no id, an unknown id, and an empty cache', () => {
    const rows = open();
    expect(rows.byId('a')).toBeNull();
    client.setQueryData<Row[]>(KEY, [{ id: 'a', name: 'Home' }]);
    expect(rows.byId(null)).toBeNull();
    expect(rows.byId('gone')).toBeNull();
  });

  it('works again after everyone has left and the cache was cleared', async () => {
    const rows = open();
    rows.subscribe(() => {})();
    client.clear();
    fetchRows.mockResolvedValue([{ id: 'z', name: 'Next account' }]);
    rows.subscribe(() => {});
    await vi.waitFor(() => expect(rows.byId('z')?.name).toBe('Next account'));
    expect(rows.byId('a')).toBeNull();
  });
});
