import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedClient;
}

function hasTranslatableLetters(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return /\p{L}/u.test(trimmed);
}

function isPurelyArabicOrNeutral(text: string): boolean {
  const stripped = text.replace(/\[\[\/?\d+\]\]/g, "").trim();
  if (!stripped) return true;
  const withoutArabicLetters = stripped.replace(/\p{Script=Arabic}+/gu, "");
  const hasNonArabicLetter = /\p{L}/u.test(withoutArabicLetters);
  return !hasNonArabicLetter;
}

/**
 * Ensures proper RTL BiDi isolation for Arabic text containing embedded Latin words,
 * numbers, dates, percentages, or parentheses.
 */
export function normalizeArabicRtl(text: string): string {
  if (!text) return text;
  let out = text.replace(
    /([A-Za-z0-9][A-Za-z0-9@._/:+\-]*[A-Za-z0-9%]|[A-Za-z]{2,})/g,
    (m) => `\u2066${m}\u2069`
  );
  if (/\p{Script=Arabic}/u.test(out) && !out.startsWith("\u200F")) {
    out = `\u200F${out}`;
  }
  return out;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`TIMEOUT: ${label} exceeded ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes("429") ||
        msg.includes("500") ||
        msg.includes("502") ||
        msg.includes("503") ||
        msg.includes("504") ||
        msg.includes("TIMEOUT") ||
        msg.includes("DEADLINE_EXCEEDED") ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("fetch failed") ||
        msg.includes("ECONNRESET") ||
        msg.includes("ETIMEDOUT") ||
        msg.includes("JSON");
      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 750 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

function stripJsonFences(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("```")) {
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  }
  return s;
}

function parseTranslationArray(rawText: string | undefined, items: string[]): string[] {
  const cleaned = stripJsonFences(rawText ?? "[]");
  const resultMap = new Map<number, string>();

  let parsed: Array<{ id: number; arabic: string }> | null = null;
  try {
    const candidate = JSON.parse(cleaned);
    if (Array.isArray(candidate)) {
      parsed = candidate;
    }
  } catch {
    // Attempt partial JSON object recovery if output was truncated mid-stream
    const recovered: Array<{ id: number; arabic: string }> = [];
    const objRe = /\{\s*"id"\s*:\s*(\d+)\s*,\s*"arabic"\s*:\s*"((?:\\.|[^"\\])*)"\s*\}/g;
    let m: RegExpExecArray | null;
    while ((m = objRe.exec(cleaned)) !== null) {
      try {
        const arabicStr = JSON.parse(`"${m[2]}"`) as string;
        recovered.push({ id: Number(m[1]), arabic: arabicStr });
      } catch {
        // Ignore malformed single entry
      }
    }
    if (recovered.length > 0) {
      parsed = recovered;
    } else {
      throw new Error("JSON parse failed for translation response");
    }
  }

  if (!parsed) {
    throw new Error("JSON response was not an array");
  }

  for (const entry of parsed) {
    if (entry && typeof entry.id === "number" && typeof entry.arabic === "string") {
      resultMap.set(entry.id, entry.arabic);
    }
  }

  if (resultMap.size === 0 && items.length > 0) {
    throw new Error("JSON response contained zero translated items");
  }

  return items.map((orig, idx) => resultMap.get(idx) ?? orig);
}

async function callJsonSchemaModel(
  model: string,
  thinkingLevel: ThinkingLevel,
  systemInstruction: string,
  contents: string,
  items: string[],
  timeoutMs = 32_000
): Promise<string[]> {
  const ai = getAiClient();
  const response = await withTimeout(
    ai.models.generateContent({
      model,
      contents,
      config: {
        thinkingConfig: { thinkingLevel },
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.INTEGER },
              arabic: { type: Type.STRING },
            },
            required: ["id", "arabic"],
          },
        },
      },
    }),
    timeoutMs,
    `${model} translate`
  );
  return parseTranslationArray(response.text, items);
}

/**
 * 3-Model Collaborative Translation Ensemble:
 * 1) Context & Terminology Translator (gemini-4-hydrogen, ThinkingLevel.LOW)
 * 2) High-Speed Parallel Structural & Graphic Translator (gemini-3.1-flash-lite, ThinkingLevel.MINIMAL)
 * 3) Arabic RTL & Linguistic Consistency Reviewer (gemini-4-hydrogen, ThinkingLevel.LOW)
 */
async function translateChunkWithEnsemble(
  items: string[],
  onStageEvent?: (subStep: "draft" | "review" | "done", label: string) => void
): Promise<string[]> {
  if (items.length === 0) return [];
  const payload = items.map((text, index) => ({ id: index, text }));
  const payloadStr = JSON.stringify(payload);

  const primaryInstruction =
    "You are Model 1 (Primary Context Translator). Translate every item's 'text' field into accurate, fluent Modern Standard Arabic.\n" +
    "RULES:\n" +
    "1. Return JSON array of {id, arabic} matching every input id.\n" +
    "2. Preserve exact [[0]]...[[/0]], [[1]]...[[/1]] wrapper tags around corresponding Arabic phrases.\n" +
    "3. Keep numbers, dates, URLs, emails, units, and standard acronyms accurate.";

  const secondaryInstruction =
    "You are Model 2 (Structural & Precision Translator). Produce crisp, faithful Arabic translations keeping exact [[n]]...[[/n]] tags, units, and numeric values intact. Return JSON array of {id, arabic}.";

  const reviewerInstruction =
    "You are Model 3 (Arabic Linguistic & RTL Reviewer). Given 'source', 'draftA', and 'draftB', pick or refine the single best natural Modern Standard Arabic translation for each item.\n" +
    "Preserve every [[n]]...[[/n]] formatting tag from source if present. Return JSON array of {id, arabic}.";

  const p1Raw = callJsonSchemaModel(
    "gemini-4-hydrogen",
    ThinkingLevel.LOW,
    primaryInstruction,
    payloadStr,
    items,
    12_000
  ).then((res) => {
    onStageEvent?.("draft", "ترجمة النصوص ومقارنة المسودات...");
    return res;
  });

  const p2 = withRetry(
    () =>
      callJsonSchemaModel(
        "gemini-3.1-flash-lite",
        ThinkingLevel.MINIMAL,
        secondaryInstruction,
        payloadStr,
        items,
        12_000
      ),
    2
  ).then((res) => {
    onStageEvent?.("draft", "ترجمة النصوص ومقارنة المسودات...");
    return res;
  });

  // Never let a slow Model 1 response stall the bar forever once fast Model 2 finishes:
  // wait at most 4.5s extra for Model 1 after Model 2 completes.
  let draftB: string[] | null = null;
  let draftA: string[] | null = null;

  const p1Settled = p1Raw
    .then((val) => ({ ok: true as const, val }))
    .catch((err) => ({ ok: false as const, err }));
  const p2Settled = p2
    .then((val) => ({ ok: true as const, val }))
    .catch((err) => ({ ok: false as const, err }));

  const first = await Promise.race([
    p1Settled.then((r) => ({ who: "p1" as const, r })),
    p2Settled.then((r) => ({ who: "p2" as const, r })),
  ]);

  if (first.who === "p2") {
    if (first.r.ok) {
      draftB = first.r.val;
      const p1Timed = await Promise.race([
        p1Settled,
        new Promise<{ ok: false; err: Error }>((resolve) =>
          setTimeout(() => resolve({ ok: false, err: new Error("p1 grace timeout") }), 3000)
        ),
      ]);
      if (p1Timed.ok) draftA = p1Timed.val;
    } else {
      const p1Res = await p1Settled;
      if (p1Res.ok) draftA = p1Res.val;
    }
  } else {
    if (first.r.ok) draftA = first.r.val;
    const p2Res = await p2Settled;
    if (p2Res.ok) draftB = p2Res.val;
  }

  if (!draftA && !draftB) {
    // Final split-half rescue pass with flash-lite before failing
    if (items.length > 3) {
      const mid = Math.ceil(items.length / 2);
      const [left, right] = await Promise.all([
        withRetry(
          () =>
            callJsonSchemaModel(
              "gemini-3.1-flash-lite",
              ThinkingLevel.MINIMAL,
              secondaryInstruction,
              JSON.stringify(items.slice(0, mid).map((text, index) => ({ id: index, text }))),
              items.slice(0, mid),
              15_000
            ),
          1
        ),
        withRetry(
          () =>
            callJsonSchemaModel(
              "gemini-3.1-flash-lite",
              ThinkingLevel.MINIMAL,
              secondaryInstruction,
              JSON.stringify(items.slice(mid).map((text, index) => ({ id: index, text }))),
              items.slice(mid),
              15_000
            ),
          1
        ),
      ]);
      onStageEvent?.("done", "اكتملت الترجمة والمراجعة");
      return [...left, ...right];
    }
    throw new Error("Translation failed after retries");
  }

  if (!draftA) {
    onStageEvent?.("done", "اكتملت الترجمة والمراجعة");
    return draftB!;
  }
  if (!draftB) {
    onStageEvent?.("done", "اكتملت الترجمة والمراجعة");
    return draftA;
  }

  // Only send items to Model 3 where Draft A & Draft B meaningfully differ (skips identical/short items for speed)
  const diffEntries: Array<{ origIdx: number; source: string; draftA: string; draftB: string }> = [];
  for (let idx = 0; idx < items.length; idx++) {
    const a = (draftA[idx] ?? "").trim();
    const b = (draftB[idx] ?? "").trim();
    if (a !== b && (items[idx].length >= 20 || items[idx].includes(" "))) {
      diffEntries.push({ origIdx: idx, source: items[idx], draftA: a, draftB: b });
    }
  }

  if (diffEntries.length === 0) {
    onStageEvent?.("done", "اكتملت الترجمة والمراجعة");
    return draftA;
  }

  onStageEvent?.("review", "مراجعة الصياغة العربية وضبط RTL...");
  try {
    const reviewPayload = diffEntries.map((d, rIdx) => ({
      id: rIdx,
      source: d.source,
      draftA: d.draftA,
      draftB: d.draftB,
    }));
    const diffBase = diffEntries.map((d) => d.draftA);
    const reviewedDiffs = await callJsonSchemaModel(
      "gemini-3.1-flash-lite",
      ThinkingLevel.MINIMAL,
      reviewerInstruction,
      JSON.stringify(reviewPayload),
      diffBase,
      6_000
    );
    const merged = [...draftA];
    for (let rIdx = 0; rIdx < diffEntries.length; rIdx++) {
      if (reviewedDiffs[rIdx]) {
        merged[diffEntries[rIdx].origIdx] = reviewedDiffs[rIdx];
      }
    }
    onStageEvent?.("done", "اكتملت مراجعة الجزء");
    return merged;
  } catch {
    onStageEvent?.("done", "اكتملت مراجعة الجزء");
    return draftA;
  }
}

export async function translateBatch(
  texts: string[],
  onProgress?: (fraction: number, label?: string) => void
): Promise<string[]> {
  if (texts.length === 0) {
    onProgress?.(1);
    return [];
  }

  const uniqueIndexMap = new Map<string, number>();
  const uniqueItems: string[] = [];
  const outputMapping: Array<{ uniqueIdx: number; leading: string; trailing: string } | null> = [];

  for (const raw of texts) {
    if (!hasTranslatableLetters(raw) || isPurelyArabicOrNeutral(raw)) {
      outputMapping.push(null);
      continue;
    }
    const leadingMatch = raw.match(/^\s*/);
    const trailingMatch = raw.match(/\s*$/);
    const leading = leadingMatch ? leadingMatch[0] : "";
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const core = raw.trim();

    let uIdx = uniqueIndexMap.get(core);
    if (uIdx === undefined) {
      uIdx = uniqueItems.length;
      uniqueIndexMap.set(core, uIdx);
      uniqueItems.push(core);
    }
    outputMapping.push({ uniqueIdx: uIdx, leading, trailing });
  }

  if (uniqueItems.length === 0) {
    onProgress?.(1);
    return [...texts];
  }

  const chunks: Array<{ startIdx: number; items: string[] }> = [];
  let currentItems: string[] = [];
  let currentChars = 0;
  let startIdx = 0;

  for (let i = 0; i < uniqueItems.length; i++) {
    const item = uniqueItems[i];
    if (
      currentItems.length > 0 &&
      (currentItems.length >= 22 || currentChars + item.length > 3400)
    ) {
      chunks.push({ startIdx, items: currentItems });
      startIdx = i;
      currentItems = [];
      currentChars = 0;
    }
    currentItems.push(item);
    currentChars += item.length;
  }
  if (currentItems.length > 0) {
    chunks.push({ startIdx, items: currentItems });
  }

  const translatedUnique = new Array<string>(uniqueItems.length);
  const chunkProgress = new Array<number>(chunks.length).fill(0);
  const emitAggregateProgress = (label: string) => {
    const sum = chunkProgress.reduce((a, b) => a + b, 0);
    onProgress?.(Math.min(1, sum / chunks.length), label);
  };

  onProgress?.(0.02, "ترجمة النصوص بالذكاء الاصطناعي...");

  const CONCURRENCY = Math.min(2, chunks.length);
  let nextChunk = 0;

  const worker = async () => {
    while (nextChunk < chunks.length) {
      const idx = nextChunk++;
      const chunk = chunks[idx];
      const res = await translateChunkWithEnsemble(chunk.items, (subStep, label) => {
        if (subStep === "draft") {
          chunkProgress[idx] = Math.min(0.66, chunkProgress[idx] + 0.33);
        } else if (subStep === "review") {
          chunkProgress[idx] = Math.max(chunkProgress[idx], 0.72);
        } else {
          chunkProgress[idx] = 1;
        }
        emitAggregateProgress(label);
      });
      for (let j = 0; j < res.length; j++) {
        translatedUnique[chunk.startIdx + j] = res[j];
      }
      chunkProgress[idx] = 1;
      emitAggregateProgress("ترجمة النصوص بالذكاء الاصطناعي...");
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  onProgress?.(1, "اكتملت ترجمة النصوص");

  return texts.map((orig, idx) => {
    const mapInfo = outputMapping[idx];
    if (!mapInfo) return orig;
    const translated = translatedUnique[mapInfo.uniqueIdx] ?? orig.trim();
    return `${mapInfo.leading}${translated}${mapInfo.trailing}`;
  });
}

export type ScannedPdfBlock = {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
  arabic: string;
  bgColor: string;
  textColor: string;
  isBold: boolean;
  align: "right" | "center";
};

function parseScannedBlocksResponse(rawText: string | undefined): ScannedPdfBlock[] {
  const cleaned = stripJsonFences(rawText ?? "[]");
  const parsed = JSON.parse(cleaned) as Array<ScannedPdfBlock>;
  return Array.isArray(parsed)
    ? parsed.filter(
        (b) =>
          b &&
          typeof b.arabic === "string" &&
          b.arabic.trim().length > 0 &&
          Number.isFinite(b.ymin) &&
          Number.isFinite(b.xmin) &&
          Number.isFinite(b.ymax) &&
          Number.isFinite(b.xmax)
      )
    : [];
}

export async function extractAndTranslateScannedPage(
  pngBase64: string,
  graphicsOnlyPrompt?: string
): Promise<ScannedPdfBlock[]> {
  const ai = getAiClient();

  const instructionText =
    graphicsOnlyPrompt ||
    "Detect every text block or table cell on this document page (ignore pure decorative logos without readable text), translate its text into natural Arabic, and return its bounding box on a 0-1000 normalized scale along with its background hex color, text hex color, bold flag, and alignment ('right' or 'center').";

  const runOcr = async (model: string, thinkingLevel: ThinkingLevel): Promise<ScannedPdfBlock[]> => {
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: "image/png",
                data: pngBase64,
              },
            },
            { text: instructionText },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                ymin: { type: Type.NUMBER },
                xmin: { type: Type.NUMBER },
                ymax: { type: Type.NUMBER },
                xmax: { type: Type.NUMBER },
                arabic: { type: Type.STRING },
                bgColor: { type: Type.STRING },
                textColor: { type: Type.STRING },
                isBold: { type: Type.BOOLEAN },
                align: { type: Type.STRING },
              },
              required: [
                "ymin",
                "xmin",
                "ymax",
                "xmax",
                "arabic",
                "bgColor",
                "textColor",
                "isBold",
                "align",
              ],
            },
          },
        },
      }),
      36_000,
      `${model} vision`
    );
    return parseScannedBlocksResponse(response.text);
  };

  try {
    return await withRetry(() => runOcr("gemini-4-hydrogen", ThinkingLevel.LOW), 1);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const canFallback =
      msg.includes("429") ||
      msg.includes("RESOURCE_EXHAUSTED") ||
      msg.includes("503") ||
      msg.includes("500") ||
      msg.includes("TIMEOUT") ||
      msg.includes("JSON");
    if (!canFallback) {
      throw err;
    }
    return await withRetry(() => runOcr("gemini-3.1-flash-lite", ThinkingLevel.MINIMAL), 2);
  }
}

/**
 * Detects and translates text labels embedded inside charts, graphs, diagrams, infographics, and raster images
 * on PDF pages that also contain regular selectable text.
 */
export async function extractAndTranslateGraphicLabels(
  pngBase64: string,
  alreadyExtractedTexts: string[]
): Promise<ScannedPdfBlock[]> {
  const sampleExisting = alreadyExtractedTexts.slice(0, 75).join(" | ");
  const prompt =
    "Inspect ALL charts, bar/line/pie graphs, flowcharts, diagrams, themed callouts, infographics, and embedded images on this page. " +
    "Detect every readable text label inside those graphics — including chart titles, axis titles, category/tick labels, legend items, data callouts, badge captions, and diagram node labels — that was NOT part of regular body text. " +
    (sampleExisting
      ? `Skip exact body texts already translated: [${sampleExisting}]. `
      : "") +
    "Translate each graphic/theme label into natural concise Arabic (keeping numbers/units intact), and return its bounding box (0-1000 scale), background hex color, text hex color, isBold, and align ('right' or 'center'). Return [] if none.";

  return extractAndTranslateScannedPage(pngBase64, prompt);
}
