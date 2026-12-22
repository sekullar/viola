package com.viola.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import android.util.Log;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * YouTube / Spotify bağlantısından müzik indirme motoru (yt-dlp + ffmpeg, youtubedl-android).
 *  - Spotify: DRM nedeniyle doğrudan indirilemez; embed sayfasından üst bilgi (ad, sanatçı, kapak) okunur,
 *    ses YouTube Music'teki aynı şarkıdan alınır ve etiketler Spotify'dakiyle yazılır.
 *  - Çıktı: Müzik/Viola/İndirilenler (MediaStore); kapak + başlık + sanatçı + albüm dosyaya gömülür.
 */
final class Downloader {
    interface Sink {
        void event(JSONObject o);
    }

    static final String REL_DIR = "Music/Viola/İndirilenler";
    private static final String UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

    private final Context ctx;
    private final Sink sink;
    private boolean ready;
    private boolean updated;
    /** Her iptalde artar; bir indirme başladığı andaki değerle karşılaştırıp kendi iptal edilip edilmediğini anlar (paralel işler için). */
    private volatile int gen;
    private final Set<String> procs = ConcurrentHashMap.newKeySet();
    private final Set<Process> ffprocs = ConcurrentHashMap.newKeySet();
    /** Önizleme parmak izi ve kapak, ses inerken paralel hazırlanır. */
    private final ExecutorService side = Executors.newCachedThreadPool();

    Downloader(Context ctx, Sink sink) {
        this.ctx = ctx.getApplicationContext();
        this.sink = sink;
    }

    synchronized void ensureInit() throws Exception {
        if (ready) return;
        YoutubeDL.getInstance().init(ctx);
        FFmpeg.getInstance().init(ctx);
        ready = true;
    }

    /** yt-dlp zamanla eskir (YouTube sık değişir): oturumda bir kez kararlı sürüme güncellemeyi dener. */
    private synchronized void updateOnce() {
        if (updated) return;
        updated = true;
        try {
            YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel.STABLE.INSTANCE);
        } catch (Throwable ignored) {
        }
    }

    void cancel() {
        gen++;
        for (Process p : ffprocs) {
            try {
                p.destroy();
            } catch (Throwable ignored) {
            }
        }
        for (String id : procs) {
            try {
                YoutubeDL.getInstance().destroyProcessById(id);
            } catch (Throwable ignored) {
            }
        }
    }

    // ------------------------------------------------------------------ çözümleme
    /** Bağlantıdaki şarkı(lar)ı listeler: {entries:[{title, artist, album, cover, durationMs, source, url|query, playlist?}], list?:{name, cover, kind}}. */
    JSONObject resolve(String url) throws Exception {
        url = url.trim();
        if (url.contains("spotify.com") || url.startsWith("spotify:")) return resolveSpotify(url);
        ensureInit();
        updateOnce();
        YoutubeDLRequest req = new YoutubeDLRequest(url);
        req.addOption("-J");
        req.addOption("--flat-playlist");
        req.addOption("--no-warnings");
        YoutubeDLResponse res = YoutubeDL.getInstance().execute(req, "viola-resolve", null);
        JSONObject j = new JSONObject(res.getOut());
        JSONArray out = new JSONArray();
        JSONArray entries = j.optJSONArray("entries");
        JSONObject list = null;
        if (entries != null) {
            String ln = firstNonEmpty(j.optString("title"), j.optString("playlist_title"));
            list = listInfo(ln, firstNonEmpty(j.optString("thumbnail"), lastThumb(j)), "playlist");
            for (int i = 0; i < entries.length(); i++) {
                JSONObject e = entries.optJSONObject(i);
                if (e == null) continue;
                String u = e.optString("url", "");
                if (u.isEmpty() || u.equals("null")) u = e.optString("webpage_url", "");
                if (u.isEmpty() && e.optString("id").length() > 0) u = "https://www.youtube.com/watch?v=" + e.optString("id");
                if (u.isEmpty()) continue;
                JSONObject en = entry(e, u, j.optString("title", ""));
                en.put("playlist", ln);
                out.put(en);
            }
        } else {
            String u = j.optString("webpage_url", url);
            out.put(entry(j, u, ""));
        }
        return wrap(out, list);
    }

    private static JSONObject listInfo(String name, String cover, String kind) throws Exception {
        JSONObject o = new JSONObject();
        o.put("name", name);
        o.put("cover", cover);
        o.put("kind", kind);
        return o;
    }

    private static JSONObject wrap(JSONArray entries, JSONObject list) throws Exception {
        JSONObject r = new JSONObject();
        r.put("entries", entries);
        if (list != null) r.put("list", list);
        return r;
    }

    private static String lastThumb(JSONObject j) {
        JSONArray th = j.optJSONArray("thumbnails");
        return th != null && th.length() > 0 ? th.optJSONObject(th.length() - 1).optString("url", "") : "";
    }

    private JSONObject entry(JSONObject e, String url, String listTitle) throws Exception {
        String title = firstNonEmpty(e.optString("track"), e.optString("title"));
        String artist = firstNonEmpty(e.optString("artist"), e.optString("creator"), e.optString("uploader"), e.optString("channel"));
        artist = artist.replace(" - Topic", "");
        // "Sanatçı - Şarkı" biçimli video başlıklarını ayır.
        if (e.optString("artist").isEmpty() && title.contains(" - ")) {
            int i = title.indexOf(" - ");
            artist = title.substring(0, i).trim();
            title = title.substring(i + 3).trim();
        }
        title = title.replaceAll("(?i)\\s*[\\(\\[](official|lyrics?|audio|video|hd|hq|music video|visualizer)[^\\)\\]]*[\\)\\]]", "").trim();
        String cover = e.optString("thumbnail", "");
        if (cover.isEmpty()) {
            JSONArray th = e.optJSONArray("thumbnails");
            if (th != null && th.length() > 0) cover = th.getJSONObject(th.length() - 1).optString("url", "");
        }
        JSONObject o = new JSONObject();
        o.put("title", title);
        o.put("artist", artist);
        o.put("album", firstNonEmpty(e.optString("album"), ""));
        o.put("cover", cover);
        o.put("durationMs", (long) (e.optDouble("duration", 0) * 1000));
        o.put("source", "yt");
        o.put("url", url);
        return o;
    }

    private JSONObject resolveSpotify(String link) throws Exception {
        Matcher m = Pattern.compile("(track|album|playlist)[/:]([A-Za-z0-9]+)").matcher(link);
        if (!m.find()) throw new IllegalArgumentException("Geçersiz Spotify bağlantısı");
        String type = m.group(1);
        String id = m.group(2);
        String html = http("https://open.spotify.com/embed/" + type + "/" + id);
        Matcher d = Pattern.compile("<script id=\"__NEXT_DATA__\" type=\"application/json\">(.*?)</script>", Pattern.DOTALL).matcher(html);
        if (!d.find()) throw new IllegalStateException("Spotify sayfası okunamadı");
        JSONObject root = new JSONObject(d.group(1));
        JSONObject ent = root.getJSONObject("props").getJSONObject("pageProps").getJSONObject("state").getJSONObject("data").getJSONObject("entity");
        String cover = bestImage(ent);
        String entName = firstNonEmpty(ent.optString("name"), ent.optString("title"));
        JSONArray out = new JSONArray();
        if (type.equals("track")) {
            JSONObject en = spotifyEntry(entName, artistsOf(ent), "", cover, ent.optLong("duration", 0));
            en.put("preview", previewOf(ent));
            out.put(en);
            return wrap(out, null);
        }
        JSONArray list = ent.optJSONArray("trackList");
        if (list == null) throw new IllegalStateException("Şarkı listesi bulunamadı");
        for (int i = 0; i < list.length(); i++) {
            JSONObject t = list.getJSONObject(i);
            JSONObject en = spotifyEntry(firstNonEmpty(t.optString("title"), t.optString("name")),
                firstNonEmpty(t.optString("subtitle"), artistsOf(t)),
                type.equals("album") ? entName : "", cover, t.optLong("duration", 0));
            en.put("playlist", entName);
            // Spotify'ın 30 sn önizlemesi: indirilen sesin gerçekten bu şarkı olduğunu parmak iziyle doğrulamak için.
            en.put("preview", previewOf(t));
            out.put(en);
        }
        return wrap(out, listInfo(entName, cover, type));
    }

    private static JSONObject spotifyEntry(String title, String artist, String album, String cover, long dur) throws Exception {
        JSONObject o = new JSONObject();
        o.put("title", title);
        o.put("artist", artist.replace(' ', ' '));
        o.put("album", album);
        o.put("cover", cover);
        o.put("durationMs", dur);
        o.put("source", "spotify");
        o.put("query", artist + " " + title);
        return o;
    }

    private static String previewOf(JSONObject t) {
        JSONObject p = t.optJSONObject("audioPreview");
        return p == null ? "" : firstNonEmpty(p.optString("url"));
    }

    private static String artistsOf(JSONObject o) {
        JSONArray a = o.optJSONArray("artists");
        if (a == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < a.length(); i++) {
            JSONObject x = a.optJSONObject(i);
            if (x == null) continue;
            if (sb.length() > 0) sb.append(", ");
            sb.append(x.optString("name"));
        }
        return sb.toString();
    }

    /** En büyük kapak: coverArt.sources (genelde 300 px) ile visualIdentity.image (640 px) arasından seçilir. */
    private static String bestImage(JSONObject o) {
        String best = "";
        int w = -1;
        String[][] places = { { "coverArt", "sources" }, { "visualIdentity", "image" } };
        for (String[] p : places) {
            JSONObject c = o.optJSONObject(p[0]);
            JSONArray src = c == null ? null : c.optJSONArray(p[1]);
            if (src == null) continue;
            for (int i = 0; i < src.length(); i++) {
                JSONObject s = src.optJSONObject(i);
                if (s == null) continue;
                String u = s.optString("url", "");
                if (u.isEmpty() || u.equals("null")) continue;
                int sw = s.optInt("width", s.optInt("maxWidth", 0));
                if (sw > w) {
                    w = sw;
                    best = u;
                }
            }
        }
        return best;
    }

    private static String http(String u) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        try (InputStream in = c.getInputStream()) {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toString("UTF-8");
        }
    }

    /** Playlist/albüm kapağını uygulama dosyalarına indirir (internet olmasa da kaybolmasın). Dönüş: mutlak dosya yolu. */
    String saveCover(String name, String url) throws Exception {
        Exception last = null;
        for (int i = 0; i < 4; i++) {
            try {
                return saveCoverOnce(name, url);
            } catch (Exception e) {
                last = e;
                Thread.sleep(2000L * (i + 1)); // geçici DNS/ağ hatalarına karşı
            }
        }
        throw last;
    }

    private String saveCoverOnce(String name, String url) throws Exception {
        File dir = new File(ctx.getFilesDir(), "covers");
        dir.mkdirs();
        File out = new File(dir, safe(name) + ".jpg");
        File part = new File(dir, safe(name) + ".part");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestProperty("User-Agent", UA);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        try (InputStream in = c.getInputStream(); OutputStream o = new java.io.FileOutputStream(part)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        }
        if (part.length() < 1024) {
            part.delete();
            throw new IllegalStateException("Kapak indirilemedi");
        }
        if (out.exists()) out.delete();
        if (!part.renameTo(out)) throw new IllegalStateException("Kapak kaydedilemedi");
        return out.getAbsolutePath();
    }

    // ------------------------------------------------------------------ indirme
    /** quality: orijinal | mp3_320 | mp3_192 | mp3_128. Dönüş: MediaStore URI (zaten varsa null). */
    String download(String jobId, JSONObject e, String quality) throws Exception {
        final int g = gen;
        final long t0 = System.currentTimeMillis();
        ensureInit();
        updateOnce();
        String title = e.optString("title");
        String artist = e.optString("artist");
        String album = e.optString("album");
        boolean spotify = "spotify".equals(e.optString("source"));
        String baseName = safe((artist.isEmpty() ? "" : artist + " - ") + title);

        if (existsInStore(baseName)) {
            progress(jobId, 1f, "exists");
            return null;
        }
        String sub = safe(e.optString("playlist"));
        File tmp = new File(ctx.getExternalFilesDir(Environment.DIRECTORY_MUSIC), "dl-" + jobId);
        progress(jobId, 0f, "starting");

        if (spotify && NEW_SPOTIFY_PATH) {
            File done = null;
            try {
                done = downloadSpotify(jobId, e, quality, title, artist, album, tmp, g, t0);
            } catch (Exception ex) {
                deleteDir(tmp);
                throw ex;
            }
            if (done != null) return finish(jobId, done, baseName, sub, tmp, t0);
            // null: arama servisine hiç ulaşılamadı → eski yt-dlp araması (sonuç yine önizlemeyle doğrulanır).
        }

        // YouTube bağlantısı aynı adresle bir kez daha denenir: ilk istekte görülen geçici DNS/ağ hataları ikinci denemede genelde geçer.
        // Spotify yedek yolu: YouTube Music "şarkılar" araması, sonra normal YouTube araması; ilk 5 sonuçtan süresi uyan ilki.
        String[] targets;
        String[] filters;
        if (spotify) {
            String q = firstNonEmpty(e.optString("query"), artist + " " + title).trim();
            long durMs = e.optLong("durationMs", 0);
            String f = durMs > 0 ? "duration >=? " + (durMs / 1000 - 5) + " & duration <=? " + (durMs / 1000 + 5) : null;
            if (NEW_SPOTIFY_PATH) {
                targets = new String[] { "https://music.youtube.com/search?q=" + URLEncoder.encode(q, "UTF-8") + "#songs", "ytsearch5:" + q };
                filters = new String[] { f, f };
            } else {
                // Kararlı (uygulamada kanıtlanmış) yol: YT Music "şarkılar" ilk sonucu, yedek ytsearch1. Süre filtresi yok.
                targets = new String[] { "https://music.youtube.com/search?q=" + URLEncoder.encode(q, "UTF-8") + "#songs", "ytsearch1:" + q };
                filters = new String[] { null, null };
            }
        } else {
            targets = new String[] { e.optString("url"), e.optString("url") };
            filters = new String[] { null, null };
        }

        File out = null;
        Exception last = null;
        for (int attempt = 0; attempt < targets.length && out == null; attempt++) {
            if (gen != g) throw new InterruptedException("iptal");
            if (attempt > 0) Thread.sleep(2500);
            if (gen != g) throw new InterruptedException("iptal");
            deleteDir(tmp);
            tmp.mkdirs();
            final String pid = "viola-dl-" + jobId;
            final int att = attempt;
            procs.add(pid);
            try {
                YoutubeDL.getInstance().execute(request(targets[attempt], spotify, quality, title, artist, album, tmp, attempt == 0, filters[attempt]), pid, (p, eta, line) -> {
                    progress(jobId, Math.max(0f, p) / 100f, "downloading");
                    // Ölçüm: yt-dlp'nin aşama satırları ("[youtube] …", "[download] Destination", "[ExtractAudio]", "[EmbedThumbnail]"…) ne zaman geldi.
                    if (line != null && line.startsWith("[") && !line.startsWith("[download]  ")) {
                        Log.i("ViolaDL", artist + " - " + title + " #" + att + " +" + (System.currentTimeMillis() - t0) + "ms " + line.trim());
                    }
                    return kotlin.Unit.INSTANCE;
                });
                out = findAudio(tmp, "");
                if (out == null) last = new IllegalStateException("İndirilen dosya bulunamadı");
            } catch (Exception ex) {
                if (gen != g) throw new InterruptedException("iptal");
                // --max-downloads 1 bitince yt-dlp 101 koduyla çıkar; dosya hazırsa bu hata sayılmaz.
                out = findAudio(tmp, "");
                if (out == null) last = ex;
            } finally {
                procs.remove(pid);
            }
            // Spotify yedek yolunda bile yanlış sürüm kaydedilmesin: önizleme varsa parmak iziyle doğrula.
            if (NEW_SPOTIFY_PATH && out != null && spotify && !e.optString("preview").isEmpty()) {
                try {
                    int[] pfp = previewPrint(e.optString("preview"), tmp, g);
                    File pcm = new File(tmp, "check.pcm");
                    ffmpeg(g, "-i", out.getAbsolutePath(), "-ac", "1", "-ar", String.valueOf(AudioPrint.SR), "-f", "s16le", pcm.getAbsolutePath());
                    double[] r = AudioPrint.bestBer(pfp, AudioPrint.fingerprint(AudioPrint.readPcm(pcm)));
                    Log.i("ViolaDL", artist + " - " + title + " yedek yol doğrulama BER=" + String.format(Locale.ROOT, "%.3f", r[0]));
                    if (r[0] > MAX_BER) {
                        out = null;
                        last = new IllegalStateException("Bulunan ses Spotify'daki şarkıyla eşleşmedi");
                    }
                } catch (InterruptedException ie) {
                    throw ie;
                } catch (Exception ex) {
                    Log.w("ViolaDL", "yedek yol doğrulanamadı: " + ex);
                }
            }
        }
        if (out == null) {
            deleteDir(tmp);
            throw last;
        }
        return finish(jobId, out, baseName, sub, tmp, t0);
    }

    private String finish(String jobId, File out, String baseName, String sub, File tmp, long t0) throws Exception {
        progress(jobId, 0.99f, "saving");
        String ext = out.getName().substring(out.getName().lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        long t1 = System.currentTimeMillis();
        String uri;
        try {
            uri = saveToStore(out, baseName + "." + ext, ext, sub);
        } finally {
            deleteDir(tmp);
        }
        Log.i("ViolaDL", baseName + " TAMAM toplam=" + (System.currentTimeMillis() - t0) + "ms (MediaStore kaydı " + (System.currentTimeMillis() - t1) + "ms)");
        return uri;
    }

    // ------------------------------------------------------------------ Spotify: eşleştir, indir, doğrula
    /** Önizleme ile aday arasındaki bit hata oranı üst sınırı. Ölçüm: aynı kayıt 0,04–0,08; farklı kayıt/sürüm ≥ 0,46. */
    static final double MAX_BER = 0.25;
    /**
     * Yeni Spotify yolu (innertube araması + önizleme parmak iziyle doğrulama + tek ffmpeg geçişi). Bileşenleri PC'de ve telefonda
     * komut satırından ölçüldü, ama uygulamanın içinde henüz hiç şarkı indirmedi → telefonda denenene kadar kapalı.
     * Açınca: önce 5–10 şarkılık bir playlist indir, logcat ViolaDL'de "parmak izi BER=" ve "TAMAM" satırlarını kontrol et.
     */
    static final boolean NEW_SPOTIFY_PATH = true;
    private static final int MAX_TRIES = 3;

    /**
     * Doğrulanmış ses dosyasını döndürür; arama servisine hiç ulaşılamazsa null (çağıran eski yola düşer).
     * Adımlar: innertube araması (~1 sn) → yalnızca bu video için yt-dlp (izleme sayfası, HLS bilgisi ve küçük resim yok) →
     * tek ffmpeg geçişi (MP3 + kapak + etiket + parmak izi için PCM) → önizleme parmak iziyle karşılaştırma; uymazsa sıradaki aday.
     */
    private File downloadSpotify(String jobId, JSONObject e, String quality, String title, String artist, String album, File tmp, int g, long t0) throws Exception {
        deleteDir(tmp);
        tmp.mkdirs();
        String tag = artist + " - " + title;
        String prevUrl = e.optString("preview", "");
        Future<int[]> prev = prevUrl.isEmpty() ? null : side.submit(() -> previewPrint(prevUrl, tmp, g));
        StringBuilder why = new StringBuilder();
        long ts = System.currentTimeMillis();
        List<SongMatch.Cand> cands = SongMatch.find(title, artist, e.optLong("durationMs", 0), prev != null, why);
        Log.i("ViolaDL", tag + " arama " + (System.currentTimeMillis() - ts) + "ms, uygun aday " + (cands == null ? "-" : cands.size()) + why);
        if (cands == null) {
            if (prev != null) prev.cancel(true);
            return null;
        }
        if (cands.isEmpty()) {
            if (prev != null) prev.cancel(true);
            throw new IllegalStateException("Doğru sürüm bulunamadı: YouTube'da yalnızca farklı sürümler (remiks/slowed/canlı) ya da başka sanatçılar var");
        }
        int[] pfp = null;
        boolean prevAsked = false;
        Exception last = null;
        for (int i = 0; i < Math.min(MAX_TRIES, cands.size()); i++) {
            if (gen != g) throw new InterruptedException("iptal");
            final SongMatch.Cand c = cands.get(i);
            Log.i("ViolaDL", tag + " aday " + (i + 1) + ": " + c + " " + c.why);
            Future<File> cover = side.submit(() -> fetchCover(c, tmp));
            File src;
            try {
                src = fetchAudio(jobId, c, quality, tmp, g, tag, t0);
            } catch (InterruptedException ie) {
                cover.cancel(true);
                throw ie;
            } catch (Exception ex) {
                if (gen != g) throw new InterruptedException("iptal");
                Log.w("ViolaDL", tag + " aday indirilemedi: " + ex.getMessage());
                last = ex;
                cover.cancel(true);
                continue;
            }
            File cov = null;
            try {
                cov = cover.get(20, TimeUnit.SECONDS);
            } catch (Exception ignored) {
            }
            if (prev != null && !prevAsked) {
                prevAsked = true;
                try {
                    pfp = prev.get(30, TimeUnit.SECONDS);
                } catch (Exception ex) {
                    Log.w("ViolaDL", tag + " önizleme alınamadı, yalnız ad/süre eşleşmesine güveniliyor: " + ex);
                }
            }
            if (gen != g) throw new InterruptedException("iptal");
            progress(jobId, 0.95f, "converting");
            long tc = System.currentTimeMillis();
            File pcm = pfp != null && pfp.length > 0 ? new File(tmp, "cand.pcm") : null;
            File out = convert(src, cov, c, quality, title, artist, album, pcm, tmp, g);
            src.delete();
            Log.i("ViolaDL", tag + " dönüştürme " + (System.currentTimeMillis() - tc) + "ms +" + (System.currentTimeMillis() - t0) + "ms");
            if (pcm != null) {
                long tf = System.currentTimeMillis();
                double[] r = AudioPrint.bestBer(pfp, AudioPrint.fingerprint(AudioPrint.readPcm(pcm)));
                pcm.delete();
                Log.i("ViolaDL", tag + String.format(Locale.ROOT, " parmak izi BER=%.3f @%.0fs (%dms)", r[0], r[1], System.currentTimeMillis() - tf));
                if (r[0] > MAX_BER) {
                    out.delete();
                    last = new IllegalStateException("Bulunan ses Spotify'daki şarkıyla eşleşmedi (farklı sürüm)");
                    continue;
                }
            }
            return out;
        }
        throw last != null ? last : new IllegalStateException("İndirilemedi");
    }

    /** Spotify önizlemesini (≈30 sn MP3) indirip parmak izini çıkarır. */
    private int[] previewPrint(String url, File dir, int g) throws Exception {
        File mp3 = new File(dir, "preview.bin");
        File pcm = new File(dir, "preview.pcm");
        httpToFile(url, mp3, null);
        ffmpeg(g, "-i", mp3.getAbsolutePath(), "-ac", "1", "-ar", String.valueOf(AudioPrint.SR), "-f", "s16le", pcm.getAbsolutePath());
        int[] fp = AudioPrint.fingerprint(AudioPrint.readPcm(pcm));
        mp3.delete();
        pcm.delete();
        return fp;
    }

    /** Kapak: YouTube Music şarkısında albüm kapağı (kare, 544 px); video sonucunda video küçük resmi (sonra kare kırpılır). */
    private File fetchCover(SongMatch.Cand c, File dir) {
        String[] urls = c.video
            ? new String[] { "https://i.ytimg.com/vi/" + c.id + "/maxresdefault.jpg", "https://i.ytimg.com/vi/" + c.id + "/mqdefault.jpg" }
            : new String[] { SongMatch.bigThumb(c.thumb), "https://i.ytimg.com/vi/" + c.id + "/mqdefault.jpg" };
        for (String u : urls) {
            if (u == null || u.isEmpty()) continue;
            File f = new File(dir, "cover-" + c.id + ".img");
            try {
                httpToFile(u, f, null);
                if (f.length() > 2048) return f;
            } catch (Exception ignored) {
            }
            f.delete();
        }
        return null;
    }

    private void httpToFile(String u, File out, String ua) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setRequestProperty("User-Agent", ua == null ? UA : ua);
        c.setConnectTimeout(10000);
        c.setReadTimeout(20000);
        try (InputStream in = c.getInputStream(); OutputStream o = new java.io.FileOutputStream(out)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        }
    }

    /** Yalnızca ses akışını indirir (dönüştürme/kapak/etiket yok). Dönüş: a-<id>.<ext>. */
    private File fetchAudio(String jobId, SongMatch.Cand c, String quality, File tmp, int g, String tag, long t0) throws Exception {
        String vd = SongMatch.visitorData;
        // 1) visionos (JS gerekmez) + izleme sayfasını atla (ziyaretçi kimliği aramadan) + HLS/DASH bilgisini atla,
        // 2) aynısı izleme sayfasıyla, 3) yt-dlp varsayılanları.
        String[] args = {
            vd == null ? null : "youtube:player_client=visionos;player_skip=webpage;skip=hls,dash;visitor_data=" + vd,
            "youtube:player_client=visionos;skip=hls,dash",
            "",
        };
        Exception last = null;
        for (int a = 0; a < args.length; a++) {
            if (args[a] == null) continue;
            if (gen != g) throw new InterruptedException("iptal");
            File[] old = tmp.listFiles((d, n) -> n.startsWith("a-"));
            if (old != null) for (File f : old) f.delete();
            YoutubeDLRequest req = new YoutubeDLRequest(c.url());
            if (!args[a].isEmpty()) req.addOption("--extractor-args", args[a]);
            File cache = new File(ctx.getFilesDir(), "ytdlp-cache");
            cache.mkdirs();
            req.addOption("--cache-dir", cache.getAbsolutePath());
            req.addOption("-f", "orijinal".equals(quality) ? "140/bestaudio[ext=m4a]/bestaudio/best" : "bestaudio/best");
            req.addOption("--no-playlist");
            req.addOption("--no-mtime");
            req.addOption("--socket-timeout", "20");
            req.addOption("-o", new File(tmp, "a-%(id)s.%(ext)s").getAbsolutePath());
            final String pid = "viola-dl-" + jobId;
            final int att = a;
            procs.add(pid);
            try {
                YoutubeDL.getInstance().execute(req, pid, (p, eta, line) -> {
                    progress(jobId, Math.max(0f, p) / 100f * 0.9f, "downloading");
                    if (line != null && line.startsWith("[") && !line.startsWith("[download]  ")) {
                        Log.i("ViolaDL", tag + " #" + att + " +" + (System.currentTimeMillis() - t0) + "ms " + line.trim());
                    }
                    return kotlin.Unit.INSTANCE;
                });
                File f = findAudio(tmp, "a-");
                if (f != null) return f;
                last = new IllegalStateException("İndirilen dosya bulunamadı");
            } catch (Exception ex) {
                if (gen != g) throw new InterruptedException("iptal");
                last = ex;
                Log.w("ViolaDL", tag + " #" + a + " yt-dlp hatası: " + ex.getMessage());
            } finally {
                procs.remove(pid);
            }
        }
        throw last;
    }

    /**
     * Tek ffmpeg geçişi: ses kodlama + kapak + etiketler; pcm verilirse aynı geçişte parmak izi için 5512 Hz mono PCM de yazılır.
     * Eskiden yt-dlp bunu dört ayrı ffmpeg süreciyle yapıyordu (küçük resim dönüştürme, ses çıkarma, etiket, kapak gömme).
     */
    private File convert(File src, File cover, SongMatch.Cand c, String quality, String title, String artist, String album, File pcm, File tmp, int g) throws Exception {
        String srcExt = src.getName().substring(src.getName().lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String q = quality == null ? "" : quality;
        String ext;
        List<String> codec = new ArrayList<>();
        boolean coverOk = true;
        switch (q) {
            case "mp3_192":
            case "mp3_128":
            case "mp3_320":
            case "":
                ext = "mp3";
                codec.addAll(Arrays.asList("-c:a", "libmp3lame", "-b:a", q.equals("mp3_192") ? "192k" : q.equals("mp3_128") ? "128k" : "320k", "-id3v2_version", "3"));
                break;
            case "flac":
                ext = "flac";
                codec.addAll(Arrays.asList("-c:a", "flac"));
                break;
            case "orijinal":
                // Dönüştürme yok: m4a (AAC) akışı kapakla birlikte kopyalanır; webm/opus gelirse .opus (kapaksız).
                if (srcExt.equals("m4a") || srcExt.equals("mp4")) ext = "m4a";
                else {
                    ext = "opus";
                    coverOk = false;
                }
                codec.addAll(Arrays.asList("-c:a", "copy"));
                break;
            default:
                ext = "mp3";
                codec.addAll(Arrays.asList("-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3"));
        }
        boolean withCover = cover != null && coverOk;
        File out = new File(tmp, "out." + ext);
        List<String> a = new ArrayList<>(Arrays.asList("-i", src.getAbsolutePath()));
        if (withCover) a.addAll(Arrays.asList("-i", cover.getAbsolutePath()));
        a.addAll(Arrays.asList("-map", "0:a:0"));
        if (withCover) {
            a.addAll(Arrays.asList("-map", "1:v:0", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic"));
            // Video küçük resmi 16:9: albüm kapağı gibi ortadan kare kırp.
            if (c.video) a.addAll(Arrays.asList("-filter:v:0", "crop='min(iw,ih)':'min(iw,ih)'"));
            if (ext.equals("mp3")) a.addAll(Arrays.asList("-metadata:s:v", "title=Album cover", "-metadata:s:v", "comment=Cover (front)"));
        } else a.add("-vn");
        a.addAll(codec);
        a.addAll(Arrays.asList("-metadata", "title=" + title, "-metadata", "artist=" + artist));
        String alb = !album.isEmpty() ? album : c.album;
        if (alb != null && !alb.isEmpty()) a.addAll(Arrays.asList("-metadata", "album=" + alb));
        // Kaynak adres dosyada kalsın: sonradan yanlış eşleşme denetimi için (eski yol da yt-dlp ile aynısını yazıyordu).
        a.addAll(Arrays.asList("-metadata", "comment=" + c.url()));
        a.add(out.getAbsolutePath());
        if (pcm != null) a.addAll(Arrays.asList("-map", "0:a:0", "-ac", "1", "-ar", String.valueOf(AudioPrint.SR), "-f", "s16le", pcm.getAbsolutePath()));
        ffmpeg(g, a.toArray(new String[0]));
        if (!out.exists() || out.length() < 1024) throw new IllegalStateException("Dönüştürme başarısız");
        return out;
    }

    /** youtubedl-android'in paketlediği ffmpeg'i doğrudan çalıştırır (aynı ortam değişkenleriyle). İptalde süreç öldürülür. */
    private void ffmpeg(int g, String... args) throws Exception {
        List<String> cmd = new ArrayList<>();
        cmd.add(new File(ctx.getApplicationInfo().nativeLibraryDir, "libffmpeg.so").getAbsolutePath());
        cmd.addAll(Arrays.asList("-hide_banner", "-nostdin", "-y", "-v", "error"));
        cmd.addAll(Arrays.asList(args));
        ProcessBuilder pb = new ProcessBuilder(cmd).redirectErrorStream(true);
        File pk = new File(ctx.getNoBackupFilesDir(), "youtubedl-android/packages");
        pb.environment().put("LD_LIBRARY_PATH", new File(pk, "ffmpeg/usr/lib").getAbsolutePath() + ":" + new File(pk, "python/usr/lib").getAbsolutePath());
        Process p = pb.start();
        ffprocs.add(p);
        try {
            StringBuilder sb = new StringBuilder();
            try (InputStream in = p.getInputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0) if (sb.length() < 4000) sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
            }
            int code = p.waitFor();
            if (gen != g) throw new InterruptedException("iptal");
            if (code != 0) throw new IllegalStateException("ffmpeg " + code + ": " + sb.toString().trim());
        } finally {
            ffprocs.remove(p);
        }
    }

    private YoutubeDLRequest request(String target, boolean search, String quality, String title, String artist, String album, File tmp, boolean fast, String durationFilter) {
        YoutubeDLRequest req = new YoutubeDLRequest(target);
        // Denendi, geri alındı: player_client=android_vr ilk denemede başarısız olup varsayılan yola düşüyor (şarkı başına ~39 sn → ~55 sn).
        // skip=hls,dash: kullanılmayan m3u8 bilgisini indirmez (ölçüm: tek şarkıda ~0,9 sn).
        if (fast) req.addOption("--extractor-args", "youtube:player_client=visionos;skip=hls,dash");
        // Ölçüm: önbellek yokken her şarkıda YouTube oynatıcı dosyası (~3,5 sn) yeniden iniyor ve JS çözümü (~9 sn) baştan yapılıyordu.
        File cache = new File(ctx.getFilesDir(), "ytdlp-cache");
        cache.mkdirs();
        req.addOption("--cache-dir", cache.getAbsolutePath());
        req.addOption("-f", "bestaudio/best");
        if (search && durationFilter != null) {
            req.addOption("--playlist-items", "1-5");
            req.addOption("--match-filter", durationFilter);
            req.addOption("--max-downloads", "1");
        } else if (search) req.addOption("--playlist-items", "1");
        else req.addOption("--no-playlist");
        req.addOption("-x");
        switch (quality == null ? "" : quality) {
            case "mp3_192":
                req.addOption("--audio-format", "mp3");
                req.addOption("--audio-quality", "192K");
                break;
            case "mp3_128":
                req.addOption("--audio-format", "mp3");
                req.addOption("--audio-quality", "128K");
                break;
            case "flac":
                req.addOption("--audio-format", "flac");
                break;
            case "orijinal":
                req.addOption("--audio-format", "best");
                break;
            default: // mp3_320
                req.addOption("--audio-format", "mp3");
                req.addOption("--audio-quality", "320K");
        }
        req.addOption("--embed-thumbnail");
        req.addOption("--convert-thumbnails", "jpg");
        // Video küçük resimleri 16:9'dur; albüm kapağı gibi kare kırp.
        req.addOption("--ppa", "ThumbnailsConvertor:-vf \"crop='min(iw,ih)':'min(iw,ih)'\"");
        req.addOption("--embed-metadata");
        if (!title.isEmpty()) req.addOption("--parse-metadata", pm(title, "title"));
        if (!artist.isEmpty()) req.addOption("--parse-metadata", pm(artist, "artist"));
        if (!album.isEmpty()) req.addOption("--parse-metadata", pm(album, "album"));
        req.addOption("--no-mtime");
        // Büyük akışlarda parçaları paralel indir; takılan bağlantıyı bekleme.
        req.addOption("--concurrent-fragments", "4");
        req.addOption("--socket-timeout", "20");
        req.addOption("-o", new File(tmp, "%(id)s.%(ext)s").getAbsolutePath());
        return req;
    }

    private static File findAudio(File dir, String prefix) {
        File[] files = dir.listFiles();
        if (files == null) return null;
        for (File f : files) {
            String n = f.getName().toLowerCase(Locale.ROOT);
            if (!n.startsWith(prefix) || n.endsWith(".part") || n.endsWith(".ytdl")) continue;
            if (n.endsWith(".mp3") || n.endsWith(".flac") || n.endsWith(".m4a") || n.endsWith(".opus") || n.endsWith(".ogg") || n.endsWith(".webm") || n.endsWith(".aac")) {
                return f;
            }
        }
        return null;
    }

    private static String pm(String value, String field) {
        String v = value.replace("%", "%%").replace(":", "\\:");
        // Tek sözcüklü değeri (Clairo, Keane...) yt-dlp alan adı sanıp "NA" yazıyor; boş varsayılanlı şablon eki bunu önler (PC'de doğrulandı).
        return v + "%(viola_x|)s:%(" + field + ")s";
    }

    private void progress(String id, float p, String status) {
        try {
            JSONObject o = new JSONObject();
            o.put("type", "progress");
            o.put("id", id);
            o.put("progress", p);
            o.put("status", status);
            sink.event(o);
        } catch (Exception ignored) {
        }
    }

    private static String safe(String s) {
        String r = s.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        return r.length() > 120 ? r.substring(0, 120).trim() : r;
    }

    private boolean existsInStore(String baseName) {
        if (Build.VERSION.SDK_INT < 29) return false;
        try (Cursor c = ctx.getContentResolver().query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            new String[] { MediaStore.Audio.Media._ID },
            MediaStore.Audio.Media.RELATIVE_PATH + " LIKE ? AND " + MediaStore.Audio.Media.DISPLAY_NAME + " LIKE ?",
            new String[] { "Music/Viola/%", baseName + ".%" }, null)) {
            return c != null && c.moveToFirst();
        } catch (Exception e) {
            return false;
        }
    }

    private String saveToStore(File f, String displayName, String ext, String sub) throws Exception {
        String rel = sub.isEmpty() ? REL_DIR : REL_DIR + "/" + sub;
        String mime = ext.equals("flac") ? "audio/flac" : ext.equals("mp3") ? "audio/mpeg" : ext.equals("m4a") || ext.equals("aac") ? "audio/mp4" : ext.equals("opus") || ext.equals("ogg") ? "audio/ogg" : "audio/webm";
        ContentResolver r = ctx.getContentResolver();
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Audio.Media.DISPLAY_NAME, displayName);
            v.put(MediaStore.Audio.Media.MIME_TYPE, mime);
            v.put(MediaStore.Audio.Media.RELATIVE_PATH, rel);
            v.put(MediaStore.Audio.Media.IS_MUSIC, 1);
            v.put(MediaStore.Audio.Media.IS_PENDING, 1);
            Uri u = r.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, v);
            if (u == null) throw new IllegalStateException("MediaStore kaydı açılamadı");
            try (InputStream in = new FileInputStream(f); OutputStream o = r.openOutputStream(u)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Audio.Media.IS_PENDING, 0);
            r.update(u, done, null, null);
            return u.toString();
        }
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC), "Viola/İndirilenler" + (sub.isEmpty() ? "" : "/" + sub));
        dir.mkdirs();
        File dst = new File(dir, displayName);
        try (InputStream in = new FileInputStream(f); OutputStream o = new java.io.FileOutputStream(dst)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        }
        android.media.MediaScannerConnection.scanFile(ctx, new String[] { dst.getAbsolutePath() }, null, null);
        return Uri.fromFile(dst).toString();
    }

    private static void deleteDir(File d) {
        File[] fs = d.listFiles();
        if (fs != null) for (File f : fs) f.delete();
        d.delete();
    }

    private static String firstNonEmpty(String... a) {
        for (String s : a) if (s != null && !s.isEmpty() && !s.equals("null")) return s;
        return "";
    }
}
