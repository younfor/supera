package com.supera.phone;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

final class QrDecoder {
    private final QRCodeReader reader = new QRCodeReader();

    String read(byte[] luminance, int width, int height) {
        try {
            PlanarYUVLuminanceSource image = new PlanarYUVLuminanceSource(
                    luminance, width, height, 0, 0, width, height, false);
            return reader.decode(new BinaryBitmap(new HybridBinarizer(image))).getText();
        } catch (ReaderException ignored) {
            return null;
        } finally {
            reader.reset();
        }
    }
}
