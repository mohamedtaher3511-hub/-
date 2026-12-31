import { createWorker, OEM, type Worker as TesseractWorker } from "tesseract.js";

export interface OcrLanguageInfo {
  code: string;
  nameAr: string;
  nameNative: string;
  approxBytes: number;
  url: string;
  mapsToTranslateCode: string;
}

export const OCR_LANGUAGES: OcrLanguageInfo[] = [
  {
    code: "ara",
    nameAr: "العربية (OCR)",
    nameNative: "العربية",
    approxBytes: 2_500_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/ara.traineddata.gz",
    mapsToTranslateCode: "ar",
  },
  {
    code: "eng",
    nameAr: "الإنجليزية (OCR)",
    nameNative: "English",
    approxBytes: 4_100_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/eng.traineddata.gz",
    mapsToTranslateCode: "en",
  },
  {
    code: "fra",
    nameAr: "الفرنسية (OCR)",
    nameNative: "Français",
    approxBytes: 2_100_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/fra.traineddata.gz",
    mapsToTranslateCode: "fr",
  },
  {
    code: "deu",
    nameAr: "الألمانية (OCR)",
    nameNative: "Deutsch",
    approxBytes: 2_500_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/deu.traineddata.gz",
    mapsToTranslateCode: "de",
  },
  {
    code: "spa",
    nameAr: "الإسبانية (OCR)",
    nameNative: "Español",
    approxBytes: 2_300_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/spa.traineddata.gz",
    mapsToTranslateCode: "es",
  },
  {
    code: "tur",
    nameAr: "التركية (OCR)",
    nameNative: "Türkçe",
    approxBytes: 2_000_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/tur.traineddata.gz",
    mapsToTranslateCode: "tr",
  },
  {
    code: "ita",
    nameAr: "الإيطالية (OCR)",
    nameNative: "Italiano",
    approxBytes: 2_300_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/ita.traineddata.gz",
    mapsToTranslateCode: "it",
  },
  {
    code: "rus",
    nameAr: "الروسية (OCR)",
    nameNative: "Русский",
    approxBytes: 3_300_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/rus.traineddata.gz",
    mapsToTranslateCode: "ru",
  },
  {
    code: "fas",
    nameAr: "الفارسية (OCR)",
    nameNative: "فارسی",
    approxBytes: 2_400_000,
    url: "https://tessdata.projectnaptha.com/4.0.0_fast/fas.traineddata.gz",
    mapsToTranslateCode: "fa",
  },
];

export function translateCodeToOcrCode(code: string): string | null {
  const match = OCR_LANGUAGES.find((l) => l.mapsToTranslateCode === code);
  return match ? match.code : null;
}

export function getOcrLangInfo(code: string): OcrLanguageInfo | undefined {
  return OCR_LANGUAGES.find((l) => l.code === code);
}

export class OcrModelMissingError extends Error {
  readonly code = "OCR_MODEL_MISSING";
  readonly missingCodes: string[];

  constructor(missingCodes: string[]) {
    const names = missingCodes
      .map((c) => getOcrLangInfo(c)?.nameAr ?? c)
      .join(" و ");
    super(
      `نموذج التعرف الضوئي (${names}) غير محمّل بعد على الجهاز. نزّله مرة واحدة من صفحة نماذج اللغات ثم اعمل بدون إنترنت.`
    );
    this.name = "OcrModelMissingError";
    this.missingCodes = missingCodes;
  }
}

export interface OcrModelStatus {
  code: string;
  downloaded: boolean;
  sizeBytes: number;
  approxBytes: number;
  downloadedAt: number | null;
}

interface StoredOcrModel {
  code: string;
  data: Uint8Array;
  sizeBytes: number;
  downloadedAt: number;
}

const OCR_DB_NAME = "mostanad_ocr_models_v1";
const OCR_STORE = "models";

function openOcrDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(OCR_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OCR_STORE)) {
        db.createObjectStore(OCR_STORE, { keyPath: "code" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getOcrModelsStatus(): Promise<OcrModelStatus[]> {
  if (typeof indexedDB === "undefined") {
    return OCR_LANGUAGES.map((l) => ({
      code: l.code,
      downloaded: false,
      sizeBytes: 0,
      approxBytes: l.approxBytes,
      downloadedAt: null,
    }));
  }

  try {
    const db = await openOcrDb();
    const tx = db.transaction(OCR_STORE, "readonly");
    const store = tx.objectStore(OCR_STORE);
    const all = await new Promise<StoredOcrModel[]>((resolve) => {
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as StoredOcrModel[]) || []);
      req.onerror = () => resolve([]);
    });
    db.close();

    const byCode = new Map(all.map((m) => [m.code, m]));
    return OCR_LANGUAGES.map((l) => {
      const found = byCode.get(l.code);
      return {
        code: l.code,
        downloaded: Boolean(found && found.sizeBytes > 0),
        sizeBytes: found?.sizeBytes ?? 0,
        approxBytes: l.approxBytes,
        downloadedAt: found?.downloadedAt ?? null,
      };
    });
  } catch {
    return OCR_LANGUAGES.map((l) => ({
      code: l.code,
      downloaded: false,
      sizeBytes: 0,
      approxBytes: l.approxBytes,
      downloadedAt: null,
    }));
  }
}

export async function loadOcrModelBytes(code: string): Promise<Uint8Array | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openOcrDb();
    const tx = db.transaction(OCR_STORE, "readonly");
    const req = tx.objectStore(OCR_STORE).get(code);
    const found = await new Promise<StoredOcrModel | null>((resolve) => {
      req.onsuccess = () => resolve((req.result as StoredOcrModel) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    if (!found || !found.data) return null;
    return found.data instanceof Uint8Array ? found.data : new Uint8Array(found.data);
  } catch {
    return null;
  }
}

async function gunzipIfNeeded(bytes: Uint8Array): Promise<Uint8Array> {
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) return bytes;

  if (typeof DecompressionStream !== "undefined") {
    const safeBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([safeBuf]).stream().pipeThrough(ds);
    const decompressed = await new Response(stream).arrayBuffer();
    return new Uint8Array(decompressed);
  }

  throw new Error("المتصفح أو WebView على هذا الجهاز لا يدعم فك ضغط نماذج OCR (gzip).");
}

export async function downloadOcrModel(
  code: string,
  onProgress?: (fraction: number) => void
): Promise<OcrModelStatus> {
  const info = getOcrLangInfo(code);
  if (!info) {
    throw new Error("لغة OCR غير مدعومة.");
  }

  onProgress?.(0.05);
  const res = await fetch(info.url, { mode: "cors" });
  if (!res.ok) {
    throw new Error(`تعذر تنزيل نموذج ${info.nameAr}. تحقق من الاتصال بالإنترنت.`);
  }

  const totalHeader = Number(res.headers.get("Content-Length") || info.approxBytes);
  const reader = res.body?.getReader();
  let compressedBytes: Uint8Array;

  if (reader) {
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (totalHeader > 0) {
          onProgress?.(Math.min(0.85, (received / totalHeader) * 0.85));
        }
      }
    }
    compressedBytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      compressedBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    compressedBytes = new Uint8Array(await res.arrayBuffer());
  }

  onProgress?.(0.9);
  const rawTrainedData = await gunzipIfNeeded(compressedBytes);
  if (rawTrainedData.byteLength < 100_000) {
    throw new Error("تم تنزيل ملف نموذج غير مكتمل أو تالف.");
  }

  const record: StoredOcrModel = {
    code,
    data: rawTrainedData,
    sizeBytes: rawTrainedData.byteLength,
    downloadedAt: Date.now(),
  };

  const db = await openOcrDb();
  const tx = db.transaction(OCR_STORE, "readwrite");
  tx.objectStore(OCR_STORE).put(record);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  onProgress?.(1);

  return {
    code,
    downloaded: true,
    sizeBytes: record.sizeBytes,
    approxBytes: info.approxBytes,
    downloadedAt: record.downloadedAt,
  };
}

export async function deleteOcrModel(code: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openOcrDb();
  const tx = db.transaction(OCR_STORE, "readwrite");
  tx.objectStore(OCR_STORE).delete(code);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export interface OcrLineBox {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence: number;
}

export interface OcrPageResult {
  text: string;
  confidence: number;
  lines: OcrLineBox[];
  warning: string | null;
}

function getLocalOcrAssetUrl(relativePath: string): string {
  const base = typeof window !== "undefined" ? window.location.origin : "";
  return `${base}${relativePath.startsWith("/") ? relativePath : `/${relativePath}`}`;
}

export async function createOfflineOcrWorker(
  langCodes: string[],
  onProgress?: (fraction: number, statusText: string) => void
): Promise<TesseractWorker> {
  const uniqueCodes = Array.from(new Set(langCodes.filter(Boolean)));
  if (uniqueCodes.length === 0) {
    throw new Error("يرجى اختيار لغة واحدة على الأقل للتعرف الضوئي (OCR).");
  }

  const missing: string[] = [];
  const loadedLangs: Array<{ code: string; data: Uint8Array }> = [];

  for (const code of uniqueCodes) {
    const bytes = await loadOcrModelBytes(code);
    if (!bytes || bytes.byteLength === 0) {
      missing.push(code);
    } else {
      loadedLangs.push({ code, data: bytes });
    }
  }

  if (missing.length > 0) {
    throw new OcrModelMissingError(missing);
  }

  const worker = await createWorker(loadedLangs, OEM.LSTM_ONLY, {
    workerPath: getLocalOcrAssetUrl("/ocr/worker.min.js"),
    corePath: getLocalOcrAssetUrl("/ocr/core/tesseract-core-lstm.wasm.js"),
    gzip: false,
    cacheMethod: "none",
    workerBlobURL: false,
    logger: (msg) => {
      if (msg.status === "recognizing text" && typeof msg.progress === "number") {
        onProgress?.(msg.progress, "جاري استخراج النص من الصورة...");
      }
    },
  });

  return worker;
}

export function extractLinesFromOcrData(data: {
  text?: string;
  confidence?: number;
  blocks?: Array<{
    paragraphs?: Array<{
      lines?: Array<{
        text?: string;
        confidence?: number;
        bbox?: { x0: number; y0: number; x1: number; y1: number };
      }>;
    }>;
  }> | null;
}): OcrPageResult {
  const lines: OcrLineBox[] = [];
  if (Array.isArray(data.blocks)) {
    for (const block of data.blocks) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          const clean = (line.text || "").trim();
          if (!clean) continue;
          const b = line.bbox || { x0: 0, y0: 0, x1: 100, y1: 20 };
          lines.push({
            text: clean,
            x0: b.x0,
            y0: b.y0,
            x1: b.x1,
            y1: b.y1,
            confidence: typeof line.confidence === "number" ? line.confidence : 0,
          });
        }
      }
    }
  }

  const text = (data.text || lines.map((l) => l.text).join("\n")).trim();
  const confidence = typeof data.confidence === "number" ? Math.round(data.confidence) : 0;

  let warning: string | null = null;
  if (!text) {
    warning = "لم يتم العثور على نص واضح في هذه الصفحة أو الصورة.";
  } else if (confidence > 0 && confidence < 52) {
    warning = `جودة الصورة منخفضة (دقة التعرف التقريبية ${confidence}%). يُنصح بتصوير أوضح أو إضاءة أفضل.`;
  }

  return { text, confidence, lines, warning };
}

export async function recognizeImageOffline(
  image: HTMLCanvasElement | Blob | File | string,
  langCodes: string[],
  onProgress?: (fraction: number, statusText: string) => void
): Promise<OcrPageResult> {
  const worker = await createOfflineOcrWorker(langCodes, onProgress);
  try {
    const res = await worker.recognize(image, {}, { text: true, blocks: true });
    return extractLinesFromOcrData(res.data);
  } finally {
    await worker.terminate().catch(() => {});
  }
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`;
}
