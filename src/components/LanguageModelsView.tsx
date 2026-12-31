import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  ScanText,
  Trash2,
  WifiOff,
} from "lucide-react";
import {
  deleteOfflineModel,
  downloadOfflineModel,
  formatModelSize,
  getLanguageInfo,
  getOfflineModelsStatus,
  isOfflineEngineAvailable,
  type ModelStatusItem,
} from "../lib/offlineEngine.ts";
import {
  deleteOcrModel,
  downloadOcrModel,
  formatBytesCompact,
  getOcrModelsStatus,
  OCR_LANGUAGES,
  type OcrModelStatus,
} from "../lib/ocrEngine.ts";

interface LanguageModelsViewProps {
  isOnline: boolean;
  onBack: () => void;
  initialSection?: "translate" | "ocr";
  onModelsChanged?: (models: ModelStatusItem[]) => void;
}

export default function LanguageModelsView({
  isOnline,
  onBack,
  initialSection = "translate",
  onModelsChanged,
}: LanguageModelsViewProps) {
  const nativeAvailable = isOfflineEngineAvailable();
  const [section, setSection] = useState<"translate" | "ocr">(initialSection);

  // ML Kit translation models state
  const [models, setModels] = useState<ModelStatusItem[]>([]);
  const [totalStorageBytes, setTotalStorageBytes] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  // Offline OCR models state
  const [ocrModels, setOcrModels] = useState<OcrModelStatus[]>([]);
  const [ocrLoading, setOcrLoading] = useState(true);
  const [ocrBusyCode, setOcrBusyCode] = useState<string | null>(null);
  const [ocrProgress, setOcrProgress] = useState<number>(0);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadModels = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await getOfflineModelsStatus();
      setModels(res.models);
      setTotalStorageBytes(res.totalStorageBytes || 0);
      onModelsChanged?.(res.models);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "تعذر قراءة حالة نماذج الترجمة على الجهاز."
      );
    } finally {
      setLoading(false);
    }
  }, [onModelsChanged]);

  const loadOcrModels = useCallback(async () => {
    setOcrLoading(true);
    try {
      const list = await getOcrModelsStatus();
      setOcrModels(list);
    } catch {
      setErrorMsg("تعذر قراءة حالة نماذج التعرف الضوئي (OCR).");
    } finally {
      setOcrLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
    void loadOcrModels();
  }, [loadModels, loadOcrModels]);

  const handleDownload = async (code: string) => {
    if (!nativeAvailable) {
      setErrorMsg("تنزيل نماذج الترجمة المحلية (ML Kit) متاح داخل تطبيق Android (APK) فقط.");
      return;
    }
    if (!isOnline) {
      setErrorMsg("يتطلب تنزيل نموذج لغة جديدة اتصالاً بالإنترنت لأول مرة فقط.");
      return;
    }
    setBusyCode(code);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await downloadOfflineModel(code);
      const info = getLanguageInfo(code);
      setStatusMsg(`تم تنزيل نموذج ${info.nameAr}. يعمل الآن بدون إنترنت.`);
      await loadModels();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "فشل تنزيل نموذج اللغة. تحقق من الإنترنت والمساحة المتاحة."
      );
    } finally {
      setBusyCode(null);
    }
  };

  const handleDelete = async (code: string) => {
    if (!nativeAvailable) return;
    setBusyCode(code);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await deleteOfflineModel(code);
      const info = getLanguageInfo(code);
      setStatusMsg(`تم حذف نموذج ${info.nameAr} من الجهاز.`);
      await loadModels();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "تعذر حذف نموذج اللغة.");
    } finally {
      setBusyCode(null);
    }
  };

  const handleDownloadOcr = async (code: string) => {
    if (!isOnline) {
      setErrorMsg("يتطلب تنزيل نموذج OCR اتصالاً بالإنترنت لأول مرة فقط.");
      return;
    }
    setOcrBusyCode(code);
    setOcrProgress(0);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await downloadOcrModel(code, (frac) => setOcrProgress(Math.round(frac * 100)));
      const info = OCR_LANGUAGES.find((l) => l.code === code);
      setStatusMsg(`تم تنزيل نموذج ${info?.nameAr ?? code} ويعمل الآن بدون إنترنت.`);
      await loadOcrModels();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "تعذر تنزيل نموذج OCR. تأكد من الإنترنت والمساحة."
      );
    } finally {
      setOcrBusyCode(null);
      setOcrProgress(0);
    }
  };

  const handleDeleteOcr = async (code: string) => {
    setOcrBusyCode(code);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await deleteOcrModel(code);
      const info = OCR_LANGUAGES.find((l) => l.code === code);
      setStatusMsg(`تم حذف نموذج ${info?.nameAr ?? code}.`);
      await loadOcrModels();
    } catch {
      setErrorMsg("تعذر حذف نموذج OCR.");
    } finally {
      setOcrBusyCode(null);
    }
  };

  const totalOcrBytes = ocrModels.reduce((sum, m) => sum + (m.downloaded ? m.sizeBytes : 0), 0);

  return (
    <div className="h-full w-full flex flex-col app-canvas">
      <header className="safe-area-top app-surface border-b app-border px-4 py-3 shrink-0">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="رجوع"
            className="min-h-[44px] px-2.5 rounded-xl text-[13.5px] font-medium app-muted hover:opacity-80 flex items-center gap-1 transition-opacity cursor-pointer shrink-0"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
            <span>رجوع</span>
          </button>

          <h1 className="text-[16px] font-semibold truncate">نماذج اللغات و OCR</h1>

          <button
            type="button"
            onClick={() => {
              void loadModels();
              void loadOcrModels();
            }}
            disabled={loading || ocrLoading || busyCode !== null || ocrBusyCode !== null}
            aria-label="تحديث حالة النماذج"
            className="min-h-[44px] min-w-[44px] rounded-xl app-accent-text hover:opacity-80 disabled:opacity-40 flex items-center justify-center transition-opacity cursor-pointer shrink-0"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading || ocrLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>

        {/* Segmented Control */}
        <div className="max-w-2xl mx-auto mt-2.5 grid grid-cols-2 gap-1 p-1 rounded-xl app-soft">
          <button
            type="button"
            onClick={() => {
              setSection("translate");
              setErrorMsg(null);
              setStatusMsg(null);
            }}
            className={`min-h-[38px] px-3 rounded-lg text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              section === "translate" ? "app-accent-btn" : "app-muted"
            }`}
          >
            <HardDrive className="w-4 h-4" aria-hidden="true" />
            <span>نماذج الترجمة</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSection("ocr");
              setErrorMsg(null);
              setStatusMsg(null);
            }}
            className={`min-h-[38px] px-3 rounded-lg text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              section === "ocr" ? "app-accent-btn" : "app-muted"
            }`}
          >
            <ScanText className="w-4 h-4" aria-hidden="true" />
            <span>نماذج OCR</span>
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-4 safe-area-bottom">
        <div className="max-w-2xl mx-auto space-y-3">
          {!isOnline && (
            <div className="rounded-2xl border app-border app-soft px-4 py-3 flex items-center gap-2.5 text-[12.5px] app-muted">
              <WifiOff className="w-4 h-4 app-accent-text shrink-0" aria-hidden="true" />
              <span>بدون إنترنت — النماذج المحمّلة جاهزة للعمل. تنزيل نموذج جديد يحتاج اتصالاً.</span>
            </div>
          )}

          {section === "translate" && !nativeAvailable && (
            <div className="rounded-2xl border app-border app-soft px-4 py-3 flex items-start gap-2.5 text-[12.5px] leading-relaxed app-muted">
              <AlertCircle className="w-4 h-4 app-accent-text shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                نماذج الترجمة المحلية (Google ML Kit) تعمل داخل تطبيق Android المثبّت (APK). أما
                نماذج OCR في التبويب الثاني فيمكن تنزيلها وتجربتها هنا وفي التطبيق.
              </span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border app-danger px-4 py-2.5 flex items-start gap-2 text-[12.5px]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {statusMsg && (
            <div
              role="status"
              className="rounded-2xl border app-border app-soft px-4 py-2.5 flex items-center gap-2 text-[12.5px] app-accent-text font-medium"
            >
              <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{statusMsg}</span>
            </div>
          )}

          {section === "translate" ? (
            <>
              <div className="rounded-2xl border app-border app-surface px-4 py-3 flex items-center justify-between gap-2 text-[12.5px] app-muted">
                <span>تُحفظ نماذج الترجمة على الجهاز ولا تُحذف عند إغلاق التطبيق</span>
                {totalStorageBytes > 0 && (
                  <span className="font-semibold tabular-nums whitespace-nowrap shrink-0">
                    {formatBytesCompact(totalStorageBytes)}
                  </span>
                )}
              </div>

              <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
                {loading && models.length === 0 ? (
                  <div className="py-12 flex flex-col items-center justify-center gap-2 text-[13px] app-muted">
                    <Loader2 className="w-5 h-5 app-accent-text animate-spin" />
                    <span>جاري التحقق من النماذج المحمّلة...</span>
                  </div>
                ) : (
                  models.map((item) => {
                    const info = getLanguageInfo(item.code);
                    const isBusy = busyCode === item.code;
                    const sizeLabel = item.builtIn
                      ? "مدمج في المحرك"
                      : item.downloaded
                        ? formatModelSize(item.sizeBytes || item.approximateSizeBytes, item.sizeExact)
                        : formatModelSize(item.approximateSizeBytes, false);

                    return (
                      <div
                        key={item.code}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-[14.5px] font-medium truncate">
                            {info.nameAr}{" "}
                            <span className="text-[12px] app-muted font-normal">
                              ({info.nameNative})
                            </span>
                          </p>
                          <p className="text-[12px] app-muted mt-0.5 tabular-nums">
                            {item.builtIn
                              ? "جاهز دائماً · مدمج في ML Kit"
                              : item.downloaded
                                ? `محمّل وجاهز بدون نت · ${sizeLabel}`
                                : `غير محمّل · ${sizeLabel}`}
                          </p>
                        </div>

                        <div className="shrink-0">
                          {item.builtIn ? (
                            <span className="min-h-[40px] px-3 text-[12.5px] font-medium app-accent-text flex items-center gap-1">
                              <Check className="w-4 h-4" aria-hidden="true" />
                              <span>جاهز</span>
                            </span>
                          ) : item.downloaded ? (
                            <button
                              type="button"
                              onClick={() => void handleDelete(item.code)}
                              disabled={isBusy || busyCode !== null || !nativeAvailable}
                              aria-label={`حذف نموذج ${info.nameAr}`}
                              className="min-h-[40px] px-3 rounded-xl border app-border app-soft text-[12.5px] font-medium flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-45"
                            >
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              )}
                              <span>حذف</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleDownload(item.code)}
                              disabled={isBusy || busyCode !== null || !nativeAvailable || !isOnline}
                              aria-label={`تنزيل نموذج ${info.nameAr}`}
                              className="min-h-[40px] px-3.5 rounded-xl app-accent-btn text-[12.5px] font-semibold flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <Download className="w-4 h-4" aria-hidden="true" />
                              )}
                              <span>تنزيل</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <>
              <div className="rounded-2xl border app-border app-surface px-4 py-3 flex items-center justify-between gap-2 text-[12.5px] app-muted">
                <span>
                  نماذج التعرف الضوئي المحلية (Tesseract LSTM) لترجمة ملفات PDF المصوّرة وسكان
                  الكاميرا بدون إنترنت بعد تنزيلها أول مرة.
                </span>
                {totalOcrBytes > 0 && (
                  <span className="font-semibold tabular-nums whitespace-nowrap shrink-0">
                    {formatBytesCompact(totalOcrBytes)}
                  </span>
                )}
              </div>

              <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
                {ocrLoading && ocrModels.length === 0 ? (
                  <div className="py-12 flex flex-col items-center justify-center gap-2 text-[13px] app-muted">
                    <Loader2 className="w-5 h-5 app-accent-text animate-spin" />
                    <span>جاري التحقق من نماذج OCR...</span>
                  </div>
                ) : (
                  OCR_LANGUAGES.map((lang) => {
                    const st = ocrModels.find((m) => m.code === lang.code);
                    const isDownloaded = Boolean(st?.downloaded);
                    const isBusy = ocrBusyCode === lang.code;
                    const sizeText = isDownloaded
                      ? formatBytesCompact(st?.sizeBytes || lang.approxBytes)
                      : `≈ ${formatBytesCompact(lang.approxBytes)}`;

                    return (
                      <div
                        key={lang.code}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-[14.5px] font-medium truncate">
                            {lang.nameAr}{" "}
                            <span className="text-[12px] app-muted font-normal">
                              ({lang.nameNative})
                            </span>
                          </p>
                          <p className="text-[12px] app-muted mt-0.5 tabular-nums">
                            {isBusy
                              ? `جاري التنزيل ${ocrProgress}%...`
                              : isDownloaded
                                ? `محمّل وجاهز بدون نت · ${sizeText}`
                                : `غير محمّل · ${sizeText}`}
                          </p>
                        </div>

                        <div className="shrink-0">
                          {isDownloaded ? (
                            <button
                              type="button"
                              onClick={() => void handleDeleteOcr(lang.code)}
                              disabled={isBusy || ocrBusyCode !== null}
                              aria-label={`حذف نموذج ${lang.nameAr}`}
                              className="min-h-[40px] px-3 rounded-xl border app-border app-soft text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                            >
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              )}
                              <span>حذف</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleDownloadOcr(lang.code)}
                              disabled={isBusy || ocrBusyCode !== null || !isOnline}
                              aria-label={`تنزيل نموذج ${lang.nameAr}`}
                              className="min-h-[40px] px-3.5 rounded-xl app-accent-btn text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <Download className="w-4 h-4" aria-hidden="true" />
                              )}
                              <span>تنزيل</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
