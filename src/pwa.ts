import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { Network } from "@capacitor/network";
import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(() => {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  });
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      setIsInstalled(true);
      return;
    }

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    let disposed = false;
    let netHandle: PluginListenerHandle | null = null;

    if (Capacitor.isNativePlatform()) {
      void Network.getStatus()
        .then((status) => {
          if (!disposed) setIsOnline(status.connected);
        })
        .catch(() => {});

      void Network.addListener("networkStatusChange", (status) => {
        if (!disposed) setIsOnline(status.connected);
      })
        .then((h) => {
          if (disposed) {
            void h.remove();
          } else {
            netHandle = h;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (netHandle) {
        void netHandle.remove();
      }
    };
  }, []);

  return isOnline;
}

export type CachedTranslatedDoc = {
  id: string;
  outputFilename: string;
  sizeBytes: number;
  blob: Blob;
  previewHtml: string | null;
  previewText: string | null;
  originalPreviewHtml: string | null;
  originalPreviewText: string | null;
  savedAt: number;
};

export type QueuedTranslationJob = {
  id: string;
  file: File;
  bilingual: boolean;
  queuedAt: number;
};

const DB_NAME = "mostanad_offline_v1";
const DB_VERSION = 2;
const STORE_NAME = "docs";
const QUEUE_STORE = "queue";

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveTranslatedDocOffline(doc: Omit<CachedTranslatedDoc, "id" | "savedAt">): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put({
      ...doc,
      id: "latest",
      savedAt: Date.now(),
    } satisfies CachedTranslatedDoc);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB quota errors
  }
}

export async function loadLatestOfflineDoc(): Promise<CachedTranslatedDoc | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get("latest");
    const result = await new Promise<CachedTranslatedDoc | null>((resolve) => {
      req.onsuccess = () => resolve((req.result as CachedTranslatedDoc) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function saveQueuedFileOffline(file: File, bilingual: boolean): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    tx.objectStore(QUEUE_STORE).put({
      id: "pending",
      file,
      bilingual,
      queuedAt: Date.now(),
    } satisfies QueuedTranslationJob);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors
  }
}

export async function loadQueuedFileOffline(): Promise<QueuedTranslationJob | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(QUEUE_STORE, "readonly");
    const req = tx.objectStore(QUEUE_STORE).get("pending");
    const result = await new Promise<QueuedTranslationJob | null>((resolve) => {
      req.onsuccess = () => resolve((req.result as QueuedTranslationJob) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearQueuedFileOffline(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    tx.objectStore(QUEUE_STORE).delete("pending");
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}
