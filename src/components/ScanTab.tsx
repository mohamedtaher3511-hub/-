import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  Copy,
  Download,
  HardDrive,
  Image as ImageIcon,
  Languages,
  Loader2,
  ScanText,
  X,
} from "lucide-react";
import {
  getOcrModelsStatus,
  OCR_LANGUAGES,
  OcrModelMissingError,
  recognizeImageOffline,
  type OcrModelStatus,
} from "../lib/ocrEngine.ts";
import {
  getLanguageInfo,
  isOfflineEngineAvailable,
  isRtlLanguage,
  saveTranslatedToDownloads,
  translateTextsOffline,
} from "../lib/offlineEngine.ts";
import { saveTranslatedFile } from "../lib/native.ts";
import { addLibraryItem } from "../lib/libraryStore.ts";

interface ScanTabProps {
  targetLang: string;
  onOpenOcrModels: () => void;
  onLibraryChanged: () => void;
}

export default function ScanTab({
  targetLang,
  onOpenOcrModels,
  onLibraryChanged,
}: ScanTabProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedLangs, setSelectedLangs] = useState<string[]>(["ara", "eng"]);
  const [ocrStatuses, setOcrStatuses] = useState<OcrModelStatus[]>([]);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);

  const [runningOcr, setRunningOcr] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStatusText, setOcrStatusText] = useState("");
  const [extractedText, setExtractedText] = useState("");
  const [confidence, setConfidence] = useState<number | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingOcrModel, setMissingOcrModel] = useState(false);

  const [translating, setTranslating] = useState(false);
  const [translatedText, setTranslatedText] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);

  const loadStatuses = async () => {
    const list = await getOcrModelsStatus();
    setOcrStatuses(list);
  };

  useEffect(() => {
    void loadStatuses();
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleLang = (code: string) => {
    setSelectedLangs((prev) => {
      if (prev.includes(code)) {
        return prev.length > 1 ? prev.filter((c) => c !== code) : prev;
      }
      return [...prev, code];
    });
  };

  const handleImagePicked = (file: File | undefined | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setErrorMsg("يرجى اختيار ملف صورة صالح (JPG / PNG / WebP).");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg("الحد الأقصى لحجم الصورة هو 15 ميجابايت.");
      return;
    }
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    setSelectedImage(file);
    setImagePreviewUrl(URL.createObjectURL(file));
    setExtractedText("");
    setTranslatedText("");
    setWarningMsg(null);
    setErrorMsg(null);
    setMissingOcrModel(false);
    setConfidence(null);
    setSavedPath(null);
  };

  const handleRunOcr = async () => {
    if (!selectedImage) return;
    setRunningOcr(true);
    setOcrProgress(0);
    setOcrStatusText("جاري تشغيل محرك OCR المحلي...");
    setErrorMsg(null);
    setWarningMsg(null);
    setMissingOcrModel(false);
    setTranslatedText("");
    setSavedPath(null);

    try {
      const res = await recognizeImageOffline(selectedImage, selectedLangs, (frac, label) => {
        setOcrProgress(Math.round(frac * 100));
        setOcrStatusText(label);
      });
      setExtractedText(res.text);
      setConfidence(res.confidence);
      if (res.warning) setWarningMsg(res.warning);

      if (res.text) {
        const txtBlob = new Blob([res.text], { type: "text/plain;charset=utf-8" });
        await addLibraryItem({
          filename: `${selectedImage.name.replace(/\.[^.]+$/, "")}_scan.txt`,
          kind: "scan",
          mimeType: "text/plain",
          sizeBytes: txtBlob.size,
          previewText: res.text,
          blob: txtBlob,
        });
        onLibraryChanged();
      }
      await loadStatuses();
    } catch (err: unknown) {
      if (err instanceof OcrModelMissingError) {
        setMissingOcrModel(true);
        setErrorMsg(err.message);
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "تعذر استخراج النص من الصورة. جرب صورة أوضح."
        );
      }
    } finally {
      setRunningOcr(false);
    }
  };

  const handleTranslateExtracted = async () => {
    if (!extractedText.trim()) return;
    setErrorMsg(null);
    if (!isOfflineEngineAvailable()) {
      setErrorMsg(
        "الترجمة المحلية للنص المستخرج تعمل داخل تطبيق Android (APK) عبر Google ML Kit."
      );
      return;
    }
    setTranslating(true);
    try {
      const lines = extractedText.split(/\n+/).filter((l) => l.trim().length > 0);
      const srcCode = selectedLangs.includes("eng") ? "en" : "ar";
      const res = await translateTextsOffline(
        srcCode,
        targetLang,
        lines,
        `scan-tr-${Date.now()}`
      );
      setTranslatedText(res.translations.join("\n"));
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "فشلت ترجمة النص المستخرج. تحقق من نماذج اللغات."
      );
    } finally {
      setTranslating(false);
    }
  };

  const handleSaveTextFile = async (content: string, suffix: string) => {
    if (!content.trim()) return;
    const base = selectedImage?.name.replace(/\.[^.]+$/, "") || "scan";
    const filename = `${base}_${suffix}.txt`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    try {
      if (isOfflineEngineAvailable()) {
        const saved = await saveTranslatedToDownloads(blob, filename);
        setSavedPath(saved.relativePath);
      } else {
        const res = await saveTranslatedFile(blob, filename);
        setSavedPath(res.locationLabel);
      }
    } catch {
      setErrorMsg("تعذر حفظ الملف النصي.");
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setErrorMsg("تعذر النسخ إلى الحافظة.");
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">سكان المستندات (OCR)</h1>
          <p className="text-[12.5px] app-muted mt-0.5">
            التقاط صورة بالكاميرا أو المعرض وتحويلها إلى نص محلياً بدون نت
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenOcrModels}
          className="min-h-[44px] px-3 rounded-xl border app-border app-surface app-accent-text text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <HardDrive className="w-4 h-4" aria-hidden="true" />
          <span>نماذج OCR</span>
        </button>
      </div>

      {/* OCR Languages */}
      <div className="rounded-2xl border app-border app-surface p-3.5 space-y-2.5">
        <p className="text-[12.5px] font-medium app-muted">اختر لغة النص داخل الصورة:</p>
        <div className="flex flex-wrap gap-1.5">
          {OCR_LANGUAGES.slice(0, 6).map((lang) => {
            const active = selectedLangs.includes(lang.code);
            const downloaded = ocrStatuses.some((s) => s.code === lang.code && s.downloaded);
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => toggleLang(lang.code)}
                className={`min-h-[38px] px-3 rounded-xl text-[12.5px] font-medium border cursor-pointer transition-colors ${
                  active
                    ? "app-accent-btn border-transparent"
                    : "app-soft app-border"
                }`}
              >
                {lang.nameNative}
                {!downloaded ? " (غير محمّل)" : ""}
              </button>
            );
          })}
        </div>
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => handleImagePicked(e.target.files?.[0])}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleImagePicked(e.target.files?.[0])}
      />

      {/* Capture / Gallery CTA */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => cameraInputRef.current?.click()}
          className="min-h-[54px] rounded-2xl app-accent-btn text-[14px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Camera className="w-5 h-5" aria-hidden="true" />
          <span>التقاط بالكاميرا</span>
        </button>
        <button
          type="button"
          onClick={() => galleryInputRef.current?.click()}
          className="min-h-[54px] rounded-2xl border app-border app-surface text-[14px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          <ImageIcon className="w-5 h-5 app-accent-text" aria-hidden="true" />
          <span>اختيار صورة</span>
        </button>
      </div>

      {/* Preview + Start OCR */}
      {imagePreviewUrl && selectedImage && (
        <div className="rounded-3xl border app-border app-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-medium truncate">{selectedImage.name}</span>
            <button
              type="button"
              aria-label="إزالة الصورة"
              onClick={() => {
                URL.revokeObjectURL(imagePreviewUrl);
                setImagePreviewUrl(null);
                setSelectedImage(null);
                setExtractedText("");
                setTranslatedText("");
              }}
              className="min-h-[36px] min-w-[36px] rounded-lg app-muted flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <img
            src={imagePreviewUrl}
            alt="معاينة الصورة الممسوحة"
            className="w-full max-h-[260px] object-contain rounded-2xl app-soft border app-border"
          />
          <button
            type="button"
            onClick={() => void handleRunOcr()}
            disabled={runningOcr}
            className="w-full min-h-[48px] rounded-2xl app-accent-btn text-[14.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {runningOcr ? (
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
            ) : (
              <ScanText className="w-5 h-5" aria-hidden="true" />
            )}
            <span>{runningOcr ? `${ocrStatusText} (${ocrProgress}%)` : "استخراج النص (OCR)"}</span>
          </button>
        </div>
      )}

      {warningMsg && (
        <div className="rounded-2xl border app-border app-soft px-4 py-3 text-[12.5px] app-muted flex items-start gap-2">
          <AlertCircle className="w-4 h-4 app-accent-text shrink-0 mt-0.5" aria-hidden="true" />
          <span>{warningMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border app-danger px-4 py-3 text-[13px] flex flex-col items-center gap-2 text-center"
        >
          <span className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </span>
          {missingOcrModel && (
            <button
              type="button"
              onClick={onOpenOcrModels}
              className="min-h-[40px] px-4 rounded-xl app-accent-btn text-[12.5px] font-semibold cursor-pointer"
            >
              تنزيل نماذج OCR
            </button>
          )}
        </div>
      )}

      {extractedText && (
        <div className="rounded-3xl border app-border app-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold">
              النص المستخرج
              {confidence !== null && confidence > 0 ? ` · دقة ≈ ${confidence}%` : ""}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopy("ocr", extractedText)}
                className="min-h-[38px] px-3 rounded-xl app-soft app-accent-text text-[12.5px] font-medium flex items-center gap-1 cursor-pointer"
              >
                {copiedId === "ocr" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === "ocr" ? "تم" : "نسخ"}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveTextFile(extractedText, "ocr")}
                className="min-h-[38px] px-3 rounded-xl border app-border text-[12.5px] font-medium flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>حفظ</span>
              </button>
            </div>
          </div>

          <textarea
            dir="auto"
            value={extractedText}
            onChange={(e) => setExtractedText(e.target.value)}
            rows={5}
            className="w-full rounded-2xl border app-border app-soft p-3 text-[14px] leading-relaxed outline-none select-text"
          />

          <button
            type="button"
            onClick={() => void handleTranslateExtracted()}
            disabled={translating}
            className="w-full min-h-[46px] rounded-2xl app-accent-btn text-[14px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {translating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Languages className="w-4 h-4" />
            )}
            <span>ترجمة النص إلى {getLanguageInfo(targetLang).nameAr}</span>
          </button>
        </div>
      )}

      {translatedText && (
        <div className="rounded-3xl border app-border app-soft p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold app-accent-text">
              النص المترجم ({getLanguageInfo(targetLang).nameAr})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopy("tr", translatedText)}
                className="min-h-[38px] px-3 rounded-xl app-surface border app-border app-accent-text text-[12.5px] font-medium flex items-center gap-1 cursor-pointer"
              >
                {copiedId === "tr" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === "tr" ? "تم" : "نسخ"}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveTextFile(translatedText, `translated_${targetLang}`)}
                className="min-h-[38px] px-3 rounded-xl app-surface border app-border text-[12.5px] font-medium flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>حفظ</span>
              </button>
            </div>
          </div>
          <p
            dir={isRtlLanguage(targetLang) ? "rtl" : "ltr"}
            className="text-[15px] leading-relaxed whitespace-pre-wrap select-text"
          >
            {translatedText}
          </p>
        </div>
      )}

      {savedPath && (
        <p role="status" className="text-[12.5px] app-accent-text font-medium px-1">
          تم الحفظ في: {savedPath}
        </p>
      )}
    </div>
  );
}
