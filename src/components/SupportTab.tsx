import React, { useState } from "react";
import { Check, ChevronDown, Copy, HelpCircle, Mail, Send } from "lucide-react";
import { isNativeApp } from "../lib/apiConfig.ts";
import VodafoneSupportCard from "./VodafoneSupportCard.tsx";

const FAQS: Array<{ q: string; a: string }> = [
  {
    q: "هل يعمل التطبيق بالكامل بدون إنترنت؟",
    a: "نعم. بعد تنزيل نموذج اللغة المطلوب (أو نموذج OCR لملفات PDF المصوّرة وسكان الكاميرا) مرة واحدة فقط، تتم جميع عمليات اختيار الملفات والترجمة والتعرف الضوئي والحفظ محلياً على جهازك دون إنترنت.",
  },
  {
    q: "كيف أترجم ملف PDF مصوّر لا يحتوي على نص؟",
    a: "افتح الإعدادات ← نماذج اللغات و OCR ← تبويب نماذج OCR، ونزّل نموذج العربية أو الإنجليزية مرة واحدة. بعدها سيكتشف التطبيق أي PDF مصوّر تلقائياً ويشغّل OCR محلياً ثم يترجم النص الناتج.",
  },
  {
    q: "أين تُحفظ الملفات المترجمة على الهاتف؟",
    a: "في نسخة Android تُحفظ تلقائياً في مجلد Downloads/ترجمة/ عبر MediaStore، وتظهر أزرار فتح الملف ومشاركته مباشرة بعد الانتهاء دون مطالبتك باختيار مجلد في كل مرة.",
  },
  {
    q: "هل يدعم التطبيق أجهزة 32-bit ARM؟",
    a: "نعم، تم ضبط ملف APK الموحّد (Universal) ليتضمن معماريات armeabi-v7a وarm64-v8a إلى جانب x86 وx86_64 لمحاكيات Android. قد تكون الملفات الكبيرة أبطأ على الأجهزة ذات الذاكرة المحدودة.",
  },
  {
    q: "لماذا لا تتغير أيقونة الشاشة الرئيسية تلقائياً من المعرض؟",
    a: "لأن نظام Android يمنع استبدال أيقونة التطبيق على الشاشة الرئيسية بصورة عشوائية من المعرض بعد التثبيت. يمكن استخدام أيقونتك المقصوصة داخل التطبيق، بينما يتطلب تغيير أيقونة اللانشر تضمين صور مسبقة داخل ملف APK.",
  },
  {
    q: "هل تُرسل مستنداتي إلى أي خادم خارجي؟",
    a: "لا في الوضع المحلي داخل التطبيق. تبقى مستنداتك وصورك على جهازك فقط. لا يتم استخدام الإنترنت إلا عند تنزيل نماذج اللغات أو OCR لأول مرة.",
  },
];

export default function SupportTab() {
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");
  const [includeMeta, setIncludeMeta] = useState(true);
  const [copied, setCopied] = useState(false);
  const [formMsg, setFormMsg] = useState<string | null>(null);

  const buildReportText = () => {
    const lines = [
      `الموضوع: ${subject.trim() || "ملاحظة حول مترجم المستندات برو"}`,
      "",
      details.trim() || "(لم يتم إدخال تفاصيل)",
    ];
    if (includeMeta) {
      lines.push(
        "",
        "--- معلومات فنية اختيارية (بدون أي محتوى مستندات) ---",
        `البيئة: ${isNativeApp() ? "Android App" : "Web"}`,
        `اللغة: ${typeof navigator !== "undefined" ? navigator.language : "ar"}`,
        `الشاشة: ${typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "-"}`
      );
    }
    return lines.join("\n");
  };

  const handleCopyReport = async () => {
    if (!details.trim()) {
      setFormMsg("يرجى كتابة وصف مختصر للمشكلة أولاً.");
      return;
    }
    try {
      await navigator.clipboard.writeText(buildReportText());
      setCopied(true);
      setFormMsg("تم نسخ تفاصيل البلاغ — يمكنك لصقها وإرسالها للدعم.");
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setFormMsg("تعذر النسخ إلى الحافظة.");
    }
  };

  const handleMailto = () => {
    if (!details.trim()) {
      setFormMsg("يرجى كتابة وصف مختصر للمشكلة أولاً.");
      return;
    }
    const mailSubject = encodeURIComponent(subject.trim() || "بلاغ عن مشكلة — مترجم المستندات");
    const mailBody = encodeURIComponent(buildReportText());
    window.location.href = `mailto:?subject=${mailSubject}&body=${mailBody}`;
  };

  return (
    <div className="w-full max-w-2xl mx-auto px-4 py-5 space-y-5">
      <div>
        <h1 className="text-[20px] font-semibold">الدعم والمساعدة</h1>
        <p className="text-[12.5px] app-muted mt-0.5">
          الأسئلة الشائعة وإعداد بلاغ مشكلة بدون إرسال أي مستندات
        </p>
      </div>

      {/* Optional Vodafone Cash Support */}
      <VodafoneSupportCard />

      {/* FAQ Accordion */}
      <section className="space-y-2">
        <h2 className="text-[14px] font-semibold app-muted flex items-center gap-1.5 px-1">
          <HelpCircle className="w-4 h-4 app-accent-text" />
          <span>الأسئلة الشائعة</span>
        </h2>

        <div className="rounded-3xl border app-border app-surface divide-y divide-[var(--border-hairline)] overflow-hidden">
          {FAQS.map((faq, idx) => {
            const isOpen = openIdx === idx;
            return (
              <div key={faq.q}>
                <button
                  type="button"
                  onClick={() => setOpenIdx(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full px-4 py-3.5 text-right flex items-center justify-between gap-3 cursor-pointer min-h-[52px]"
                >
                  <span className="text-[14px] font-medium">{faq.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 app-muted shrink-0 transition-transform ${
                      isOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {isOpen && (
                  <p className="px-4 pb-4 text-[13px] leading-relaxed app-muted">{faq.a}</p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Report a Problem */}
      <section className="rounded-3xl border app-border app-surface p-4 space-y-3">
        <h2 className="text-[15px] font-semibold flex items-center gap-1.5">
          <Mail className="w-4 h-4 app-accent-text" />
          <span>الإبلاغ عن مشكلة</span>
        </h2>

        <input
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="عنوان المشكلة (مثال: تعذر فتح ملف PDF)"
          className="w-full min-h-[44px] rounded-xl border app-border app-soft px-3 text-[13.5px] outline-none"
        />

        <textarea
          value={details}
          onChange={(e) => {
            setDetails(e.target.value);
            setFormMsg(null);
          }}
          placeholder="اشرح ما حدث ونوع الملف أو إصدار الهاتف..."
          rows={4}
          className="w-full rounded-xl border app-border app-soft p-3 text-[13.5px] leading-relaxed outline-none resize-none"
        />

        <label className="flex items-center gap-2 text-[12.5px] app-muted cursor-pointer">
          <input
            type="checkbox"
            checked={includeMeta}
            onChange={(e) => setIncludeMeta(e.target.checked)}
            className="w-4 h-4"
          />
          <span>إرفاق معلومات البيئة وحجم الشاشة (لا يشمل أي ملفات)</span>
        </label>

        {formMsg && (
          <p role="status" className="text-[12.5px] app-accent-text font-medium">
            {formMsg}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleCopyReport()}
            className="min-h-[46px] rounded-xl border app-border app-soft text-[13.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4 app-accent-text" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? "تم النسخ" : "نسخ البلاغ"}</span>
          </button>

          <button
            type="button"
            onClick={handleMailto}
            className="min-h-[46px] rounded-xl app-accent-btn text-[13.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>فتح البريد</span>
          </button>
        </div>

        <p className="text-[11.5px] app-muted leading-relaxed">
          لا يتصل هذا النموذج بخادم خارجي للحفاظ على خصوصيتك؛ يمكنك نسخ البلاغ أو فتح تطبيق البريد
          المثبّت على جهازك لإرساله مباشرة.
        </p>
      </section>
    </div>
  );
}
