import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  Copy,
  HardDrive,
  Languages,
  Loader2,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import {
  getLanguageInfo,
  getOfflineModelsStatus,
  isOfflineEngineAvailable,
  isRtlLanguage,
  SUPPORTED_LANGUAGES,
  translateTextsOffline,
} from "../lib/offlineEngine.ts";

interface WordHistoryItem {
  id: string;
  source: string;
  result: string;
  sourceLang: string;
  targetLang: string;
  at: number;
}

const HISTORY_KEY = "mostanad_word_history";

function loadHistory(): WordHistoryItem[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function saveHistory(items: WordHistoryItem[]): void {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // Ignore
  }
}

interface WordsTabProps {
  sourceLang: string;
  targetLang: string;
  onChangeSourceLang: (code: string) => void;
  onChangeTargetLang: (code: string) => void;
  onOpenModels: () => void;
}

export default function WordsTab({
  sourceLang,
  targetLang,
  onChangeSourceLang,
  onChangeTargetLang,
  onOpenModels,
}: WordsTabProps) {
  const nativeAvailable = isOfflineEngineAvailable();
  const [inputText, setInputText] = useState("");
  const [resultText, setResultText] = useState("");
  const [translating, setTranslating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingModel, setMissingModel] = useState(false);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<WordHistoryItem[]>(() => loadHistory());

  useEffect(() => {
    saveHistory(history);
  }, [history]);

  const handleTranslate = async () => {
    const text = inputText.trim();
    if (!text) return;
    setErrorMsg(null);
    setMissingModel(false);
    setCopied(false);

    if (!nativeAvailable) {
      setErrorMsg(
        "الترجمة المحلية الفورية للكلمات تعمل داخل تطبيق Android (APK) عبر Google ML Kit بدون إنترنت."
      );
      return;
    }

    setTranslating(true);
    try {
      const status = await getOfflineModelsStatus();
      const src = status.models.find((m) => m.code === sourceLang);
      const tgt = status.models.find((m) => m.code === targetLang);
      const missing: string[] = [];
      if (!src?.downloaded && !src?.builtIn) missing.push(getLanguageInfo(sourceLang).nameAr);
      if (targetLang !== sourceLang && !tgt?.downloaded && !tgt?.builtIn) {
        missing.push(getLanguageInfo(targetLang).nameAr);
      }
      if (missing.length > 0) {
        setMissingModel(true);
        setErrorMsg(`نموذج اللغة (${missing.join(" و ")}) غير محمّل بعد. نزّله مرة واحدة من صفحة نماذج اللغات.`);
        return;
      }

      const jobId = `word-${Date.now()}`;
      const res = await translateTextsOffline(sourceLang, targetLang, [text], jobId);
      const translated = res.translations[0] || "";
      if (!translated) {
        throw new Error("لم يتم إرجاع ترجمة صالحة.");
      }
      setResultText(translated);
      setHistory((prev) => [
        {
          id: jobId,
          source: text,
          result: translated,
          sourceLang,
          targetLang,
          at: Date.now(),
        },
        ...prev.filter((h) => h.source !== text || h.targetLang !== targetLang),
      ].slice(0, 30));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "فشلت ترجمة النص محلياً.");
    } finally {
      setTranslating(false);
    }
  };

  const handleCopy = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg("تعذر نسخ النص إلى الحافظة.");
    }
  };

  const handleSpeak = (text: string, lang: string) => {
    if (!text || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = lang;
      window.speechSynthesis.speak(utter);
    } catch {
      // Device TTS unsupported
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">ترجمة الكلمات والعبارات</h1>
          <p className="text-[12.5px] app-muted mt-0.5">
            {nativeAvailable
              ? "ترجمة فورية على الجهاز بدون إنترنت عبر ML Kit"
              : "تعمل محلياً داخل نسخة Android (APK)"}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenModels}
          aria-label="نماذج اللغات"
          className="min-h-[44px] px-3 rounded-xl border app-border app-surface app-accent-text text-[13px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <HardDrive className="w-4 h-4" aria-hidden="true" />
          <span>النماذج</span>
        </button>
      </div>

      {/* Language selector */}
      <div className="flex items-center gap-2 rounded-2xl border app-border app-surface p-2.5">
        <select
          aria-label="اللغة الأصلية"
          value={sourceLang}
          onChange={(e) => onChangeSourceLang(e.target.value)}
          className="flex-1 min-w-0 min-h-[44px] rounded-xl border app-border app-soft px-3 text-[13.5px] font-medium"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={`ws-${l.code}`} value={l.code}>
              من: {l.nameAr}
            </option>
          ))}
        </select>

        <button
          type="button"
          aria-label="تبديل اللغتين"
          onClick={() => {
            const prev = sourceLang;
            onChangeSourceLang(targetLang);
            onChangeTargetLang(prev);
            if (resultText) {
              setInputText(resultText);
              setResultText(inputText);
            }
          }}
          className="min-h-[44px] min-w-[44px] rounded-xl border app-border app-soft app-accent-text flex items-center justify-center shrink-0 cursor-pointer"
        >
          <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
        </button>

        <select
          aria-label="لغة الترجمة"
          value={targetLang}
          onChange={(e) => onChangeTargetLang(e.target.value)}
          className="flex-1 min-w-0 min-h-[44px] rounded-xl border app-border app-soft px-3 text-[13.5px] font-medium"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={`wt-${l.code}`} value={l.code}>
              إلى: {l.nameAr}
            </option>
          ))}
        </select>
      </div>

      {/* Input box */}
      <div className="rounded-3xl border app-border app-surface p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] app-muted font-medium">
            {getLanguageInfo(sourceLang).nameAr}
          </span>
          {inputText && (
            <button
              type="button"
              onClick={() => {
                setInputText("");
                setResultText("");
                setErrorMsg(null);
              }}
              aria-label="مسح النص"
              className="min-h-[36px] min-w-[36px] rounded-lg app-muted flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <textarea
          dir={isRtlLanguage(sourceLang) ? "rtl" : "ltr"}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="اكتب كلمة أو جملة للترجمة..."
          rows={4}
          className="w-full resize-none bg-transparent outline-none text-[16px] leading-relaxed select-text"
        />

        <button
          type="button"
          onClick={() => void handleTranslate()}
          disabled={translating || !inputText.trim()}
          className="w-full min-h-[48px] rounded-2xl app-accent-btn text-[15px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          {translating ? (
            <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
          ) : (
            <Languages className="w-5 h-5" aria-hidden="true" />
          )}
          <span>{translating ? "جاري الترجمة..." : "ترجمة"}</span>
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border app-danger px-4 py-3 text-[13px] flex flex-col items-center gap-2 text-center"
        >
          <span className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </span>
          {missingModel && (
            <button
              type="button"
              onClick={onOpenModels}
              className="min-h-[40px] px-4 rounded-xl app-accent-btn text-[12.5px] font-semibold cursor-pointer"
            >
              فتح نماذج اللغات
            </button>
          )}
        </div>
      )}

      {/* Result box */}
      {resultText && (
        <div className="rounded-3xl border app-border app-soft p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] app-accent-text font-semibold">
              {getLanguageInfo(targetLang).nameAr}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleSpeak(resultText, targetLang)}
                aria-label="نطق الترجمة"
                className="min-h-[40px] min-w-[40px] rounded-xl app-surface border app-border app-accent-text flex items-center justify-center cursor-pointer"
              >
                <Volume2 className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(resultText)}
                aria-label="نسخ النتيجة"
                className="min-h-[40px] px-3 rounded-xl app-surface border app-border app-accent-text text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? "تم النسخ" : "نسخ"}</span>
              </button>
            </div>
          </div>

          <p
            dir={isRtlLanguage(targetLang) ? "rtl" : "ltr"}
            className="text-[16.5px] leading-relaxed font-medium whitespace-pre-wrap select-text"
          >
            {resultText}
          </p>
        </div>
      )}

      {/* Recent history */}
      {history.length > 0 && (
        <section className="space-y-2 pt-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[14px] font-semibold app-muted">السجل المحلي</h2>
            <button
              type="button"
              onClick={() => setHistory([])}
              className="text-[12.5px] app-muted flex items-center gap-1 cursor-pointer min-h-[36px] px-2"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>مسح الكل</span>
            </button>
          </div>
          <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
            {history.slice(0, 10).map((item) => (
              <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setInputText(item.source);
                    setResultText(item.result);
                  }}
                  className="min-w-0 flex-1 text-right cursor-pointer"
                >
                  <p className="text-[13.5px] font-medium truncate">{item.source}</p>
                  <p className="text-[13px] app-accent-text truncate mt-0.5">{item.result}</p>
                  <p className="text-[11px] app-muted mt-0.5">
                    {getLanguageInfo(item.sourceLang).nameAr} →{" "}
                    {getLanguageInfo(item.targetLang).nameAr}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(item.result)}
                  aria-label="نسخ الترجمة"
                  className="min-h-[40px] min-w-[40px] rounded-xl app-soft app-accent-text flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Copy className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
