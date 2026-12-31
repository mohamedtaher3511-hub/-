import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Pencil,
  Search,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteLibraryItem,
  listLibraryItems,
  renameLibraryItem,
  type LibraryItem,
  type LibraryItemKind,
} from "../lib/libraryStore.ts";
import { saveTranslatedFile, shareTranslatedFile } from "../lib/native.ts";
import {
  isOfflineEngineAvailable,
  openSavedFileNative,
  saveTranslatedToDownloads,
  shareSavedFileNative,
} from "../lib/offlineEngine.ts";

interface LibraryTabProps {
  onPreviewItem: (item: LibraryItem) => void;
  refreshSignal: number;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function kindLabel(kind: LibraryItemKind): string {
  if (kind === "translated") return "مترجم";
  if (kind === "scan") return "سكان";
  return "أصلي";
}

export default function LibraryTab({ onPreviewItem, refreshSignal }: LibraryTabProps) {
  const nativeOffline = isOfflineEngineAvailable();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [filter, setFilter] = useState<"all" | LibraryItemKind>("all");
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const list = await listLibraryItems();
    setItems(list);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, refreshSignal]);

  const filtered = items.filter((item) => {
    if (filter !== "all" && item.kind !== filter) return false;
    if (query.trim() && !item.filename.toLowerCase().includes(query.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  const handleRenameSubmit = async (id: string) => {
    if (!editingName.trim()) {
      setEditingId(null);
      return;
    }
    await renameLibraryItem(id, editingName.trim());
    setEditingId(null);
    await reload();
  };

  const handleDelete = async (id: string) => {
    await deleteLibraryItem(id);
    setConfirmDeleteId(null);
    await reload();
  };

  const handleOpenOrSave = async (item: LibraryItem) => {
    try {
      if (nativeOffline && item.savedUri) {
        await openSavedFileNative(item.savedUri, item.mimeType);
        return;
      }
      if (item.blob) {
        if (nativeOffline) {
          const saved = await saveTranslatedToDownloads(item.blob, item.filename);
          setFeedback(`تم الحفظ في: ${saved.relativePath}`);
        } else {
          await saveTranslatedFile(item.blob, item.filename);
          setFeedback("تم بدء تنزيل الملف.");
        }
        window.setTimeout(() => setFeedback(null), 3500);
      }
    } catch {
      setFeedback("تعذر فتح أو حفظ الملف.");
      window.setTimeout(() => setFeedback(null), 3500);
    }
  };

  const handleShare = async (item: LibraryItem) => {
    try {
      if (nativeOffline && item.savedUri) {
        await shareSavedFileNative(item.savedUri, item.mimeType);
        return;
      }
      if (item.blob) {
        await shareTranslatedFile(item.blob, item.filename);
      }
    } catch {
      // Ignore cancel
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-4">
      <div>
        <h1 className="text-[20px] font-semibold">مكتبتي</h1>
        <p className="text-[12.5px] app-muted mt-0.5 tabular-nums">
          {items.length} مستند محفوظ محلياً على جهازك
        </p>
      </div>

      {/* Search */}
      <div className="flex items-center gap-2 rounded-2xl border app-border app-surface px-3.5 min-h-[46px]">
        <Search className="w-4 h-4 app-muted shrink-0" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ابحث باسم المستند..."
          className="flex-1 min-w-0 bg-transparent outline-none text-[14px]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="مسح البحث"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center app-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Segmented Filter */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl app-soft">
        {(
          [
            ["all", "الكل"],
            ["translated", "مترجم"],
            ["original", "أصلي"],
            ["scan", "سكان"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`min-h-[38px] rounded-lg text-[12.5px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              filter === key ? "app-accent-btn" : "app-muted"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <p role="status" className="text-[12.5px] app-accent-text font-medium px-1">
          {feedback}
        </p>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-3xl border app-border app-surface py-12 px-6 text-center space-y-2">
          <FileText className="w-8 h-8 app-muted mx-auto stroke-[1.5]" aria-hidden="true" />
          <p className="text-[14.5px] font-medium">لا توجد مستندات هنا بعد</p>
          <p className="text-[12.5px] app-muted">
            ستظهر المستندات التي تترجمها أو تمسحها ضوئياً هنا تلقائياً لسهولة الرجوع إليها.
          </p>
        </div>
      ) : (
        <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
          {filtered.map((item) => (
            <div key={item.id} className="p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {editingId === item.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void handleRenameSubmit(item.id);
                        }}
                        autoFocus
                        className="flex-1 min-w-0 min-h-[36px] rounded-lg border app-border app-soft px-2.5 text-[13.5px]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRenameSubmit(item.id)}
                        aria-label="حفظ الاسم"
                        className="min-h-[36px] min-w-[36px] rounded-lg app-accent-btn flex items-center justify-center cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="إلغاء"
                        className="min-h-[36px] min-w-[36px] rounded-lg app-soft flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <p className="text-[14.5px] font-medium truncate">{item.filename}</p>
                  )}

                  <p className="text-[12px] app-muted mt-0.5 tabular-nums">
                    {kindLabel(item.kind)} · {formatSize(item.sizeBytes)} ·{" "}
                    {new Date(item.createdAt).toLocaleDateString("ar-EG")}
                  </p>
                  {item.savedRelativePath && (
                    <p className="text-[11.5px] app-accent-text mt-0.5 truncate">
                      {item.savedRelativePath}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(item.previewHtml || item.previewText) && (
                  <button
                    type="button"
                    onClick={() => onPreviewItem(item)}
                    className="min-h-[38px] px-3 rounded-xl app-soft app-accent-text text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>معاينة</span>
                  </button>
                )}

                {(item.blob || item.savedUri) && (
                  <button
                    type="button"
                    onClick={() => void handleOpenOrSave(item)}
                    className="min-h-[38px] px-3 rounded-xl border app-border text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    {nativeOffline && item.savedUri ? (
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{nativeOffline && item.savedUri ? "فتح" : "حفظ"}</span>
                  </button>
                )}

                {(item.blob || item.savedUri) && (
                  <button
                    type="button"
                    onClick={() => void handleShare(item)}
                    className="min-h-[38px] px-3 rounded-xl border app-border text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>مشاركة</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setEditingId(item.id);
                    setEditingName(item.filename);
                  }}
                  aria-label="إعادة تسمية"
                  className="min-h-[38px] min-w-[38px] rounded-xl border app-border app-muted flex items-center justify-center cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                </button>

                {confirmDeleteId === item.id ? (
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    className="min-h-[38px] px-3 rounded-xl border app-danger text-[12px] font-semibold cursor-pointer"
                  >
                    تأكيد الحذف
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(item.id)}
                    aria-label="حذف من المكتبة"
                    className="min-h-[38px] min-w-[38px] rounded-xl border app-border app-muted flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
