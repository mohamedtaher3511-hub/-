import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  cancelUpdateDownload,
  checkForAppUpdate,
  downloadAndVerifyUpdateApk,
  getInstalledAppInfo,
  launchOfficialApkInstaller,
  loadSavedManifestUrl,
  saveCustomManifestUrl,
  type InstalledAppInfo,
  type UpdateCheckResult,
  type UpdateDownloadProgress,
  type VerifiedApkResult,
} from "../lib/appUpdater.ts";
import {
  DEFAULT_UPDATE_MANIFEST_URL,
  isSafeHttpsUrl,
} from "../lib/updateConfig.ts";

interface AboutUpdatesSectionProps {
  onBack: () => void;
  initialCheckResult?: UpdateCheckResult | null;
  onCheckResult?: (result: UpdateCheckResult) => void;
}

function formatSizeMb(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} ميجابايت`;
}

export default function AboutUpdatesSection({
  onBack,
  initialCheckResult = null,
  onCheckResult,
}: AboutUpdatesSectionProps) {
  const [appInfo, setAppInfo] = useState<InstalledAppInfo | null>(null);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(initialCheckResult);
  const [checking, setChecking] = useState(false);

  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [verifiedApk, setVerifiedApk] = useState<VerifiedApkResult | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);

  const [showSourceEditor, setShowSourceEditor] = useState(false);
  const [sourceDraft, setSourceDraft] = useState(() => loadSavedManifestUrl());
  const [sourceError, setSourceError] = useState<string | null>(null);

  useEffect(() => {
    void getInstalledAppInfo().then(setAppInfo);
  }, []);

  const handleCheckUpdates = async (urlOverride?: string) => {
    setChecking(true);
    setActionError(null);
    setActionStatus(null);
    setVerifiedApk(null);
    try {
      const result = await checkForAppUpdate(urlOverride);
      setCheckResult(result);
      setAppInfo(result.currentInfo);
      onCheckResult?.(result);
    } finally {
      setChecking(false);
    }
  };

  const handleDownloadAndVerify = async () => {
    const manifest = checkResult?.manifest;
    const current = appInfo || checkResult?.currentInfo;
    if (!manifest || !current) return;

    setDownloading(true);
    setActionError(null);
    setActionStatus(null);
    setProgress({ downloadedBytes: 0, totalBytes: manifest.sizeBytes || 0, percent: 0 });
    setVerifiedApk(null);

    try {
      const verified = await downloadAndVerifyUpdateApk(
        manifest,
        current.versionCode,
        (p) => setProgress(p)
      );
      setVerifiedApk(verified);
      setActionStatus("تم التحقق من سلامة الملف (SHA-256) وتطابق التوقيع الرقمي بنجاح.");
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "تعذر تنزيل أو التحقق من التحديث.");
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  };

  const handleInstallVerified = async () => {
    if (!verifiedApk) return;
    setActionError(null);
    try {
      const res = await launchOfficialApkInstaller(verifiedApk.filePath);
      if (res.permissionRequired) {
        setActionStatus(
          "اسمح للتطبيق بتثبيت التحديثات من إعدادات Android ثم اضغط «تثبيت التحديث» مرة أخرى."
        );
      } else if (res.started) {
        setActionStatus(
          "تم فتح مثبّت حزم Android الرسمي. راجع التفاصيل ووافق على التثبيت للحفاظ على جميع بياناتك."
        );
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "تعذر فتح مثبّت الحزم.");
    }
  };

  const handleSaveSource = () => {
    const trimmed = sourceDraft.trim();
    if (!trimmed) {
      saveCustomManifestUrl("");
      setSourceDraft(DEFAULT_UPDATE_MANIFEST_URL);
      setSourceError(null);
      setShowSourceEditor(false);
      return;
    }
    if (!isSafeHttpsUrl(trimmed)) {
      setSourceError("يجب أن يكون رابط مصدر التحديثات رابط HTTPS صحيحاً.");
      return;
    }
    saveCustomManifestUrl(trimmed);
    setSourceError(null);
    setShowSourceEditor(false);
    void handleCheckUpdates(trimmed);
  };

  const manifest = checkResult?.manifest;
  const hasUpdate = checkResult?.status === "update_available" && Boolean(manifest);
  const manualHref =
    manifest?.manualUrl && isSafeHttpsUrl(manifest.manualUrl)
      ? manifest.manualUrl
      : manifest?.apkUrl && isSafeHttpsUrl(manifest.apkUrl)
        ? manifest.apkUrl
        : "";

  return (
    <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-2 rounded-xl app-muted text-[13.5px] font-medium flex items-center gap-1 cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
          <span>الإعدادات</span>
        </button>
        <h1 className="text-[17px] font-semibold">حول التطبيق والتحديثات</h1>
        <div className="w-12" aria-hidden="true" />
      </div>

      {/* Current Installed App Info */}
      <section className="rounded-3xl border app-border app-surface p-4 space-y-2.5 text-[13px]">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[15px]">مترجم المستندات برو</span>
          <span className="text-[12px] app-accent-text font-semibold tabular-nums">
            {appInfo ? `الإصدار ${appInfo.versionName} (${appInfo.versionCode})` : "..."}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-1.5 text-[12px] app-muted">
          <p>
            معرّف الحزمة:{" "}
            <span dir="ltr" className="font-mono text-[var(--text-primary)]">
              {appInfo?.applicationId || "com.mostanad.translator"}
            </span>
          </p>
          {appInfo?.signerSha256 && (
            <p className="truncate">
              بصمة التوقيع:{" "}
              <span dir="ltr" className="font-mono">
                {appInfo.signerSha256.slice(0, 12)}…{appInfo.signerSha256.slice(-8)}
              </span>
            </p>
          )}
        </div>

        <div className="pt-1 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={checking || downloading}
            onClick={() => void handleCheckUpdates()}
            className="flex-1 min-h-[44px] px-4 rounded-xl app-accent-btn text-[13.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? "جاري الفحص..." : "فحص التحديثات الآن"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSourceDraft(loadSavedManifestUrl());
              setSourceError(null);
              setShowSourceEditor((v) => !v);
            }}
            className="min-h-[44px] px-3.5 rounded-xl border app-border app-soft text-[12.5px] font-medium cursor-pointer"
          >
            مصدر التحديث
          </button>
        </div>
      </section>

      {/* Replaceable Update Source Editor */}
      {showSourceEditor && (
        <section className="rounded-3xl border app-border app-surface p-4 space-y-2.5 text-[12.5px]">
          <p className="font-semibold">رابط ملف بيانات التحديث (HTTPS JSON)</p>
          <input
            type="url"
            dir="ltr"
            value={sourceDraft}
            onChange={(e) => {
              setSourceDraft(e.target.value);
              setSourceError(null);
            }}
            placeholder="https://raw.githubusercontent.com/.../update-manifest.json"
            className="w-full min-h-[42px] rounded-xl border app-border app-soft px-3 text-[12px] outline-none"
          />
          {sourceError && <p className="text-[var(--danger-text)]">{sourceError}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSaveSource}
              className="flex-1 min-h-[40px] rounded-xl app-accent-btn font-semibold cursor-pointer"
            >
              حفظ وفحص
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceDraft(DEFAULT_UPDATE_MANIFEST_URL);
                saveCustomManifestUrl("");
                setShowSourceEditor(false);
              }}
              className="min-h-[40px] px-3 rounded-xl border app-border cursor-pointer"
            >
              الافتراضي
            </button>
          </div>
        </section>
      )}

      {/* Check Result */}
      {checkResult?.status === "offline" && (
        <div className="rounded-2xl border app-border app-soft p-4 text-[13px] app-muted flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 app-accent-text" />
          <span>لا يوجد اتصال بالإنترنت حالياً. تستمر جميع الوظائف المحلية والترجمة وOCR بالعمل بشكل طبيعي.</span>
        </div>
      )}

      {checkResult?.status === "up_to_date" && (
        <div className="rounded-2xl border app-border app-surface p-4 flex items-start gap-2.5 text-[13px]">
          <Check className="w-5 h-5 app-accent-text shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">أنت تستخدم أحدث إصدار ({checkResult.currentInfo.versionName})</p>
            {manifest?.releaseDate && (
              <p className="text-[12px] app-muted">تاريخ الإصدار: {manifest.releaseDate}</p>
            )}
          </div>
        </div>
      )}

      {checkResult?.status === "error" && (
        <div className="rounded-2xl border app-danger p-4 text-[13px] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{checkResult.error || "تعذر فحص التحديثات حالياً."}</span>
        </div>
      )}

      {/* Available Update Card */}
      {hasUpdate && manifest && (
        <section className="rounded-3xl border-2 border-[var(--accent-primary)] app-surface p-4 sm:p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[12px] font-semibold app-accent-text">يتوفر تحديث جديد!</p>
              <h2 className="text-[17px] font-bold tabular-nums">
                الإصدار {manifest.versionName} ({manifest.versionCode})
              </h2>
            </div>
            {manifest.releaseDate && (
              <span className="text-[11.5px] app-muted tabular-nums shrink-0">
                {manifest.releaseDate}
              </span>
            )}
          </div>

          {manifest.changelogAr.length > 0 && (
            <div className="space-y-1.5 text-[13px]">
              <p className="font-semibold">سجل التغييرات:</p>
              <ul className="list-disc list-inside space-y-1 app-muted">
                {manifest.changelogAr.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] app-muted">
            {manifest.sizeBytes ? (
              <span>الحجم: {formatSizeMb(manifest.sizeBytes)}</span>
            ) : null}
            {manifest.sha256 ? (
              <span className="flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 app-accent-text" />
                تحقق SHA-256 + التوقيع الرقمي
              </span>
            ) : null}
          </div>

          {/* Progress bar */}
          {downloading && progress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px] tabular-nums">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 app-accent-text animate-spin" />
                  <span>جاري التنزيل والتحقق...</span>
                </span>
                <span>{progress.percent}%</span>
              </div>
              <div className="w-full h-2 rounded-full app-soft overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-2">
            {verifiedApk ? (
              <button
                type="button"
                onClick={() => void handleInstallVerified()}
                className="w-full min-h-[48px] px-4 rounded-2xl app-accent-btn text-[14.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-5 h-5" />
                <span>تثبيت التحديث الموثّق ({verifiedApk.versionName})</span>
              </button>
            ) : downloading ? (
              <button
                type="button"
                onClick={() => void cancelUpdateDownload()}
                className="w-full min-h-[44px] px-4 rounded-2xl border app-border app-soft text-[13.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>إلغاء التنزيل</span>
              </button>
            ) : manifest.apkUrl && appInfo?.isNativeAndroid ? (
              <button
                type="button"
                onClick={() => void handleDownloadAndVerify()}
                className="w-full min-h-[48px] px-4 rounded-2xl app-accent-btn text-[14.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-5 h-5" />
                <span>تحميل التحديث والتحقق منه</span>
              </button>
            ) : null}

            {manualHref && (
              <a
                href={manualHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-4 rounded-2xl border app-border app-soft text-[13.5px] font-semibold flex items-center justify-center gap-2"
              >
                <ExternalLink className="w-4 h-4 app-accent-text" />
                <span>التحميل اليدوي عبر رابط APK</span>
              </a>
            )}
          </div>
        </section>
      )}

      {actionStatus && (
        <p role="status" className="text-[12.5px] app-accent-text font-medium px-1">
          {actionStatus}
        </p>
      )}
      {actionError && (
        <div role="alert" className="rounded-2xl border app-danger p-3.5 text-[12.5px] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Safety & Data Preservation Notes */}
      <div className="rounded-3xl border app-border app-surface p-4 space-y-2 text-[12px] app-muted leading-relaxed">
        <p className="font-semibold text-[var(--text-primary)]">أمان التحديث وحفظ البيانات</p>
        <ul className="list-disc list-inside space-y-1">
          <li>يتم التحقق من بصمة SHA-256 ومعرّف الحزمة وشهادة التوقيع الرقمي مقارنة بالنسخة المثبّتة قبل السماح بالتثبيت، ويُحذف أي ملف غير مطابق فوراً.</li>
          <li>يُفتح مثبّت حزم Android الرسمي بموافقتك فقط؛ لا يوجد تثبيت صامت أبداً.</li>
          <li>تُحفظ ملفاتك وإعداداتك ومكتبتك ونماذج اللغات وOCR أثناء التحديث ما دام معرّف الحزمة ومفتاح التوقيع ثابتَين.</li>
          <li>لا يحتوي التطبيق أو المستودع على أي مفاتيح توقيع APK أو أسرار.</li>
        </ul>
      </div>
    </div>
  );
}
