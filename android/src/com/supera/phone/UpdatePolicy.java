package com.supera.phone;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Only a validated, user-confirmed PairLink can supply the download origin. */
final class UpdatePolicy {
    static final String PACKAGE = "com.supera.phone";
    static final int MAX_SIZE = 8 * 1024 * 1024;
    final int versionCode, size;
    final String versionName, sha256, signer;

    static String base(PairLink link) {
        String key = link.url.substring(link.url.lastIndexOf('=') + 1);
        String token = hash(("supera-android-v1:" + key).getBytes(StandardCharsets.UTF_8));
        return "http://" + link.address + "/_android/" + token + "/";
    }

    UpdatePolicy(Object code, Object name, Object bytes, Object digest, Object cert,
                 long localCode, String localSigner) {
        if (!(code instanceof Integer) || (int) code <= localCode || (int) code > 2_100_000_000 || localCode < 1 ||
                !(name instanceof String) || !((String) name).matches("[0-9]{1,9}(\\.[0-9]{1,9}){2}") ||
                !(bytes instanceof Integer) || (int) bytes < 1 || (int) bytes > MAX_SIZE ||
                !(digest instanceof String) || !((String) digest).matches("[0-9a-f]{64}") ||
                localSigner == null || !localSigner.matches("[0-9a-f]{64}") || !localSigner.equals(cert)) {
            throw new IllegalArgumentException();
        }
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
