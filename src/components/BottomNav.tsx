import React from "react";
import {
  FileText,
  FolderOpen,
  HelpCircle,
  Languages,
  ScanLine,
  Settings,
} from "lucide-react";

export type AppTabKey = "files" | "words" | "library" | "scan" | "settings" | "support";

interface BottomNavProps {
  activeTab: AppTabKey;
  onSelectTab: (tab: AppTabKey) => void;
  hasUpdateBadge?: boolean;
}

const TABS: Array<{
  key: AppTabKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: "files", label: "ملفات", icon: FileText },
  { key: "words", label: "كلمات", icon: Languages },
  { key: "library", label: "مكتبتي", icon: FolderOpen },
  { key: "scan", label: "سكان", icon: ScanLine },
  { key: "settings", label: "إعدادات", icon: Settings },
  { key: "support", label: "دعمي", icon: HelpCircle },
];

export default function BottomNav({ activeTab, onSelectTab, hasUpdateBadge = false }: BottomNavProps) {
  return (
    <nav
      aria-label="التنقل الرئيسي"
      className="fixed bottom-0 left-0 right-0 z-40 app-nav border-t app-border safe-area-bottom"
    >
      <div className="max-w-2xl mx-auto grid grid-cols-6 items-stretch h-[60px]">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          const showBadge = hasUpdateBadge && tab.key === "settings";
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onSelectTab(tab.key)}
              aria-current={active ? "page" : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-0.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${
                active ? "app-accent-text font-semibold" : "app-muted hover:opacity-85"
              }`}
            >
              <span className="relative">
                <Icon className={`w-[20px] h-[20px] ${active ? "stroke-[2.2]" : "stroke-[1.7]"}`} />
                {showBadge && (
                  <span
                    aria-label="تحديث متاح"
                    className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#E60000]"
                  />
                )}
              </span>
              <span className="text-[11px] leading-tight whitespace-nowrap truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
