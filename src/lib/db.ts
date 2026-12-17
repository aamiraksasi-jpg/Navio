import { STORE_NAMES, type Schema } from './types';

const DB_NAME = 'fibernexa';
// v2: added 'areas' and 'pbos' stores.
// v3: added 'scanSheets' store for NAVIO SCAN sheet files.
// The upgrade only creates missing stores — existing records are never touched.
const DB_VERSION = 3;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORE_NAMES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
    request.onblocked = () => {
      dbPromise = null;
    };
  });
  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function getStore<K extends keyof Schema>(
  store: K,
  mode: IDBTransactionMode
): Promise<IDBObjectStore> {
  const db = await openDB();
  return db.transaction(store, mode).objectStore(store);
}

export async function getAll<K extends keyof Schema>(store: K): Promise<Schema[K][]> {
  const os = await getStore(store, 'readonly');
  return requestToPromise(os.getAll());
}

export async function get<K extends keyof Schema>(store: K, id: string): Promise<Schema[K] | undefined> {
  const os = await getStore(store, 'readonly');
  return requestToPromise(os.get(id));
}

export async function put<K extends keyof Schema>(store: K, value: Schema[K]): Promise<void> {
  const os = await getStore(store, 'readwrite');
  await requestToPromise(os.put(value));
}

export async function remove<K extends keyof Schema>(store: K, id: string): Promise<void> {
  const os = await getStore(store, 'readwrite');
  await requestToPromise(os.delete(id));
}

export async function bulkPut<K extends keyof Schema>(store: K, values: Schema[K][]): Promise<void> {
  if (values.length === 0) return;
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    for (const value of values) os.put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAll(): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAMES as string[], 'readwrite');
    for (const name of STORE_NAMES) tx.objectStore(name).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
