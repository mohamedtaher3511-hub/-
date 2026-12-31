import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { translateLocalDocument } from "../src/lib/localDocTranslator.ts";
import { isLikelyScannedPdf, ScannedPdfError } from "../src/lib/pdfScannedCheck.ts";

const mockDict = new Map([
  ["Hello world", "مرحبا بالعالم"],
  ["Title Heading", "عنوان رئيسي"],
  ["First item", "العنصر الأول"],
  ["Name", "الاسم"],
  ["Role", "الدور"],
  ["Alice", "أليس"],
  ["Engineer", "مهندسة"],
  ["Quarterly Report", "التقرير الربع سنوي"],
  ["Slide Title", "عنوان الشريحة"],
  ["Key metric", "مؤشر رئيسي"],
  ["Revenue", "الإيرادات"],
  ["Summary", "الملخص"],
]);

const fakeMlKit = async (texts) => ({
  translations: texts.map((t) => mockDict.get(t.trim()) ?? `TR:${t}`),
  cancelled: false,
});

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

test("localDocTranslator translates TXT preserving blank lines and bilingual mode", async () => {
  const input = "Hello world\n\nTitle Heading\n12345";
  const single = await translateLocalDocument({
    data: enc(input),
    filename: "notes.txt",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
  });
  assert.equal(single.cancelled, false);
  assert.equal(single.outputFilename, "notes_translated_ar.txt");
  assert.equal(dec(single.outputBytes), "مرحبا بالعالم\n\nعنوان رئيسي\n12345");

  const bi = await translateLocalDocument({
    data: enc("Hello world"),
    filename: "notes.txt",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: true,
    translateBatch: fakeMlKit,
  });
  assert.equal(bi.outputFilename, "notes_translated_ar_bilingual.txt");
  assert.equal(dec(bi.outputBytes), "Hello world\nمرحبا بالعالم");
});

test("localDocTranslator preserves Markdown prefixes and CSV quoting", async () => {
  const md = await translateLocalDocument({
    data: enc("# Title Heading\n- First item"),
    filename: "readme.md",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
  });
  assert.equal(dec(md.outputBytes), "# عنوان رئيسي\n- العنصر الأول");

  const csv = await translateLocalDocument({
    data: enc("Name,Role\nAlice,Engineer"),
    filename: "team.csv",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
  });
  assert.equal(dec(csv.outputBytes), "الاسم,الدور\nأليس,مهندسة");
  assert.ok(csv.previewHtml?.includes("<table>"));
});

test("localDocTranslator translates HTML, sets dir=rtl, skips scripts, and sanitizes preview", async () => {
  const html =
    '<!DOCTYPE html><html><body><h1>Title Heading</h1><p>Hello world</p><script>alert(1)</script></body></html>';
  const res = await translateLocalDocument({
    data: enc(html),
    filename: "page.html",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
  });
  const out = dec(res.outputBytes);
  assert.ok(out.includes('dir="rtl"'));
  assert.ok(out.includes('lang="ar"'));
  assert.ok(out.includes("عنوان رئيسي"));
  assert.ok(out.includes("مرحبا بالعالم"));
  assert.ok(out.includes("alert(1)"), "Original script text must not be sent through translator");
  assert.ok(!res.previewHtml?.includes("<script"), "Preview HTML must strip <script> tags");
});

test("localDocTranslator translates DOCX preserving structure and adding RTL XML tags", async () => {
  const zip = new JSZip();
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
     <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
       <w:body>
         <w:p><w:r><w:t>Quarterly Report</w:t></w:r></w:p>
         <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Revenue</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
       </w:body>
     </w:document>`
  );
  const inputBytes = await zip.generateAsync({ type: "uint8array" });

  const res = await translateLocalDocument({
    data: inputBytes,
    filename: "report.docx",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
  });

  assert.equal(res.outputFilename, "report_translated_ar.docx");
  const outZip = await JSZip.loadAsync(res.outputBytes);
  const docXml = await outZip.file("word/document.xml").async("string");
  assert.ok(docXml.includes("التقرير الربع سنوي"));
  assert.ok(docXml.includes("الإيرادات"));
  assert.ok(docXml.includes("w:bidi"), "DOCX RTL paragraph bidi tag must be added");
  assert.ok(docXml.includes("w:rtl"), "DOCX RTL run tag must be added");
  assert.ok(res.previewHtml?.includes("<table>"));
  assert.ok(res.originalPreviewHtml?.includes("Quarterly Report"));
});

test("localDocTranslator translates PPTX and XLSX with RTL flags", async () => {
  const pptx = new JSZip();
  pptx.file(
    "ppt/slides/slide1.xml",
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
       <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide Title</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
     </p:sld>`
  );
  const pptxRes = await translateLocalDocument({
    data: await pptx.generateAsync({ type: "uint8array" }),
    filename: "deck.pptx",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
  });
  const outPptx = await JSZip.loadAsync(pptxRes.outputBytes);
  const slideXml = await outPptx.file("ppt/slides/slide1.xml").async("string");
  assert.ok(slideXml.includes("عنوان الشريحة"));
  assert.ok(slideXml.includes('rtl="1"'));

  const xlsx = new JSZip();
  xlsx.file(
    "xl/sharedStrings.xml",
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
       <si><t>Key metric</t></si>
       <si><t>Summary</t></si>
     </sst>`
  );
  xlsx.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
       <sheetViews><sheetView workbookViewId="0"/></sheetViews>
       <sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData>
     </worksheet>`
  );
  const xlsxRes = await translateLocalDocument({
    data: await xlsx.generateAsync({ type: "uint8array" }),
    filename: "sheet.xlsx",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
  });
  const outXlsx = await JSZip.loadAsync(xlsxRes.outputBytes);
  const ssXml = await outXlsx.file("xl/sharedStrings.xml").async("string");
  const wsXml = await outXlsx.file("xl/worksheets/sheet1.xml").async("string");
  assert.ok(ssXml.includes("مؤشر رئيسي"));
  assert.ok(ssXml.includes("الملخص"));
  assert.ok(wsXml.includes('rightToLeft="1"'));
});

test("localDocTranslator rejects corrupted ZIP, unsupported format, and honors cancellation", async () => {
  await assert.rejects(
    () =>
      translateLocalDocument({
        data: enc("not-a-zip-file"),
        filename: "broken.docx",
        sourceLang: "en",
        targetLang: "ar",
        targetRtl: true,
        bilingual: false,
        translateBatch: fakeMlKit,
      }),
    /تالف|غير صالح/
  );

  await assert.rejects(
    () =>
      translateLocalDocument({
        data: enc("abc"),
        filename: "archive.zip",
        sourceLang: "en",
        targetLang: "ar",
        targetRtl: true,
        bilingual: false,
        translateBatch: fakeMlKit,
      }),
    /غير مدعومة/
  );

  const cancelled = await translateLocalDocument({
    data: enc("Hello world"),
    filename: "notes.txt",
    sourceLang: "en",
    targetLang: "ar",
    targetRtl: true,
    bilingual: false,
    translateBatch: fakeMlKit,
    isCancelled: () => true,
  });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.outputBytes.byteLength, 0);
});

test("isLikelyScannedPdf detects image-only PDFs accurately", () => {
  assert.equal(isLikelyScannedPdf(0, 3, true), true);
  assert.equal(isLikelyScannedPdf(12, 4, true), true);
  assert.equal(isLikelyScannedPdf(180, 2, true), false);
  const err = new ScannedPdfError(5, 0);
  assert.equal(err.code, "SCANNED_PDF_REQUIRES_OCR");
  assert.ok(err.message.includes("OCR"));
});

test("Android Gradle config supports 32-bit ARM (armeabi-v7a) and ML Kit Translate", () => {
  const gradle = fs.readFileSync(path.resolve("android/app/build.gradle"), "utf8");
  assert.ok(gradle.includes("armeabi-v7a"), "build.gradle must include armeabi-v7a ABI");
  assert.ok(gradle.includes("arm64-v8a"), "build.gradle must include arm64-v8a ABI");
  assert.ok(gradle.includes("com.google.mlkit:translate"), "build.gradle must include ML Kit Translate");

  const manifest = fs.readFileSync(path.resolve("android/app/src/main/AndroidManifest.xml"), "utf8");
  assert.ok(manifest.includes('android:largeHeap="true"'), "Manifest should enable largeHeap for low-RAM docs");
  assert.ok(manifest.includes("<queries>"), "Manifest should declare <queries> for Android 11+ open/share");

  const mainAct = fs.readFileSync(
    path.resolve("android/app/src/main/java/com/mostanad/translator/MainActivity.java"),
    "utf8"
  );
  assert.ok(mainAct.includes("OfflineTranslatorPlugin.class"), "MainActivity must register OfflineTranslatorPlugin");

  const plugin = fs.readFileSync(
    path.resolve("android/app/src/main/java/com/mostanad/translator/OfflineTranslatorPlugin.java"),
    "utf8"
  );
  assert.ok(plugin.includes("ACTION_OPEN_DOCUMENT"), "Plugin must use Android SAF picker");
  assert.ok(plugin.includes("RELATIVE_PATH"), "Plugin must use MediaStore RELATIVE_PATH");
  assert.ok(plugin.includes("MODEL_NOT_DOWNLOADED"), "Plugin must reject missing ML Kit models honestly");
  assert.ok(plugin.includes("TranslateLanguage.ENGLISH.equals"), "Plugin must treat ML Kit English as built-in");
});
