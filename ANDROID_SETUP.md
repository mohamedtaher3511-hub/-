# إعداد وتشغيل تطبيق Android المحلي (ترجمة) — Offline-First

يحتوي هذا المستودع على تطبيق Android أصلي عبر **Capacitor 7** (`android/`) يعمل **محلياً دون إنترنت ودون خادم خارجي** أثناء اختيار الملفات وترجمتها وحفظها، مع إبقاء محرك الويب (Express + Google Gemini) متاحاً كخيار منفصل لنسخة الويب فقط.

## 1. كيف يعمل التطبيق على Android بدون إنترنت؟

- **اختيار الملفات محلياً (SAF):** يستخدم `ACTION_OPEN_DOCUMENT` لفتح مدير ملفات الهاتف وقراءة الملفات من الذاكرة الداخلية أو بطاقة SD حتى بدون إنترنت.
- **الترجمة المحلية (Google ML Kit On-Device Translation):**
  - يتم تضمين حزمة `com.google.mlkit:translate:17.0.3` مع دعم معماريات **32-bit ARM (`armeabi-v7a`)** و`arm64-v8a` و`x86` و`x86_64`.
  - اللغة **الإنجليزية** مدمجة في محرك ML Kit ولا تحتاج إلى تنزيل.
  - اللغات الأخرى (مثل العربية `ar`، الفرنسية `fr`، الإسبانية `es` وغيرها) تُنزَّل **مرة واحدة فقط** عبر صفحة **نماذج اللغات (النماذج)** داخل التطبيق، وتُحفظ على الجهاز ولا تُحذف عند الإغلاق.
  - بعد تنزيل النموذج المطلوب، لا يتم إرسال محتوى المستند إلى أي خادم.
  - إذا لم يكن النموذج محمّلاً، يرفض التطبيق الترجمة برسالة واضحة وزر يفتح صفحة نماذج اللغات مباشرة (لا يعرض نجاحاً وهمياً ولا ينفّذ تنزيلاً خفياً).
- **الحفاظ على المستندات والصيغ:**
  - `.txt`, `.md`, `.csv`, `.html`, `.htm`, `.docx`, `.pptx`, `.xlsx`: استخراج محلي عبر `JSZip` + `@xmldom/xmldom`، الحفاظ على البنية والألوان والجداول واتجاه RTL (`w:bidi`, `w:rtl`, `rtl="1"`, `rightToLeft="1"`)، وإعادة بناء نفس الصيغة دون تعديل الملف الأصلي.
  - `.pdf`: استخراج ومعالجة صفحة بصفحة باستخدام عامل `pdf.worker.min.mjs` المضمّن محلياً (بدون CDN) و`pdf-lib` مع تشكيل عربي أصلي عبر Chromium Canvas ودقة متوازنة لحماية الذاكرة على أجهزة 32-bit.
  - **ملفات PDF المصوّرة (Scanned PDFs):** يكتشفها التطبيق صراحة ويخبر المستخدم بالحاجة إلى محرك OCR محلي دون ترجمة وهمية.
- **الحفظ التلقائي والفتح والمشاركة:**
  - بعد نجاح الترجمة يُحفظ الملف تلقائياً في `Downloads/ترجمة/` عبر **Android MediaStore + `RELATIVE_PATH`** (Android 10+) أو `Downloads/ترجمة/` مع `MediaScannerConnection` و`FileProvider` (Android 6–9)، بدون سؤال المستخدم عن مجلد الحفظ في كل مرة.
  - مثال اسم الملف الناتج: `document_translated_ar.pdf` (أو `_bilingual` عند تفعيل ثنائي اللغة).
  - تظهر أزرار **فتح الملف** و**مشاركة** و**معاينة** مباشرة بعد الحفظ.

## 2. هل `VITE_API_BASE_URL` مطلوب لبناء APK؟

- **لا.** يمكن ترك `VITE_API_BASE_URL` فارغاً تماماً لبناء نسخة Android المحلية الكاملة.
- يُستخدم `VITE_API_BASE_URL` فقط في حال أردت لاحقاً ربط خادم ويب HTTPS خارجي اختيارياً.
- لا يتم تضمين `GEMINI_API_KEY` داخل التطبيق أو ملف APK إطلاقاً.

## 3. رفع التعديلات وبناء APK عبر GitHub Actions

نظراً لعدم وجود `git` / `gh` أو Java / Android SDK داخل بيئة التطوير الحالية، نفّذ الأوامر التالية من جهازك:

```bash
git checkout -b feat/android-capacitor-app
git add .
git commit -m "feat: offline-first Android ML Kit translation, SAF picker, MediaStore auto-save, and 32-bit ARM support"
git push -u origin feat/android-capacitor-app
```

بعد ذلك:
1. افتح تبويب **Actions** على GitHub → يعمل `.github/workflows/android-apk.yml` تلقائياً.
2. يتحقق الـ Workflow من:
   - `npm run lint` و`npm test` (الاختبارات المحلية واختبارات API).
   - `npm run build` و`npx cap sync android`.
   - بناء `app-debug.apk` عبر Gradle (Java 21 + Android SDK 35).
   - وجود مكتبات `lib/armeabi-v7a/` داخل APK لدعم أجهزة 32-bit ARM.
3. نزّل `mostanad-translator-debug-apk` من **Artifacts**.

## 4. ما تم التحقق منه هنا وما ينتظر بيئة Android

- **تم التحقق منها محلياً (Node 22):**
  - فحص TypeScript وبناء Vite ومزامنة أصول Capacitor داخل `android/app/src/main/assets/public/`.
  - عدم وجود أي مفاتيح `AIza...` داخل الحزمة المبنية.
  - اختبارات وحدة حقيقية للمحرك المحلي (`TXT`, `MD`, `CSV`, `HTML`, `DOCX`, `PPTX`, `XLSX`, وضع ثنائي اللغة، وسوم RTL، اكتشاف PDF المصوّر، الملفات التالفة، الإلغاء).
- **ينتظر GitHub Actions / هاتف Android فعلي:**
  - ترجمة Java/Gradle وبناء ملف `app-debug.apk`.
  - تثبيت APK على جهاز `armeabi-v7a` أو `arm64-v8a`.
  - اختبار تنزيل نموذج ML Kit لأول مرة ثم قطع الإنترنت وتجربة SAF + الترجمة + `Downloads/ترجمة/` + فتح الملف ومشاركته فعلياً.
