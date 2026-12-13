package com.supera.phone;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashMap;

public final class UpdatePolicyTest {
    private static final byte[] APK = {1, 2, 3};
    private static final String HASH = UpdatePolicy.hash(APK);
    private static final String SIGNER = UpdatePolicy.hash(new byte[]{4});

    private static void check(boolean correct) {
        if (!correct) throw new AssertionError();
    }

    private static void reject(Object code, Object name, Object size, Object hash, Object signer) {
        try { new UpdatePolicy(code, name, size, hash, signer, 1, SIGNER); }
        catch (IllegalArgumentException expected) { return; }
        throw new AssertionError();
    }

    private static void rejectUrl(UpdatePolicy.Source source, HashMap<String, Object> fields) {
        try { source.packageUrl(fields); }
        catch (IllegalArgumentException expected) { return; }
        throw new AssertionError();
    }

    private static void sources(PairLink link) {
        UpdatePolicy.Source github = UpdatePolicy.Source.GITHUB;
        UpdatePolicy.Source mac = UpdatePolicy.Source.mac(link);
        check(github.manifest.equals("https://raw.githubusercontent.com/younfor/supera/android-releases/manifest.json"));
        check(mac.manifest.equals(UpdatePolicy.base(link) + "manifest.json"));
        HashMap<String, Object> fields = new HashMap<>();
        fields.put("versionName", "0.2.1");
        fields.put("versionCode", 3);
        fields.put("size", 3);
        fields.put("sha256", HASH);
        fields.put("signer", SIGNER);
        check(mac.packageUrl(fields).equals(UpdatePolicy.base(link) + "SuperA.apk"));
        String tag = "android-v0.2.1";
        String asset = github.packageUrl(fields);
        check(asset.equals("https://github.com/younfor/supera/releases/download/" + tag + "/SuperA.apk"));
        for (String key : new String[]{"url", "blob", "release"}) {
            fields.put(key, "https://example.org");
            rejectUrl(github, fields);
            rejectUrl(mac, fields);
            fields.remove(key);
        }
        for (Object bad : new Object[]{null, 7, "latest", "v1.2.3", "0.1.2-preview.01", "1.0.0/x",
                "1.02.3", "1.0.0?q=1", "1.0.0\n", "1.0.0#frag", "1.0.0%2f", "../1.2.3", "https://evil.example/"}) {
            fields.put("versionName", bad);
            rejectUrl(github, fields);
        }
        fields.put("versionName", "0.2.1");
        String host = "release-assets.githubusercontent.com";
        String cdn = "https://" + host + "/github-production-release-asset/123/ab-cd?sig=test";
        check(github.allowsRedirect(asset, 302, cdn));
        check(github.allowsRedirect(asset, 307, cdn.replace(host, "objects.githubusercontent.com")));
        check(!mac.allowsRedirect(asset, 302, cdn));
        check(!github.allowsRedirect(asset.replace("SuperA.apk", "SuperA-debug.apk"), 302, cdn));
        check(!github.allowsRedirect(asset.replace(tag, "v0.2.0-preview.67"), 302, cdn));
        check(!github.allowsRedirect(github.manifest, 302, cdn));
        check(!github.allowsRedirect(cdn, 302, cdn));
        check(!github.allowsRedirect(asset.replace(tag, "other"), 302, cdn));
        check(!github.allowsRedirect(asset, 404, cdn));
        for (String bad : new String[]{null, asset, "http://192.168.0.2:8080/", cdn.replace("https", "http"),
                cdn + "#hash", cdn.replace(host, host + ".example.org"), cdn.replace(host, "user@" + host),
                cdn.replace(host, host + "@evil.example"), cdn.replace(host, host + ":443"),
                cdn.replace(host, host + "\\"), cdn.replace("123", ".."), cdn.replace("123", "%2e%2e"),
                cdn.replace("asset/", "other/")}) {
            check(!github.allowsRedirect(asset, 302, bad));
        }
        check(!UpdatePolicy.githubDue(false, 0, 100));
        check(UpdatePolicy.githubDue(true, 0, 100));
        check(!UpdatePolicy.githubDue(true, 100, 100 + 21599999L));
        check(UpdatePolicy.githubDue(true, 100, 100 + 21600000L));
    }

    public static void main(String[] args) throws IOException {
        PairLink link = PairLink.parse("http://192.168.0.7:4318/#pair=0123456789abcdefghijklmnopqrstuvwxyzABCDE_-");
        sources(link);
        check(UpdatePolicy.base(link).equals("http://192.168.0.7:4318/_android/" +
                "b53e496a88b973d985103ddca35921b3fc177933b8f256cfd05ed9eda2affee4/"));
        String name = "0.2.0";
        reject(1, name, 3, HASH, SIGNER);
        reject(-1, name, 3, HASH, SIGNER);
        reject(2_100_000_001, name, 3, HASH, SIGNER);
        reject("2", name, 3, HASH, SIGNER);
        reject(2.7, name, 3, HASH, SIGNER);
        reject(2, name + "\n0", 3, HASH, SIGNER);
        reject(2, name, 0, HASH, SIGNER);
        reject(2, name, 8388609, HASH, SIGNER);
        reject(2, name, "3", HASH, SIGNER);
        reject(2, name, 3, HASH.substring(1), SIGNER);
        reject(2, name, 3, HASH.toUpperCase(), SIGNER);
        reject(2, name, 3, HASH, HASH);
        reject(2, name, 3, HASH, null);
        UpdatePolicy policy = new UpdatePolicy(2, name, 3, HASH, SIGNER, 1, SIGNER);
        check(policy.matchesApk("com.supera.phone", 2, name, SIGNER));
        check(!policy.matchesApk("com.other", 2, name, SIGNER));
        check(!policy.matchesApk("com.supera.phone", 1, name, SIGNER));
        check(!policy.matchesApk("com.supera.phone", 3, name, SIGNER));
        check(!policy.matchesApk("com.supera.phone", 2, "0.3.0", SIGNER));
        check(!policy.matchesApk("com.supera.phone", 2, name, HASH));
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        policy.copyChecked(new ByteArrayInputStream(APK), output);
        check(Arrays.equals(APK, output.toByteArray()));
        Thread.currentThread().interrupt();
        try {
            policy.copyChecked(new ByteArrayInputStream(APK), new ByteArrayOutputStream());
            throw new AssertionError();
        } catch (IOException expected) {
            check(Thread.interrupted());
        }
        for (byte[] bad : new byte[][]{{}, {1, 2}, {1, 2, 4}, {1, 2, 3, 4}}) {
            try { policy.copyChecked(new ByteArrayInputStream(bad), new ByteArrayOutputStream()); }
            catch (IOException expected) { continue; }
            throw new AssertionError();
        }
        System.out.println("Android update policy OK");
    }
}
