package com.supera.phone;

import android.graphics.ImageFormat;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Size;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.widget.FrameLayout;

import java.nio.ByteBuffer;
import java.util.Arrays;

/** Camera2 preview. Camera lifecycle runs on main, frame decoding on one disposable worker. */
final class Scanner extends CameraDevice.StateCallback implements SurfaceHolder.Callback {
    interface Listener {
        void decoded(String text);
        void unavailable();
    }

    private final FrameLayout frame;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final QrDecoder decoder = new QrDecoder();
    private final HandlerThread worker = new HandlerThread("QR");
    private Size size;
    private SurfaceView preview;
    private ImageReader reader;
    private CameraDevice device;
    private volatile boolean closed;
    private long lastFrame;
    private byte[] luma;

    Scanner(FrameLayout frame, Listener listener) {
        this.frame = frame;
        this.listener = listener;
    }

    private static Size choose(StreamConfigurationMap map) {
        Size best = null;
        if (map == null) return null;
        Size[] previews = map.getOutputSizes(SurfaceHolder.class);
        if (previews == null) return null;
        Size[] frames = map.getOutputSizes(ImageFormat.YUV_420_888);
        if (frames == null) return null;
        for (Size s : frames) {
            if (s.getWidth() > 1280 || s.getHeight() > 960 || !Arrays.asList(previews).contains(s)) continue;
            if (best == null || s.getWidth() * s.getHeight() > best.getWidth() * best.getHeight()) best = s;
        }
        return best;
    }

    void start() {
        CameraManager manager = frame.getContext().getSystemService(CameraManager.class);
        try {
            for (String id : manager.getCameraIdList()) {
                CameraCharacteristics info = manager.getCameraCharacteristics(id);
                if (!Integer.valueOf(CameraCharacteristics.LENS_FACING_BACK).equals(
                        info.get(CameraCharacteristics.LENS_FACING))) continue;
                size = choose(info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP));
                if (size == null) continue;
                int rotation = frame.getDisplay().getRotation() * 90;
                Integer sensor = info.get(CameraCharacteristics.SENSOR_ORIENTATION);
                boolean swap = sensor != null && (sensor - rotation) % 180 != 0;
                preview = new SurfaceView(frame.getContext());
                preview.getHolder().setFixedSize(size.getWidth(), size.getHeight());
                preview.getHolder().addCallback(this);
                float ratio = ((float) size.getWidth()) / size.getHeight();
                int edge = Math.min(frame.getWidth(), frame.getHeight());
                int longer = Math.round(edge * ratio);
                frame.addView(preview, new FrameLayout.LayoutParams(swap ? edge : longer, swap ? longer : edge, Gravity.CENTER));
                manager.openCamera(id, this, main);
                return;
            }
        } catch (CameraAccessException | RuntimeException ignored) { /* Camera disabled or unavailable. */ }
        fail();
    }

    @Override public void onOpened(CameraDevice camera) {
        if (closed) { camera.close(); return; }
        device = camera;
        configure();
    }

    @Override public void onDisconnected(CameraDevice camera) { camera.close(); fail(); }
    @Override public void onError(CameraDevice camera, int error) { camera.close(); fail(); }
    @Override public void surfaceCreated(SurfaceHolder holder) { configure(); }
    @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {}
    @Override public void surfaceDestroyed(SurfaceHolder holder) { fail(); }

    @SuppressWarnings("deprecation")
    private void configure() {
        if (closed || device == null || reader != null) return;
        Surface display = preview.getHolder().getSurface();
        if (!display.isValid()) return;
        try {
            reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 2);
            worker.start();
            reader.setOnImageAvailableListener(this::decode, new Handler(worker.getLooper()));
            CaptureRequest.Builder request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(display);
            request.addTarget(reader.getSurface());
            device.createCaptureSession(Arrays.asList(display, reader.getSurface()),
                    new CameraCaptureSession.StateCallback() {
                        @Override public void onConfigured(CameraCaptureSession session) {
                            if (closed) { session.close(); return; }
                            try { session.setRepeatingRequest(request.build(), null, main); }
                            catch (CameraAccessException | RuntimeException ignored) { fail(); }
                        }
                        @Override public void onConfigureFailed(CameraCaptureSession session) { fail(); }
                    }, main);
        } catch (CameraAccessException | RuntimeException ignored) { fail(); }
    }

    private void decode(ImageReader source) {
        if (closed) return;
        try (Image image = source.acquireLatestImage()) {
            long now = SystemClock.elapsedRealtime();
            if (image == null || now - lastFrame < 150) return;
            lastFrame = now;
            int w = image.getWidth(), h = image.getHeight();
            Image.Plane plane = image.getPlanes()[0];
            if (luma == null) luma = new byte[w * h];
            ByteBuffer buffer = plane.getBuffer();
            for (int y = 0; y < h; y++) {
                buffer.position(y * plane.getRowStride());
                buffer.get(luma, y * w, w);
            }
            String text = decoder.read(luma, w, h);
            if (text != null) main.post(() -> { if (!closed) listener.decoded(text); });
        } catch (IllegalStateException ignored) { /* Surface detached. */ }
    }

    private void fail() {
        if (!closed) listener.unavailable();
    }

    void stop() {
        closed = true;
        if (device != null) device.close();
        if (reader != null) {
            reader.setOnImageAvailableListener(null, null);
            new Handler(worker.getLooper()).post(reader::close);
            worker.quitSafely();
        }
        if (preview != null) {
            preview.getHolder().removeCallback(this);
            frame.removeView(preview);
        }
    }
}
