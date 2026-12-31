import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDFDocument } from "pdf-lib";
import {
  escapeHtml,
  LOCAL_DOC_BATCH_SIZE,
  type LocalDocTranslationResult,
  type LocalTranslateBatchFn,
} from "./localDocTranslator.ts";
import { isLikelyScannedPdf, ScannedPdfError } from "./pdfScannedCheck.ts";
import {
  createOfflineOcrWorker,
  extractLinesFromOcrData,
  OcrModelMissingError,
  translateCodeToOcrCode,
} from "./ocrEngine.ts";

export { ScannedPdfError, OcrModelMissingError, isLikelyScannedPdf };

let workerConfigured = false;
function ensurePdfWorker(): void {
  if (workerConfigured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  workerConfigured = true;
}

interface PdfLineBlock {
  text: string;
  x: number;
  y: number; // PDF bottom-left Y (baseline)
  width: number;
  height: number;
  fontSize: number;
}

export interface LocalPdfTranslationOptions {
  data: Uint8Array;
  filename: string;
  sourceLang: string;
  targetLang: string;
  targetRtl: boolean;
  bilingual: boolean;
  /** Enables real offline Tesseract.js OCR when PDF contains scanned image pages */
  enableOcr?: boolean;
  /** OCR language codes (e.g. ["ara", "eng"]). Auto-inferred from sourceLang when omitted */
  ocrLangs?: string[];
  translateBatch: LocalTranslateBatchFn;
  onProgress?: (fraction: number, stageText: string) => void;
  isCancelled?: () => boolean;
}

function buildOutputPdfName(filename: string, targetLang: string, bilingual: boolean): string {
  const idx = filename.lastIndexOf(".");
  const stem = idx > 0 ? filename.slice(0, idx) : filename;
  const safeStem = stem.replace(/[\\/:*?"<>|]/g, "_").trim() || "document";
  return `${safeStem}_translated_${targetLang}${bilingual ? "_bilingual" : ""}.pdf`;
}

function isTranslatableLine(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (!/\p{L}/u.test(t)) return false;
  return true;
}

function extractLineBlocksFromItems(
  items: Array<{ str?: string; transform?: number[]; width?: number; height?: number }>
): PdfLineBlock[] {
  interface RawRun {
    str: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }

  const runs: RawRun[] = [];
  for (const item of items) {
    if (!item || typeof item.str !== "string" || !item.transform) continue;
    const text = item.str;
    if (!text.trim()) continue;
    const [, , , scaleY, tx, ty] = item.transform;
    const height = Math.max(6, Math.abs(item.height || scaleY || 10));
    const width = Math.max(1, Math.abs(item.width || text.length * height * 0.45));
    runs.push({ str: text, x: tx, y: ty, width, height });
  }

  // Sort top-to-bottom (descending PDF Y), then left-to-right
  runs.sort((a, b) => {
    if (Math.abs(a.y - b.y) > Math.max(a.height, b.height) * 0.45) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const lines: PdfLineBlock[] = [];
  for (const run of runs) {
    const last = lines[lines.length - 1];
    const sameLine =
      last &&
      Math.abs(last.y - run.y) <= Math.max(last.height, run.height) * 0.45 &&
      run.x - (last.x + last.width) <= Math.max(last.height, run.height) * 2.2;

    if (sameLine) {
      const gap = run.x - (last.x + last.width);
      const joiner = gap > last.height * 0.16 && !last.text.endsWith(" ") && !run.str.startsWith(" ")
        ? " "
        : "";
      last.text = `${last.text}${joiner}${run.str}`;
      const newRight = Math.max(last.x + last.width, run.x + run.width);
      last.width = newRight - last.x;
      last.height = Math.max(last.height, run.height);
      last.fontSize = Math.max(last.fontSize, run.height);
    } else {
      lines.push({
        text: run.str,
        x: run.x,
        y: run.y,
        width: run.width,
        height: run.height,
        fontSize: run.height,
      });
    }
  }

  return lines;
}

function sampleBackgroundColor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number
): string {
  try {
    const pad = 3;
    const sx = Math.max(0, Math.floor(x - pad));
    const sy = Math.max(0, Math.floor(y - pad));
    const sw = Math.min(canvasW - sx, Math.max(4, Math.ceil(w + pad * 2)));
    const sh = Math.min(canvasH - sy, Math.max(4, Math.ceil(h + pad * 2)));
    const img = ctx.getImageData(sx, sy, sw, sh);
    const data = img.data;
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];

    const pushPixel = (px: number, py: number) => {
      const idx = (py * sw + px) * 4;
      rs.push(data[idx]);
      gs.push(data[idx + 1]);
      bs.push(data[idx + 2]);
    };

    const stepX = Math.max(1, Math.floor(sw / 12));
    const stepY = Math.max(1, Math.floor(sh / 6));
    for (let px = 0; px < sw; px += stepX) {
      pushPixel(px, 0);
      pushPixel(px, sh - 1);
    }
    for (let py = 0; py < sh; py += stepY) {
      pushPixel(0, py);
      pushPixel(sw - 1, py);
    }

    if (rs.length === 0) return "#FFFFFF";
    const median = (arr: number[]) => {
      const sorted = arr.slice().sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const r = median(rs);
    const g = median(gs);
    const b = median(bs);
    return `rgb(${r}, ${g}, ${b})`;
  } catch {
    return "#FFFFFF";
  }
}

function getContrastingTextColor(bgCss: string): string {
  const m = bgCss.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (!m) return "#16241B";
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma < 135 ? "#FFFFFF" : "#16241B";
}

function drawFittedTextInBox(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  yTop: number,
  boxW: number,
  boxH: number,
  baseFontPx: number,
  rtl: boolean,
  color: string
): void {
  const fontStack = `-apple-system, BlinkMacSystemFont, "Segoe UI", Tahoma, Arial, sans-serif`;
  let fontPx = Math.max(8, Math.min(34, baseFontPx * 0.96));
  const maxWidth = Math.max(24, boxW);

  ctx.save();
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = rtl ? "right" : "left";

  // Shrink slightly until text fits width, or wrap onto 2 lines if still long
  while (fontPx > 7.5) {
    ctx.font = `500 ${fontPx.toFixed(1)}px ${fontStack}`;
    if (ctx.measureText(text).width <= maxWidth * 1.04) break;
    fontPx -= 0.8;
  }

  ctx.font = `500 ${fontPx.toFixed(1)}px ${fontStack}`;
  const measured = ctx.measureText(text).width;
  const anchorX = rtl ? x + maxWidth : x;

  if (measured <= maxWidth * 1.12 || text.length < 18) {
    ctx.fillText(text, anchorX, yTop + boxH / 2, maxWidth);
  } else {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    const limited = lines.slice(0, 3);
    const lineHeight = Math.min(fontPx * 1.18, Math.max(9, (boxH * 1.35) / limited.length));
    const startY = yTop + boxH / 2 - ((limited.length - 1) * lineHeight) / 2;
    limited.forEach((line, idx) => {
      ctx.fillText(line, anchorX, startY + idx * lineHeight, maxWidth);
    });
  }

  ctx.restore();
}

function wrapPdfPreviewHtml(title: string, pageSections: string[], rtl: boolean): string {
  const dir = rtl ? "rtl" : "ltr";
  const align = rtl ? "right" : "left";
  return `<!DOCTYPE html>
<html lang="${rtl ? "ar" : "en"}" dir="${dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; padding: 14px; background: #EEF4F0; color: #16241B; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Tahoma, Arial, sans-serif; direction: ${dir}; text-align: ${align}; }
  .pdf-page { background: #fff; border: 1px solid #D6E4DA; border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; }
  .page-label { font-size: 11.5px; font-weight: 700; color: #2B7A56; margin: 0 0 8px 0; }
  .pdf-img { width: 100%; height: auto; display: block; border-radius: 6px; border: 1px solid #E2EDE5; }
  p { margin: 0 0 6px 0; font-size: 13.5px; line-height: 1.55; }
</style>
</head>
<body>
${pageSections.join("\n")}
</body>
</html>`;
}

export async function buildLocalPdfOriginalPreviewHtml(file: File): Promise<string> {
  ensurePdfWorker();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  try {
    const sections: string[] = [];
    const maxPages = Math.min(pdf.numPages, 6);
    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 1.1 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        sections.push(
          `<div class="pdf-page"><p class="page-label">صفحة ${p} من ${pdf.numPages}</p><img class="pdf-img" src="${canvas.toDataURL("image/jpeg", 0.72)}" alt="Page ${p}" /></div>`
        );
      }
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
    if (pdf.numPages > maxPages) {
      sections.push(
        `<div class="pdf-page"><p class="page-label">تم عرض أول ${maxPages} صفحات من أصل ${pdf.numPages} لتوفير الذاكرة.</p></div>`
      );
    }
    return wrapPdfPreviewHtml(file.name, sections, false);
  } finally {
    await loadingTask.destroy();
  }
}

export async function translateLocalPdf(
  opts: LocalPdfTranslationOptions
): Promise<LocalDocTranslationResult> {
  ensurePdfWorker();
  opts.onProgress?.(0.03, "جاري قراءة صفحات ملف PDF محلياً...");

  const loadingTask = pdfjsLib.getDocument({ data: opts.data.slice() });
  const pdf = await loadingTask.promise;

  try {
    const numPages = pdf.numPages;
    const perPageBlocks: PdfLineBlock[][] = [];
    const uniqueLines: string[] = [];
    const seen = new Set<string>();
    let totalExtractableChars = 0;

    for (let p = 1; p <= numPages; p++) {
      if (opts.isCancelled?.()) {
        return {
          outputBytes: new Uint8Array(0),
          mimeType: "application/pdf",
          outputFilename: opts.filename,
          previewHtml: null,
          previewText: null,
          originalPreviewHtml: null,
          originalPreviewText: null,
          translatedSegments: 0,
          warnings: [],
          cancelled: true,
        };
      }
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const blocks = extractLineBlocksFromItems(
        tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>
      );
      perPageBlocks.push(blocks);
      for (const b of blocks) {
        const clean = b.text.trim();
        totalExtractableChars += clean.length;
        if (isTranslatableLine(clean) && !seen.has(clean)) {
          seen.add(clean);
          uniqueLines.push(clean);
        }
      }
      page.cleanup();
    }

    let usedOcr = false;
    const warnings: string[] = [];
    const perPageOcrLines: Array<Array<{ text: string; x0: number; y0: number; x1: number; y1: number; scale: number }>> = [];

    if (isLikelyScannedPdf(totalExtractableChars, numPages, true)) {
      if (opts.enableOcr === false) {
        throw new ScannedPdfError(numPages, totalExtractableChars);
      }

      const inferredOcr = opts.ocrLangs && opts.ocrLangs.length > 0
        ? opts.ocrLangs
        : (() => {
            const srcOcr = translateCodeToOcrCode(opts.sourceLang);
            if (srcOcr) return [srcOcr];
            return ["eng", "ara"];
          })();

      opts.onProgress?.(0.06, "تم اكتشاف PDF مصوّر — جاري تشغيل OCR محلياً...");
      const ocrWorker = await createOfflineOcrWorker(inferredOcr, (frac, label) => {
        opts.onProgress?.(0.06 + frac * 0.04, label);
      });

      usedOcr = true;
      const ocrScale = numPages > 8 ? 1.4 : 1.75;
      try {
        for (let p = 1; p <= numPages; p++) {
          if (opts.isCancelled?.()) {
            return {
              outputBytes: new Uint8Array(0),
              mimeType: "application/pdf",
              outputFilename: opts.filename,
              previewHtml: null,
              previewText: null,
              originalPreviewHtml: null,
              originalPreviewText: null,
              translatedSegments: 0,
              warnings: [],
              cancelled: true,
            };
          }
          opts.onProgress?.(
            0.08 + ((p - 1) / numPages) * 0.36,
            `التعرف الضوئي (OCR) صفحة ${p} من ${numPages}...`
          );

          const page = await pdf.getPage(p);
          const viewport = page.getViewport({ scale: ocrScale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext("2d");

          if (!ctx) {
            page.cleanup();
            warnings.push(`تعذر تجهيز صفحة ${p} للتعرف الضوئي.`);
            perPageOcrLines.push([]);
            continue;
          }

          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          try {
            const ocrRes = await ocrWorker.recognize(canvas, {}, { text: true, blocks: true });
            const parsed = extractLinesFromOcrData(ocrRes.data);
            if (parsed.warning) {
              warnings.push(`صفحة ${p}: ${parsed.warning}`);
            }
            const pageLines = parsed.lines.map((l) => ({
              text: l.text,
              x0: l.x0,
              y0: l.y0,
              x1: l.x1,
              y1: l.y1,
              scale: ocrScale,
            }));
            perPageOcrLines.push(pageLines);
            for (const l of pageLines) {
              const clean = l.text.trim();
              if (isTranslatableLine(clean) && !seen.has(clean)) {
                seen.add(clean);
                uniqueLines.push(clean);
              }
            }
          } catch {
            warnings.push(`تعذر التعرف على النص في صفحة ${p} (قد تكون الصورة غير واضحة أو تالفة).`);
            perPageOcrLines.push([]);
          } finally {
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
          }
        }
      } finally {
        await ocrWorker.terminate().catch(() => {});
      }

      if (uniqueLines.length === 0) {
        throw new Error(
          "تم تشغيل OCR محلياً لكن لم يُعثر على نص واضح قابل للترجمة في صفحات ملف PDF المصوّر."
        );
      }
    }

    // Translate all unique lines in low-RAM batches
    const translations = new Map<string, string>();
    let done = 0;
    const total = uniqueLines.length;

    for (let i = 0; i < total; i += LOCAL_DOC_BATCH_SIZE) {
      if (opts.isCancelled?.()) {
        return {
          outputBytes: new Uint8Array(0),
          mimeType: "application/pdf",
          outputFilename: opts.filename,
          previewHtml: null,
          previewText: null,
          originalPreviewHtml: null,
          originalPreviewText: null,
          translatedSegments: 0,
          warnings: [],
          cancelled: true,
        };
      }
      const slice = uniqueLines.slice(i, i + LOCAL_DOC_BATCH_SIZE);
      opts.onProgress?.(
        0.1 + (done / Math.max(1, total)) * 0.55,
        `جاري ترجمة نصوص PDF محلياً (${Math.min(done + 1, total)} من ${total})...`
      );
      const res = await opts.translateBatch(slice, (inBatch) => {
        const cur = Math.min(total, done + inBatch);
        opts.onProgress?.(
          0.1 + (cur / Math.max(1, total)) * 0.55,
          `جاري ترجمة نصوص PDF محلياً (${cur} من ${total})...`
        );
      });
      if (res.cancelled || opts.isCancelled?.()) {
        return {
          outputBytes: new Uint8Array(0),
          mimeType: "application/pdf",
          outputFilename: opts.filename,
          previewHtml: null,
          previewText: null,
          originalPreviewHtml: null,
          originalPreviewText: null,
          translatedSegments: 0,
          warnings: [],
          cancelled: true,
        };
      }
      for (let j = 0; j < slice.length; j++) {
        translations.set(slice[j], res.translations[j] || slice[j]);
      }
      done += slice.length;
    }

    // Reconstruct page-by-page using moderate scale for 32-bit ARM low-RAM safety
    const outPdf = await PDFDocument.create();
    const renderScale = numPages > 12 ? 1.25 : 1.5;
    const origPreviewSections: string[] = [];
    const transPreviewSections: string[] = [];
    const maxPreviewPages = Math.min(numPages, 12);

    for (let p = 1; p <= numPages; p++) {
      if (opts.isCancelled?.()) {
        return {
          outputBytes: new Uint8Array(0),
          mimeType: "application/pdf",
          outputFilename: opts.filename,
          previewHtml: null,
          previewText: null,
          originalPreviewHtml: null,
          originalPreviewText: null,
          translatedSegments: 0,
          warnings: [],
          cancelled: true,
        };
      }

      opts.onProgress?.(
        0.65 + (p / numPages) * 0.3,
        `جاري إعادة بناء صفحة PDF ${p} من ${numPages}...`
      );

      const page = await pdf.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: renderScale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        page.cleanup();
        throw new Error("تعذر إنشاء سطح الرسم لإعادة بناء ملف PDF على هذا الجهاز.");
      }

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      if (p <= maxPreviewPages) {
        origPreviewSections.push(
          `<div class="pdf-page"><p class="page-label">صفحة ${p} من ${numPages}</p><img class="pdf-img" src="${canvas.toDataURL("image/jpeg", 0.65)}" alt="Original ${p}" /></div>`
        );
      }

      if (usedOcr) {
        const ocrLines = perPageOcrLines[p - 1] || [];
        for (const l of ocrLines) {
          const clean = l.text.trim();
          const translated = translations.get(clean);
          if (!translated || translated.trim() === clean) continue;
          const ratio = renderScale / l.scale;
          const left = l.x0 * ratio;
          const top = l.y0 * ratio;
          const boxW = Math.max(18, (l.x1 - l.x0) * ratio);
          const boxH = Math.max(12, (l.y1 - l.y0) * ratio);

          const bg = sampleBackgroundColor(ctx, left, top, boxW, boxH, canvas.width, canvas.height);
          const fg = getContrastingTextColor(bg);
          ctx.fillStyle = bg;
          ctx.fillRect(left - 2, top - 2, boxW + 4, boxH + 4);

          const displayStr = opts.bilingual ? `${clean} / ${translated}` : translated;
          drawFittedTextInBox(
            ctx,
            displayStr,
            left,
            top,
            opts.bilingual ? Math.min(canvas.width - left - 8, boxW * 1.35) : boxW,
            boxH,
            Math.max(10, boxH * 0.72),
            opts.targetRtl,
            fg
          );
        }
      } else {
        const blocks = perPageBlocks[p - 1] || [];
        for (const b of blocks) {
          const clean = b.text.trim();
          const translated = translations.get(clean);
          if (!translated || translated.trim() === clean) continue;

          const [a, bCoeff, cCoeff, dCoeff, eCoeff, fCoeff] = viewport.transform;
          const px1 = a * b.x + cCoeff * (b.y - b.height * 0.25) + eCoeff;
          const py1 = bCoeff * b.x + dCoeff * (b.y - b.height * 0.25) + fCoeff;
          const px2 = a * (b.x + b.width) + cCoeff * (b.y + b.height * 0.95) + eCoeff;
          const py2 = bCoeff * (b.x + b.width) + dCoeff * (b.y + b.height * 0.95) + fCoeff;
          const left = Math.min(px1, px2);
          const top = Math.min(py1, py2);
          const boxW = Math.max(14, Math.abs(px2 - px1));
          const boxH = Math.max(10, Math.abs(py2 - py1));

          const bg = sampleBackgroundColor(ctx, left, top, boxW, boxH, canvas.width, canvas.height);
          const fg = getContrastingTextColor(bg);

          ctx.fillStyle = bg;
          ctx.fillRect(left - 2, top - 2, boxW + 4, boxH + 4);

          const displayStr = opts.bilingual ? `${clean} / ${translated}` : translated;
          drawFittedTextInBox(
            ctx,
            displayStr,
            left,
            top,
            opts.bilingual ? Math.min(canvas.width - left - 8, boxW * 1.35) : boxW,
            boxH,
            b.fontSize * renderScale,
            opts.targetRtl,
            fg
          );
        }
      }

      if (p <= maxPreviewPages) {
        transPreviewSections.push(
          `<div class="pdf-page"><p class="page-label">صفحة ${p} من ${numPages}</p><img class="pdf-img" src="${canvas.toDataURL("image/jpeg", 0.72)}" alt="Translated ${p}" /></div>`
        );
      }

      const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.86);
      const jpegBytes = Uint8Array.from(window.atob(jpegDataUrl.split(",")[1]), (c) =>
        c.charCodeAt(0)
      );
      const embedded = await outPdf.embedJpg(jpegBytes);
      const outPage = outPdf.addPage([baseViewport.width, baseViewport.height]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: baseViewport.width,
        height: baseViewport.height,
      });

      // Immediately release canvas memory for low-RAM 32-bit devices
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }

    if (usedOcr) {
      warnings.unshift(
        "تم استخراج النص من هذا الملف المصوّر باستخدام OCR محلي دون إنترنت ثم ترجمته وإعادة رسمه داخل الصفحات."
      );
    } else {
      warnings.push(
        "تم الحفاظ على تخطيط الصفحات والألوان عبر إعادة رسم النصوص المترجمة داخل الصفحات محلياً (النص داخل ملف PDF الناتج مصوّر وغير قابل للتحديد)."
      );
    }
    if (numPages > maxPreviewPages) {
      transPreviewSections.push(
        `<div class="pdf-page"><p class="page-label">تم تضمين جميع الصفحات (${numPages}) في الملف المحفوظ. تعرض المعاينة أول ${maxPreviewPages} صفحات فقط لتوفير الذاكرة.</p></div>`
      );
    }

    const outputBytes = await outPdf.save();
    opts.onProgress?.(1, "اكتملت ترجمة PDF محلياً");

    return {
      outputBytes,
      mimeType: "application/pdf",
      outputFilename: buildOutputPdfName(opts.filename, opts.targetLang, opts.bilingual),
      previewHtml: wrapPdfPreviewHtml(opts.filename, transPreviewSections, opts.targetRtl),
      previewText: null,
      originalPreviewHtml: wrapPdfPreviewHtml(opts.filename, origPreviewSections, false),
      originalPreviewText: null,
      translatedSegments: translations.size,
      warnings,
      cancelled: false,
    };
  } finally {
    await loadingTask.destroy();
  }
}
