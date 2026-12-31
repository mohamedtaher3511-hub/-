export type LibraryItemKind = "original" | "translated" | "scan";

export interface LibraryItem {
  id: string;
  filename: string;
  kind: LibraryItemKind;
  mimeType: string;
  sizeBytes: number;
  sourceLang?: string;
  targetLang?: string;
  bilingual?: boolean;
  savedRelativePath?: string;
  savedUri?: string;
  previewHtml?: string | null;
  previewText?: string | null;
  createdAt: number;
  blob?: Blob;
}

const LIB_DB_NAME = "mostanad_library_v1";
const LIB_STORE = "items";
const MAX_LIBRARY_ITEMS = 60;

function openLibDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LIB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LIB_STORE)) {
        db.createObjectStore(LIB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function addLibraryItem(
  item: Omit<LibraryItem, "id" | "createdAt"> & { id?: string }
): Promise<LibraryItem> {
  const full: LibraryItem = {
    ...item,
    id: item.id || `lib-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };

  if (typeof indexedDB === "undefined") return full;
  try {
    const db = await openLibDb();
    const tx = db.transaction(LIB_STORE, "readwrite");
    const store = tx.objectStore(LIB_STORE);
    store.put(full);

    // Prune oldest beyond MAX_LIBRARY_ITEMS to keep storage healthy on low-RAM phones
    const allReq = store.getAll();
    await new Promise<void>((resolve) => {
      allReq.onsuccess = () => {
        const list = ((allReq.result as LibraryItem[]) || []).sort(
          (a, b) => b.createdAt - a.createdAt
        );
        if (list.length > MAX_LIBRARY_ITEMS) {
          for (const extra of list.slice(MAX_LIBRARY_ITEMS)) {
            store.delete(extra.id);
          }
        }
        resolve();
      };
      allReq.onerror = () => resolve();
    });

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore quota errors gracefully
  }
  return full;
}

export async function listLibraryItems(): Promise<LibraryItem[]> {
  if (typeof indexedDB === "undefined") return [];
  try {
    const db = await openLibDb();
    const tx = db.transaction(LIB_STORE, "readonly");
    const req = tx.objectStore(LIB_STORE).getAll();
    const list = await new Promise<LibraryItem[]>((resolve) => {
      req.onsuccess = () => resolve((req.result as LibraryItem[]) || []);
      req.onerror = () => resolve([]);
    });
    db.close();
    return list.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function deleteLibraryItem(id: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openLibDb();
    const tx = db.transaction(LIB_STORE, "readwrite");
    tx.objectStore(LIB_STORE).delete(id);
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function renameLibraryItem(id: string, nextName: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const cleaned = nextName.trim();
  if (!cleaned) return;
  try {
    const db = await openLibDb();
    const tx = db.transaction(LIB_STORE, "readwrite");
    const store = tx.objectStore(LIB_STORE);
    const req = store.get(id);
    await new Promise<void>((resolve) => {
      req.onsuccess = () => {
        const existing = req.result as LibraryItem | undefined;
        if (existing) {
          existing.filename = cleaned;
          store.put(existing);
        }
        resolve();
      };
      req.onerror = () => resolve();
    });
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}
