package com.mingxi.finance;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.SslErrorHandler;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class MainActivity extends Activity {
    private static final String PREFS = "mingxi_client_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final int REQ_CAMERA_IMAGE = 1001;
    private static final int REQ_CHOOSER = 1002;
    private static final int REQ_CAMERA_PERMISSION = 1003;

    private FrameLayout rootLayout;
    private WebView webView;
    private SharedPreferences prefs;
    private final Set<String> trustedHosts = new HashSet<>();
    private ValueCallback<Uri[]> pendingFileCallback;
    private Uri cameraPhotoUri;
    private boolean pendingDirectCamera = false;
    private boolean browserVisible = false;
    private String currentUrl = null;

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#173F31"));
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        rootLayout = new FrameLayout(this);
        setContentView(rootLayout);
        initWebView();

        String saved = prefs.getString(KEY_SERVER_URL, "");
        if (saved != null && !saved.trim().isEmpty()) {
            showBrowser(saved);
        } else {
            showSetup(false);
        }
    }

    private String readClientBuildId() {
        try (InputStream in = getAssets().open("client-build-id.txt")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[256];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            String text = new String(out.toByteArray(), "UTF-8").trim();
            if (text.matches("[a-zA-Z0-9.]+")) return text;
        } catch (Exception ignored) {
        }
        return "0.0.0";
    }

    private String defaultServerUrl() {
        try (InputStream in = getAssets().open("default-server-url.txt")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[512];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            String text = new String(out.toByteArray(), "UTF-8").trim();
            if (!text.isEmpty()) return text;
        } catch (Exception ignored) {
        }
        return "https://127.0.0.1:3443";
    }

    private String normalizeUrl(String raw) {
        String url = raw == null ? "" : raw.trim();
        if (url.isEmpty()) return url;
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "https://" + url;
        }
        while (url.endsWith("/")) url = url.substring(0, url.length() - 1);
        return url;
    }

    private void hideKeyboard() {
        View focus = getCurrentFocus();
        if (focus != null) {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
        }
    }

    private void showSetup(boolean allowCancel) {
        hideKeyboard();
        browserVisible = false;
        rootLayout.removeAllViews();

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#F5F7F6"));
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(24), dp(56), dp(24), dp(32));
        scroll.addView(container);

        TextView badge = new TextView(this);
        badge.setText("明晰财务");
        badge.setTextSize(28);
        badge.setTextColor(Color.parseColor("#173F31"));
        badge.setTypeface(null, android.graphics.Typeface.BOLD);
        container.addView(badge);

        TextView subtitle = new TextView(this);
        subtitle.setText("请输入公司服务器的访问地址，连接后即可登录、拍照上传发票和审批报销。");
        subtitle.setTextSize(14);
        subtitle.setTextColor(Color.parseColor("#4E6257"));
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subParams.setMargins(0, dp(12), 0, dp(24));
        container.addView(subtitle, subParams);

        TextView label = new TextView(this);
        label.setText("服务器地址");
        label.setTextSize(14);
        label.setTextColor(Color.parseColor("#1B2B23"));
        container.addView(label);

        final EditText input = new EditText(this);
        String saved = prefs.getString(KEY_SERVER_URL, "");
        input.setText(saved != null && !saved.isEmpty() ? saved : defaultServerUrl());
        input.setTextSize(16);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setPadding(dp(14), 0, dp(14), 0);
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        inputParams.setMargins(0, dp(8), 0, dp(10));
        container.addView(input, inputParams);

        TextView hint = new TextView(this);
        hint.setText("示例：https://192.168.1.100:3443 或 http://192.168.1.100:5173\n不填写 http:// 或 https:// 时会自动补全 https://。\n地址可在 App 顶栏点「服务器」随时修改。");
        hint.setTextSize(12);
        hint.setLineSpacing(0, 1.35f);
        hint.setTextColor(Color.parseColor("#6B7D72"));
        LinearLayout.LayoutParams hintParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintParams.setMargins(0, dp(6), 0, dp(24));
        container.addView(hint, hintParams);

        Button connect = new Button(this);
        connect.setText("连接服务器");
        connect.setTextSize(16);
        connect.setTextColor(Color.WHITE);
        connect.setBackgroundColor(Color.parseColor("#176344"));
        LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        container.addView(connect, btnParams);
        connect.setOnClickListener(v -> {
            String normalized = normalizeUrl(input.getText().toString());
            if (normalized.length() < 10) {
                input.setError("请输入完整的服务器地址");
                return;
            }
            hideKeyboard();
            prefs.edit().putString(KEY_SERVER_URL, normalized).apply();
            showBrowser(normalized);
        });

        if (allowCancel) {
            Button cancel = new Button(this);
            cancel.setText("返回");
            cancel.setTextSize(15);
            cancel.setTextColor(Color.parseColor("#176344"));
            LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50));
            cancelParams.setMargins(0, dp(10), 0, 0);
            container.addView(cancel, cancelParams);
            cancel.setOnClickListener(v -> showBrowser(prefs.getString(KEY_SERVER_URL, currentUrl)));
        }

        rootLayout.addView(scroll);
    }

    private void attachWebView(ViewGroup parent) {
        ViewGroup existing = (ViewGroup) webView.getParent();
        if (existing != null) existing.removeView(webView);
        parent.addView(webView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
    }

    private void showBrowser(String url) {
        browserVisible = true;
        currentUrl = url;
        rootLayout.removeAllViews();

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setBackgroundColor(Color.WHITE);

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#173F31"));
        topBar.setPadding(dp(14), 0, dp(6), 0);
        column.addView(topBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50)));

        TextView title = new TextView(this);
        title.setText("明晰财务");
        title.setTextSize(17);
        title.setTypeface(null, android.graphics.Typeface.BOLD);
        title.setTextColor(Color.WHITE);
        topBar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button refreshBtn = new Button(this, null, android.R.style.Widget_Material_Button_Borderless);
        refreshBtn.setText("刷新");
        refreshBtn.setTextSize(13);
        refreshBtn.setTextColor(Color.parseColor("#E4F2E9"));
        refreshBtn.setOnClickListener(v -> webView.reload());
        topBar.addView(refreshBtn);

        Button serverBtn = new Button(this, null, android.R.style.Widget_Material_Button_Borderless);
        serverBtn.setText("服务器");
        serverBtn.setTextSize(13);
        serverBtn.setTextColor(Color.parseColor("#E4F2E9"));
        serverBtn.setOnClickListener(v -> showSetup(true));
        topBar.addView(serverBtn);

        attachWebView(column);
        rootLayout.addView(column);

        if (!url.equals(webView.getUrl())) {
            webView.loadUrl(url);
        }
    }

    private void initWebView() {
        webView = new WebView(MainActivity.this);
        webView.setBackgroundColor(Color.WHITE);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }
        settings.setUserAgentString(settings.getUserAgentString() + " MingxiClient-android/" + readClientBuildId());

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, final SslErrorHandler handler, SslError error) {
                final String host = Uri.parse(error.getUrl()).getHost();
                if (host != null && trustedHosts.contains(host)) {
                    handler.proceed();
                    return;
                }
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("服务器证书确认")
                        .setMessage("服务器「" + host + "」使用了未被系统默认信任的证书（常见于公司局域网自签名证书）。\n\n如果是你自己公司部署的服务器，可点「信任并继续」。")
                        .setPositiveButton("信任并继续", (dialog, which) -> {
                            if (host != null) trustedHosts.add(host);
                            handler.proceed();
                        })
                        .setNegativeButton("取消", (dialog, which) -> handler.cancel())
                        .setOnCancelListener(dialog -> handler.cancel())
                        .show();
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception e) {
                Toast.makeText(this, "请复制链接到系统浏览器下载", Toast.LENGTH_SHORT).show();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
                pendingFileCallback = filePathCallback;

                boolean wantsCapture = fileChooserParams.isCaptureEnabled();
                if (wantsCapture && launchCamera()) {
                    return true;
                }
                openFilePicker(wantsCapture);
                return true;
            }
        });
    }

    private boolean launchCamera() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            pendingDirectCamera = true;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERMISSION);
            return true;
        }
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, "mingxi-" + System.currentTimeMillis() + ".jpg");
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            cameraPhotoUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, cameraPhotoUri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (intent.resolveActivity(getPackageManager()) != null) {
                startActivityForResult(intent, REQ_CAMERA_IMAGE);
                return true;
            }
        } catch (Exception ignored) {
        }
        cameraPhotoUri = null;
        return false;
    }

    private void openFilePicker(boolean preferImages) {
        try {
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(preferImages ? "image/*" : "*/*");

            Intent cameraIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            if (cameraIntent.resolveActivity(getPackageManager()) != null && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                List<Intent> extras = new ArrayList<>();
                extras.add(cameraIntent);
                intent.putExtra(Intent.EXTRA_INITIAL_INTENTS, extras.toArray(new Intent[0]));
            }
            startActivityForResult(Intent.createChooser(intent, "选择发票文件或拍照"), REQ_CHOOSER);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "未找到可打开文件选择的应用", Toast.LENGTH_SHORT).show();
            deliverFileResult(null);
        }
    }

    private void deliverFileResult(Uri[] result) {
        if (pendingFileCallback != null) {
            pendingFileCallback.onReceiveValue(result);
            pendingFileCallback = null;
        }
        cameraPhotoUri = null;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_PERMISSION) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (pendingDirectCamera) {
                pendingDirectCamera = false;
                if (granted && launchCamera()) return;
            }
            openFilePicker(true);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CAMERA_IMAGE) {
            if (resultCode == RESULT_OK && cameraPhotoUri != null) {
                deliverFileResult(new Uri[]{cameraPhotoUri});
            } else {
                deliverFileResult(null);
            }
        } else if (requestCode == REQ_CHOOSER) {
            Uri[] results = resultCode == RESULT_OK ? WebChromeClient.FileChooserParams.parseResult(resultCode, data) : null;
            if (results == null && resultCode == RESULT_OK && data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
            deliverFileResult(results);
        }
    }

    @Override
    public void onBackPressed() {
        if (browserVisible && webView != null && webView.canGoBack()) {
            webView.goBack();
        } else if (!browserVisible) {
            String saved = prefs.getString(KEY_SERVER_URL, "");
            if (saved != null && !saved.isEmpty()) showBrowser(saved);
            else super.onBackPressed();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        deliverFileResult(null);
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
