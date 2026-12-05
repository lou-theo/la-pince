// Past it, the task runs without its frame: a hidden page paints none, and would otherwise hold it until shown again (its timers may be slowed too).
const FALLBACK_MS = 200;

/** A task waiting for the next paint: `cancel` drops it, `flush` runs it at once if it has not run yet. */
export interface AfterPaint {
  readonly cancel: () => void;
  readonly flush: () => void;
}

/**
 * Runs `task` in a task of its own once the next frame is painted, so that the render it follows shows without waiting for it. A frame's callbacks
 * run before its paint: the task waits there for a timer, which falls after.
 */
export function afterNextPaint(task: () => void): AfterPaint {
  const timers: ReturnType<typeof setTimeout>[] = [];
  let done = false;
  const cancel = () => {
    done = true;
    cancelAnimationFrame(frame);
    timers.forEach((timer) => {
      clearTimeout(timer);
    });
  };
  const flush = () => {
    if (!done) {
      cancel();
      task();
    }
  };
  const frame = requestAnimationFrame(() => {
    timers.push(setTimeout(flush, 0));
  });
  timers.push(setTimeout(flush, FALLBACK_MS));
  return { cancel, flush };
}
