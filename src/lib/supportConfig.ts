/**
 * Vodafone Cash optional support configuration.
 *
 * SECURITY NOTICE:
 * - Never display this value as plain text inside the app UI.
 * - Never log this value or include it in error messages.
 * - IMPORTANT: Embedding any wallet number inside a client bundle or APK does
 *   NOT make it secret — anyone inspecting the APK can extract it.
 * - For maximum flexibility, override it at build time via VITE_VODAFONE_CASH_NUMBER.
 */
export const VODAFONE_CASH_NUMBER: string = (
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_VODAFONE_CASH_NUMBER) ||
  "01036042088"
).trim();

export const SUPPORT_AMOUNT_PRESETS_EGP = [20, 50, 100, 200] as const;
export const SUPPORT_MIN_AMOUNT_EGP = 5;
export const SUPPORT_MAX_AMOUNT_EGP = 50000;

export function isSupportConfigured(): boolean {
  return /^01[0125]\d{8}$/.test(VODAFONE_CASH_NUMBER);
}

export function validateSupportAmountEgp(raw: string): {
  valid: boolean;
  amount: number | null;
  error: string | null;
} {
  const normalized = raw.trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  if (!normalized) {
    return { valid: false, amount: null, error: "أدخل مبلغ الدعم بالجنيه المصري." };
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { valid: false, amount: null, error: "يرجى إدخال مبلغ رقمي صحيح أكبر من صفر." };
  }
  if (parsed < SUPPORT_MIN_AMOUNT_EGP) {
    return {
      valid: false,
      amount: null,
      error: `الحد الأدنى المقترح للدعم هو ${SUPPORT_MIN_AMOUNT_EGP} جنيه.`,
    };
  }
  if (parsed > SUPPORT_MAX_AMOUNT_EGP) {
    return {
      valid: false,
      amount: null,
      error: `المبلغ يتجاوز الحد المسموح للتحويل الواحد (${SUPPORT_MAX_AMOUNT_EGP.toLocaleString("en-US")} جنيه).`,
    };
  }
  return { valid: true, amount: Math.round(parsed * 100) / 100, error: null };
}

export function getWalletRecipientNumber(): string {
  return VODAFONE_CASH_NUMBER;
}
