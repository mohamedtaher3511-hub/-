import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";

export interface AppTheme {
  id: string;
  nameAr: string;
  nameEn: string;
  isDark: boolean;
  isCustom?: boolean;
  canvas: string;
  surface: string;
  soft: string;
  border: string;
  accent: string;
  accentHover: string;
  accentFg: string;
  text: string;
  textMuted: string;
  navBg: string;
}

export const DEFAULT_THEME_ID = "mint";

export const BUILTIN_THEMES: AppTheme[] = [
  {
    id: "mint",
    nameAr: "النعناع",
    nameEn: "Mint",
    isDark: false,
    canvas: "#F2F7F3",
    surface: "#FFFFFF",
    soft: "#E8F3EC",
    border: "#D6E4DA",
    accent: "#2B7A56",
    accentHover: "#226345",
    accentFg: "#FFFFFF",
    text: "#16241B",
    textMuted: "#556B5D",
    navBg: "#FFFFFF",
  },
  {
    id: "coffee",
    nameAr: "القهوة",
    nameEn: "Coffee",
    isDark: false,
    canvas: "#F6EFE7",
    surface: "#FDF9F4",
    soft: "#EDE1D3",
    border: "#DFCEBA",
    accent: "#6B442A",
    accentHover: "#53341F",
    accentFg: "#FFF9F2",
    text: "#2D1C12",
    textMuted: "#6F5746",
    navBg: "#FDF9F4",
  },
  {
    id: "cream",
    nameAr: "كريمي",
    nameEn: "Cream",
    isDark: false,
    canvas: "#FBF7EF",
    surface: "#FFFFFF",
    soft: "#F2EBDC",
    border: "#E6DBC4",
    accent: "#8C6D3F",
    accentHover: "#725731",
    accentFg: "#FFFFFF",
    text: "#2B251B",
    textMuted: "#6E6452",
    navBg: "#FFFFFF",
  },
  {
    id: "forest",
    nameAr: "الغابة",
    nameEn: "Forest",
    isDark: true,
    canvas: "#102018",
    surface: "#172D22",
    soft: "#203D2F",
    border: "#2A4E3C",
    accent: "#48A878",
    accentHover: "#3B8F65",
    accentFg: "#0B1912",
    text: "#EAF4EE",
    textMuted: "#A3C2B0",
    navBg: "#14261D",
  },
  {
    id: "ocean",
    nameAr: "المحيط",
    nameEn: "Ocean",
    isDark: false,
    canvas: "#EEF5F9",
    surface: "#FFFFFF",
    soft: "#E0EEF6",
    border: "#CBE0EC",
    accent: "#1D6FA3",
    accentHover: "#155782",
    accentFg: "#FFFFFF",
    text: "#102636",
    textMuted: "#4C6A7E",
    navBg: "#FFFFFF",
  },
  {
    id: "lavender",
    nameAr: "اللافندر",
    nameEn: "Lavender",
    isDark: false,
    canvas: "#F5F2FA",
    surface: "#FFFFFF",
    soft: "#EAE3F5",
    border: "#DCD1ED",
    accent: "#6C4FA3",
    accentHover: "#563D85",
    accentFg: "#FFFFFF",
    text: "#221A33",
    textMuted: "#62567A",
    navBg: "#FFFFFF",
  },
  {
    id: "rose",
    nameAr: "الوردي الهادئ",
    nameEn: "Soft Rose",
    isDark: false,
    canvas: "#FAF2F4",
    surface: "#FFFFFF",
    soft: "#F2E2E6",
    border: "#E6CDD4",
    accent: "#A84A67",
    accentHover: "#8B3A53",
    accentFg: "#FFFFFF",
    text: "#2D181F",
    textMuted: "#73545E",
    navBg: "#FFFFFF",
  },
  {
    id: "slate",
    nameAr: "الرمادي",
    nameEn: "Slate Gray",
    isDark: false,
    canvas: "#F2F3F5",
    surface: "#FFFFFF",
    soft: "#E5E7EB",
    border: "#D5D9E0",
    accent: "#475569",
    accentHover: "#334155",
    accentFg: "#FFFFFF",
    text: "#1E293B",
    textMuted: "#5C687A",
    navBg: "#FFFFFF",
  },
  {
    id: "midnight",
    nameAr: "منتصف الليل",
    nameEn: "Midnight",
    isDark: true,
    canvas: "#0E1626",
    surface: "#152136",
    soft: "#1E2F4A",
    border: "#293F61",
    accent: "#5B9BD5",
    accentHover: "#4686C2",
    accentFg: "#0A1220",
    text: "#EBF2FA",
    textMuted: "#9AB0CC",
    navBg: "#121C2E",
  },
  {
    id: "charcoal",
    nameAr: "الفحم",
    nameEn: "Charcoal",
    isDark: true,
    canvas: "#121212",
    surface: "#1C1C1C",
    soft: "#262626",
    border: "#343434",
    accent: "#D4A35E",
    accentHover: "#BE8E4B",
    accentFg: "#141008",
    text: "#F2F2F2",
    textMuted: "#A8A8A8",
    navBg: "#181818",
  },
  {
    id: "amber",
    nameAr: "العنبر",
    nameEn: "Amber",
    isDark: false,
    canvas: "#FAF5E9",
    surface: "#FFFDF8",
    soft: "#F2E6CB",
    border: "#E5D3AD",
    accent: "#A86C1A",
    accentHover: "#8A5712",
    accentFg: "#FFFFFF",
    text: "#2C200E",
    textMuted: "#735F41",
    navBg: "#FFFDF8",
  },
  {
    id: "paper",
    nameAr: "الورق",
    nameEn: "Paper",
    isDark: false,
    canvas: "#F4F1EA",
    surface: "#FAF8F3",
    soft: "#EAE5DA",
    border: "#DAD3C4",
    accent: "#3D4F41",
    accentHover: "#2D3C31",
    accentFg: "#FFFFFF",
    text: "#23211C",
    textMuted: "#615B50",
    navBg: "#FAF8F3",
  },
];

const THEME_ID_KEY = "mostanad_theme_id";
const CUSTOM_THEMES_KEY = "mostanad_custom_themes";
const UI_LANG_KEY = "mostanad_ui_lang";
const UI_DIR_KEY = "mostanad_ui_dir";

export type UiLanguage = "ar" | "en";
export type UiDirection = "rtl" | "ltr" | "auto";

export function loadCustomThemes(): AppTheme[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_THEMES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t) => t && typeof t.id === "string" && typeof t.accent === "string");
  } catch {
    return [];
  }
}

export function saveCustomThemes(themes: AppTheme[]): void {
  try {
    window.localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(themes));
  } catch {
    // Ignore storage quota errors
  }
}

export function getAllThemes(): AppTheme[] {
  return [...BUILTIN_THEMES, ...loadCustomThemes()];
}

export function getSavedThemeId(): string {
  try {
    return window.localStorage.getItem(THEME_ID_KEY) || DEFAULT_THEME_ID;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export function saveThemeId(id: string): void {
  try {
    window.localStorage.setItem(THEME_ID_KEY, id);
  } catch {
    // Ignore
  }
}

export function resolveThemeById(id: string): AppTheme {
  const all = getAllThemes();
  return all.find((t) => t.id === id) ?? BUILTIN_THEMES[0];
}

export function getSavedUiLanguage(): UiLanguage {
  try {
    return window.localStorage.getItem(UI_LANG_KEY) === "en" ? "en" : "ar";
  } catch {
    return "ar";
  }
}

export function saveUiLanguage(lang: UiLanguage): void {
  try {
    window.localStorage.setItem(UI_LANG_KEY, lang);
  } catch {
    // Ignore
  }
}

export function getSavedUiDirection(): UiDirection {
  try {
    const v = window.localStorage.getItem(UI_DIR_KEY);
    if (v === "ltr" || v === "auto" || v === "rtl") return v;
    return "rtl";
  } catch {
    return "rtl";
  }
}

export function saveUiDirection(dir: UiDirection): void {
  try {
    window.localStorage.setItem(UI_DIR_KEY, dir);
  } catch {
    // Ignore
  }
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function pickReadableTextColor(bgHex: string): string {
  return relativeLuminance(bgHex) < 0.42 ? "#FFFFFF" : "#161616";
}

export function darkenOrLighten(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const toHex = (n: number) => clamp(n).toString(16).padStart(2, "0");
  return `#${toHex(r + amount)}${toHex(g + amount)}${toHex(b + amount)}`;
}

export function buildCustomTheme(params: {
  id?: string;
  nameAr: string;
  canvas: string;
  surface: string;
  accent: string;
  isDark: boolean;
}): AppTheme {
  const delta = params.isDark ? 16 : -14;
  return {
    id: params.id || `custom-${Date.now()}`,
    nameAr: params.nameAr.trim() || "نمط مخصص",
    nameEn: params.nameAr.trim() || "Custom Theme",
    isDark: params.isDark,
    isCustom: true,
    canvas: params.canvas,
    surface: params.surface,
    soft: darkenOrLighten(params.surface, params.isDark ? 14 : -12),
    border: darkenOrLighten(params.surface, params.isDark ? 32 : -26),
    accent: params.accent,
    accentHover: darkenOrLighten(params.accent, delta),
    accentFg: pickReadableTextColor(params.accent),
    text: params.isDark ? "#F2F4F3" : "#181C1A",
    textMuted: params.isDark ? "#B0B8B4" : "#5B645F",
    navBg: params.surface,
  };
}

export function applyThemeToDocument(theme: AppTheme, uiLang?: UiLanguage, uiDir?: UiDirection): void {
  const root = document.documentElement;
  root.style.setProperty("--bg-canvas", theme.canvas);
  root.style.setProperty("--bg-surface", theme.surface);
  root.style.setProperty("--bg-soft", theme.soft);
  root.style.setProperty("--border-hairline", theme.border);
  root.style.setProperty("--green-primary", theme.accent);
  root.style.setProperty("--green-hover", theme.accentHover);
  root.style.setProperty("--accent-primary", theme.accent);
  root.style.setProperty("--accent-hover", theme.accentHover);
  root.style.setProperty("--accent-fg", theme.accentFg);
  root.style.setProperty("--text-primary", theme.text);
  root.style.setProperty("--text-muted", theme.textMuted);
  root.style.setProperty("--nav-bg", theme.navBg);

  if (theme.isDark) {
    root.classList.add("dark");
    root.style.setProperty("--danger-bg", "#2E1919");
    root.style.setProperty("--danger-border", "#5E2A29");
    root.style.setProperty("--danger-text", "#F5B5B4");
  } else {
    root.classList.remove("dark");
    root.style.setProperty("--danger-bg", "#FDF2F2");
    root.style.setProperty("--danger-border", "#F2D5D4");
    root.style.setProperty("--danger-text", "#9E3432");
  }

  if (uiLang) {
    root.setAttribute("lang", uiLang);
  }
  if (uiDir) {
    const resolvedDir = uiDir === "auto" ? (uiLang === "en" ? "ltr" : "rtl") : uiDir;
    root.setAttribute("dir", resolvedDir);
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", theme.canvas);
  }

  if (Capacitor.isNativePlatform()) {
    void StatusBar.setBackgroundColor({ color: theme.canvas }).catch(() => {});
    void StatusBar.setStyle({ style: theme.isDark ? Style.Light : Style.Dark }).catch(() => {});
  }
}
