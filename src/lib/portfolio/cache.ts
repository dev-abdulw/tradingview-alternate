/**
 * Device-local cache for the portfolio (IndexedDB: trade history can outgrow
 * localStorage). Account data never leaves this browser except to the app's own
 * server. Falls back to memory when IndexedDB is unavailable (private mode, tests).
 */
export interface PortfolioCache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  clear(): Promise<void>;
}

export function memoryCache(): PortfolioCache {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => m.get(k) as T | undefined,
    set: async (k, v) => void m.set(k, v),
    clear: async () => m.clear(),
  };
}

const DB = "markets-portfolio";
const STORE = "kv";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
}

export function idbCache(): PortfolioCache {
  if (typeof indexedDB === "undefined") return memoryCache();
  let db: Promise<IDBDatabase> | null = null;
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    db ??= openDb();
    const store = (await db).transaction(STORE, mode).objectStore(STORE);
    return new Promise<T>((resolve, reject) => {
      const r = fn(store);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error("IndexedDB error"));
    });
  };
  return {
    get: async <T>(k: string) => (await tx<unknown>("readonly", (s) => s.get(k))) as T | undefined,
    set: async (k, v) => void (await tx("readwrite", (s) => s.put(v, k))),
    clear: async () => void (await tx("readwrite", (s) => s.clear())),
  };
}

let shared: PortfolioCache | null = null;
export const portfolioCache = () => (shared ??= idbCache());
