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

test("Android manifest enforces minimal permissions and secure network defaults", () => {
  const manifest = fs.readFileSync(path.resolve("android/app/src/main/AndroidManifest.xml"), "utf8");
  assert.ok(!manifest.includes("MANAGE_EXTERNAL_STORAGE"), "Must not request MANAGE_EXTERNAL_STORAGE");
  assert.ok(manifest.includes('android:usesCleartextTraffic="false"'), "Must disable cleartext HTTP traffic");
  assert.ok(manifest.includes('android:allowBackup="false"'), "Must disable insecure automatic cloud backup");
});

test("themeStore provides 12 built-in themes and accessible custom theme builder", async () => {
  const { BUILTIN_THEMES, buildCustomTheme, pickReadableTextColor, relativeLuminance } = await import(
    "../src/lib/themeStore.ts"
  );
  assert.equal(BUILTIN_THEMES.length, 12, "Must provide exactly 12 built-in themes");
  for (const requiredName of ["القهوة", "كريمي", "النعناع", "الغابة", "منتصف الليل", "الفحم", "العنبر", "الورق"]) {
    assert.ok(
      BUILTIN_THEMES.some((t) => t.nameAr === requiredName),
      `Missing built-in theme: ${requiredName}`
    );
  }
  assert.ok(BUILTIN_THEMES.some((t) => t.isDark), "Must include dark themes");
  assert.ok(BUILTIN_THEMES.some((t) => !t.isDark), "Must include light themes");

  const custom = buildCustomTheme({
    nameAr: "تجربة",
    canvas: "#101418",
    surface: "#1B2127",
    accent: "#38BDF8",
    isDark: true,
  });
  assert.equal(custom.isCustom, true);
  assert.ok(relativeLuminance(custom.accentFg) !== relativeLuminance(custom.accent));
  assert.ok(["#111513", "#FFFFFF"].includes(pickReadableTextColor("#000000")));
});

test("fontStore exposes 11 legally licensed Arabic & English fonts with minimal default", async () => {
  const { DEFAULT_FONT_ID, FONT_OPTIONS, resolveFontById } = await import("../src/lib/fontStore.ts");
  assert.equal(DEFAULT_FONT_ID, "sf-arabic");
  assert.equal(FONT_OPTIONS.length, 11, "Expected 11 licensed font options");
  for (const expected of ["Noto Sans Arabic", "Amiri", "Cairo", "Tajawal", "Roboto", "Inter", "Lato", "Open Sans", "Merriweather"]) {
    assert.ok(
      FONT_OPTIONS.some((f) => f.labelEn === expected || f.labelAr.includes(expected)),
      `Missing font: ${expected}`
    );
  }
  assert.equal(resolveFontById("missing-font-id").id, DEFAULT_FONT_ID);
});

test("ocrEngine supports Arabic & English, warns on blurry/empty scans, and bundles local WASM assets", async () => {
  const { OCR_LANGUAGES, OcrModelMissingError, extractLinesFromOcrData, translateCodeToOcrCode } = await import(
    "../src/lib/ocrEngine.ts"
  );
  assert.ok(OCR_LANGUAGES.some((l) => l.code === "ara"));
  assert.ok(OCR_LANGUAGES.some((l) => l.code === "eng"));
  assert.equal(translateCodeToOcrCode("ar"), "ara");
  assert.equal(translateCodeToOcrCode("en"), "eng");

  const missing = new OcrModelMissingError(["ara", "eng"]);
  assert.equal(missing.code, "OCR_MODEL_MISSING");
  assert.deepEqual(missing.missingCodes, ["ara", "eng"]);

  const empty = extractLinesFromOcrData({ text: "   ", confidence: 0, blocks: [] });
  assert.ok(empty.warning?.includes("لم يتم العثور"));

  const blurry = extractLinesFromOcrData({
    text: "Blurred line",
    confidence: 38,
    blocks: [{ paragraphs: [{ lines: [{ text: "Blurred line", confidence: 38, bbox: { x0: 1, y0: 2, x1: 50, y1: 18 } }] }] }],
  });
  assert.equal(blurry.lines.length, 1);
  assert.ok(blurry.warning?.includes("منخفضة"));

  assert.ok(fs.existsSync(path.resolve("public/ocr/worker.min.js")), "Bundled OCR worker missing");
  assert.ok(
    fs.existsSync(path.resolve("public/ocr/core/tesseract-core-lstm.wasm.js")),
    "Bundled OCR WASM core missing"
  );
});

test("supportConfig validates EGP amounts safely and VodafoneSupportCard never renders raw number", async () => {
  const { validateSupportAmountEgp, isSupportConfigured } = await import(
    "../src/lib/supportConfig.ts"
  );
  assert.equal(isSupportConfigured(), true);
  assert.equal(validateSupportAmountEgp("50").valid, true);
  assert.equal(validateSupportAmountEgp("١٠٠").amount, 100);
  assert.equal(validateSupportAmountEgp("0").valid, false);
  assert.equal(validateSupportAmountEgp("-20").valid, false);
  assert.equal(validateSupportAmountEgp("2").valid, false);
  assert.equal(validateSupportAmountEgp("99999").valid, false);
  assert.equal(validateSupportAmountEgp("abc").valid, false);

  const cardSrc = fs.readFileSync(path.resolve("src/components/VodafoneSupportCard.tsx"), "utf8");
  assert.ok(!cardSrc.includes("01036042088"), "UI component must not contain raw wallet digits");
  assert.ok(!cardSrc.includes("console.log"), "Support UI must not log wallet info");
  assert.ok(!cardSrc.includes("تم الدفع بنجاح"), "Must never fake payment success on button click");
  assert.ok(cardSrc.includes("هل أتممت التحويل؟"), "Must ask user for manual confirmation on return");
});

test("updateConfig strictly validates HTTPS update manifests and blocks tampering", async () => {
  const { APP_ID, isSafeHttpsUrl, validateUpdateManifest } = await import(
    "../src/lib/updateConfig.ts"
  );
  assert.equal(isSafeHttpsUrl("https://github.com/user/repo/releases/download/v1/app.apk"), true);
  assert.equal(isSafeHttpsUrl("http://github.com/app.apk"), false);
  assert.equal(isSafeHttpsUrl("https://localhost/app.apk"), false);
  assert.equal(isSafeHttpsUrl("https://192.168.1.1/app.apk"), false);
  assert.equal(isSafeHttpsUrl("javascript:alert(1)"), false);

  const validHash = "a".repeat(64);
  const ok = validateUpdateManifest({
    schemaVersion: 1,
    applicationId: APP_ID,
    versionCode: 4,
    versionName: "1.3",
    releaseDate: "2027-01-15",
    changelogAr: ["تحسين OCR"],
    apkUrl: "https://github.com/mohamedtaher3511-hub/-/releases/download/v1.3/app.apk",
    sha256: validHash,
    signerSha256: validHash,
  });
  assert.equal(ok.ok, true);

  const wrongApp = validateUpdateManifest({
    applicationId: "com.fake.app",
    versionCode: 4,
    versionName: "1.3",
    apkUrl: "https://example.com/a.apk",
    sha256: validHash,
  });
  assert.equal(wrongApp.ok, false);

  const missingSha = validateUpdateManifest({
    applicationId: APP_ID,
    versionCode: 4,
    versionName: "1.3",
    apkUrl: "https://example.com/a.apk",
    sha256: "",
  });
  assert.equal(missingSha.ok, false);

  const httpApk = validateUpdateManifest({
    applicationId: APP_ID,
    versionCode: 4,
    versionName: "1.3",
    apkUrl: "http://example.com/a.apk",
    sha256: validHash,
  });
  assert.equal(httpApk.ok, false);

  const manifestFile = JSON.parse(fs.readFileSync(path.resolve("public/update-manifest.json"), "utf8"));
  assert.equal(manifestFile.applicationId, APP_ID);
  assert.equal(manifestFile.versionCode, 3);
});

test("AppUpdaterPlugin enforces signature verification, path confinement, and minimal Android permissions", () => {
  const manifest = fs.readFileSync(path.resolve("android/app/src/main/AndroidManifest.xml"), "utf8");
  assert.ok(manifest.includes("REQUEST_INSTALL_PACKAGES"), "Must declare REQUEST_INSTALL_PACKAGES for official installer");
  assert.ok(manifest.includes("com.emeint.android.myservices"), "Must query Ana Vodafone package cleanly");
  assert.ok(!manifest.includes("CALL_PHONE"), "Must not request CALL_PHONE permission");
  assert.ok(!manifest.includes("SEND_SMS"), "Must not request SEND_SMS permission");
  assert.ok(!manifest.includes("QUERY_ALL_PACKAGES"), "Must not request QUERY_ALL_PACKAGES permission");

  const mainAct = fs.readFileSync(
    path.resolve("android/app/src/main/java/com/mostanad/translator/MainActivity.java"),
    "utf8"
  );
  assert.ok(mainAct.includes("AppUpdaterPlugin.class"), "MainActivity must register AppUpdaterPlugin");

  const updater = fs.readFileSync(
    path.resolve("android/app/src/main/java/com/mostanad/translator/AppUpdaterPlugin.java"),
    "utf8"
  );
  assert.ok(updater.includes("MessageDigest.isEqual"), "Must use constant-time hash/signature comparison");
  assert.ok(updater.includes("GET_SIGNING_CERTIFICATES"), "Must verify Android APK signing certificates");
  assert.ok(updater.includes("getCanonicalPath"), "Must enforce canonical path confinement before install");
  assert.ok(updater.includes("Intent.ACTION_DIAL"), "Must use ACTION_DIAL instead of silent calling");
  assert.ok(updater.includes("canRequestPackageInstalls"), "Must check Android 8+ install consent permission");
});

test("appIconStore includes all 4 user icons with image 1 as default and Android activity-aliases", async () => {
  const { PRESET_APP_ICONS, DEFAULT_APP_ICON_URL } = await import("../src/lib/appIconStore.ts");
  assert.equal(PRESET_APP_ICONS.length, 4, "Must include all 4 preset icons");
  assert.equal(DEFAULT_APP_ICON_URL, PRESET_APP_ICONS[0].url, "First image must be default icon");
  assert.ok(PRESET_APP_ICONS[0].url.includes("6f24820a.png"), "Default must be the first attached image");

  for (const preset of PRESET_APP_ICONS) {
    const filePath = path.resolve("public", preset.url.replace(/^\//, ""));
    assert.ok(fs.existsSync(filePath), `Preset icon file missing: ${filePath}`);
  }

  const manifest = fs.readFileSync(path.resolve("android/app/src/main/AndroidManifest.xml"), "utf8");
  for (const alias of [
    ".MainActivityAliasDefault",
    ".MainActivityAliasHappyLaugh",
    ".MainActivityAliasHappySmile",
    ".MainActivityAliasHappyOpen",
  ]) {
    assert.ok(manifest.includes(alias), `Missing Android launcher alias: ${alias}`);
  }
  const updater = fs.readFileSync(
    path.resolve("android/app/src/main/java/com/mostanad/translator/AppUpdaterPlugin.java"),
    "utf8"
  );
  assert.ok(updater.includes("setLauncherIconAlias"), "AppUpdaterPlugin must expose setLauncherIconAlias");
});



