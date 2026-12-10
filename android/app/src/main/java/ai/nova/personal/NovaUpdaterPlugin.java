package ai.nova.personal;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NovaUpdater")
public class NovaUpdaterPlugin extends Plugin {
    private static final int MAX_REDIRECTS = 6;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        Context context = getContext();
        try {
            PackageManager pm = context.getPackageManager();
            PackageInfo info = pm.getPackageInfo(context.getPackageName(), 0);
            long versionCode = PackageInfoCompat.getLongVersionCode(info);
            boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || pm.canRequestPackageInstalls();

            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
            ret.put("versionCode", versionCode);
            ret.put("packageName", context.getPackageName());
            ret.put("canRequestPackageInstalls", canInstall);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Impossibile leggere la versione installata dell'app.", e);
        }
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        Context context = getContext();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Uri pkgUri = Uri.parse("package:" + context.getPackageName());
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkgUri);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            }
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Impossibile aprire le impostazioni di origine installazione.", e);
        }
    }

    @PluginMethod
    public void downloadAndVerifyApk(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        String expectedSha = call.getString("expectedSha256", "").trim().toLowerCase(Locale.ROOT);
        String rawFileName = call.getString("fileName", "NOVA-AI-update.apk").trim();

        if (!rawUrl.startsWith("https://")) {
            call.reject("URL aggiornamento non valido: richiesto HTTPS.");
            return;
        }
        if (expectedSha.length() != 64) {
            call.reject("Checksum SHA-256 atteso mancante o non valido.");
            return;
        }

        String safeFileName = rawFileName.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!safeFileName.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            safeFileName = safeFileName + ".apk";
        }

        File updatesDir = new File(getContext().getCacheDir(), "updates");
        if (!updatesDir.exists() && !updatesDir.mkdirs()) {
            call.reject("Impossibile creare la cartella temporanea per l'aggiornamento.");
            return;
        }

        File targetApk = new File(updatesDir, safeFileName);
        File tempApk = new File(updatesDir, safeFileName + ".part");
        final String finalExpectedSha = expectedSha;

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = openHttpsWithRedirects(rawUrl, MAX_REDIRECTS);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    call.reject("Download aggiornamento fallito (HTTP " + status + ").");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");

                if (tempApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempApk.delete();
                }

                byte[] buffer = new byte[16384];
                long downloadedBytes = 0;
                int lastReportedPercent = -1;
                byte[] magic = new byte[4];
                int magicLen = 0;

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream());
                    FileOutputStream out = new FileOutputStream(tempApk)
                ) {
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (magicLen < 4) {
                            int needed = Math.min(4 - magicLen, read);
                            System.arraycopy(buffer, 0, magic, magicLen, needed);
                            magicLen += needed;
                        }
                        digest.update(buffer, 0, read);
                        out.write(buffer, 0, read);
                        downloadedBytes += read;

                        int percent = totalBytes > 0
                            ? (int) Math.min(100, (downloadedBytes * 100L) / totalBytes)
                            : 0;
                        if (percent != lastReportedPercent) {
                            lastReportedPercent = percent;
                            JSObject evt = new JSObject();
                            evt.put("downloadedBytes", downloadedBytes);
                            evt.put("totalBytes", Math.max(0L, totalBytes));
                            evt.put("percent", percent);
                            notifyListeners("updateDownloadProgress", evt);
                        }
                    }
                    out.flush();
                }

                if (
                    downloadedBytes < 1024 ||
                    magicLen < 4 ||
                    magic[0] != 0x50 ||
                    magic[1] != 0x4b ||
                    magic[2] != 0x03 ||
                    magic[3] != 0x04
                ) {
                    //noinspection ResultOfMethodCallIgnored
                    tempApk.delete();
                    call.reject("Il file scaricato non è un pacchetto APK Android integro.");
                    return;
                }

                String actualSha = bytesToHex(digest.digest());
                if (!actualSha.equalsIgnoreCase(finalExpectedSha)) {
                    //noinspection ResultOfMethodCallIgnored
                    tempApk.delete();
                    call.reject("Verifica integrità SHA-256 non corrispondente. Download annullato per sicurezza.");
                    return;
                }

                if (targetApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetApk.delete();
                }
                if (!tempApk.renameTo(targetApk)) {
                    //noinspection ResultOfMethodCallIgnored
                    tempApk.delete();
                    call.reject("Impossibile finalizzare il file APK verificato.");
                    return;
                }

                JSObject res = new JSObject();
                res.put("filePath", targetApk.getAbsolutePath());
                res.put("sha256", actualSha);
                res.put("sizeBytes", downloadedBytes);
                call.resolve(res);
            } catch (Exception e) {
                if (tempApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempApk.delete();
                }
                call.reject("Download interrotto o rete non disponibile: " + e.getMessage(), e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String filePath = call.getString("filePath", "").trim();
        if (filePath.isEmpty()) {
            JSObject err = new JSObject();
            err.put("status", "error");
            err.put("message", "Percorso del file APK mancante.");
            call.resolve(err);
            return;
        }

        Context context = getContext();
        PackageManager pm = context.getPackageManager();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !pm.canRequestPackageInstalls()) {
            JSObject perm = new JSObject();
            perm.put("status", "permission_required");
            perm.put(
                "message",
                "Autorizza «Consenti da questa origine» per NOVA nelle impostazioni Android e riprova."
            );
            call.resolve(perm);
            return;
        }

        try {
            File updatesDir = new File(context.getCacheDir(), "updates").getCanonicalFile();
            File apkFile = new File(filePath).getCanonicalFile();
            if (!apkFile.getPath().startsWith(updatesDir.getPath() + File.separator) || !apkFile.exists()) {
                JSObject err = new JSObject();
                err.put("status", "error");
                err.put("message", "File APK verificato non trovato nella cache aggiornamenti.");
                call.resolve(err);
                return;
            }

            Uri contentUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                apkFile
            );

            Intent installIntent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
            installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
            installIntent.putExtra(Intent.EXTRA_RETURN_RESULT, true);

            startActivityForResult(call, installIntent, "handleInstallResult");
        } catch (Exception e) {
            JSObject err = new JSObject();
            err.put("status", "error");
            err.put("message", "Impossibile avviare il programma di installazione Android: " + e.getMessage());
            call.resolve(err);
        }
    }

    @ActivityCallback
    private void handleInstallResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        int code = result != null ? result.getResultCode() : Activity.RESULT_CANCELED;
        if (code == Activity.RESULT_OK) {
            ret.put("status", "completed");
        } else if (code == Activity.RESULT_CANCELED) {
            ret.put("status", "cancelled");
            ret.put("message", "Installazione annullata prima del completamento.");
        } else {
            ret.put("status", "launched");
        }
        call.resolve(ret);
    }

    private HttpURLConnection openHttpsWithRedirects(String initialUrl, int remaining) throws IOException {
        if (remaining < 0) {
            throw new IOException("Troppi reindirizzamenti durante il download APK.");
        }
        if (!initialUrl.startsWith("https://")) {
            throw new IOException("Connessione non sicura rifiutata: richiesto HTTPS.");
        }
        URL url = new URL(initialUrl);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("User-Agent", "nova-android-updater");

        int code = conn.getResponseCode();
        if (code == HttpURLConnection.HTTP_MOVED_PERM
            || code == HttpURLConnection.HTTP_MOVED_TEMP
            || code == 307
            || code == 308) {
            String location = conn.getHeaderField("Location");
            conn.disconnect();
            if (location == null || location.trim().isEmpty()) {
                throw new IOException("Reindirizzamento HTTPS privo di destinazione.");
            }
            return openHttpsWithRedirects(location.trim(), remaining - 1);
        }
        return conn;
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }
}
