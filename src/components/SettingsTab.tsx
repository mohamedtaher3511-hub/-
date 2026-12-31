import React, { useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  HardDrive,
  Image as ImageIcon,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import {
  BUILTIN_THEMES,
  buildCustomTheme,
  DEFAULT_THEME_ID,
  loadCustomThemes,
  saveCustomThemes,
  type AppTheme,
  type UiDirection,
  type UiLanguage,
} from "../lib/themeStore.ts";
import {
  DEFAULT_FONT_SETTINGS,
  FONT_OPTIONS,
  type FontSettings,
} from "../lib/fontStore.ts";
import {
  DEFAULT_APP_ICON_URL,
  getEffectiveAppIconUrl,
  loadCustomAppIcon,
  loadSelectedPresetIconId,
  PRESET_APP_ICONS,
  resetCustomAppIcon,
  saveCustomAppIcon,
  saveSelectedPresetIconId,
  type PresetAppIcon,
  type PresetAppIconId,
} from "../lib/appIconStore.ts";
import { SUPPORTED_LANGUAGES } from "../lib/offlineEngine.ts";
import { applyLauncherIconAlias, type UpdateCheckResult } from "../lib/appUpdater.ts";
import AboutUpdatesSection from "./AboutUpdatesSection.tsx";

export type SettingsSection = "root" | "themes" | "fonts" | "icon" | "security" | "updates";

interface SettingsTabProps {
  activeTheme: AppTheme;
  onSelectTheme: (theme: AppTheme) => void;
  uiLang: UiLanguage;
  uiDir: UiDirection;
  onChangeUiLang: (lang: UiLanguage) => void;
  onChangeUiDir: (dir: UiDirection) => void;
  sourceLang: string;
  targetLang: string;
  onChangeSourceLang: (code: string) => void;
  onChangeTargetLang: (code: string) => void;
  fontSettings: FontSettings;
  onChangeFontSettings: (next: FontSettings) => void;
  onChangeAppIcon: (url: string) => void;
  onOpenModels: () => void;
  initialSection?: SettingsSection;
  updateCheckResult?: UpdateCheckResult | null;
  onUpdateCheckResult?: (res: UpdateCheckResult) => void;
}

export default function SettingsTab({
  activeTheme,
  onSelectTheme,
  uiLang,
  uiDir,
  onChangeUiLang,
  onChangeUiDir,
  sourceLang,
  targetLang,
  onChangeSourceLang,
  onChangeTargetLang,
  fontSettings,
  onChangeFontSettings,
  onChangeAppIcon,
  onOpenModels,
  initialSection = "root",
  updateCheckResult = null,
  onUpdateCheckResult,
}: SettingsTabProps) {
  const [section, setSection] = useState<SettingsSection>(initialSection);

  React.useEffect(() => {
    if (initialSection && initialSection !== "root") {
      setSection(initialSection);
    }
  }, [initialSection]);

  // Custom theme state
  const [customThemes, setCustomThemes] = useState<AppTheme[]>(() => loadCustomThemes());
  const [showThemeEditor, setShowThemeEditor] = useState(false);
  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("نمطي الخاص");
  const [draftCanvas, setDraftCanvas] = useState("#F6EFE7");
  const [draftSurface, setDraftSurface] = useState("#FFFFFF");
  const [draftAccent, setDraftAccent] = useState("#6B442A");
  const [draftIsDark, setDraftIsDark] = useState(false);

  // App icon customizer state
  const [currentIcon, setCurrentIcon] = useState<string>(() => getEffectiveAppIconUrl());
  const [selectedPresetId, setSelectedPresetId] = useState<PresetAppIconId | null>(() =>
    loadCustomAppIcon() ? null : loadSelectedPresetIconId()
  );
  const [rawPickedImg, setRawPickedImg] = useState<string | null>(null);
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffsetX, setCropOffsetX] = useState(0);
  const [cropOffsetY, setCropOffsetY] = useState(0);
  const [iconMask, setIconMask] = useState<"squircle" | "circle" | "square">("circle");
  const [iconMsg, setIconMsg] = useState<string | null>(null);
  const [iconError, setIconError] = useState<string | null>(null);

  const openNewThemeEditor = () => {
    setEditingThemeId(null);
    setDraftName("نمطي الخاص");
    setDraftCanvas(activeTheme.canvas);
    setDraftSurface(activeTheme.surface);
    setDraftAccent(activeTheme.accent);
    setDraftIsDark(activeTheme.isDark);
    setShowThemeEditor(true);
  };

  const openEditThemeEditor = (t: AppTheme) => {
    setEditingThemeId(t.id);
    setDraftName(t.nameAr);
    setDraftCanvas(t.canvas);
    setDraftSurface(t.surface);
    setDraftAccent(t.accent);
    setDraftIsDark(t.isDark);
    setShowThemeEditor(true);
  };

  const handleSaveCustomTheme = () => {
    const built = buildCustomTheme({
      id: editingThemeId || undefined,
      nameAr: draftName,
      canvas: draftCanvas,
      surface: draftSurface,
      accent: draftAccent,
      isDark: draftIsDark,
    });
    const nextList = editingThemeId
      ? customThemes.map((t) => (t.id === editingThemeId ? built : t))
      : [...customThemes, built];
    setCustomThemes(nextList);
    saveCustomThemes(nextList);
    onSelectTheme(built);
    setShowThemeEditor(false);
  };

  const handleDeleteCustomTheme = (id: string) => {
    const nextList = customThemes.filter((t) => t.id !== id);
    setCustomThemes(nextList);
    saveCustomThemes(nextList);
    if (activeTheme.id === id) {
      onSelectTheme(BUILTIN_THEMES[0]);
    }
  };

  const handlePickIconFile = (file: File | undefined | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setIconError("يرجى اختيار صورة صالحة (PNG / JPG / WebP).");
      return;
    }
    setIconError(null);
    setIconMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setRawPickedImg(reader.result);
        setCropZoom(1);
        setCropOffsetX(0);
        setCropOffsetY(0);
      }
    };
    reader.onerror = () => setIconError("تعذرت قراءة الصورة المختارة.");
    reader.readAsDataURL(file);
  };

  const handleApplyCroppedIcon = () => {
    if (!rawPickedImg) return;
    const img = new Image();
    img.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");

        const minSide = Math.min(img.width, img.height);
        const drawScale = (size / minSide) * cropZoom;
        const drawW = img.width * drawScale;
        const drawH = img.height * drawScale;
        const dx = (size - drawW) / 2 + (cropOffsetX / 100) * size * 0.5;
        const dy = (size - drawH) / 2 + (cropOffsetY / 100) * size * 0.5;

        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, dx, dy, drawW, drawH);
        const dataUrl = canvas.toDataURL("image/png");
        saveCustomAppIcon(dataUrl);
        setSelectedPresetId(null);
        setCurrentIcon(dataUrl);
        onChangeAppIcon(dataUrl);
        setRawPickedImg(null);
        setIconMsg("تم حفظ الأيقونة المخصصة وعرضها داخل التطبيق بنجاح.");
      } catch (err: unknown) {
        setIconError(err instanceof Error ? err.message : "تعذر حفظ الأيقونة.");
      }
    };
    img.onerror = () => setIconError("تعذر تحميل الصورة المختارة.");
    img.src = rawPickedImg;
  };

  const handleSelectPresetIcon = async (preset: PresetAppIcon) => {
    setIconError(null);
    saveSelectedPresetIconId(preset.id);
    setSelectedPresetId(preset.id);
    setCurrentIcon(preset.url);
    onChangeAppIcon(preset.url);
    setRawPickedImg(null);
    const nativeSwitched = await applyLauncherIconAlias(preset.id);
    setIconMsg(
      nativeSwitched
        ? `تم تعيين «${preset.labelAr}» كأيقونة للتطبيق وعلى الشاشة الرئيسية (قد يستغرق اللانشر لحظات للتحديث).`
        : `تم تعيين «${preset.labelAr}» كأيقونة للتطبيق بنجاح.`
    );
  };

  const handleResetIcon = async () => {
    resetCustomAppIcon();
    setSelectedPresetId("default");
    setCurrentIcon(DEFAULT_APP_ICON_URL);
    onChangeAppIcon(DEFAULT_APP_ICON_URL);
    setRawPickedImg(null);
    setIconError(null);
    await applyLauncherIconAlias("default");
    setIconMsg("تمت استعادة الأيقونة الافتراضية للتطبيق.");
  };

  const allThemes = [...BUILTIN_THEMES, ...customThemes];

  if (section === "themes") {
    return (
      <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setSection("root");
              setShowThemeEditor(false);
            }}
            className="min-h-[44px] px-2 rounded-xl app-muted text-[13.5px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
            <span>الإعدادات</span>
          </button>
          <h1 className="text-[17px] font-semibold">اللغات والأنماط</h1>
          <button
            type="button"
            onClick={openNewThemeEditor}
            className="min-h-[40px] px-3 rounded-xl app-accent-btn text-[12.5px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة نمط</span>
          </button>
        </div>

        {/* UI Language & Direction */}
        <section className="rounded-3xl border app-border app-surface p-4 space-y-3">
          <h2 className="text-[14px] font-semibold">اللغة واتجاه الواجهة</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[12px] app-muted block">لغة واجهة التطبيق</span>
              <select
                value={uiLang}
                onChange={(e) => onChangeUiLang(e.target.value as UiLanguage)}
                className="w-full min-h-[44px] rounded-xl border app-border app-soft px-3 text-[13.5px]"
              >
                <option value="ar">العربية</option>
                <option value="en">English</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[12px] app-muted block">اتجاه الواجهة</span>
              <select
                value={uiDir}
                onChange={(e) => onChangeUiDir(e.target.value as UiDirection)}
                className="w-full min-h-[44px] rounded-xl border app-border app-soft px-3 text-[13.5px]"
              >
                <option value="rtl">من اليمين لليسار (RTL)</option>
                <option value="ltr">من اليسار لليمين (LTR)</option>
                <option value="auto">تلقائي حسب اللغة</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[12px] app-muted block">لغة المصدر الافتراضية</span>
              <select
                value={sourceLang}
                onChange={(e) => onChangeSourceLang(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border app-border app-soft px-3 text-[13.5px]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={`ds-${l.code}`} value={l.code}>
                    {l.nameAr}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[12px] app-muted block">لغة الترجمة الافتراضية</span>
              <select
                value={targetLang}
                onChange={(e) => onChangeTargetLang(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border app-border app-soft px-3 text-[13.5px]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={`dt-${l.code}`} value={l.code}>
                    {l.nameAr}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {/* Custom Theme Editor */}
        {showThemeEditor && (
          <section className="rounded-3xl border app-border app-surface p-4 space-y-3">
            <h2 className="text-[14.5px] font-semibold">
              {editingThemeId ? "تعديل النمط المخصص" : "إنشاء نمط مخصص"}
            </h2>
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="اسم النمط..."
              className="w-full min-h-[44px] rounded-xl border app-border app-soft px-3 text-[14px]"
            />
            <div className="grid grid-cols-3 gap-2.5 text-[12px]">
              <label className="space-y-1">
                <span className="app-muted block">الخلفية</span>
                <input
                  type="color"
                  value={draftCanvas}
                  onChange={(e) => setDraftCanvas(e.target.value)}
                  className="w-full h-10 rounded-lg border app-border cursor-pointer"
                />
              </label>
              <label className="space-y-1">
                <span className="app-muted block">البطاقات</span>
                <input
                  type="color"
                  value={draftSurface}
                  onChange={(e) => setDraftSurface(e.target.value)}
                  className="w-full h-10 rounded-lg border app-border cursor-pointer"
                />
              </label>
              <label className="space-y-1">
                <span className="app-muted block">اللون الأساسي</span>
                <input
                  type="color"
                  value={draftAccent}
                  onChange={(e) => setDraftAccent(e.target.value)}
                  className="w-full h-10 rounded-lg border app-border cursor-pointer"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                checked={draftIsDark}
                onChange={(e) => setDraftIsDark(e.target.checked)}
                className="w-4 h-4"
              />
              <span>نمط داكن (نصوص فاتحة تلقائياً)</span>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSaveCustomTheme}
                className="flex-1 min-h-[44px] rounded-xl app-accent-btn text-[13.5px] font-semibold cursor-pointer"
              >
                حفظ وتطبيق
              </button>
              <button
                type="button"
                onClick={() => setShowThemeEditor(false)}
                className="min-h-[44px] px-4 rounded-xl border app-border text-[13.5px] cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </section>
        )}

        {/* Theme Grid */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[14px] font-semibold app-muted">
              الأنماط المتاحة ({allThemes.length})
            </h2>
            <button
              type="button"
              onClick={() => onSelectTheme(BUILTIN_THEMES.find((t) => t.id === DEFAULT_THEME_ID) || BUILTIN_THEMES[0])}
              className="text-[12.5px] app-accent-text flex items-center gap-1 cursor-pointer min-h-[36px]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة الافتراضي</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {allThemes.map((t) => {
              const selected = activeTheme.id === t.id;
              return (
                <div
                  key={t.id}
                  className={`rounded-2xl border p-3 space-y-2 transition-transform ${
                    selected ? "ring-2 ring-[var(--accent-primary)]" : ""
                  }`}
                  style={{
                    backgroundColor: t.surface,
                    borderColor: t.border,
                    color: t.text,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTheme(t)}
                    className="w-full text-right space-y-2 cursor-pointer"
                  >
                    <div
                      className="h-12 rounded-xl p-2 flex items-center justify-between"
                      style={{ backgroundColor: t.canvas, border: `1px solid ${t.border}` }}
                    >
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center"
                        style={{ backgroundColor: t.accent, color: t.accentFg }}
                      >
                        {selected && <Check className="w-4 h-4" />}
                      </span>
                      <span className="text-[11px] font-medium" style={{ color: t.textMuted }}>
                        {t.isDark ? "داكن" : "فاتح"}
                      </span>
                    </div>
                    <p className="text-[13.5px] font-semibold truncate">{t.nameAr}</p>
                  </button>

                  {t.isCustom && (
                    <div className="flex items-center gap-1 pt-0.5">
                      <button
                        type="button"
                        aria-label={`تعديل ${t.nameAr}`}
                        onClick={() => openEditThemeEditor(t)}
                        className="flex-1 min-h-[30px] rounded-lg text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                        style={{ backgroundColor: t.soft, color: t.text }}
                      >
                        <Pencil className="w-3 h-3" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف ${t.nameAr}`}
                        onClick={() => handleDeleteCustomTheme(t.id)}
                        className="min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center cursor-pointer"
                        style={{ backgroundColor: t.soft, color: t.textMuted }}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  if (section === "fonts") {
    const arabicFonts = FONT_OPTIONS.filter((f) => f.category === "arabic");
    const englishFonts = FONT_OPTIONS.filter((f) => f.category === "english");
    return (
      <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSection("root")}
            className="min-h-[44px] px-2 rounded-xl app-muted text-[13.5px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
            <span>الإعدادات</span>
          </button>
          <h1 className="text-[17px] font-semibold">الخطوط</h1>
          <button
            type="button"
            onClick={() => onChangeFontSettings(DEFAULT_FONT_SETTINGS)}
            className="text-[12.5px] app-accent-text min-h-[40px] px-2 cursor-pointer"
          >
            افتراضي
          </button>
        </div>

        {/* Size & Weight */}
        <div className="rounded-3xl border app-border app-surface p-4 space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13.5px]">
              <span className="font-medium">حجم الخط</span>
              <span className="tabular-nums app-accent-text font-semibold">
                {fontSettings.fontSizePx} px
              </span>
            </div>
            <input
              type="range"
              min={13}
              max={20}
              step={1}
              value={fontSettings.fontSizePx}
              onChange={(e) =>
                onChangeFontSettings({
                  ...fontSettings,
                  fontSizePx: Number(e.target.value),
                })
              }
              className="w-full accent-[var(--accent-primary)] cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[13.5px] font-medium">خط عريض (Bold)</span>
            <button
              type="button"
              role="switch"
              aria-checked={fontSettings.isBold}
              onClick={() =>
                onChangeFontSettings({ ...fontSettings, isBold: !fontSettings.isBold })
              }
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                fontSettings.isBold ? "bg-[var(--accent-primary)]" : "bg-[var(--border-hairline)]"
              }`}
            >
              <span
                className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform ${
                  fontSettings.isBold ? "-translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </div>

        <p className="text-[12px] app-muted px-1">
          جميع الخطوط المضمّنة مرخصة قانونياً (OFL-1.1 / Apache-2.0) وتعمل بدون إنترنت.
        </p>

        {/* Arabic fonts */}
        <section className="space-y-2">
          <h2 className="text-[13.5px] font-semibold app-muted px-1">الخطوط العربية</h2>
          <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
            {arabicFonts.map((font) => {
              const selected = fontSettings.fontId === font.id;
              return (
                <button
                  key={font.id}
                  type="button"
                  onClick={() => onChangeFontSettings({ ...fontSettings, fontId: font.id })}
                  className="w-full px-4 py-3.5 text-right flex items-start justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[13px] font-semibold">
                      {font.labelAr}{" "}
                      <span className="text-[11px] app-muted font-normal">· {font.license}</span>
                    </p>
                    <p
                      className="text-[15.5px] leading-relaxed"
                      style={{
                        fontFamily: font.cssFamily,
                        fontWeight: fontSettings.isBold ? 700 : 400,
                      }}
                    >
                      {font.sample}
                    </p>
                  </div>
                  {selected && (
                    <span className="w-6 h-6 rounded-full app-accent-btn flex items-center justify-center shrink-0 mt-1">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* English fonts */}
        <section className="space-y-2">
          <h2 className="text-[13.5px] font-semibold app-muted px-1">الخطوط الإنجليزية</h2>
          <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
            {englishFonts.map((font) => {
              const selected = fontSettings.fontId === font.id;
              return (
                <button
                  key={font.id}
                  type="button"
                  onClick={() => onChangeFontSettings({ ...fontSettings, fontId: font.id })}
                  className="w-full px-4 py-3.5 text-right flex items-start justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[13px] font-semibold">
                      {font.labelEn}{" "}
                      <span className="text-[11px] app-muted font-normal">· {font.license}</span>
                    </p>
                    <p
                      dir="ltr"
                      className="text-[14.5px] text-left"
                      style={{
                        fontFamily: font.cssFamily,
                        fontWeight: fontSettings.isBold ? 700 : 400,
                      }}
                    >
                      {font.sample}
                    </p>
                  </div>
                  {selected && (
                    <span className="w-6 h-6 rounded-full app-accent-btn flex items-center justify-center shrink-0 mt-1">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  if (section === "icon") {
    const maskRadius =
      iconMask === "circle" ? "9999px" : iconMask === "squircle" ? "26px" : "10px";

    return (
      <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSection("root")}
            className="min-h-[44px] px-2 rounded-xl app-muted text-[13.5px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
            <span>الإعدادات</span>
          </button>
          <h1 className="text-[17px] font-semibold">أيقونة التطبيق</h1>
          <div className="w-12" aria-hidden="true" />
        </div>

        {/* Current icon */}
        <div className="rounded-3xl border app-border app-surface p-5 flex flex-col items-center gap-3 text-center">
          <img
            src={currentIcon}
            alt="أيقونة التطبيق الحالية"
            className="w-24 h-24 object-cover border app-border"
            style={{ borderRadius: maskRadius }}
          />
          <div>
            <p className="text-[15px] font-semibold">الأيقونة المستخدمة حالياً</p>
            <p className="text-[12px] app-muted mt-0.5">
              اختر من الأيقونات الجاهزة أدناه لتغيير أيقونة التطبيق والشاشة الرئيسية، أو خصّص صورة من المعرض.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <label className="min-h-[44px] px-4 rounded-xl app-accent-btn text-[13.5px] font-semibold flex items-center gap-2 cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>اختيار صورة من المعرض</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handlePickIconFile(e.target.files?.[0])}
              />
            </label>
            {currentIcon !== DEFAULT_APP_ICON_URL && (
              <button
                type="button"
                onClick={() => void handleResetIcon()}
                className="min-h-[44px] px-4 rounded-xl border app-border text-[13.5px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>الرجوع للافتراضية</span>
              </button>
            )}
          </div>
        </div>

        {/* All 4 Built-in Preset App Icons */}
        <section className="rounded-3xl border app-border app-surface p-4 space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[14.5px] font-semibold">أيقونات التطبيق الجاهزة ({PRESET_APP_ICONS.length})</h2>
            <span className="text-[11.5px] app-muted">تدعم التبديل على الشاشة الرئيسية</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {PRESET_APP_ICONS.map((preset) => {
              const active = selectedPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => void handleSelectPresetIcon(preset)}
                  aria-pressed={active}
                  className={`rounded-2xl border p-3 flex flex-col items-center gap-2 text-center transition-all cursor-pointer ${
                    active
                      ? "border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)] app-soft"
                      : "app-border app-canvas/50 hover:bg-[var(--bg-soft)]"
                  }`}
                >
                  <div className="relative w-16 h-16 rounded-full overflow-hidden border app-border bg-transparent shrink-0">
                    <img
                      src={preset.url}
                      alt={preset.labelAr}
                      className="w-full h-full object-cover scale-[1.03]"
                    />
                    {active && (
                      <span className="absolute bottom-0 right-0 w-5 h-5 rounded-full app-accent-btn flex items-center justify-center ring-2 ring-[var(--bg-surface)]">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <span className="text-[12px] font-medium leading-tight">{preset.labelAr}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Interactive Crop Preview */}
        {rawPickedImg && (
          <div className="rounded-3xl border app-border app-surface p-5 space-y-4">
            <p className="text-[14px] font-semibold text-center">معاينة وقص الأيقونة قبل الحفظ</p>

            <div className="flex justify-center">
              <div
                className="w-32 h-32 overflow-hidden border app-border relative app-soft"
                style={{ borderRadius: maskRadius }}
              >
                <img
                  src={rawPickedImg}
                  alt="معاينة القص"
                  className="w-full h-full object-cover select-none pointer-events-none"
                  style={{
                    transform: `translate(${cropOffsetX * 0.5}%, ${cropOffsetY * 0.5}%) scale(${cropZoom})`,
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ["squircle", "مستديرة"],
                  ["circle", "دائرية"],
                  ["square", "مربعة"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setIconMask(k)}
                  className={`min-h-[38px] rounded-xl text-[12.5px] font-medium cursor-pointer ${
                    iconMask === k ? "app-accent-btn" : "app-soft app-muted"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="space-y-2.5 text-[12.5px]">
              <label className="block space-y-1">
                <span className="app-muted">التكبير ({cropZoom.toFixed(1)}×)</span>
                <input
                  type="range"
                  min={1}
                  max={2.6}
                  step={0.1}
                  value={cropZoom}
                  onChange={(e) => setCropZoom(Number(e.target.value))}
                  className="w-full accent-[var(--accent-primary)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="app-muted">الإزاحة الأفقية</span>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  step={2}
                  value={cropOffsetX}
                  onChange={(e) => setCropOffsetX(Number(e.target.value))}
                  className="w-full accent-[var(--accent-primary)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="app-muted">الإزاحة الرأسية</span>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  step={2}
                  value={cropOffsetY}
                  onChange={(e) => setCropOffsetY(Number(e.target.value))}
                  className="w-full accent-[var(--accent-primary)]"
                />
              </label>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleApplyCroppedIcon}
                className="flex-1 min-h-[44px] rounded-xl app-accent-btn text-[13.5px] font-semibold cursor-pointer"
              >
                حفظ الأيقونة
              </button>
              <button
                type="button"
                onClick={() => setRawPickedImg(null)}
                className="min-h-[44px] px-4 rounded-xl border app-border text-[13.5px] cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}

        {iconMsg && (
          <p role="status" className="text-[12.5px] app-accent-text font-medium px-1">
            {iconMsg}
          </p>
        )}
        {iconError && (
          <p role="alert" className="text-[12.5px] rounded-2xl border app-danger px-4 py-2.5">
            {iconError}
          </p>
        )}

        {/* Honest Android limitation notice */}
        <div className="rounded-2xl border app-border app-soft px-4 py-3 flex items-start gap-2.5 text-[12.5px] leading-relaxed app-muted">
          <AlertCircle className="w-4 h-4 app-accent-text shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <strong>ملاحظة حول Android:</strong> الأيقونات الأربع الجاهزة مضمّنة مسبقاً داخل ملف APK
            عبر <code>activity-alias</code> لذا يتبدّل شعار الشاشة الرئيسية فعلياً عند اختيار أي
            منها (وقد تختلف سرعة التحديث حسب لانشر الهاتف). أما الصور المختارة يدوياً من المعرض
            فتُطبّق كشعار داخل التطبيق فقط لأن Android لا يسمح باستبدال أيقونة اللانشر بصورة عشوائية
            وقت التشغيل.
          </span>
        </div>
      </div>
    );
  }

  if (section === "security") {
    return (
      <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSection("root")}
            className="min-h-[44px] px-2 rounded-xl app-muted text-[13.5px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
            <span>الإعدادات</span>
          </button>
          <h1 className="text-[17px] font-semibold">الأمان والخصوصية</h1>
          <div className="w-12" aria-hidden="true" />
        </div>

        <div className="rounded-3xl border app-border app-surface p-5 space-y-3 text-[13.5px] leading-relaxed">
          <p>
            <strong>معالجة محلية بالكامل:</strong> لا تُرسل مستنداتك أو صور السكان إلى أي خادم
            خارجي أثناء الترجمة المحلية أو OCR.
          </p>
          <p>
            <strong>أذونات دنيا:</strong> يستخدم التطبيق Android Storage Access Framework لاختيار
            الملفات وMediaStore للحفظ في <code>Downloads/ترجمة/</code> دون طلب صلاحية الوصول لكل
            الملفات (MANAGE_EXTERNAL_STORAGE).
          </p>
          <p>
            <strong>عزل المعاينات:</strong> تُعرض معاينات HTML/المستندات داخل إطار معزول بدون تنفيذ
            أكواد JavaScript (<code>sandbox=""</code>).
          </p>
          <p>
            <strong>اتصال HTTPS فقط:</strong> أي اتصال شبكي لتنزيل نماذج اللغات أو OCR يتم عبر
            HTTPS مع منع HTTP غير المشفّر.
          </p>
          <p className="text-[12.5px] app-muted">
            ملاحظة: لا يدّعي التطبيق اجتياز فحص Google Play Protect ما لم يُرفع ويُفحص فعلياً على
            حساب المطوّر.
          </p>
        </div>
      </div>
    );
  }

  if (section === "updates") {
    return (
      <AboutUpdatesSection
        onBack={() => setSection("root")}
        initialCheckResult={updateCheckResult}
        onCheckResult={onUpdateCheckResult}
      />
    );
  }

  // Root Settings menu
  const rows: Array<{
    key: SettingsSection | "models";
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      key: "themes",
      title: "اللغات والأنماط",
      subtitle: `${activeTheme.nameAr} · 12 نمطاً + أنماط مخصصة`,
      icon: Palette,
    },
    {
      key: "fonts",
      title: "الخطوط",
      subtitle: `${FONT_OPTIONS.find((f) => f.id === fontSettings.fontId)?.labelAr ?? ""} · ${fontSettings.fontSizePx}px`,
      icon: Type,
    },
    {
      key: "icon",
      title: "أيقونة التطبيق",
      subtitle: "معاينة، قص من المعرض، أو استعادة الأصلية",
      icon: ImageIcon,
    },
    {
      key: "models",
      title: "نماذج اللغات و OCR",
      subtitle: "تنزيل وحذف نماذج ML Kit و Tesseract",
      icon: HardDrive,
    },
    {
      key: "security",
      title: "الأمان والخصوصية",
      subtitle: "بدون خوادم، أذونات دنيا، وحماية الملفات",
      icon: ShieldCheck,
    },
    {
      key: "updates",
      title: "حول التطبيق والتحديثات",
      subtitle:
        updateCheckResult?.status === "update_available" && updateCheckResult.manifest
          ? `يتوفر إصدار جديد: ${updateCheckResult.manifest.versionName}`
          : "فحص الإصدارات الجديدة والتحقق من التوقيع",
      icon: RefreshCw,
    },
  ];

  return (
    <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
      <div>
        <h1 className="text-[20px] font-semibold">الإعدادات</h1>
        <p className="text-[12.5px] app-muted mt-0.5">تخصيص المظهر والخطوط والنماذج المحلية والتحديثات</p>
      </div>

      <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
        {rows.map((row) => {
          const Icon = row.icon;
          const showUpdateDot =
            row.key === "updates" && updateCheckResult?.status === "update_available";
          return (
            <button
              key={row.key}
              type="button"
              onClick={() => {
                if (row.key === "models") {
                  onOpenModels();
                } else {
                  setSection(row.key);
                }
              }}
              className="w-full px-4 py-4 flex items-center justify-between gap-3 text-right cursor-pointer hover:opacity-90 transition-opacity min-h-[64px]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative w-10 h-10 rounded-xl app-soft app-accent-text flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                  {showUpdateDot && (
                    <span
                      aria-label="تحديث متاح"
                      className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#E60000] ring-2 ring-[var(--bg-surface)]"
                    />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[15px] font-medium truncate">{row.title}</p>
                  <p
                    className={`text-[12px] truncate mt-0.5 ${
                      showUpdateDot ? "app-accent-text font-semibold" : "app-muted"
                    }`}
                  >
                    {row.subtitle}
                  </p>
                </div>
              </div>
              <ChevronLeft className="w-4 h-4 app-muted shrink-0" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
