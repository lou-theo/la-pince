import { vi } from 'vitest';

/** Makes the outbox of this phone refuse what it is handed, as a storage full or refused does. */
export function refuseOutbox(): void {
  const store = IDBObjectStore.prototype;
  const add = Reflect.get<IDBObjectStore, 'add'>(store, 'add');
  vi.spyOn(store, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'outbox') {
      throw new DOMException('full', 'QuotaExceededError');
    }
    return Reflect.apply<IDBObjectStore, typeof args, IDBRequest<IDBValidKey>>(add, this, args);
  });
}
