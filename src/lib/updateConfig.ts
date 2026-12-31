/**
 * Replaceable APK update source configuration.
 *
 * Defaults to a free static JSON manifest hosted alongside the repo
 * (e.g. GitHub Raw / GitHub Pages / Cloudflare Pages).
 * Override at build time using VITE_UPDATE_MANIFEST_URL and VITE_APK_SIGNER_SHA256.
 * NEVER place APK signing keystores, passwords, or private secrets here.
 */
export const APP_ID = "com.mostanad.translator";
export const CURRENT_WEB_VERSION_CODE = 3;
export const CURRENT_WEB_VERSION_NAME = "1.2";

export const DEFAULT_UPDATE_MANIFEST_URL: string = (
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_UPDATE_MANIFEST_URL) ||
  "https://raw.githubusercontent.com/mohamedtaher3511-hub/-/main/public/update-manifest.json"
).trim();

/**
 * Optional public SHA-256 certificate fingerprint (64 hex chars, no colons)
 * of the official release signing key. Note: On Android, AppUpdaterPlugin
 * also automatically compares downloaded APK signatures against the currently
 * installed APK signature to block re-signed or tampered APKs.
 */
export const EXPECTED_SIGNER_SHA256: string = (
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_APK_SIGNER_SHA256) ||
  ""
)
  .trim()
  .replace(/:/g, "")
  .toLowerCase();

export interface UpdateManifest {
  schemaVersion: number;
  applicationId: string;
  versionCode: number;
  versionName: string;
  releaseDate: string;
  changelogAr: string[];
  apkUrl: string;
  sha256: string;
  sizeBytes?: number;
  signerSha256?: string;
  manualUrl?: string;
}

const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/i;

export function isSafeHttpsUrl(raw: string): boolean {
  if (!raw || typeof raw !== "string") return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return false;
    if (PRIVATE_HOST_PATTERN.test(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function normalizeHexSha256(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/:/g, "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(cleaned) ? cleaned : null;
}

export function validateUpdateManifest(
  raw: unknown,
  expectedAppId = APP_ID
): { ok: true; manifest: UpdateManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "صيغة بيانات التحديث غير صالحة." };
  }
  const obj = raw as Record<string, unknown>;

  if (obj.applicationId !== expectedAppId) {
    return {
      ok: false,
      error: "بيانات التحديث تخص تطبيقاً مختلفاً (applicationId غير مطابق).",
    };
  }

  const versionCode = Number(obj.versionCode);
  if (!Number.isInteger(versionCode) || versionCode <= 0) {
    return { ok: false, error: "رقم الإصدار الداخلي (versionCode) غير صالح." };
  }

  const versionName = typeof obj.versionName === "string" ? obj.versionName.trim() : "";
  if (!versionName || versionName.length > 40) {
    return { ok: false, error: "اسم الإصدار (versionName) غير صالح." };
  }

  const releaseDate = typeof obj.releaseDate === "string" ? obj.releaseDate.trim() : "";

  const apkUrl = typeof obj.apkUrl === "string" ? obj.apkUrl.trim() : "";
  if (apkUrl && !isSafeHttpsUrl(apkUrl)) {
    return { ok: false, error: "رابط ملف APK يجب أن يكون HTTPS آمناً." };
  }

  const rawSha = typeof obj.sha256 === "string" ? obj.sha256.trim() : "";
  const sha256 = rawSha ? normalizeHexSha256(rawSha) : "";
  if (apkUrl && !sha256) {
    return {
      ok: false,
      error: "بصمة التحقق SHA-256 مفقودة أو غير صالحة في بيانات التحديث — تم رفض التحديث لحمايتك.",
    };
  }

  let signerSha256: string | undefined;
  if (obj.signerSha256 !== undefined && obj.signerSha256 !== "") {
    const parsedSigner = normalizeHexSha256(obj.signerSha256);
    if (!parsedSigner) {
      return { ok: false, error: "بصمة توقيع المطور (signerSha256) في بيانات التحديث غير صالحة." };
    }
    signerSha256 = parsedSigner;
  }

  const manualUrl = typeof obj.manualUrl === "string" ? obj.manualUrl.trim() : "";
  if (manualUrl && !isSafeHttpsUrl(manualUrl)) {
    return { ok: false, error: "رابط التحميل اليدوي يجب أن يكون HTTPS آمناً." };
  }

  const changelogAr = Array.isArray(obj.changelogAr)
    ? obj.changelogAr.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 30)
    : [];

  const sizeBytes =
    typeof obj.sizeBytes === "number" && Number.isFinite(obj.sizeBytes) && obj.sizeBytes > 0
      ? Math.round(obj.sizeBytes)
      : undefined;

  return {
    ok: true,
    manifest: {
      schemaVersion: Number(obj.schemaVersion) || 1,
      applicationId: expectedAppId,
      versionCode,
      versionName,
      releaseDate,
      changelogAr,
      apkUrl,
      sha256: sha256 || "",
      sizeBytes,
      signerSha256,
      manualUrl: manualUrl || undefined,
    },
  };
}
