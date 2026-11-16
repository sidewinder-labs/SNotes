package dev.sidewinderlabs.notes;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int MAX_SHARED_IMAGE_BYTES = 15 * 1024 * 1024;

    private static void deleteDir(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File child : children) {
                if (child.isDirectory()) deleteDir(child);
                else child.delete();
            }
        }
        dir.delete();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Must be registered before super.onCreate() so the bridge exposes it to JS.
        registerPlugin(SNotesNativePlugin.class);
        try {
            File dataDir = getApplicationInfo().dataDir != null
                ? new File(getApplicationInfo().dataDir)
                : getFilesDir().getParentFile();
            if (dataDir != null) {
                File webviewDir = new File(dataDir, "app_webview");
                // Caches only. "Local Storage" and "IndexedDB" (the notes) are never touched.
                String[] staleDirs = new String[] {
                    "Service Worker", "CacheStorage", "Cache", "Code Cache", "GPUCache",
                    "Default/Service Worker", "Default/CacheStorage", "Default/Cache", "Default/Code Cache", "Default/GPUCache"
                };
                for (String rel : staleDirs) deleteDir(new File(webviewDir, rel));
            }
            deleteDir(getCacheDir());
        } catch (Exception ignored) {}
        super.onCreate(savedInstanceState);
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebView webView = getBridge().getWebView();
                webView.clearCache(true);
                webView.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
            }
        } catch (Exception ignored) {}
        // Only on a fresh start; after rotation the system re-delivers the original intent.
        if (savedInstanceState == null) captureShareIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (captureShareIntent(intent)) {
            try {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(
                        "window.__snotesCheckShare && window.__snotesCheckShare()", null));
                }
            } catch (Exception ignored) {}
        }
    }

    /** Stores an ACTION_SEND payload (text and/or one image) for the web app to pick up. */
    private boolean captureShareIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return false;
        try {
            JSONObject payload = new JSONObject();
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (subject != null) payload.put("title", subject);
            if (text != null) payload.put("text", text.toString());

            String type = intent.getType();
            if (type != null && type.startsWith("image/")) {
                @SuppressWarnings("deprecation")
                Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (uri != null) {
                    String mime = getContentResolver().getType(uri);
                    if (mime == null || !mime.startsWith("image/")) mime = "image/jpeg";
                    try (InputStream in = getContentResolver().openInputStream(uri)) {
                        if (in != null) {
                            ByteArrayOutputStream out = new ByteArrayOutputStream();
                            byte[] buf = new byte[64 * 1024];
                            int total = 0;
                            int n;
                            while ((n = in.read(buf)) != -1) {
                                total += n;
                                if (total > MAX_SHARED_IMAGE_BYTES) break;
                                out.write(buf, 0, n);
                            }
                            if (total <= MAX_SHARED_IMAGE_BYTES) {
                                payload.put("image", "data:" + mime + ";base64,"
                                    + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
                                String last = uri.getLastPathSegment();
                                if (last != null) payload.put("imageName", last);
                            }
                        }
                    }
                }
            }
            if (payload.length() == 0) return false;
            SNotesNativePlugin.pendingShare = payload.toString();
            // Consume the intent so a rotation/recreate doesn't import it twice.
            intent.setAction(Intent.ACTION_MAIN);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
