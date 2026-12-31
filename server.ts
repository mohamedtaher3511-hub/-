import "dotenv/config";
import express from "express";
import multer from "multer";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import {
  buildOfficePreviewHtml,
  translateDocx,
  translateHtml,
  translatePlainText,
  translatePptx,
  translateXlsx,
} from "./server/officeTranslator.ts";
import { buildPdfPreviewHtml, translatePdf } from "./server/pdfTranslator.ts";

const PORT = 3000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES },
});

const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

type TranslationJob = {
  id: string;
  ext: string;
  progress: number; // 0..1
  stage: string;
  done: boolean;
  error: string | null;
  outputBuffer: Buffer | null;
  previewHtml: string | null;
  originalPreviewHtml: string | null;
  outputFilename: string;
  contentType: string;
  createdAt: number;
  emitter: EventEmitter;
};

const jobs = new Map<string, TranslationJob>();

// Periodically purge expired jobs (older than 10 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (now - job.createdAt > 10 * 60 * 1000) {
      job.outputBuffer = null;
      job.previewHtml = null;
      job.originalPreviewHtml = null;
      jobs.delete(id);
    }
  }
}, 60 * 1000).unref();

function formatTranslationError(err: unknown): { status: number; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("GEMINI_API_KEY")) {
    return {
      status: 500,
      message: "مفتاح Gemini API غير مهيأ على الخادم. يرجى إضافته في إعدادات الأسرار.",
    };
  }
  if (message.includes("RESOURCE_EXHAUSTED") || message.includes("429")) {
    return {
      status: 429,
      message: "تم تجاوز الحد المؤقت لطلبات الترجمة. يرجى المحاولة بعد قليل.",
    };
  }
  if (message.includes("API_KEY_INVALID") || message.includes("PERMISSION_DENIED")) {
    return {
      status: 403,
      message: "مفتاح Gemini API غير صالح. يرجى التحقق منه في إعدادات الأسرار.",
    };
  }
  return {
    status: 500,
    message: "تعذرت ترجمة المستند. تأكد من أن الملف سليم وغير محمي بكلمة مرور.",
  };
}

async function runTranslationForExtension(
  ext: string,
  buffer: Buffer,
  onProgress?: (fraction: number, label: string) => void,
  bilingual = false
): Promise<Buffer> {
  if (ext === ".pdf") return await translatePdf(buffer, onProgress, bilingual);
  if (ext === ".docx") return await translateDocx(buffer, onProgress, bilingual);
  if (ext === ".pptx") return await translatePptx(buffer, onProgress, bilingual);
  if (ext === ".xlsx") return await translateXlsx(buffer, onProgress, bilingual);
  if (ext === ".html" || ext === ".htm") return await translateHtml(buffer, onProgress, bilingual);
  return await translatePlainText(buffer, onProgress, bilingual);
}

async function buildAnyPreviewHtml(ext: string, buffer: Buffer): Promise<string | null> {
  if (ext === ".pdf") return await buildPdfPreviewHtml(buffer).catch(() => null);
  if (ext === ".docx" || ext === ".pptx" || ext === ".xlsx") {
    return await buildOfficePreviewHtml(ext, buffer).catch(() => null);
  }
  if (ext === ".html" || ext === ".htm") {
    return buffer.toString("utf-8");
  }
  return null;
}

async function startServer() {
  const app = express();

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  const handleUploadMiddleware: express.RequestHandler = (req, res, next) => {
    upload.single("file")(req, res, (err) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
          res.status(413).json({ error: "حجم الملف يتجاوز الحد المسموح (25 ميجابايت)." });
          return;
        }
        res.status(400).json({ error: "تعذر قراءة الملف المرفوع." });
        return;
      }
      next();
    });
  };

  // Generate sandbox-safe preview HTML for any uploaded original document (PDF/Word/PPTX/XLSX/HTML)
  app.post("/api/preview-original", handleUploadMiddleware, async (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "يرجى اختيار مستند." });
      return;
    }
    const rawName = Buffer.from(file.originalname, "latin1").toString("utf8");
    const ext = path.extname(path.basename(rawName)).toLowerCase();
    if (!MIME_BY_EXT[ext]) {
      res.status(400).json({ error: "صيغة الملف غير مدعومة." });
      return;
    }
    const html = await buildAnyPreviewHtml(ext, file.buffer);
    res.json({ html });
  });

  app.post("/api/translate/start", handleUploadMiddleware, (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "يرجى اختيار مستند للترجمة." });
      return;
    }

    const rawName = Buffer.from(file.originalname, "latin1").toString("utf8");
    const safeBaseName = path.basename(rawName);
    const ext = path.extname(safeBaseName).toLowerCase();
    const contentType = MIME_BY_EXT[ext];

    if (!contentType) {
      res.status(400).json({
        error: "صيغة الملف غير مدعومة. الصيغ المدعومة: PDF, Word, PowerPoint, Excel, HTML, TXT",
      });
      return;
    }

    const bilingual = req.body?.bilingual === "true";
    const stem = safeBaseName.slice(0, safeBaseName.length - ext.length) || "document";
    const outputFilename = `${stem}_${bilingual ? "bilingual" : "ar"}${ext}`;
    const jobId = crypto.randomUUID();

    const job: TranslationJob = {
      id: jobId,
      ext,
      progress: 0.02,
      stage: "تم استلام الملف",
      done: false,
      error: null,
      outputBuffer: null,
      previewHtml: null,
      originalPreviewHtml: null,
      outputFilename,
      contentType,
      createdAt: Date.now(),
      emitter: new EventEmitter(),
    };
    jobs.set(jobId, job);

    res.json({ jobId, outputFilename });

    // Generate original preview HTML concurrently without blocking translation
    const previewTimeout = <T,>(p: Promise<T>, ms = 12_000): Promise<T | null> =>
      Promise.race([
        p.catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
      ]);

    const origPreviewPromise = previewTimeout(buildAnyPreviewHtml(ext, file.buffer)).then((html) => {
      if (html) {
        job.originalPreviewHtml = html;
        job.emitter.emit("update");
      }
    });

    runTranslationForExtension(
      ext,
      file.buffer,
      (fraction, label) => {
        job.progress = Math.max(job.progress, Math.min(0.95, fraction));
        job.stage = label;
        job.emitter.emit("update");
      },
      bilingual
    )
      .then(async (outputBuffer) => {
        job.outputBuffer = outputBuffer;
        job.progress = Math.max(job.progress, 0.95);
        job.stage = "جاري تجهيز المعاينة...";
        job.emitter.emit("update");
        const [transPreview] = await Promise.all([
          previewTimeout(buildAnyPreviewHtml(ext, outputBuffer)),
          origPreviewPromise,
        ]);
        job.previewHtml = transPreview;
        job.progress = 1;
        job.stage = "اكتملت الترجمة";
        job.done = true;
        job.emitter.emit("update");
      })
      .catch((err: unknown) => {
        const formatted = formatTranslationError(err);
        console.error("Translation job error:", err);
        job.error = formatted.message;
        job.done = true;
        job.emitter.emit("update");
      });
  });

  app.get("/api/translate/status/:jobId", (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: "جلسة الترجمة غير موجودة أو انتهت صلاحيتها." });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      progress: job.progress,
      stage: job.stage,
      done: job.done,
      error: job.error,
      outputFilename: job.outputFilename,
      outputSizeBytes: job.outputBuffer?.length ?? null,
      hasVisualPreview: Boolean(job.previewHtml),
      hasOriginalPreview: Boolean(job.originalPreviewHtml),
    });
  });

  app.get("/api/translate/progress/:jobId", (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: "جلسة الترجمة غير موجودة أو انتهت صلاحيتها." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const sendSnapshot = () => {
      const payload = JSON.stringify({
        progress: job.progress,
        stage: job.stage,
        done: job.done,
        error: job.error,
        outputFilename: job.outputFilename,
        outputSizeBytes: job.outputBuffer?.length ?? null,
        hasVisualPreview: Boolean(job.previewHtml),
        hasOriginalPreview: Boolean(job.originalPreviewHtml),
      });
      res.write(`data: ${payload}\n\n`);
      if (job.done) {
        cleanup();
        res.end();
      }
    };

    const onUpdate = () => sendSnapshot();
    const keepAlive = setInterval(() => {
      res.write(": ping\n\n");
    }, 15000);

    const cleanup = () => {
      clearInterval(keepAlive);
      job.emitter.off("update", onUpdate);
    };

    job.emitter.on("update", onUpdate);
    req.on("close", cleanup);

    sendSnapshot();
  });

  app.get("/api/translate/preview/:jobId", (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);
    if (!job || !job.done || !job.previewHtml) {
      res.status(404).json({ error: "المعاينة غير متوفرة." });
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(job.previewHtml);
  });

  app.get("/api/translate/preview-original/:jobId", (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);
    if (!job || !job.originalPreviewHtml) {
      res.status(404).json({ error: "المعاينة الأصلية غير متوفرة." });
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(job.originalPreviewHtml);
  });

  app.get("/api/translate/result/:jobId", (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);
    if (!job || !job.done || !job.outputBuffer) {
      res.status(404).json({ error: "المستند المترجم غير متوفر." });
      return;
    }

    const encodedName = encodeURIComponent(job.outputFilename);
    res.setHeader("Content-Type", job.contentType);
    res.setHeader("Content-Length", String(job.outputBuffer.length));
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodedName}`);
    res.setHeader("X-Output-Filename", encodedName);
    res.send(job.outputBuffer);

    setTimeout(() => {
      job.outputBuffer = null;
      job.previewHtml = null;
      job.originalPreviewHtml = null;
      jobs.delete(jobId);
    }, 5 * 60 * 1000).unref();
  });

  app.post("/api/translate", handleUploadMiddleware, async (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "يرجى اختيار مستند للترجمة." });
      return;
    }

    const rawName = Buffer.from(file.originalname, "latin1").toString("utf8");
    const safeBaseName = path.basename(rawName);
    const ext = path.extname(safeBaseName).toLowerCase();
    const contentType = MIME_BY_EXT[ext];

    if (!contentType) {
      res.status(400).json({
        error: "صيغة الملف غير مدعومة. الصيغ المدعومة: PDF, Word, PowerPoint, Excel, HTML, TXT",
      });
      return;
    }

    const bilingual = req.body?.bilingual === "true";

    try {
      const outputBuffer = await runTranslationForExtension(ext, file.buffer, undefined, bilingual);
      const stem = safeBaseName.slice(0, safeBaseName.length - ext.length) || "document";
      const outFileName = `${stem}_${bilingual ? "bilingual" : "ar"}${ext}`;
      const encodedName = encodeURIComponent(outFileName);

      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodedName}`);
      res.setHeader("X-Output-Filename", encodedName);
      res.send(outputBuffer);
    } catch (err: unknown) {
      console.error("Translation error:", err instanceof Error ? err.message : String(err));
      const formatted = formatTranslationError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      plugins: [
        {
          name: "disable-hmr-websocket-client",
          enforce: "post",
          transform(code, id) {
            if (id.replace(/\\/g, "/").endsWith("/vite/dist/client/client.mjs")) {
              return code.replace(
                /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
                "const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });"
              );
            }
          },
        },
      ],
      server: {
        middlewareMode: true,
        ws: false,
        hmr: false,
        watch: null,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve("dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
