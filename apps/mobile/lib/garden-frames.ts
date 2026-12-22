/**
 * Decides when the phone's garden draws, so it never gets ahead of expo-gl.
 *
 * expo-gl records GL calls on the JS thread and runs them later on a thread of
 * its own, from a queue with no limit. A loop that draws on every
 * `requestAnimationFrame` fills that queue whenever a frame takes longer to
 * draw than to record. The next call that has to wait for an answer, such as
 * compiling a shader, then blocks JS until the whole queue has been drawn.
 *
 * So one frame is drawn at a time. The next is recorded only after expo-gl
 * reports the last one drawn. On a fast GPU that is every frame, as before.
 *
 * Plain functions with the clock and the queue passed in, so the node suite
 * can test the rule.
 */

export interface FramePacerOptions {
  /** Record one frame. `animate` is false for a still redraw. */
  draw(timeMs: number, animate: boolean): void;
  /** Resolves once everything recorded so far has been drawn. */
  drawn(): Promise<void>;
  /**
   * Called once, when the garden is really on screen: after its second frame
   * has been drawn. The first can land before the surface is showing, so a
   * second is always drawn, even with the loop off. Never called after dispose.
   */
  onReady?(): void;
  requestFrame(cb: (timeMs: number) => void): number;
  cancelFrame(id: number): void;
}

export interface FramePacer {
  /** Something changed: draw it once. Several calls before a frame draw once. */
  invalidate(): void;
  /** Keep drawing frames, or stop after the one in progress. */
  setLooping(looping: boolean): void;
  /** Draw nothing at all, e.g. while the app is in the background. */
  setPaused(paused: boolean): void;
  dispose(): void;
}

export function createFramePacer(opts: FramePacerOptions): FramePacer {
  let frameId: number | null = null;
  let drawing = false;
  let dirty = false;
  let looping = false;
  let paused = false;
  let disposed = false;
  let framesDrawn = 0;

  function schedule() {
    if (disposed || paused || drawing || frameId !== null) return;
    if (!dirty && !looping) return;
    frameId = opts.requestFrame(tick);
  }

  function cancel() {
    if (frameId !== null) opts.cancelFrame(frameId);
    frameId = null;
  }

  function tick(timeMs: number) {
    frameId = null;
    dirty = false;
    drawing = true;
    opts.draw(timeMs, looping);
    const next = () => {
      drawing = false;
      // The scene can be removed while its frame is still being drawn. It must
      // not report ready then: Today would photograph the scene that replaced it.
      if (disposed) return;
      if (framesDrawn < 2) {
        framesDrawn++;
        if (framesDrawn === 1) dirty = true;
        else opts.onReady?.();
      }
      schedule();
    };
    // A failure still means the wait is over. Stopping for good would leave
    // the garden frozen on whatever it last drew.
    opts.drawn().then(next, next);
  }

  return {
    invalidate() {
      dirty = true;
      schedule();
    },
    setLooping(next) {
      looping = next;
      if (!looping && !dirty) cancel();
      schedule();
    },
    setPaused(next) {
      paused = next;
      if (paused) cancel();
      schedule();
    },
    dispose() {
      disposed = true;
      cancel();
    },
  };
}

export interface BlockingFenceOptions {
  /** Blocks until everything recorded so far has been drawn. */
  flush(): void;
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** Wait this long before the first blocking check. Half a frame at 60 Hz. */
export const MIN_FENCE_WAIT_MS = 8;
/** Never sleep longer than this between frames, however slow the last one was. */
export const MAX_FENCE_WAIT_MS = 1000;

/**
 * Turns a blocking "has it drawn yet?" into a wait that rarely blocks.
 *
 * It sleeps for about as long as the last frame took, then asks. If asking
 * still blocked, the sleep grows by the time it blocked for. If it didn't, the
 * sleep shrinks a little, so a garden that gets faster speeds up again.
 */
export function createBlockingFence({ flush, now, sleep }: BlockingFenceOptions): () => Promise<void> {
  let wait = MIN_FENCE_WAIT_MS;
  return async () => {
    await sleep(wait);
    const asked = now();
    flush();
    const blocked = now() - asked;
    wait = blocked > 2 ? Math.min(MAX_FENCE_WAIT_MS, wait + blocked) : Math.max(MIN_FENCE_WAIT_MS, wait * 0.9);
  };
}
