# إعداد وتشغيل مترجم المستندات برو (Android — ترجمة) — Offline-First + OCR

يحتوي هذا المستودع على تطبيق Android أصلي عبر **Capacitor 7** (`android/`) يعمل **محلياً دون إنترنت ودون خادم خارجي** أثناء اختيار الملفات والترجمة والتعرف الضوئي (OCR) وحفظ النتائج.

## 1. المزايا الأساسية المحلية (بدون إنترنت)

- **اختيار الملفات محلياً (SAF):** يستخدم `ACTION_OPEN_DOCUMENT` لفتح مدير ملفات الهاتف وقراءة الملفات من الذاكرة الداخلية أو بطاقة SD حتى بدون إنترنت.
- **الترجمة المحلية (Google ML Kit On-Device Translation):**
  - حزمة `com.google.mlkit:translate:17.0.3` مع **Universal APK** يدعم `armeabi-v7a` و`arm64-v8a` و`x86` و`x86_64`.
  - اللغة **الإنجليزية** مدمجة في محرك ML Kit ولا تحتاج إلى تنزيل.
  - اللغات الأخرى (مثل العربية `ar`، الفرنسية `fr`، الإسبانية `es` وغيرها) تُنزَّل **مرة واحدة فقط** عبر صفحة **نماذج اللغات (النماذج)** داخل التطبيق، وتُحفظ محلياً دون حذف عند الإغلاق.
- **التعرف الضوئي المحلي على النصوص (Offline OCR) لملفات PDF المصوّرة والكاميرا:**
  - محرك **Tesseract.js (LSTM)** مضمّن محلياً داخل التطبيق (`public/ocr/worker.min.js` + `public/ocr/core/tesseract-core-lstm.wasm.js` بحجم يقارب 3.9 MB دون الاعتماد على CDN).
  - يدعم **العربية** و**الإنجليزية** ولغات إضافية (`fr, de, es, tr, it, ru, fa`) تُنزَّل اختيارياً **مرة واحدة فقط** عبر تبويب **نماذج OCR** وتُحفظ داخل `IndexedDB`.
  - عند فتح ملف PDF مصوّر، يُكتشف تلقائياً وتُستخرج النصوص صفحة بصفحة مع عرض التقدم والتحذير عند الصور الضبابية أو الفارغة، ثم تُرسل النصوص إلى محرك الترجمة المحلي دون مغادرة الجهاز.
  - ملاحظة صادقة: اختيار Google ML Kit Text Recognition غير متاح للعربية، لذلك استُخدم Tesseract.js محلياً لتقديم دعم حقيقي للعربية دون إنترنت.
- **واجهة 6 تبويبات ثابتة (RTL / LTR):**
  - `ملفات`، `كلمات`، `مكتبتي`، `سكان`، `إعدادات`، `دعمي`.
- **الإعدادات:**
  - **اللغات والأنماط:** لغة الواجهة واتجاهها (`rtl`/`ltr`/`auto`)، اللغات الافتراضية، 12 نمطاً جاهزاً (فاتح وداكن) مع معاينة حية، وإنشاء/تعديل/حذف الأنماط المخصصة عبر `+ إضافة نمط`.
  - **الخطوط:** 11 خطاً عربياً وإنجليزياً بترخيص مفتوح (`Noto Sans Arabic`, `Noto Naskh Arabic`, `Amiri`, `Cairo`, `Tajawal`, `Inter`, `Roboto`, `Lato`, `Open Sans`, `Merriweather`) مع التحكم بالحجم (`13–20px`) والسماكة (عادي/عريض).
  - **أيقونة التطبيق:** عرض الأيقونة الحالية (`/pwa-512x512.png`) واختيار صورة من المعرض مع قص وتكبير/تصغير وحفظ محلي وإعادة ضبط. **توضيح نظام Android:** تغيير أيقونة الشاشة الرئيسية ديناميكياً من صورة عشوائية في المعرض غير مدعوم في Android (يتطلب `activity-alias` معدة مسبقاً وقت البناء)، لذلك تُطبّق الأيقونة المختارة داخل التطبيق فقط.
- **الحفظ التلقائي والفتح والمشاركة:**
  - يُحفظ الملف المترجم تلقائياً في `Downloads/ترجمة/` عبر **MediaStore + `RELATIVE_PATH`** (Android 10+) أو `Downloads/ترجمة/` مع `FileProvider` (Android 6–9).

## 2. الأمان والخصوصية

- أقل صلاحيات مطلوبة فقط في `AndroidManifest.xml` (لا يوجد `MANAGE_EXTERNAL_STORAGE` أو `CAMERA` خطير — الكاميرا تُفتح عبر مدير النظام `capture="environment"`).
- `android:allowBackup="false"` و`android:usesCleartextTraffic="false"` وتكوين شبكة HTTPS فقط.
- لا تُضمَّن أي مفاتيح API أو أسرار (`GEMINI_API_KEY`) داخل التطبيق أو ملف APK.
- المعاينات داخل `iframe sandbox=""` مع تنظيف وسوم السكربتات.
- تقرير `npm audit --omit=dev` يُشغّل داخل GitHub Actions كفحص شفاف غير مُخفٍ للملاحظات.

## 3. رفع التعديلات وبناء Universal APK عبر GitHub Actions

نظراً لعدم وجود `git` / `gh` أو Java / Android SDK داخل بيئة التطوير الحالية، نفّذ من جهازك:

```bash
git checkout -b feat/android-capacitor-app
git add .
git commit -m "feat: Document Translator Pro with offline OCR, 6 tabs, themes, fonts, and security hardening"
git push -u origin feat/android-capacitor-app
```

بعد ذلك:
1. افتح تبويب **Actions** على GitHub → يعمل `.github/workflows/android-apk.yml` تلقائياً.
2. يتحقق الـ Workflow من:
   - `npm audit --omit=dev` (تقرير في `build-reports/npm-audit.txt`).
   - `npm run lint` و`npm test` و`npm run build` و`npx cap sync android`.
   - بناء `app-debug.apk` عبر Gradle (Java 21 + Android SDK 35).
   - وجود مكتبات `lib/armeabi-v7a/` وأصول محرك OCR المضمّنة (`assets/public/ocr/worker.min.js` و`tesseract-core-lstm.wasm.js`).
3. نزّل `mostanad-translator-debug-apk` من **Artifacts**.

## 4. ما تم التحقق منه محلياً وما ينتظر بيئة Android

- **تم التحقق منه محلياً (Node 22):**
  - فحص TypeScript (`npm run lint`) وبناء Vite (`npm run build`) ومزامنة Capacitor (`npx cap sync android`).
  - اختبارات وحدة آلية للترجمة المحلية (`TXT`, `MD`, `CSV`, `HTML`, `DOCX`, `PPTX`, `XLSX`) واكتشاف PDF المصوّر، ومحرك OCR، والأنماط الـ 12، والخطوط الـ 11، وقواعد أمان `AndroidManifest.xml`.
  - خلو حزمة `dist/` و`android/app/src/main/assets/public/` من أي مفاتيح `AIza...`.
- **ينتظر GitHub Actions / جهاز Android فعلي:**
  - بناء وتوقيع ملف `app-debug.apk` عبر Gradle وتشغيل `./gradlew lint`.
  - فحص Google Play Protect (لا يمكن تأكيده بدون بناء APK واختباره فعلياً).
  - اختبار الكاميرا/المعرض وOCR العربي/الإنجليزي والترجمة المحلية بوضع الطيران على أجهزة `armeabi-v7a` و`arm64-v8a` ذات ذاكرة محدودة.

## 5. دعم التطبيق عبر Vodafone Cash (قسم «دعمي»)

- **الخصوصية والإعداد:** يُضبط رقم المحفظة عبر متغير واحد باسم `VODAFONE_CASH_NUMBER` داخل `src/lib/supportConfig.ts` (ويُفضَّل تمريره وقت البناء عبر `VITE_VODAFONE_CASH_NUMBER` دون عرضه كنص واضح في الواجهة أو كتابته في السجلات). **تنبيه أمان صادق:** تضمين أي رقم داخل ملف APK لا يجعله سرياً ويمكن استخراجه عند فحص التطبيق.
- **سلوك الأجهزة المختلفة (ملاحظة توثيق):**
  - الأجهزة المثبّت عليها تطبيق **Ana Vodafone** (`com.emeint.android.myservices`): يفتح التطبيق الرسمي مباشرة وينسخ رقم المحفظة للحافظة لتلصقه وتراجع المستلم والمبلغ بنفسك.
  - الأجهزة بدون Ana Vodafone أو متصفحات الويب: يعرض خطوات التحويل اليدوي الرسمية + زر نسخ الرقم للحافظة + زر فتح لوحة الاتصال (`ACTION_DIAL` برمز `*9#` دون صلاحية `CALL_PHONE`). لا يتم افتراض دعم تمرير الرقم والمبلغ تلقائياً عبر USSD.
- **تأكيد الدعم:** بعد عودة المستخدم يظهر سؤال **«هل أتممت التحويل؟»** مع توضيح أن الإجابة بـ «نعم» ليست إثباتاً آلياً لوصول المبلغ.
- **لا توجد أي صلاحيات `CALL_PHONE` أو `SEND_SMS` أو بوابات دفع مدفوعة.**

## 6. نشر تحديث جديد للتطبيق (مجاني — بدون تعديل الكود)

لأن التوزيع يتم يدوياً عبر مجموعات Telegram وWhatsApp:
1. ابنِ ملف APK موقّعاً **بنفس `applicationId` (`com.mostanad.translator`) ونفس مفتاح التوقيع** مع رفع `versionCode` (مثلاً من `3` إلى `4`) و`versionName` (مثلاً `1.3`).
2. ارفع ملف APK على **GitHub Releases** (أو أي رابط HTTPS مباشر مجاني)، وخذ قيمة **`sha256`** و**`sizeBytes`** من `build-reports/update-manifest-snippet.json` (تُنتجها GitHub Actions تلقائياً).
3. عدّل ملف **`public/update-manifest.json`** فقط بالبيانات الجديدة (`versionCode`, `versionName`, `releaseDate`, `changelogAr`, `apkUrl`, `sha256`, `sizeBytes`, `manualUrl`) وارفع التعديل على الفرع `main`.
4. **مهم جداً:** لا ترفع أي ملف keystore أو كلمات مرور توقيع إلى المستودع أو داخل APK. يمكنك نشر بصمة الشهادة العامة (`signerSha256`) فقط كقفل أمان إضافي.
5. **اختبار الترقية الإلزامي قبل التوزيع:** ثبّت نسخة قديمة (`versionCode 3`) ← أضف مستنداً في المكتبة + نمطاً مخصصاً + نموذج OCR ← فحِص التحديث ← نزّل وافتح المثبّت الرسمي إلى نسخة أحدث (`versionCode 4`) ← تأكد من بقاء كل البيانات والنماذج والإعدادات.

