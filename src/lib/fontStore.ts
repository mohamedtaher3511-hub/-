export interface FontOption {
  id: string;
  labelAr: string;
  labelEn: string;
  category: "arabic" | "english";
  cssFamily: string;
  license: string;
  sample: string;
}

export const DEFAULT_FONT_ID = "sf-arabic";

export const FONT_OPTIONS: FontOption[] = [
  // Default: Apple/iOS clean stack backed by legally licensed Noto Sans Arabic (OFL-1.1)
  {
    id: "sf-arabic",
    labelAr: "افتراضي أنيق (شبيه iOS)",
    labelEn: "Minimal UI (Default)",
    category: "arabic",
    cssFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Geeza Pro", "Noto Sans Arabic", system-ui, sans-serif',
    license: "System UI / OFL-1.1 (Noto Sans Arabic)",
    sample: "مترجم المستندات برو — ترجمة واضحة وسهلة بدون إنترنت",
  },
  {
    id: "noto-sans-arabic",
    labelAr: "Noto Sans Arabic",
    labelEn: "Noto Sans Arabic",
    category: "arabic",
    cssFamily: '"Noto Sans Arabic", system-ui, sans-serif',
    license: "OFL-1.1",
    sample: "مستنداتك مترجمة بدقة مع الحفاظ على التنسيق والألوان",
  },
  {
    id: "noto-naskh-arabic",
    labelAr: "Noto Naskh Arabic (نسخ)",
    labelEn: "Noto Naskh Arabic",
    category: "arabic",
    cssFamily: '"Noto Naskh Arabic", Georgia, serif',
    license: "OFL-1.1",
    sample: "القراءة المريحة للنصوص الطويلة والكتب والمقالات",
  },
  {
    id: "amiri",
    labelAr: "Amiri (أميري)",
    labelEn: "Amiri",
    category: "arabic",
    cssFamily: '"Amiri", Georgia, serif',
    license: "OFL-1.1",
    sample: "خط عربي كلاسيكي أنيق مناسب للأوراق الأدبية والرسمية",
  },
  {
    id: "cairo",
    labelAr: "Cairo (كايرو)",
    labelEn: "Cairo",
    category: "arabic",
    cssFamily: '"Cairo", system-ui, sans-serif',
    license: "OFL-1.1",
    sample: "خط هندسي عصري واضح للعناوين والواجهات الحديثة",
  },
  {
    id: "tajawal",
    labelAr: "Tajawal (تجوال)",
    labelEn: "Tajawal",
    category: "arabic",
    cssFamily: '"Tajawal", system-ui, sans-serif',
    license: "OFL-1.1",
    sample: "خط بسيط وخفيف مريح للعين على شاشات الهواتف",
  },
  {
    id: "inter",
    labelAr: "Inter",
    labelEn: "Inter",
    category: "english",
    cssFamily: '"Inter", "Noto Sans Arabic", system-ui, sans-serif',
    license: "OFL-1.1",
    sample: "Clean geometric sans-serif for crisp bilingual documents 12345",
  },
  {
    id: "roboto",
    labelAr: "Roboto",
    labelEn: "Roboto",
    category: "english",
    cssFamily: '"Roboto", "Noto Sans Arabic", system-ui, sans-serif',
    license: "Apache-2.0",
    sample: "Balanced Android-native clarity for everyday reading 12345",
  },
  {
    id: "lato",
    labelAr: "Lato",
    labelEn: "Lato",
    category: "english",
    cssFamily: '"Lato", "Noto Sans Arabic", system-ui, sans-serif',
    license: "OFL-1.1",
    sample: "Warm friendly proportions for reports and notes 12345",
  },
  {
    id: "open-sans",
    labelAr: "Open Sans",
    labelEn: "Open Sans",
    category: "english",
    cssFamily: '"Open Sans", "Noto Sans Arabic", system-ui, sans-serif',
    license: "OFL-1.1",
    sample: "Neutral open letterforms built for screen legibility 12345",
  },
  {
    id: "merriweather",
    labelAr: "Merriweather",
    labelEn: "Merriweather",
    category: "english",
    cssFamily: '"Merriweather", "Noto Naskh Arabic", Georgia, serif',
    license: "OFL-1.1",
    sample: "Editorial serif crafted for long-form reading comfort 12345",
  },
];

export interface FontSettings {
  fontId: string;
  fontSizePx: number;
  isBold: boolean;
}

const FONT_SETTINGS_KEY = "mostanad_font_settings";

export const DEFAULT_FONT_SETTINGS: FontSettings = {
  fontId: DEFAULT_FONT_ID,
  fontSizePx: 15,
  isBold: false,
};

export function loadFontSettings(): FontSettings {
  try {
    const raw = window.localStorage.getItem(FONT_SETTINGS_KEY);
    if (!raw) return DEFAULT_FONT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<FontSettings>;
    const validFont = FONT_OPTIONS.some((f) => f.id === parsed.fontId)
      ? String(parsed.fontId)
      : DEFAULT_FONT_ID;
    const size =
      typeof parsed.fontSizePx === "number"
        ? Math.max(13, Math.min(20, Math.round(parsed.fontSizePx)))
        : 15;
    return {
      fontId: validFont,
      fontSizePx: size,
      isBold: Boolean(parsed.isBold),
    };
  } catch {
    return DEFAULT_FONT_SETTINGS;
  }
}

export function saveFontSettings(settings: FontSettings): void {
  try {
    window.localStorage.setItem(FONT_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export function resolveFontById(id: string): FontOption {
  return FONT_OPTIONS.find((f) => f.id === id) ?? FONT_OPTIONS[0];
}

export function applyFontSettingsToDocument(settings: FontSettings): void {
  const font = resolveFontById(settings.fontId);
  const root = document.documentElement;
  root.style.setProperty("--app-font-family", font.cssFamily);
  root.style.setProperty("--app-font-size", `${settings.fontSizePx}px`);
  root.style.setProperty("--app-font-weight", settings.isBold ? "600" : "400");
}
