package com.viola.app;

import android.net.Uri;
import androidx.annotation.OptIn;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import android.content.Context;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * Akıştan çalma (Keşfet): yt-dlp'nin verdiği googlevideo adresi, yt-dlp'nin kullandığı HTTP başlıklarıyla istenmeli
 * (User-Agent uyuşmazsa YouTube 403 verebilir). Yerel content:// dosyalar bu katmandan etkilenmez.
 */
@OptIn(markerClass = UnstableApi.class)
final class StreamHeaders {
    private static volatile Map<String, String> headers = Collections.emptyMap();

    static void set(Map<String, String> h) {
        headers = h == null ? Collections.<String, String>emptyMap() : new HashMap<>(h);
    }

    static ResolvingDataSource.Factory factory(Context ctx) {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(20000);
        DefaultDataSource.Factory base = new DefaultDataSource.Factory(ctx, http);
        return new ResolvingDataSource.Factory(base, (DataSpec spec) -> {
            Uri u = spec.uri;
            String host = u.getHost();
            Map<String, String> h = headers;
            if (host != null && host.endsWith("googlevideo.com") && !h.isEmpty()) return spec.withAdditionalHeaders(h);
            return spec;
        });
    }
}
