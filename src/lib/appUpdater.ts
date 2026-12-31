import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { isAndroidNativeApp } from "./apiConfig.ts";
import {
  APP_ID,
  CURRENT_WEB_VERSION_CODE,
  CURRENT_WEB_VERSION_NAME,
  DEFAULT_UPDATE_MANIFEST_URL,
  EXPECTED_SIGNER_SHA256,
  isSafeHttpsUrl,
  validateUpdateManifest,
  type UpdateManifest,
} from "./updateConfig.ts";

export interface InstalledAppInfo {
  applicationId: string;
  versionCode: number;
  versionName: string;
  signerSha256: string;
  isNativeAndroid: boolean;
}

export interface UpdateDownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface VerifiedApkResult {
  verified: boolean;
  filePath: string;
  sha256: string;
  versionCode: number;
  versionName: string;
  sizeBytes: number;
  signerSha256: string;
}

export interface UpdateCheckResult {
  status: "up_to_date" | "update_available" | "offline" | "error";
  currentInfo: InstalledAppInfo;
  manifest?: UpdateManifest;
  error?: string;
  checkedAt: number;
}

interface AppUpdaterNativePlugin {
  getAppInfo(): Promise<{
    applicationId: string;
    versionCode: number;
    versionName: string;
    signerSha256: string;
  }>;
  openVodafoneCash(): Promise<{ opened: boolean; packageName?: string; reason?: string }>;
  openDialer(options: { code: string }): Promise<{ opened: boolean }>;
  setLauncherIconAlias(options: { iconId: string }): Promise<{ applied: boolean; iconId: string }>;
  downloadAndVerifyApk(options: {
    url: string;
    expectedSha256: string;
    expectedApplicationId: string;
    expectedMinVersionCode: number;
    expectedSignerSha256?: string;
  }): Promise<VerifiedApkResult>;
  cancelDownload(): Promise<{ ok: boolean }>;
  installVerifiedApk(options: { filePath: string }): Promise<{
    started: boolean;
    permissionRequired?: boolean;
  }>;
  addListener(
    eventName: "updateDownloadProgress",
    listenerFunc: (event: UpdateDownloadProgress) => void
  ): Promise<PluginListenerHandle>;
}

const NativeAppUpdater = registerPlugin<AppUpdaterNativePlugin>("AppUpdater");

const CUSTOM_MANIFEST_KEY = "mostanad_update_manifest_url";

export function loadSavedManifestUrl(): string {
  try {
    const saved = localStorage.getItem(CUSTOM_MANIFEST_KEY)?.trim() || "";
    if (saved && isSafeHttpsUrl(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_UPDATE_MANIFEST_URL;
}

export function saveCustomManifestUrl(url: string): void {
  try {
    const trimmed = url.trim();
    if (!trimmed) {
      localStorage.removeItem(CUSTOM_MANIFEST_KEY);
    } else if (isSafeHttpsUrl(trimmed)) {
      localStorage.setItem(CUSTOM_MANIFEST_KEY, trimmed);
    }
  } catch {
    // ignore storage errors
  }
}

export async function getInstalledAppInfo(): Promise<InstalledAppInfo> {
  if (!isAndroidNativeApp()) {
    return {
      applicationId: APP_ID,
      versionCode: CURRENT_WEB_VERSION_CODE,
      versionName: CURRENT_WEB_VERSION_NAME,
      signerSha256: EXPECTED_SIGNER_SHA256,
      isNativeAndroid: false,
    };
  }
  try {
    const info = await NativeAppUpdater.getAppInfo();
    return {
      applicationId: info.applicationId || APP_ID,
      versionCode: Number(info.versionCode) || CURRENT_WEB_VERSION_CODE,
      versionName: info.versionName || CURRENT_WEB_VERSION_NAME,
      signerSha256: (info.signerSha256 || "").toLowerCase(),
      isNativeAndroid: true,
    };
  } catch {
    return {
      applicationId: APP_ID,
      versionCode: CURRENT_WEB_VERSION_CODE,
      versionName: CURRENT_WEB_VERSION_NAME,
      signerSha256: EXPECTED_SIGNER_SHA256,
      isNativeAndroid: true,
    };
  }
}

export async function tryLaunchVodafoneCashApp(): Promise<{
  opened: boolean;
  reason?: string;
}> {
  if (!isAndroidNativeApp()) {
    return { opened: false, reason: "web" };
  }
  try {
    return await NativeAppUpdater.openVodafoneCash();
  } catch {
    return { opened: false, reason: "unavailable" };
  }
}

export async function tryOpenDialerUssd(code = "*9#"): Promise<boolean> {
  if (!isAndroidNativeApp()) {
    try {
      window.location.href = `tel:${encodeURIComponent(code)}`;
      return true;
    } catch {
      return false;
    }
  }
  try {
    const res = await NativeAppUpdater.openDialer({ code });
    return Boolean(res.opened);
  } catch {
    return false;
  }
}

export async function applyLauncherIconAlias(
  iconId: "default" | "happy_laugh" | "happy_smile" | "happy_open"
): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const res = await NativeAppUpdater.setLauncherIconAlias({ iconId });
    return Boolean(res.applied);
  } catch {
    return false;
  }
}

export async function checkForAppUpdate(manifestUrlOverride?: string): Promise<UpdateCheckResult> {
  const currentInfo = await getInstalledAppInfo();
  const checkedAt = Date.now();

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { status: "offline", currentInfo, checkedAt };
  }

  const targetUrl = (manifestUrlOverride || loadSavedManifestUrl()).trim();
  if (!isSafeHttpsUrl(targetUrl)) {
    return {
      status: "error",
      currentInfo,
      checkedAt,
      error: "رابط مصدر التحديثات غير مضبوط أو لا يستخدم HTTPS.",
    };
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    let res: Response;
    try {
      res = await fetch(`${targetUrl}${targetUrl.includes("?") ? "&" : "?"}t=${Date.now()}`, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
    } finally {
      window.clearTimeout(timer);
    }

    if (!res.ok) {
      return {
        status: "error",
        currentInfo,
        checkedAt,
        error: `تعذر جلب بيانات التحديث (HTTP ${res.status}).`,
      };
    }

    const json: unknown = await res.json();
    const validated = validateUpdateManifest(json, currentInfo.applicationId);
    if (!validated.ok) {
      return {
        status: "error",
        currentInfo,
        checkedAt,
        error: validated.error,
      };
    }

    const { manifest } = validated;

    // Cross-check signer pin if configured
    if (
      EXPECTED_SIGNER_SHA256 &&
      manifest.signerSha256 &&
      manifest.signerSha256 !== EXPECTED_SIGNER_SHA256
    ) {
      return {
        status: "error",
        currentInfo,
        checkedAt,
        error: "بصمة توقيع التحديث لا تطابق توقيع التطبيق الرسمي — تم رفض البيانات.",
      };
    }

    if (manifest.versionCode > currentInfo.versionCode) {
      return { status: "update_available", currentInfo, manifest, checkedAt };
    }
    return { status: "up_to_date", currentInfo, manifest, checkedAt };
  } catch (err: unknown) {
    const aborted = err instanceof DOMException && err.name === "AbortError";
    return {
      status: "error",
      currentInfo,
      checkedAt,
      error: aborted
        ? "انتهت مهلة فحص التحديثات. تحقق من الاتصال وحاول لاحقاً."
        : "تعذر الاتصال بمصدر التحديثات حالياً. يعمل التطبيق محلياً دون مشكلة.",
    };
  }
}

export async function downloadAndVerifyUpdateApk(
  manifest: UpdateManifest,
  currentVersionCode: number,
  onProgress?: (p: UpdateDownloadProgress) => void
): Promise<VerifiedApkResult> {
  if (!isAndroidNativeApp()) {
    throw new Error("التحقق وتثبيت APK مباشرة متاح داخل تطبيق Android فقط. استخدم رابط التحميل اليدوي.");
  }
  if (!manifest.apkUrl || !isSafeHttpsUrl(manifest.apkUrl)) {
    throw new Error("رابط ملف APK غير متوفر أو غير آمن.");
  }
  if (!manifest.sha256) {
    throw new Error("بصمة التحقق SHA-256 مفقودة — تم رفض التحميل لحمايتك.");
  }

  let handle: PluginListenerHandle | null = null;
  if (onProgress) {
    handle = await NativeAppUpdater.addListener("updateDownloadProgress", onProgress).catch(
      () => null
    );
  }
  try {
    return await NativeAppUpdater.downloadAndVerifyApk({
      url: manifest.apkUrl,
      expectedSha256: manifest.sha256,
      expectedApplicationId: manifest.applicationId,
      expectedMinVersionCode: currentVersionCode + 1,
      expectedSignerSha256: manifest.signerSha256 || EXPECTED_SIGNER_SHA256 || undefined,
    });
  } finally {
    if (handle) {
      await handle.remove().catch(() => {});
    }
  }
}

export async function cancelUpdateDownload(): Promise<void> {
  if (!isAndroidNativeApp()) return;
  await NativeAppUpdater.cancelDownload().catch(() => {});
}

export async function launchOfficialApkInstaller(filePath: string): Promise<{
  started: boolean;
  permissionRequired?: boolean;
}> {
  if (!isAndroidNativeApp()) {
    throw new Error("مثبّت الحزم متاح داخل تطبيق Android فقط.");
  }
  return NativeAppUpdater.installVerifiedApk({ filePath });
}
