package com.mostanad.translator;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String VODAFONE_PACKAGE = "com.emeint.android.myservices";
    private static final String UPDATES_SUBDIR = "updates";
    private static final String PENDING_APK_NAME = "pending-update.apk";
    private static final long MAX_APK_BYTES = 250L * 1024L * 1024L;
    private static final int MAX_REDIRECTS = 5;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    @Override
    protected void handleOnDestroy() {
        cancelRequested.set(true);
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo info = getPackageInfoWithSigners(ctx.getPackageManager(), ctx.getPackageName(), false);
            JSObject result = new JSObject();
            result.put("applicationId", ctx.getPackageName());
            result.put("versionCode", extractVersionCode(info));
            result.put("versionName", info.versionName != null ? info.versionName : "1.0");
            result.put("signerSha256", extractSignerSha256(info));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("تعذر قراءة بيانات الإصدار المثبّت.", "APP_INFO_ERROR");
        }
    }

    @PluginMethod
    public void openVodafoneCash(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            Intent launchIntent = pm.getLaunchIntentForPackage(VODAFONE_PACKAGE);
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(launchIntent);
                JSObject res = new JSObject();
                res.put("opened", true);
                res.put("packageName", VODAFONE_PACKAGE);
                call.resolve(res);
                return;
            }
            JSObject res = new JSObject();
            res.put("opened", false);
            res.put("reason", "not_installed");
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("opened", false);
            res.put("reason", "unavailable");
            call.resolve(res);
        }
    }

    @PluginMethod
    public void openDialer(PluginCall call) {
        String code = call.getString("code", "*9#");
        if (code == null || !code.matches("[0-9*#]{1,12}")) {
            call.reject("رمز الخدمة غير صالح.", "INVALID_DIAL_CODE");
            return;
        }
        try {
            Intent dialIntent = new Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", code, null));
            dialIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(dialIntent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("opened", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void setLauncherIconAlias(PluginCall call) {
        String iconId = call.getString("iconId", "default");
        Map<String, String> aliases = new LinkedHashMap<>();
        aliases.put("default", ".MainActivityAliasDefault");
        aliases.put("happy_laugh", ".MainActivityAliasHappyLaugh");
        aliases.put("happy_smile", ".MainActivityAliasHappySmile");
        aliases.put("happy_open", ".MainActivityAliasHappyOpen");

        if (iconId == null || !aliases.containsKey(iconId)) {
            call.reject("خيار الأيقونة غير معروف.", "INVALID_ICON_ID");
            return;
        }

        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            String pkg = ctx.getPackageName();

            for (Map.Entry<String, String> entry : aliases.entrySet()) {
                int newState = entry.getKey().equals(iconId)
                    ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                    : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
                ComponentName component = new ComponentName(pkg, pkg + entry.getValue());
                pm.setComponentEnabledSetting(component, newState, PackageManager.DONT_KILL_APP);
            }

            JSObject res = new JSObject();
            res.put("applied", true);
            res.put("iconId", iconId);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("تعذر تحديث أيقونة الشاشة الرئيسية.", "ICON_ALIAS_ERROR");
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void downloadAndVerifyApk(PluginCall call) {
        final String urlStr = call.getString("url", "");
        final String expectedShaRaw = call.getString("expectedSha256", "");
        final String expectedAppId = call.getString("expectedApplicationId", "");
        final long expectedMinVersionCode = call.getLong("expectedMinVersionCode", 1L);
        final String expectedSignerRaw = call.getString("expectedSignerSha256", "");

        final String expectedSha = normalizeSha256(expectedShaRaw);
        final String expectedSignerPin = normalizeSha256(expectedSignerRaw);

        if (urlStr == null || !isSafeHttpsUrl(urlStr)) {
            call.reject("رابط التحديث غير آمن. يجب أن يستخدم HTTPS.", "UNSAFE_URL");
            return;
        }
        if (expectedSha == null) {
            call.reject("بصمة التحقق SHA-256 مفقودة أو غير صالحة.", "MISSING_SHA256");
            return;
        }

        cancelRequested.set(false);
        executor.execute(() -> {
            File updatesDir = new File(getContext().getCacheDir(), UPDATES_SUBDIR);
            if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                call.reject("تعذر إنشاء مجلد التنزيل المؤقت.", "CACHE_ERROR");
                return;
            }
            File targetFile = new File(updatesDir, PENDING_APK_NAME);
            if (targetFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                targetFile.delete();
            }

            HttpURLConnection conn = null;
            try {
                conn = openSafeHttpsConnection(urlStr);
                int status = conn.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) {
                    call.reject("فشل تنزيل التحديث (HTTP " + status + ").", "HTTP_ERROR");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                if (totalBytes > MAX_APK_BYTES) {
                    call.reject("حجم ملف التحديث يتجاوز الحد المسموح.", "FILE_TOO_LARGE");
                    return;
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long downloaded = 0L;
                int lastPercent = -1;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(targetFile)) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (cancelRequested.get()) {
                            safeDelete(targetFile);
                            call.reject("تم إلغاء تنزيل التحديث.", "CANCELLED");
                            return;
                        }
                        downloaded += read;
                        if (downloaded > MAX_APK_BYTES) {
                            safeDelete(targetFile);
                            call.reject("حجم ملف التحديث يتجاوز الحد المسموح.", "FILE_TOO_LARGE");
                            return;
                        }
                        digest.update(buffer, 0, read);
                        out.write(buffer, 0, read);

                        int percent = totalBytes > 0 ? (int) Math.min(100, (downloaded * 100L) / totalBytes) : 0;
                        if (percent != lastPercent || totalBytes <= 0) {
                            lastPercent = percent;
                            JSObject prog = new JSObject();
                            prog.put("downloadedBytes", downloaded);
                            prog.put("totalBytes", Math.max(0L, totalBytes));
                            prog.put("percent", percent);
                            notifyListeners("updateDownloadProgress", prog);
                        }
                    }
                    out.flush();
                }

                byte[] actualDigest = digest.digest();
                byte[] expectedDigest = hexToBytes(expectedSha);
                if (!MessageDigest.isEqual(actualDigest, expectedDigest)) {
                    safeDelete(targetFile);
                    call.reject(
                        "فشل التحقق من سلامة الملف (SHA-256 غير مطابق). تم حذف الملف لحمايتك.",
                        "SHA256_MISMATCH"
                    );
                    return;
                }

                // Verify APK metadata & cryptographic signing certificate against currently installed app
                Context ctx = getContext();
                PackageManager pm = ctx.getPackageManager();
                String currentPkgName = ctx.getPackageName();
                PackageInfo archiveInfo = getPackageInfoWithSigners(pm, targetFile.getAbsolutePath(), true);
                if (archiveInfo == null || archiveInfo.packageName == null) {
                    safeDelete(targetFile);
                    call.reject("الملف المنزّل ليس حزمة Android APK صالحة.", "INVALID_APK");
                    return;
                }

                if (!currentPkgName.equals(archiveInfo.packageName)
                    || (expectedAppId != null && !expectedAppId.isEmpty() && !expectedAppId.equals(archiveInfo.packageName))) {
                    safeDelete(targetFile);
                    call.reject("حزمة التحديث لا تطابق التطبيق المثبّت (applicationId مختلف).", "PACKAGE_MISMATCH");
                    return;
                }

                long archiveVersionCode = extractVersionCode(archiveInfo);
                PackageInfo installedInfo = getPackageInfoWithSigners(pm, currentPkgName, false);
                long installedVersionCode = extractVersionCode(installedInfo);
                if (archiveVersionCode <= installedVersionCode || archiveVersionCode < expectedMinVersionCode) {
                    safeDelete(targetFile);
                    call.reject("إصدار التحديث أقدم أو مطابق للإصدار المثبّت حالياً.", "VERSION_DOWNGRADE");
                    return;
                }

                String archiveSigner = extractSignerSha256(archiveInfo);
                String installedSigner = extractSignerSha256(installedInfo);
                if (archiveSigner.isEmpty() || installedSigner.isEmpty()) {
                    safeDelete(targetFile);
                    call.reject("تعذر التحقق من شهادة توقيع ملف APK.", "SIGNATURE_ERROR");
                    return;
                }

                if (!MessageDigest.isEqual(hexToBytes(archiveSigner), hexToBytes(installedSigner))) {
                    safeDelete(targetFile);
                    call.reject(
                        "توقيع ملف التحديث لا يطابق توقيع النسخة المثبّتة! تم حذف الملف لمنع التثبيت المزيف أو فقدان البيانات.",
                        "SIGNATURE_MISMATCH"
                    );
                    return;
                }

                if (expectedSignerPin != null
                    && !MessageDigest.isEqual(hexToBytes(archiveSigner), hexToBytes(expectedSignerPin))) {
                    safeDelete(targetFile);
                    call.reject(
                        "توقيع ملف التحديث لا يطابق بصمة المطوّر المعلنة! تم حذف الملف لحمايتك.",
                        "SIGNER_PIN_MISMATCH"
                    );
                    return;
                }

                JSObject res = new JSObject();
                res.put("verified", true);
                res.put("filePath", targetFile.getCanonicalPath());
                res.put("sha256", bytesToHex(actualDigest));
                res.put("versionCode", archiveVersionCode);
                res.put("versionName", archiveInfo.versionName != null ? archiveInfo.versionName : "");
                res.put("sizeBytes", downloaded);
                res.put("signerSha256", archiveSigner);
                call.resolve(res);
            } catch (Exception e) {
                safeDelete(targetFile);
                call.reject("تعذر تنزيل أو التحقق من ملف التحديث.", "DOWNLOAD_FAILED");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void installVerifiedApk(PluginCall call) {
        String filePath = call.getString("filePath", "");
        if (filePath == null || filePath.isEmpty()) {
            call.reject("مسار ملف التحديث مفقود.", "MISSING_PATH");
            return;
        }
        try {
            Context ctx = getContext();
            File updatesDir = new File(ctx.getCacheDir(), UPDATES_SUBDIR);
            File apkFile = new File(filePath);
            String canonicalBase = updatesDir.getCanonicalPath() + File.separator;
            String canonicalTarget = apkFile.getCanonicalPath();
            if (!canonicalTarget.startsWith(canonicalBase) || !apkFile.exists()) {
                call.reject("مسار ملف التحديث غير مسموح أو الملف غير موجود.", "INVALID_PATH");
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (!ctx.getPackageManager().canRequestPackageInstalls()) {
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(permIntent);
                    JSObject res = new JSObject();
                    res.put("started", false);
                    res.put("permissionRequired", true);
                    call.resolve(res);
                    return;
                }
            }

            Uri apkUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(installIntent);

            JSObject res = new JSObject();
            res.put("started", true);
            res.put("permissionRequired", false);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("تعذر فتح مثبّت حزم Android.", "INSTALL_LAUNCH_ERROR");
        }
    }

    private HttpURLConnection openSafeHttpsConnection(String startUrl) throws Exception {
        String current = startUrl;
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            if (!isSafeHttpsUrl(current)) {
                throw new SecurityException("Unsafe redirect URL rejected");
            }
            URL url = new URL(current);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");

            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new SecurityException("Empty redirect location");
                }
                URL resolved = new URL(url, loc);
                current = resolved.toString();
                continue;
            }
            return conn;
        }
        throw new SecurityException("Too many redirects");
    }

    private boolean isSafeHttpsUrl(String raw) {
        try {
            URL u = new URL(raw.trim());
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost();
            if (host == null || host.isEmpty()) return false;
            String lower = host.toLowerCase(Locale.ROOT);
            if ("localhost".equals(lower) || lower.endsWith(".local")) return false;
            if (lower.startsWith("127.") || lower.startsWith("10.") || lower.startsWith("192.168.")
                || lower.startsWith("169.254.") || "0.0.0.0".equals(lower) || "::1".equals(lower)) {
                return false;
            }
            InetAddress[] addrs = InetAddress.getAllByName(host);
            for (InetAddress addr : addrs) {
                if (addr.isAnyLocalAddress() || addr.isLoopbackAddress()
                    || addr.isLinkLocalAddress() || addr.isSiteLocalAddress()) {
                    return false;
                }
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    private PackageInfo getPackageInfoWithSigners(PackageManager pm, String target, boolean isArchivePath)
        throws PackageManager.NameNotFoundException {
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
        if (isArchivePath) {
            return pm.getPackageArchiveInfo(target, flags);
        }
        return pm.getPackageInfo(target, flags);
    }

    @SuppressWarnings("deprecation")
    private long extractVersionCode(PackageInfo info) {
        if (info == null) return 0L;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.getLongVersionCode();
        }
        return info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private String extractSignerSha256(PackageInfo info) {
        if (info == null) return "";
        try {
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                SigningInfo si = info.signingInfo;
                if (si != null) {
                    sigs = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
                }
            } else {
                sigs = info.signatures;
            }
            if (sigs == null || sigs.length == 0 || sigs[0] == null) return "";
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(sigs[0].toByteArray());
            return bytesToHex(hash);
        } catch (Exception e) {
            return "";
        }
    }

    private String normalizeSha256(String raw) {
        if (raw == null) return null;
        String cleaned = raw.trim().replace(":", "").toLowerCase(Locale.ROOT);
        return cleaned.matches("[0-9a-f]{64}") ? cleaned : null;
    }

    private byte[] hexToBytes(String hex) {
        int len = hex.length();
        byte[] data = new byte[len / 2];
        for (int i = 0; i < len; i += 2) {
            data[i / 2] = (byte) ((Character.digit(hex.charAt(i), 16) << 4)
                + Character.digit(hex.charAt(i + 1), 16));
        }
        return data;
    }

    private String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private void safeDelete(File f) {
        try {
            if (f != null && f.exists()) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        } catch (Exception ignored) {
        }
    }
}
