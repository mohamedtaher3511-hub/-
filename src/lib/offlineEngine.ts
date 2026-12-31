import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { isAndroidNativeApp } from "./apiConfig.ts";

export interface LanguageInfo {
  code: string;
  nameAr: string;
  nameNative: string;
  rtl: boolean;
}

export const SUPPORTED_LANGUAGES: LanguageInfo[] = [
  { code: "ar", nameAr: "العربية", nameNative: "العربية", rtl: true },
  { code: "en", nameAr: "الإنجليزية", nameNative: "English", rtl: false },
  { code: "fr", nameAr: "الفرنسية", nameNative: "Français", rtl: false },
  { code: "de", nameAr: "الألمانية", nameNative: "Deutsch", rtl: false },
  { code: "es", nameAr: "الإسبانية", nameNative: "Español", rtl: false },
  { code: "tr", nameAr: "التركية", nameNative: "Türkçe", rtl: false },
  { code: "it", nameAr: "الإيطالية", nameNative: "Italiano", rtl: false },
  { code: "ru", nameAr: "الروسية", nameNative: "Русский", rtl: false },
  { code: "zh", nameAr: "الصينية", nameNative: "中文", rtl: false },
  { code: "ja", nameAr: "اليابانية", nameNative: "日本語", rtl: false },
  { code: "pt", nameAr: "البرتغالية", nameNative: "Português", rtl: false },
  { code: "hi", nameAr: "الهندية", nameNative: "हिन्दी", rtl: false },
  { code: "ko", nameAr: "الكورية", nameNative: "한국어", rtl: false },
  { code: "nl", nameAr: "الهولندية", nameNative: "Nederlands", rtl: false },
  { code: "fa", nameAr: "الفارسية", nameNative: "فارسی", rtl: true },
];

export function getLanguageInfo(code: string): LanguageInfo {
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? {
      code,
      nameAr: code,
      nameNative: code,
      rtl: code === "ar" || code === "fa" || code === "ur" || code === "he",
    }
  );
}

export function isRtlLanguage(code: string): boolean {
  return getLanguageInfo(code).rtl;
}

export function formatModelSize(bytes: number, exact: boolean): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  const formatted = mb >= 10 ? mb.toFixed(0) : mb.toFixed(1);
  return exact ? `${formatted} ميجابايت` : `≈ ${formatted} ميجابايت`;
}

export interface ModelStatusItem {
  code: string;
  downloaded: boolean;
  builtIn?: boolean;
  sizeBytes: number;
  sizeExact: boolean;
  approximateSizeBytes: number;
}

export interface ModelsStatusResult {
  available: boolean;
  totalStorageBytes: number;
  models: ModelStatusItem[];
}

export interface PickedDocumentResult {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  base64: string;
}

export interface SavedDownloadResult {
  uri: string;
  displayName: string;
  relativePath: string;
  mimeType: string;
}

export interface TranslationProgressEvent {
  jobId: string;
  completed: number;
  total: number;
}

interface OfflineTranslatorNativePlugin {
  pickDocument(): Promise<PickedDocumentResult>;
  getModelsStatus(options?: { codes?: string[] }): Promise<ModelsStatusResult>;
  downloadModel(options: { language: string }): Promise<{
    ok: boolean;
    language: string;
    downloaded: boolean;
    builtIn?: boolean;
  }>;
  deleteModel(options: { language: string }): Promise<{
    ok: boolean;
    language: string;
    downloaded: boolean;
  }>;
  translateBatch(options: {
    sourceLang: string;
    targetLang: string;
    texts: string[];
    jobId?: string;
  }): Promise<{ translations: string[]; cancelled: boolean }>;
  cancelTranslation(options: { jobId: string }): Promise<{ ok: boolean }>;
  saveToDownloads(options: {
    filename: string;
    mimeType: string;
    base64: string;
  }): Promise<SavedDownloadResult>;
  openFile(options: { uri: string; mimeType: string }): Promise<{ ok: boolean }>;
  shareFile(options: {
    uri: string;
    mimeType: string;
    title?: string;
  }): Promise<{ ok: boolean }>;
  addListener(
    eventName: "translationProgress",
    listenerFunc: (event: TranslationProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const NativeOfflineTranslator = registerPlugin<OfflineTranslatorNativePlugin>("OfflineTranslator");

export function isOfflineEngineAvailable(): boolean {
  return isAndroidNativeApp();
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let chunk = "";
    for (let j = 0; j < slice.length; j++) {
      chunk += String.fromCharCode(slice[j]);
    }
    parts.push(chunk);
  }
  return window.btoa(parts.join(""));
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return uint8ArrayToBase64(new Uint8Array(buffer));
}

export function pickedDocumentToFile(doc: PickedDocumentResult): File {
  const bytes = base64ToUint8Array(doc.base64);
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  return new File([buffer], doc.name, {
    type: doc.mimeType || "application/octet-stream",
    lastModified: Date.now(),
  });
}

export async function pickDocumentWithSaf(): Promise<File | null> {
  if (!isOfflineEngineAvailable()) return null;
  try {
    const doc = await NativeOfflineTranslator.pickDocument();
    return pickedDocumentToFile(doc);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    const code = (err as { code?: string })?.code ?? "";
    if (
      code === "PICK_CANCELLED" ||
      msg.includes("إلغاء") ||
      msg.toLowerCase().includes("cancel")
    ) {
      return null;
    }
    throw new Error(msg || "تعذر فتح مدير الملفات على الجهاز.");
  }
}

export async function getOfflineModelsStatus(): Promise<ModelsStatusResult> {
  if (!isOfflineEngineAvailable()) {
    return {
      available: false,
      totalStorageBytes: 0,
      models: SUPPORTED_LANGUAGES.map((lang) => ({
        code: lang.code,
        downloaded: false,
        builtIn: lang.code === "en",
        sizeBytes: 0,
        sizeExact: false,
        approximateSizeBytes: lang.code === "en" ? 0 : 31 * 1024 * 1024,
      })),
    };
  }
  return NativeOfflineTranslator.getModelsStatus({
    codes: SUPPORTED_LANGUAGES.map((l) => l.code),
  });
}

export async function downloadOfflineModel(language: string): Promise<void> {
  if (!isOfflineEngineAvailable()) {
    throw new Error("تنزيل نماذج الترجمة المحلية متاح داخل تطبيق Android (APK) فقط.");
  }
  await NativeOfflineTranslator.downloadModel({ language });
}

export async function deleteOfflineModel(language: string): Promise<void> {
  if (!isOfflineEngineAvailable()) {
    throw new Error("إدارة نماذج الترجمة المحلية متاحة داخل تطبيق Android (APK) فقط.");
  }
  await NativeOfflineTranslator.deleteModel({ language });
}

export async function translateTextsOffline(
  sourceLang: string,
  targetLang: string,
  texts: string[],
  jobId: string,
  onProgress?: (completed: number, total: number) => void
): Promise<{ translations: string[]; cancelled: boolean }> {
  if (!isOfflineEngineAvailable()) {
    throw new Error("الترجمة المحلية بدون إنترنت (ML Kit) متاحة داخل تطبيق Android فقط.");
  }
  if (texts.length === 0) {
    return { translations: [], cancelled: false };
  }
  let handle: PluginListenerHandle | null = null;
  if (onProgress) {
    handle = await NativeOfflineTranslator.addListener("translationProgress", (ev) => {
      if (ev.jobId === jobId) {
        onProgress(ev.completed, ev.total);
      }
    }).catch(() => null);
  }
  try {
    return await NativeOfflineTranslator.translateBatch({
      sourceLang,
      targetLang,
      texts,
      jobId,
    });
  } finally {
    if (handle) {
      await handle.remove().catch(() => {});
    }
  }
}

export async function cancelOfflineTranslation(jobId: string): Promise<void> {
  if (!isOfflineEngineAvailable() || !jobId) return;
  await NativeOfflineTranslator.cancelTranslation({ jobId }).catch(() => {});
}

export async function saveTranslatedToDownloads(
  blob: Blob,
  filename: string
): Promise<SavedDownloadResult> {
  if (!isOfflineEngineAvailable()) {
    throw new Error("الحفظ التلقائي في Downloads/ترجمة متاح داخل تطبيق Android فقط.");
  }
  const base64 = await blobToBase64(blob);
  const mimeType = blob.type || guessMimeType(filename);
  return NativeOfflineTranslator.saveToDownloads({
    filename,
    mimeType,
    base64,
  });
}

export async function openSavedFileNative(uri: string, mimeType: string): Promise<void> {
  if (!isOfflineEngineAvailable()) {
    throw new Error("فتح الملف عبر تطبيقات الجهاز متاح داخل تطبيق Android فقط.");
  }
  await NativeOfflineTranslator.openFile({ uri, mimeType });
}

export async function shareSavedFileNative(
  uri: string,
  mimeType: string,
  title = "مشاركة المستند المترجم"
): Promise<void> {
  if (!isOfflineEngineAvailable()) {
    throw new Error("مشاركة الملف متاحة داخل تطبيق Android فقط.");
  }
  await NativeOfflineTranslator.shareFile({ uri, mimeType, title });
}

export function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (lower.endsWith(".pptx")) {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

export function buildTranslatedFilename(
  originalName: string,
  targetLang: string,
  bilingual: boolean
): string {
  const dot = originalName.lastIndexOf(".");
  const stem = dot > 0 ? originalName.slice(0, dot) : originalName;
  const ext = dot > 0 ? originalName.slice(dot) : "";
  const safeStem = stem.replace(/[\\/:*?"<>|]/g, "_").trim() || "document";
  const suffix = bilingual ? `translated_${targetLang}_bilingual` : `translated_${targetLang}`;
  return `${safeStem}_${suffix}${ext}`;
}
