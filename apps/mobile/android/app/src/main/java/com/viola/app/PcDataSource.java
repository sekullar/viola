package com.viola.app;

import android.content.Context;
import android.net.Uri;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSourceException;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.FileDataSource;
import androidx.media3.datasource.TransferListener;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import java.io.EOFException;
import java.io.File;
import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * violapc:// adreslerini okur: önceden yüklenmiş dosya varsa ondan, yoksa bilgisayardan HTTP ile (ileri sarma: Range).
 * Diğer bütün adresler olduğu gibi asıl kaynağa gider.
 */
@OptIn(markerClass = UnstableApi.class)
final class PcDataSource implements DataSource {
    static DataSource.Factory factory(Context ctx, DataSource.Factory upstream) {
        final Context app = ctx.getApplicationContext();
        return () -> new PcDataSource(app, upstream.createDataSource());
    }

    /** Ağ kısa süre kesilince akış şarkısı ~25 sn boyunca yeniden denenir; diğer kaynaklarda varsayılan (3 deneme) kalır. */
    static final class RetryPolicy extends DefaultLoadErrorHandlingPolicy {
        private static final int PC_RETRIES = 8;

        RetryPolicy() {
            super(PC_RETRIES);
        }

        @Override
        public long getRetryDelayMsFor(LoadErrorInfo info) {
            if (!PcStreams.isPc(info.loadEventInfo.dataSpec.uri) && info.errorCount > DEFAULT_MIN_LOADABLE_RETRY_COUNT) return C.TIME_UNSET;
            return super.getRetryDelayMsFor(info);
        }
    }

    private final Context ctx;
    private final DataSource upstream;
    private final FileDataSource file = new FileDataSource();
    private DataSource active; // upstream ya da file; HTTP okunurken null
    private PcHttp.Response http;
    private long remaining;
    private Uri uri;

    private PcDataSource(Context ctx, DataSource upstream) {
        this.ctx = ctx;
        this.upstream = upstream;
    }

    @Override
    public void addTransferListener(TransferListener listener) {
        upstream.addTransferListener(listener);
        file.addTransferListener(listener);
    }

    @Override
    public long open(DataSpec spec) throws IOException {
        uri = spec.uri;
        if (!PcStreams.isPc(spec.uri)) {
            active = upstream;
            return upstream.open(spec);
        }
        String id = PcStreams.idOf(spec.uri);
        File cached = PcPreloader.cached(ctx, id);
        if (cached != null) {
            active = file;
            return file.open(spec.buildUpon().setUri(Uri.fromFile(cached)).build());
        }
        long to = spec.length == C.LENGTH_UNSET ? -1 : spec.position + spec.length - 1;
        http = PcStreams.open(ctx, id, false, spec.position, to);
        if (http.status == 416) {
            if (http.total != spec.position) throw new DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE);
            remaining = 0;
            return spec.length == C.LENGTH_UNSET ? 0 : spec.length;
        }
        if (http.length < 0 || (http.status == 200 && spec.position > 0)) throw new IOException("Geçersiz yanıt");
        remaining = http.length;
        return spec.length == C.LENGTH_UNSET ? remaining : spec.length;
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
        if (active != null) return active.read(buffer, offset, length);
        if (length == 0) return 0;
        if (remaining == 0) return C.RESULT_END_OF_INPUT;
        int n = http.in.read(buffer, offset, (int) Math.min(length, remaining));
        if (n < 0) throw new EOFException("Akış yarıda kesildi"); // yeniden deneme kaldığı bayttan sürer
        remaining -= n;
        return n;
    }

    @Override
    public Uri getUri() {
        return active == upstream ? upstream.getUri() : uri;
    }

    @Override
    public Map<String, List<String>> getResponseHeaders() {
        return active == upstream ? upstream.getResponseHeaders() : Collections.emptyMap();
    }

    @Override
    public void close() throws IOException {
        DataSource a = active;
        active = null;
        uri = null;
        if (http != null) http.close();
        http = null;
        if (a != null) a.close();
    }
}
