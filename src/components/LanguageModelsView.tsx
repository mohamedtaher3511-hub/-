import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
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

interface LanguageModelsViewProps {
  isOnline: boolean;
  onBack: () => void;
  onModelsChanged?: (models: ModelStatusItem[]) => void;
}

export default function LanguageModelsView({
  isOnline,
  onBack,
  onModelsChanged,
}: LanguageModelsViewProps) {
  const nativeAvailable = isOfflineEngineAvailable();
  const [models, setModels] = useState<ModelStatusItem[]>([]);
  const [totalStorageBytes, setTotalStorageBytes] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyCode, setBusyCode] = useState<string | null>(null);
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
        err instanceof Error ? err.message : "تعذر قراءة حالة نماذج اللغات على الجهاز."
      );
    } finally {
      setLoading(false);
    }
  }, [onModelsChanged]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const handleDownload = async (code: string) => {
    if (!nativeAvailable) {
      setErrorMsg("تنزيل نماذج اللغات المحلية متاح داخل تطبيق Android (APK) فقط.");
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

  return (
    <div dir="rtl" className="h-full w-full flex flex-col bg-[#F2F7F3] text-[#16241B]">
      {/* Header */}
      <header className="safe-area-top bg-white border-b border-[#D6E4DA] px-4 py-3 shrink-0">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="رجوع"
            className="min-h-[40px] px-2.5 rounded-xl text-[13.5px] font-medium text-[#5F7366] hover:text-[#16241B] hover:bg-[#E8F3EC] flex items-center gap-1 transition-colors cursor-pointer shrink-0"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
            <span>رجوع</span>
          </button>

          <h1 className="text-[16px] font-semibold text-[#16241B] truncate">
            نماذج اللغات (بدون نت)
          </h1>

          <button
            type="button"
            onClick={() => void loadModels()}
            disabled={loading || busyCode !== null}
            aria-label="تحديث حالة النماذج"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#2B7A56] hover:bg-[#E8F3EC] disabled:opacity-50 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Content */}
      <main className="flex-1 overflow-y-auto px-4 py-4 safe-area-bottom">
        <div className="max-w-xl mx-auto space-y-3">
          {!nativeAvailable && (
            <div className="rounded-2xl border border-[#DCE9DF] bg-[#FAFDFB] px-4 py-3 flex items-start gap-2.5 text-[12.5px] leading-relaxed text-[#5F7366]">
              <AlertCircle className="w-4 h-4 text-[#2B7A56] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                هذه الصفحة تدير نماذج Google ML Kit داخل تطبيق Android المثبّت (APK). أنت تتصفح الآن
                نسخة الويب؛ لا يمكن تنزيل نماذج محلية داخل المتصفح.
              </span>
            </div>
          )}

          {nativeAvailable && !isOnline && (
            <div className="rounded-2xl border border-[#DCE9DF] bg-[#FAFDFB] px-4 py-3 flex items-center gap-2.5 text-[12.5px] text-[#5F7366]">
              <WifiOff className="w-4 h-4 text-[#2B7A56] shrink-0" aria-hidden="true" />
              <span>بدون إنترنت — النماذج المحمّلة أدناه جاهزة للعمل. تنزيل نموذج جديد يحتاج اتصالاً.</span>
            </div>
          )}

          <div className="rounded-2xl border border-[#D6E4DA] bg-white px-4 py-3 flex items-center justify-between gap-2 text-[12.5px] text-[#5F7366]">
            <span className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#2B7A56] shrink-0" aria-hidden="true" />
              <span>تُحفظ النماذج على الجهاز ولا تُحذف عند إغلاق التطبيق</span>
            </span>
            {totalStorageBytes > 0 && (
              <span className="font-semibold text-[#16241B] tabular-nums whitespace-nowrap shrink-0">
                {(totalStorageBytes / (1024 * 1024)).toFixed(0)} MB
              </span>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-[#F2D5D4] bg-[#FDF2F2] px-4 py-2.5 flex items-start gap-2 text-[12.5px] text-[#9E3432]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {statusMsg && (
            <div
              role="status"
              className="rounded-2xl border border-[#C7DBCD] bg-[#E8F3EC] px-4 py-2.5 flex items-center gap-2 text-[12.5px] text-[#226345]"
            >
              <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{statusMsg}</span>
            </div>
          )}

          <div className="rounded-[24px] border border-[#D6E4DA] bg-white divide-y divide-[#E6EFE9] overflow-hidden">
            {loading && models.length === 0 ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-[13px] text-[#5F7366]">
                <Loader2 className="w-5 h-5 text-[#2B7A56] animate-spin" />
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
                    <div className="min-w-0 text-right">
                      <p className="text-[14.5px] font-medium text-[#16241B] truncate">
                        {info.nameAr}{" "}
                        <span className="text-[12px] text-[#5F7366] font-normal">
                          ({info.nameNative})
                        </span>
                      </p>
                      <p className="text-[12px] text-[#5F7366] mt-0.5 tabular-nums">
                        {item.builtIn
                          ? "جاهز دائماً · مدمج في ML Kit"
                          : item.downloaded
                            ? `محمّل وجاهز بدون نت · ${sizeLabel}`
                            : `غير محمّل · يتطلب تنزيل أول مرة (${sizeLabel})`}
                      </p>
                    </div>

                    <div className="shrink-0">
                      {item.builtIn ? (
                        <span className="min-h-[36px] px-3 text-[12.5px] font-medium text-[#2B7A56] flex items-center gap-1">
                          <Check className="w-4 h-4" aria-hidden="true" />
                          <span>جاهز</span>
                        </span>
                      ) : item.downloaded ? (
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.code)}
                          disabled={isBusy || busyCode !== null || !nativeAvailable}
                          aria-label={`حذف نموذج ${info.nameAr}`}
                          className="min-h-[38px] px-3 rounded-xl border border-[#E6EFE9] bg-[#F8FBF9] hover:bg-[#FDF2F2] hover:border-[#F2D5D4] hover:text-[#9E3432] text-[#5F7366] text-[12.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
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
                          className="min-h-[38px] px-3.5 rounded-xl bg-[#2B7A56] hover:bg-[#226345] text-white text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:bg-[#C7DBCD] disabled:text-[#5F7366] disabled:cursor-not-allowed"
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
        </div>
      </main>
    </div>
  );
}
