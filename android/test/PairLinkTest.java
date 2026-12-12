package com.supera.phone;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;

public class PairLinkTest {
    static final String token = "0123456789abcdefghijklmnopqrstuvwxyzABCDE_-";

    static void check(boolean pass) {
        if (!pass) throw new AssertionError("Pairing validation failed");
    }

    public static void main(String[] args) throws Exception {
        String url = "http://192.168.1.8:49152/#pair=" + token;
        PairLink link = PairLink.parse(url);
        check(link != null && link.address.equals("192.168.1.8:49152"));
        check(link.url.equals(url));
        for (String host : new String[]{"10.0.0.1:1", "192.168.255.250:65535",
                "172.16.0.1:123", "172.31.255.254:8080"}) {
            check(PairLink.parse(url.replace(link.address, host)) != null);
        }
        for (String host : new String[]{"127.0.0.1:88", "0.0.0.0:88", "localhost:88", "10.0.0.1",
                "192.168.0.1:0", "10.1.1.1:065", "172.32.1.1:99", "172.15.2.1:65535", "10.0.1.256:42",
                "10.0.01.4:42", "169.254.1.1:42", "192.168.0.1:65536", "8.8.8.8:80", "[::1]:80",
                "10.0.1.1@bad.test:42", "10.0.0.1.test:42", "10.0.0.1:88?key=x", "10.0.0.1:80/..",
                "10.0.0.1:80\\@evil.test:80", "10.0.0.1:80%2f", "10.0.0.1:80\n"}) {
            check(PairLink.parse(url.replace(link.address, host)) == null);
        }
        for (String input : new String[]{null, "", " " + url, url + "\r", url + "&extra",
                url.replace("http:", "https:"), url.replace("#pair=", "?pair="), url + "A",
                url.substring(0, url.length() - 1), url.replace('_', '+')}) {
            check(PairLink.parse(input) == null);
        }

        BitMatrix qr = new QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 480, 480);
        byte[] pixels = new byte[640 * 480];
        java.util.Arrays.fill(pixels, (byte) 255);
        for (int y = 0; y < 480; ++y) for (int x = 0; x < 480; ++x) {
            if (qr.get(y, 479 - x)) pixels[640 * y + x + 80] = 0;
        }
        QrDecoder decoder = new QrDecoder();
        check(url.equals(decoder.read(pixels, 640, 480)));
        check(decoder.read(new byte[640 * 480], 640, 480) == null);
        System.out.println("Pairing URL and offline QR tests passed.");
    }
}
