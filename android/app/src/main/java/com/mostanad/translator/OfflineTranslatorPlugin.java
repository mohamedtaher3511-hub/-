package com.mostanad.translator;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.TranslateRemoteModel;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "OfflineTranslator")
public class OfflineTranslatorPlugin extends Plugin {

    private static final long MAX_INPUT_BYTES = 25L * 1024L * 1024L;
    private static final long APPROX_MODEL_SIZE_BYTES = 31L * 1024L * 1024L;
    private static final String APP_DOWNLOAD_FOLDER = "ترجمة";

    private static final List<String> DEFAULT_LANGUAGES = Arrays.asList(
        "ar", "en", "fr", "de", "es", "tr", "it", "ru", "zh", "ja", "pt", "hi", "ko", "nl", "fa"
    );

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Set<String> cancelledJobs = ConcurrentHashMap.newKeySet();

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        executor.shutdownNow();
    }

    @PluginMethod
    public void pickDocument(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
            "application/pdf",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "text/html",
            "text/plain",
            "text/markdown",
            "text/csv",
            "application/octet-stream"
        });
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickDocument");
    }

    @ActivityCallback
    private void handlePickDocument(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("تم إلغاء اختيار الملف.", "PICK_CANCELLED");
            return;
        }
        final Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("تعذر الوصول إلى الملف المختار.", "NO_URI");
            return;
        }

        executor.execute(() -> {
            ContentResolver resolver = getContext().getContentResolver();
            String displayName = "document";
            long reportedSize = -1L;

            try (Cursor cursor = resolver.query(
                uri,
                new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
                null, null, null
            )) {
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                        displayName = cursor.getString(nameIdx);
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        reportedSize = cursor.getLong(sizeIdx);
                    }
                }
            } catch (Exception ignored) {
                // Fallback to defaults if provider omits metadata columns
            }

            if (reportedSize > MAX_INPUT_BYTES) {
                call.reject("الحد الأقصى لحجم المستند هو 25 ميجابايت.", "FILE_TOO_LARGE");
                return;
            }

            String mimeType = resolver.getType(uri);
            if (mimeType == null) mimeType = "application/octet-stream";

            try (InputStream is = resolver.openInputStream(uri)) {
                if (is == null) {
                    call.reject("تعذر فتح الملف من مدير الملفات.", "OPEN_FAILED");
                    return;
                }
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[32 * 1024];
                int read;
                long total = 0L;
                while ((read = is.read(chunk)) != -1) {
                    total += read;
                    if (total > MAX_INPUT_BYTES) {
                        call.reject("الحد الأقصى لحجم المستند هو 25 ميجابايت.", "FILE_TOO_LARGE");
                        return;
                    }
                    buffer.write(chunk, 0, read);
                }
                String base64 = Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP);
                JSObject ret = new JSObject();
                ret.put("uri", uri.toString());
                ret.put("name", displayName);
                ret.put("mimeType", mimeType);
                ret.put("size", total);
                ret.put("base64", base64);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("تعذر قراءة الملف المختار. تأكد من أنه غير تالف.", "READ_FAILED", e);
            }
        });
    }

    @PluginMethod
    public void getModelsStatus(PluginCall call) {
        executor.execute(() -> {
            try {
                RemoteModelManager modelManager = RemoteModelManager.getInstance();
                Set<TranslateRemoteModel> downloaded = Tasks.await(
                    modelManager.getDownloadedModels(TranslateRemoteModel.class),
                    20,
                    TimeUnit.SECONDS
                );
                Set<String> downloadedCodes = new HashSet<>();
                for (TranslateRemoteModel m : downloaded) {
                    downloadedCodes.add(m.getLanguage());
                }

                long totalStorageBytes = measureMlKitModelsFolderBytes(getContext());

                JSArray reqCodes = call.getArray("codes");
                List<String> codes = new ArrayList<>();
                if (reqCodes != null && reqCodes.length() > 0) {
                    for (int i = 0; i < reqCodes.length(); i++) {
                        codes.add(reqCodes.getString(i));
                    }
                } else {
                    codes.addAll(DEFAULT_LANGUAGES);
                }

                int downloadedNonEnCount = 0;
                for (String dc : downloadedCodes) {
                    if (!TranslateLanguage.ENGLISH.equals(dc)) {
                        downloadedNonEnCount++;
                    }
                }

                JSArray models = new JSArray();
                for (String code : codes) {
                    String mlCode = TranslateLanguage.fromLanguageTag(code);
                    if (mlCode == null) continue;
                    boolean isBuiltIn = TranslateLanguage.ENGLISH.equals(mlCode);
                    boolean isDownloaded = isBuiltIn || downloadedCodes.contains(mlCode);
                    JSObject item = new JSObject();
                    item.put("code", code);
                    item.put("downloaded", isDownloaded);
                    item.put("builtIn", isBuiltIn);
                    item.put("approximateSizeBytes", isBuiltIn ? 0 : APPROX_MODEL_SIZE_BYTES);
                    if (isBuiltIn) {
                        item.put("sizeBytes", 0);
                        item.put("sizeExact", false);
                    } else if (isDownloaded && totalStorageBytes > 0 && downloadedNonEnCount > 0) {
                        item.put("sizeBytes", totalStorageBytes / downloadedNonEnCount);
                        item.put("sizeExact", downloadedNonEnCount == 1);
                    } else {
                        item.put("sizeBytes", isDownloaded ? APPROX_MODEL_SIZE_BYTES : 0);
                        item.put("sizeExact", false);
                    }
                    models.put(item);
                }

                JSObject ret = new JSObject();
                ret.put("available", true);
                ret.put("totalStorageBytes", totalStorageBytes);
                ret.put("models", models);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("تعذر التحقق من نماذج اللغات على الجهاز.", "MODELS_CHECK_FAILED", e);
            }
        });
    }

    @PluginMethod
    public void downloadModel(PluginCall call) {
        String lang = call.getString("language");
        String mlCode = lang != null ? TranslateLanguage.fromLanguageTag(lang) : null;
        if (mlCode == null) {
            call.reject("رمز اللغة غير مدعوم.", "INVALID_LANGUAGE");
            return;
        }
        if (TranslateLanguage.ENGLISH.equals(mlCode)) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("language", lang);
            ret.put("downloaded", true);
            ret.put("builtIn", true);
            call.resolve(ret);
            return;
        }

        executor.execute(() -> {
            try {
                TranslateRemoteModel model = new TranslateRemoteModel.Builder(mlCode).build();
                DownloadConditions conditions = new DownloadConditions.Builder().build();
                Tasks.await(
                    RemoteModelManager.getInstance().download(model, conditions),
                    180,
                    TimeUnit.SECONDS
                );
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("language", lang);
                ret.put("downloaded", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(
                    "تعذر تنزيل نموذج اللغة. تأكد من توفر اتصال بالإنترنت ومساحة تخزين كافية.",
                    "MODEL_DOWNLOAD_FAILED",
                    e
                );
            }
        });
    }

    @PluginMethod
    public void deleteModel(PluginCall call) {
        String lang = call.getString("language");
        String mlCode = lang != null ? TranslateLanguage.fromLanguageTag(lang) : null;
        if (mlCode == null) {
            call.reject("رمز اللغة غير مدعوم.", "INVALID_LANGUAGE");
            return;
        }
        if (TranslateLanguage.ENGLISH.equals(mlCode)) {
            call.reject("اللغة الإنجليزية مدمجة في محرك ML Kit ولا يمكن حذفها.", "BUILTIN_MODEL");
            return;
        }

        executor.execute(() -> {
            try {
                TranslateRemoteModel model = new TranslateRemoteModel.Builder(mlCode).build();
                Tasks.await(
                    RemoteModelManager.getInstance().deleteDownloadedModel(model),
                    30,
                    TimeUnit.SECONDS
                );
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("language", lang);
                ret.put("downloaded", false);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("تعذر حذف نموذج اللغة.", "MODEL_DELETE_FAILED", e);
            }
        });
    }

    @PluginMethod
    public void cancelTranslation(PluginCall call) {
        String jobId = call.getString("jobId");
        if (jobId != null && !jobId.isEmpty()) {
            cancelledJobs.add(jobId);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void translateBatch(PluginCall call) {
        String sourceTag = call.getString("sourceLang", "en");
        String targetTag = call.getString("targetLang", "ar");
        String jobId = call.getString("jobId", "");
        JSArray textsArr = call.getArray("texts");

        String srcMl = TranslateLanguage.fromLanguageTag(sourceTag);
        String tgtMl = TranslateLanguage.fromLanguageTag(targetTag);

        if (srcMl == null || tgtMl == null) {
            call.reject("زوج اللغات المحدد غير مدعوم في محرك الترجمة المحلي.", "INVALID_LANGUAGE");
            return;
        }
        if (textsArr == null || textsArr.length() == 0) {
            JSObject emptyRet = new JSObject();
            emptyRet.put("translations", new JSArray());
            emptyRet.put("cancelled", false);
            call.resolve(emptyRet);
            return;
        }

        executor.execute(() -> {
            Translator translator = null;
            try {
                RemoteModelManager modelManager = RemoteModelManager.getInstance();
                boolean hasSrc = TranslateLanguage.ENGLISH.equals(srcMl)
                    || Tasks.await(
                        modelManager.isModelDownloaded(new TranslateRemoteModel.Builder(srcMl).build()),
                        15,
                        TimeUnit.SECONDS
                    );
                boolean hasTgt = TranslateLanguage.ENGLISH.equals(tgtMl)
                    || Tasks.await(
                        modelManager.isModelDownloaded(new TranslateRemoteModel.Builder(tgtMl).build()),
                        15,
                        TimeUnit.SECONDS
                    );

                if (!hasSrc || !hasTgt) {
                    String missing = !hasSrc && !hasTgt
                        ? sourceTag + "," + targetTag
                        : (!hasSrc ? sourceTag : targetTag);
                    call.reject(
                        "نموذج اللغة المطلوب غير محمّل على الجهاز (" + missing + "). يرجى تنزيله من صفحة نماذج اللغات أول مرة.",
                        "MODEL_NOT_DOWNLOADED"
                    );
                    return;
                }

                TranslatorOptions options = new TranslatorOptions.Builder()
                    .setSourceLanguage(srcMl)
                    .setTargetLanguage(tgtMl)
                    .build();
                translator = Translation.getClient(options);

                // Safe confirmation without initiating silent network downloads
                if (!srcMl.equals(tgtMl)) {
                    JSArray out = new JSArray();
                    int total = textsArr.length();
                    boolean wasCancelled = false;

                    for (int i = 0; i < total; i++) {
                        if (jobId != null && !jobId.isEmpty() && cancelledJobs.contains(jobId)) {
                            wasCancelled = true;
                            break;
                        }
                        String input = textsArr.getString(i);
                        if (input == null || input.trim().isEmpty()) {
                            out.put(input == null ? "" : input);
                        } else {
                            String translated = Tasks.await(
                                translator.translate(input),
                                20,
                                TimeUnit.SECONDS
                            );
                            out.put(translated != null ? translated : input);
                        }
                        if ((i + 1) % 5 == 0 || i + 1 == total) {
                            JSObject ev = new JSObject();
                            ev.put("jobId", jobId);
                            ev.put("completed", i + 1);
                            ev.put("total", total);
                            notifyListeners("translationProgress", ev);
                        }
                    }

                    if (jobId != null && !jobId.isEmpty()) {
                        cancelledJobs.remove(jobId);
                    }

                    JSObject ret = new JSObject();
                    ret.put("translations", out);
                    ret.put("cancelled", wasCancelled);
                    call.resolve(ret);
                } else {
                    JSObject ret = new JSObject();
                    ret.put("translations", textsArr);
                    ret.put("cancelled", false);
                    call.resolve(ret);
                }
            } catch (Exception e) {
                if (jobId != null && !jobId.isEmpty()) {
                    cancelledJobs.remove(jobId);
                }
                call.reject(
                    "فشلت الترجمة المحلية على الجهاز. تأكد من تنزيل نماذج اللغات المطلوبة.",
                    "LOCAL_TRANSLATION_FAILED",
                    e
                );
            } finally {
                if (translator != null) {
                    try {
                        translator.close();
                    } catch (Exception ignored) {
                        // Safe cleanup
                    }
                }
            }
        });
    }

    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        String rawName = call.getString("filename", "document_translated_ar");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String base64Data = call.getString("base64");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("بيانات الملف فارغة.", "EMPTY_FILE");
            return;
        }

        final String safeName = sanitizeFilename(rawName);

        executor.execute(() -> {
            byte[] bytes;
            try {
                bytes = Base64.decode(base64Data, Base64.DEFAULT);
            } catch (Exception e) {
                call.reject("بيانات الملف غير صالحة.", "INVALID_BASE64", e);
                return;
            }

            Context ctx = getContext();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = ctx.getContentResolver();
                String relativePath = Environment.DIRECTORY_DOWNLOADS + "/" + APP_DOWNLOAD_FOLDER + "/";
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (itemUri == null) {
                    call.reject("تعذر إنشاء الملف في مجلد التنزيلات.", "MEDIASTORE_INSERT_FAILED");
                    return;
                }

                try (OutputStream os = resolver.openOutputStream(itemUri)) {
                    if (os == null) {
                        resolver.delete(itemUri, null, null);
                        call.reject("تعذرت الكتابة إلى مجلد التنزيلات.", "MEDIASTORE_WRITE_FAILED");
                        return;
                    }
                    os.write(bytes);
                    os.flush();
                } catch (Exception e) {
                    resolver.delete(itemUri, null, null);
                    call.reject("تعذر حفظ الملف في Downloads/" + APP_DOWNLOAD_FOLDER + "/", "SAVE_FAILED", e);
                    return;
                }

                ContentValues readyValues = new ContentValues();
                readyValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(itemUri, readyValues, null, null);

                String actualDisplayName = safeName;
                try (Cursor cursor = resolver.query(
                    itemUri,
                    new String[] { OpenableColumns.DISPLAY_NAME },
                    null, null, null
                )) {
                    if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) {
                        actualDisplayName = cursor.getString(0);
                    }
                } catch (Exception ignored) {
                    // Use requested safeName
                }

                JSObject ret = new JSObject();
                ret.put("uri", itemUri.toString());
                ret.put("displayName", actualDisplayName);
                ret.put("relativePath", "Downloads/" + APP_DOWNLOAD_FOLDER + "/" + actualDisplayName);
                ret.put("mimeType", mimeType);
                call.resolve(ret);
            } else {
                // Legacy Android 6-9 fallback
                File downloadsRoot = Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_DOWNLOADS
                );
                File appDir = new File(downloadsRoot, APP_DOWNLOAD_FOLDER);
                if (!appDir.exists() && !appDir.mkdirs()) {
                    call.reject("تعذر إنشاء مجلد التطبيق داخل التنزيلات.", "MKDIR_FAILED");
                    return;
                }

                File outFile = uniqueFile(appDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                } catch (Exception e) {
                    call.reject("تعذر حفظ الملف في Downloads/" + APP_DOWNLOAD_FOLDER + "/", "SAVE_FAILED", e);
                    return;
                }

                MediaScannerConnection.scanFile(
                    ctx,
                    new String[] { outFile.getAbsolutePath() },
                    new String[] { mimeType },
                    null
                );

                Uri fileUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    outFile
                );
                JSObject ret = new JSObject();
                ret.put("uri", fileUri.toString());
                ret.put("displayName", outFile.getName());
                ret.put("relativePath", "Downloads/" + APP_DOWNLOAD_FOLDER + "/" + outFile.getName());
                ret.put("mimeType", mimeType);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        String uriStr = call.getString("uri");
        String mimeType = call.getString("mimeType", "*/*");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("مسار الملف غير متوفر.", "NO_URI");
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mimeType);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("لا يوجد تطبيق مثبت على جهازك لفتح هذا النوع من الملفات.", "OPEN_FAILED", e);
        }
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        String uriStr = call.getString("uri");
        String mimeType = call.getString("mimeType", "*/*");
        String title = call.getString("title", "مشاركة المستند المترجم");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("مسار الملف غير متوفر.", "NO_URI");
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType(mimeType);
            sendIntent.putExtra(Intent.EXTRA_STREAM, uri);
            sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(sendIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("تعذرت مشاركة الملف.", "SHARE_FAILED", e);
        }
    }

    private static String sanitizeFilename(String raw) {
        if (raw == null) return "document_translated";
        String cleaned = raw.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1F]", "_").trim();
        while (cleaned.startsWith(".")) {
            cleaned = cleaned.substring(1);
        }
        return cleaned.isEmpty() ? "document_translated" : cleaned;
    }

    private static File uniqueFile(File dir, String filename) {
        File candidate = new File(dir, filename);
        if (!candidate.exists()) return candidate;
        int dot = filename.lastIndexOf('.');
        String stem = dot > 0 ? filename.substring(0, dot) : filename;
        String ext = dot > 0 ? filename.substring(dot) : "";
        int index = 1;
        while (candidate.exists() && index < 1000) {
            candidate = new File(dir, stem + "_" + index + ext);
            index++;
        }
        return candidate;
    }

    private static long measureMlKitModelsFolderBytes(Context context) {
        long total = 0L;
        File[] roots = new File[] {
            context.getNoBackupFilesDir(),
            context.getFilesDir(),
        };
        for (File root : roots) {
            if (root == null || !root.exists()) continue;
            File[] children = root.listFiles();
            if (children == null) continue;
            for (File child : children) {
                String lower = child.getName().toLowerCase();
                if (lower.contains("mlkit") || lower.contains("translate")) {
                    total += dirSize(child);
                }
            }
        }
        return total;
    }

    private static long dirSize(File file) {
        if (file == null || !file.exists()) return 0L;
        if (file.isFile()) return file.length();
        long sum = 0L;
        File[] children = file.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            sum += dirSize(child);
        }
        return sum;
    }
}
