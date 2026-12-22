package com.viola.app;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ViolaPlayerPlugin.class);
        registerPlugin(ViolaDownloaderPlugin.class);
        registerPlugin(ViolaDiscoverPlugin.class);
        registerPlugin(ViolaSyncPlugin.class);
        super.onCreate(savedInstanceState);
        Launch.capture(getIntent());
        capturePair(getIntent());
        // Capacitor çekirdeği geri tuşunu kendisi yönetmez: WebView geçmişinde geri gidilebiliyorsa (oynatıcı, sayfa) onu kullan,
        // yoksa varsayılana (uygulamadan çık) bırak.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView w = getBridge() != null ? getBridge().getWebView() : null;
                if (w != null && w.canGoBack()) {
                    w.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });
        final View root = getWindow().getDecorView();
        // Ekran kenardan kenara çizilir; durum çubuğu/çentik ve alt çubuk yüksekliklerini web tarafına CSS değişkeni olarak ver.
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            float d = getResources().getDisplayMetrics().density;
            final String js = "document.documentElement.style.setProperty('--viola-safe-top','" + (bars.top / d) + "px');"
                + "document.documentElement.style.setProperty('--viola-safe-bottom','" + (bars.bottom / d) + "px');";
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
            }
            return ViewCompat.onApplyWindowInsets(v, insets);
        });
        ViewCompat.requestApplyInsets(root);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Launch.capture(intent);
        if (getBridge() != null) getBridge().triggerWindowJSEvent("violaroute");
        if (capturePair(intent) && getBridge() != null) getBridge().triggerWindowJSEvent("violapair");
    }

    /** viola://pair?... derin bağlantısı (kamera ile QR okutunca ya da Phoneix bildirimine dokununca): onay ekranı için bekleyen yük. */
    private static boolean capturePair(Intent i) {
        if (i == null || i.getData() == null) return false;
        android.net.Uri u = i.getData();
        if (!"viola".equals(u.getScheme()) || !"pair".equals(u.getHost())) return false;
        ViolaSyncPlugin.pendingUri = u.toString();
        i.setData(null);
        return true;
    }
}
