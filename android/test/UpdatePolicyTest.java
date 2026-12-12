package com.supera.phone;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Arrays;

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

    public static void main(String[] args) throws IOException {
        PairLink link = PairLink.parse("http://192.168.0.7:4318/#pair=0123456789abcdefghijklmnopqrstuvwxyzABCDE_-");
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
