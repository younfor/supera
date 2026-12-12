package com.supera.phone;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class MainActivity extends Activity implements Scanner.Listener {
    private static final int CAMERA = 10;
    private static final int INK = 0xfff4f5fa, MUTED = 0xffb2b3bc, GOLD = 0xffffcc61;
    private LinearLayout body;
    private FrameLayout preview;
    private Scanner camera;
    private boolean scanOnResume;
    private PairLink pending;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setGravity(Gravity.CENTER);
        body.setPadding(dp(24), dp(24), dp(24), dp(24));
        scroll.addView(body, -1, -2);
        setContentView(scroll);
        Intent incoming = getIntent();
        setIntent(new Intent(Intent.ACTION_MAIN));
        if (state == null && Intent.ACTION_SEND.equals(incoming.getAction())) {
            CharSequence text = null;
            if ("text/plain".equals(incoming.getType())) {
                try { text = incoming.getCharSequenceExtra(Intent.EXTRA_TEXT); }
                catch (RuntimeException ignored) { /* Malformed shared data. */ }
            }
            accept(text);
        } else home(null);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void add(View child, int width, int height, int top) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(width, height);
        params.topMargin = dp(top);
        body.addView(child, params);
    }

    private int width() {
        return Math.min(dp(370), getResources().getDisplayMetrics().widthPixels - dp(48));
    }

    private GradientDrawable shape(int color, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        return drawable;
    }

    private void text(String label, int size, int color, boolean bold, int top) {
        TextView view = new TextView(this);
        view.setText(label);
        view.setTextSize(size);
        view.setTextColor(color);
        if (bold) view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        view.setGravity(Gravity.CENTER);
        view.setLineSpacing(dp(4), 1);
        add(view, width(), -2, top);
    }

    private void button(String label, boolean primary, View.OnClickListener action) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(16);
        button.setMinHeight(dp(54));
        button.setTextColor(primary ? 0xff211b10 : INK);
        button.setStateListAnimator(null);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x30000000),
                shape(primary ? GOLD : 0xff2c2d32, 16), null));
        button.setOnClickListener(action);
        add(button, width(), -2, primary ? 28 : 12);
    }

    private void reset() {
        preview = null;
        if (camera != null) camera.stop();
        camera = null;
        pending = null;
        body.removeAllViews();
    }

    private void brand() {
        ImageView image = new ImageView(this);
        image.setImageResource(R.drawable.brand);
        add(image, dp(76), dp(76), 0);
        text("SuperA", 26, INK, true, 8);
    }

    private void home(String message) {
        reset();
        brand();
        ImageView glyph = new ImageView(this);
        glyph.setImageResource(R.drawable.scan);
        glyph.setBackground(shape(0xff26272b, 30));
        glyph.setPadding(dp(22), dp(22), dp(22), dp(22));
        add(glyph, dp(118), dp(118), 50);
        text("连接到 Mac", 25, INK, true, 26);
        text("让手机和 Mac 连上同一个可信 Wi-Fi。\n在 Mac 的 SuperA 按 ⇧⌘M，开启扫码。", 15, MUTED, false, 12);
        if (message != null) text(message, 14, GOLD, false, 20);
        button("扫码连接", true, v -> requestCamera());
        button("粘贴配对链接", false, v -> paste());
        text("扫码在本机完成，确认后用浏览器打开。", 13, MUTED, false, 24);
    }

    private void paste() {
        CharSequence text = null;
        try {
            ClipData clip = getSystemService(ClipboardManager.class).getPrimaryClip();
            if (clip != null && clip.getItemCount() == 1) text = clip.getItemAt(0).getText();
        } catch (RuntimeException ignored) { /* No clipboard access. */ }
        if (text == null) home("剪贴板里没有配对链接。");
        else accept(text);
    }

    private void accept(CharSequence text) {
        PairLink link = PairLink.parse(text);
        if (link == null) {
            home("无法识别，请使用 SuperA 显示的配对二维码。");
            return;
        }
        reset();
        pending = link;
        brand();
        text("核对 Mac 地址", 24, INK, true, 50);
        text(link.address, 21, GOLD, true, 15);
        text("确认这是你的 Mac。连接使用局域网明文 HTTP，配对后可以查看会话、操作终端。", 15, MUTED, false, 16);
        button("在浏览器中连接", true, v -> connect());
        button("取消", false, v -> home(null));
    }

    private void connect() {
        if (pending == null) return;
        try {
            // Resolve a browser before handing off the one-use secret.
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse("http://example.invalid/"))
                    .addCategory(Intent.CATEGORY_BROWSABLE);
            ResolveInfo browser = getPackageManager().resolveActivity(view, PackageManager.MATCH_DEFAULT_ONLY);
            if (browser != null && browser.activityInfo != null && !"android".equals(browser.activityInfo.packageName)) {
                view.setClassName(browser.activityInfo.packageName, browser.activityInfo.name);
                view.setData(Uri.parse(pending.url));
                pending = null;
                startActivity(view);
                finish();
                return;
            }
        } catch (RuntimeException ignored) { /* Never log or display a pairing URL. */ }
        home("请先设置默认浏览器，再重新连接。");
    }

    private void requestCamera() {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) scan();
        else requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != CAMERA) return;
        if (results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED) scanOnResume = true;
        else home("相机权限未开启，也可以粘贴配对链接。");
    }

    @Override protected void onResume() {
        super.onResume();
        if (scanOnResume) {
            scanOnResume = false;
            scan();
        }
    }

    private void scan() {
        reset();
        text("扫描配对二维码", 23, INK, true, 0);
        text("将 Mac 上的二维码放入取景框", 15, MUTED, false, 12);
        preview = new FrameLayout(this);
        preview.setBackground(shape(0xff26272b, 24));
        preview.setClipToOutline(true);
        int edge = Math.min(width(), dp(320));
        add(preview, edge, edge, 24);
        button("取消扫码", false, v -> home(null));
        FrameLayout target = preview;
        target.post(() -> {
            if (preview != target || !target.isAttachedToWindow()) return;
            camera = new Scanner(target, this);
            camera.start();
        });
    }

    @Override protected void onPause() {
        if (preview != null || pending != null) home(null);
        super.onPause();
    }

    @Override public void decoded(String text) { accept(text); }
    @Override public void unavailable() { home("相机暂不可用，请稍后重试或粘贴配对链接。"); }
}
