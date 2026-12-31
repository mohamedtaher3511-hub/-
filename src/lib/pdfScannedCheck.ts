export class ScannedPdfError extends Error {
  readonly code = "SCANNED_PDF_REQUIRES_OCR";
  readonly pageCount: number;
  readonly extractableChars: number;

  constructor(pageCount: number, extractableChars: number) {
    super(
      "هذا الملف عبارة عن PDF مصوّر (صور صفحات بدون طبقة نصية). لا يمكن ترجمته محلياً دون محرك OCR للتعرف الضوئي على الحروف."
    );
    this.name = "ScannedPdfError";
    this.pageCount = pageCount;
    this.extractableChars = extractableChars;
  }
}

/**
 * Conservatively detects scanned / image-only PDFs that contain no meaningful
 * extractable text layer. Returns true when OCR is required instead of text translation.
 */
export function isLikelyScannedPdf(
  extractableChars: number,
  pageCount: number,
  hasRenderedContent = true
): boolean {
  if (pageCount <= 0) return false;
  const trimmed = Math.max(0, Math.floor(extractableChars));
  if (trimmed === 0) return hasRenderedContent;
  const avgPerPage = trimmed / pageCount;
  return trimmed < 25 && avgPerPage < 12 && hasRenderedContent;
}
