import React, { useEffect, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import {
  Check,
  Copy,
  Heart,
  Info,
  Phone,
  Smartphone,
  AlertCircle,
} from "lucide-react";
import {
  getWalletRecipientNumber,
  isSupportConfigured,
  SUPPORT_AMOUNT_PRESETS_EGP,
  validateSupportAmountEgp,
} from "../lib/supportConfig.ts";
import { tryLaunchVodafoneCashApp, tryOpenDialerUssd } from "../lib/appUpdater.ts";

function VodafoneCashLogo() {
  return (
    <div className="flex items-center gap-2.5 shrink-0" aria-label="Vodafone Cash">
      <svg
        width="38"
        height="38"
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="20" cy="20" r="20" fill="#E60000" />
        <path
          d="M21.8 11.2C16.2 11.2 11.9 15.6 11.9 21.1C11.9 26.2 15.7 29.8 20.5 29.8C25.3 29.8 29.1 26.2 29.1 21.2C29.1 17.5 26.9 14.5 23.6 13.4C22.8 13.1 22.4 12.2 22.9 11.5C22.6 11.3 22.2 11.2 21.8 11.2Z"
          fill="#FFFFFF"
        />
        <circle cx="20.6" cy="21.4" r="4.6" fill="#E60000" />
      </svg>
      <div className="leading-tight">
        <span className="block text-[14.5px] font-bold tracking-tight">Vodafone Cash</span>
        <span className="block text-[11px] app-muted">دعم اختياري بدون رسوم اشتراك</span>
      </div>
    </div>
  );
}

type SupportFlowState = "idle" | "manual_guide" | "awaiting_confirm" | "confirmed_thanks";

export default function VodafoneSupportCard() {
  const configured = isSupportConfigured();
  const [amountRaw, setAmountRaw] = useState("50");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [flowState, setFlowState] = useState<SupportFlowState>("idle");
  const [activeAmount, setActiveAmount] = useState<number | null>(null);
  const [copiedWallet, setCopiedWallet] = useState(false);
  const [launchInfo, setLaunchInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leftAppAt, setLeftAppAt] = useState<number | null>(null);

  // Detect return from Vodafone Cash app / phone dialer
  useEffect(() => {
    if (!leftAppAt) return;

    const handleReturn = () => {
      if (Date.now() - leftAppAt > 800) {
        setFlowState((prev) => (prev === "confirmed_thanks" ? prev : "awaiting_confirm"));
        setLeftAppAt(null);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        handleReturn();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    let capHandle: PluginListenerHandle | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener("appStateChange", (state) => {
        if (state.isActive) {
          handleReturn();
        }
      }).then((h) => {
        capHandle = h;
      });
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (capHandle) {
        void capHandle.remove();
      }
    };
  }, [leftAppAt]);

  const copyWalletSilently = async (): Promise<boolean> => {
    const recipient = getWalletRecipientNumber();
    if (!recipient) return false;
    try {
      await navigator.clipboard.writeText(recipient);
      setCopiedWallet(true);
      window.setTimeout(() => setCopiedWallet(false), 3000);
      return true;
    } catch {
      return false;
    }
  };

  const handleSendSupport = async () => {
    if (!configured) {
      setAmountError("لم يتم إعداد رقم محفظة الدعم بعد.");
      return;
    }
    const validation = validateSupportAmountEgp(amountRaw);
    if (!validation.valid || validation.amount === null) {
      setAmountError(validation.error);
      return;
    }
    setAmountError(null);
    setActiveAmount(validation.amount);
    setBusy(true);
    setLaunchInfo(null);

    try {
      const copied = await copyWalletSilently();
      const launched = await tryLaunchVodafoneCashApp();

      if (launched.opened) {
        setLeftAppAt(Date.now());
        setFlowState("manual_guide");
        setLaunchInfo(
          copied
            ? "تم فتح تطبيق Ana Vodafone ونسخ رقم محفظة المطوّر إلى الحافظة. راجع المستلم والمبلغ بنفسك قبل تأكيد التحويل."
            : "تم فتح تطبيق Ana Vodafone. راجع المستلم والمبلغ بنفسك داخل التطبيق قبل تأكيد التحويل."
        );
      } else {
        setFlowState("manual_guide");
        setLaunchInfo(
          copied
            ? "لم يُعثر على واجهة تحويل رسمية قابلة للفتح المباشر على هذا الجهاز. تم نسخ رقم محفظة المطوّر إلى الحافظة لتلصقه داخل خدمة Vodafone Cash الرسمية."
            : "لم يُعثر على واجهة تحويل رسمية قابلة للفتح المباشر على هذا الجهاز. اتبع خطوات التحويل اليدوي الرسمية أدناه."
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOpenDialer = async () => {
    setLeftAppAt(Date.now());
    await copyWalletSilently();
    const ok = await tryOpenDialerUssd("*9#");
    if (!ok) {
      setLaunchInfo("تعذر فتح لوحة الاتصال تلقائياً. افتح تطبيق الهاتف واطلب *9# يدوياً.");
    }
  };

  const handleResetFlow = () => {
    setFlowState("idle");
    setLaunchInfo(null);
    setAmountError(null);
    setLeftAppAt(null);
  };

  return (
    <section className="rounded-3xl border app-border app-surface p-4 sm:p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-[16px] font-semibold flex items-center gap-1.5">
            <Heart className="w-4 h-4 text-[#E60000]" aria-hidden="true" />
            <span>ادعم تطوير التطبيق</span>
          </h2>
          <p className="text-[12.5px] app-muted leading-relaxed">
            مساهمتك الاختيارية تساعد في استمرار تحسين الترجمة المحلية وOCR وإطلاق تحديثات مجانية للجميع.
          </p>
        </div>
      </div>

      <div className="rounded-2xl border app-border app-soft/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
        <VodafoneCashLogo />
        <span className="text-[11.5px] font-medium app-muted shrink-0">بالجنيه المصري (EGP)</span>
      </div>

      {!configured ? (
        <div className="rounded-2xl border app-border app-soft p-3.5 text-[12.5px] app-muted flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 app-accent-text" />
          <span>لم يتم ضبط متغير VODAFONE_CASH_NUMBER في هذا البناء بعد.</span>
        </div>
      ) : flowState === "confirmed_thanks" ? (
        <div className="rounded-2xl border app-border app-soft p-4 text-center space-y-2.5">
          <div className="w-10 h-10 rounded-full app-accent-btn flex items-center justify-center mx-auto">
            <Check className="w-5 h-5" />
          </div>
          <p className="text-[15px] font-semibold">شكراً جزيلاً لدعمك الكريم!</p>
          <p className="text-[12.5px] app-muted leading-relaxed">
            تقديرك يساعد في استمرار تطوير مترجم المستندات برو وإبقاء الميزات المحلية مجانية دون اشتراك.
          </p>
          <p className="text-[11.5px] app-muted border-t app-border pt-2.5 leading-relaxed">
            تنبيه شفافية: الإجابة بـ «نعم» ليست إثباتاً آلياً لوصول المبلغ، ولا يقوم التطبيق بالتحقق
            التلقائي من التحويلات لعدم وجود تكامل رسمي مع Vodafone Cash.
          </p>
          <button
            type="button"
            onClick={handleResetFlow}
            className="min-h-[40px] px-4 rounded-xl border app-border app-surface text-[12.5px] font-medium cursor-pointer"
          >
            العودة
          </button>
        </div>
      ) : (
        <>
          {/* Preset chips */}
          <div className="grid grid-cols-4 gap-2">
            {SUPPORT_AMOUNT_PRESETS_EGP.map((preset) => {
              const selected = amountRaw.trim() === String(preset);
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmountRaw(String(preset));
                    setAmountError(null);
                  }}
                  className={`min-h-[40px] rounded-xl border text-[13px] font-semibold tabular-nums cursor-pointer transition-colors ${
                    selected
                      ? "app-accent-btn border-transparent"
                      : "app-soft app-border"
                  }`}
                >
                  {preset} ج
                </button>
              );
            })}
          </div>

          {/* Amount input */}
          <div className="space-y-1.5">
            <label htmlFor="support-amount-input" className="text-[12.5px] font-medium block">
              مبلغ الدعم (بالجنيه المصري)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="support-amount-input"
                type="number"
                inputMode="decimal"
                min={5}
                max={50000}
                step="1"
                value={amountRaw}
                onChange={(e) => {
                  setAmountRaw(e.target.value);
                  setAmountError(null);
                }}
                placeholder="مثال: 50"
                className="flex-1 min-w-0 min-h-[46px] rounded-xl border app-border app-soft px-3.5 text-[15px] font-semibold tabular-nums outline-none"
              />
              <span className="text-[13px] font-medium app-muted shrink-0">ج.م</span>
            </div>
            {amountError && (
              <p role="alert" className="text-[12px] text-[var(--danger-text)]">
                {amountError}
              </p>
            )}
          </div>

          {/* Primary Send Support button */}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSendSupport()}
            className="w-full min-h-[48px] rounded-2xl bg-[#E60000] hover:bg-[#C80000] active:scale-[0.99] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
          >
            <Smartphone className="w-4 h-4" aria-hidden="true" />
            <span>إرسال الدعم</span>
          </button>

          {/* Manual instructions & actions */}
          {(flowState === "manual_guide" || flowState === "awaiting_confirm") && (
            <div className="rounded-2xl border app-border app-soft p-3.5 space-y-3 text-[12.5px] leading-relaxed">
              {launchInfo && <p className="font-medium">{launchInfo}</p>}

              <div className="space-y-1.5 app-muted">
                <p className="font-semibold text-[var(--text-primary)]">خطوات إتمام التحويل بأمان:</p>
                <ol className="list-decimal list-inside space-y-1">
                  <li>افتح تطبيق <strong>Ana Vodafone</strong> الرسمي أو اطلب خدمة <strong>*9#</strong> من لوحة الاتصال.</li>
                  <li>اختر <strong>تحويل أموال</strong>.</li>
                  <li>الصق رقم محفظة المطوّر (تم نسخه عند الضغط أو استخدم زر النسخ أدناه).</li>
                  <li>
                    أدخل المبلغ:{" "}
                    <strong className="tabular-nums text-[var(--text-primary)]">
                      {activeAmount ?? amountRaw} جنيه مصري
                    </strong>{" "}
                    وراجع المستلم والمبلغ قبل إدخال الرقم السري لمحفظتك.
                  </li>
                </ol>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void copyWalletSilently()}
                  className="min-h-[42px] px-3 rounded-xl border app-border app-surface text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedWallet ? (
                    <>
                      <Check className="w-4 h-4 app-accent-text" />
                      <span>تم نسخ الرقم للحافظة</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 app-accent-text" />
                      <span>نسخ رقم المحفظة</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleOpenDialer()}
                  className="min-h-[42px] px-3 rounded-xl border app-border app-surface text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Phone className="w-4 h-4 app-accent-text" />
                  <span>فتح لوحة الاتصال (*9#)</span>
                </button>
              </div>

              {flowState === "manual_guide" && (
                <button
                  type="button"
                  onClick={() => setFlowState("awaiting_confirm")}
                  className="w-full min-h-[40px] rounded-xl app-accent-btn text-[13px] font-semibold cursor-pointer"
                >
                  عدت من تطبيق التحويل
                </button>
              )}
            </div>
          )}

          {/* Post-return confirmation prompt */}
          {flowState === "awaiting_confirm" && (
            <div className="rounded-2xl border-2 border-[var(--accent-primary)] app-surface p-4 space-y-2.5 text-center">
              <p className="text-[15px] font-semibold">هل أتممت التحويل؟</p>
              <p className="text-[11.5px] app-muted">
                ملاحظة: اختيار «نعم» يسجّل شكراً لك فقط وليس إثباتاً آلياً لوصول المال.
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFlowState("confirmed_thanks")}
                  className="min-h-[44px] rounded-xl app-accent-btn text-[13.5px] font-semibold cursor-pointer"
                >
                  نعم، أتممت
                </button>
                <button
                  type="button"
                  onClick={handleResetFlow}
                  className="min-h-[44px] rounded-xl border app-border app-soft text-[13.5px] font-medium cursor-pointer"
                >
                  ليس بعد
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Honest privacy & security notice */}
      <div className="rounded-2xl border app-border app-canvas/70 px-3.5 py-2.5 flex items-start gap-2 text-[11.5px] app-muted leading-relaxed">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 app-accent-text" aria-hidden="true" />
        <span>
          الميزة اختيارية بالكامل ولا تؤثر على الترجمة دون إنترنت ولا تستخدم أي بوابات دفع أو صلاحيات
          SMS/اتصال. لا يُعرض رقم المحفظة كنص واضح في الواجهة ولا يُكتب في السجلات، لكن تضمينه داخل
          ملف APK لا يجعله سرياً ويمكن استخراجه عند فحص التطبيق. كما لا نعتمد على تمرير الرقم أو
          المبلغ تلقائياً عبر أكواد USSD لأن ذلك غير مدعوم على جميع الأجهزة.
        </span>
      </div>
    </section>
  );
}
