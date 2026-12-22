package com.viola.app;

import android.content.Context;
import android.net.Uri;
import android.util.Log;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;
import java.io.File;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * Keşfet akış adresi çözücü (yt-dlp) + süre damgalı önbellek. Hem ViolaDiscoverPlugin (playStream/prefetch) hem
 * StreamRefresher (çalarken süresi dolan adresi yenileme) kullanır; ikisi aynı süreçte, önbellek ortak.
 *  - TTL 5 sa (googlevideo adresleri ~6 sa geçerli), adresteki expire= değerinden 30 dk önce de bayat sayılır.
 *  - En çok 8 kayıt (LRU).
 *  - Aynı id için aynı anda tek çözme: ikinci istek sürmekte olanı bekler (önceden çözme + Oynat çakışması).
 */
final class StreamResolver {
    private static final String TAG = "ViolaDiscover";
    static final long TTL_MS = 5L * 60 * 60 * 1000;
    private static final long EXPIRE_MARGIN_MS = 30L * 60 * 1000;
    private static final int MAX_ENTRIES = 8;
    private static final Pattern YT_ID = Pattern.compile("(?:v=|youtu\\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})");

    static final class Entry {
        final String url;
        final String headersJson;
        final long at;

        Entry(String url, String headersJson, long at) {
            this.url = url;
            this.headersJson = headersJson;
            this.at = at;
        }

        boolean fresh() {
            return !isStale(url, at);
        }

        Map<String, String> headers() {
            Map<String, String> h = new HashMap<>();
            try {
                JSONObject hj = new JSONObject(headersJson);
                for (Iterator<String> it = hj.keys(); it.hasNext(); ) {
                    String k = it.next();
                    h.put(k, hj.optString(k));
                }
            } catch (Exception ignored) {
            }
            return h;
        }
    }

    private static final Object LOCK = new Object();
    private static final LinkedHashMap<String, Entry> cache = new LinkedHashMap<String, Entry>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, StreamResolver.Entry> e) {
            return size() > MAX_ENTRIES;
        }
    };
    /** Çözülmüş akış adresi → çözüldüğü an (önbellekten düşmüş olsa da yaşını bilmek için; küçük, LRU). */
    private static final LinkedHashMap<String, Long> issued = new LinkedHashMap<String, Long>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Long> e) {
            return size() > 32;
        }
    };
    private static final ConcurrentHashMap<String, CompletableFuture<Entry>> inflight = new ConcurrentHashMap<>();
    private static final Object YT_LOCK = new Object();
    private static volatile boolean ytReady;

    private StreamResolver() {}

    /** Önbellek anahtarı: YouTube video kimliği (yoksa sayfa adresi). */
    static String key(String id, String pageUrl) {
        if (id != null && !id.isEmpty() && !id.contains("/")) return id;
        if (pageUrl != null) {
            Matcher m = YT_ID.matcher(pageUrl);
            if (m.find()) return m.group(1);
        }
        return pageUrl == null ? "" : pageUrl;
    }

    /** mediaId (video kimliği ya da sayfa adresi) → izleme sayfası. */
    static String pageUrl(String mediaId) {
        if (mediaId == null || mediaId.isEmpty()) return null;
        if (mediaId.startsWith("http")) return mediaId;
        if (mediaId.matches("[A-Za-z0-9_-]{11}")) return "https://www.youtube.com/watch?v=" + mediaId;
        return null;
    }

    static boolean isRemote(Uri u) {
        if (u == null) return false;
        String h = u.getHost();
        return h != null && h.endsWith("googlevideo.com");
    }

    /** Adres bayat mı: expire= parametresinden 30 dk önce ya da çözüleli TTL'den uzun süre geçmişse. */
    static boolean isStale(String streamUrl, long resolvedAt) {
        long now = System.currentTimeMillis();
        if (resolvedAt > 0 && now - resolvedAt > TTL_MS) return true;
        try {
            String e = Uri.parse(streamUrl).getQueryParameter("expire");
            if (e != null && now > Long.parseLong(e) * 1000L - EXPIRE_MARGIN_MS) return true;
        } catch (Exception ignored) {
        }
        return false;
    }

    /** Çalan bir adres için: çözülme anı bilinmiyorsa yalnızca expire= bakılır. */
    static boolean isStale(String streamUrl) {
        Long at;
        synchronized (LOCK) {
            at = issued.get(streamUrl);
        }
        return isStale(streamUrl, at == null ? 0 : at);
    }

    /** Taze önbellek kaydı ya da null. */
    static Entry cached(String key) {
        synchronized (LOCK) {
            Entry e = cache.get(key);
            if (e == null) return null;
            if (e.fresh()) return e;
            cache.remove(key);
            return null;
        }
    }

    /** Bu anahtar şu an çözülüyorsa onun sonucu (yoksa null). */
    static CompletableFuture<Entry> inflight(String key) {
        return inflight.get(key);
    }

    /**
     * Çöz ve önbelleğe yaz. Aynı anahtar zaten çözülüyorsa yeni yt-dlp süreci başlatmaz, onu bekler.
     * cancelled: denemeler arasında bakılır (true → InterruptedException).
     */
    static Entry resolve(Context ctx, String key, String pageUrl, String pid, BooleanSupplier cancelled) throws Exception {
        CompletableFuture<Entry> mine = new CompletableFuture<>();
        CompletableFuture<Entry> other = inflight.putIfAbsent(key, mine);
        if (other != null) {
            try {
                return await(other, cancelled);
            } catch (InterruptedException ie) {
                throw ie;
            } catch (Exception ex) { // sürmekte olan (ör. önceden çözme) başarısız: bir kez kendimiz deneyelim
                Log.w(TAG, "bekleyen çözme başarısız, yeniden: " + ex.getMessage());
                other = inflight.putIfAbsent(key, mine);
                if (other != null) return await(other, cancelled);
            }
        }
        try {
            String[] r = run(ctx, pageUrl, pid, cancelled);
            long now = System.currentTimeMillis();
            Entry e = new Entry(r[0], r[1], now);
            synchronized (LOCK) {
                cache.put(key, e);
                issued.put(e.url, now);
            }
            mine.complete(e);
            return e;
        } catch (Exception ex) {
            mine.completeExceptionally(ex);
            throw ex;
        } finally {
            inflight.remove(key, mine);
        }
    }

    /** Sürmekte olan çözmeyi bekle; iptal edilirse InterruptedException. */
    static Entry await(CompletableFuture<Entry> f, BooleanSupplier cancelled) throws Exception {
        while (true) {
            if (cancelled != null && cancelled.getAsBoolean()) throw new InterruptedException("iptal");
            try {
                return f.get(200, java.util.concurrent.TimeUnit.MILLISECONDS);
            } catch (java.util.concurrent.TimeoutException ignored) {
            } catch (java.util.concurrent.ExecutionException ee) {
                Throwable c = ee.getCause();
                // Başkasının iptali bizim iptalimiz değil: çağıran kendisi yeniden denesin.
                if (c instanceof InterruptedException) throw new IllegalStateException("bekleyen çözme iptal edildi");
                if (c instanceof Exception) throw (Exception) c;
                throw ee;
            }
        }
    }

    static void ensureYt(Context ctx) throws Exception {
        if (ytReady) return;
        synchronized (YT_LOCK) {
            if (ytReady) return;
            YoutubeDL.getInstance().init(ctx.getApplicationContext()); // Downloader de çağırır; kütüphane ikinci çağrıyı yok sayar
            ytReady = true;
        }
    }

    /** [ses adresi, http_headers JSON]. Downloader.fetchAudio ile aynı hızlı yol sırası (visionos → izleme sayfasıyla → varsayılan). */
    private static String[] run(Context ctx, String url, String pid, BooleanSupplier cancelled) throws Exception {
        ensureYt(ctx);
        String vd = SongMatch.visitorData;
        String[] args = {
            vd == null ? null : "youtube:player_client=visionos;player_skip=webpage;skip=hls,dash;visitor_data=" + vd,
            "youtube:player_client=visionos;skip=hls,dash",
            "",
        };
        Exception last = null;
        for (String a : args) {
            if (a == null) continue;
            if (cancelled != null && cancelled.getAsBoolean()) throw new InterruptedException("iptal");
            YoutubeDLRequest req = new YoutubeDLRequest(url);
            if (!a.isEmpty()) req.addOption("--extractor-args", a);
            File cache = new File(ctx.getFilesDir(), "ytdlp-cache");
            cache.mkdirs();
            req.addOption("--cache-dir", cache.getAbsolutePath());
            // m4a (AAC, itag 140) önce: düz https dosyası, ExoPlayer'da aralıklı (seek) okuma sorunsuz.
            req.addOption("-f", "140/bestaudio[ext=m4a]/bestaudio/best");
            req.addOption("--no-playlist");
            req.addOption("--no-warnings");
            req.addOption("--socket-timeout", "15");
            req.addOption("--print", "%(url)s");
            req.addOption("--print", "%(http_headers)j");
            try {
                YoutubeDLResponse res = YoutubeDL.getInstance().execute(req, pid, null);
                String[] lines = res.getOut().trim().split("\\r?\\n");
                String u = null, hdr = "{}";
                for (String l : lines) {
                    String t = l.trim();
                    if (u == null && t.startsWith("http")) u = t;
                    else if (t.startsWith("{")) hdr = t;
                }
                if (u != null) return new String[] { u, hdr };
                last = new IllegalStateException("yt-dlp adres vermedi");
            } catch (Exception e) {
                last = e;
                Log.w(TAG, "yt-dlp (" + a + "): " + e.getMessage());
            }
        }
        throw last;
    }
}
