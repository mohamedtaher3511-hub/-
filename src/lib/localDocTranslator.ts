import JSZip from "jszip";
import { DOMParser as XmlDomParser, XMLSerializer as XmlSerializer } from "@xmldom/xmldom";

export const LOCAL_DOC_BATCH_SIZE = 16;

export type LocalTranslateBatchFn = (
  texts: string[],
  onBatchProgress?: (completedInBatch: number, totalInBatch: number) => void
) => Promise<{ translations: string[]; cancelled: boolean }>;

export interface LocalDocTranslationOptions {
  data: Uint8Array;
  filename: string;
  sourceLang: string;
  targetLang: string;
  targetRtl: boolean;
  bilingual: boolean;
  translateBatch: LocalTranslateBatchFn;
  onProgress?: (fraction: number, stageText: string) => void;
  isCancelled?: () => boolean;
}

export interface LocalDocTranslationResult {
  outputBytes: Uint8Array;
  mimeType: string;
  outputFilename: string;
  previewHtml: string | null;
  previewText: string | null;
  originalPreviewHtml: string | null;
  originalPreviewText: string | null;
  translatedSegments: number;
  warnings: string[];
  cancelled: boolean;
}

function getExt(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx).toLowerCase() : "";
}

function buildOutputName(filename: string, targetLang: string, bilingual: boolean): string {
  const idx = filename.lastIndexOf(".");
  const stem = idx > 0 ? filename.slice(0, idx) : filename;
  const ext = idx > 0 ? filename.slice(idx) : "";
  const safeStem = stem.replace(/[\\/:*?"<>|]/g, "_").trim() || "document";
  return `${safeStem}_translated_${targetLang}${bilingual ? "_bilingual" : ""}${ext}`;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shouldSkipTranslation(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  // Pure numbers, currency symbols, punctuation, or whitespace
  if (!/\p{L}/u.test(trimmed)) return true;
  // Pure URL or email
  if (/^(https?:\/\/|www\.|\S+@\S+\.\S+)$/i.test(trimmed)) return true;
  return false;
}

async function translateUniqueStrings(
  items: string[],
  opts: LocalDocTranslationOptions
): Promise<{ map: Map<string, string>; cancelled: boolean }> {
  const map = new Map<string, string>();
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (shouldSkipTranslation(item)) {
      map.set(item, item);
      continue;
    }
    const key = item.trim();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(key);
    }
  }

  if (unique.length === 0) {
    return { map, cancelled: false };
  }

  const total = unique.length;
  let completed = 0;

  for (let i = 0; i < total; i += LOCAL_DOC_BATCH_SIZE) {
    if (opts.isCancelled?.()) {
      return { map, cancelled: true };
    }
    const slice = unique.slice(i, i + LOCAL_DOC_BATCH_SIZE);
    opts.onProgress?.(
      0.1 + (completed / total) * 0.78,
      `جاري الترجمة محلياً (${Math.min(completed + 1, total)} من ${total})...`
    );

    const res = await opts.translateBatch(slice, (doneInBatch) => {
      const overall = Math.min(total, completed + doneInBatch);
      opts.onProgress?.(
        0.1 + (overall / total) * 0.78,
        `جاري الترجمة محلياً (${overall} من ${total})...`
      );
    });

    if (res.cancelled || opts.isCancelled?.()) {
      return { map, cancelled: true };
    }

    for (let j = 0; j < slice.length; j++) {
      const original = slice[j];
      const translated = res.translations[j];
      map.set(original, typeof translated === "string" && translated.length > 0 ? translated : original);
    }
    completed += slice.length;
  }

  // Re-attach original leading/trailing whitespace for raw strings
  for (const item of items) {
    if (map.has(item)) continue;
    const trimmed = item.trim();
    const tr = map.get(trimmed);
    if (tr !== undefined) {
      const leading = item.slice(0, item.indexOf(trimmed));
      const trailing = item.slice(item.indexOf(trimmed) + trimmed.length);
      map.set(item, `${leading}${tr}${trailing}`);
    } else {
      map.set(item, item);
    }
  }

  return { map, cancelled: false };
}

function formatTextPair(original: string, translated: string, bilingual: boolean, sep = " — "): string {
  if (!bilingual || !translated.trim() || original.trim() === translated.trim()) {
    return translated;
  }
  return `${original}${sep}${translated}`;
}

function parseXmlSafe(xmlText: string): Document | null {
  try {
    const parser = new XmlDomParser({
      onError: () => {
        // Handled by null/element checks below
      },
    });
    const doc = parser.parseFromString(xmlText, "application/xml");
    if (!doc || !doc.documentElement) return null;
    if (doc.documentElement.nodeName === "parsererror") return null;
    return doc as unknown as Document;
  } catch {
    return null;
  }
}

function serializeXml(doc: Document): string {
  const serializer = new XmlSerializer();
  return serializer.serializeToString(doc as unknown as Parameters<XmlSerializer["serializeToString"]>[0]);
}

function getElementsByLocalName(root: Node, localName: string): Element[] {
  const result: Element[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 1) {
      const el = node as Element;
      const ln = el.localName || el.nodeName.split(":").pop();
      if (ln === localName) {
        result.push(el);
      }
    }
    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
    }
  };
  walk(root);
  return result;
}

function getDirectChildElementsByLocalName(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  const children = parent.childNodes;
  if (!children) return result;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.nodeType === 1) {
      const el = child as Element;
      const ln = el.localName || el.nodeName.split(":").pop();
      if (ln === localName) result.push(el);
    }
  }
  return result;
}

function ensureChildElement(doc: Document, parent: Element, qualifiedName: string, nsUri?: string): Element {
  const local = qualifiedName.split(":").pop() || qualifiedName;
  const existing = getDirectChildElementsByLocalName(parent, local)[0];
  if (existing) return existing;
  const created = nsUri ? doc.createElementNS(nsUri, qualifiedName) : doc.createElement(qualifiedName);
  parent.insertBefore(created, parent.firstChild);
  return created;
}

function utf8Decode(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function utf8Encode(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function quoteCsvCell(cell: string, delimiter: string): string {
  if (cell.includes('"') || cell.includes(delimiter) || cell.includes("\n") || cell.includes("\r")) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}

function detectCsvDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const commas = (firstLine.match(/,/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;
  if (tabs > commas && tabs > semis) return "\t";
  if (semis > commas) return ";";
  return ",";
}

function wrapPreviewPage(title: string, bodyHtml: string, rtl: boolean): string {
  const dir = rtl ? "rtl" : "ltr";
  const align = rtl ? "right" : "left";
  return `<!DOCTYPE html>
<html lang="${rtl ? "ar" : "en"}" dir="${dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Tahoma, Arial, sans-serif; margin: 0; padding: 16px; background: #F8FBF9; color: #16241B; direction: ${dir}; text-align: ${align}; line-height: 1.6; }
  .sheet, .slide, .page { background: #fff; border: 1px solid #D6E4DA; border-radius: 12px; padding: 16px 18px; margin-bottom: 14px; }
  .meta { font-size: 12px; font-weight: 700; color: #2B7A56; margin: 0 0 10px 0; }
  p { margin: 0 0 8px 0; white-space: pre-wrap; word-break: break-word; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 13px; }
  th, td { border: 1px solid #D6E4DA; padding: 6px 8px; vertical-align: top; text-align: ${align}; }
  th { background: #E8F3EC; font-weight: 600; }
  .bilingual-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; align-items: start; }
  .col-orig { direction: ltr; text-align: left; color: #4B5B51; border-right: 1px solid #E2EDE5; padding-right: 10px; }
  .col-trans { direction: ${dir}; text-align: ${align}; }
  @media (max-width: 520px) { .bilingual-grid { grid-template-columns: 1fr; } .col-orig { border-right: 0; border-bottom: 1px solid #E2EDE5; padding-right: 0; padding-bottom: 8px; } }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

function buildHtmlPreviewFromCsv(text: string, title: string, rtl: boolean): string {
  const delimiter = detectCsvDelimiter(text);
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  const rows = lines.slice(0, 120).map((line) => parseCsvLine(line, delimiter));
  const tableRows = rows
    .map((cells, rIdx) => {
      const tag = rIdx === 0 ? "th" : "td";
      return `<tr>${cells.map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join("")}</tr>`;
    })
    .join("");
  return wrapPreviewPage(title, `<div class="sheet"><table>${tableRows}</table></div>`, rtl);
}

async function translatePlainText(
  opts: LocalDocTranslationOptions,
  ext: string
): Promise<LocalDocTranslationResult> {
  const original = utf8Decode(opts.data);
  const lineEnding = original.includes("\r\n") ? "\r\n" : "\n";
  const lines = original.split(/\r?\n/);

  if (ext === ".csv") {
    const delimiter = detectCsvDelimiter(original);
    const parsedRows = lines.map((line) => (line === "" ? null : parseCsvLine(line, delimiter)));
    const allCells: string[] = [];
    for (const row of parsedRows) {
      if (!row) continue;
      for (const cell of row) allCells.push(cell);
    }

    const { map, cancelled } = await translateUniqueStrings(allCells, opts);
    if (cancelled) {
      return emptyCancelledResult(opts.filename, ext);
    }

    const outLines = parsedRows.map((row) => {
      if (!row) return "";
      return row
        .map((cell) => {
          const tr = map.get(cell) ?? cell;
          const val = formatTextPair(cell, tr, opts.bilingual, " / ");
          return quoteCsvCell(val, delimiter);
        })
        .join(delimiter);
    });
    const outText = outLines.join(lineEnding);
    return {
      outputBytes: utf8Encode(outText),
      mimeType: "text/csv",
      outputFilename: buildOutputName(opts.filename, opts.targetLang, opts.bilingual),
      previewHtml: buildHtmlPreviewFromCsv(outText, opts.filename, opts.targetRtl),
      previewText: null,
      originalPreviewHtml: buildHtmlPreviewFromCsv(original, opts.filename, false),
      originalPreviewText: null,
      translatedSegments: map.size,
      warnings: [],
      cancelled: false,
    };
  }

  // .txt and .md (preserve Markdown prefixes like headings, bullets, blockquotes)
  const parts = lines.map((line) => {
    if (ext === ".md") {
      const m = line.match(/^(\s*(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s+))(.*)$/);
      if (m) return { prefix: m[1], body: m[2] };
      if (/^\s*(```|---|\*\*\*)\s*$/.test(line)) return { prefix: line, body: "" };
    }
    return { prefix: "", body: line };
  });

  const bodies = parts.map((p) => p.body);
  const { map, cancelled } = await translateUniqueStrings(bodies, opts);
  if (cancelled) {
    return emptyCancelledResult(opts.filename, ext);
  }

  const outText = parts
    .map((p) => {
      if (!p.body.trim()) return p.prefix + p.body;
      const tr = map.get(p.body) ?? p.body;
      if (opts.bilingual && tr.trim() !== p.body.trim()) {
        return `${p.prefix}${p.body}${lineEnding}${p.prefix}${tr}`;
      }
      return `${p.prefix}${tr}`;
    })
    .join(lineEnding);

  return {
    outputBytes: utf8Encode(outText),
    mimeType: ext === ".md" ? "text/markdown" : "text/plain",
    outputFilename: buildOutputName(opts.filename, opts.targetLang, opts.bilingual),
    previewHtml: null,
    previewText: outText,
    originalPreviewHtml: null,
    originalPreviewText: original,
    translatedSegments: map.size,
    warnings: [],
    cancelled: false,
  };
}

function sanitizeHtmlForPreview(html: string): string {
  // Remove scripts and inline event handlers defensively (in addition to iframe sandbox="")
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
    .replace(/\sjavascript:/gi, " ");
}

async function translateHtmlDocument(opts: LocalDocTranslationOptions): Promise<LocalDocTranslationResult> {
  const original = utf8Decode(opts.data);
  const parser = new XmlDomParser({ onError: () => {} });
  // Use browser DOMParser for HTML when available for faithful HTML5 parsing
  const isBrowserHtml = typeof globalThis.DOMParser !== "undefined";
  const doc: Document = isBrowserHtml
    ? new globalThis.DOMParser().parseFromString(original, "text/html")
    : (parser.parseFromString(original, "text/html") as unknown as Document);

  if (!doc || !doc.documentElement) {
    throw new Error("ملف HTML غير صالح أو تالف.");
  }

  const skipTags = new Set(["script", "style", "noscript", "svg", "code", "pre"]);
  const textNodes: Text[] = [];
  const collect = (node: Node) => {
    if (node.nodeType === 1) {
      const tag = ((node as Element).tagName || "").toLowerCase();
      if (skipTags.has(tag)) return;
    }
    if (node.nodeType === 3) {
      const val = node.nodeValue || "";
      if (!shouldSkipTranslation(val)) {
        textNodes.push(node as Text);
      }
      return;
    }
    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      collect(children[i]);
    }
  };
  collect(doc.documentElement);

  const rawStrings = textNodes.map((n) => n.nodeValue || "");
  const { map, cancelled } = await translateUniqueStrings(rawStrings, opts);
  if (cancelled) {
    return emptyCancelledResult(opts.filename, ".html");
  }

  for (const node of textNodes) {
    const raw = node.nodeValue || "";
    const tr = map.get(raw) ?? raw;
    node.nodeValue = formatTextPair(raw, tr, opts.bilingual, " / ");
  }

  doc.documentElement.setAttribute("dir", opts.targetRtl ? "rtl" : "ltr");
  doc.documentElement.setAttribute("lang", opts.targetLang);

  const outHtml = isBrowserHtml
    ? `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`
    : serializeXml(doc);

  return {
    outputBytes: utf8Encode(outHtml),
    mimeType: "text/html",
    outputFilename: buildOutputName(opts.filename, opts.targetLang, opts.bilingual),
    previewHtml: sanitizeHtmlForPreview(outHtml),
    previewText: null,
    originalPreviewHtml: sanitizeHtmlForPreview(original),
    originalPreviewText: null,
    translatedSegments: textNodes.length,
    warnings: [],
    cancelled: false,
  };
}

function buildDocxPreviewFromZip(zip: JSZip, title: string, rtl: boolean): Promise<string> {
  return (async () => {
    const docEntry = zip.file("word/document.xml");
    if (!docEntry) return wrapPreviewPage(title, "<p>لا يوجد محتوى نصي للعرض.</p>", rtl);
    const xml = await docEntry.async("string");
    const doc = parseXmlSafe(xml);
    if (!doc) return wrapPreviewPage(title, "<p>تعذر قراءة محتوى المستند.</p>", rtl);

    const bodies = getElementsByLocalName(doc.documentElement, "body");
    const bodyEl = bodies[0] || doc.documentElement;
    const chunks: string[] = [];

    const renderParagraph = (pEl: Element): string => {
      const texts = getElementsByLocalName(pEl, "t").map((t) => t.textContent || "");
      const joined = texts.join("").trim();
      return joined ? `<p>${escapeHtml(joined)}</p>` : "";
    };

    const children = bodyEl.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const ln = el.localName || el.nodeName.split(":").pop();
      if (ln === "p") {
        const html = renderParagraph(el);
        if (html) chunks.push(html);
      } else if (ln === "tbl") {
        const rows = getDirectChildElementsByLocalName(el, "tr");
        const rowHtml = rows
          .map((row) => {
            const cells = getDirectChildElementsByLocalName(row, "tc");
            return `<tr>${cells
              .map((cell) => {
                const ps = getElementsByLocalName(cell, "p").map(renderParagraph).join("");
                return `<td>${ps || "&nbsp;"}</td>`;
              })
              .join("")}</tr>`;
          })
          .join("");
        if (rowHtml) chunks.push(`<table>${rowHtml}</table>`);
      }
    }

    return wrapPreviewPage(
      title,
      `<div class="page">${chunks.length ? chunks.join("\n") : "<p>مستند بدون نص ظاهر.</p>"}</div>`,
      rtl
    );
  })();
}

async function translateDocx(opts: LocalDocTranslationOptions): Promise<LocalDocTranslationResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(opts.data);
  } catch {
    throw new Error("ملف Word (.docx) تالف أو غير صالح.");
  }

  const origZipCopy = await JSZip.loadAsync(opts.data);
  const originalPreviewHtml = await buildDocxPreviewFromZip(origZipCopy, opts.filename, false);

  const xmlPaths = Object.keys(zip.files).filter((p) =>
    /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments|charts\/chart\d*|diagrams\/data\d*)\.xml$/i.test(p)
  );

  if (!xmlPaths.some((p) => p.toLowerCase() === "word/document.xml")) {
    throw new Error("ملف Word (.docx) لا يحتوي على word/document.xml.");
  }

  const parsedDocs: Array<{ path: string; doc: Document; textEls: Element[] }> = [];
  const allTexts: string[] = [];
  const warnings: string[] = [];

  for (const path of xmlPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const xmlStr = await file.async("string");
    const doc = parseXmlSafe(xmlStr);
    if (!doc) {
      warnings.push(`تم تخطي جزء XML غير قابل للتحليل: ${path}`);
      continue;
    }
    const textEls = getElementsByLocalName(doc.documentElement, "t");
    for (const el of textEls) {
      const txt = el.textContent || "";
      if (!shouldSkipTranslation(txt)) {
        allTexts.push(txt);
      }
    }
    parsedDocs.push({ path, doc, textEls });
  }

  if (opts.bilingual && zip.file("word/media/")) {
    warnings.push("قد لا يظهر التنسيق الثنائي بنفس التخطيط الأصلي بجوار الصور المضمّنة.");
  }

  const { map, cancelled } = await translateUniqueStrings(allTexts, opts);
  if (cancelled) {
    return emptyCancelledResult(opts.filename, ".docx");
  }

  let translatedCount = 0;
  const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

  for (const { path, doc, textEls } of parsedDocs) {
    for (const el of textEls) {
      const raw = el.textContent || "";
      if (shouldSkipTranslation(raw)) continue;
      const tr = map.get(raw) ?? raw;
      const next = formatTextPair(raw, tr, opts.bilingual, " / ");
      el.textContent = next;
      el.setAttribute("xml:space", "preserve");
      translatedCount++;
    }

    if (opts.targetRtl && /^word\/(document|header|footer|footnote|endnote)/i.test(path)) {
      const paragraphs = getElementsByLocalName(doc.documentElement, "p");
      for (const p of paragraphs) {
        const pPr = ensureChildElement(doc, p, "w:pPr", W_NS);
        ensureChildElement(doc, pPr, "w:bidi", W_NS);
        const existingJc = getDirectChildElementsByLocalName(pPr, "jc")[0];
        if (!existingJc) {
          const jc = doc.createElementNS(W_NS, "w:jc");
          jc.setAttributeNS(W_NS, "w:val", "right");
          pPr.appendChild(jc);
        } else if ((existingJc.getAttribute("w:val") || "").toLowerCase() === "left") {
          existingJc.setAttribute("w:val", "right");
        }
      }
      const runs = getElementsByLocalName(doc.documentElement, "r");
      for (const r of runs) {
        const rPr = ensureChildElement(doc, r, "w:rPr", W_NS);
        ensureChildElement(doc, rPr, "w:rtl", W_NS);
      }
    }

    zip.file(path, serializeXml(doc));
  }

  opts.onProgress?.(0.92, "جاري إعادة بناء ملف Word...");
  const outputBytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const previewZip = await JSZip.loadAsync(outputBytes);
  const previewHtml = await buildDocxPreviewFromZip(previewZip, opts.filename, opts.targetRtl);

  return {
    outputBytes,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    outputFilename: buildOutputName(opts.filename, opts.targetLang, opts.bilingual),
    previewHtml,
    previewText: null,
    originalPreviewHtml,
    originalPreviewText: null,
    translatedSegments: translatedCount,
    warnings,
    cancelled: false,
  };
}

async function buildPptxPreviewFromZip(zip: JSZip, title: string, rtl: boolean): Promise<string> {
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)/i)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)/i)?.[1] || 0);
      return na - nb;
    });

  const sections: string[] = [];
  for (let i = 0; i < slidePaths.length; i++) {
    const file = zip.file(slidePaths[i]);
    if (!file) continue;
    const xml = await file.async("string");
    const doc = parseXmlSafe(xml);
    if (!doc) continue;
    const paragraphs = getElementsByLocalName(doc.documentElement, "p")
      .map((p) =>
        getElementsByLocalName(p, "t")
          .map((t) => t.textContent || "")
          .join("")
          .trim()
      )
      .filter(Boolean);
    sections.push(
      `<div class="slide"><p class="meta">شريحة ${i + 1}</p>${
        paragraphs.length
          ? paragraphs.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")
          : "<p>(بدون نص)</p>"
      }</div>`
    );
  }

  return wrapPreviewPage(
    title,
    sections.length ? sections.join("\n") : '<div class="slide"><p>لا توجد شرائح للعرض.</p></div>',
    rtl
  );
}

async function translatePptx(opts: LocalDocTranslationOptions): Promise<LocalDocTranslationResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(opts.data);
  } catch {
    throw new Error("ملف PowerPoint (.pptx) تالف أو غير صالح.");
  }

  const origCopy = await JSZip.loadAsync(opts.data);
  const originalPreviewHtml = await buildPptxPreviewFromZip(origCopy, opts.filename, false);

  const xmlPaths = Object.keys(zip.files).filter((p) =>
    /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+|charts\/chart\d*)\.xml$/i.test(p)
  );
  if (xmlPaths.length === 0) {
    throw new Error("ملف PowerPoint (.pptx) لا يحتوي على شرائح صالحة.");
  }

  const parsedDocs: Array<{ path: string; doc: Document; textEls: Element[] }> = [];
  const allTexts: string[] = [];

  for (const path of xmlPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const doc = parseXmlSafe(await file.async("string"));
    if (!doc) continue;
    const textEls = getElementsByLocalName(doc.documentElement, "t");
    for (const el of textEls) {
      const txt = el.textContent || "";
      if (!shouldSkipTranslation(txt)) allTexts.push(txt);
    }
    parsedDocs.push({ path, doc, textEls });
  }

  const { map, cancelled } = await translateUniqueStrings(allTexts, opts);
  if (cancelled) return emptyCancelledResult(opts.filename, ".pptx");

  let translatedCount = 0;
  const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";

  for (const { path, doc, textEls } of parsedDocs) {
    for (const el of textEls) {
      const raw = el.textContent || "";
      if (shouldSkipTranslation(raw)) continue;
      const tr = map.get(raw) ?? raw;
      el.textContent = formatTextPair(raw, tr, opts.bilingual, " / ");
      translatedCount++;
    }
    if (opts.targetRtl && /slides\/slide\d+\.xml$/i.test(path)) {
      const paragraphs = getElementsByLocalName(doc.documentElement, "p");
      for (const p of paragraphs) {
        const pPr = ensureChildElement(doc, p, "a:pPr", A_NS);
        pPr.setAttribute("rtl", "1");
        if (!pPr.getAttribute("algn") || pPr.getAttribute("algn") === "l") {
          pPr.setAttribute("algn", "r");
        }
      }
    }
    zip.file(path, serializeXml(doc));
  }

  opts.onProgress?.(0.92, "جاري إعادة بناء عرض PowerPoint...");
  const outputBytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const previewZip = await JSZip.loadAsync(outputBytes);
  const previewHtml = await buildPptxPreviewFromZip(previewZip, opts.filename, opts.targetRtl);

  return {
    outputBytes,
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    outputFilename: buildOutputName(opts.filename, opts.targetLang, opts.bilingual),
    previewHtml,
    previewText: null,
    originalPreviewHtml,
    originalPreviewText: null,
    translatedSegments: translatedCount,
    warnings: [],
    cancelled: false,
  };
}

async function buildXlsxPreviewFromZip(zip: JSZip, title: string, rtl: boolean): Promise<string> {
  const sharedStrings: string[] = [];
  const ssFile = zip.file("xl/sharedStrings.xml");
  if (ssFile) {
    const ssDoc = parseXmlSafe(await ssFile.async("string"));
    if (ssDoc) {
      for (const si of getElementsByLocalName(ssDoc.documentElement, "si")) {
        const text = getElementsByLocalName(si, "t")
          .map((t) => t.textContent || "")
          .join("");
        sharedStrings.push(text);
      }
    }
  }

  const sheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort();

  const sections: string[] = [];
  for (let i = 0; i < sheetPaths.length; i++) {
    const file = zip.file(sheetPaths[i]);
    if (!file) continue;
    const doc = parseXmlSafe(await file.async("string"));
    if (!doc) continue;
    const rows = getElementsByLocalName(doc.documentElement, "row").slice(0, 120);
    const trHtml = rows
      .map((row) => {
        const cells = getElementsByLocalName(row, "c");
        return `<tr>${cells
          .map((c) => {
            const type = c.getAttribute("t") || "";
            const vEl = getDirectChildElementsByLocalName(c, "v")[0];
            let val = "";
            if (type === "s" && vEl?.textContent) {
              val = sharedStrings[Number(vEl.textContent)] ?? "";
            } else if (type === "inlineStr") {
              val = getElementsByLocalName(c, "t")
                .map((t) => t.textContent || "")
                .join("");
            } else if (vEl?.textContent) {
              val = vEl.textContent;
            }
            return `<td>${escapeHtml(val)}</td>`;
          })
          .join("")}</tr>`;
      })
      .join("");
    sections.push(`<div class="sheet"><p class="meta">ورقة ${i + 1}</p><table>${trHtml}</table></div>`);
  }

  return wrapPreviewPage(
    title,
    sections.length ? sections.join("\n") : '<div class="sheet"><p>لا توجد جداول للعرض.</p></div>',
    rtl
  );
}

async function translateXlsx(opts: LocalDocTranslationOptions): Promise<LocalDocTranslationResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(opts.data);
  } catch {
    throw new Error("ملف Excel (.xlsx) تالف أو غير صالح.");
  }

  const origCopy = await JSZip.loadAsync(opts.data);
  const originalPreviewHtml = await buildXlsxPreviewFromZip(origCopy, opts.filename, false);

  const xmlPaths = Object.keys(zip.files).filter(
    (p) =>
      /^xl\/sharedStrings\.xml$/i.test(p) ||
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(p) ||
      /^xl\/charts\/chart\d*\.xml$/i.test(p)
  );

  if (!xmlPaths.some((p) => /worksheets\/sheet\d+\.xml$/i.test(p))) {
    throw new Error("ملف Excel (.xlsx) لا يحتوي على أوراق عمل صالحة.");
  }

  const parsedDocs: Array<{ path: string; doc: Document; textEls: Element[] }> = [];
  const allTexts: string[] = [];

  for (const path of xmlPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const doc = parseXmlSafe(await file.async("string"));
    if (!doc) continue;
    const textEls = /worksheets\/sheet/i.test(path)
      ? getElementsByLocalName(doc.documentElement, "is").flatMap((isEl) =>
          getElementsByLocalName(isEl, "t")
        )
      : getElementsByLocalName(doc.documentElement, "t");
    for (const el of textEls) {
      const txt = el.textContent || "";
      if (!shouldSkipTranslation(txt)) allTexts.push(txt);
    }
    parsedDocs.push({ path, doc, textEls });
  }

  const { map, cancelled } = await translateUniqueStrings(allTexts, opts);
  if (cancelled) return emptyCancelledResult(opts.filename, ".xlsx");

  let translatedCount = 0;
  for (const { path, doc, textEls } of parsedDocs) {
    for (const el of textEls) {
      const raw = el.textContent || "";
      if (shouldSkipTranslation(raw)) continue;
      const tr = map.get(raw) ?? raw;
      el.textContent = formatTextPair(raw, tr, opts.bilingual, " / ");
      translatedCount++;
    }
    if (opts.targetRtl && /worksheets\/sheet\d+\.xml$/i.test(path)) {
      const sheetViews = getElementsByLocalName(doc.documentElement, "sheetView");
      for (const sv of sheetViews) {
        sv.setAttribute("rightToLeft", "1");
      }
    }
    zip.file(path, serializeXml(doc));
  }

  opts.onProgress?.(0.92, "جاري إعادة بناء ملف Excel...");
  const outputBytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const previewZip = await JSZip.loadAsync(outputBytes);
  const previewHtml = await buildXlsxPreviewFromZip(previewZip, opts.filename, opts.targetRtl);

  return {
    outputBytes,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    outputFilename: buildOutputName(opts.filename, opts.targetLang, opts.bilingual),
    previewHtml,
    previewText: null,
    originalPreviewHtml,
    originalPreviewText: null,
    translatedSegments: translatedCount,
    warnings: [],
    cancelled: false,
  };
}

function emptyCancelledResult(filename: string, ext: string): LocalDocTranslationResult {
  return {
    outputBytes: new Uint8Array(0),
    mimeType: "application/octet-stream",
    outputFilename: filename,
    previewHtml: null,
    previewText: null,
    originalPreviewHtml: null,
    originalPreviewText: null,
    translatedSegments: 0,
    warnings: [],
    cancelled: true,
  };
}

export async function buildLocalOriginalPreviewHtml(file: File): Promise<string | null> {
  const ext = getExt(file.name);
  if (ext === ".html" || ext === ".htm") {
    return sanitizeHtmlForPreview(await file.text());
  }
  if (ext === ".csv") {
    return buildHtmlPreviewFromCsv(await file.text(), file.name, false);
  }
  if (ext === ".docx") {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    return buildDocxPreviewFromZip(zip, file.name, false);
  }
  if (ext === ".pptx") {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    return buildPptxPreviewFromZip(zip, file.name, false);
  }
  if (ext === ".xlsx") {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    return buildXlsxPreviewFromZip(zip, file.name, false);
  }
  return null;
}

export async function translateLocalDocument(
  opts: LocalDocTranslationOptions
): Promise<LocalDocTranslationResult> {
  const ext = getExt(opts.filename);
  opts.onProgress?.(0.04, "جاري تحليل المستند محلياً...");

  if (ext === ".txt" || ext === ".md" || ext === ".csv") {
    return translatePlainText(opts, ext);
  }
  if (ext === ".html" || ext === ".htm") {
    return translateHtmlDocument(opts);
  }
  if (ext === ".docx") {
    return translateDocx(opts);
  }
  if (ext === ".pptx") {
    return translatePptx(opts);
  }
  if (ext === ".xlsx") {
    return translateXlsx(opts);
  }

  throw new Error(`صيغة الملف (${ext || "غير معروفة"}) غير مدعومة في المحرك المحلي.`);
}
