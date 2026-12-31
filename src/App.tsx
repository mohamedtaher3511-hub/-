import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  HardDrive,
  Languages,
  Loader2,
  RotateCcw,
  Share,
  Share2,
  Smartphone,
  Upload,
  WifiOff,
  X,
} from "lucide-react";
import {
  clearQueuedFileOffline,
  loadLatestOfflineDoc,
  loadQueuedFileOffline,
  saveQueuedFileOffline,
  saveTranslatedDocOffline,
  useOnlineStatus,
  usePWAInstall,
  type CachedTranslatedDoc,
  type QueuedTranslationJob,
} from "./pwa.ts";
import {
  buildApiHeaders,
  getApiConfigIssue,
  isCloudConfigured,
  isNativeApp,
  resolveApiUrl,
} from "./lib/apiConfig.ts";
import {
  saveTranslatedFile,
  shareTranslatedFile,
  subscribeNativeLifecycle,
} from "./lib/native.ts";
import {
  cancelOfflineTranslation,
  getLanguageInfo,
  getOfflineModelsStatus,
  isOfflineEngineAvailable,
  isRtlLanguage,
  openSavedFileNative,
  pickDocumentWithSaf,
  saveTranslatedToDownloads,
  shareSavedFileNative,
  SUPPORTED_LANGUAGES,
  translateTextsOffline,
  type SavedDownloadResult,
} from "./lib/offlineEngine.ts";
import {
  buildLocalOriginalPreviewHtml,
  translateLocalDocument,
} from "./lib/localDocTranslator.ts";
import {
  buildLocalPdfOriginalPreviewHtml,
  OcrModelMissingError,
  ScannedPdfError,
  translateLocalPdf,
} from "./lib/localPdfTranslator.ts";
import LanguageModelsView from "./components/LanguageModelsView.tsx";
import BottomNav, { type AppTabKey } from "./components/BottomNav.tsx";
import WordsTab from "./components/WordsTab.tsx";
import LibraryTab from "./components/LibraryTab.tsx";
import ScanTab from "./components/ScanTab.tsx";
import SettingsTab, { type SettingsSection } from "./components/SettingsTab.tsx";
import SupportTab from "./components/SupportTab.tsx";
import { checkForAppUpdate, type UpdateCheckResult } from "./lib/appUpdater.ts";
import {
  applyThemeToDocument,
  getSavedThemeId,
  getSavedUiDirection,
  getSavedUiLanguage,
  resolveThemeById,
  saveThemeId,
  saveUiDirection,
  saveUiLanguage,
  type AppTheme,
  type UiDirection,
  type UiLanguage,
} from "./lib/themeStore.ts";
import {
  applyFontSettingsToDocument,
  loadFontSettings,
  saveFontSettings,
  type FontSettings,
} from "./lib/fontStore.ts";
import { addLibraryItem, type LibraryItem } from "./lib/libraryStore.ts";
import { getEffectiveAppIconUrl } from "./lib/appIconStore.ts";

type TranslationPhase = "idle" | "ready" | "translating" | "done";
type ActiveStepKey = "upload" | "translate" | "download";
type PreviewTab = "original" | "translated";

const ACCEPTED_EXTENSIONS = [".pdf", ".docx", ".pptx", ".xlsx", ".html", ".htm", ".txt", ".md", ".csv"];
const TEXT_EXTENSIONS = new Set([".txt", ".md", ".csv"]);
const BILINGUAL_STORAGE_KEY = "mostanad_bilingual";
const SRC_LANG_STORAGE_KEY = "mostanad_src_lang";
const TGT_LANG_STORAGE_KEY = "mostanad_tgt_lang";
const LONG_PRESS_MS = 520;

function getExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx !== -1 ? filename.slice(idx).toLowerCase() : "";
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`;
}

function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) {
    if (s <= 10 && s >= 3) return `${s} ثوانٍ`;
    return `${s} ثانية`;
  }
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (rem === 0) return mins === 1 ? "دقيقة" : `${mins} دقائق`;
  return `${mins} د ${rem} ث`;
}

function formatRemainingTime(seconds: number | null, pendingText: string): string {
  if (seconds === null || !Number.isFinite(seconds)) return pendingText;
  if (seconds < 1.5) return "لحظات...";
  return `متبقي ${formatSeconds(seconds)}`;
}

async function toggleAppFullscreen(): Promise<void> {
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  const root = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };

  try {
    const activeFs = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (activeFs) {
      if (doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } else if (root.requestFullscreen) {
      await root.requestFullscreen();
    } else if (root.webkitRequestFullscreen) {
      await root.webkitRequestFullscreen();
    }
  } catch {
    // Fallback ignored if browser or host frame restricts Fullscreen API
  }
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<TranslationPhase>("idle");
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isHoldActive, setIsHoldActive] = useState(false);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const apiConfigIssue = getApiConfigIssue();
  const nativePlatform = isNativeApp();
  const offlineNativeEngine = isOfflineEngineAvailable();
  const cloudConfigured = isCloudConfigured();
  const [activeTab, setActiveTab] = useState<AppTabKey>("files");
  const activeTabRef = useRef<AppTabKey>("files");
  const [libraryRefresh, setLibraryRefresh] = useState(0);
  const [modelsInitialSection, setModelsInitialSection] = useState<"translate" | "ocr">("translate");

  const [activeTheme, setActiveTheme] = useState<AppTheme>(() =>
    resolveThemeById(getSavedThemeId())
  );
  const [uiLang, setUiLang] = useState<UiLanguage>(() => getSavedUiLanguage());
  const [uiDir, setUiDir] = useState<UiDirection>(() => getSavedUiDirection());
  const [fontSettings, setFontSettings] = useState<FontSettings>(() => loadFontSettings());
  const [appIconUrl, setAppIconUrl] = useState<string>(() => getEffectiveAppIconUrl());

  useEffect(() => {
    applyThemeToDocument(activeTheme, uiLang, uiDir);
    saveThemeId(activeTheme.id);
    saveUiLanguage(uiLang);
    saveUiDirection(uiDir);
  }, [activeTheme, uiLang, uiDir]);

  useEffect(() => {
    applyFontSettingsToDocument(fontSettings);
    saveFontSettings(fontSettings);
  }, [fontSettings]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [showModelsManager, setShowModelsManager] = useState(false);
  const [missingModelWarning, setMissingModelWarning] = useState(false);
  const [missingModelTarget, setMissingModelTarget] = useState<"translate" | "ocr">("translate");
  const [linkCopied, setLinkCopied] = useState(false);
  const [offlineDoc, setOfflineDoc] = useState<CachedTranslatedDoc | null>(null);
  const [queuedJob, setQueuedJob] = useState<QueuedTranslationJob | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [savedDownload, setSavedDownload] = useState<SavedDownloadResult | null>(null);
  const [translationWarnings, setTranslationWarnings] = useState<string[]>([]);
  const autoResumeLockRef = useRef(false);

  const [sourceLang, setSourceLang] = useState<string>(() => {
    try {
      return window.localStorage.getItem(SRC_LANG_STORAGE_KEY) || "en";
    } catch {
      return "en";
    }
  });
  const [targetLang, setTargetLang] = useState<string>(() => {
    try {
      return window.localStorage.getItem(TGT_LANG_STORAGE_KEY) || "ar";
    } catch {
      return "ar";
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(SRC_LANG_STORAGE_KEY, sourceLang);
      window.localStorage.setItem(TGT_LANG_STORAGE_KEY, targetLang);
    } catch {
      // Ignore storage failures
    }
  }, [sourceLang, targetLang]);

  useEffect(() => {
    void loadLatestOfflineDoc().then((doc) => {
      if (doc) setOfflineDoc(doc);
    });
    void loadQueuedFileOffline().then((job) => {
      if (job) setQueuedJob(job);
    });
  }, []);

  // Persistent Bilingual switch (Original LEFT + Target RIGHT inside same output file)
  const [bilingual, setBilingual] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(BILINGUAL_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(BILINGUAL_STORAGE_KEY, String(bilingual));
    } catch {
      // Ignore storage failures
    }
  }, [bilingual]);

  // 2-page full-screen pager: Page 0 = Upload & Work, Page 1 = Dedicated Preview Page
  const [activePage, setActivePage] = useState<0 | 1>(0);
  const [previewTab, setPreviewTab] = useState<PreviewTab>("original");
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);

  // Active stage progress states (only the active sub-bar renders during its stage)
  const [activeStep, setActiveStep] = useState<ActiveStepKey>("upload");
  const [overallDisplayPercent, setOverallDisplayPercent] = useState(0);
  const [overallEta, setOverallEta] = useState<number | null>(null);
  const [overallElapsed, setOverallElapsed] = useState(0);

  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadedBytes, setUploadedBytes] = useState(0);
  const [uploadEta, setUploadEta] = useState<number | null>(null);

  const [translatePercent, setTranslatePercent] = useState(0);
  const [translateEta, setTranslateEta] = useState<number | null>(null);
  const [translateStageText, setTranslateStageText] = useState("جاري الترجمة...");

  const [downloadPercent, setDownloadPercent] = useState(0);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [downloadTotalBytes, setDownloadTotalBytes] = useState<number | null>(null);
  const [downloadEta, setDownloadEta] = useState<number | null>(null);

  // Output & Preview states
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [outputBlob, setOutputBlob] = useState<Blob | null>(null);
  const [outputFilename, setOutputFilename] = useState("");
  const [outputSizeBytes, setOutputSizeBytes] = useState<number | null>(null);
  const [visualPreviewHtml, setVisualPreviewHtml] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);

  const [originalPreviewHtml, setOriginalPreviewHtml] = useState<string | null>(null);
  const [originalPreviewText, setOriginalPreviewText] = useState<string | null>(null);
  const [originalPreviewLoading, setOriginalPreviewLoading] = useState(false);

  // Silent non-blocking APK update check state
  const [settingsInitialSection, setSettingsInitialSection] = useState<SettingsSection>("root");
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);

  // Transfer & smoothing refs
  const activeJobIdRef = useRef<string | null>(null);
  const activeOfflineJobIdRef = useRef<string | null>(null);
  const localCancelRef = useRef(false);
  const downloadUrlRef = useRef<string | null>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const activeSseRef = useRef<EventSource | null>(null);
  const activePollRef = useRef<number | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const origPreviewAbortRef = useRef<AbortController | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const showInstallGuideRef = useRef(false);
  const showModelsManagerRef = useRef(false);
  const activePageRef = useRef<0 | 1>(0);

  // Long-press fullscreen timer refs
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);

  // Horizontal swipe gesture refs
  const swipeRef = useRef<{
    startX: number;
    startY: number;
    tracking: boolean;
    lockedHorizontal: boolean;
  }>({
    startX: 0,
    startY: 0,
    tracking: false,
    lockedHorizontal: false,
  });

  const progressAnimRef = useRef<{
    targetOverall: number;
    currentOverall: number;
    targetTranslate: number;
    currentTranslate: number;
    crawlTranslateMax: number;
    lastMilestonedFrac: number;
    processStartMs: number | null;
    translateStartMs: number | null;
    aiStartMs: number | null;
    lastRafMs: number;
    smoothedOverallEta: number | null;
    smoothedTranslateEta: number | null;
    lastEtaTickMs: number;
  }>({
    targetOverall: 0,
    currentOverall: 0,
    targetTranslate: 0,
    currentTranslate: 0,
    crawlTranslateMax: 0,
    lastMilestonedFrac: 0,
    processStartMs: null,
    translateStartMs: null,
    aiStartMs: null,
    lastRafMs: 0,
    smoothedOverallEta: null,
    smoothedTranslateEta: null,
    lastEtaTickMs: 0,
  });

  const stopActiveTransfers = useCallback(() => {
    if (activeXhrRef.current) {
      activeXhrRef.current.abort();
      activeXhrRef.current = null;
    }
    if (activeSseRef.current) {
      activeSseRef.current.close();
      activeSseRef.current = null;
    }
    if (activePollRef.current !== null) {
      window.clearInterval(activePollRef.current);
      activePollRef.current = null;
    }
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
    setIsHoldActive(false);
  }, []);

  const revokeUrl = useCallback((url: string | null) => {
    if (url) URL.revokeObjectURL(url);
  }, []);

  useEffect(() => {
    downloadUrlRef.current = downloadUrl;
  }, [downloadUrl]);

  // Quiet background update check when online (never blocks local offline features)
  useEffect(() => {
    if (!isOnline) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void checkForAppUpdate()
        .then((res) => {
          if (active && res.status === "update_available") {
            setUpdateCheckResult(res);
          }
        })
        .catch(() => {});
    }, 2500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOnline]);

  useEffect(() => {
    showInstallGuideRef.current = showInstallGuide;
  }, [showInstallGuide]);

  useEffect(() => {
    showModelsManagerRef.current = showModelsManager;
  }, [showModelsManager]);

  useEffect(() => {
    activePageRef.current = activePage;
  }, [activePage]);

  useEffect(() => {
    return subscribeNativeLifecycle({
      onBackButton: () => {
        if (showModelsManagerRef.current) {
          setShowModelsManager(false);
          return true;
        }
        if (showInstallGuideRef.current) {
          setShowInstallGuide(false);
          return true;
        }
        if (activePageRef.current === 1) {
          setIsSwiping(false);
          setDragOffsetPx(0);
          setActivePage(0);
          return true;
        }
        if (activeTabRef.current !== "files") {
          setActiveTab("files");
          return true;
        }
        return false;
      },
      onResume: () => {
        const jid = activeJobIdRef.current;
        if (jid && cloudConfigured && !apiConfigIssue) {
          void fetch(resolveApiUrl(`/api/translate/status/${encodeURIComponent(jid)}`), {
            headers: buildApiHeaders(),
          }).catch(() => {});
        }
      },
    });
  }, [apiConfigIssue, cloudConfigured]);

  useEffect(() => {
    return () => {
      stopActiveTransfers();
      clearLongPressTimer();
      origPreviewAbortRef.current?.abort();
      revokeUrl(downloadUrlRef.current);
    };
  }, [clearLongPressTimer, revokeUrl, stopActiveTransfers]);

  const startSmoothAnimator = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    progressAnimRef.current.lastRafMs = performance.now();
    const tick = (now: number) => {
      const anim = progressAnimRef.current;
      const dtSec = Math.min(0.1, Math.max(0.001, (now - anim.lastRafMs) / 1000));
      anim.lastRafMs = now;

      // Gentle bounded micro-crawl during active translation so bars glide steadily without stalling
      if (
        anim.translateStartMs !== null &&
        anim.targetTranslate >= 2 &&
        anim.targetTranslate < 94 &&
        anim.crawlTranslateMax > anim.targetTranslate
      ) {
        const headroom = anim.crawlTranslateMax - anim.targetTranslate;
        anim.targetTranslate = Math.min(
          anim.crawlTranslateMax,
          anim.targetTranslate + Math.max(0.22, headroom * 0.14) * dtSec
        );
        anim.targetOverall = Math.max(anim.targetOverall, 12 + (anim.targetTranslate / 100) * 80);
      }

      const diffOverall = anim.targetOverall - anim.currentOverall;
      if (Math.abs(diffOverall) < 0.06) {
        anim.currentOverall = anim.targetOverall;
      } else {
        anim.currentOverall += diffOverall * 0.14;
      }
      setOverallDisplayPercent(Math.min(100, Math.round(anim.currentOverall)));

      const diffTrans = anim.targetTranslate - anim.currentTranslate;
      if (Math.abs(diffTrans) < 0.06) {
        anim.currentTranslate = anim.targetTranslate;
      } else {
        anim.currentTranslate += diffTrans * 0.14;
      }
      setTranslatePercent(Math.min(100, Math.round(anim.currentTranslate)));

      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const pushOverallTarget = useCallback((pct: number) => {
    const clamped = Math.max(0, Math.min(100, pct));
    progressAnimRef.current.targetOverall = Math.max(progressAnimRef.current.targetOverall, clamped);
  }, []);

  const handleReset = useCallback(() => {
    const activeJobId = activeJobIdRef.current;
    activeJobIdRef.current = null;
    if (activeJobId && cloudConfigured && !apiConfigIssue) {
      void fetch(resolveApiUrl(`/api/translate/cancel/${encodeURIComponent(activeJobId)}`), {
        method: "POST",
        headers: buildApiHeaders(),
      }).catch(() => {});
    }
    localCancelRef.current = true;
    const offlineJid = activeOfflineJobIdRef.current;
    activeOfflineJobIdRef.current = null;
    if (offlineJid) {
      void cancelOfflineTranslation(offlineJid);
    }
    stopActiveTransfers();
    origPreviewAbortRef.current?.abort();
    revokeUrl(downloadUrl);
    setDownloadUrl(null);
    setOutputBlob(null);
    setSavedDownload(null);
    setTranslationWarnings([]);
    setMissingModelWarning(false);
    setSaveFeedback(null);
    setOutputFilename("");
    setOutputSizeBytes(null);
    setVisualPreviewHtml(null);
    setPreviewText(null);
    setOriginalPreviewHtml(null);
    setOriginalPreviewText(null);
    setOriginalPreviewLoading(false);
    setSelectedFile(null);
    setPhase("idle");
    setErrorMessage(null);
    setActivePage(0);
    setPreviewTab("original");
    setOverallDisplayPercent(0);
    setOverallEta(null);
    setOverallElapsed(0);
    setUploadPercent(0);
    setUploadedBytes(0);
    setUploadEta(null);
    setTranslatePercent(0);
    setTranslateEta(null);
    setDownloadPercent(0);
    setDownloadedBytes(0);
    setDownloadTotalBytes(null);
    setDownloadEta(null);
    progressAnimRef.current = {
      targetOverall: 0,
      currentOverall: 0,
      targetTranslate: 0,
      currentTranslate: 0,
      crawlTranslateMax: 0,
      lastMilestonedFrac: 0,
      processStartMs: null,
      translateStartMs: null,
      aiStartMs: null,
      lastRafMs: 0,
      smoothedOverallEta: null,
      smoothedTranslateEta: null,
      lastEtaTickMs: 0,
    };
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [apiConfigIssue, cloudConfigured, downloadUrl, revokeUrl, stopActiveTransfers]);

  const acceptFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return;
      const ext = getExtension(file.name);
      if (!ACCEPTED_EXTENSIONS.includes(ext)) {
        setErrorMessage("الصيغ المدعومة: PDF · Word · PowerPoint · Excel · HTML · TXT");
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        setErrorMessage("الحد الأقصى لحجم المستند هو 25 ميجابايت.");
        return;
      }

      origPreviewAbortRef.current?.abort();
      revokeUrl(downloadUrl);
      setDownloadUrl(null);
      setSavedDownload(null);
      setTranslationWarnings([]);
      setMissingModelWarning(false);
      setVisualPreviewHtml(null);
      setPreviewText(null);
      setOriginalPreviewHtml(null);
      setOriginalPreviewText(null);
      setErrorMessage(null);
      setSelectedFile(file);
      setPhase("ready");
      setPreviewTab("original");

      if (ext === ".txt" || ext === ".md") {
        const txt = await file.text().catch(() => null);
        setOriginalPreviewText(txt);
      } else if (ext === ".csv" || ext === ".html" || ext === ".htm") {
        const html = await buildLocalOriginalPreviewHtml(file).catch(() => null);
        setOriginalPreviewHtml(html);
      } else if (ext === ".docx" || ext === ".pptx" || ext === ".xlsx") {
        setOriginalPreviewLoading(true);
        buildLocalOriginalPreviewHtml(file)
          .then((html) => {
            if (html) setOriginalPreviewHtml(html);
          })
          .catch(() => {})
          .finally(() => setOriginalPreviewLoading(false));
      } else if (ext === ".pdf") {
        setOriginalPreviewLoading(true);
        buildLocalPdfOriginalPreviewHtml(file)
          .then((html) => setOriginalPreviewHtml(html))
          .catch(() => {})
          .finally(() => setOriginalPreviewLoading(false));
      } else if (isOnline && cloudConfigured && !apiConfigIssue) {
        const controller = new AbortController();
        origPreviewAbortRef.current = controller;
        setOriginalPreviewLoading(true);
        const fd = new FormData();
        fd.append("file", file);
        fetch(resolveApiUrl("/api/preview-original"), {
          method: "POST",
          body: fd,
          headers: buildApiHeaders(),
          signal: controller.signal,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data?.html) {
              setOriginalPreviewHtml(data.html);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!controller.signal.aborted) {
              setOriginalPreviewLoading(false);
            }
          });
      }
    },
    [apiConfigIssue, cloudConfigured, downloadUrl, isOnline, revokeUrl]
  );

  const handleOpenOfflineDoc = useCallback(() => {
    if (!offlineDoc) return;
    revokeUrl(downloadUrl);
    const url = URL.createObjectURL(offlineDoc.blob);
    setDownloadUrl(url);
    setOutputBlob(offlineDoc.blob);
    setSaveFeedback(null);
    setOutputFilename(offlineDoc.outputFilename);
    setOutputSizeBytes(offlineDoc.sizeBytes);
    setVisualPreviewHtml(offlineDoc.previewHtml);
    setPreviewText(offlineDoc.previewText);
    setOriginalPreviewHtml(offlineDoc.originalPreviewHtml);
    setOriginalPreviewText(offlineDoc.originalPreviewText);
    setErrorMessage(null);
    setPhase("done");
    setPreviewTab("translated");
    setActivePage(1);
  }, [downloadUrl, offlineDoc, revokeUrl]);

  const handleSaveOutput = useCallback(async () => {
    if (!outputBlob || !outputFilename) return;
    try {
      if (offlineNativeEngine) {
        const saved = await saveTranslatedToDownloads(outputBlob, outputFilename);
        setSavedDownload(saved);
        setSaveFeedback(`تم الحفظ في: ${saved.relativePath}`);
      } else {
        const result = await saveTranslatedFile(outputBlob, outputFilename);
        setSaveFeedback(
          result.native
            ? `تم حفظ الملف في: ${result.locationLabel}`
            : "تم بدء تنزيل الملف."
        );
      }
      window.setTimeout(() => setSaveFeedback(null), 5000);
    } catch {
      setErrorMessage("تعذر حفظ الملف على الجهاز. تحقق من مساحة التخزين والأذونات.");
    }
  }, [offlineNativeEngine, outputBlob, outputFilename]);

  const handleOpenSavedOutput = useCallback(async () => {
    if (!savedDownload) return;
    try {
      await openSavedFileNative(savedDownload.uri, savedDownload.mimeType);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "لا يوجد تطبيق على الجهاز لفتح هذا النوع من الملفات."
      );
    }
  }, [savedDownload]);

  const handleShareOutput = useCallback(async () => {
    if (!outputBlob || !outputFilename) return;
    try {
      if (savedDownload && offlineNativeEngine) {
        await shareSavedFileNative(savedDownload.uri, savedDownload.mimeType);
        return;
      }
      const shared = await shareTranslatedFile(outputBlob, outputFilename);
      if (!shared) {
        await handleSaveOutput();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      if (!msg.toLowerCase().includes("cancel")) {
        setErrorMessage("تعذرت مشاركة الملف عبر تطبيقات الجهاز.");
      }
    }
  }, [handleSaveOutput, offlineNativeEngine, outputBlob, outputFilename, savedDownload]);

  const startLocalOfflineTranslation = useCallback(
    async (fileToTranslate: File, useBilingual: boolean) => {
      setErrorMessage(null);
      setMissingModelWarning(false);
      setTranslationWarnings([]);
      setSavedDownload(null);
      setSaveFeedback(null);

      // Verify both language models exist locally BEFORE starting (no fake success, no silent download)
      try {
        const status = await getOfflineModelsStatus();
        const srcStatus = status.models.find((m) => m.code === sourceLang);
        const tgtStatus = status.models.find((m) => m.code === targetLang);
        const missing: string[] = [];
        if (!srcStatus?.downloaded && !srcStatus?.builtIn) {
          missing.push(getLanguageInfo(sourceLang).nameAr);
        }
        if (targetLang !== sourceLang && !tgtStatus?.downloaded && !tgtStatus?.builtIn) {
          missing.push(getLanguageInfo(targetLang).nameAr);
        }
        if (missing.length > 0) {
          setMissingModelWarning(true);
          setErrorMessage(
            `نموذج اللغة (${missing.join(" و ")}) غير محمّل على الجهاز بعد. نزّله مرة واحدة من صفحة نماذج اللغات ثم اعمل بدون إنترنت.`
          );
          return;
        }
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error ? err.message : "تعذر التحقق من نماذج اللغات المحلية."
        );
        return;
      }

      stopActiveTransfers();
      localCancelRef.current = false;
      const jobId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      activeOfflineJobIdRef.current = jobId;

      setSelectedFile(fileToTranslate);
      setBilingual(useBilingual);
      setPhase("translating");
      setActiveStep("translate");
      setOverallDisplayPercent(2);
      setOverallEta(null);
      setOverallElapsed(0);
      setTranslatePercent(2);
      setTranslateEta(null);
      setTranslateStageText("جاري قراءة المستند محلياً...");

      const nowMs = performance.now();
      progressAnimRef.current = {
        targetOverall: 3,
        currentOverall: 2,
        targetTranslate: 3,
        currentTranslate: 2,
        crawlTranslateMax: 12,
        lastMilestonedFrac: 0,
        processStartMs: nowMs,
        translateStartMs: nowMs,
        aiStartMs: nowMs,
        lastRafMs: nowMs,
        smoothedOverallEta: null,
        smoothedTranslateEta: null,
        lastEtaTickMs: nowMs,
      };
      startSmoothAnimator();
      timerRef.current = window.setInterval(() => {
        const anim = progressAnimRef.current;
        if (anim.processStartMs !== null) {
          setOverallElapsed(Math.floor((performance.now() - anim.processStartMs) / 1000));
        }
      }, 400);

      try {
        const bytes = new Uint8Array(await fileToTranslate.arrayBuffer());
        const ext = getExtension(fileToTranslate.name);
        const targetRtl = isRtlLanguage(targetLang);

        const onProgress = (frac: number, stageText: string) => {
          const clamped = Math.max(0, Math.min(1, frac));
          setTranslateStageText(stageText);
          progressAnimRef.current.targetTranslate = Math.max(
            progressAnimRef.current.targetTranslate,
            clamped * 100
          );
          progressAnimRef.current.crawlTranslateMax = Math.min(96, clamped * 100 + 8);
          pushOverallTarget(5 + clamped * 88);
          const elapsed = (performance.now() - nowMs) / 1000;
          if (clamped >= 0.12 && clamped < 0.98 && elapsed >= 1) {
            const rem = Math.max(1, elapsed * ((1 - clamped) / clamped));
            setTranslateEta(rem);
            setOverallEta(rem + 0.5);
          }
        };

        const translateBatch = (
          texts: string[],
          onBatchProgress?: (done: number, total: number) => void
        ) =>
          translateTextsOffline(sourceLang, targetLang, texts, jobId, onBatchProgress);

        const result =
          ext === ".pdf"
            ? await translateLocalPdf({
                data: bytes,
                filename: fileToTranslate.name,
                sourceLang,
                targetLang,
                targetRtl,
                bilingual: useBilingual,
                enableOcr: true,
                translateBatch,
                onProgress,
                isCancelled: () => localCancelRef.current,
              })
            : await translateLocalDocument({
                data: bytes,
                filename: fileToTranslate.name,
                sourceLang,
                targetLang,
                targetRtl,
                bilingual: useBilingual,
                translateBatch,
                onProgress,
                isCancelled: () => localCancelRef.current,
              });

        if (result.cancelled || localCancelRef.current) {
          activeOfflineJobIdRef.current = null;
          stopActiveTransfers();
          setPhase("ready");
          return;
        }

        const outArrayBuffer = result.outputBytes.buffer.slice(
          result.outputBytes.byteOffset,
          result.outputBytes.byteOffset + result.outputBytes.byteLength
        ) as ArrayBuffer;
        const blob = new Blob([outArrayBuffer], { type: result.mimeType });
        const objectUrl = URL.createObjectURL(blob);

        // Automatically save output to Downloads/ترجمة/ via MediaStore (never prompts for folder)
        let savedInfo: SavedDownloadResult | null = null;
        try {
          setTranslateStageText("جاري حفظ الملف في Downloads/ترجمة/...");
          savedInfo = await saveTranslatedToDownloads(blob, result.outputFilename);
          setSavedDownload(savedInfo);
          setSaveFeedback(`تم الحفظ تلقائياً في: ${savedInfo.relativePath}`);
        } catch {
          setSaveFeedback("تم تجهيز الملف — اضغط حفظ لمحاولة الحفظ في التنزيلات.");
        }

        activeOfflineJobIdRef.current = null;
        stopActiveTransfers();
        revokeUrl(downloadUrl);
        setDownloadUrl(objectUrl);
        setOutputBlob(blob);
        setOutputFilename(savedInfo?.displayName || result.outputFilename);
        setOutputSizeBytes(blob.size);
        setVisualPreviewHtml(result.previewHtml);
        setPreviewText(result.previewText);
        if (result.originalPreviewHtml) setOriginalPreviewHtml(result.originalPreviewHtml);
        if (result.originalPreviewText !== null) setOriginalPreviewText(result.originalPreviewText);
        setTranslationWarnings(result.warnings);
        setOverallDisplayPercent(100);
        setTranslatePercent(100);
        setOverallEta(0);
        setTranslateEta(0);
        setPhase("done");

        const cachedPayload = {
          outputFilename: savedInfo?.displayName || result.outputFilename,
          sizeBytes: blob.size,
          blob,
          previewHtml: result.previewHtml,
          previewText: result.previewText,
          originalPreviewHtml: result.originalPreviewHtml || originalPreviewHtml,
          originalPreviewText: result.originalPreviewText ?? originalPreviewText,
        };
        void saveTranslatedDocOffline(cachedPayload).then(() => {
          setOfflineDoc({ ...cachedPayload, id: "latest", savedAt: Date.now() });
        });
        void addLibraryItem({
          filename: savedInfo?.displayName || result.outputFilename,
          kind: "translated",
          mimeType: result.mimeType,
          sizeBytes: blob.size,
          sourceLang,
          targetLang,
          bilingual: useBilingual,
          savedRelativePath: savedInfo?.relativePath,
          savedUri: savedInfo?.uri,
          previewHtml: result.previewHtml,
          previewText: result.previewText,
          blob,
        }).then(() => setLibraryRefresh((n) => n + 1));

        setPreviewTab("translated");
        setActivePage(1);
      } catch (err: unknown) {
        activeOfflineJobIdRef.current = null;
        stopActiveTransfers();
        if (err instanceof OcrModelMissingError) {
          setMissingModelTarget("ocr");
          setMissingModelWarning(true);
          setErrorMessage(err.message);
        } else if (err instanceof ScannedPdfError) {
          setMissingModelTarget("ocr");
          setMissingModelWarning(true);
          setErrorMessage(err.message);
        } else {
          const msg = err instanceof Error ? err.message : "فشلت الترجمة المحلية للمستند.";
          if (msg.includes("غير محمّل") || msg.includes("MODEL_NOT_DOWNLOADED")) {
            setMissingModelTarget("translate");
            setMissingModelWarning(true);
          }
          setErrorMessage(msg);
        }
        setPhase("ready");
      }
    },
    [
      downloadUrl,
      originalPreviewHtml,
      originalPreviewText,
      pushOverallTarget,
      revokeUrl,
      sourceLang,
      startSmoothAnimator,
      stopActiveTransfers,
      targetLang,
    ]
  );

  const startTranslation = useCallback(
    async (fileToTranslate: File, useBilingual: boolean) => {
      if (apiConfigIssue) {
        setErrorMessage(apiConfigIssue);
        return;
      }
      if (!isOnline) {
        setErrorMessage("تتطلب ترجمة مستند جديد اتصالاً بالإنترنت لتشغيل الذكاء الاصطناعي.");
        return;
      }

      setSaveFeedback(null);
      stopActiveTransfers();
      setSelectedFile(fileToTranslate);
      setBilingual(useBilingual);
      setErrorMessage(null);
      setPhase("translating");
      setActiveStep("upload");

    setOverallDisplayPercent(0);
    setOverallEta(null);
    setOverallElapsed(0);
    setUploadPercent(0);
    setUploadedBytes(0);
    setUploadEta(null);
    setTranslatePercent(0);
    setTranslateEta(null);
    setTranslateStageText("جاري قراءة المستند...");
    setDownloadPercent(0);
    setDownloadedBytes(0);
    setDownloadTotalBytes(null);
    setDownloadEta(null);

    const nowMs = performance.now();
    progressAnimRef.current = {
      targetOverall: 1,
      currentOverall: 0,
      targetTranslate: 0,
      currentTranslate: 0,
      crawlTranslateMax: 14,
      lastMilestonedFrac: 0,
      processStartMs: nowMs,
      translateStartMs: null,
      aiStartMs: null,
      lastRafMs: nowMs,
      smoothedOverallEta: null,
      smoothedTranslateEta: null,
      lastEtaTickMs: nowMs,
    };
    startSmoothAnimator();

    timerRef.current = window.setInterval(() => {
      const anim = progressAnimRef.current;
      const now = performance.now();
      if (anim.processStartMs !== null) {
        setOverallElapsed(Math.floor((now - anim.processStartMs) / 1000));
      }
      const dt = (now - anim.lastEtaTickMs) / 1000;
      anim.lastEtaTickMs = now;
      if (dt > 0 && dt < 2) {
        const minHold = anim.targetTranslate < 94 ? 2.5 : 0.8;
        if (anim.smoothedOverallEta !== null && anim.smoothedOverallEta > minHold) {
          const pace = anim.smoothedOverallEta <= 6 && anim.targetTranslate < 94 ? 0.35 : 1.0;
          anim.smoothedOverallEta = Math.max(minHold, anim.smoothedOverallEta - dt * pace);
          setOverallEta(anim.smoothedOverallEta);
        }
        if (anim.smoothedTranslateEta !== null && anim.smoothedTranslateEta > minHold) {
          const pace = anim.smoothedTranslateEta <= 6 && anim.targetTranslate < 94 ? 0.35 : 1.0;
          anim.smoothedTranslateEta = Math.max(minHold, anim.smoothedTranslateEta - dt * pace);
          setTranslateEta(anim.smoothedTranslateEta);
        }
      }
    }, 250);

    const formData = new FormData();
    formData.append("file", fileToTranslate);
    formData.append("bilingual", String(useBilingual));

    try {
      // Phase 1: Upload (0% -> 12% of overall)
      const uploadStartMs = performance.now();
      const { jobId } = await new Promise<{ jobId: string; outputFilename: string }>(
        (resolve, reject) => {
          const xhr = new XMLHttpRequest();
          activeXhrRef.current = xhr;
          xhr.open("POST", resolveApiUrl("/api/translate/start"));
          xhr.setRequestHeader("X-Requested-With", "MostanadTranslator");

          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable && ev.total > 0) {
              const frac = ev.loaded / ev.total;
              setUploadedBytes(ev.loaded);
              setUploadPercent(Math.round(frac * 100));
              pushOverallTarget(frac * 12);
              const elapsed = (performance.now() - uploadStartMs) / 1000;
              if (elapsed > 0.25 && ev.loaded > 0) {
                const bps = ev.loaded / elapsed;
                setUploadEta(Math.max(0, (ev.total - ev.loaded) / bps));
              }
            }
          };

          xhr.onload = () => {
            activeXhrRef.current = null;
            if (xhr.status >= 200 && xhr.status < 300) {
              setUploadedBytes(fileToTranslate.size);
              setUploadPercent(100);
              setUploadEta(0);
              pushOverallTarget(12);
              try {
                resolve(JSON.parse(xhr.responseText));
              } catch {
                reject(new Error("استجابة غير صالحة من الخادم."));
              }
            } else {
              try {
                const err = JSON.parse(xhr.responseText);
                reject(new Error(err.error || "تعذر رفع المستند."));
              } catch {
                reject(new Error("تعذر رفع المستند."));
              }
            }
          };

          xhr.onerror = () => {
            activeXhrRef.current = null;
            reject(new Error("تعذر الاتصال بالخادم أثناء رفع المستند."));
          };

          xhr.onabort = () => {
            activeXhrRef.current = null;
            reject(new Error("__ABORTED__"));
          };

          xhr.send(formData);
        }
      );

      activeJobIdRef.current = jobId;

      // Phase 2: Translation (12% -> 92% of overall)
      setActiveStep("translate");
      progressAnimRef.current.translateStartMs = performance.now();

      const sseResult = await new Promise<{
        outputSizeBytes: number | null;
        hasVisualPreview: boolean;
        hasOriginalPreview: boolean;
      }>((resolve, reject) => {
        let settled = false;

        const cleanupStreams = () => {
          if (activeSseRef.current) {
            activeSseRef.current.close();
            activeSseRef.current = null;
          }
          if (activePollRef.current !== null) {
            window.clearInterval(activePollRef.current);
            activePollRef.current = null;
          }
        };

        const finishSuccess = (info: {
          outputSizeBytes: number | null;
          hasVisualPreview: boolean;
          hasOriginalPreview: boolean;
        }) => {
          if (settled) return;
          settled = true;
          cleanupStreams();
          resolve(info);
        };

        const finishError = (msg: string) => {
          if (settled) return;
          settled = true;
          cleanupStreams();
          reject(new Error(msg));
        };

        const applyStatusSnapshot = (data: {
          progress: number;
          stage: string;
          done: boolean;
          error: string | null;
          outputSizeBytes?: number | null;
          hasVisualPreview?: boolean;
          hasOriginalPreview?: boolean;
        }) => {
          if (data.error) {
            finishError(data.error);
            return;
          }

          const frac = Math.max(0, Math.min(1, data.progress));
          if (data.stage) setTranslateStageText(data.stage);

          const anim = progressAnimRef.current;
          const now = performance.now();
          const rawPct = frac * 100;
          anim.targetTranslate = Math.max(anim.targetTranslate, rawPct);
          anim.crawlTranslateMax =
            frac < 0.94 ? Math.min(93, Math.max(anim.targetTranslate, rawPct + 16)) : anim.targetTranslate;
          pushOverallTarget(12 + (anim.targetTranslate / 100) * 80);

          // Start AI-phase clock once local file parsing finishes (frac >= 0.06)
          if (frac >= 0.06 && anim.aiStartMs === null) {
            anim.aiStartMs = now;
          }

          // Recompute ETA ONLY when server progress genuinely advances so the timer never climbs upward during a poll wait
          const milestoneAdvanced = frac > anim.lastMilestonedFrac + 0.015;
          if (milestoneAdvanced) {
            anim.lastMilestonedFrac = frac;
            const aiFrac = Math.max(0, Math.min(1, (frac - 0.06) / 0.88));
            if (anim.aiStartMs !== null && aiFrac >= 0.1 && frac < 0.99) {
              const aiElapsed = (now - anim.aiStartMs) / 1000;
              if (aiElapsed >= 1.2) {
                const rawTranslateEta = Math.min(300, aiElapsed * ((1 - aiFrac) / aiFrac));
                if (anim.smoothedTranslateEta === null) {
                  anim.smoothedTranslateEta = rawTranslateEta;
                } else {
                  const blended = anim.smoothedTranslateEta * 0.72 + rawTranslateEta * 0.28;
                  // Never jump upward abruptly while user is watching countdown
                  anim.smoothedTranslateEta = Math.min(blended, anim.smoothedTranslateEta + 1.5);
                }
                setTranslateEta(anim.smoothedTranslateEta);

                const rawOverallEta = Math.min(300, anim.smoothedTranslateEta + (frac < 0.94 ? 1.5 : 0.4));
                if (anim.smoothedOverallEta === null) {
                  anim.smoothedOverallEta = rawOverallEta;
                } else {
                  const blendedOverall = anim.smoothedOverallEta * 0.72 + rawOverallEta * 0.28;
                  anim.smoothedOverallEta = Math.min(blendedOverall, anim.smoothedOverallEta + 1.5);
                }
                setOverallEta(anim.smoothedOverallEta);
              }
            }
          }

          if (data.done) {
            anim.targetTranslate = 100;
            anim.currentTranslate = 100;
            anim.crawlTranslateMax = 100;
            setTranslatePercent(100);
            setTranslateEta(0);
            pushOverallTarget(92);
            finishSuccess({
              outputSizeBytes: data.outputSizeBytes ?? null,
              hasVisualPreview: Boolean(data.hasVisualPreview),
              hasOriginalPreview: Boolean(data.hasOriginalPreview),
            });
          }
        };

        const sse = new EventSource(
          resolveApiUrl(`/api/translate/progress/${encodeURIComponent(jobId)}`)
        );
        activeSseRef.current = sse;

        sse.onmessage = (event) => {
          try {
            applyStatusSnapshot(JSON.parse(event.data));
          } catch {
            // Ignore malformed SSE
          }
        };

        sse.onerror = () => {
          if (activeSseRef.current) {
            activeSseRef.current.close();
            activeSseRef.current = null;
          }
        };

        activePollRef.current = window.setInterval(async () => {
          try {
            const r = await fetch(
              resolveApiUrl(`/api/translate/status/${encodeURIComponent(jobId)}`),
              { headers: buildApiHeaders() }
            );
            if (!r.ok) {
              if (r.status === 404) {
                finishError("انتهت جلسة الترجمة على الخادم. يرجى المحاولة مرة أخرى.");
              }
              return;
            }
            const snap = await r.json();
            if (snap.cancelled) {
              finishError("__ABORTED__");
              return;
            }
            applyStatusSnapshot(snap);
          } catch {
            // Transient network error ignored
          }
        }, 700);
      });

      // Phase 3: Download (92% -> 100% of overall)
      setActiveStep("download");
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const downloadStartMs = performance.now();

      const res = await fetch(
        resolveApiUrl(`/api/translate/result/${encodeURIComponent(jobId)}`),
        {
          headers: buildApiHeaders(),
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        const errPayload = await res.json().catch(() => null);
        throw new Error(errPayload?.error || "تعذر تنزيل المستند المترجم.");
      }

      const contentLenHeader = res.headers.get("Content-Length");
      const expectedBytes = contentLenHeader
        ? Number(contentLenHeader)
        : sseResult.outputSizeBytes;
      if (expectedBytes && Number.isFinite(expectedBytes)) {
        setDownloadTotalBytes(expectedBytes);
      }

      const reader = res.body?.getReader();
      let blob: Blob;
      if (reader) {
        const chunks: BlobPart[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            setDownloadedBytes(received);
            if (expectedBytes && expectedBytes > 0) {
              const frac = Math.min(1, received / expectedBytes);
              setDownloadPercent(Math.round(frac * 100));
              pushOverallTarget(92 + frac * 8);
              const elapsed = (performance.now() - downloadStartMs) / 1000;
              if (elapsed > 0.15 && received > 0) {
                const bps = received / elapsed;
                setDownloadEta(Math.max(0, (expectedBytes - received) / bps));
              }
            }
          }
        }
        const mime = res.headers.get("Content-Type") || "application/octet-stream";
        blob = new Blob(chunks, { type: mime });
      } else {
        blob = await res.blob();
      }

      setDownloadedBytes(blob.size);
      setDownloadTotalBytes(blob.size);
      setDownloadPercent(100);
      setDownloadEta(0);
      pushOverallTarget(100);
      setOverallDisplayPercent(100);
      setOverallEta(0);

      const ext = getExtension(fileToTranslate.name);
      let previewHtmlStr: string | null = null;
      let previewTextStr: string | null = null;
      if (TEXT_EXTENSIONS.has(ext)) {
        previewTextStr = await blob.text();
        setPreviewText(previewTextStr);
      } else if (ext === ".html" || ext === ".htm") {
        setPreviewText(null);
        previewHtmlStr = await blob.text();
      } else if (sseResult.hasVisualPreview) {
        setPreviewText(null);
        const prevRes = await fetch(
          resolveApiUrl(`/api/translate/preview/${encodeURIComponent(jobId)}`),
          { headers: buildApiHeaders() }
        ).catch(() => null);
        if (prevRes?.ok) {
          previewHtmlStr = await prevRes.text();
        }
      }

      let resolvedOrigHtml = originalPreviewHtml;
      if (!resolvedOrigHtml && sseResult.hasOriginalPreview) {
        const origRes = await fetch(
          resolveApiUrl(`/api/translate/preview-original/${encodeURIComponent(jobId)}`),
          { headers: buildApiHeaders() }
        ).catch(() => null);
        if (origRes?.ok) {
          resolvedOrigHtml = await origRes.text();
          setOriginalPreviewHtml(resolvedOrigHtml);
        }
      }

      const stem = ext ? fileToTranslate.name.slice(0, -ext.length) : fileToTranslate.name;
      const headerFilename = res.headers.get("X-Output-Filename");
      const finalName = headerFilename
        ? decodeURIComponent(headerFilename)
        : `${stem}_${useBilingual ? "bilingual" : "ar"}${ext}`;

      const objectUrl = URL.createObjectURL(blob);
      activeJobIdRef.current = null;
      stopActiveTransfers();
      setDownloadUrl(objectUrl);
      setOutputBlob(blob);
      setOutputFilename(finalName);
      setOutputSizeBytes(blob.size);
      setVisualPreviewHtml(previewHtmlStr);
      setPhase("done");

      // Persist latest translated document locally in IndexedDB for offline access
      const cachedPayload = {
        outputFilename: finalName,
        sizeBytes: blob.size,
        blob,
        previewHtml: previewHtmlStr,
        previewText: previewTextStr,
        originalPreviewHtml: resolvedOrigHtml,
        originalPreviewText,
      };
      void saveTranslatedDocOffline(cachedPayload).then(() => {
        setOfflineDoc({ ...cachedPayload, id: "latest", savedAt: Date.now() });
      });
      void addLibraryItem({
        filename: finalName,
        kind: "translated",
        mimeType: blob.type || "application/octet-stream",
        sizeBytes: blob.size,
        sourceLang,
        targetLang,
        bilingual: useBilingual,
        previewHtml: previewHtmlStr,
        previewText: previewTextStr,
        blob,
      })
        .then(() => setLibraryRefresh((n) => n + 1))
        .catch(() => {});

      // Auto-slide automatically to dedicated Preview Page on completion
      setPreviewTab("translated");
      setActivePage(1);
    } catch (err: unknown) {
      activeJobIdRef.current = null;
      stopActiveTransfers();
      const message = err instanceof Error ? err.message : "حدث خطأ غير متوقع أثناء المعالجة.";
      if (message !== "__ABORTED__") {
        setErrorMessage(message);
        setPhase("ready");
      }
    }
    },
    [apiConfigIssue, isOnline, originalPreviewHtml, originalPreviewText, pushOverallTarget, startSmoothAnimator, stopActiveTransfers]
  );

  const handleQueueOffline = useCallback(async () => {
    if (!selectedFile) return;
    await saveQueuedFileOffline(selectedFile, bilingual);
    setQueuedJob({
      id: "pending",
      file: selectedFile,
      bilingual,
      queuedAt: Date.now(),
    });
    setSelectedFile(null);
    setOriginalPreviewHtml(null);
    setOriginalPreviewText(null);
    setErrorMessage(null);
    setPhase("idle");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [bilingual, selectedFile]);

  const handleCancelQueuedJob = useCallback(async () => {
    await clearQueuedFileOffline();
    setQueuedJob(null);
  }, []);

  const handleTranslate = () => {
    if (!selectedFile) return;
    if (offlineNativeEngine) {
      void startLocalOfflineTranslation(selectedFile, bilingual);
      return;
    }
    if (!isOnline) {
      void handleQueueOffline();
      return;
    }
    void startTranslation(selectedFile, bilingual);
  };

  useEffect(() => {
    if (
      offlineNativeEngine ||
      !isOnline ||
      !cloudConfigured ||
      apiConfigIssue ||
      !queuedJob ||
      phase === "translating" ||
      autoResumeLockRef.current
    ) {
      return;
    }
    autoResumeLockRef.current = true;
    const jobToRun = queuedJob;
    setQueuedJob(null);
    void clearQueuedFileOffline();
    void startTranslation(jobToRun.file, jobToRun.bilingual).finally(() => {
      autoResumeLockRef.current = false;
    });
  }, [apiConfigIssue, cloudConfigured, isOnline, offlineNativeEngine, phase, queuedJob, startTranslation]);

  const hasOriginalPreview =
    originalPreviewText !== null || originalPreviewHtml !== null || originalPreviewLoading;
  const hasTranslatedPreview =
    phase === "done" && (previewText !== null || visualPreviewHtml !== null);
  const canSwipeToPreview = Boolean(selectedFile) || hasTranslatedPreview;

  // Long-press on upload frame -> toggle fullscreen
  const handleDropzonePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    longPressTriggeredRef.current = false;
    longPressOriginRef.current = { x: e.clientX, y: e.clientY };
    setIsHoldActive(true);
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      longPressTimerRef.current = null;
      setIsHoldActive(false);
      void toggleAppFullscreen();
    }, LONG_PRESS_MS);
  };

  const handleDropzonePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!longPressOriginRef.current) return;
    const dist = Math.hypot(
      e.clientX - longPressOriginRef.current.x,
      e.clientY - longPressOriginRef.current.y
    );
    if (dist > 10) {
      clearLongPressTimer();
    }
  };

  const handleDropzoneClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (offlineNativeEngine) {
      void pickDocumentWithSaf()
        .then((file) => {
          if (file) void acceptFile(file);
        })
        .catch((err: unknown) => {
          setErrorMessage(
            err instanceof Error ? err.message : "تعذر فتح مدير الملفات على الجهاز."
          );
        });
      return;
    }
    fileInputRef.current?.click();
  };

  // Interactive horizontal swipe gesture with live finger/pointer tracking
  const beginSwipe = (clientX: number, clientY: number) => {
    swipeRef.current = {
      startX: clientX,
      startY: clientY,
      tracking: true,
      lockedHorizontal: false,
    };
  };

  const moveSwipe = (clientX: number, clientY: number) => {
    const s = swipeRef.current;
    if (!s.tracking) return;
    const dx = clientX - s.startX;
    const dy = clientY - s.startY;

    if (!s.lockedHorizontal) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        s.lockedHorizontal = true;
        setIsSwiping(true);
        clearLongPressTimer();
      } else if (Math.abs(dy) > 16) {
        s.tracking = false;
        return;
      } else {
        return;
      }
    }

    if (activePage === 0) {
      // Allow dragging left (dx < 0) toward Page 1 if preview exists
      const capped = canSwipeToPreview ? Math.max(-220, Math.min(24, dx)) : Math.max(-24, Math.min(24, dx));
      setDragOffsetPx(capped);
    } else {
      // Allow dragging right (dx > 0) back toward Page 0
      const capped = Math.min(220, Math.max(-24, dx));
      setDragOffsetPx(capped);
    }
  };

  const endSwipe = (clientX: number) => {
    const s = swipeRef.current;
    if (!s.tracking) return;
    const dx = clientX - s.startX;
    const wasHorizontal = s.lockedHorizontal;
    s.tracking = false;
    s.lockedHorizontal = false;
    setIsSwiping(false);
    setDragOffsetPx(0);

    if (!wasHorizontal && Math.abs(dx) < 55) return;
    if (dx <= -55 && activePage === 0 && canSwipeToPreview) {
      setActivePage(1);
    } else if (dx >= 55 && activePage === 1) {
      setActivePage(0);
    }
  };

  const openLibraryPreview = useCallback(
    (item: LibraryItem) => {
      if (item.blob) {
        revokeUrl(downloadUrl);
        setDownloadUrl(URL.createObjectURL(item.blob));
        setOutputBlob(item.blob);
      }
      setOutputFilename(item.filename);
      setOutputSizeBytes(item.sizeBytes);
      setVisualPreviewHtml(item.previewHtml ?? null);
      setPreviewText(item.previewText ?? null);
      if (item.savedUri) {
        setSavedDownload({
          uri: item.savedUri,
          displayName: item.filename,
          relativePath: item.savedRelativePath || `Downloads/ترجمة/${item.filename}`,
          mimeType: item.mimeType,
        });
      }
      setPhase("done");
      setPreviewTab("translated");
      setActiveTab("files");
      setActivePage(1);
    },
    [downloadUrl, revokeUrl]
  );

  const resolvedAppDir = uiDir === "auto" ? (uiLang === "en" ? "ltr" : "rtl") : uiDir;

  return (
    <div
      dir={resolvedAppDir}
      className="h-[100dvh] w-full overflow-hidden overscroll-x-none app-canvas select-none"
      onTouchStart={(e) => {
        if (activeTab === "files" && e.touches.length === 1) {
          beginSwipe(e.touches[0].clientX, e.touches[0].clientY);
        }
      }}
      onTouchMove={(e) => {
        if (activeTab === "files" && e.touches.length === 1) {
          moveSwipe(e.touches[0].clientX, e.touches[0].clientY);
        }
      }}
      onTouchEnd={(e) => {
        if (activeTab === "files" && e.changedTouches.length === 1) {
          endSwipe(e.changedTouches[0].clientX);
        }
      }}
      onPointerDown={(e) => {
        if (activeTab === "files" && e.pointerType === "mouse" && e.button === 0) {
          beginSwipe(e.clientX, e.clientY);
        }
      }}
      onPointerMove={(e) => {
        if (activeTab === "files" && e.pointerType === "mouse") {
          moveSwipe(e.clientX, e.clientY);
        }
      }}
      onPointerUp={(e) => {
        if (activeTab === "files" && e.pointerType === "mouse") {
          endSwipe(e.clientX);
        }
      }}
      onPointerCancel={() => {
        swipeRef.current.tracking = false;
        swipeRef.current.lockedHorizontal = false;
        setIsSwiping(false);
        setDragOffsetPx(0);
      }}
    >
      {/* Non-Files Tabs (Words, Library, Scan, Settings, Support) */}
      {activeTab !== "files" && (
        <div className="h-full w-full overflow-y-auto safe-area-top pb-[76px]">
          {activeTab === "words" && (
            <WordsTab
              sourceLang={sourceLang}
              targetLang={targetLang}
              onChangeSourceLang={setSourceLang}
              onChangeTargetLang={setTargetLang}
              onOpenModels={() => {
                setModelsInitialSection("translate");
                setShowModelsManager(true);
              }}
            />
          )}
          {activeTab === "library" && (
            <LibraryTab
              onPreviewItem={openLibraryPreview}
              refreshSignal={libraryRefresh}
            />
          )}
          {activeTab === "scan" && (
            <ScanTab
              targetLang={targetLang}
              onOpenOcrModels={() => {
                setModelsInitialSection("ocr");
                setShowModelsManager(true);
              }}
              onLibraryChanged={() => setLibraryRefresh((n) => n + 1)}
            />
          )}
          {activeTab === "settings" && (
            <SettingsTab
              activeTheme={activeTheme}
              onSelectTheme={setActiveTheme}
              uiLang={uiLang}
              uiDir={uiDir}
              onChangeUiLang={setUiLang}
              onChangeUiDir={setUiDir}
              sourceLang={sourceLang}
              targetLang={targetLang}
              onChangeSourceLang={setSourceLang}
              onChangeTargetLang={setTargetLang}
              fontSettings={fontSettings}
              onChangeFontSettings={setFontSettings}
              onChangeAppIcon={setAppIconUrl}
              onOpenModels={() => {
                setModelsInitialSection("translate");
                setShowModelsManager(true);
              }}
              initialSection={settingsInitialSection}
              updateCheckResult={updateCheckResult}
              onUpdateCheckResult={setUpdateCheckResult}
            />
          )}
          {activeTab === "support" && <SupportTab />}
        </div>
      )}

      {/* Files Tab: 2-Page Full-Viewport Absolute Pager (Upload & Work <-> Dedicated Preview) */}
      <div
        className={`relative h-full w-full overflow-hidden ${
          activeTab === "files" ? "block" : "hidden"
        }`}
      >
        {/* ================================================================
            PAGE 1 (Main Workspace — Always First): Upload, Bilingual Switch, Progress, Done
            ================================================================ */}
        <div
          dir={resolvedAppDir}
          aria-hidden={activePage !== 0}
          className={`absolute inset-0 overflow-y-auto flex flex-col items-center justify-center px-4 py-6 pb-[84px] sm:px-6 safe-area-top ${
            isSwiping ? "" : "transition-transform duration-300 ease-out"
          } ${activePage === 0 ? "pointer-events-auto" : "pointer-events-none"}`}
          style={{
            transform: `translateX(calc(${activePage === 0 ? "0%" : "-100%"} + ${dragOffsetPx}px))`,
          }}
        >
          <div className="w-full max-w-xl">
            {/* Compact Brand Header */}
            <header className="flex items-center justify-between gap-3 mb-5 px-1">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-full overflow-hidden border app-border shrink-0">
                  <img
                    src={appIconUrl}
                    alt="مترجم المستندات"
                    className="w-full h-full object-cover scale-[1.03]"
                  />
                </div>
                <div className="min-w-0">
                  <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-tight truncate">
                    {uiLang === "en" ? "Document Translator Pro" : "مترجم المستندات برو"}
                  </h1>
                  <p className="text-[12.5px] app-muted truncate">
                    {uiLang === "en"
                      ? "Offline translation & OCR keeping your layout"
                      : "ترجمة محلية وOCR مع الحفاظ على التنسيق"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setModelsInitialSection("translate");
                    setShowModelsManager(true);
                  }}
                  aria-label="إدارة نماذج اللغات للعمل بدون إنترنت"
                  className="min-h-[40px] px-3 rounded-xl app-surface border app-border app-accent-text text-[13px] font-medium flex items-center gap-1.5 transition-opacity cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                >
                  <HardDrive className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">النماذج</span>
                </button>

                {!isInstalled && !nativePlatform && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isInstallable) {
                        void install();
                      } else {
                        setLinkCopied(false);
                        setShowInstallGuide(true);
                      }
                    }}
                    aria-label="تثبيت التطبيق"
                    className="min-h-[40px] px-3 rounded-xl app-accent-btn text-[13px] font-medium flex items-center gap-1.5 transition-opacity cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                  >
                    <Smartphone className="w-4 h-4" aria-hidden="true" />
                    <span>تثبيت</span>
                  </button>
                )}

                {canSwipeToPreview && (
                  <button
                    type="button"
                    onClick={() => setActivePage(1)}
                    aria-label="الانتقال إلى صفحة المعاينة"
                    className="min-h-[40px] px-3 rounded-xl app-surface border app-border app-accent-text text-[13px] font-medium flex items-center gap-1 transition-opacity cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                  >
                    <Eye className="w-4 h-4" aria-hidden="true" />
                    <span>المعاينة</span>
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </header>

            {/* Optional non-blocking Update Notification Banner */}
            {updateCheckResult?.status === "update_available" &&
              updateCheckResult.manifest &&
              !updateBannerDismissed && (
                <div className="mb-3 rounded-2xl border-2 border-[var(--accent-primary)] app-surface px-4 py-2.5 flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsInitialSection("updates");
                      setActiveTab("settings");
                    }}
                    className="flex items-center gap-2 min-w-0 text-right cursor-pointer"
                  >
                    <Download className="w-4 h-4 app-accent-text shrink-0" />
                    <span className="text-[12.5px] font-semibold truncate">
                      يتوفر إصدار جديد: {updateCheckResult.manifest.versionName} — اضغط للتحديث
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="إخفاء إشعار التحديث"
                    onClick={() => setUpdateBannerDismissed(true)}
                    className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg app-muted cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

            {/* Primary Card */}
            <section
              aria-label="مترجم المستندات"
              className="w-full app-surface border app-border rounded-[24px] p-5 sm:p-6"
            >
              {!offlineNativeEngine && apiConfigIssue && (
                <div
                  role="alert"
                  className="mb-4 rounded-2xl border app-danger px-4 py-3 flex items-start gap-2 text-[12.5px] leading-relaxed"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{apiConfigIssue}</span>
                </div>
              )}

              {!isOnline && (
                <div className="mb-4 rounded-2xl border app-border app-soft/50 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-[12.5px] app-muted">
                  <span className="flex items-center gap-2 min-w-0">
                    <WifiOff className="w-4 h-4 app-accent-text shrink-0" aria-hidden="true" />
                    <span>
                      {offlineNativeEngine
                        ? "Offline — اختيار الملفات والترجمة المحلية والحفظ تعمل عبر النماذج المحمّلة"
                        : "بدون إنترنت — يمكنك معاينة آخر مستند أو حفظ ملف للانتظار"}
                    </span>
                  </span>
                  {offlineDoc && (
                    <button
                      type="button"
                      onClick={handleOpenOfflineDoc}
                      className="text-[12.5px] font-semibold app-accent-text hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      فتح آخر مستند محفوظ
                    </button>
                  )}
                </div>
              )}

              {queuedJob && (
                <div className="mb-4 rounded-2xl border app-border app-soft px-4 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Clock className="w-4 h-4 app-accent-text shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold truncate">
                        {queuedJob.file.name}
                      </p>
                      <p className="text-[11.5px] app-muted">
                        في قائمة الانتظار — سيبدأ الرفع والترجمة فور عودة الإنترنت
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCancelQueuedJob()}
                    aria-label="إلغاء الملف المنتظر"
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl app-muted hover:text-[var(--danger-text)] hover:opacity-80 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_EXTENSIONS.join(",")}
                className="hidden"
                onChange={(e) => acceptFile(e.target.files?.[0])}
              />

              {/* Dropzone (with Long-Press Fullscreen Toggle) */}
              {(phase === "idle" || phase === "ready") && (
                <button
                  type="button"
                  onClick={handleDropzoneClick}
                  onPointerDown={handleDropzonePointerDown}
                  onPointerMove={handleDropzonePointerMove}
                  onPointerUp={clearLongPressTimer}
                  onPointerCancel={clearLongPressTimer}
                  onPointerLeave={clearLongPressTimer}
                  onContextMenu={(e) => e.preventDefault()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    acceptFile(e.dataTransfer.files?.[0]);
                  }}
                  className={`w-full min-h-[154px] rounded-2xl border-[1.5px] border-dashed px-5 py-6 flex flex-col items-center justify-center gap-2 text-center cursor-pointer transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] ${
                    isHoldActive
                      ? "scale-[0.985] border-[var(--accent-primary)] app-soft"
                      : isDraggingFile
                        ? "border-[var(--accent-primary)] app-soft"
                        : "app-border app-canvas/60 hover:border-[var(--accent-primary)] hover:bg-[var(--bg-soft)]"
                  }`}
                >
                  <Upload className="w-7 h-7 app-accent-text stroke-[1.75]" aria-hidden="true" />
                  <span className="text-[15px] font-medium">
                    اختر مستنداً أو اسحبه هنا
                  </span>
                  <span className="text-[12.5px] app-muted">
                    PDF (نصي أو مصوّر OCR) · Word · PowerPoint · Excel · HTML · TXT
                  </span>
                </button>
              )}

              {/* Selected File Chip (when ready) */}
              {phase === "ready" && selectedFile && (
                <div className="mt-4 flex items-center justify-between gap-3 app-soft border app-border rounded-2xl px-4 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-5 h-5 app-accent-text shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium truncate">
                        {selectedFile.name}
                      </p>
                      <p className="text-[12px] app-muted tabular-nums">
                        {formatFileSize(selectedFile.size)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {hasOriginalPreview && (
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewTab("original");
                          setActivePage(1);
                        }}
                        aria-label="معاينة الملف"
                        className="min-h-[40px] px-2.5 rounded-xl text-[13px] font-medium app-accent-text hover:bg-[var(--bg-surface)]/70 flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                      >
                        <Eye className="w-4 h-4" />
                        <span>معاينة</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleReset}
                      aria-label="إزالة الملف"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl app-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/70 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Language Pair Selector (Idle + Ready) */}
              {(phase === "idle" || phase === "ready") && (
                <div className="mt-3.5 flex items-center gap-2 rounded-2xl border app-border app-soft/40 px-3 py-2.5">
                  <select
                    aria-label="لغة المستند الأصلية"
                    value={sourceLang}
                    onChange={(e) => setSourceLang(e.target.value)}
                    className="flex-1 min-w-0 h-9 rounded-xl border app-border app-surface px-2.5 text-[13px] font-medium focus:outline-2 focus:outline-[var(--accent-primary)]"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={`src-${lang.code}`} value={lang.code}>
                        من: {lang.nameAr}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    aria-label="تبديل اللغات"
                    onClick={() => {
                      const prevSrc = sourceLang;
                      setSourceLang(targetLang);
                      setTargetLang(prevSrc);
                    }}
                    className="h-9 w-9 rounded-xl border app-border app-surface hover:bg-[var(--bg-soft)] app-accent-text flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <select
                    aria-label="لغة الترجمة المستهدفة"
                    value={targetLang}
                    onChange={(e) => setTargetLang(e.target.value)}
                    className="flex-1 min-w-0 h-9 rounded-xl border app-border app-surface px-2.5 text-[13px] font-medium focus:outline-2 focus:outline-[var(--accent-primary)]"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={`tgt-${lang.code}`} value={lang.code}>
                        إلى: {lang.nameAr}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Always-Visible Persistent "ثنائي اللغة" Switch (Idle + Ready) */}
              {(phase === "idle" || phase === "ready") && (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border app-border app-soft/40 px-4 py-3">
                  <div className="min-w-0">
                    <span
                      id="bilingual-label"
                      className="block text-[14px] font-medium"
                    >
                      ثنائي اللغة
                    </span>
                    <span className="block text-[12px] app-muted">
                      النص الأصلي بجانب الترجمة ({getLanguageInfo(targetLang).nameAr})
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={bilingual}
                    aria-labelledby="bilingual-label"
                    onClick={() => setBilingual((v) => !v)}
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] ${
                      bilingual ? "bg-[var(--accent-primary)]" : "bg-[var(--border-hairline)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                        bilingual
                          ? resolvedAppDir === "rtl"
                            ? "-translate-x-5"
                            : "translate-x-5"
                          : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              )}

              {/* Translate / Queue Offline CTA (when ready) */}
              {phase === "ready" && selectedFile && (
                <button
                  type="button"
                  onClick={handleTranslate}
                  className="mt-3.5 w-full min-h-[48px] px-6 py-3 rounded-2xl app-accent-btn active:scale-[0.99] text-[15px] font-semibold flex items-center justify-center gap-2.5 transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
                >
                  {offlineNativeEngine ? (
                    <>
                      <Languages className="w-5 h-5" aria-hidden="true" />
                      <span>ترجمة محلية إلى {getLanguageInfo(targetLang).nameAr}</span>
                    </>
                  ) : isOnline ? (
                    <>
                      <Languages className="w-5 h-5" aria-hidden="true" />
                      <span>ترجمة إلى {getLanguageInfo(targetLang).nameAr}</span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-5 h-5" aria-hidden="true" />
                      <span>حفظ في الانتظار حتى عودة الإنترنت</span>
                    </>
                  )}
                </button>
              )}

              {/* Translating State: Overall Progress + Active-Stage-Only Progress (No Step Log) */}
              {phase === "translating" && selectedFile && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 pb-3.5 border-b app-border">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-5 h-5 app-accent-text shrink-0" aria-hidden="true" />
                      <span className="text-[14px] font-medium truncate">
                        {selectedFile.name}
                      </span>
                    </div>
                    <span className="text-[12.5px] app-muted whitespace-nowrap shrink-0 tabular-nums">
                      {formatFileSize(selectedFile.size)}
                    </span>
                  </div>

                  {/* Overall Progress Bar */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[14px]">
                      <span className="font-semibold">التقدم الكلي</span>
                      <span className="text-[13px] app-accent-text font-semibold tabular-nums">
                        {overallDisplayPercent}% ·{" "}
                        {overallEta !== null
                          ? formatRemainingTime(overallEta, "")
                          : `جاري التقدير · منقضي ${formatSeconds(overallElapsed)}`}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="التقدم الكلي"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={overallDisplayPercent}
                      className="w-full h-2.5 rounded-full app-soft overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-[var(--accent-primary)]"
                        style={{ width: `${overallDisplayPercent}%` }}
                      />
                    </div>
                  </div>

                  {/* Active-Stage-Only Bar */}
                  {activeStep === "upload" && (
                    <div className="rounded-2xl app-canvas/70 border app-border p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="flex items-center gap-2 font-medium">
                          <Upload className="w-4 h-4 app-accent-text" aria-hidden="true" />
                          <span>رفع المستند</span>
                        </span>
                        <span className="text-[12px] app-muted tabular-nums">
                          {formatFileSize(uploadedBytes)} / {formatFileSize(selectedFile.size)} ·{" "}
                          {formatRemainingTime(uploadEta, `${uploadPercent}%`)}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label="تقدم الرفع"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={uploadPercent}
                        className="w-full h-1.5 rounded-full app-soft overflow-hidden"
                      >
                        <div
                          className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-150 ease-out"
                          style={{ width: `${uploadPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {activeStep === "translate" && (
                    <div className="rounded-2xl app-canvas/70 border app-border p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="flex items-center gap-2 font-medium min-w-0">
                          <Loader2
                            className="w-4 h-4 app-accent-text animate-spin shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">{translateStageText}</span>
                        </span>
                        <span className="text-[12px] app-muted tabular-nums shrink-0">
                          {translatePercent}%
                          {translateEta !== null
                            ? ` · ${formatRemainingTime(translateEta, "")}`
                            : " · جاري التقدير..."}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label="تقدم الترجمة"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={translatePercent}
                        className="w-full h-1.5 rounded-full app-soft overflow-hidden"
                      >
                        <div
                          className="h-full rounded-full bg-[var(--accent-primary)]"
                          style={{ width: `${translatePercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {activeStep === "download" && (
                    <div className="rounded-2xl app-canvas/70 border app-border p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="flex items-center gap-2 font-medium">
                          <Download className="w-4 h-4 app-accent-text" aria-hidden="true" />
                          <span>تنزيل المستند المترجم</span>
                        </span>
                        <span className="text-[12px] app-muted tabular-nums">
                          {downloadTotalBytes
                            ? `${formatFileSize(downloadedBytes)} / ${formatFileSize(downloadTotalBytes)}`
                            : `${downloadPercent}%`}
                          {downloadEta !== null && downloadEta > 1
                            ? ` · ${formatRemainingTime(downloadEta, "")}`
                            : ""}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label="تقدم التنزيل"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={downloadPercent}
                        className="w-full h-1.5 rounded-full app-soft overflow-hidden"
                      >
                        <div
                          className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-150 ease-out"
                          style={{ width: `${downloadPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="pt-1 flex justify-center">
                    <button
                      type="button"
                      onClick={handleReset}
                      className="min-h-[40px] px-4 py-1.5 text-[13px] font-medium app-muted hover:text-[var(--danger-text)] flex items-center gap-1.5 transition-colors cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                      <span>إلغاء</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Done State */}
              {phase === "done" && downloadUrl && (
                <div className="py-2 flex flex-col items-center text-center">
                  <div
                    className="w-12 h-12 rounded-full app-soft app-accent-text flex items-center justify-center mb-2.5"
                    aria-hidden="true"
                  >
                    <Check className="w-6 h-6 stroke-[2.25]" />
                  </div>
                  <p className="text-[16px] font-semibold">
                    تمت الترجمة بنجاح
                  </p>
                  <p className="mt-1 text-[13px] app-muted max-w-full truncate tabular-nums">
                    {outputFilename}
                    {outputSizeBytes !== null ? ` · ${formatFileSize(outputSizeBytes)}` : ""}
                    {overallElapsed > 0 ? ` · ${formatSeconds(overallElapsed)}` : ""}
                  </p>

                  <div className="mt-5 w-full flex flex-col sm:flex-row items-center gap-2.5">
                    {savedDownload && offlineNativeEngine ? (
                      <button
                        type="button"
                        onClick={() => void handleOpenSavedOutput()}
                        className="w-full min-h-[48px] px-5 py-3 rounded-2xl app-accent-btn active:scale-[0.99] text-[15px] font-semibold flex items-center justify-center gap-2 transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
                      >
                        <ExternalLink className="w-5 h-5" aria-hidden="true" />
                        <span>فتح الملف</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSaveOutput()}
                        className="w-full min-h-[48px] px-5 py-3 rounded-2xl app-accent-btn active:scale-[0.99] text-[15px] font-semibold flex items-center justify-center gap-2 transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
                      >
                        <Download className="w-5 h-5" aria-hidden="true" />
                        <span>{nativePlatform ? "حفظ المستند" : "تحميل المستند"}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setPreviewTab("translated");
                        setActivePage(1);
                      }}
                      className="w-full sm:w-auto min-h-[48px] px-5 py-3 rounded-2xl app-soft border app-border app-accent-text text-[15px] font-semibold flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
                    >
                      <Eye className="w-5 h-5" aria-hidden="true" />
                      <span>معاينة</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleShareOutput()}
                      aria-label="مشاركة المستند المترجم"
                      className="w-full sm:w-auto min-h-[48px] px-4 py-3 rounded-2xl app-surface border app-border hover:bg-[var(--bg-soft)] app-accent-text text-[15px] font-semibold flex items-center justify-center gap-2 transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]"
                    >
                      <Share2 className="w-5 h-5" aria-hidden="true" />
                      <span className="sm:hidden">مشاركة</span>
                    </button>
                  </div>

                  {savedDownload && (
                    <p
                      role="status"
                      className="mt-3 text-[12.5px] font-medium app-accent-text break-all"
                    >
                      تم الحفظ في: {savedDownload.relativePath}
                    </p>
                  )}

                  {!savedDownload && saveFeedback && (
                    <p
                      role="status"
                      className="mt-3 text-[12.5px] font-medium app-accent-text"
                    >
                      {saveFeedback}
                    </p>
                  )}

                  {translationWarnings.length > 0 && (
                    <div className="mt-3 w-full rounded-xl border app-border app-canvas/70 px-3.5 py-2.5 text-right text-[12px] leading-relaxed app-muted space-y-1">
                      {translationWarnings.map((w, i) => (
                        <p key={i}>{w}</p>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleReset}
                    className="mt-3.5 min-h-[40px] px-4 py-1.5 text-[13px] font-medium app-muted hover:text-[var(--accent-primary)] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] rounded-xl"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    <span>ترجمة مستند آخر</span>
                  </button>
                </div>
              )}

              {/* Error Feedback */}
              {errorMessage && (
                <div
                  role="alert"
                  className="mt-4 flex flex-col items-center justify-center gap-2 text-[13px] app-danger border rounded-xl px-4 py-3 text-center"
                >
                  <div className="flex items-start justify-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{errorMessage}</span>
                  </div>
                  {missingModelWarning && (
                    <button
                      type="button"
                      onClick={() => {
                        setModelsInitialSection(missingModelTarget);
                        setShowModelsManager(true);
                      }}
                      className="mt-1 min-h-[38px] px-4 rounded-xl app-accent-btn text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer transition-opacity"
                    >
                      <HardDrive className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {missingModelTarget === "ocr" ? "فتح نماذج OCR" : "فتح نماذج اللغات"}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* ================================================================
            PAGE 2 (Dedicated Standalone Preview Page): Ultra-slim top tabs + full-screen viewport
            ================================================================ */}
        <div
          dir={resolvedAppDir}
          aria-hidden={activePage !== 1}
          className={`absolute inset-0 flex flex-col app-surface ${
            isSwiping ? "" : "transition-transform duration-300 ease-out"
          } ${activePage === 1 ? "pointer-events-auto" : "pointer-events-none"}`}
          style={{
            transform: `translateX(calc(${activePage === 1 ? "0%" : "100%"} + ${dragOffsetPx}px))`,
          }}
        >
          {/* Ultra-slim Top Tab Bar (barely takes any vertical screen space) */}
          <div className="safe-area-top app-canvas border-b app-border shrink-0">
          <div className="h-9 min-h-[36px] px-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onClick={() => {
                setIsSwiping(false);
                setDragOffsetPx(0);
                setActivePage(0);
              }}
              aria-label="العودة إلى الرفع"
              className="h-7 px-2 rounded-md text-[12px] font-medium app-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-soft)] flex items-center gap-0.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            >
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              <span>رجوع</span>
            </button>

            <div
              role="tablist"
              aria-label="تبديل المعاينة"
              className="inline-flex items-center rounded-md app-soft border app-border p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={previewTab === "original"}
                onClick={() => setPreviewTab("original")}
                className={`h-6 px-3 rounded-[5px] text-[11.5px] leading-none font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  previewTab === "original"
                    ? "app-accent-btn"
                    : "app-muted hover:text-[var(--text-primary)]"
                }`}
              >
                الأصلي
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={previewTab === "translated"}
                disabled={!hasTranslatedPreview}
                onClick={() => setPreviewTab("translated")}
                className={`h-6 px-3 rounded-[5px] text-[11.5px] leading-none font-medium transition-colors whitespace-nowrap ${
                  !hasTranslatedPreview
                    ? "app-muted opacity-40 cursor-not-allowed"
                    : previewTab === "translated"
                      ? "app-accent-btn cursor-pointer"
                      : "app-muted hover:text-[var(--text-primary)] cursor-pointer"
                }`}
              >
                المترجم
              </button>
            </div>

            {downloadUrl && outputBlob ? (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleShareOutput()}
                  aria-label="مشاركة المستند"
                  className="h-7 w-7 rounded-md app-surface border app-border hover:bg-[var(--bg-soft)] app-accent-text flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                >
                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveOutput()}
                  className="h-7 px-2.5 rounded-md app-soft border app-border app-accent-text text-[12px] font-semibold flex items-center gap-1 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{nativePlatform ? "حفظ" : "تحميل"}</span>
                </button>
              </div>
            ) : (
              <div className="w-[52px]" aria-hidden="true" />
            )}
          </div>
          </div>

          {/* Full-screen Document Preview Area */}
          <div className="relative flex-1 min-h-0 w-full app-canvas safe-area-bottom">
            {/* Invisible right-edge swipe strip so users can swipe back smoothly even over iframes */}
            <div
              aria-hidden="true"
              className="absolute right-0 top-0 bottom-0 w-5 z-20 touch-pan-y"
            />

            {previewTab === "original" ? (
              originalPreviewLoading ? (
                <div className="h-full w-full app-canvas flex flex-col items-center justify-center gap-2 app-muted">
                  <Loader2 className="w-6 h-6 app-accent-text animate-spin" />
                  <span className="text-[13px]">جاري تجهيز المعاينة...</span>
                </div>
              ) : originalPreviewText !== null ? (
                <pre
                  dir="auto"
                  className="w-full h-full overflow-auto app-canvas p-4 sm:p-6 text-[14px] leading-relaxed whitespace-pre-wrap select-text"
                >
                  {originalPreviewText}
                </pre>
              ) : originalPreviewHtml ? (
                <iframe
                  title="معاينة الملف الأصلي"
                  srcDoc={originalPreviewHtml}
                  sandbox=""
                  className="w-full h-full border-0 block bg-white"
                />
              ) : (
                <div className="h-full w-full app-canvas flex items-center justify-center text-[13.5px] app-muted">
                  اختر مستنداً لعرض معاينته هنا
                </div>
              )
            ) : previewText !== null ? (
              <pre
                dir="auto"
                className="w-full h-full overflow-auto app-canvas p-4 sm:p-6 text-[14px] leading-relaxed whitespace-pre-wrap select-text"
              >
                {previewText}
              </pre>
            ) : visualPreviewHtml ? (
              <iframe
                title="معاينة المستند المترجم"
                srcDoc={visualPreviewHtml}
                sandbox=""
                className="w-full h-full border-0 block bg-white"
              />
            ) : (
              <div className="h-full w-full app-canvas flex items-center justify-center text-[13.5px] app-muted">
                ستظهر المعاينة المترجمة هنا بعد اكتمال الترجمة
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Install & APK Packaging Modal */}
      {showInstallGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setShowInstallGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            className="w-full max-w-md rounded-3xl app-surface border app-border p-6 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="install-guide-title" className="text-[17px] font-semibold">
              تثبيت التطبيق وملف APK
            </h2>

            <div className="mt-3.5 space-y-3 text-[13px] leading-relaxed app-muted">
              <div className="rounded-2xl app-canvas/70 border app-border p-3">
                <p className="font-semibold text-[var(--text-primary)]">أندرويد (تثبيت مباشر كتطبيق)</p>
                <p className="mt-1">
                  من قائمة متصفح Chrome (⋮) اختر <strong>تثبيت التطبيق</strong> ليظهر كأي تطبيق على هاتفك.
                </p>
              </div>

              <div className="rounded-2xl app-canvas/70 border app-border p-3">
                <p className="font-semibold text-[var(--text-primary)]">آيفون (Safari)</p>
                <p className="mt-1">
                  اضغط أيقونة المشاركة{" "}
                  <Share className="inline w-4 h-4 app-accent-text mx-0.5 align-text-bottom" /> ثم{" "}
                  <strong>إضافة إلى الشاشة الرئيسية</strong>.
                </p>
              </div>

              <div className="rounded-2xl app-canvas/70 border app-border p-3">
                <p className="font-semibold text-[var(--text-primary)]">ملف Android APK الأصلي</p>
                <p className="mt-1">
                  يُبنى ملف Universal APK الرسمي عبر مشروع Capacitor في المستودع بواسطة GitHub Actions، ولا يمكن توليده مباشرة من داخل المتصفح.
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(window.location.href)
                    .then(() => {
                      setLinkCopied(true);
                      window.setTimeout(() => setLinkCopied(false), 2500);
                    })
                    .catch(() => {
                      setLinkCopied(false);
                    });
                }}
                className="flex-1 min-h-[44px] px-4 rounded-2xl app-soft border app-border app-accent-text text-[13.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
              >
                {linkCopied ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>تم نسخ الرابط</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>نسخ رابط التطبيق</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowInstallGuide(false)}
                className="flex-1 min-h-[44px] px-4 rounded-2xl app-accent-btn text-[14px] font-semibold cursor-pointer transition-opacity"
              >
                حسناً
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Fixed 6-Tab Bottom Navigation Bar (hidden on full-screen document preview Page 2) */}
      {!(activeTab === "files" && activePage === 1) && (
        <BottomNav
          activeTab={activeTab}
          hasUpdateBadge={updateCheckResult?.status === "update_available"}
          onSelectTab={(tab) => {
            if (tab === "settings" && activeTab !== "settings") {
              setSettingsInitialSection("root");
            }
            setActiveTab(tab);
            if (tab === "files") {
              setActivePage(0);
            }
          }}
        />
      )}

      {/* Full-Screen Language & OCR Models Manager */}
      {showModelsManager && (
        <div className="fixed inset-0 z-50 app-canvas">
          <LanguageModelsView
            isOnline={isOnline}
            initialSection={modelsInitialSection}
            onBack={() => setShowModelsManager(false)}
          />
        </div>
      )}
    </div>
  );
}
