package com.viola.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/** Web arayüzü ile indirme motoru (Downloader) arasındaki köprü. Olaylar: "dl" {type, id, progress, status, ...}. */
@CapacitorPlugin(name = "ViolaDownloader")
public class ViolaDownloaderPlugin extends Plugin {
    private final ExecutorService resolver = Executors.newSingleThreadExecutor();
    // Aynı anda 3 şarkı: her indirme ayrı yt-dlp süreci ve geçici klasör kullanır. Ölçüm (RapCaviar, 90 sn): 3 işçi 9 şarkı (~23 sn/şarkı), 4 işçi 3 şarkı (YouTube yavaşladı, yedek yola düşüldü).
    private static final int PARALLEL = 3;
    private final ExecutorService worker = Executors.newFixedThreadPool(PARALLEL);
    private Downloader dl;
    private final AtomicInteger left = new AtomicInteger(); // kuyrukta kalan şarkı
    private final AtomicInteger total = new AtomicInteger(); // bu turdaki toplam
    private volatile int gen; // "Durdur": bu değer değişince kuyruktaki işler atlanır

    private synchronized Downloader dl() {
        if (dl == null) {
            dl = new Downloader(getContext(), o -> emit(o));
        }
        return dl;
    }

    /** Kuyruk değişince ön plan servisini ve bildirimini günceller; boşalınca sayaç sıfırlanır. */
    private void progress(String title) {
        int l = left.get();
        if (l <= 0) total.set(0);
        DownloadService.update(getContext(), l, total.get(), title);
    }

    private void emit(JSONObject o) {
        try {
            notifyListeners("dl", JSObject.fromJSONObject(o));
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void resolve(PluginCall call) {
        final String url = call.getString("url", "");
        resolver.execute(() -> {
            try {
                call.resolve(JSObject.fromJSONObject(dl().resolve(url)));
            } catch (Throwable t) {
                call.reject(String.valueOf(t.getMessage() == null ? t : t.getMessage()));
            }
        });
    }

    /** entries: resolve çıktısındaki öğeler (id alanı arayüzce eklenir); quality: orijinal | mp3_320 | mp3_192 | mp3_128. */
    @PluginMethod
    public void start(PluginCall call) {
        final JSArray arr = call.getArray("entries");
        final String quality = call.getString("quality", "mp3_320");
        final int myGen = gen;
        if (arr == null) {
            call.reject("entries gerekli");
            return;
        }
        try {
            final JSONArray list = new JSONArray(arr.toString());
            left.addAndGet(list.length());
            total.addAndGet(list.length());
            progress("");
            for (int i = 0; i < list.length(); i++) {
                final JSONObject e = list.getJSONObject(i);
                final String id = e.optString("id");
                worker.execute(() -> {
                    try {
                        if (myGen != gen) throw new InterruptedException("iptal edildi");
                        progress(e.optString("title"));
                        JSONObject o = new JSONObject();
                        o.put("type", "begin");
                        o.put("id", id);
                        emit(o);
                        String uri = dl().download(id, e, quality);
                        JSONObject d = new JSONObject();
                        d.put("type", "done");
                        d.put("id", id);
                        d.put("uri", uri == null ? "" : uri);
                        d.put("exists", uri == null);
                        emit(d);
                    } catch (Throwable t) {
                        try {
                            JSONObject d = new JSONObject();
                            d.put("type", "error");
                            d.put("id", id);
                            d.put("message", String.valueOf(t.getMessage() == null ? t : t.getMessage()));
                            emit(d);
                        } catch (Exception ignored) {
                        }
                    } finally {
                        left.decrementAndGet();
                        progress(left.get() > 0 ? "Sıradaki şarkılar" : "");
                    }
                });
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Geçersiz liste: " + e.getMessage());
        }
    }

    /** Playlist kapağını yerel dosyaya indirir: {name, url} → {path}. */
    @PluginMethod
    public void saveCover(PluginCall call) {
        final String name = call.getString("name", "");
        final String url = call.getString("url", "");
        resolver.execute(() -> {
            try {
                JSObject r = new JSObject();
                r.put("path", dl().saveCover(name, url));
                call.resolve(r);
            } catch (Throwable t) {
                call.reject(String.valueOf(t.getMessage() == null ? t : t.getMessage()));
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        gen++;
        dl().cancel();
        call.resolve();
    }
}
