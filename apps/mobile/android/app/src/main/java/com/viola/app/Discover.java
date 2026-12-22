package com.viola.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Keşfet'in Android'den bağımsız mantığı (PC'de org.json ile derlenip denenebilir):
 * arama sonucu biçimlendirme/temizleme ve Shazam tanıma isteği + yanıt ayrıştırma.
 */
final class Discover {
    private Discover() {
    }

    // ------------------------------------------------------------------ arama
    /** YouTube Music "şarkılar" önce; az/boşsa normal YouTube ile tamamlanır. İkisine de ulaşılamazsa istisna. */
    static List<JSONObject> search(String q, int limit) throws Exception {
        List<JSONObject> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        Exception ytmErr = null;
        try {
            for (SongMatch.Cand c : SongMatch.ytmSongs(q)) {
                if (out.size() >= limit) break;
                if (seen.add(c.id)) out.add(toResult(c));
            }
        } catch (Exception e) {
            ytmErr = e;
        }
        // Yeni çıkmış / yalnızca video olarak yüklenmiş şarkılar YouTube Music "şarkılar"da çıkmayabilir.
        if (out.size() < Math.min(5, limit)) {
            try {
                for (SongMatch.Cand c : SongMatch.ytVideos(q)) {
                    if (out.size() >= limit) break;
                    if (seen.add(c.id)) out.add(toResult(c));
                }
            } catch (Exception e) {
                if (out.isEmpty()) throw new Exception("YouTube Music: " + (ytmErr == null ? "sonuç yok" : ytmErr.getMessage()) + "; YouTube: " + e.getMessage());
            }
        }
        return out;
    }

    private static final Pattern NOISE = Pattern.compile(
        "(?i)\\s*[\\(\\[]\\s*(?:"
            + "(?:official\\s+)?(?:music\\s+|lyrics?\\s+|hd\\s+|4k\\s+)?(?:video|audio|visuali[sz]er|clip|lyrics?)(?:\\s+(?:hd|hq|4k))?"
            + "|official|mv|m/v|hd|hq|4k|hq\\s*/\\s*hd|hd\\s*/\\s*hq|video\\s+oficial|clip\\s+officiel|resmi\\s+(?:video|klip)|klip"
            + ")\\s*[\\)\\]]");
    private static final Pattern PIPE_TAIL = Pattern.compile("(?i)\\s*[|｜]\\s*(?:official|lyrics?|audio|video|resmi|klip).*$");

    static String cleanTitle(String t) {
        if (t == null) return "";
        String s = NOISE.matcher(t).replaceAll("");
        s = PIPE_TAIL.matcher(s).replaceAll("");
        s = s.replaceAll("(?i)\\s+(?:full\\s+)?(?:hd|hq|4k)$", "");
        return s.replaceAll("\\s{2,}", " ").trim();
    }

    static String cleanArtist(String a) {
        if (a == null) return "";
        return a.replaceAll("(?i)\\s*-\\s*topic$", "").replaceAll("(?i)vevo$", "").replaceAll("(?i)\\s+official$", "").trim();
    }

    static JSONObject toResult(SongMatch.Cand c) throws Exception {
        String title = c.title == null ? "" : c.title;
        List<String> arts = new ArrayList<>();
        for (String a : c.artists) {
            String ca = cleanArtist(a);
            if (!ca.isEmpty()) arts.add(ca);
        }
        String artist = String.join(", ", arts);
        String cover;
        if (c.video) {
            // Video başlığı çoğunlukla "Sanatçı - Şarkı": kanal adı (plak şirketi olabilir) yerine başlıktaki sanatçı daha doğru.
            int dash = indexOfDash(title);
            if (dash > 0) {
                String left = title.substring(0, dash).trim();
                String right = title.substring(dash).replaceFirst("^\\s*[-–—]\\s*", "").trim();
                if (!left.isEmpty() && !right.isEmpty()) {
                    artist = cleanArtist(left);
                    title = right;
                }
            }
            // YouTube'da videolar için kare kapak adresi yok. hqdefault 4:3 + siyah bantlı; mqdefault 16:9 bantsız (ortadan kırpılınca kare).
            cover = "https://i.ytimg.com/vi/" + c.id + "/mqdefault.jpg";
        } else {
            cover = SongMatch.bigThumb(c.thumb); // (lh3|yt3).googleusercontent.com, kare 544x544
            // Ölçüldü: "şarkılar" rafında video olarak yüklenmiş kayıtlar i.ytimg.com hqdefault (4:3, bantlı) veriyor.
            if (cover.isEmpty() || cover.contains("i.ytimg.com")) cover = "https://i.ytimg.com/vi/" + c.id + "/mqdefault.jpg";
        }
        if (cover.startsWith("//")) cover = "https:" + cover;
        else if (cover.startsWith("http://")) cover = "https://" + cover.substring(7);
        return new JSONObject()
            .put("id", c.id)
            .put("title", cleanTitle(title))
            .put("artist", artist)
            .put("durationMs", Math.max(0, c.dur) * 1000L)
            .put("cover", cover)
            .put("url", "https://www.youtube.com/watch?v=" + c.id);
    }

    private static int indexOfDash(String t) {
        for (String d : new String[] { " - ", " – ", " — " }) {
            int i = t.indexOf(d);
            if (i > 0) return i;
        }
        return -1;
    }

    // ------------------------------------------------------------------ Shazam
    /**
     * Shazam Android uygulamasının kullandığı gayriresmî uç nokta (SongRec / shazamio ile aynı istek biçimi).
     * Dönüş: eşleşme yoksa null; ağ/sunucu hatasında istisna.
     */
    static JSONObject shazam(byte[] sig, long samples) throws Exception {
        long now = System.currentTimeMillis();
        JSONObject body = new JSONObject()
            .put("geolocation", new JSONObject().put("altitude", 300).put("latitude", 45).put("longitude", 2))
            .put("signature", new JSONObject()
                .put("samplems", samples * 1000 / ShazamSig.RATE)
                .put("timestamp", now)
                .put("uri", "data:audio/vnd.shazam.sig;base64," + base64(sig)))
            .put("timestamp", now)
            .put("timezone", TimeZone.getDefault().getID());
        String u = "https://amp.shazam.com/discovery/v5/en/US/android/-/tag/" + UUID.randomUUID().toString().toUpperCase(Locale.ROOT) + "/"
            + UUID.randomUUID().toString().toUpperCase(Locale.ROOT)
            + "?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3";
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(8000);
        c.setReadTimeout(12000);
        c.setRequestProperty("User-Agent", "Dalvik/2.1.0 (Linux; U; Android 5.0.2; VS980 4G Build/LRX22G)");
        c.setRequestProperty("Content-Language", "en_US");
        c.setRequestProperty("Content-Type", "application/json");
        try {
            try (OutputStream o = c.getOutputStream()) {
                o.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            if (code != 200) throw new IllegalStateException("HTTP " + code);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[16384];
                int n;
                while ((n = in.read(b)) > 0) bos.write(b, 0, n);
            }
            return parseShazam(new JSONObject(bos.toString("UTF-8")));
        } finally {
            c.disconnect();
        }
    }

    /** {title, artist, album?, cover?, url?} ya da eşleşme yoksa null. */
    static JSONObject parseShazam(JSONObject j) throws Exception {
        JSONArray matches = j.optJSONArray("matches");
        JSONObject track = j.optJSONObject("track");
        if (matches == null || matches.length() == 0 || track == null) return null;
        JSONObject r = new JSONObject();
        r.put("title", track.optString("title", ""));
        r.put("artist", track.optString("subtitle", ""));
        JSONObject img = track.optJSONObject("images");
        if (img != null) {
            String cov = img.optString("coverarthq", "");
            if (cov.isEmpty()) cov = img.optString("coverart", "");
            if (!cov.isEmpty()) r.put("cover", cov);
        }
        JSONArray secs = track.optJSONArray("sections");
        if (secs != null) {
            for (int i = 0; i < secs.length() && !r.has("album"); i++) {
                JSONObject s = secs.optJSONObject(i);
                JSONArray md = s == null ? null : s.optJSONArray("metadata");
                if (md == null) continue;
                for (int k = 0; k < md.length(); k++) {
                    JSONObject m = md.optJSONObject(k);
                    if (m != null && "Album".equalsIgnoreCase(m.optString("title")) && !m.optString("text").isEmpty()) {
                        r.put("album", m.optString("text"));
                        break;
                    }
                }
            }
        }
        String link = findLink(track);
        if (link != null) r.put("url", link);
        return r;
    }

    /** Yanıttaki doğrudan Spotify parça / YouTube video bağlantısı; yoksa null. */
    private static String findLink(JSONObject track) {
        String[] found = { null, null };
        scan(track, found, 0);
        if (found[0] != null) return found[0];
        // Shazam sayfası (track.url) bilerek verilmez: sözleşme Spotify/YouTube bağlantısı der, arayüz bunu indirmeye verebilir.
        // Ölçüm (2 şarkı): yanıtta doğrudan Spotify/YouTube bağlantısı yoktu → url çoğunlukla boş kalır.
        return found[1];
    }

    private static void scan(Object o, String[] found, int depth) {
        if (depth > 10 || o == null) return;
        if (o instanceof JSONObject) {
            JSONObject j = (JSONObject) o;
            for (Iterator<String> it = j.keys(); it.hasNext(); ) scan(j.opt(it.next()), found, depth + 1);
        } else if (o instanceof JSONArray) {
            JSONArray a = (JSONArray) o;
            for (int i = 0; i < a.length(); i++) scan(a.opt(i), found, depth + 1);
        } else if (o instanceof String) {
            String s = (String) o;
            if (found[0] == null && s.startsWith("spotify:track:")) found[0] = "https://open.spotify.com/track/" + s.substring(14).split("[?&]")[0];
            else if (found[0] == null && s.startsWith("https://open.spotify.com/track/")) found[0] = s;
            else if (found[1] == null && (s.startsWith("https://youtu.be/") || s.startsWith("https://www.youtube.com/watch?v="))) found[1] = s;
        }
    }

    private static final char[] B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

    /** Standart Base64 (minSdk 24: java.util.Base64 yok; PC testinde android.util.Base64 yok). */
    static String base64(byte[] d) {
        StringBuilder sb = new StringBuilder((d.length + 2) / 3 * 4);
        for (int i = 0; i < d.length; i += 3) {
            int b0 = d[i] & 0xff, b1 = i + 1 < d.length ? d[i + 1] & 0xff : 0, b2 = i + 2 < d.length ? d[i + 2] & 0xff : 0;
            sb.append(B64[b0 >> 2]).append(B64[((b0 & 3) << 4) | (b1 >> 4)]);
            sb.append(i + 1 < d.length ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=');
            sb.append(i + 2 < d.length ? B64[b2 & 63] : '=');
        }
        return sb.toString();
    }
}
