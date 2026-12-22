package com.viola.app;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Spotify şarkısı için doğru YouTube kaydını bulur (yt-dlp'siz, doğrudan innertube araması: ~1 sn).
 *  1) YouTube Music "şarkılar" araması, 2) sonuç uymazsa normal YouTube video araması.
 *  Aday elenir: süre farkı > max(4 sn, %3); Spotify başlığında olmayan remix/slowed/sped up/live/cover... kelimesi;
 *  Spotify sanatçılarından hiçbiri aday sanatçı/kanal/başlıkta yok; başlık kelime benzerliği < 0,5.
 *  Kalan adaylar puanla sıralanır; son karar indirilen sesin Spotify önizlemesiyle parmak izi karşılaştırmasıdır (AudioPrint).
 */
final class SongMatch {
    static final class Cand {
        String id, title, album = "", thumb = "";
        List<String> artists = new ArrayList<>();
        int dur;
        boolean video; // normal YouTube araması (kapak 16:9 küçük resim, kırpılmalı)
        double score;
        String why = "";

        String url() {
            return (video ? "https://www.youtube.com/watch?v=" : "https://music.youtube.com/watch?v=") + id;
        }

        @Override
        public String toString() {
            return id + " '" + title + "' " + artists + " " + dur + "s";
        }
    }

    private static final String YTM_VER = "1.20260707.12.00";
    private static final String WEB_VER = "2.20260708.00.00";
    private static final String SONGS = "EgWKAQIIAWoKEAoQAxAEEAkQBQ==";
    private static final String UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

    /** Son YouTube Music yanıtındaki ziyaretçi kimliği: yt-dlp'ye verilince izleme sayfası (~1 MB, ~2 sn) indirilmez. */
    static volatile String visitorData;

    /** Spotify başlığında yoksa adayda bulunmaması gereken kalıplar (kelime sınırıyla). */
    private static final String[] BAD = { "remix", "rmx", "sped up", "speed up", "spedup", "nightcore", "slowed", "reverb", "live",
        "cover", "karaoke", "instrumental", "acoustic", "8d", "bass boosted", "extended", "edit", "version", "loop", "looped", "mashup",
        "lyrics", "lyric", "1 hour", "remaster", "remastered", "tiktok", "super slowed", "ultra slowed", "mega slowed", "hardstyle",
        "hardtekk", "techno", "phonk", "demo", "piano", "mix", "bootleg", "flip", "vip", "rework", "orchestral", "a cappella",
        "acapella", "concert", "session", "unplugged", "reprise", "chopped", "screwed", "daycore", "clean", "radio" };

    private static final Pattern FEAT = Pattern.compile("(?i)[\\(\\[]\\s*(feat|ft|with)\\.?\\s[^\\)\\]]*[\\)\\]]|\\s(feat|ft)\\.?\\s.*$");

    /** Uygun adaylar, en iyisi başta. Boş liste: hiçbir sonuç güvenli değil. log: neden elendiklerini yazar. */
    static List<Cand> find(String title, String artistsCsv, long durMs, boolean canVerify, StringBuilder log) {
        List<String> sa = new ArrayList<>();
        for (String a : artistsCsv.replace(' ', ' ').split(",")) if (!a.trim().isEmpty()) sa.add(a.trim());
        String q = String.join(" ", sa) + " " + title;
        int sd = (int) Math.round(durMs / 1000.0);
        List<Cand> ok = new ArrayList<>();
        int errors = 0;
        for (int pass = 0; pass < 2 && ok.isEmpty(); pass++) {
            List<Cand> cs;
            try {
                cs = pass == 0 ? ytmSongs(q) : ytVideos(q);
            } catch (Exception ex) {
                errors++;
                log.append(pass == 0 ? " ytm-hata:" : " yt-hata:").append(ex.getMessage());
                continue;
            }
            log.append(pass == 0 ? "\n  [YT Music] " : "\n  [YouTube] ").append(cs.size()).append(" sonuç");
            int n = 0;
            for (Cand c : cs) {
                if (n++ >= 10) break;
                if (accept(title, sa, sd, canVerify, c)) ok.add(c);
                else log.append("\n   x ").append(c).append(" -> ").append(c.why);
            }
        }
        if (ok.isEmpty() && errors == 2) return null; // arama servisine hiç ulaşılamadı
        Collections.sort(ok, (a, b) -> Double.compare(a.score, b.score));
        return ok;
    }

    static boolean accept(String spTitle, List<String> spArtists, int spDur, boolean canVerify, Cand c) {
        int d = c.dur > 0 && spDur > 0 ? Math.abs(c.dur - spDur) : 0;
        if (d > Math.max(4, spDur * 0.03)) {
            c.why = "süre " + c.dur + "/" + spDur;
            return false;
        }
        Set<String> sw = bad(spTitle), cw = bad(c.title);
        Set<String> extra = new HashSet<>(cw);
        extra.removeAll(sw);
        if (!extra.isEmpty()) {
            c.why = "fazla " + extra;
            return false;
        }
        Set<String> missing = new HashSet<>(sw);
        missing.removeAll(cw);
        StringBuilder hay = new StringBuilder(" ");
        for (String a : c.artists) hay.append(norm(a.replace(" - Topic", ""))).append(' ');
        hay.append(norm(c.title)).append(' ');
        boolean art = spArtists.isEmpty();
        for (String a : spArtists) {
            String na = norm(a);
            if (!na.isEmpty() && hay.indexOf(" " + na + " ") >= 0) art = true;
        }
        // YouTube Music bazı şarkılarda sanatçı bilgisi vermiyor (ölçüm: MORTALTEKK, SINISTERTEKK doğru kayıtlar, sanatçı alanı boş).
        // Bu durumda yalnızca önizlemeyle doğrulanabiliyorsa kabul edilir.
        boolean noInfo = !art && c.artists.isEmpty() && canVerify;
        if (!art && !noInfo) {
            c.why = "sanatçı " + c.artists;
            return false;
        }
        Set<String> st = toks(FEAT.matcher(spTitle).replaceAll(" ")), ct = toks(FEAT.matcher(c.title).replaceAll(" "));
        // "MORTALTEKK - ZEVXR, GARIX, TISHKIN" gibi başlığa yazılmış sanatçı adları benzerliği düşürmesin.
        for (String a : spArtists) for (String t : toks(a)) if (!st.contains(t)) ct.remove(t);
        Set<String> inter = new HashSet<>(st);
        inter.retainAll(ct);
        Set<String> uni = new HashSet<>(st);
        uni.addAll(ct);
        double jac = uni.isEmpty() ? 1 : inter.size() / (double) uni.size();
        if (jac < 0.5) {
            c.why = String.format(Locale.ROOT, "başlık %.2f", jac);
            return false;
        }
        c.score = d + (1 - jac) * 10 + missing.size() * 3 + (c.video ? 2 : 0) + (noInfo ? 3 : 0);
        c.why = String.format(Locale.ROOT, "fark=%ds benzerlik=%.2f eksik=%s", d, jac, missing);
        return true;
    }

    static String norm(String s) {
        String n = Normalizer.normalize(s.toLowerCase(Locale.ROOT), Normalizer.Form.NFKD).replaceAll("\\p{M}+", "");
        n = n.replace('ı', 'i').replace('ø', 'o').replace('$', 's').replace("&", " and ");
        return n.replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
    }

    private static Set<String> toks(String s) {
        Set<String> r = new HashSet<>();
        for (String t : norm(s).split(" ")) if (!t.isEmpty()) r.add(t);
        return r;
    }

    private static Set<String> bad(String s) {
        String n = " " + norm(s) + " ";
        Set<String> r = new HashSet<>();
        for (String b : BAD) if (n.contains(" " + b + " ")) r.add(b);
        // "super slowed" vb. ayrıca "slowed" da içerir; birbirinden ayırmak için ikisi de kümede kalır.
        return r;
    }

    // ------------------------------------------------------------------ innertube
    private static JSONObject post(String url, JSONObject body, String clientName, String ver) throws Exception {
        Exception last = null;
        for (int i = 0; i < 2; i++) {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setConnectTimeout(10000);
                c.setReadTimeout(15000);
                c.setRequestProperty("User-Agent", UA);
                c.setRequestProperty("Content-Type", "application/json");
                c.setRequestProperty("X-Youtube-Client-Name", clientName);
                c.setRequestProperty("X-Youtube-Client-Version", ver);
                if (visitorData != null) c.setRequestProperty("X-Goog-Visitor-Id", visitorData);
                try (OutputStream o = c.getOutputStream()) {
                    o.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                try (InputStream in = c.getInputStream()) {
                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                    JSONObject j = new JSONObject(bos.toString("UTF-8"));
                    String vd = j.optJSONObject("responseContext") == null ? "" : j.optJSONObject("responseContext").optString("visitorData", "");
                    if (!vd.isEmpty()) visitorData = vd;
                    return j;
                }
            } catch (Exception e) {
                last = e;
                Thread.sleep(800);
            }
        }
        throw last;
    }

    private static JSONObject ctx(String name, String ver, String q, String params) throws Exception {
        JSONObject client = new JSONObject().put("clientName", name).put("clientVersion", ver).put("hl", "en").put("gl", "US");
        JSONObject b = new JSONObject().put("context", new JSONObject().put("client", client)).put("query", q);
        if (params != null) b.put("params", params);
        return b;
    }

    static List<Cand> ytmSongs(String q) throws Exception {
        JSONObject j = post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false", ctx("WEB_REMIX", YTM_VER, q, SONGS), "67", YTM_VER);
        List<Cand> out = new ArrayList<>();
        JSONArray tabs = path(j, "contents", "tabbedSearchResultsRenderer").optJSONArray("tabs");
        if (tabs == null) return out;
        for (int t = 0; t < tabs.length(); t++) {
            JSONArray secs = path(tabs.optJSONObject(t), "tabRenderer", "content", "sectionListRenderer").optJSONArray("contents");
            if (secs == null) continue;
            for (int s = 0; s < secs.length(); s++) {
                JSONArray items = path(secs.optJSONObject(s), "musicShelfRenderer").optJSONArray("contents");
                if (items == null) continue;
                for (int i = 0; i < items.length(); i++) {
                    JSONObject r = path(items.optJSONObject(i), "musicResponsiveListItemRenderer");
                    JSONArray cols = r.optJSONArray("flexColumns");
                    if (cols == null || cols.length() == 0) continue;
                    JSONArray t0 = path(cols.optJSONObject(0), "musicResponsiveListItemFlexColumnRenderer", "text").optJSONArray("runs");
                    if (t0 == null || t0.length() == 0) continue;
                    Cand c = new Cand();
                    StringBuilder title = new StringBuilder();
                    for (int k = 0; k < t0.length(); k++) title.append(t0.optJSONObject(k).optString("text"));
                    c.title = title.toString();
                    c.id = path(r, "playlistItemData").optString("videoId", "");
                    if (c.id.isEmpty()) c.id = path(t0.optJSONObject(0), "navigationEndpoint", "watchEndpoint").optString("videoId", "");
                    if (c.id.isEmpty()) continue;
                    JSONArray t1 = cols.length() > 1 ? path(cols.optJSONObject(1), "musicResponsiveListItemFlexColumnRenderer", "text").optJSONArray("runs") : null;
                    if (t1 != null) {
                        for (int k = 0; k < t1.length(); k++) {
                            JSONObject run = t1.optJSONObject(k);
                            String txt = run.optString("text");
                            String pt = path(run, "navigationEndpoint", "browseEndpoint", "browseEndpointContextSupportedConfigs", "browseEndpointContextMusicConfig").optString("pageType");
                            if (pt.equals("MUSIC_PAGE_TYPE_ARTIST") || pt.equals("MUSIC_PAGE_TYPE_USER_CHANNEL")) c.artists.add(txt);
                            else if (pt.equals("MUSIC_PAGE_TYPE_ALBUM")) c.album = txt;
                            else if (txt.matches("\\d+(:\\d\\d){1,2}")) c.dur = secs(txt);
                        }
                    }
                    JSONArray th = path(r, "thumbnail", "musicThumbnailRenderer", "thumbnail").optJSONArray("thumbnails");
                    if (th != null && th.length() > 0) c.thumb = th.optJSONObject(th.length() - 1).optString("url", "");
                    out.add(c);
                }
            }
        }
        return out;
    }

    static List<Cand> ytVideos(String q) throws Exception {
        JSONObject j = post("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", ctx("WEB", WEB_VER, q, "EgIQAQ%3D%3D"), "1", WEB_VER);
        List<Cand> out = new ArrayList<>();
        JSONArray secs = path(j, "contents", "twoColumnSearchResultsRenderer", "primaryContents", "sectionListRenderer").optJSONArray("contents");
        if (secs == null) return out;
        for (int s = 0; s < secs.length(); s++) {
            JSONArray items = path(secs.optJSONObject(s), "itemSectionRenderer").optJSONArray("contents");
            if (items == null) continue;
            for (int i = 0; i < items.length(); i++) {
                JSONObject v = path(items.optJSONObject(i), "videoRenderer");
                String id = v.optString("videoId", "");
                if (id.isEmpty()) continue;
                Cand c = new Cand();
                c.id = id;
                c.video = true;
                JSONArray tr = path(v, "title").optJSONArray("runs");
                c.title = tr != null && tr.length() > 0 ? tr.optJSONObject(0).optString("text") : "";
                JSONArray or = path(v, "ownerText").optJSONArray("runs");
                if (or != null && or.length() > 0) c.artists.add(or.optJSONObject(0).optString("text"));
                String len = path(v, "lengthText").optString("simpleText", "");
                if (len.isEmpty()) continue; // canlı yayın
                c.dur = secs(len);
                c.thumb = "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
                out.add(c);
            }
        }
        return out;
    }

    private static int secs(String t) {
        int s = 0;
        for (String p : t.split(":")) s = s * 60 + Integer.parseInt(p.trim());
        return s;
    }

    private static JSONObject path(JSONObject o, String... keys) {
        JSONObject cur = o == null ? new JSONObject() : o;
        for (String k : keys) {
            JSONObject n = cur.optJSONObject(k);
            if (n == null) return new JSONObject();
            cur = n;
        }
        return cur;
    }

    /** YouTube Music kapak adresini büyük kare boyuta çevirir (lh3 …=w60-h60-… → w544-h544). */
    static String bigThumb(String u) {
        if (u == null || u.isEmpty()) return "";
        if (u.contains("googleusercontent.com") && u.matches(".*=w\\d+-h\\d+.*")) return u.replaceAll("=w\\d+-h\\d+[^&]*$", "=w544-h544-l90-rj");
        return u;
    }
}
