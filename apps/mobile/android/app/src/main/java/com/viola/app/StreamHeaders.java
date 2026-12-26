package com.viola.app;

import android.net.Uri;
import androidx.annotation.OptIn;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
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

    /** Bütün oynatıcıların kaynak fabrikası: yerel dosya, Keşfet akışı ve bilgisayardan akış. */
    static DefaultMediaSourceFactory mediaSources(Context ctx) {
        return new DefaultMediaSourceFactory(factory(ctx)).setLoadErrorHandlingPolicy(new PcDataSource.RetryPolicy());
    }

    private static ResolvingDataSource.Factory factory(Context ctx) {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(20000);
        DataSource.Factory base = PcDataSource.factory(ctx, new DefaultDataSource.Factory(ctx, http)); // violapc:// bilgisayardan akar
        return new ResolvingDataSource.Factory(base, (DataSpec spec) -> {
            Uri u = spec.uri;
            String host = u.getHost();
            Map<String, String> h = headers;
            if (host != null && host.endsWith("googlevideo.com") && !h.isEmpty()) return spec.withAdditionalHeaders(h);
            return spec;
        });
    }
}
