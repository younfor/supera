package com.supera.phone;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Map;

/** The GitHub source never receives a pairing URL, Mac address or derived token. */
final class UpdatePolicy {
    static final String PACKAGE = "com.supera.phone";
    static final int MAX_SIZE = 8 * 1024 * 1024;
    final int versionCode, size;
    final String versionName, sha256, signer;
    static final class AlreadyCurrent extends IllegalArgumentException {}

    static final class Source {
        static final Source GITHUB = new Source(null);
        private static final String RELEASES = "https://github.com/younfor/supera/releases/download/";
        private static final String TAG = "v(0|[1-9][0-9]{0,8})(\\.(0|[1-9][0-9]{0,8})){2}-preview\\.[1-9][0-9]{0,11}";
        private final String local;
        final String manifest;

        private Source(String local) {
            this.local = local;
            manifest = local == null
                    ? "https://raw.githubusercontent.com/younfor/supera/main/android/preview.json"
                    : local + "manifest.json";
        }

        static Source mac(PairLink link) { return new Source(base(link)); }

        String packageUrl(Map<String, Object> fields) {
            if (local != null) {
                if (fields.size() != 5) throw new IllegalArgumentException();
                return local + "SuperA.apk";
            }
            Object tag = fields.get("release");
            Object blob = fields.get("blob");
            if (fields.size() != 7 || !(tag instanceof String) || !((String) tag).matches(TAG) ||
                    !(blob instanceof String) || !((String) blob).matches("[0-9a-f]{40}")) {
                throw new IllegalArgumentException();
            }
            return RELEASES + tag + "/SuperA-debug.apk";
        }

        // Only the fixed GitHub release endpoint may redirect, and only once.
        boolean allowsRedirect(String from, int status, String to) {
            if (local != null || !from.startsWith(RELEASES) ||
                    !from.substring(RELEASES.length()).matches(TAG + "/SuperA-debug\\.apk") ||
                    !(status == 301 || status == 302 || status == 303 || status == 307 || status == 308) ||
                    to == null || to.length() > 8192) return false;
            try {
                URI url = URI.create(to);
                String authority = url.getRawAuthority();
                return "https".equals(url.getScheme()) && url.getRawFragment() == null &&
                        ("release-assets.githubusercontent.com".equals(authority) ||
                                "objects.githubusercontent.com".equals(authority)) &&
                        url.getRawPath().matches("/github-production-release-asset/[0-9]+/[0-9a-fA-F-]+");
            } catch (IllegalArgumentException malformed) { return false; }
        }
    }

    static boolean githubDue(boolean enabled, long last, long now) {
        return enabled && (last <= 0 || last > now || now - last >= 6 * 60 * 60 * 1000L);
    }

    static String base(PairLink link) {
        String key = link.url.substring(link.url.lastIndexOf('=') + 1);
        String token = hash(("supera-android-v1:" + key).getBytes(StandardCharsets.UTF_8));
        return "http://" + link.address + "/_android/" + token + "/";
    }

    UpdatePolicy(Object code, Object name, Object bytes, Object digest, Object cert,
                 long localCode, String localSigner) {
        if (!(code instanceof Integer) || (int) code < 1 || (int) code > 2_100_000_000 || localCode < 1 ||
                !(name instanceof String) || !((String) name).matches("[0-9]{1,9}(\\.[0-9]{1,9}){2}") ||
                !(bytes instanceof Integer) || (int) bytes < 1 || (int) bytes > MAX_SIZE ||
                !(digest instanceof String) || !((String) digest).matches("[0-9a-f]{64}") ||
                localSigner == null || !localSigner.matches("[0-9a-f]{64}") || !localSigner.equals(cert)) {
            throw new IllegalArgumentException();
        }
        if ((int) code <= localCode) throw new AlreadyCurrent();
        versionCode = (int) code;
        versionName = (String) name;
        size = (int) bytes;
        sha256 = (String) digest;
        signer = localSigner;
    }

    boolean matchesApk(String id, long code, String name, String cert) {
        return PACKAGE.equals(id) && versionCode == code && versionName.equals(name) && signer.equals(cert);
    }

    private static MessageDigest sha() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }

    static String hash(byte[] value) { return hex(sha().digest(value)); }

    private static String hex(byte[] value) {
        String digits = "0123456789abcdef";
        StringBuilder result = new StringBuilder(64);
        for (byte b : value) result.append(digits.charAt((b & 255) >> 4)).append(digits.charAt(b & 15));
        return result.toString();
    }

    // Check the actual bytes, even if Content-Length was absent or misleading.
    void copyChecked(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[16384];
        MessageDigest md = sha();
        int remaining = size;
        while (remaining > 0) {
            if (Thread.currentThread().isInterrupted()) throw new IOException();
            int count = input.read(buffer, 0, Math.min(remaining, buffer.length));
            if (count <= 0) throw new IOException();
            output.write(buffer, 0, count);
            md.update(buffer, 0, count);
            remaining -= count;
        }
        if (input.read() != -1 || !sha256.equals(hex(md.digest()))) throw new IOException();
    }
}
