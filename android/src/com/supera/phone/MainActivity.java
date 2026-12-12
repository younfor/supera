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
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

public final class MainActivity extends Activity implements Scanner.Listener, AndroidUpdate.Listener {
    private static final int CAMERA = 10;
    private static final int INK = 0xfff4f5fa, MUTED = 0xffb2b3bc, GOLD = 0xffffcc61;
    private LinearLayout body;
    private FrameLayout preview;
    private Scanner camera;
    private boolean scanOnResume;
    private PairLink pending;
    private AndroidUpdate update;
    private String updateVersion;
    private boolean systemDialog;
    private TextView githubStatus;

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

    private TextView text(String label, int size, int color, boolean bold, int top) {
        TextView view = new TextView(this);
        view.setText(label);
        view.setTextSize(size);
        view.setTextColor(color);
        if (bold) view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        view.setGravity(Gravity.CENTER);
        view.setLineSpacing(dp(4), 1);
        add(view, width(), -2, top);
        return view;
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
        cancelUpdate();
        preview = null;
        if (camera != null) camera.stop();
        camera = null;
        pending = null;
        githubStatus = null;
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
        add(glyph, dp(104), dp(104), 28);
        text(getString(R.string.home_title), 25, INK, true, 26);
        text(getString(R.string.home_help), 15, MUTED, false, 12);
        if (message != null) text(message, 14, GOLD, false, 20);
        button(getString(R.string.scan), true, v -> requestCamera());
        button(getString(R.string.paste), false, v -> paste());
        updateSwitch(false);
        updateSwitch(true);
        githubStatus = text(getString(R.string.online_ready), 13, MUTED, false, 0);
        githubStatus.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        githubStatus.setPadding(dp(8), 0, dp(8), 0);
        githubStatus.setMinHeight(dp(44));
        githubStatus.setVisibility(githubEnabled() ? View.VISIBLE : View.GONE);
        githubStatus.setOnClickListener(v -> {
            if (updateVersion != null) offerUpdate(null);
            else if (update == null) checkGitHub(true);
        });
    }

    private void updateSwitch(boolean online) {
        String key = online ? "github" : "updates";
        Switch toggle = new Switch(this);
        toggle.setText(online ? R.string.online_switch : R.string.mac_switch);
        toggle.setTextColor(MUTED);
        toggle.setTextSize(14);
        toggle.setSwitchPadding(dp(12));
        toggle.setPadding(dp(8), 0, dp(8), 0);
        toggle.setChecked(getPreferences(MODE_PRIVATE).getBoolean(key, !online));
        int[][] states = {{android.R.attr.state_checked}, {}};
        toggle.setThumbTintList(new ColorStateList(states, new int[]{GOLD, INK}));
        toggle.setTrackTintList(new ColorStateList(states, new int[]{0x88ffcc61, 0xff55575e}));
        toggle.setOnCheckedChangeListener((v, enabled) -> {
            getPreferences(MODE_PRIVATE).edit().putBoolean(key, enabled).apply();
            if (online) {
                githubStatus.setVisibility(enabled ? View.VISIBLE : View.GONE);
                if (enabled) checkGitHub(true);
                else if (update != null && update.online) cancelUpdate();
            } else if (!enabled && update != null && !update.online) skip();
        });
        add(toggle, width(), dp(48), online ? 0 : 12);
    }

    private boolean githubEnabled() {
        return getPreferences(MODE_PRIVATE).getBoolean("github", false);
    }

    private void checkGitHub(boolean manual) {
        // No online check in a scan, share, pairing or installation flow.
        if (githubStatus == null || update != null || pending != null || preview != null) return;
        long now = System.currentTimeMillis();
        long last = manual ? 0 : getPreferences(MODE_PRIVATE).getLong("github.last", 0);
        if (!UpdatePolicy.githubDue(githubEnabled(), last, now)) return;
        getPreferences(MODE_PRIVATE).edit().putLong("github.last", now).apply();
        githubStatus.setTextColor(MUTED);
        githubStatus.setText(R.string.online_checking);
        update = new AndroidUpdate(this, this, UpdatePolicy.Source.GITHUB);
        update.check();
    }

    private void paste() {
        CharSequence text = null;
        try {
            ClipData clip = getSystemService(ClipboardManager.class).getPrimaryClip();
            if (clip != null && clip.getItemCount() == 1) text = clip.getItemAt(0).getText();
        } catch (RuntimeException ignored) { /* No clipboard access. */ }
        if (text == null) home(getString(R.string.no_link));
        else accept(text);
    }

    private void accept(CharSequence text) {
        PairLink link = PairLink.parse(text);
        if (link == null) {
            home(getString(R.string.invalid_link));
            return;
        }
        reset();
        pending = link;
        brand();
        text(getString(R.string.confirm_mac), 24, INK, true, 50);
        text(link.address, 21, GOLD, true, 15);
        text(getString(R.string.warning), 15, MUTED, false, 16);
        button(getString(R.string.connect), true, v -> connect());
        button(getString(R.string.cancel), false, v -> home(null));
        updateSwitch(false);
    }

    private void connect() {
        if (pending == null || update != null) return;
        if (!getPreferences(MODE_PRIVATE).getBoolean("updates", true)) {
            skip();
            return;
        }
        AndroidUpdate job = new AndroidUpdate(this, this, UpdatePolicy.Source.mac(pending));
        update = job;
        // The common no-update path should look like a normal handoff to the browser.
        body.postDelayed(() -> {
            if (update == job && updateVersion == null) progress(getString(R.string.checking));
        }, 220);
        job.check();
    }

    private void progress(String message) {
        body.removeAllViews();
        brand();
        text(message, 18, INK, true, 36);
        if (pending != null) text(pending.address, 15, MUTED, false, 12);
        dismissButton();
    }

    private void dismissButton() {
        if (pending == null) button(getString(R.string.not_now), false, v -> home(null));
        else button(getString(R.string.connect_first), false, v -> skip());
    }

    private void cancelUpdate() {
        if (update != null) update.cancel();
        update = null;
        updateVersion = null;
        systemDialog = false;
    }

    @Override public void available(String version) {
        updateVersion = version;
        if (update.online) {
            githubStatus.setTextColor(GOLD);
            githubStatus.setText(getString(R.string.online_available, version));
        } else offerUpdate(null);
    }

    @Override public void current() {
        if (!update.online) { skip(); return; }
        cancelUpdate();
        githubStatus.setText(R.string.online_current);
    }

    private void offerUpdate(String message) {
        githubStatus = null;
        body.removeAllViews();
        brand();
        text(getString(R.string.update_title, updateVersion), 22, INK, true, 36);
        String note = getPackageManager().canRequestPackageInstalls()
                ? getString(R.string.confirm_install) : getString(R.string.allow_install);
        text(getString(update.online ? R.string.source_online : R.string.source_mac) + "\n" + note,
                15, MUTED, false, 12);
        if (message != null) text(message, 14, GOLD, false, 16);
        button(getString(R.string.install), true, v -> {
            if (update == null || systemDialog) return;
            if (!getPackageManager().canRequestPackageInstalls()) {
                showSystem(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.fromParts("package", getPackageName(), null)));
                return;
            }
            progress(getString(R.string.preparing));
            update.install();
        });
        dismissButton();
    }

    private void showSystem(Intent intent) {
        systemDialog = true;
        try { startActivity(intent); }
        catch (RuntimeException ignored) {
            systemDialog = false;
            installFailed();
        }
    }

    @Override public void confirmInstall(Intent intent) { showSystem(intent); }

    @Override public void installFailed() {
        offerUpdate(getString(R.string.install_error));
    }

    @Override public void skip() {
        if (update != null && update.online) {
            cancelUpdate();
            if (githubStatus != null) githubStatus.setText(R.string.online_failed);
            return;
        }
        cancelUpdate();
        if (pending == null || isFinishing() || isDestroyed()) return;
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
        home(getString(R.string.no_browser));
    }

    private void requestCamera() {
        cancelUpdate();
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) scan();
        else requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != CAMERA) return;
        if (results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED) scanOnResume = true;
        else home(getString(R.string.camera_denied));
    }

    @Override protected void onResume() {
        super.onResume();
        if (systemDialog && update != null) {
            systemDialog = false;
            offerUpdate(getPackageManager().canRequestPackageInstalls() ? null : getString(R.string.install_denied));
        }
        if (scanOnResume) {
            scanOnResume = false;
            scan();
        } else checkGitHub(false);
    }

    private void scan() {
        reset();
        text(getString(R.string.scan_title), 23, INK, true, 0);
        text(getString(R.string.scan_hint), 15, MUTED, false, 12);
        preview = new FrameLayout(this);
        preview.setBackground(shape(0xff26272b, 24));
        preview.setClipToOutline(true);
        int edge = Math.min(width(), dp(320));
        add(preview, edge, edge, 24);
        button(getString(R.string.stop_scan), false, v -> home(null));
        FrameLayout target = preview;
        target.post(() -> {
            if (preview != target || !target.isAttachedToWindow()) return;
            camera = new Scanner(target, this);
            camera.start();
        });
    }

    @Override protected void onPause() {
        if (preview != null || ((pending != null || update != null) && !systemDialog)) home(null);
        super.onPause();
    }

    @Override protected void onDestroy() {
        cancelUpdate();
        super.onDestroy();
    }

    @Override public void decoded(String text) { accept(text); }
    @Override public void unavailable() { home(getString(R.string.camera_error)); }
}
