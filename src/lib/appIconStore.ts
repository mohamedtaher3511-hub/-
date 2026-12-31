export type PresetAppIconId = "default" | "happy_laugh" | "happy_smile" | "happy_open";

export interface PresetAppIcon {
  id: PresetAppIconId;
  labelAr: string;
  url: string;
  isDefault?: boolean;
}

export const PRESET_APP_ICONS: PresetAppIcon[] = [
  {
    id: "default",
    labelAr: "الترجمة (الافتراضية)",
    url: "/assets/aistudio/file_0000000009349210a4e214fb3bd984dc_6f24820a.png",
    isDefault: true,
  },
  {
    id: "happy_laugh",
    labelAr: "سعيد يضحك",
    url: "/assets/aistudio/file_0000000057189210b07c39debbaea826_b9d10b5b.png",
  },
  {
    id: "happy_smile",
    labelAr: "مبتسم لطيف",
    url: "/assets/aistudio/file_000000001fb49210a0b26250088a10d8_b1984152.png",
  },
  {
    id: "happy_open",
    labelAr: "مبتهج",
    url: "/assets/aistudio/file_0000000051f49210a60a8289d18640b2_dee43ab1.png",
  },
];

export const DEFAULT_APP_ICON_URL = PRESET_APP_ICONS[0].url;
const CUSTOM_ICON_KEY = "mostanad_custom_app_icon";
const PRESET_ICON_KEY = "mostanad_preset_app_icon_id";

export function loadSelectedPresetIconId(): PresetAppIconId {
  try {
    const val = window.localStorage.getItem(PRESET_ICON_KEY);
    if (PRESET_APP_ICONS.some((p) => p.id === val)) {
      return val as PresetAppIconId;
    }
  } catch {
    // Ignore
  }
  return "default";
}

export function saveSelectedPresetIconId(id: PresetAppIconId): void {
  try {
    window.localStorage.setItem(PRESET_ICON_KEY, id);
    window.localStorage.removeItem(CUSTOM_ICON_KEY);
  } catch {
    // Ignore
  }
}

export function loadCustomAppIcon(): string | null {
  try {
    const val = window.localStorage.getItem(CUSTOM_ICON_KEY);
    return val && val.startsWith("data:image/") ? val : null;
  } catch {
    return null;
  }
}

export function saveCustomAppIcon(dataUrl: string): void {
  try {
    window.localStorage.setItem(CUSTOM_ICON_KEY, dataUrl);
  } catch {
    throw new Error("الصورة المختارة كبيرة جداً للحفظ المحلي. اختر صورة أصغر.");
  }
}

export function resetCustomAppIcon(): void {
  try {
    window.localStorage.removeItem(CUSTOM_ICON_KEY);
    window.localStorage.setItem(PRESET_ICON_KEY, "default");
  } catch {
    // Ignore
  }
}

export function getPresetAppIconById(id: PresetAppIconId): PresetAppIcon {
  return PRESET_APP_ICONS.find((p) => p.id === id) || PRESET_APP_ICONS[0];
}

export function getEffectiveAppIconUrl(): string {
  const custom = loadCustomAppIcon();
  if (custom) return custom;
  return getPresetAppIconById(loadSelectedPresetIconId()).url;
}
