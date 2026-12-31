# إعداد وتشغيل تطبيق Android (ترجمة)

يحتوي هذا المستودع الآن على مشروع Android أصلي عبر **Capacitor 7** داخل مجلد `android/` مع الاحتفاظ الكامل بمحرك الترجمة (Express + Google Gemini).

## 1. إعداد خادم الـ API (`VITE_API_BASE_URL`)

- **مهم:** لا يتم تضمين `GEMINI_API_KEY` داخل التطبيق أو ملف APK أبداً. يبقى المفتاح حصرياً على الخادم.
- **مهم:** لا تستخدم `localhost` في نسخة APK الإنتاجية. يجب أن يكون الخادم مستضافاً عبر **HTTPS** عام ومستقر (مثلاً Cloud Run أو Railway أو Fly.io أو أي خادم Node.js عام).
- ملاحظة حول عنوان المعاينة الحالي في Google AI Studio (`https://ais-dev-...run.app`): هو عنوان تطوير/معاينة مؤقت ولا يُنصح بالاعتماد عليه كعنوان إنتاجي عام لنسخة APK. لذلك تُرك `VITE_API_BASE_URL` فارغاً عمداً حتى تضبط عنوان خادمك الإنتاجي الدائم.

### ضبط العنوان في GitHub
1. افتح المستودع على GitHub → **Settings** → **Secrets and variables** → **Actions** → **Variables**.
2. أضف متغيراً باسم:
   - `VITE_API_BASE_URL` = `https://your-production-server.example.com`
3. في الخادم الإنتاجي، اضبط متغيرات البيئة التالية:
   - `GEMINI_API_KEY` = مفتاح Gemini الخاص بك (على الخادم فقط)
   - `CORS_ALLOWED_ORIGINS` = (اختياري) نطاقات إضافية — النطاقات `https://localhost` و`capacitor://localhost` مسموحة تلقائياً.
   - `RATE_LIMIT_MAX_PER_MIN` = `30` (الحد الافتراضي لطلبات الرفع لكل IP في الدقيقة).

## 2. رفع التعديلات إلى فرع `feat/android-capacitor-app` وبناء APK

بسبب عدم وجود صلاحية GitHub داخل بيئة الإنشاء، نفّذ الأوامر التالية محلياً من مجلد المشروع:

```bash
git checkout -b feat/android-capacitor-app
git add .
git commit -m "feat: add Capacitor Android app, API base URL separation, native file save/share, and CI APK build"
git push -u origin feat/android-capacitor-app
```

بعد ذلك:
1. افتح **Pull Request** إلى `main` (لا تدمجه قبل مراجعة نجاح الاختبارات).
2. يعمل الـ Workflow تلقائياً: `.github/workflows/android-apk.yml`.
3. بعد اكتماله، ادخل إلى تبويب **Actions** → افتح آخر تشغيل ناجح → نزّل الملف من **Artifacts**:
   - `mostanad-translator-debug-apk` (`app-debug.apk` جاهز للتثبيت والاختبار).
   - `android-build-reports` (حجم APK، SHA-256، وتقارير Gradle).

يمكنك أيضاً تشغيل البناء يدوياً عبر **Run workflow** مع تمرير `api_base_url` مؤقت للاختبار.

## 3. قيود البنية الحالية واقتراح التحسين المجاني (المهام طويلة المدة)

- تُخزَّن جلسات الترجمة حالياً داخل ذاكرة Express (`Map`) بحد أقصى `30` جلسة ومدة صلاحية `10` دقائق.
- عند إعادة تشغيل الخادم تُفقد الجلسات الجارية.
- لا يدعم التطبيق التشغيل في الخلفية بعد إغلاقه بالكامل لأن الخادم يعتمد على الذاكرة فقط.
- **أبسط ترقية بدون رسوم إلزامية:** استخدام **SQLite** محلي (أو PostgreSQL مجاني/Firestore) لحفظ حالة الجلسات + تخزين ملفات النتائج مؤقتاً على القرص أو مساحة تخزين مؤقتة، مع آلية تنظيف دورية.

## 4. ما الذي يعمل محلياً داخل التطبيق بدون إنترنت؟

- فتح واجهة التطبيق بالكامل.
- تغيير إعداد **ثنائي اللغة** وحفظه.
- معاينة آخر مستند مترجم محفوظ في IndexedDB وحفظه أو مشاركته.
- معاينة الملفات النصية (`.txt`, `.md`, `.csv`) و`.html` محلياً.
- اختيار ملف وحفظه في **قائمة الانتظار** ليبدأ رفعه وترجمته تلقائياً عند عودة الإنترنت.
- **يتطلب إنترنت:** رفع الملف للخادم وتشغيل ترجمة Gemini بالذكاء الاصطناعي.
