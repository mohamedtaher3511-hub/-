import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument, rgb } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  extractAndTranslateGraphicLabels,
  extractAndTranslateScannedPage,
  normalizeArabicRtl,
  type ScannedPdfBlock,
  translateBatch,
} from "./translator.ts";

const workerPath = path.resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs");
if (fs.existsSync(workerPath)) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
}

let fontsRegistered = false;
function ensureArabicFonts() {
  if (fontsRegistered) return;
  const fontCandidates: Array<{ file: string; family: string }> = [
    { file: "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf", family: "NotoSansArabic" },
    { file: "/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf", family: "NotoSansArabic" },
    { file: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", family: "DejaVuSans" },
    { file: "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", family: "DejaVuSans" },
  ];
  for (const f of fontCandidates) {
    if (fs.existsSync(f.file)) {
      GlobalFonts.registerFromPath(f.file, f.family);
    }
  }
  fontsRegistered = true;
}

type RgbColor = { r: number; g: number; b: number };

type RawSpan = {
  str: string;
  x0: number;
  x1: number;
  yBottom: number;
  fontSize: number;
  isBold: boolean;
};

type TextLine = {
  spans: RawSpan[];
  text: string;
  x0: number;
  x1: number;
  yBottom: number;
  yTop: number;
  fontSize: number;
  isBold: boolean;
};

type TextBlock = {
  text: string;
  x0: number;
  x1: number;
  yBottom: number;
  yTop: number;
  fontSize: number;
  isBold: boolean;
  bgColor: RgbColor;
  textColor: RgbColor;
  align: "right" | "center";
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getPixel(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  x: number,
  y: number
): RgbColor {
  const px = clamp(Math.round(x), 0, imgW - 1);
  const py = clamp(Math.round(y), 0, imgH - 1);
  const idx = (py * imgW + px) * 4;
  return { r: data[idx], g: data[idx + 1], b: data[idx + 2] };
}

function colorDist(a: RgbColor, b: RgbColor): number {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

function medianColor(colors: RgbColor[]): RgbColor {
  if (colors.length === 0) return { r: 255, g: 255, b: 255 };
  const rs = colors.map((c) => c.r).sort((a, b) => a - b);
  const gs = colors.map((c) => c.g).sort((a, b) => a - b);
  const bs = colors.map((c) => c.b).sort((a, b) => a - b);
  const mid = Math.floor(colors.length / 2);
  return { r: rs[mid], g: gs[mid], b: bs[mid] };
}

function sampleBlockColors(
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  pageH: number,
  scale: number,
  x0: number,
  yBottom: number,
  x1: number,
  yTop: number
): { bgColor: RgbColor; textColor: RgbColor } {
  const cx0 = x0 * scale;
  const cx1 = x1 * scale;
  const cy0 = (pageH - yTop) * scale;
  const cy1 = (pageH - yBottom) * scale;

  const bgSamples: RgbColor[] = [];
  const pad = 2.5 * scale;
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sx = cx0 + (cx1 - cx0) * t;
    const sy = cy0 + (cy1 - cy0) * t;
    bgSamples.push(getPixel(imgData, imgW, imgH, sx, cy0 - pad));
    bgSamples.push(getPixel(imgData, imgW, imgH, sx, cy1 + pad));
    bgSamples.push(getPixel(imgData, imgW, imgH, cx0 - pad, sy));
    bgSamples.push(getPixel(imgData, imgW, imgH, cx1 + pad, sy));
  }
  const bgColor = medianColor(bgSamples);

  const fgCandidates: Array<{ color: RgbColor; dist: number }> = [];
  const stepX = Math.max(1, (cx1 - cx0) / 28);
  const stepY = Math.max(1, (cy1 - cy0) / 14);

  for (let y = cy0; y <= cy1; y += stepY) {
    for (let x = cx0; x <= cx1; x += stepX) {
      const c = getPixel(imgData, imgW, imgH, x, y);
      const dist = colorDist(c, bgColor);
      if (dist > 36) {
        fgCandidates.push({ color: c, dist });
      }
    }
  }

  let textColor: RgbColor;
  if (fgCandidates.length > 0) {
    fgCandidates.sort((a, b) => b.dist - a.dist);
    const coreCount = Math.max(1, Math.ceil(fgCandidates.length * 0.4));
    textColor = medianColor(fgCandidates.slice(0, coreCount).map((f) => f.color));
  } else {
    const bgLuma = 0.299 * bgColor.r + 0.587 * bgColor.g + 0.114 * bgColor.b;
    textColor = bgLuma > 135 ? { r: 24, g: 24, b: 27 } : { r: 255, g: 255, b: 255 };
  }

  return { bgColor, textColor };
}

/**
 * Checks whether a horizontal or vertical table border line exists inside the rendered page image
 * between two regions, preventing table cells from being merged across borders.
 */
function hasHorizontalBorderBetween(
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  pageH: number,
  scale: number,
  x0: number,
  x1: number,
  lowerYBottom: number,
  upperYBottom: number
): boolean {
  const cyStart = Math.round((pageH - upperYBottom) * scale);
  const cyEnd = Math.round((pageH - lowerYBottom) * scale);
  const cxStart = clamp(Math.round(x0 * scale), 0, imgW - 1);
  const cxEnd = clamp(Math.round(x1 * scale), cxStart + 1, imgW - 1);
  if (cyEnd <= cyStart + 1) return false;

  const sampleXs = 12;
  for (let y = Math.max(1, cyStart); y <= Math.min(imgH - 2, cyEnd); y++) {
    let strongCount = 0;
    for (let s = 0; s < sampleXs; s++) {
      const x = cxStart + ((cxEnd - cxStart) * s) / (sampleXs - 1);
      const cur = getPixel(imgData, imgW, imgH, x, y);
      const above = getPixel(imgData, imgW, imgH, x, y - 2);
      if (colorDist(cur, above) > 42) {
        strongCount++;
      }
    }
    if (strongCount >= sampleXs * 0.75) return true;
  }
  return false;
}

function hasVerticalBorderBetween(
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  pageH: number,
  scale: number,
  xStart: number,
  xEnd: number,
  yBottom: number,
  yTop: number
): boolean {
  const cxStart = clamp(Math.round(xStart * scale), 1, imgW - 2);
  const cxEnd = clamp(Math.round(xEnd * scale), cxStart, imgW - 2);
  const cyStart = clamp(Math.round((pageH - yTop) * scale), 0, imgH - 1);
  const cyEnd = clamp(Math.round((pageH - yBottom) * scale), cyStart + 1, imgH - 1);
  if (cxEnd <= cxStart) return false;

  const sampleYs = 8;
  for (let x = cxStart; x <= cxEnd; x++) {
    let strongCount = 0;
    for (let s = 0; s < sampleYs; s++) {
      const y = cyStart + ((cyEnd - cyStart) * s) / (sampleYs - 1);
      const cur = getPixel(imgData, imgW, imgH, x, y);
      const left = getPixel(imgData, imgW, imgH, x - 2, y);
      if (colorDist(cur, left) > 42) {
        strongCount++;
      }
    }
    if (strongCount >= sampleYs * 0.75) return true;
  }
  return false;
}

/**
 * Checks whether a target rectangular area on the original page is clean uniform background
 * (no graphics, lines, photos, or existing text blocks) so mirrored RTL text can move there safely.
 */
function isCleanTargetBox(
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  pageH: number,
  scale: number,
  targetX0: number,
  targetYBottom: number,
  targetX1: number,
  targetYTop: number,
  expectedBg: RgbColor,
  allBlocks: TextBlock[],
  selfBlock: TextBlock
): boolean {
  // Check overlap against other text blocks
  for (const other of allBlocks) {
    if (other === selfBlock) continue;
    const xOverlap = Math.min(targetX1, other.x1) - Math.max(targetX0, other.x0);
    const yOverlap = Math.min(targetYTop, other.yTop) - Math.max(targetYBottom, other.yBottom);
    if (xOverlap > -4 && yOverlap > -2) {
      return false;
    }
  }

  // Check pixel uniformity inside the destination box (ignoring selfBlock's own erased pixels)
  const cx0 = clamp(targetX0 * scale, 0, imgW - 1);
  const cx1 = clamp(targetX1 * scale, cx0 + 1, imgW - 1);
  const cy0 = clamp((pageH - targetYTop) * scale, 0, imgH - 1);
  const cy1 = clamp((pageH - targetYBottom) * scale, cy0 + 1, imgH - 1);

  const selfX0Px = (selfBlock.x0 - 2) * scale;
  const selfX1Px = (selfBlock.x1 + 2) * scale;
  const selfY0Px = (pageH - (selfBlock.yTop + 2)) * scale;
  const selfY1Px = (pageH - (selfBlock.yBottom - 2)) * scale;

  const stepX = Math.max(2, (cx1 - cx0) / 14);
  const stepY = Math.max(2, (cy1 - cy0) / 6);
  for (let y = cy0; y <= cy1; y += stepY) {
    for (let x = cx0; x <= cx1; x += stepX) {
      if (x >= selfX0Px && x <= selfX1Px && y >= selfY0Px && y <= selfY1Px) {
        continue;
      }
      const c = getPixel(imgData, imgW, imgH, x, y);
      if (colorDist(c, expectedBg) > 26) {
        return false;
      }
    }
  }
  return true;
}

function hasBorderNearEdge(
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  pageH: number,
  scale: number,
  bgColor: RgbColor,
  x0: number,
  yBottom: number,
  x1: number,
  yTop: number
): { left: boolean; right: boolean; top: boolean; bottom: boolean } {
  const cx0 = x0 * scale;
  const cx1 = x1 * scale;
  const cyTop = (pageH - yTop) * scale;
  const cyBot = (pageH - yBottom) * scale;
  const midX = (cx0 + cx1) / 2;
  const midY = (cyTop + cyBot) / 2;

  return {
    left: colorDist(getPixel(imgData, imgW, imgH, cx0 - 2 * scale, midY), bgColor) > 45,
    right: colorDist(getPixel(imgData, imgW, imgH, cx1 + 2 * scale, midY), bgColor) > 45,
    top: colorDist(getPixel(imgData, imgW, imgH, midX, cyTop - 2 * scale), bgColor) > 45,
    bottom: colorDist(getPixel(imgData, imgW, imgH, midX, cyBot + 2 * scale), bgColor) > 45,
  };
}

function hexToRgb(hex: string, fallback: RgbColor): RgbColor {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function wrapArabicLines(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }

  return lines.length > 0 ? lines : [text];
}

function renderArabicTextPng(
  text: string,
  boxWidthPt: number,
  boxHeightPt: number,
  fontSizePt: number,
  isBold: boolean,
  textColor: RgbColor,
  align: "right" | "center"
): Buffer {
  ensureArabicFonts();
  const normalized = normalizeArabicRtl(text);
  const dpiScale = 3;
  const pxW = Math.max(12, Math.ceil(boxWidthPt * dpiScale));
  const pxH = Math.max(12, Math.ceil(boxHeightPt * dpiScale));

  const canvas = createCanvas(pxW, pxH);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, pxW, pxH);
  ctx.direction = "rtl";
  ctx.textBaseline = "top";
  ctx.fillStyle = `rgb(${textColor.r}, ${textColor.g}, ${textColor.b})`;

  let currentPt = Math.max(6.2, fontSizePt);
  let lines: string[] = [];
  let lineHeightPx = currentPt * 1.24 * dpiScale;

  for (let attempt = 0; attempt < 12; attempt++) {
    const fontPx = currentPt * dpiScale;
    ctx.font = `${isBold ? "bold" : "normal"} ${fontPx}px "NotoSansArabic", "DejaVuSans", sans-serif`;
    lines = wrapArabicLines(ctx, normalized, pxW - 4 * dpiScale);
    const leadingFactor = lines.length === 1 ? 1.14 : 1.28;
    lineHeightPx = fontPx * leadingFactor;
    const totalH = lines.length * lineHeightPx;
    if (totalH <= pxH + 3 * dpiScale || currentPt <= 6.2) {
      break;
    }
    currentPt = Math.max(6.2, currentPt * 0.9);
  }

  ctx.textAlign = align === "center" ? "center" : "right";
  const anchorX = align === "center" ? pxW / 2 : pxW - 1.5 * dpiScale;
  const totalTextH = lines.length * lineHeightPx;
  const startY = Math.max(0, (pxH - totalTextH) / 2);

  for (let i = 0; i < lines.length; i++) {
    const lineStr = normalizeArabicRtl(lines[i]);
    ctx.fillText(lineStr, anchorX, startY + i * lineHeightPx);
  }

  return canvas.toBuffer("image/png");
}

function groupSpansIntoLines(
  spans: RawSpan[],
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  pageH: number,
  renderScale: number
): TextLine[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => b.yBottom - a.yBottom || a.x0 - b.x0);
  const lines: TextLine[] = [];

  for (const s of sorted) {
    let targetLine: TextLine | null = null;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 10); i--) {
      const candidate = lines[i];
      const tol = Math.max(candidate.fontSize, s.fontSize) * 0.42;
      if (Math.abs(candidate.yBottom - s.yBottom) <= tol) {
        targetLine = candidate;
        break;
      }
    }

    if (!targetLine) {
      lines.push({
        spans: [s],
        text: s.str,
        x0: s.x0,
        x1: s.x1,
        yBottom: s.yBottom,
        yTop: s.yBottom + s.fontSize * 1.15,
        fontSize: s.fontSize,
        isBold: s.isBold,
      });
    } else {
      targetLine.spans.push(s);
    }
  }

  const finalized: TextLine[] = [];
  for (const line of lines) {
    line.spans.sort((a, b) => a.x0 - b.x0);
    let currentGroup: RawSpan[] = [line.spans[0]];

    for (let i = 1; i < line.spans.length; i++) {
      const prev = line.spans[i - 1];
      const curr = line.spans[i];
      const gap = curr.x0 - prev.x1;
      const columnSplitThreshold = Math.max(prev.fontSize, curr.fontSize) * 1.35;
      const borderBetween =
        gap > 2 &&
        hasVerticalBorderBetween(
          imgData,
          imgW,
          imgH,
          pageH,
          renderScale,
          prev.x1,
          curr.x0,
          Math.min(prev.yBottom, curr.yBottom),
          Math.max(prev.yBottom + prev.fontSize, curr.yBottom + curr.fontSize)
        );
      if (gap > columnSplitThreshold || borderBetween) {
        finalized.push(buildLineFromSpans(currentGroup));
        currentGroup = [curr];
      } else {
        currentGroup.push(curr);
      }
    }
    finalized.push(buildLineFromSpans(currentGroup));
  }

  return finalized;
}

function buildLineFromSpans(spans: RawSpan[]): TextLine {
  let text = spans[0].str;
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1];
    const curr = spans[i];
    const gap = curr.x0 - prev.x1;
    const needsSpace =
      !text.endsWith(" ") &&
      !curr.str.startsWith(" ") &&
      gap > Math.min(prev.fontSize, curr.fontSize) * 0.14;
    text += (needsSpace ? " " : "") + curr.str;
  }

  const x0 = Math.min(...spans.map((s) => s.x0));
  const x1 = Math.max(...spans.map((s) => s.x1));
  const yBottom = spans.reduce((acc, s) => acc + s.yBottom, 0) / spans.length;
  const maxFont = Math.max(...spans.map((s) => s.fontSize));
  const boldChars = spans.filter((s) => s.isBold).reduce((a, s) => a + s.str.length, 0);
  const totalChars = spans.reduce((a, s) => a + s.str.length, 0);

  return {
    spans,
    text: text.trim(),
    x0,
    x1,
    yBottom,
    yTop: yBottom + maxFont * 1.12,
    fontSize: maxFont,
    isBold: boldChars > totalChars * 0.5,
  };
}

function mergeLinesIntoBlocks(
  lines: TextLine[],
  pageW: number,
  pageH: number,
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  renderScale: number
): TextBlock[] {
  const ordered = [...lines].sort((a, b) => b.yBottom - a.yBottom || a.x0 - b.x0);
  const rawGroups: TextLine[][] = [];

  for (const line of ordered) {
    if (!line.text) continue;
    let matched = false;
    for (let i = rawGroups.length - 1; i >= Math.max(0, rawGroups.length - 6); i--) {
      const grp = rawGroups[i];
      const prev = grp[grp.length - 1];
      const vGap = prev.yBottom - line.yBottom;
      const sameStyle =
        Math.abs(prev.fontSize - line.fontSize) <= 1.2 && prev.isBold === line.isBold;
      const closeVertically = vGap > 0 && vGap <= prev.fontSize * 1.42;
      const horizOverlap =
        Math.min(prev.x1, line.x1) - Math.max(prev.x0, line.x0) > -prev.fontSize * 1.2;
      const similarLeftOrCenter =
        Math.abs(prev.x0 - line.x0) <= prev.fontSize * 1.8 ||
        Math.abs((prev.x0 + prev.x1) / 2 - (line.x0 + line.x1) / 2) <= prev.fontSize * 1.6;

      if (sameStyle && closeVertically && horizOverlap && similarLeftOrCenter) {
        const crossedBorder = hasHorizontalBorderBetween(
          imgData,
          imgW,
          imgH,
          pageH,
          renderScale,
          Math.max(prev.x0, line.x0),
          Math.min(prev.x1, line.x1),
          line.yTop,
          prev.yBottom
        );
        if (!crossedBorder) {
          grp.push(line);
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      rawGroups.push([line]);
    }
  }

  const blocks: TextBlock[] = [];
  for (const grp of rawGroups) {
    const x0 = Math.min(...grp.map((l) => l.x0));
    const x1 = Math.max(...grp.map((l) => l.x1));
    const yBottom = Math.min(...grp.map((l) => l.yBottom));
    const yTop = Math.max(...grp.map((l) => l.yTop));
    const fontSize = grp[0].fontSize;
    const isBold = grp[0].isBold;
    const text = grp.map((l) => l.text).join(" ").replace(/\s+/g, " ").trim();

    const { bgColor, textColor } = sampleBlockColors(
      imgData,
      imgW,
      imgH,
      pageH,
      renderScale,
      x0,
      yBottom,
      x1,
      yTop
    );

    const centerOffset = Math.abs((x0 + x1) / 2 - pageW / 2);
    const isCentered = grp.length === 1 && centerOffset < pageW * 0.08 && x1 - x0 < pageW * 0.7;

    blocks.push({
      text,
      x0,
      x1,
      yBottom,
      yTop,
      fontSize,
      isBold,
      bgColor,
      textColor,
      align: isCentered ? "center" : "right",
    });
  }

  return blocks;
}

type RtlPlacement = {
  x0: number;
  x1: number;
  yBottom: number;
  yTop: number;
  fontSize: number;
  isBold: boolean;
  align: "right" | "center";
};

function computeMedianFontSize(blocks: TextBlock[]): number {
  const candidates = blocks.filter((b) => b.text.length >= 12).map((b) => b.fontSize);
  const list = candidates.length > 0 ? candidates : blocks.map((b) => b.fontSize);
  if (list.length === 0) return 11;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Computes intelligent Arabic RTL placement & sizing for every block:
 * - Headings: ignore English alignment/narrow width, anchor to the FAR RIGHT of the page,
 *   widen leftward across clean space, and enhance Arabic heading scale & bold weight.
 * - Left-aligned body/labels: mirror cleanly to the right side with extra horizontal breathing room.
 * - Borderless 2-column rows: swap LTR -> RTL.
 * - Bordered table cells: stay cleanly inside their gridlines right-aligned.
 */
function computeRtlPlacements(
  blocks: TextBlock[],
  pageW: number,
  pageH: number,
  imgData: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  renderScale: number
): Map<TextBlock, RtlPlacement> {
  const placements = new Map<TextBlock, RtlPlacement>();
  if (blocks.length === 0) return placements;

  const medianBodyFont = computeMedianFontSize(blocks);
  const minLeft = Math.min(...blocks.map((b) => b.x0));
  const maxRight = Math.max(...blocks.map((b) => b.x1));
  const pageLeftSafe = clamp(minLeft, 18, 56);
  const farRightEdge = clamp(Math.max(maxRight, pageW - minLeft), pageW * 0.86, pageW - 18);

  const defaultFor = (b: TextBlock, x0 = b.x0, x1 = b.x1): RtlPlacement => ({
    x0,
    x1,
    yBottom: b.yBottom,
    yTop: b.yTop,
    fontSize: b.fontSize,
    isBold: b.isBold,
    align: b.align,
  });

  // Detect multi-block horizontal rows (same baseline band)
  const rows: TextBlock[][] = [];
  const sortedByY = [...blocks].sort((a, b) => b.yBottom - a.yBottom || a.x0 - b.x0);
  for (const b of sortedByY) {
    let placedInRow = false;
    for (const r of rows) {
      const ref = r[0];
      const yOverlap = Math.min(ref.yTop, b.yTop) - Math.max(ref.yBottom, b.yBottom);
      if (yOverlap > Math.min(ref.fontSize, b.fontSize) * 0.35) {
        r.push(b);
        placedInRow = true;
        break;
      }
    }
    if (!placedInRow) rows.push([b]);
  }

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    row.sort((a, b) => a.x0 - b.x0);

    // Case 1: Single standalone block in this horizontal band
    if (row.length === 1) {
      const b = row[0];
      const blockW = b.x1 - b.x0;
      const isHeading =
        b.fontSize >= medianBodyFont * 1.15 ||
        (b.isBold && b.text.length <= 130 && b.fontSize >= medianBodyFont * 0.96);

      if (isHeading) {
        // Ignore English alignment/width: anchor heading to FAR RIGHT with generous Arabic width & strong scale
        const desiredRight = farRightEdge;
        let bestX1 = b.x1;
        let bestX0 = b.x0;

        // Check if far-right edge itself is clean for this heading's height
        const boostedFont = clamp(Math.max(b.fontSize * 1.14, medianBodyFont * 1.38), 13.5, 28);
        const origH = b.yTop - b.yBottom;
        const neededH = Math.max(origH, boostedFont * 1.32);

        // Compute vertical room without overlapping adjacent rows
        const aboveRowBottom = rIdx > 0 ? Math.min(...rows[rIdx - 1].map((n) => n.yBottom)) : pageH - 10;
        const belowRowTop = rIdx + 1 < rows.length ? Math.max(...rows[rIdx + 1].map((n) => n.yTop)) : 10;
        const extraH = Math.max(0, neededH - origH);
        const expandTop = Math.min(extraH * 0.6, Math.max(0, aboveRowBottom - b.yTop - 3));
        const expandBot = Math.min(extraH - expandTop, Math.max(0, b.yBottom - belowRowTop - 3));
        const destYTop = b.yTop + expandTop;
        const destYBottom = b.yBottom - expandBot;

        // Probe widest clean horizontal span anchored at desiredRight (far right)
        const minTargetW = Math.min(pageW - pageLeftSafe * 2, Math.max(blockW * 1.5, pageW * 0.68));
        const candidateWidths = [
          desiredRight - pageLeftSafe,
          minTargetW,
          Math.max(blockW * 1.25, pageW * 0.45),
          blockW,
        ];

        let placedFarRight = false;
        for (const wTry of candidateWidths) {
          const tryX1 = desiredRight;
          const tryX0 = clamp(tryX1 - wTry, pageLeftSafe, tryX1 - 24);
          if (
            isCleanTargetBox(
              imgData,
              imgW,
              imgH,
              pageH,
              renderScale,
              tryX0,
              b.yBottom,
              tryX1,
              b.yTop,
              b.bgColor,
              blocks,
              b
            )
          ) {
            bestX0 = tryX0;
            bestX1 = tryX1;
            placedFarRight = true;
            break;
          }
        }

        // If desiredRight overlaps an illustration/badge on the right, keep rightmost clean edge
        if (!placedFarRight) {
          bestX1 = b.x1;
          bestX0 = b.x0;
        }

        placements.set(b, {
          x0: bestX0,
          x1: bestX1,
          yBottom: destYBottom,
          yTop: destYTop,
          fontSize: boostedFont,
          isBold: true,
          align: "right",
        });
        continue;
      }

      const isLeftHeavy = b.x0 < pageW * 0.35 && b.x1 < pageW * 0.88 && b.align !== "center";
      if (isLeftHeavy) {
        const mirroredX1 = clamp(pageW - b.x0, b.x1, farRightEdge);
        const wideWidth = Math.min(mirroredX1 - pageLeftSafe, Math.max(blockW * 1.25, blockW + 40));
        const wideX0 = clamp(mirroredX1 - wideWidth, pageLeftSafe, mirroredX1 - 12);
        const tightX0 = clamp(mirroredX1 - blockW, pageLeftSafe, mirroredX1 - 8);

        if (
          isCleanTargetBox(
            imgData,
            imgW,
            imgH,
            pageH,
            renderScale,
            wideX0,
            b.yBottom,
            mirroredX1,
            b.yTop,
            b.bgColor,
            blocks,
            b
          )
        ) {
          placements.set(b, defaultFor(b, wideX0, mirroredX1));
          continue;
        }
        if (
          isCleanTargetBox(
            imgData,
            imgW,
            imgH,
            pageH,
            renderScale,
            tightX0,
            b.yBottom,
            mirroredX1,
            b.yTop,
            b.bgColor,
            blocks,
            b
          )
        ) {
          placements.set(b, defaultFor(b, tightX0, mirroredX1));
          continue;
        }
      }
      placements.set(b, defaultFor(b));
      continue;
    }

    // Case 2: Multi-column row (check if columns are borderless so we can swap LTR -> RTL cleanly)
    let hasBorders = false;
    for (let i = 1; i < row.length; i++) {
      if (
        hasVerticalBorderBetween(
          imgData,
          imgW,
          imgH,
          pageH,
          renderScale,
          row[i - 1].x1,
          row[i].x0,
          Math.min(row[i - 1].yBottom, row[i].yBottom),
          Math.max(row[i - 1].yTop, row[i].yTop)
        )
      ) {
        hasBorders = true;
        break;
      }
    }

    if (!hasBorders && row.length === 2 && colorDist(row[0].bgColor, row[1].bgColor) < 25) {
      const left = row[0];
      const right = row[1];
      const leftW = left.x1 - left.x0;
      const rightW = right.x1 - right.x0;
      const rowLeft = left.x0;
      const rowRight = right.x1;
      if (rowRight - leftW > rowLeft + rightW + 6) {
        placements.set(left, defaultFor(left, rowRight - leftW, rowRight));
        placements.set(right, defaultFor(right, rowLeft, rowLeft + rightW));
        continue;
      }
    }

    // Bordered table cells: keep inside cell boxes to preserve table gridlines & column widths cleanly
    for (const b of row) {
      placements.set(b, defaultFor(b));
    }
  }

  return placements;
}

async function drawScannedOrGraphicBlocks(
  pdfLibDoc: PDFDocument,
  libPage: ReturnType<PDFDocument["getPages"]>[number],
  blocks: ScannedPdfBlock[],
  pageW: number,
  pageH: number,
  offsetX: number,
  offsetY: number,
  imgData: Uint8ClampedArray,
  canvasW: number,
  canvasH: number,
  renderScale: number
) {
  for (const b of blocks) {
    const x0 = clamp((b.xmin / 1000) * pageW, 0, pageW);
    const x1 = clamp((b.xmax / 1000) * pageW, x0 + 10, pageW);
    const yTop = clamp(pageH - (b.ymin / 1000) * pageH, 8, pageH);
    const yBottom = clamp(pageH - (b.ymax / 1000) * pageH, 0, yTop - 6);
    const w = x1 - x0;
    const h = yTop - yBottom;

    const { bgColor: sampledBg, textColor: sampledText } = sampleBlockColors(
      imgData,
      canvasW,
      canvasH,
      pageH,
      renderScale,
      x0,
      yBottom,
      x1,
      yTop
    );
    const bg = hexToRgb(b.bgColor, sampledBg);
    const fg = hexToRgb(b.textColor, sampledText);

    libPage.drawRectangle({
      x: offsetX + x0 - 0.5,
      y: offsetY + yBottom - 0.5,
      width: w + 1,
      height: h + 1,
      color: rgb(bg.r / 255, bg.g / 255, bg.b / 255),
    });

    const estFontPt = clamp(h * 0.66, 7.2, 22);
    const pngBuf = renderArabicTextPng(
      b.arabic,
      w,
      h,
      estFontPt,
      b.isBold,
      fg,
      b.align === "center" ? "center" : "right"
    );
    const embeddedImg = await pdfLibDoc.embedPng(pngBuf);
    libPage.drawImage(embeddedImg, {
      x: offsetX + x0,
      y: offsetY + yBottom,
      width: w,
      height: h,
    });
  }
}

export async function translatePdf(
  buffer: Buffer,
  onProgress?: (fraction: number, label: string) => void,
  bilingual = false
): Promise<Buffer> {
  ensureArabicFonts();
  onProgress?.(0.02, "جاري تحليل صفحات PDF...");

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const pdfJsDoc = await loadingTask.promise;
  const pdfLibDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const pdfLibPages = pdfLibDoc.getPages();

  const numPages = Math.min(pdfJsDoc.numPages, pdfLibPages.length);
  const renderScale = 1.5;

  const pendingPages: Array<{
    pIdx: number;
    libPage: (typeof pdfLibPages)[number];
    pageW: number;
    pageH: number;
    offsetX: number;
    offsetY: number;
    blocks: TextBlock[];
    hasGraphics: boolean;
    pngBase64: string | null;
    imgData: Uint8ClampedArray;
    canvasW: number;
    canvasH: number;
    spanTexts: string[];
  }> = [];

  const scannedPending: Array<{
    pIdx: number;
    libPage: (typeof pdfLibPages)[number];
    pageW: number;
    pageH: number;
    offsetX: number;
    offsetY: number;
    pngBase64: string;
    imgData: Uint8ClampedArray;
    canvasW: number;
    canvasH: number;
  }> = [];

  for (let pIdx = 0; pIdx < numPages; pIdx++) {
    onProgress?.(
      0.02 + (pIdx / Math.max(1, numPages)) * 0.05,
      numPages > 1 ? `جاري تحليل الصفحة (${pIdx + 1} من ${numPages})...` : "جاري تحليل المستند..."
    );
    const jsPage = await pdfJsDoc.getPage(pIdx + 1);
    const libPage = pdfLibPages[pIdx];
    const viewport1x = jsPage.getViewport({ scale: 1.0 });
    const renderViewport = jsPage.getViewport({ scale: renderScale });

    const canvas = createCanvas(
      Math.max(1, Math.ceil(renderViewport.width)),
      Math.max(1, Math.ceil(renderViewport.height))
    );
    const ctx = canvas.getContext("2d");

    await jsPage.render({
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport: renderViewport,
      canvas: canvas as unknown as HTMLCanvasElement,
    }).promise;

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const textContent = await jsPage.getTextContent();
    const styles = textContent.styles ?? {};

    // Check operator list for embedded images, vector charts, or complex diagrams (ignore simple table borders)
    let hasGraphics = false;
    try {
      const opList = await jsPage.getOperatorList();
      let pathOps = 0;
      for (const fn of opList.fnArray) {
        if (
          fn === pdfjsLib.OPS.paintImageXObject ||
          fn === pdfjsLib.OPS.paintInlineImageXObject ||
          fn === pdfjsLib.OPS.paintFormXObjectBegin
        ) {
          hasGraphics = true;
          break;
        }
        if (fn === pdfjsLib.OPS.constructPath) {
          pathOps++;
        }
      }
      if (pathOps > 40) hasGraphics = true;
    } catch {
      hasGraphics = false;
    }

    const spans: RawSpan[] = [];
    for (const rawItem of textContent.items) {
      if (!("str" in rawItem) || !rawItem.str || !rawItem.str.trim()) continue;
      const tx = rawItem.transform as number[];
      const fontSize = Math.max(
        6,
        Math.hypot(tx[0], tx[1]) || Math.hypot(tx[2], tx[3]) || rawItem.height || 10
      );
      const x0 = tx[4];
      const yBottom = tx[5];
      const width = Math.max(fontSize * 0.4, rawItem.width || rawItem.str.length * fontSize * 0.5);
      const fontName = rawItem.fontName || "";
      const fontFamily = styles[fontName]?.fontFamily || "";
      const isBold = /bold|black|heavy|semibold|demi/i.test(`${fontName} ${fontFamily}`);

      spans.push({
        str: rawItem.str,
        x0,
        x1: x0 + width,
        yBottom,
        fontSize,
        isBold,
      });
    }

    const cropBox = libPage.getCropBox() || libPage.getMediaBox();
    const offsetX = cropBox.x;
    const offsetY = cropBox.y;

    if (spans.length === 0) {
      scannedPending.push({
        pIdx,
        libPage,
        pageW: viewport1x.width,
        pageH: viewport1x.height,
        offsetX,
        offsetY,
        pngBase64: canvas.toBuffer("image/png").toString("base64"),
        imgData,
        canvasW: canvas.width,
        canvasH: canvas.height,
      });
      continue;
    }

    const lines = groupSpansIntoLines(
      spans,
      imgData,
      canvas.width,
      canvas.height,
      viewport1x.height,
      renderScale
    );
    const blocks = mergeLinesIntoBlocks(
      lines,
      viewport1x.width,
      viewport1x.height,
      imgData,
      canvas.width,
      canvas.height,
      renderScale
    );

    pendingPages.push({
      pIdx,
      libPage,
      pageW: viewport1x.width,
      pageH: viewport1x.height,
      offsetX,
      offsetY,
      blocks,
      hasGraphics,
      pngBase64: hasGraphics ? canvas.toBuffer("image/png").toString("base64") : null,
      imgData,
      canvasW: canvas.width,
      canvasH: canvas.height,
      spanTexts: spans.map((s) => s.str),
    });
  }

  // Process scanned / image-only PDF pages concurrently (up to 3 at a time)
  if (scannedPending.length > 0) {
    let scannedDone = 0;
    let nextScan = 0;
    const scanWorker = async () => {
      while (nextScan < scannedPending.length) {
        const sp = scannedPending[nextScan++];
        const scannedBlocks = await extractAndTranslateScannedPage(sp.pngBase64);
        await drawScannedOrGraphicBlocks(
          pdfLibDoc,
          sp.libPage,
          scannedBlocks,
          sp.pageW,
          sp.pageH,
          sp.offsetX,
          sp.offsetY,
          sp.imgData,
          sp.canvasW,
          sp.canvasH,
          renderScale
        );
        scannedDone++;
        onProgress?.(
          0.08 + (scannedDone / scannedPending.length) * 0.72,
          scannedPending.length > 1
            ? `ترجمة الصفحات المصورة (${scannedDone} من ${scannedPending.length})...`
            : "ترجمة الصفحة المصورة..."
        );
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, scannedPending.length) }, () => scanWorker()));
  }

  const flatTexts: string[] = [];
  for (const p of pendingPages) {
    for (const b of p.blocks) {
      flatTexts.push(b.text);
    }
  }

  if (flatTexts.length > 0) {
    onProgress?.(0.08, "جاري ترجمة النصوص إلى العربية...");
    const translatedFlat = await translateBatch(flatTexts, (f, subLabel) =>
      onProgress?.(0.08 + f * 0.72, subLabel || "جاري ترجمة النصوص إلى العربية...")
    );

    let cursor = 0;
    for (let idx = 0; idx < pendingPages.length; idx++) {
      const p = pendingPages[idx];
      const pageLabel = numPages > 1 ? ` (${p.pIdx + 1} من ${numPages})` : "";
      onProgress?.(
        0.81 + (idx / Math.max(1, pendingPages.length)) * 0.08,
        `جاري تنسيق الصفحة${pageLabel}...`
      );

      const placements = computeRtlPlacements(
        p.blocks,
        p.pageW,
        p.pageH,
        p.imgData,
        p.canvasW,
        p.canvasH,
        renderScale
      );

      for (const block of p.blocks) {
        const translated = translatedFlat[cursor++];
        if (!translated || !/\p{L}/u.test(block.text)) continue;

        const borders = hasBorderNearEdge(
          p.imgData,
          p.canvasW,
          p.canvasH,
          p.pageH,
          renderScale,
          block.bgColor,
          block.x0,
          block.yBottom,
          block.x1,
          block.yTop
        );

        const padLeft = borders.left ? 0.2 : 1.5;
        const padRight = borders.right ? 0.2 : 1.5;
        const padBottom = borders.bottom ? 0.2 : block.fontSize * 0.22;
        const padTop = borders.top ? 0.2 : block.fontSize * 0.14;

        // 1. Cleanly erase original text box without eating table gridlines
        const origRectX = Math.max(0, block.x0 - padLeft);
        const origRectY = Math.max(0, block.yBottom - padBottom);
        const origRectW = Math.min(p.pageW - origRectX, block.x1 - block.x0 + padLeft + padRight);
        const origRectH = Math.max(
          block.fontSize * 1.25,
          block.yTop - block.yBottom + padBottom + padTop
        );

        p.libPage.drawRectangle({
          x: p.offsetX + origRectX,
          y: p.offsetY + origRectY,
          width: origRectW,
          height: origRectH,
          color: rgb(block.bgColor.r / 255, block.bgColor.g / 255, block.bgColor.b / 255),
        });

        // 2. Render Arabic RTL text in the computed RTL target rectangle (far-right boosted headings + mirrored body)
        const targetPos = placements.get(block);
        const destX0 = targetPos ? targetPos.x0 : block.x0;
        const destX1 = targetPos ? targetPos.x1 : block.x1;
        const destYBottom = targetPos ? targetPos.yBottom : block.yBottom;
        const destYTop = targetPos ? targetPos.yTop : block.yTop;
        const destFontSize = targetPos ? targetPos.fontSize : block.fontSize;
        const destIsBold = targetPos ? targetPos.isBold : block.isBold;
        const destAlign = targetPos ? targetPos.align : block.align;

        const destRectX = Math.max(0, destX0 - padLeft);
        const destRectW = Math.min(p.pageW - destRectX, destX1 - destX0 + padLeft + padRight);
        const destRectY = Math.max(0, destYBottom - padBottom);
        const destRectH = Math.max(
          destFontSize * 1.25,
          destYTop - destYBottom + padBottom + padTop
        );

        const pngBuf = renderArabicTextPng(
          translated,
          destRectW,
          destRectH,
          destFontSize,
          destIsBold,
          block.textColor,
          destAlign
        );
        const embeddedImg = await pdfLibDoc.embedPng(pngBuf);
        p.libPage.drawImage(embeddedImg, {
          x: p.offsetX + destRectX,
          y: p.offsetY + destRectY,
          width: destRectW,
          height: destRectH,
        });
      }
    }
  }

  // Translate embedded chart/diagram/theme/image labels concurrently (up to 3 at a time)
  const graphicPages = pendingPages.filter((p) => p.hasGraphics && p.pngBase64);
  if (graphicPages.length > 0) {
    onProgress?.(0.88, "جاري ترجمة نصوص الرسومات والسمات...");
    let gDone = 0;
    let nextG = 0;
    const gWorker = async () => {
      while (nextG < graphicPages.length) {
        const gp = graphicPages[nextG++];
        try {
          const graphicBlocks = await extractAndTranslateGraphicLabels(gp.pngBase64!, gp.spanTexts);
          if (graphicBlocks.length > 0) {
            await drawScannedOrGraphicBlocks(
              pdfLibDoc,
              gp.libPage,
              graphicBlocks,
              gp.pageW,
              gp.pageH,
              gp.offsetX,
              gp.offsetY,
              gp.imgData,
              gp.canvasW,
              gp.canvasH,
              renderScale
            );
          }
        } catch {
          // Non-fatal if graphic label extraction skips a page
        }
        gDone++;
        onProgress?.(
          0.88 + (gDone / graphicPages.length) * 0.05,
          "جاري ترجمة نصوص الرسومات والسمات..."
        );
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, graphicPages.length) }, () => gWorker()));
  }

  onProgress?.(0.94, "جاري تجهيز ملف PDF النهائي...");
  await loadingTask.destroy();

  if (bilingual) {
    const transBytes = await pdfLibDoc.save();
    const transDoc = await PDFDocument.load(transBytes, { ignoreEncryption: true });
    const origDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const bilingualDoc = await PDFDocument.create();

    const pairCount = Math.min(origDoc.getPageCount(), transDoc.getPageCount());
    const origEmbeddedPages = await bilingualDoc.embedPages(origDoc.getPages().slice(0, pairCount));
    const transEmbeddedPages = await bilingualDoc.embedPages(transDoc.getPages().slice(0, pairCount));

    const gap = 16;
    for (let i = 0; i < pairCount; i++) {
      const oPage = origEmbeddedPages[i];
      const tPage = transEmbeddedPages[i];
      const totalW = oPage.width + gap + tPage.width;
      const totalH = Math.max(oPage.height, tPage.height);
      const widePage = bilingualDoc.addPage([totalW, totalH]);

      widePage.drawRectangle({
        x: 0,
        y: 0,
        width: totalW,
        height: totalH,
        color: rgb(1, 1, 1),
      });
      widePage.drawPage(oPage, {
        x: 0,
        y: totalH - oPage.height,
        width: oPage.width,
        height: oPage.height,
      });
      widePage.drawLine({
        start: { x: oPage.width + gap / 2, y: 12 },
        end: { x: oPage.width + gap / 2, y: totalH - 12 },
        thickness: 1,
        color: rgb(214 / 255, 228 / 255, 218 / 255),
      });
      widePage.drawPage(tPage, {
        x: oPage.width + gap,
        y: totalH - tPage.height,
        width: tPage.width,
        height: tPage.height,
      });
    }

    const bilingualBytes = await bilingualDoc.save();
    onProgress?.(0.95, "جاري تجهيز المعاينة...");
    return Buffer.from(bilingualBytes);
  }

  const outBytes = await pdfLibDoc.save();
  onProgress?.(0.95, "جاري تجهيز المعاينة...");
  return Buffer.from(outBytes);
}

export async function buildPdfPreviewHtml(buffer: Buffer): Promise<string> {
  ensureArabicFonts();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const pdfJsDoc = await loadingTask.promise;
  const maxPreviewPages = Math.min(pdfJsDoc.numPages, 15);
  const pageImgs: string[] = [];

  for (let i = 1; i <= maxPreviewPages; i++) {
    const page = await pdfJsDoc.getPage(i);
    const vp = page.getViewport({ scale: 1.15 });
    const canvas = createCanvas(
      Math.max(1, Math.ceil(vp.width)),
      Math.max(1, Math.ceil(vp.height))
    );
    const ctx = canvas.getContext("2d");
    await page.render({
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport: vp,
      canvas: canvas as unknown as HTMLCanvasElement,
    }).promise;

    const b64 = canvas.toBuffer("image/png").toString("base64");
    pageImgs.push(
      `<div class="page-wrap"><div class="page-label">صفحة ${i} من ${pdfJsDoc.numPages}</div><img src="data:image/png;base64,${b64}" alt="صفحة ${i}" /></div>`
    );
  }

  await loadingTask.destroy();

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 16px;
    background: #f2f7f3;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Geeza Pro", system-ui, sans-serif;
  }
  .page-wrap {
    max-width: 1120px;
    margin: 0 auto 18px;
    background: #ffffff;
    border: 1px solid #d6e4da;
    border-radius: 14px;
    padding: 10px;
  }
  .page-label {
    font-size: 12px;
    color: #5f7366;
    margin-bottom: 8px;
    text-align: center;
  }
  img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 8px;
  }
</style>
</head>
<body>${pageImgs.join("")}</body>
</html>`;
}
