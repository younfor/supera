package com.supera.phone;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.JsonReader;
import android.util.JsonToken;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.concurrent.atomic.AtomicReference;

/** One foreground check. No persistent pairing data or background service. */
public final class AndroidUpdate {
    interface Listener {
        void available(String version);
        void current();
        void skip();
        void confirmInstall(Intent intent);
        void installFailed();
    }

    private static final int INFO_FLAGS = Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    private static final int MAX_JSON = 4096;
    private static WeakReference<AndroidUpdate> installing = new WeakReference<>(null);

    private final Context context;
    private final UpdatePolicy.Source source;
    final boolean online;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final Runnable timeout;
    private final AtomicReference<HttpURLConnection> transfer = new AtomicReference<>();
    private volatile boolean cancelled;
    private Thread worker;
    private File apk;
    private UpdatePolicy offer;
    private volatile int sessionId = -1;

    AndroidUpdate(Context context, Listener listener, UpdatePolicy.Source source) {
        this.context = context.getApplicationContext();
        this.source = source;
        this.online = source == UpdatePolicy.Source.GITHUB;
        this.listener = listener;
        this.timeout = listener::skip;
    }

    void check() {
        main.postDelayed(timeout, online ? 9000 : 1700);
        worker = new Thread(this::download, "SuperA-check");
        worker.start();
    }

    void cancel() {
        cancelled = true;
        main.removeCallbacks(timeout);
        if (worker != null) worker.interrupt();
        HttpURLConnection http = transfer.getAndSet(null);
        if (http != null) new Thread(http::disconnect, "SuperA-stop").start();
        if (apk != null) apk.delete();
        if (installing.get() == this) {
            installing.clear();
            int waiting = sessionId;
            if (waiting >= 0) new Thread(() -> abandon(waiting), "SuperA-cancel").start();
        }
    }

    private void close(HttpURLConnection http) {
        if (transfer.compareAndSet(http, null)) http.disconnect();
    }

    private HttpURLConnection request(String url, int expected) throws IOException {
        HttpURLConnection http = (HttpURLConnection) new URL(url).openConnection(Proxy.NO_PROXY);
        transfer.set(http);
        try {
            if (cancelled) throw new IOException();
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setConnectTimeout(online ? 4000 : 800);
            http.setReadTimeout(online ? 4500 : 1100);
            http.setRequestProperty("Accept-Encoding", "identity");
            if (online) http.setRequestProperty("User-Agent", "SuperA-Android");
            int status = http.getResponseCode();
            if (status != 200) {
                String target = http.getHeaderField("Location");
                if (expected < 1 || !source.allowsRedirect(url, status, target)) throw new IOException();
                close(http);
                return request(target, expected);
            }
            String encoding = http.getContentEncoding();
            if (encoding != null && !"identity".equalsIgnoreCase(encoding)) throw new IOException();
            long bytes = http.getContentLengthLong();
            if (bytes != -1 && (expected > 0 ? bytes != expected : bytes > MAX_JSON)) throw new IOException();
            return http;
        } catch (IOException | RuntimeException error) {
            close(http);
            throw error;
        }
    }

    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private static String signer(PackageInfo info) throws IOException {
        Signature[] certs = Build.VERSION.SDK_INT >= 28
                ? (info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners())
                : info.signatures;
        if (certs == null || certs.length != 1) throw new IOException();
        return UpdatePolicy.hash(certs[0].toByteArray());
    }

    private HashMap<String, Object> manifest() throws IOException {
        HttpURLConnection http = request(source.manifest, 0);
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        try (InputStream input = http.getInputStream()) {
            byte[] buffer = new byte[1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (cancelled || data.size() + count > MAX_JSON) throw new IOException();
                data.write(buffer, 0, count);
            }
        } finally { close(http); }
        HashMap<String, Object> fields = new HashMap<>();
        try (JsonReader reader = new JsonReader(new InputStreamReader(
                new ByteArrayInputStream(data.toByteArray()), StandardCharsets.UTF_8))) {
            reader.beginObject();
            while (reader.hasNext()) {
                String key = reader.nextName();
                if (fields.containsKey(key)) throw new IOException();
                if (reader.peek() == JsonToken.NUMBER) fields.put(key, Integer.valueOf(reader.nextString()));
                else if (reader.peek() == JsonToken.STRING) fields.put(key, reader.nextString());
                else throw new IOException();
            }
            reader.endObject();
            if (reader.peek() != JsonToken.END_DOCUMENT) throw new IOException();
        }
        return fields;
    }

    private void download() {
        File file = null;
        try {
            PackageManager pm = context.getPackageManager();
            PackageInfo local = pm.getPackageInfo(UpdatePolicy.PACKAGE, INFO_FLAGS);
            HashMap<String, Object> fields = manifest();
            String apkUrl = source.packageUrl(fields);
            UpdatePolicy update = new UpdatePolicy(fields.get("versionCode"), fields.get("versionName"),
                    fields.get("size"), fields.get("sha256"), fields.get("signer"), code(local), signer(local));
            if (cancelled) return;
            main.post(() -> {
                if (cancelled) return;
                main.removeCallbacks(timeout);
                main.postDelayed(timeout, online ? 30000 : 10000);
            });
            file = File.createTempFile("supera-", ".apk", context.getCacheDir());
            HttpURLConnection http = request(apkUrl, update.size);
            try (InputStream input = http.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                update.copyChecked(input, out);
            } finally { close(http); }
            if (cancelled) throw new IOException();
            PackageInfo info = pm.getPackageArchiveInfo(file.getAbsolutePath(), INFO_FLAGS);
            if (info == null || !update.matchesApk(info.packageName, code(info), info.versionName, signer(info))) {
                throw new IOException();
            }
            File ready = file;
            main.post(() -> {
                if (cancelled) { ready.delete(); return; }
                main.removeCallbacks(timeout);
                apk = ready;
                offer = update;
                listener.available(update.versionName);
            });
        } catch (UpdatePolicy.AlreadyCurrent unchanged) {
            main.post(() -> { if (!cancelled) listener.current(); });
        } catch (Exception ignored) {
            if (file != null) file.delete();
            main.post(() -> { if (!cancelled) listener.skip(); });
        }
    }

    void install() {
        if (cancelled || offer == null || apk == null || installing.get() != null) {
            listener.installFailed();
            return;
        }
        sessionId = -1;
        installing = new WeakReference<>(this);
        worker = new Thread(this::prepareInstall, "SuperA-install");
        worker.start();
    }

    private void abandon(int id) {
        try { context.getPackageManager().getPackageInstaller().abandonSession(id); }
        catch (RuntimeException ignored) { /* Already ended. */ }
    }

    private void prepareInstall() {
        try {
            PackageInstaller installer = context.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                    PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(UpdatePolicy.PACKAGE);
            params.setSize(offer.size);
            if (Build.VERSION.SDK_INT >= 31) {
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
            }
            sessionId = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(sessionId)) {
                try (FileInputStream input = new FileInputStream(apk);
                     OutputStream output = session.openWrite("base.apk", 0, offer.size)) {
                    offer.copyChecked(input, output);
                    session.fsync(output);
                }
                // The installer fills in the status extras. Only this app's private receiver can handle them.
                Intent status = new Intent(context, Result.class);
                PendingIntent reply = PendingIntent.getBroadcast(context, sessionId, status,
                        PendingIntent.FLAG_CANCEL_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
                if (cancelled) throw new IOException();
                session.commit(reply.getIntentSender());
            }
        } catch (Exception ignored) {
            if (sessionId >= 0) abandon(sessionId);
            main.post(() -> {
                if (cancelled || installing.get() != this) return;
                installing.clear();
                listener.installFailed();
            });
        }
    }

    public static final class Result extends BroadcastReceiver {
        @Override public void onReceive(Context ctx, Intent intent) {
            AndroidUpdate job = installing.get();
            if (job == null || job.cancelled || job.sessionId < 0 ||
                    intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != job.sessionId) return;
            installing.clear();
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) {
                    job.listener.confirmInstall(confirm);
                    return;
                }
            }
            if (status != PackageInstaller.STATUS_SUCCESS) job.listener.installFailed();
        }
    }
}
