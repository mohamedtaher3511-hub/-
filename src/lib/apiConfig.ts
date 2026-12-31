import { Capacitor } from "@capacitor/core";

const DISALLOWED_PROD_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "10.0.2.2",
  "::1",
]);

function readRawBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  return typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
}

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  } catch {
    return false;
  }
}

export function getApiConfigIssue(): string | null {
  const raw = readRawBaseUrl();
  const native = isNativeApp();
  const isProd = Boolean(import.meta.env.PROD);

  if (!raw) {
    if (native) {
      return "لم يتم ضبط عنوان خادم الترجمة (VITE_API_BASE_URL) في نسخة التطبيق. يرجى بناء APK مع عنوان خادم HTTPS صحيح.";
    }
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return "عنوان خادم الترجمة (VITE_API_BASE_URL) غير صالح.";
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return "يجب أن يبدأ عنوان الخادم بـ https://.";
  }

  if ((native || isProd) && parsed.protocol !== "https:") {
    return "يتطلب التطبيق استخدام HTTPS فقط للاتصال بخادم الترجمة.";
  }

  if (native && isProd && DISALLOWED_PROD_HOSTS.has(parsed.hostname.toLowerCase())) {
    return "لا يمكن استخدام localhost كعنوان للخادم داخل نسخة APK الإنتاجية.";
  }

  if (parsed.search || parsed.hash) {
    return "عنوان خادم الترجمة يجب ألا يحتوي على معاملات استعلام أو وسوم.";
  }

  return null;
}

export function getApiBaseUrl(): string {
  const issue = getApiConfigIssue();
  if (issue) return "";
  return readRawBaseUrl();
}

export function resolveApiUrl(apiPath: string): string {
  const normalizedPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function buildApiHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "X-Requested-With": "MostanadTranslator",
    ...(extra ?? {}),
  };
}
