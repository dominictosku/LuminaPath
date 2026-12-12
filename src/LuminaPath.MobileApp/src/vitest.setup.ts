// Lightweight jsdom shims for browser APIs used by Ionic and offline caching.
import { registerAppIcons } from './app/shared/icons/register-icons';

registerAppIcons();

if (typeof Element !== 'undefined') {
  if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = () => undefined;
  }
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => undefined;
  }
}

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

if (typeof globalThis !== 'undefined' && !('indexedDB' in globalThis)) {
  const databases = new Map<string, Map<string, Map<string, unknown>>>();
  type KeyRange = { includes(key: string): boolean };
  Object.defineProperty(globalThis, 'IDBKeyRange', {
    configurable: true,
    value: {
      bound: (lower: string, upper: string): KeyRange => ({ includes: (key) => lower <= key && key <= upper }),
    },
  });

  const makeRequest = <T>(compute: () => T): IDBRequest<T> => {
    const req = {
      result: undefined as unknown as T,
      error: null,
      onsuccess: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
      onerror: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
    } as unknown as IDBRequest<T>;

    queueMicrotask(() => {
      try {
        (req as { result: T }).result = compute();
        req.onsuccess?.call(req, new Event('success'));
      } catch (error) {
        (req as { error: DOMException | null }).error = error as DOMException;
        req.onerror?.call(req, new Event('error'));
      }
    });

    return req;
  };

  const fakeIndexedDB = {
    open(name: string): IDBOpenDBRequest {
      let stores = databases.get(name);
      const isNew = !stores;
      if (!stores) {
        stores = new Map<string, Map<string, unknown>>();
        databases.set(name, stores);
      }

      const db = {
        objectStoreNames: {
          contains: (storeName: string) => stores!.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          if (!stores!.has(storeName)) {
            stores!.set(storeName, new Map<string, unknown>());
          }
          return {};
        },
        transaction: (storeName: string) => ({
          objectStore: () => {
            const store = stores!.get(storeName) ?? new Map<string, unknown>();
            stores!.set(storeName, store);
            return {
              get: (key: string) => makeRequest(() => structuredClone(store.get(key))),
              put: (value: unknown, key: string) =>
                makeRequest(() => {
                  store.set(key, structuredClone(value));
                  return key;
                }),
              delete: (key: string | KeyRange) =>
                makeRequest(() => {
                  if (typeof key === 'string') store.delete(key);
                  else for (const item of store.keys()) if (key.includes(item)) store.delete(item);
                  return undefined;
                }),
              clear: () =>
                makeRequest(() => {
                  store.clear();
                  return undefined;
                }),
              getAllKeys: (range?: KeyRange) => makeRequest(() => [...store.keys()].filter((key) => !range || range.includes(key))),
              getAll: (range?: KeyRange) => makeRequest(() =>
                [...store.entries()].filter(([key]) => !range || range.includes(key)).map(([, value]) => structuredClone(value))),
            };
          },
        }),
      } as unknown as IDBDatabase;

      const openReq = {
        result: db,
        error: null,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onblocked: null as ((ev: Event) => void) | null,
      } as unknown as IDBOpenDBRequest;

      queueMicrotask(() => {
        if (isNew) {
          openReq.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
        }
        openReq.onsuccess?.(new Event('success'));
      });

      return openReq;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: fakeIndexedDB,
  });
}
