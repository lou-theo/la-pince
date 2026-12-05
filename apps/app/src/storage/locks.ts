/** Runs `run` alone among the windows of this app that ask for the lock `name`; at once, with no exclusion at all, where the browser has no locks. */
export function withLock<T>(name: string, run: () => Promise<T>): Promise<T> {
  // Missing from older browsers (Safari before 15.4), null in test environments, though the DOM types declare it.
  const locks = navigator.locks as LockManager | null | undefined;
  return locks === undefined || locks === null ? run() : locks.request(name, run);
}
