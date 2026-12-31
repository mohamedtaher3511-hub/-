import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import type { Document as XmlDocument, Element as XmlElement } from "@xmldom/xmldom";
import JSZip from "jszip";
import { translateBatch } from "./translator.ts";

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const C_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";
const DGM_NS = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
const DC_NS = "http://purl.org/dc/elements/1.1/";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

type TextGroupTask = {
  fullTaggedText: string;
  applyTranslation: (translated: string) => void;
};

export type ProgressCallback = (fraction: number, label: string) => void;

function getDirectChildByTag(parent: XmlElement, localName: string): XmlElement | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === 1) {
      const el = child as XmlElement;
      if (el.localName === localName || el.tagName === localName) {
        return el;
      }
    }
  }
  return null;
}

function getDirectChildrenByTag(parent: XmlElement, localName: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === 1) {
      const el = child as XmlElement;
      if (el.localName === localName || el.tagName === localName) {
        out.push(el);
      }
    }
  }
  return out;
}

function getOrCreateFirstChild(
  doc: XmlDocument,
  parent: XmlElement,
  ns: string,
  qualifiedName: string,
  localName: string,
  insertFirst = true
): XmlElement {
  const existing = getDirectChildByTag(parent, localName);
  if (existing) return existing;
  const created = doc.createElementNS(ns, qualifiedName);
  if (insertFirst && parent.firstChild) {
    parent.insertBefore(created, parent.firstChild);
  } else {
    parent.appendChild(created);
  }
  return created;
}

function parseTaggedSegments(translated: string, groupCount: number): string[] | null {
  const result = new Array<string>(groupCount).fill("");
  let foundAny = false;
  for (let i = 0; i < groupCount; i++) {
    const re = new RegExp(`\\[\\[${i}\\]\\]([\\s\\S]*?)\\[\\[\\/${i}\\]\\]`);
    const match = translated.match(re);
    if (match) {
      result[i] = match[1];
      foundAny = true;
    }
  }
  if (!foundAny) return null;
  return result;
}

function setTextWithPreserve(tEl: XmlElement, text: string) {
  tEl.textContent = text;
  if (text.startsWith(" ") || text.endsWith(" ")) {
    tEl.setAttributeNS(XML_NS, "xml:space", "preserve");
  }
}

function collectDrawingParagraphTasks(
  doc: XmlDocument,
  serializer: XMLSerializer,
  tasks: TextGroupTask[],
  forceRtl = true
) {
  const paragraphs = doc.getElementsByTagNameNS(A_NS, "p");
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    if (forceRtl) {
      const pPr = getOrCreateFirstChild(doc, p, A_NS, "a:pPr", "pPr", true);
      pPr.setAttribute("rtl", "1");
      const algn = pPr.getAttribute("algn");
      if (!algn || algn === "l") {
        pPr.setAttribute("algn", "r");
      }
    }

    type RunGroup = { styleKey: string; tNodes: XmlElement[]; text: string };
    const groups: RunGroup[] = [];

    const runs = getDirectChildrenByTag(p, "r");
    for (const rEl of runs) {
      const tNodes = getDirectChildrenByTag(rEl, "t");
      if (tNodes.length === 0) continue;
      const rPr = getOrCreateFirstChild(doc, rEl, A_NS, "a:rPr", "rPr", true);
      if (forceRtl) {
        rPr.setAttribute("lang", "ar-SA");
      }
      const styleKey = serializer.serializeToString(rPr);
      const runText = tNodes.map((t) => t.textContent ?? "").join("");

      const last = groups[groups.length - 1];
      if (last && last.styleKey === styleKey) {
        last.tNodes.push(...tNodes);
        last.text += runText;
      } else {
        groups.push({ styleKey, tNodes: [...tNodes], text: runText });
      }
    }

    const fullText = groups.map((g) => g.text).join("");
    if (!fullText.trim()) continue;

    if (groups.length === 1) {
      const g = groups[0];
      tasks.push({
        fullTaggedText: g.text,
        applyTranslation: (translated: string) => {
          g.tNodes[0].textContent = translated;
          for (let k = 1; k < g.tNodes.length; k++) {
            g.tNodes[k].textContent = "";
          }
        },
      });
    } else {
      const tagged = groups.map((g, idx) => `[[${idx}]]${g.text}[[/${idx}]]`).join("");
      tasks.push({
        fullTaggedText: tagged,
        applyTranslation: (translated: string) => {
          const segments = parseTaggedSegments(translated, groups.length);
          if (segments) {
            for (let idx = 0; idx < groups.length; idx++) {
              const g = groups[idx];
              g.tNodes[0].textContent = segments[idx];
              for (let k = 1; k < g.tNodes.length; k++) {
                g.tNodes[k].textContent = "";
              }
            }
          } else {
            const clean = translated.replace(/\[\[\/?\d+\]\]/g, "");
            const dominant = groups.reduce((a, b) => (b.text.length > a.text.length ? b : a), groups[0]);
            for (const g of groups) {
              for (const t of g.tNodes) t.textContent = "";
            }
            dominant.tNodes[0].textContent = clean;
          }
        },
      });
    }
  }
}

function collectChartStringTasks(doc: XmlDocument, tasks: TextGroupTask[]) {
  // Translate string caches (<c:strCache>, <c:multiLvlStrCache>) and inline series titles (<c:tx><c:v>)
  // while leaving numeric data (<c:numCache>) untouched.
  const strCaches = [
    ...Array.from(doc.getElementsByTagNameNS(C_NS, "strCache")),
    ...Array.from(doc.getElementsByTagNameNS(C_NS, "multiLvlStrCache")),
  ];
  for (const cache of strCaches) {
    const vNodes = cache.getElementsByTagNameNS(C_NS, "v");
    for (let i = 0; i < vNodes.length; i++) {
      const v = vNodes[i];
      const txt = v.textContent ?? "";
      if (txt.trim() && /\p{L}/u.test(txt)) {
        tasks.push({
          fullTaggedText: txt,
          applyTranslation: (translated) => {
            v.textContent = translated;
          },
        });
      }
    }
  }

  const txNodes = doc.getElementsByTagNameNS(C_NS, "tx");
  for (let i = 0; i < txNodes.length; i++) {
    const directV = getDirectChildByTag(txNodes[i], "v");
    if (directV) {
      const txt = directV.textContent ?? "";
      if (txt.trim() && /\p{L}/u.test(txt)) {
        tasks.push({
          fullTaggedText: txt,
          applyTranslation: (translated) => {
            directV.textContent = translated;
          },
        });
      }
    }
  }
}

function collectDiagramAndThemeTasks(
  doc: XmlDocument,
  serializer: XMLSerializer,
  tasks: TextGroupTask[]
) {
  collectDrawingParagraphTasks(doc, serializer, tasks, true);
  // Translate SmartArt diagram <dgm:t> text elements
  const dgmTNodes = doc.getElementsByTagNameNS(DGM_NS, "t");
  for (let i = 0; i < dgmTNodes.length; i++) {
    const tEl = dgmTNodes[i];
    const txt = tEl.textContent ?? "";
    if (txt.trim() && /\p{L}/u.test(txt)) {
      tasks.push({
        fullTaggedText: txt,
        applyTranslation: (translated) => {
          tEl.textContent = translated;
        },
      });
    }
  }
}

async function collectCoreMetadataTasks(
  zip: JSZip,
  parser: DOMParser,
  parsedDocs: Array<{ name: string; doc: XmlDocument }>,
  tasks: TextGroupTask[]
) {
  const coreFile = zip.file("docProps/core.xml");
  if (!coreFile) return;
  const doc = parser.parseFromString(await coreFile.async("string"), "application/xml");
  parsedDocs.push({ name: "docProps/core.xml", doc });
  for (const tag of ["title", "subject", "description"]) {
    const els = doc.getElementsByTagNameNS(DC_NS, tag);
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const txt = el.textContent ?? "";
      if (txt.trim() && /\p{L}/u.test(txt)) {
        tasks.push({
          fullTaggedText: txt,
          applyTranslation: (translated) => {
            el.textContent = translated;
          },
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 1. DOCX Translation (preserves colors, bold, italic, fonts, charts, diagrams)
// ---------------------------------------------------------------------------
export async function translateDocx(
  buffer: Buffer,
  onProgress?: ProgressCallback,
  bilingual = false
): Promise<Buffer> {
  onProgress?.(0.03, "جاري قراءة مستند Word...");
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  const textXmlFiles = Object.keys(zip.files).filter((name) =>
    /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/i.test(name)
  );
  const chartFiles = Object.keys(zip.files).filter((name) =>
    /^word\/charts\/chart\d+\.xml$/i.test(name)
  );
  const diagramFiles = Object.keys(zip.files).filter((name) =>
    /^word\/diagrams\/(data|drawing)\d+\.xml$/i.test(name)
  );

  // Capture original document.xml body blocks BEFORE mutation when bilingual mode is enabled
  let originalBodyBlockXmls: string[] = [];
  if (bilingual) {
    const docFile = zip.file("word/document.xml");
    if (docFile) {
      const origDoc = parser.parseFromString(await docFile.async("string"), "application/xml");
      const origBody = origDoc.getElementsByTagNameNS(W_NS, "body")[0];
      if (origBody) {
        for (let i = 0; i < origBody.childNodes.length; i++) {
          const n = origBody.childNodes[i];
          if (n.nodeType === 1) {
            const el = n as XmlElement;
            if (el.localName === "p" || el.localName === "tbl") {
              originalBodyBlockXmls.push(serializer.serializeToString(el));
            }
          }
        }
      }
    }
  }

  const parsedDocs: Array<{ name: string; doc: XmlDocument }> = [];
  const tasks: TextGroupTask[] = [];

  for (const name of textXmlFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const xmlStr = await file.async("string");
    const doc = parser.parseFromString(xmlStr, "application/xml");
    parsedDocs.push({ name, doc });

    // Enable RTL section property on document
    const sectPrs = doc.getElementsByTagNameNS(W_NS, "sectPr");
    for (let i = 0; i < sectPrs.length; i++) {
      if (!getDirectChildByTag(sectPrs[i], "bidi")) {
        sectPrs[i].appendChild(doc.createElementNS(W_NS, "w:bidi"));
      }
    }

    // Enable RTL table direction while keeping all borders & cell colors
    const tables = doc.getElementsByTagNameNS(W_NS, "tbl");
    for (let i = 0; i < tables.length; i++) {
      const tbl = tables[i];
      const tblPr = getOrCreateFirstChild(doc, tbl, W_NS, "w:tblPr", "tblPr", true);
      if (!getDirectChildByTag(tblPr, "bidiVisual")) {
        tblPr.appendChild(doc.createElementNS(W_NS, "w:bidiVisual"));
      }
    }

    const paragraphs = doc.getElementsByTagNameNS(W_NS, "p");
    for (let i = 0; i < paragraphs.length; i++) {
      const p = paragraphs[i];

      // Set paragraph RTL, mirror indentation, & adjust left-aligned (or heading) text to far-right aligned
      const pPr = getOrCreateFirstChild(doc, p, W_NS, "w:pPr", "pPr", true);
      if (!getDirectChildByTag(pPr, "bidi")) {
        pPr.appendChild(doc.createElementNS(W_NS, "w:bidi"));
      }
      const pStyleEl = getDirectChildByTag(pPr, "pStyle");
      const pStyleVal = pStyleEl?.getAttribute("w:val") || pStyleEl?.getAttribute("val") || "";
      const isHeadingStyle = /^(heading|title|subtitle|toc)/i.test(pStyleVal);
      const jc = getDirectChildByTag(pPr, "jc");
      if (jc) {
        const val = jc.getAttribute("w:val") || jc.getAttribute("val");
        if (val === "left" || val === "start" || isHeadingStyle) {
          jc.setAttribute("w:val", "right");
        }
      } else if (isHeadingStyle) {
        const newJc = doc.createElementNS(W_NS, "w:jc");
        newJc.setAttribute("w:val", "right");
        pPr.appendChild(newJc);
      }
      const ind = getDirectChildByTag(pPr, "ind");
      if (ind) {
        const leftVal = ind.getAttribute("w:left");
        const rightVal = ind.getAttribute("w:right");
        if (leftVal && !rightVal) {
          ind.removeAttribute("w:left");
          ind.setAttribute("w:right", leftVal);
        }
      }

      type RunGroup = { styleKey: string; tNodes: XmlElement[]; text: string };
      const groups: RunGroup[] = [];

      const collectRun = (rEl: XmlElement) => {
        if (getDirectChildByTag(rEl, "instrText")) return;
        const tNodes = getDirectChildrenByTag(rEl, "t");
        if (tNodes.length === 0) return;

        const rPr = getOrCreateFirstChild(doc, rEl, W_NS, "w:rPr", "rPr", true);
        if (!getDirectChildByTag(rPr, "rtl")) {
          rPr.appendChild(doc.createElementNS(W_NS, "w:rtl"));
        }
        const szEl = getDirectChildByTag(rPr, "sz");
        const szNum = Number(szEl?.getAttribute("w:val") || szEl?.getAttribute("val"));
        if (isHeadingStyle || (Number.isFinite(szNum) && szNum >= 26)) {
          const targetCs = Number.isFinite(szNum) && szNum > 0 ? Math.min(64, szNum + 2) : 32;
          const szCsEl = getDirectChildByTag(rPr, "szCs") || doc.createElementNS(W_NS, "w:szCs");
          szCsEl.setAttribute("w:val", String(targetCs));
          if (!szCsEl.parentNode) rPr.appendChild(szCsEl);
          if (!getDirectChildByTag(rPr, "bCs")) {
            rPr.appendChild(doc.createElementNS(W_NS, "w:bCs"));
          }
        }
        const langEl = getDirectChildByTag(rPr, "lang");
        if (langEl) {
          langEl.setAttribute("w:bidi", "ar-SA");
        } else {
          const newLang = doc.createElementNS(W_NS, "w:lang");
          newLang.setAttribute("w:bidi", "ar-SA");
          rPr.appendChild(newLang);
        }

        const styleKey = serializer.serializeToString(rPr);
        const runText = tNodes.map((t) => t.textContent ?? "").join("");

        const last = groups[groups.length - 1];
        if (last && last.styleKey === styleKey) {
          last.tNodes.push(...tNodes);
          last.text += runText;
        } else {
          groups.push({ styleKey, tNodes: [...tNodes], text: runText });
        }
      };

      for (let c = 0; c < p.childNodes.length; c++) {
        const child = p.childNodes[c];
        if (child.nodeType !== 1) continue;
        const el = child as XmlElement;
        if (el.localName === "r") {
          collectRun(el);
        } else if (el.localName === "hyperlink") {
          const hRuns = getDirectChildrenByTag(el, "r");
          for (const hr of hRuns) collectRun(hr);
        }
      }

      const fullText = groups.map((g) => g.text).join("");
      if (!fullText.trim()) continue;

      if (groups.length === 1) {
        const g = groups[0];
        tasks.push({
          fullTaggedText: g.text,
          applyTranslation: (translated: string) => {
            setTextWithPreserve(g.tNodes[0], translated);
            for (let k = 1; k < g.tNodes.length; k++) {
              g.tNodes[k].textContent = "";
            }
          },
        });
      } else {
        const tagged = groups.map((g, idx) => `[[${idx}]]${g.text}[[/${idx}]]`).join("");
        tasks.push({
          fullTaggedText: tagged,
          applyTranslation: (translated: string) => {
            const segments = parseTaggedSegments(translated, groups.length);
            if (segments) {
              for (let idx = 0; idx < groups.length; idx++) {
                const g = groups[idx];
                setTextWithPreserve(g.tNodes[0], segments[idx]);
                for (let k = 1; k < g.tNodes.length; k++) {
                  g.tNodes[k].textContent = "";
                }
              }
            } else {
              const clean = translated.replace(/\[\[\/?\d+\]\]/g, "");
              const dominant = groups.reduce((a, b) => (b.text.length > a.text.length ? b : a), groups[0]);
              for (const g of groups) {
                for (const t of g.tNodes) t.textContent = "";
              }
              setTextWithPreserve(dominant.tNodes[0], clean);
            }
          },
        });
      }
    }

    // Also translate any DrawingML text boxes (<a:p>) embedded directly inside Word documents
    collectDrawingParagraphTasks(doc, serializer, tasks, true);
  }

  // Apply RTL defaults on word/styles.xml so inherited theme/heading styles align RTL
  const stylesFile = zip.file("word/styles.xml");
  if (stylesFile) {
    const stylesDoc = parser.parseFromString(await stylesFile.async("string"), "application/xml");
    parsedDocs.push({ name: "word/styles.xml", doc: stylesDoc });
    const pPrDefaults = stylesDoc.getElementsByTagNameNS(W_NS, "pPrDefault");
    for (let i = 0; i < pPrDefaults.length; i++) {
      const pPr = getOrCreateFirstChild(stylesDoc, pPrDefaults[i], W_NS, "w:pPr", "pPr", true);
      if (!getDirectChildByTag(pPr, "bidi")) {
        pPr.appendChild(stylesDoc.createElementNS(W_NS, "w:bidi"));
      }
    }
    const rPrDefaults = stylesDoc.getElementsByTagNameNS(W_NS, "rPrDefault");
    for (let i = 0; i < rPrDefaults.length; i++) {
      const rPr = getOrCreateFirstChild(stylesDoc, rPrDefaults[i], W_NS, "w:rPr", "rPr", true);
      if (!getDirectChildByTag(rPr, "rtl")) {
        rPr.appendChild(stylesDoc.createElementNS(W_NS, "w:rtl"));
      }
    }
  }

  // Charts, SmartArt diagrams & metadata inside DOCX
  for (const name of chartFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    collectDrawingParagraphTasks(doc, serializer, tasks, true);
    collectChartStringTasks(doc, tasks);
  }
  for (const name of diagramFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    collectDiagramAndThemeTasks(doc, serializer, tasks);
  }
  await collectCoreMetadataTasks(zip, parser, parsedDocs, tasks);

  onProgress?.(0.06, "جاري ترجمة النصوص إلى العربية...");
  const translatedList = await translateBatch(
    tasks.map((t) => t.fullTaggedText),
    (f, subLabel) => onProgress?.(0.06 + f * 0.82, subLabel || "جاري ترجمة النصوص إلى العربية...")
  );
  onProgress?.(0.9, "جاري حفظ التنسيق والألوان...");
  for (let i = 0; i < tasks.length; i++) {
    tasks[i].applyTranslation(translatedList[i]);
  }

  // If bilingual mode is active, combine Original (LEFT) and Arabic Translation (RIGHT) in a 2-column table
  if (bilingual && originalBodyBlockXmls.length > 0) {
    const mainDocEntry = parsedDocs.find((d) => d.name === "word/document.xml");
    if (mainDocEntry) {
      const doc = mainDocEntry.doc;
      const body = doc.getElementsByTagNameNS(W_NS, "body")[0];
      if (body) {
        const transBlocks: XmlElement[] = [];
        const sectPr = getDirectChildByTag(body, "sectPr");
        for (let i = 0; i < body.childNodes.length; i++) {
          const n = body.childNodes[i];
          if (n.nodeType === 1) {
            const el = n as XmlElement;
            if (el.localName === "p" || el.localName === "tbl") {
              transBlocks.push(el);
            }
          }
        }

        // Remove existing blocks from body while keeping sectPr
        while (body.firstChild) {
          body.removeChild(body.firstChild);
        }

        const tbl = doc.createElementNS(W_NS, "w:tbl");
        const tblPr = doc.createElementNS(W_NS, "w:tblPr");
        const tblW = doc.createElementNS(W_NS, "w:tblW");
        tblW.setAttribute("w:w", "5000");
        tblW.setAttribute("w:type", "pct");
        tblPr.appendChild(tblW);
        tblPr.appendChild(doc.createElementNS(W_NS, "w:bidiVisual"));
        const borders = doc.createElementNS(W_NS, "w:tblBorders");
        for (const side of ["top", "left", "bottom", "right", "insideH"]) {
          const b = doc.createElementNS(W_NS, `w:${side}`);
          b.setAttribute("w:val", "none");
          borders.appendChild(b);
        }
        const insideV = doc.createElementNS(W_NS, "w:insideV");
        insideV.setAttribute("w:val", "single");
        insideV.setAttribute("w:sz", "6");
        insideV.setAttribute("w:space", "0");
        insideV.setAttribute("w:color", "D6E4DA");
        borders.appendChild(insideV);
        tblPr.appendChild(borders);
        tbl.appendChild(tblPr);

        const tblGrid = doc.createElementNS(W_NS, "w:tblGrid");
        for (let col = 0; col < 2; col++) {
          const gc = doc.createElementNS(W_NS, "w:gridCol");
          gc.setAttribute("w:w", "4680");
          tblGrid.appendChild(gc);
        }
        tbl.appendChild(tblGrid);

        const pairCount = Math.max(transBlocks.length, originalBodyBlockXmls.length);
        for (let i = 0; i < pairCount; i++) {
          const tr = doc.createElementNS(W_NS, "w:tr");

          const buildCell = (contentNode: XmlElement | null) => {
            const tc = doc.createElementNS(W_NS, "w:tc");
            const tcPr = doc.createElementNS(W_NS, "w:tcPr");
            const tcW = doc.createElementNS(W_NS, "w:tcW");
            tcW.setAttribute("w:w", "2500");
            tcW.setAttribute("w:type", "pct");
            tcPr.appendChild(tcW);
            const tcMar = doc.createElementNS(W_NS, "w:tcMar");
            for (const side of ["left", "right"]) {
              const m = doc.createElementNS(W_NS, `w:${side}`);
              m.setAttribute("w:w", "140");
              m.setAttribute("w:type", "dxa");
              tcMar.appendChild(m);
            }
            tcPr.appendChild(tcMar);
            tc.appendChild(tcPr);

            if (contentNode) {
              const imported = doc.importNode(contentNode, true);
              tc.appendChild(imported);
              if (contentNode.localName === "tbl") {
                tc.appendChild(doc.createElementNS(W_NS, "w:p"));
              }
            } else {
              tc.appendChild(doc.createElementNS(W_NS, "w:p"));
            }
            return tc;
          };

          // With <w:bidiVisual/>, cell 1 is RIGHT (Arabic) and cell 2 is LEFT (Original)
          const transNode = transBlocks[i] ?? null;
          let origNode: XmlElement | null = null;
          if (originalBodyBlockXmls[i]) {
            const parsedOrig = parser.parseFromString(originalBodyBlockXmls[i], "application/xml");
            origNode = parsedOrig.documentElement as unknown as XmlElement;
          }

          tr.appendChild(buildCell(transNode));
          tr.appendChild(buildCell(origNode));
          tbl.appendChild(tr);
        }

        body.appendChild(tbl);
        if (sectPr) {
          body.appendChild(sectPr);
        }
      }
    }
  }

  for (const { name, doc } of parsedDocs) {
    zip.file(name, serializer.serializeToString(doc));
  }

  const out = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  onProgress?.(1, "اكتملت الترجمة");
  return out;
}

// ---------------------------------------------------------------------------
// 2. PPTX Translation (preserves themes, colors, shapes, charts, diagrams)
// ---------------------------------------------------------------------------
function transformPptxShapePosition(shapeEl: XmlElement, scaleX: number, offsetX: number) {
  // Adjust only top-level shape transform (<p:spPr><a:xfrm> or <p:xfrm> or <p:grpSpPr><a:xfrm>)
  const spPr = getDirectChildByTag(shapeEl, "spPr") || getDirectChildByTag(shapeEl, "grpSpPr");
  const xfrm = spPr ? getDirectChildByTag(spPr, "xfrm") : getDirectChildByTag(shapeEl, "xfrm");
  if (!xfrm) return;

  const off = getDirectChildByTag(xfrm, "off");
  const ext = getDirectChildByTag(xfrm, "ext");
  if (off) {
    const oldX = Number(off.getAttribute("x"));
    if (Number.isFinite(oldX)) {
      off.setAttribute("x", String(Math.round(oldX * scaleX + offsetX)));
    }
  }
  if (ext) {
    const oldCx = Number(ext.getAttribute("cx"));
    if (Number.isFinite(oldCx) && oldCx > 0) {
      ext.setAttribute("cx", String(Math.max(50000, Math.round(oldCx * scaleX))));
    }
  }
}

function reassignShapeIds(el: XmlElement, offset: number) {
  const cNvPrs = el.getElementsByTagNameNS(P_NS, "cNvPr");
  for (let i = 0; i < cNvPrs.length; i++) {
    const idVal = Number(cNvPrs[i].getAttribute("id"));
    if (Number.isFinite(idVal)) {
      cNvPrs[i].setAttribute("id", String(idVal + offset));
    }
  }
}

export async function translatePptx(
  buffer: Buffer,
  onProgress?: ProgressCallback,
  bilingual = false
): Promise<Buffer> {
  onProgress?.(0.03, "جاري قراءة العرض التقديمي...");
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  // Read slide width (default 9144000 EMU = 10 inches)
  let slideWidth = 9144000;
  const presFile = zip.file("ppt/presentation.xml");
  if (presFile) {
    const presDoc = parser.parseFromString(await presFile.async("string"), "application/xml");
    const sldSz = presDoc.getElementsByTagNameNS(P_NS, "sldSz")[0];
    const cx = Number(sldSz?.getAttribute("cx"));
    if (Number.isFinite(cx) && cx > 0) slideWidth = cx;
  }

  const slideFiles = Object.keys(zip.files).filter((name) =>
    /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/i.test(name)
  );
  const themeMasterFiles = Object.keys(zip.files).filter((name) =>
    /^ppt\/(slideMasters\/slideMaster|slideLayouts\/slideLayout|notesMasters\/notesMaster)\d+\.xml$/i.test(name)
  );
  const chartFiles = Object.keys(zip.files).filter((name) =>
    /^ppt\/charts\/chart\d+\.xml$/i.test(name)
  );
  const diagramFiles = Object.keys(zip.files).filter((name) =>
    /^ppt\/diagrams\/(data|drawing)\d+\.xml$/i.test(name)
  );

  // Snapshot original slide shapes before translating if bilingual=true
  const originalSlideShapes = new Map<string, string[]>();
  const SHAPE_TAGS = new Set(["sp", "pic", "grpSp", "cxnSp", "graphicFrame"]);

  const parsedDocs: Array<{ name: string; doc: XmlDocument }> = [];
  const tasks: TextGroupTask[] = [];

  for (const name of slideFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const xmlStr = await file.async("string");
    const doc = parser.parseFromString(xmlStr, "application/xml");
    parsedDocs.push({ name, doc });

    if (bilingual && /^ppt\/slides\/slide\d+\.xml$/i.test(name)) {
      const spTree = doc.getElementsByTagNameNS(P_NS, "spTree")[0];
      if (spTree) {
        const clonedShapes: string[] = [];
        for (let c = 0; c < spTree.childNodes.length; c++) {
          const ch = spTree.childNodes[c];
          if (ch.nodeType === 1) {
            const el = ch as XmlElement;
            if (el.localName && SHAPE_TAGS.has(el.localName)) {
              clonedShapes.push(serializer.serializeToString(el));
            }
          }
        }
        originalSlideShapes.set(name, clonedShapes);
      }
    }

    // Set RTL direction on PowerPoint native tables (<a:tblPr rtl="1"/>)
    const tbls = doc.getElementsByTagNameNS(A_NS, "tbl");
    for (let t = 0; t < tbls.length; t++) {
      const tblPr = getOrCreateFirstChild(doc, tbls[t], A_NS, "a:tblPr", "tblPr", true);
      tblPr.setAttribute("rtl", "1");
    }

    collectDrawingParagraphTasks(doc, serializer, tasks, true);
  }

  for (const name of themeMasterFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    collectDrawingParagraphTasks(doc, serializer, tasks, true);
  }

  for (const name of chartFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    collectDrawingParagraphTasks(doc, serializer, tasks, true);
    collectChartStringTasks(doc, tasks);
  }
  for (const name of diagramFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    collectDiagramAndThemeTasks(doc, serializer, tasks);
  }
  await collectCoreMetadataTasks(zip, parser, parsedDocs, tasks);

  onProgress?.(0.06, "جاري ترجمة الشرائح والسمات...");
  const translatedList = await translateBatch(
    tasks.map((t) => t.fullTaggedText),
    (f, subLabel) => onProgress?.(0.06 + f * 0.82, subLabel || "جاري ترجمة الشرائح والسمات...")
  );
  onProgress?.(0.9, "جاري حفظ تنسيق الشرائح...");
  for (let i = 0; i < tasks.length; i++) {
    tasks[i].applyTranslation(translatedList[i]);
  }

  if (bilingual) {
    for (const { name, doc } of parsedDocs) {
      const origShapes = originalSlideShapes.get(name);
      if (!origShapes || origShapes.length === 0) continue;
      const spTree = doc.getElementsByTagNameNS(P_NS, "spTree")[0];
      if (!spTree) continue;

      // Move translated shapes onto the RIGHT half (51.5% .. 99%)
      const rightOffset = Math.round(slideWidth * 0.515);
      for (let c = 0; c < spTree.childNodes.length; c++) {
        const ch = spTree.childNodes[c];
        if (ch.nodeType === 1) {
          const el = ch as XmlElement;
          if (el.localName && SHAPE_TAGS.has(el.localName)) {
            transformPptxShapePosition(el, 0.475, rightOffset);
          }
        }
      }

      // Append cloned original shapes onto the LEFT half (1% .. 48.5%)
      const leftOffset = Math.round(slideWidth * 0.01);
      for (let sIdx = 0; sIdx < origShapes.length; sIdx++) {
        const parsedShape = parser.parseFromString(origShapes[sIdx], "application/xml");
        if (!parsedShape.documentElement) continue;
        const imported = doc.importNode(parsedShape.documentElement, true) as XmlElement;
        reassignShapeIds(imported, 10000 + sIdx * 50);
        transformPptxShapePosition(imported, 0.475, leftOffset);
        spTree.appendChild(imported);
      }
    }
  }

  for (const { name, doc } of parsedDocs) {
    zip.file(name, serializer.serializeToString(doc));
  }

  const out = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  onProgress?.(1, "اكتملت الترجمة");
  return out;
}

// ---------------------------------------------------------------------------
// 3. XLSX Translation (preserves cell colors, fills, borders, charts)
// ---------------------------------------------------------------------------
function colLettersToNumber(letters: string): number {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num;
}

function numberToColLetters(num: number): string {
  let letters = "";
  let n = num;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters || "A";
}

function shiftCellRef(ref: string, colShift: number): string {
  const m = ref.match(/^([A-Z]+)(\d+)$/i);
  if (!m) return ref;
  const colNum = colLettersToNumber(m[1].toUpperCase());
  return `${numberToColLetters(colNum + colShift)}${m[2]}`;
}

export async function translateXlsx(
  buffer: Buffer,
  onProgress?: ProgressCallback,
  bilingual = false
): Promise<Buffer> {
  onProgress?.(0.03, "جاري قراءة جدول البيانات...");
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  const parsedDocs: Array<{ name: string; doc: XmlDocument }> = [];
  const tasks: TextGroupTask[] = [];

  const sheetFiles = Object.keys(zip.files).filter((name) =>
    /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)
  );
  const chartFiles = Object.keys(zip.files).filter((name) =>
    /^xl\/charts\/chart\d+\.xml$/i.test(name)
  );

  // Set RTL on every worksheet view (or LTR when bilingual so Original sits on LEFT and Arabic on RIGHT)
  const sheetDocs: Array<{ name: string; doc: XmlDocument }> = [];
  for (const name of sheetFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    sheetDocs.push({ name, doc });
    const sheetViews = doc.getElementsByTagName("sheetView");
    for (let i = 0; i < sheetViews.length; i++) {
      sheetViews[i].setAttribute("rightToLeft", bilingual ? "0" : "1");
    }
  }

  let origSharedSiXmls: string[] = [];
  let sharedStringsDoc: XmlDocument | null = null;

  const sharedStringsFile = zip.file("xl/sharedStrings.xml");
  if (sharedStringsFile) {
    const ssStr = await sharedStringsFile.async("string");
    const doc = parser.parseFromString(ssStr, "application/xml");
    sharedStringsDoc = doc;
    parsedDocs.push({ name: "xl/sharedStrings.xml", doc });

    const siNodes = doc.getElementsByTagName("si");
    if (bilingual) {
      for (let i = 0; i < siNodes.length; i++) {
        origSharedSiXmls.push(serializer.serializeToString(siNodes[i]));
      }
    }

    for (let i = 0; i < siNodes.length; i++) {
      const si = siNodes[i];
      const directT = getDirectChildByTag(si, "t");
      if (directT) {
        const text = directT.textContent ?? "";
        if (text.trim()) {
          tasks.push({
            fullTaggedText: text,
            applyTranslation: (translated) => {
              setTextWithPreserve(directT, translated);
            },
          });
        }
      } else {
        const runs = getDirectChildrenByTag(si, "r");
        const tNodes: XmlElement[] = [];
        const parts: string[] = [];
        for (let idx = 0; idx < runs.length; idx++) {
          const tEl = getDirectChildByTag(runs[idx], "t");
          if (tEl) {
            tNodes.push(tEl);
            parts.push(tEl.textContent ?? "");
          }
        }
        const combined = parts.join("");
        if (combined.trim() && tNodes.length > 0) {
          if (tNodes.length === 1) {
            tasks.push({
              fullTaggedText: combined,
              applyTranslation: (translated) => setTextWithPreserve(tNodes[0], translated),
            });
          } else {
            const tagged = parts.map((p, idx) => `[[${idx}]]${p}[[/${idx}]]`).join("");
            tasks.push({
              fullTaggedText: tagged,
              applyTranslation: (translated) => {
                const segs = parseTaggedSegments(translated, tNodes.length);
                if (segs) {
                  for (let k = 0; k < tNodes.length; k++) {
                    setTextWithPreserve(tNodes[k], segs[k]);
                  }
                } else {
                  setTextWithPreserve(tNodes[0], translated.replace(/\[\[\/?\d+\]\]/g, ""));
                  for (let k = 1; k < tNodes.length; k++) tNodes[k].textContent = "";
                }
              },
            });
          }
        }
      }
    }
  }

  const drawingFiles = Object.keys(zip.files).filter((name) =>
    /^xl\/drawings\/drawing\d+\.xml$/i.test(name)
  );

  for (const name of chartFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    collectDrawingParagraphTasks(doc, serializer, tasks, true);
    collectChartStringTasks(doc, tasks);
  }
  for (const name of drawingFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    parsedDocs.push({ name, doc });
    collectDrawingParagraphTasks(doc, serializer, tasks, true);
  }

  // Translate Excel sheet tab names in xl/workbook.xml
  const workbookFile = zip.file("xl/workbook.xml");
  if (workbookFile) {
    const wbDoc = parser.parseFromString(await workbookFile.async("string"), "application/xml");
    parsedDocs.push({ name: "xl/workbook.xml", doc: wbDoc });
    const sheets = wbDoc.getElementsByTagName("sheet");
    const usedNames = new Set<string>();
    for (let i = 0; i < sheets.length; i++) {
      const sEl = sheets[i];
      const nameAttr = sEl.getAttribute("name") || "";
      if (nameAttr.trim() && /\p{L}/u.test(nameAttr)) {
        tasks.push({
          fullTaggedText: nameAttr,
          applyTranslation: (translated) => {
            let safe = translated.replace(/[:\\/?*\[\]]/g, " ").trim().slice(0, 31) || `ورقة ${i + 1}`;
            let candidate = safe;
            let suffix = 2;
            while (usedNames.has(candidate)) {
              const tag = ` ${suffix++}`;
              candidate = `${safe.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
            }
            usedNames.add(candidate);
            sEl.setAttribute("name", candidate);
          },
        });
      }
    }
  }
  await collectCoreMetadataTasks(zip, parser, parsedDocs, tasks);

  onProgress?.(0.06, "جاري ترجمة الخلايا والرسومات...");
  const translatedList = await translateBatch(
    tasks.map((t) => t.fullTaggedText),
    (f, subLabel) => onProgress?.(0.06 + f * 0.82, subLabel || "جاري ترجمة الخلايا والرسومات...")
  );
  onProgress?.(0.9, "جاري حفظ تنسيق الجداول...");
  for (let i = 0; i < tasks.length; i++) {
    tasks[i].applyTranslation(translatedList[i]);
  }

  if (bilingual && sharedStringsDoc && sharedStringsDoc.documentElement && origSharedSiXmls.length > 0) {
    const sst = sharedStringsDoc.documentElement;
    const origCount = origSharedSiXmls.length;
    // Append translated <si> clones after original <si> nodes so indices [0..origCount-1] stay original
    // and [origCount..2*origCount-1] are translated Arabic!
    const transSiClones: XmlElement[] = [];
    const currentSiNodes = sharedStringsDoc.getElementsByTagName("si");
    for (let i = 0; i < currentSiNodes.length; i++) {
      transSiClones.push(sharedStringsDoc.importNode(currentSiNodes[i], true) as XmlElement);
    }

    while (sst.firstChild) {
      sst.removeChild(sst.firstChild);
    }
    for (const origXml of origSharedSiXmls) {
      const parsedSi = parser.parseFromString(origXml, "application/xml");
      if (parsedSi.documentElement) {
        sst.appendChild(sharedStringsDoc.importNode(parsedSi.documentElement, true));
      }
    }
    for (const tSi of transSiClones) {
      sst.appendChild(tSi);
    }
    sst.setAttribute("uniqueCount", String(origCount + transSiClones.length));
    sst.setAttribute("count", String((origCount + transSiClones.length) * 2));

    // In each worksheet, keep original cells on the LEFT and clone translated cells shifted to the RIGHT
    for (const { doc } of sheetDocs) {
      let maxCol = 1;
      const rows = doc.getElementsByTagName("row");
      for (let r = 0; r < rows.length; r++) {
        const cells = getDirectChildrenByTag(rows[r], "c");
        for (const c of cells) {
          const ref = c.getAttribute("r") || "";
          const m = ref.match(/^([A-Z]+)\d+$/i);
          if (m) {
            maxCol = Math.max(maxCol, colLettersToNumber(m[1].toUpperCase()));
          }
        }
      }
      const colShift = maxCol + 1;
      for (let r = 0; r < rows.length; r++) {
        const cells = getDirectChildrenByTag(rows[r], "c");
        for (const c of cells) {
          const clone = doc.importNode(c, true) as XmlElement;
          const oldRef = clone.getAttribute("r");
          if (oldRef) {
            clone.setAttribute("r", shiftCellRef(oldRef, colShift));
          }
          if (clone.getAttribute("t") === "s") {
            const vEl = getDirectChildByTag(clone, "v");
            const idx = Number(vEl?.textContent);
            if (vEl && Number.isFinite(idx)) {
              vEl.textContent = String(idx + origCount);
            }
          }
          rows[r].appendChild(clone);
        }
      }
    }
  }

  for (const { name, doc } of parsedDocs) {
    zip.file(name, serializer.serializeToString(doc));
  }

  const out = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  onProgress?.(1, "اكتملت الترجمة");
  return out;
}

// ---------------------------------------------------------------------------
// 4. HTML Translation (preserves all CSS styles, colors, classes, injects RTL)
// ---------------------------------------------------------------------------
export async function translateHtml(
  buffer: Buffer,
  onProgress?: ProgressCallback,
  bilingual = false
): Promise<Buffer> {
  onProgress?.(0.03, "جاري تحليل صفحة الويب...");
  const htmlStr = buffer.toString("utf-8");

  const tokenRe =
    /(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<svg\b[\s\S]*?<\/svg>|<!--[\s\S]*?-->|<[^>]+>)/gi;
  const parts: Array<{ isTag: boolean; value: string }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(htmlStr)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ isTag: false, value: htmlStr.slice(lastIndex, match.index) });
    }
    parts.push({ isTag: true, value: match[0] });
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < htmlStr.length) {
    parts.push({ isTag: false, value: htmlStr.slice(lastIndex) });
  }

  const textIndices: number[] = [];
  const textValues: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i].isTag && parts[i].value.trim()) {
      textIndices.push(i);
      textValues.push(parts[i].value);
    }
  }

  onProgress?.(0.06, "جاري ترجمة النصوص إلى العربية...");
  const translated = await translateBatch(textValues, (f, subLabel) =>
    onProgress?.(0.06 + f * 0.86, subLabel || "جاري ترجمة النصوص إلى العربية...")
  );
  for (let i = 0; i < textIndices.length; i++) {
    parts[textIndices[i]].value = translated[i];
  }

  const translatedHtml = parts.map((p) => p.value).join("");

  if (bilingual) {
    const extractBody = (raw: string) => {
      const m = raw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
      return m ? m[1] : raw;
    };
    const extractHead = (raw: string) => {
      const m = raw.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
      return m ? m[1] : "";
    };
    const combined = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${extractHead(htmlStr)}
<style>
  .bilingual-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 20px;
    direction: ltr;
    align-items: start;
    padding: 16px;
  }
  .bilingual-col-left {
    direction: ltr;
    text-align: left;
    border-right: 1px solid #d6e4da;
    padding-right: 16px;
  }
  .bilingual-col-right {
    direction: rtl;
    text-align: right;
  }
</style>
</head>
<body>
  <div class="bilingual-grid">
    <div class="bilingual-col-left" dir="ltr">${extractBody(htmlStr)}</div>
    <div class="bilingual-col-right" dir="rtl" lang="ar">${extractBody(translatedHtml)}</div>
  </div>
</body>
</html>`;
    onProgress?.(1, "اكتملت الترجمة");
    return Buffer.from(combined, "utf-8");
  }

  let output = translatedHtml;
  if (/<html\b/i.test(output)) {
    output = output.replace(/<html\b([^>]*)>/i, (_m, attrs: string) => {
      const cleaned = attrs
        .replace(/\sdir\s*=\s*["'][^"']*["']/i, "")
        .replace(/\slang\s*=\s*["'][^"']*["']/i, "");
      return `<html lang="ar" dir="rtl"${cleaned}>`;
    });
  } else {
    output = `<div dir="rtl" lang="ar">${output}</div>`;
  }

  onProgress?.(1, "اكتملت الترجمة");
  return Buffer.from(output, "utf-8");
}

// ---------------------------------------------------------------------------
// 5. Plain Text / Markdown / CSV Translation
// ---------------------------------------------------------------------------
export async function translatePlainText(
  buffer: Buffer,
  onProgress?: ProgressCallback,
  bilingual = false
): Promise<Buffer> {
  onProgress?.(0.06, "جاري ترجمة النص إلى العربية...");
  const text = buffer.toString("utf-8");
  const lines = text.split(/\r?\n/);
  const translated = await translateBatch(lines, (f, subLabel) =>
    onProgress?.(0.06 + f * 0.88, subLabel || "جاري ترجمة النص إلى العربية...")
  );
  onProgress?.(1, "اكتملت الترجمة");
  if (bilingual) {
    const paired = lines.map((orig, i) => {
      const ar = translated[i] ?? "";
      if (!orig.trim() && !ar.trim()) return "";
      return `${orig}  |  ${ar}`;
    });
    return Buffer.from(paired.join("\n"), "utf-8");
  }
  return Buffer.from(translated.join("\n"), "utf-8");
}

// ---------------------------------------------------------------------------
// 6. Faithful Color-Preserving Preview for DOCX / PPTX / XLSX (Original & Translated)
// ---------------------------------------------------------------------------
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapPreviewDocument(bodyHtml: string, dir: "rtl" | "ltr" = "rtl"): string {
  return `<!doctype html>
<html lang="${dir === "rtl" ? "ar" : "en"}" dir="${dir}">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px;
    background: #ffffff;
    color: #16241b;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Geeza Pro", system-ui, sans-serif;
    line-height: 1.6;
    font-size: 14.5px;
  }
  p { margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13.5px; }
  th, td { border: 1px solid #d6e4da; padding: 8px 10px; vertical-align: top; }
  .slide { border: 1px solid #d6e4da; border-radius: 14px; padding: 18px; margin-bottom: 16px; background: #fafdfb; }
  .slide-num { font-size: 12px; color: #5f7366; margin-bottom: 10px; font-weight: 600; }
  .sheet-title { font-size: 14px; font-weight: 600; color: #2b7a56; margin: 14px 0 8px; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

export async function buildOfficePreviewHtml(ext: string, buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();

  if (ext === ".docx") {
    const file = zip.file("word/document.xml");
    if (!file) return wrapPreviewDocument("<p>تعذر عرض معاينة المستند.</p>");
    const doc = parser.parseFromString(await file.async("string"), "application/xml");
    const body = doc.getElementsByTagNameNS(W_NS, "body")[0];
    if (!body) return wrapPreviewDocument("<p>مستند فارغ.</p>");

    const renderDocxParagraph = (p: XmlElement): string => {
      const pPr = getDirectChildByTag(p, "pPr");
      const hasBidi = Boolean(pPr && getDirectChildByTag(pPr, "bidi"));
      const jc = pPr ? getDirectChildByTag(pPr, "jc") : null;
      const jcVal = jc?.getAttribute("w:val") || jc?.getAttribute("val");
      const align =
        jcVal === "center" ? "center" : jcVal === "left" ? "left" : hasBidi ? "right" : "left";

      const spans: string[] = [];
      for (let c = 0; c < p.childNodes.length; c++) {
        const ch = p.childNodes[c];
        if (ch.nodeType !== 1) continue;
        const el = ch as XmlElement;
        const runs =
          el.localName === "r" ? [el] : el.localName === "hyperlink" ? getDirectChildrenByTag(el, "r") : [];
        for (const r of runs) {
          if (getDirectChildByTag(r, "instrText")) continue;
          const text = getDirectChildrenByTag(r, "t")
            .map((t) => t.textContent ?? "")
            .join("");
          if (!text) continue;
          const rPr = getDirectChildByTag(r, "rPr");
          const styles: string[] = [];
          if (rPr) {
            const colorEl = getDirectChildByTag(rPr, "color");
            const colorVal = colorEl?.getAttribute("w:val") || colorEl?.getAttribute("val");
            if (colorVal && /^[0-9a-fA-F]{6}$/.test(colorVal)) {
              styles.push(`color:#${colorVal}`);
            }
            const szEl = getDirectChildByTag(rPr, "sz");
            const szVal = Number(szEl?.getAttribute("w:val") || szEl?.getAttribute("val"));
            if (Number.isFinite(szVal) && szVal > 0) {
              styles.push(`font-size:${Math.max(11, Math.min(34, szVal / 2))}px`);
            }
            if (getDirectChildByTag(rPr, "b")) styles.push("font-weight:700");
            if (getDirectChildByTag(rPr, "i")) styles.push("font-style:italic");
            if (getDirectChildByTag(rPr, "u")) styles.push("text-decoration:underline");
          }
          const styleAttr = styles.length > 0 ? ` style="${styles.join(";")}"` : "";
          spans.push(`<span${styleAttr}>${escapeHtml(text)}</span>`);
        }
      }
      if (spans.length === 0) return "";
      return `<p dir="${hasBidi ? "rtl" : "ltr"}" style="text-align:${align}">${spans.join("")}</p>`;
    };

    const renderDocxTable = (tbl: XmlElement): string => {
      const tblPr = getDirectChildByTag(tbl, "tblPr");
      const isBidiTbl = Boolean(tblPr && getDirectChildByTag(tblPr, "bidiVisual"));
      const rows = getDirectChildrenByTag(tbl, "tr");
      const rowHtml = rows
        .map((tr) => {
          const cells = getDirectChildrenByTag(tr, "tc");
          const cellHtml = cells
            .map((tc) => {
              const tcPr = getDirectChildByTag(tc, "tcPr");
              const shd = tcPr ? getDirectChildByTag(tcPr, "shd") : null;
              const fill = shd?.getAttribute("w:fill") || shd?.getAttribute("fill");
              const bg = fill && /^[0-9a-fA-F]{6}$/.test(fill) ? ` style="background:#${fill}"` : "";
              const innerParts: string[] = [];
              for (let c = 0; c < tc.childNodes.length; c++) {
                const n = tc.childNodes[c];
                if (n.nodeType !== 1) continue;
                const ce = n as XmlElement;
                if (ce.localName === "p") innerParts.push(renderDocxParagraph(ce));
                else if (ce.localName === "tbl") innerParts.push(renderDocxTable(ce));
              }
              return `<td${bg}>${innerParts.join("")}</td>`;
            })
            .join("");
          return `<tr>${cellHtml}</tr>`;
        })
        .join("");
      return `<table dir="${isBidiTbl ? "rtl" : "ltr"}">${rowHtml}</table>`;
    };

    const chunks: string[] = [];
    for (let i = 0; i < body.childNodes.length; i++) {
      const node = body.childNodes[i];
      if (node.nodeType !== 1) continue;
      const el = node as XmlElement;
      if (el.localName === "p") {
        const html = renderDocxParagraph(el);
        if (html) chunks.push(html);
      } else if (el.localName === "tbl") {
        chunks.push(renderDocxTable(el));
      }
    }
    const sectPr = getDirectChildByTag(body, "sectPr");
    const docIsRtl = Boolean(sectPr && getDirectChildByTag(sectPr, "bidi"));
    return wrapPreviewDocument(chunks.join("") || "<p>مستند فارغ.</p>", docIsRtl ? "rtl" : "ltr");
  }

  if (ext === ".pptx") {
    const slideNames = Object.keys(zip.files)
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
      .sort((a, b) => {
        const na = Number(a.match(/(\d+)\.xml$/)?.[1] ?? 0);
        const nb = Number(b.match(/(\d+)\.xml$/)?.[1] ?? 0);
        return na - nb;
      });

    const slidesHtml: string[] = [];
    for (let idx = 0; idx < slideNames.length; idx++) {
      const file = zip.file(slideNames[idx]);
      if (!file) continue;
      const doc = parser.parseFromString(await file.async("string"), "application/xml");
      const paragraphs = doc.getElementsByTagNameNS(A_NS, "p");
      const pHtml: string[] = [];
      for (let i = 0; i < paragraphs.length; i++) {
        const pPr = getDirectChildByTag(paragraphs[i], "pPr");
        const isRtl = pPr?.getAttribute("rtl") === "1";
        const runs = getDirectChildrenByTag(paragraphs[i], "r");
        const spans = runs
          .map((r) => {
            const txt = getDirectChildrenByTag(r, "t")
              .map((t) => t.textContent ?? "")
              .join("");
            if (!txt) return "";
            const rPr = getDirectChildByTag(r, "rPr");
            const styles: string[] = [];
            if (rPr) {
              const solidFill = getDirectChildByTag(rPr, "solidFill");
              const srgb = solidFill ? getDirectChildByTag(solidFill, "srgbClr") : null;
              const val = srgb?.getAttribute("val");
              if (val && /^[0-9a-fA-F]{6}$/.test(val)) {
                styles.push(`color:#${val}`);
              }
              if (rPr.getAttribute("b") === "1") styles.push("font-weight:700");
            }
            const styleAttr = styles.length > 0 ? ` style="${styles.join(";")}"` : "";
            return `<span${styleAttr}>${escapeHtml(txt)}</span>`;
          })
          .filter(Boolean);
        if (spans.length > 0) {
          pHtml.push(`<p dir="${isRtl ? "rtl" : "ltr"}">${spans.join("")}</p>`);
        }
      }
      slidesHtml.push(
        `<div class="slide"><div class="slide-num">شريحة ${idx + 1}</div>${pHtml.join("") || "<p>—</p>"}</div>`
      );
    }
    return wrapPreviewDocument(slidesHtml.join("") || "<p>لا توجد شرائح.</p>", "rtl");
  }

  if (ext === ".xlsx") {
    const sharedStrings: string[] = [];
    const ssFile = zip.file("xl/sharedStrings.xml");
    if (ssFile) {
      const ssDoc = parser.parseFromString(await ssFile.async("string"), "application/xml");
      const siNodes = ssDoc.getElementsByTagName("si");
      for (let i = 0; i < siNodes.length; i++) {
        const directT = getDirectChildByTag(siNodes[i], "t");
        if (directT) {
          sharedStrings.push(directT.textContent ?? "");
        } else {
          const runs = getDirectChildrenByTag(siNodes[i], "r");
          sharedStrings.push(
            runs.map((r) => getDirectChildByTag(r, "t")?.textContent ?? "").join("")
          );
        }
      }
    }

    const sheetNames = Object.keys(zip.files)
      .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
      .sort();

    const htmlParts: string[] = [];
    for (let sIdx = 0; sIdx < sheetNames.length; sIdx++) {
      const file = zip.file(sheetNames[sIdx]);
      if (!file) continue;
      const doc = parser.parseFromString(await file.async("string"), "application/xml");
      const sheetView = doc.getElementsByTagName("sheetView")[0];
      const isRtl = sheetView?.getAttribute("rightToLeft") === "1";
      const rows = doc.getElementsByTagName("row");
      const rowsHtml: string[] = [];
      for (let r = 0; r < Math.min(rows.length, 150); r++) {
        const cells = getDirectChildrenByTag(rows[r], "c");
        const cellMap = new Map<number, string>();
        let rowMaxCol = 0;
        cells.forEach((c, idx) => {
          const ref = c.getAttribute("r") || "";
          const m = ref.match(/^([A-Z]+)\d+$/i);
          const colNum = m ? colLettersToNumber(m[1].toUpperCase()) : idx + 1;
          rowMaxCol = Math.max(rowMaxCol, colNum);
          const type = c.getAttribute("t");
          const vEl = getDirectChildByTag(c, "v");
          let val = vEl?.textContent ?? "";
          if (type === "s" && val !== "") {
            val = sharedStrings[Number(val)] ?? val;
          } else if (type === "inlineStr") {
            const isEl = getDirectChildByTag(c, "is");
            val = isEl ? getDirectChildByTag(isEl, "t")?.textContent ?? "" : "";
          }
          cellMap.set(colNum, val);
        });
        const cols: string[] = [];
        for (let col = 1; col <= Math.max(1, rowMaxCol); col++) {
          cols.push(`<td>${escapeHtml(cellMap.get(col) ?? "")}</td>`);
        }
        rowsHtml.push(`<tr>${cols.join("")}</tr>`);
      }
      htmlParts.push(
        `<div class="sheet-title">ورقة ${sIdx + 1}</div><table dir="${isRtl ? "rtl" : "ltr"}">${rowsHtml.join("")}</table>`
      );
    }
    return wrapPreviewDocument(htmlParts.join("") || "<p>جدول فارغ.</p>", "rtl");
  }

  return wrapPreviewDocument("<p>المعاينة غير متوفرة لهذه الصيغة.</p>");
}
