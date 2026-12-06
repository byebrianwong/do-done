import { beforeEach, describe, expect, it, vi } from 'vitest';

const days = vi.fn();
let userId: string | undefined = 'user-1';

vi.mock('./supabase', () => ({
  getGarden: async () => ({ api: { days }, userId }),
}));

const { getGardenSnapshot, loadGarden, resetGarden, scheduleGardenRefresh, subscribeGarden } = await import('./garden');

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

beforeEach(() => {
  resetGarden();
  days.mockReset();
  userId = 'user-1';
});

describe('garden store', () => {
  it('starts loading, then holds the garden built from the days', async () => {
    expect(getGardenSnapshot().status).toBe('loading');
    days.mockResolvedValue({ data: [todayISO()], error: null });
    await loadGarden();
    const s = getGardenSnapshot();
    expect(s.status).toBe('ready');
    expect(s.state?.daysWorked).toBe(1);
    expect(s.state?.cherryStage).toBe(0);
  });

  it('says a first read failed, rather than showing an empty garden', async () => {
    days.mockResolvedValue({ data: [], error: new Error('boom') });
    await loadGarden();
    expect(getGardenSnapshot()).toEqual({ status: 'error', state: null });
  });

  it('keeps the garden it has when a later read fails', async () => {
    days.mockResolvedValueOnce({ data: [todayISO()], error: null });
    await loadGarden();
    days.mockResolvedValueOnce({ data: [], error: new Error('offline') });
    await loadGarden();
    expect(getGardenSnapshot().status).toBe('ready');
    expect(getGardenSnapshot().state?.daysWorked).toBe(1);
  });

  it('joins a read already in flight', async () => {
    days.mockResolvedValue({ data: [], error: null });
    await Promise.all([loadGarden(), loadGarden()]);
    expect(days).toHaveBeenCalledTimes(1);
  });

  it('does nothing when nobody is signed in', async () => {
    userId = undefined;
    await loadGarden();
    expect(days).not.toHaveBeenCalled();
    expect(getGardenSnapshot().status).toBe('loading');
  });

  it("ignores a read that finishes after sign-out, so one account never sees another's garden", async () => {
    let resolve!: (v: unknown) => void;
    days.mockReturnValue(new Promise((r) => (resolve = r)));
    const pending = loadGarden();
    await Promise.resolve();
    resetGarden();
    resolve({ data: [todayISO()], error: null });
    await pending;
    expect(getGardenSnapshot().status).toBe('loading');
  });

  it('re-reads once after a burst of writes', async () => {
    vi.useFakeTimers();
    days.mockResolvedValue({ data: [], error: null });
    scheduleGardenRefresh(1000);
    scheduleGardenRefresh(1000);
    scheduleGardenRefresh(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(days).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('tells subscribers when the garden changes', async () => {
    const seen = vi.fn();
    const off = subscribeGarden(seen);
    days.mockResolvedValue({ data: [todayISO()], error: null });
    await loadGarden();
    expect(seen).toHaveBeenCalled();
    off();
  });
});
