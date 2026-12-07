/**
 * A task run one at a time: a call while it runs makes one more run after it, however many calls came, and a run that failed does not stop the
 * next.
 */
export function oneAtATime(task: () => Promise<void>): () => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  let waiting: Promise<void> | undefined;
  return () => {
    if (waiting === undefined) {
      waiting = last
        .catch(() => undefined)
        .then(() => {
          waiting = undefined;
          return task();
        });
      last = waiting;
    }
    return waiting;
  };
}
