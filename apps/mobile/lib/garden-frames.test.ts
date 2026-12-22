import { describe, expect, it, vi } from 'vitest';
import { createBlockingFence, createFramePacer, MAX_FENCE_WAIT_MS, MIN_FENCE_WAIT_MS } from './garden-frames';

/** A pacer with a hand-cranked clock and a GL thread that finishes when told. */
function setup() {
  let callbacks = new Map<number, (t: number) => void>();
  let id = 0;
  const waiting: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
  const draw = vi.fn();
  const onReady = vi.fn();
  const pacer = createFramePacer({
    draw,
    onReady,
    drawn: () => new Promise<void>((resolve, reject) => waiting.push({ resolve, reject })),
    requestFrame: (cb) => {
      callbacks.set(++id, cb);
      return id;
    },
    cancelFrame: (n) => callbacks.delete(n),
  });
  async function finish() {
    waiting.shift()?.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
  function vsync(t = 0) {
    const due = callbacks;
    callbacks = new Map();
    due.forEach((cb) => cb(t));
  }
  return {
    pacer,
    draw,
    onReady,
    /** Past the two frames every garden starts with. */
    async start() {
      pacer.invalidate();
      vsync();
      await finish();
      vsync();
      await finish();
      draw.mockClear();
    },
    /** One screen refresh. */
    vsync,
    /** The GL thread finishes the frame it has. */
    finish,
    async fail() {
      waiting.shift()?.reject(new Error('context gone'));
      await new Promise((r) => setTimeout(r, 0));
    },
    scheduled: () => callbacks.size,
  };
}

describe('createFramePacer', () => {
  it('draws one frame at a time however many refreshes pass', async () => {
    const s = setup();
    s.pacer.setLooping(true);
    for (let i = 0; i < 100; i++) s.vsync(i);
    expect(s.draw).toHaveBeenCalledTimes(1);
    await s.finish();
    for (let i = 0; i < 100; i++) s.vsync(i);
    expect(s.draw).toHaveBeenCalledTimes(2);
  });

  it('draws every refresh when the GPU keeps up', async () => {
    const s = setup();
    s.pacer.setLooping(true);
    for (let i = 0; i < 10; i++) {
      s.vsync(i);
      await s.finish();
    }
    expect(s.draw).toHaveBeenCalledTimes(10);
    expect(s.draw).toHaveBeenLastCalledWith(9, true);
  });

  it('draws a still garden once per change, then stops', async () => {
    const s = setup();
    await s.start();
    s.pacer.invalidate();
    s.pacer.invalidate();
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(1);
    expect(s.draw).toHaveBeenCalledWith(0, false);
    await s.finish();
    expect(s.scheduled()).toBe(0);
  });

  it('keeps a change that arrives mid-frame and draws it next', async () => {
    const s = setup();
    await s.start();
    s.pacer.invalidate();
    s.vsync();
    s.pacer.invalidate();
    s.pacer.invalidate();
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(1);
    await s.finish();
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(2);
    await s.finish();
    expect(s.scheduled()).toBe(0);
  });

  it('draws nothing while paused, and catches up after', async () => {
    const s = setup();
    s.pacer.setLooping(true);
    s.pacer.setPaused(true);
    s.pacer.invalidate();
    s.vsync();
    expect(s.draw).not.toHaveBeenCalled();
    s.pacer.setPaused(false);
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(1);
  });

  it('stopping the loop still draws a change that was waiting', () => {
    const s = setup();
    s.pacer.setLooping(true);
    s.pacer.invalidate();
    s.pacer.setLooping(false);
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(1);
  });

  it('carries on when the wait fails', async () => {
    const s = setup();
    s.pacer.setLooping(true);
    s.vsync();
    await s.fail();
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(2);
  });

  it('draws nothing after dispose, even when a frame finishes late', async () => {
    const s = setup();
    s.pacer.setLooping(true);
    s.vsync();
    s.pacer.dispose();
    await s.finish();
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(1);
    expect(s.scheduled()).toBe(0);
  });
});

describe('onReady', () => {
  it('waits until a second frame has been drawn, with the loop off', async () => {
    const s = setup();
    s.pacer.invalidate();
    s.vsync();
    await s.finish();
    expect(s.onReady).not.toHaveBeenCalled();
    s.vsync();
    expect(s.draw).toHaveBeenCalledTimes(2);
    expect(s.onReady).not.toHaveBeenCalled();
    await s.finish();
    expect(s.onReady).toHaveBeenCalledTimes(1);
    expect(s.scheduled()).toBe(0);
  });

  it('is called once, however many frames follow', async () => {
    const s = setup();
    s.pacer.setLooping(true);
    for (let i = 0; i < 6; i++) {
      s.vsync(i);
      await s.finish();
    }
    expect(s.onReady).toHaveBeenCalledTimes(1);
  });

  it('is not called when the scene is removed while its frame is being drawn', async () => {
    const s = setup();
    s.pacer.invalidate();
    s.vsync();
    await s.finish();
    s.vsync();
    s.pacer.dispose();
    await s.finish();
    expect(s.onReady).not.toHaveBeenCalled();
  });
});

describe('createBlockingFence', () => {
  /** A GL thread that takes `frameMs` per frame. Returns how long JS blocked each time. */
  async function run(frameMs: number, frames: number): Promise<number[]> {
    let clock = 0;
    let done = 0;
    const blocked: number[] = [];
    const fence = createBlockingFence({
      now: () => clock,
      sleep: async (ms) => void (clock += ms),
      flush: () => {
        const at = clock;
        clock = Math.max(clock, done);
        blocked.push(clock - at);
      },
    });
    for (let i = 0; i < frames; i++) {
      done = clock + frameMs;
      await fence();
    }
    return blocked;
  }

  it('never blocks when a frame is quicker than the shortest wait', async () => {
    expect(Math.max(...(await run(MIN_FENCE_WAIT_MS / 2, 20)))).toBe(0);
  });

  it('learns how long a slow frame takes, so JS is blocked for little of it', async () => {
    const blocked = await run(100, 60);
    expect(blocked[0]).toBeGreaterThan(80);
    const later = blocked.slice(1);
    expect(later.reduce((a, b) => a + b, 0) / later.length).toBeLessThan(10);
  });

  it('caps the wait', async () => {
    const blocked = await run(5000, 10);
    expect(blocked[9]).toBeGreaterThanOrEqual(5000 - MAX_FENCE_WAIT_MS);
  });
});
