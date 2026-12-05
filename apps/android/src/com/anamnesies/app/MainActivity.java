package com.anamnesies.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Anamnesies on the phone. The app itself (PostgreSQL, FastAPI, Next.js under OpenShell) runs in Termux:
 * termux/setup.sh installs it once, termux/start.sh starts it. This activity shows the frontend from
 * 127.0.0.1:3000. While it does not answer, it opens Termux (whose new session starts Anamnesies and
 * brings this app back) and shows a start screen (assets/loading.html) with the services' progress,
 * which start.sh publishes on 127.0.0.1:3099 while they start.
 */
public class MainActivity extends Activity {
    private static final String APP_URL = "http://127.0.0.1:3000/";
    private static final String STATUS_URL = "http://127.0.0.1:3099/status.json";
    private static final String LOADING_URL = "file:///android_asset/loading.html";
    private static final String TERMUX = "com.termux";
    private static final int FILE_REQUEST = 1;
    private static final Pattern RGB = Pattern.compile("rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)");

    private final Handler ui = new Handler(Looper.getMainLooper());
    private WebView web;
    private ValueCallback<Uri[]> pendingFiles;
    private long startedAt;
    private boolean appShown;
    private volatile boolean polling;
    private String phase = "connecting";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(night() ? Color.BLACK : Color.WHITE);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        // The layout is designed in CSS pixels; Android's font size setting would only enlarge the text
        // and break the layout (the app has its own density setting).
        settings.setTextZoom(100);
        settings.setAllowFileAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                if ("127.0.0.1".equals(host) || "localhost".equals(host)) return false;
                // links to other sites open in the browser
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                syncSystemBars();
                if (LOADING_URL.equals(url)) pushProgress(null);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = callback;
                try {
                    startActivityForResult(params.createIntent(), FILE_REQUEST);
                } catch (ActivityNotFoundException e) {
                    pendingFiles = null;
                    return false;
                }
                return true;
            }
        });
        setContentView(web);
        setBarColor(night() ? Color.BLACK : Color.WHITE);

        if (state != null && web.restoreState(state) != null && web.getUrl() != null && web.getUrl().startsWith(APP_URL)) {
            appShown = true;
        } else {
            web.loadUrl(LOADING_URL);
        }
        startedAt = System.currentTimeMillis();
        if (!appShown) launch();
        ui.post(barSync);
    }

    private boolean night() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void launch() {
        new Thread(() -> {
            if (reachable(APP_URL + "api/auth")) {
                ui.post(this::showApp);
                return;
            }
            // start.sh may already be running (app reopened during the start): then only wait
            boolean starting = fetch(STATUS_URL) != null;
            ui.post(() -> {
                if (starting) phase = "running";
                else openTermux();
                poll();
            });
        }).start();
    }

    /**
     * The Termux build from Google Play lets no other app run commands, so this opens Termux: its new
     * session runs termux/start.sh (profile.d hook from termux/setup.sh), which starts Anamnesies in
     * the background and brings this app back to the front.
     */
    private void openTermux() {
        Intent intent = getPackageManager().getLaunchIntentForPackage(TERMUX);
        if (intent == null) {
            web.evaluateJavascript("document.getElementById('sub').textContent='Termux ist nicht installiert – Anamnesies läuft in Termux.'", null);
            return;
        }
        phase = "termux";
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            web.evaluateJavascript("document.getElementById('sub').textContent='Termux konnte nicht geöffnet werden.'", null);
        }
    }

    private void poll() {
        if (polling) return;
        polling = true;
        new Thread(() -> {
            while (polling) {
                if (reachable(APP_URL + "api/auth")) break;
                String status = fetch(STATUS_URL);
                if (status != null) phase = "running";
                ui.post(() -> pushProgress(status));
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException e) {
                    return;
                }
            }
            if (!polling) return;
            polling = false;
            ui.post(() -> {
                phase = "ready";
                pushProgress(null);
                ui.postDelayed(this::showApp, 450);
            });
        }).start();
    }

    private void pushProgress(String status) {
        if (appShown) return;
        long seconds = (System.currentTimeMillis() - startedAt) / 1000;
        String json = status != null && status.trim().startsWith("{") ? status : "null";
        web.evaluateJavascript("window.boot && window.boot(" + json + "," + seconds + ",'" + phase + "')", null);
    }

    private static boolean reachable(String url) {
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(1500);
            connection.setReadTimeout(5000);
            int code = connection.getResponseCode();
            connection.disconnect();
            return code > 0 && code < 500;
        } catch (Exception e) {
            return false;
        }
    }

    private static String fetch(String url) {
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(800);
            connection.setReadTimeout(2000);
            if (connection.getResponseCode() != 200) return null;
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
                return out.toString(StandardCharsets.UTF_8.name());
            } finally {
                connection.disconnect();
            }
        } catch (Exception e) {
            return null;
        }
    }

    private void showApp() {
        if (appShown) return;
        appShown = true;
        polling = false;
        web.loadUrl(APP_URL);
    }

    // ---- System bars in the page's own background color ------------------------------------------

    private final Runnable barSync = new Runnable() {
        @Override
        public void run() {
            syncSystemBars();
            ui.postDelayed(this, 1200);
        }
    };

    /** Reads the page's background (the theme can change at any time) and colors the bars with it. */
    private void syncSystemBars() {
        web.evaluateJavascript(
                "(function(){var c=getComputedStyle(document.body||document.documentElement).backgroundColor;"
                        + "if(!c||/rgba\\(.*,\\s*0\\)$/.test(c)||c==='transparent')c=getComputedStyle(document.documentElement).backgroundColor;return c;})()",
                value -> {
                    Integer color = parseColor(value);
                    if (color != null) setBarColor(color);
                });
    }

    private static Integer parseColor(String value) {
        if (value == null) return null;
        Matcher m = RGB.matcher(value);
        if (!m.find()) return null;
        if (m.group(4) != null && Float.parseFloat(m.group(4)) < 0.5f) return null;
        return Color.rgb(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
    }

    private int lastBarColor = 1;

    @SuppressWarnings("deprecation")
    private void setBarColor(int color) {
        if (color == lastBarColor) return;
        lastBarColor = color;
        Window window = getWindow();
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);
        boolean light = (Color.red(color) * 299 + Color.green(color) * 587 + Color.blue(color) * 114) / 1000 > 150;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(light ? mask : 0, mask);
            }
        } else {
            View decor = window.getDecorView();
            int flags = decor.getSystemUiVisibility();
            flags = light ? flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                    : flags & ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            decor.setSystemUiVisibility(flags);
        }
    }

    // ---- Lifecycle -----------------------------------------------------------------------------------

    @Override
    protected void onResume() {
        super.onResume();
        // back from Termux (or from the background): keep waiting, or recover if the app stopped
        if (!appShown && !polling) {
            startedAt = startedAt == 0 ? System.currentTimeMillis() : startedAt;
            poll();
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == FILE_REQUEST && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            pendingFiles = null;
            return;
        }
        super.onActivityResult(request, result, data);
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (appShown) web.saveState(state);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (appShown && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        polling = false;
        ui.removeCallbacks(barSync);
        web.destroy();
        super.onDestroy();
    }
}
