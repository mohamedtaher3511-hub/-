import { App as CapApp } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share as CapShare } from "@capacitor/share";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { getSavedThemeId, resolveThemeById } from "./themeStore";

export function sanitizeOutputFilename(filename: string): string {
  const cleaned = filename
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  return cleaned || "document_ar";
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("Failed to read file bytes"));
    reader.readAsDataURL(blob);
  });
}

export type SaveFileResult = {
  saved: boolean;
  native: boolean;
  locationLabel: string;
  uri?: string;
};

/**
 * Saves a translated Blob to user-accessible storage on Android (Documents/ترجمة)
 * or triggers a standard browser download on web.
 */
export async function saveTranslatedFile(
  blob: Blob,
  filename: string
): Promise<SaveFileResult> {
  const safeName = sanitizeOutputFilename(filename);

  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = safeName;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return { saved: true, native: false, locationLabel: "التنزيلات" };
  }

  // Request public storage permission on older Android APIs (< 33) when applicable
  try {
    const status = await Filesystem.checkPermissions();
    if (status.publicStorage !== "granted") {
      await Filesystem.requestPermissions().catch(() => null);
    }
  } catch {
    // Scoped storage on Android 11+ does not require runtime permission for Documents
  }

  const base64Data = await blobToBase64(blob);
  const subPath = `MostanadTranslator/${safeName}`;

  try {
    const result = await Filesystem.writeFile({
      path: subPath,
      data: base64Data,
      directory: Directory.Documents,
      recursive: true,
    });
    return {
      saved: true,
      native: true,
      uri: result.uri,
      locationLabel: "المستندات / MostanadTranslator",
    };
  } catch {
    // Fallback to app external/cache directory if Documents write is blocked by OEM policy
    const fallback = await Filesystem.writeFile({
      path: safeName,
      data: base64Data,
      directory: Directory.Data,
      recursive: true,
    });
    return {
      saved: true,
      native: true,
      uri: fallback.uri,
      locationLabel: "ملفات التطبيق",
    };
  }
}

/**
 * Shares a translated file using Android's native Share sheet (via Cache FileProvider)
 * or the Web Share API when supported.
 */
export async function shareTranslatedFile(
  blob: Blob,
  filename: string,
  title = "مستند مترجم"
): Promise<boolean> {
  const safeName = sanitizeOutputFilename(filename);

  if (Capacitor.isNativePlatform()) {
    const base64Data = await blobToBase64(blob);
    const cached = await Filesystem.writeFile({
      path: safeName,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    await CapShare.share({
      title,
      text: safeName,
      url: cached.uri,
      dialogTitle: "مشاركة المستند المترجم",
    });
    return true;
  }

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const file = new File([blob], safeName, { type: blob.type || "application/octet-stream" });
    const navWithFiles = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
    };
    if (!navWithFiles.canShare || navWithFiles.canShare({ files: [file] })) {
      await navigator.share({
        title,
        text: safeName,
        files: [file],
      });
      return true;
    }
  }

  return false;
}

export async function configureNativeChrome(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const theme = resolveThemeById(getSavedThemeId());
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setBackgroundColor({ color: theme.canvas });
    await StatusBar.setStyle({ style: theme.isDark ? Style.Dark : Style.Light });
  } catch {
    // Ignore on unsupported webviews
  }
  try {
    await SplashScreen.hide({ fadeOutDuration: 200 });
  } catch {
    // Ignore if splash screen already hidden
  }
}

export function subscribeNativeLifecycle(handlers: {
  onBackButton: () => boolean; // return true if handled inside app, false to exit
  onResume?: () => void;
}): () => void {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  const handles: PluginListenerHandle[] = [];
  let disposed = false;

  void CapApp.addListener("backButton", () => {
    const handled = handlers.onBackButton();
    if (!handled) {
      void CapApp.exitApp();
    }
  }).then((h) => {
    if (disposed) {
      void h.remove();
    } else {
      handles.push(h);
    }
  });

  if (handlers.onResume) {
    void CapApp.addListener("appStateChange", (state) => {
      if (state.isActive) {
        handlers.onResume?.();
      }
    }).then((h) => {
      if (disposed) {
        void h.remove();
      } else {
        handles.push(h);
      }
    });
  }

  return () => {
    disposed = true;
    for (const h of handles) {
      void h.remove();
    }
  };
}
