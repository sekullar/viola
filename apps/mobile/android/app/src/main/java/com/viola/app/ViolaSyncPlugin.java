package com.viola.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Viola Sync istemcisi (SYNC_PROTOCOL.md). Bilgisayardaki Viola ile beğeni/playlist eşitler.
 * Ağ bağlantısını her zaman telefon başlatır. Şifreleme: AES-256-GCM (AAD "viola1"), gövde = base64(nonce12 | şifreli | etiket16).
 * HTTP, ham Socket ile konuşulur: şifreli yük zaten uçtan uca korunuyor, bu yüzden uygulama genelinde açık metin trafiğine izin vermek gerekmez.
 */
@CapacitorPlugin(name = "ViolaSync")
public class ViolaSyncPlugin extends Plugin {
    /** Derin bağlantı (viola://pair?...) ya da Phoneix yoluyla gelen, henüz arayüzün almadığı eşleşme yükü. */
    static volatile String pendingUri;
    /** Phoneix köprüsünden "hello" gelince arayüze haber vermek için. */
    private static volatile ViolaSyncPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    /** Bilgisayardaki Viola, Phoneix köprüsüyle eşleşti (kullanıcı Phoneix'te izin verdi): taşıyıcı Phoneix'e geçer. */
    static void onPhoneixHello(Context ctx, String pcName) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("transport", "phoneix").putString("pcName", pcName).putString("lastError", "").putLong("lastSyncAt", 0).apply();
        PresenceSender.notifyNow();
        ViolaSyncPlugin p = instance;
        if (p != null) {
            JSObject o = new JSObject();
            o.put("name", pcName);
            p.notifyListeners("phoneixPaired", o);
        }
    }

    /** Karşı cihazdan (bilgisayar) gelen oynatma durumunu saklar ve arayüz açıksa peerPresence olayı yayınlar. */
    static void onPeerPresence(Context ctx, JSONObject presence) {
        SharedPreferences.Editor ed = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (presence == null) ed.remove(PhoneixBridge.PREF_PEER_PRESENCE);
        else ed.putString(PhoneixBridge.PREF_PEER_PRESENCE, presence.toString());
        ed.apply();
        notifyPeerPresence(presence);
    }

    private static void notifyPeerPresence(JSONObject presence) {
        ViolaSyncPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("presence", presence == null ? JSONObject.NULL : toJsPresence(presence));
        p.notifyListeners("peerPresence", o);
    }

    private static JSObject toJsPresence(JSONObject p) {
        JSObject j = new JSObject();
        j.put("device", p.optString("device", "pc"));
        j.put("idle", p.optBoolean("idle", false));
        j.put("playing", p.optBoolean("playing", false));
        j.put("title", p.optString("title", ""));
        j.put("artist", p.optString("artist", ""));
        j.put("trackKey", p.optString("trackKey", ""));
        j.put("positionMs", p.optLong("positionMs", 0L));
        j.put("durationMs", p.optLong("durationMs", 0L));
        j.put("receivedAt", p.optLong("receivedAt", 0L));
        return j;
    }

    private static final String PREFS = "viola_sync";
    private static final byte[] AAD = "viola1".getBytes(StandardCharsets.US_ASCII);
    private static final int CONNECT_MS = 1500;
    private static final int READ_MS = 9000;
    private static final int MAX_BODY = 6 * 1024 * 1024;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final SecureRandom rng = new SecureRandom();

    /** Eşleşme bilgisi. */
    static final class Peer {
        String id = "";
        String name = "";
        List<String> hosts = new ArrayList<>();
        int port;
        byte[] key;
    }

    // ---------------------------------------------------------------- çözümleme ve doğrulama

    /** viola://pair?d=<base64url JSON> adresini çözer; yalnızca özel/yerel adresler kabul edilir. */
    static Peer parse(String uri) throws Exception {
        if (uri == null || !uri.startsWith("viola://pair?")) throw new Exception("Geçersiz eşleşme bağlantısı");
        String d = null;
        for (String part : uri.substring("viola://pair?".length()).split("&")) {
            if (part.startsWith("d=")) d = part.substring(2);
        }
        if (d == null || d.length() > 4096) throw new Exception("Geçersiz eşleşme bağlantısı");
        JSONObject j = new JSONObject(new String(Base64.decode(d, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING), StandardCharsets.UTF_8));
        if (j.optInt("v") != 1) throw new Exception("Bu eşleşme bağlantısı daha yeni bir sürüm için");
        Peer p = new Peer();
        p.id = j.optString("id", "");
        p.name = j.optString("n", "Bilgisayar");
        if (p.name.length() > 60) p.name = p.name.substring(0, 60);
        p.port = j.optInt("p");
        p.key = Base64.decode(j.optString("k"), Base64.DEFAULT);
        if (p.key.length != 32) throw new Exception("Geçersiz anahtar");
        if (p.port < 1 || p.port > 65535) throw new Exception("Geçersiz bağlantı noktası");
        JSONArray h = j.optJSONArray("h");
        if (h != null) for (int i = 0; i < h.length() && p.hosts.size() < 8; i++) {
            String host = h.optString(i);
            if (isPrivateHost(host)) p.hosts.add(host);
        }
        if (p.hosts.isEmpty()) throw new Exception("Bilgisayarın yerel ağ adresi bulunamadı");
        return p;
    }

    /** 10.x, 172.16-31.x, 192.168.x, 100.64-127.x (Tailscale) ve *.local adları. */
    static boolean isPrivateHost(String h) {
        if (h == null || h.length() > 80) return false;
        if (h.endsWith(".local") && h.matches("[A-Za-z0-9.-]+")) return true;
        String[] o = h.split("\\.");
        if (o.length != 4) return false;
        int[] v = new int[4];
        try {
            for (int i = 0; i < 4; i++) {
                v[i] = Integer.parseInt(o[i]);
                if (v[i] < 0 || v[i] > 255) return false;
            }
        } catch (NumberFormatException e) {
            return false;
        }
        return v[0] == 10 || (v[0] == 172 && v[1] >= 16 && v[1] <= 31) || (v[0] == 192 && v[1] == 168) || (v[0] == 100 && v[1] >= 64 && v[1] <= 127);
    }

    // ---------------------------------------------------------------- saklama

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private Peer loadPeer() {
        SharedPreferences sp = prefs();
        String k = sp.getString("key", null);
        if (k == null) return null;
        try {
            Peer p = new Peer();
            p.key = Base64.decode(k, Base64.DEFAULT);
            p.id = sp.getString("pcId", "");
            p.name = sp.getString("pcName", "Bilgisayar");
            p.port = sp.getInt("port", 0);
            JSONArray h = new JSONArray(sp.getString("hosts", "[]"));
            for (int i = 0; i < h.length(); i++) p.hosts.add(h.getString(i));
            return p.key.length == 32 && p.port > 0 && !p.hosts.isEmpty() ? p : null;
        } catch (Exception e) {
            return null;
        }
    }

    private void save(Peer p) {
        prefs().edit()
            .putString("key", Base64.encodeToString(p.key, Base64.NO_WRAP))
            .putString("pcId", p.id)
            .putString("pcName", p.name)
            .putInt("port", p.port)
            .putString("hosts", new JSONArray(p.hosts).toString())
            .apply();
    }

    private String deviceId() {
        SharedPreferences sp = prefs();
        String id = sp.getString("deviceId", null);
        if (id == null) {
            byte[] b = new byte[8];
            rng.nextBytes(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : b) sb.append(String.format("%02x", x));
            id = sb.toString();
            sp.edit().putString("deviceId", id).apply();
        }
        return id;
    }

    // ---------------------------------------------------------------- şifreleme ve ağ

    private String seal(byte[] key, JSONObject plain) throws Exception {
        plain.put("t", System.currentTimeMillis());
        byte[] nonce = new byte[12];
        rng.nextBytes(nonce);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        c.updateAAD(AAD);
        byte[] ct = c.doFinal(plain.toString().getBytes(StandardCharsets.UTF_8)); // şifreli metin + 16 bayt etiket
        byte[] all = new byte[12 + ct.length];
        System.arraycopy(nonce, 0, all, 0, 12);
        System.arraycopy(ct, 0, all, 12, ct.length);
        return Base64.encodeToString(all, Base64.NO_WRAP);
    }

    private JSONObject open(byte[] key, String body) throws Exception {
        byte[] all = Base64.decode(body.trim(), Base64.DEFAULT);
        if (all.length < 12 + 16) throw new Exception("Bozuk yanıt");
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, all, 0, 12));
        c.updateAAD(AAD);
        byte[] pt = c.doFinal(all, 12, all.length - 12);
        return new JSONObject(new String(pt, StandardCharsets.UTF_8));
    }

    /** Tek bir adrese ham HTTP/1.1 POST. 200 dışı ya da hata: istisna. */
    private String post(String host, int port, String body) throws Exception {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, port), CONNECT_MS);
            s.setSoTimeout(READ_MS);
            byte[] payload = body.getBytes(StandardCharsets.US_ASCII);
            OutputStream out = s.getOutputStream();
            String head = "POST /viola/v1 HTTP/1.1\r\nHost: " + host + ":" + port + "\r\nContent-Type: text/plain\r\nContent-Length: " + payload.length
                + "\r\nConnection: close\r\n\r\n";
            out.write(head.getBytes(StandardCharsets.US_ASCII));
            out.write(payload);
            out.flush();
            InputStream in = s.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            int n;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
                if (buf.size() > MAX_BODY + 4096) throw new Exception("Yanıt çok büyük");
            }
            String raw = buf.toString("ISO-8859-1");
            int split = raw.indexOf("\r\n\r\n");
            if (split < 0) throw new Exception("Geçersiz yanıt");
            String head2 = raw.substring(0, split);
            String statusLine = head2.substring(0, head2.indexOf("\r\n") < 0 ? head2.length() : head2.indexOf("\r\n"));
            if (!statusLine.contains(" 200")) throw new Exception("Bilgisayar isteği kabul etmedi");
            String rest = raw.substring(split + 4);
            if (head2.toLowerCase().contains("transfer-encoding: chunked")) rest = dechunk(rest);
            return rest;
        }
    }

    private static String dechunk(String s) throws Exception {
        StringBuilder out = new StringBuilder();
        int i = 0;
        while (i < s.length()) {
            int eol = s.indexOf("\r\n", i);
            if (eol < 0) break;
            int size = Integer.parseInt(s.substring(i, eol).trim().split(";")[0], 16);
            if (size == 0) break;
            out.append(s, eol + 2, eol + 2 + size);
            i = eol + 2 + size + 2;
        }
        return out.toString();
    }

    /** Kayıtlı adresleri sırayla dener; çalışan adres başa alınır. */
    private JSONObject request(Peer p, JSONObject plain, boolean persistHostOrder) throws Exception {
        String body = seal(p.key, plain);
        Exception last = null;
        for (int i = 0; i < p.hosts.size(); i++) {
            String host = p.hosts.get(i);
            try {
                String reply = post(host, p.port, body);
                JSONObject r = open(p.key, reply);
                if (i > 0 && persistHostOrder) {
                    p.hosts.remove(i);
                    p.hosts.add(0, host);
                    save(p);
                }
                return r;
            } catch (Exception e) {
                last = e;
            }
        }
        throw new Exception(last != null && last.getMessage() != null && !(last instanceof java.net.SocketTimeoutException) && !(last instanceof java.net.ConnectException)
            ? last.getMessage() : "Bilgisayar bulunamadı (aynı ağda mısınız, Viola masaüstü açık mı?)");
    }

    // ---------------------------------------------------------------- eklenti yöntemleri

    @PluginMethod
    public void getStatus(PluginCall call) {
        SharedPreferences sp0 = prefs();
        boolean viaPhoneix = "phoneix".equals(sp0.getString("transport", ""));
        Peer p = viaPhoneix ? null : loadPeer();
        JSObject o = new JSObject();
        o.put("paired", p != null || viaPhoneix);
        o.put("transport", viaPhoneix ? "phoneix" : (p != null ? "lan" : ""));
        if (viaPhoneix) o.put("pcName", sp0.getString("pcName", "Bilgisayar"));
        if (p != null) {
            o.put("pcName", p.name);
            o.put("port", p.port);
            o.put("hosts", new JSONArray(p.hosts));
        }
        SharedPreferences sp = prefs();
        o.put("lastSyncAt", sp.getLong("lastSyncAt", 0));
        o.put("lastError", sp.getString("lastError", ""));
        call.resolve(o);
    }

    /** Eşleşme yükünü çözüp kullanıcıya gösterilecek bilgiyi döndürür (kaydetmez). */
    @PluginMethod
    public void pairPreview(PluginCall call) {
        JSObject o = new JSObject();
        try {
            Peer p = parse(call.getString("uri"));
            o.put("ok", true);
            o.put("name", p.name);
            o.put("hosts", new JSONArray(p.hosts));
            o.put("port", p.port);
        } catch (Exception e) {
            o.put("ok", false);
            o.put("error", e.getMessage() == null ? "Geçersiz eşleşme bağlantısı" : e.getMessage());
        }
        call.resolve(o);
    }

    /** Kullanıcı onayladı: bilgisayara "hello" yollar, başarılıysa eşleşmeyi kalıcı kaydeder. */
    @PluginMethod
    public void pairConfirm(PluginCall call) {
        final String uri = call.getString("uri");
        io.execute(() -> {
            JSObject o = new JSObject();
            try {
                Peer p = parse(uri);
                JSONObject m = new JSONObject().put("type", "hello").put("device", deviceId()).put("name", Build.MODEL == null ? "Telefon" : Build.MODEL);
                JSONObject r = request(p, m, false);
                if (!r.optBoolean("ok")) throw new Exception("Bilgisayar eşleşmeyi kabul etmedi");
                JSONObject pc = r.optJSONObject("pc");
                if (pc != null && pc.optString("name").length() > 0) p.name = pc.optString("name");
                save(p);
                prefs().edit().putString("transport", "lan").putLong("lastSyncAt", 0).putString("lastError", "")
                    .remove(PhoneixBridge.PREF_PEER_PRESENCE).apply();
                notifyPeerPresence(null);
                if (uri.equals(pendingUri)) pendingUri = null;
                o.put("ok", true);
                o.put("name", p.name);
            } catch (Exception e) {
                o.put("ok", false);
                o.put("error", e.getMessage() == null ? "Eşleşme başarısız" : e.getMessage());
            }
            call.resolve(o);
        });
    }

    @PluginMethod
    public void unpair(PluginCall call) {
        boolean pres = PhoneixBridge.isPresenceEnabled(getContext());
        prefs().edit().clear().putBoolean(PhoneixBridge.PREF_PRESENCE_ENABLED, pres).apply();
        notifyPeerPresence(null);
        call.resolve();
    }

    /** Birleştirme mantığı JS'te: anlık görüntüyü yollar, bilgisayarın birleştirdiği durumu döndürür. */
    @PluginMethod
    public void sync(PluginCall call) {
        final String snapshot = call.getString("snapshot");
        io.execute(() -> {
            JSObject o = new JSObject();
            if ("phoneix".equals(prefs().getString("transport", ""))) {
                syncViaPhoneix(o, snapshot);
                call.resolve(o);
                return;
            }
            Peer p = loadPeer();
            if (p == null) {
                o.put("ok", false);
                o.put("error", "notpaired");
                call.resolve(o);
                return;
            }
            try {
                JSONObject m = new JSONObject().put("type", "sync").put("snapshot", snapshot == null ? "" : snapshot);
                JSONObject r = request(p, m, true);
                if (!r.optBoolean("ok")) throw new Exception("busy".equals(r.optString("error")) ? "Bilgisayar meşgul, biraz sonra tekrar denenecek" : "Bilgisayar eşitlemeyi reddetti");
                o.put("ok", true);
                o.put("snapshot", r.optString("snapshot"));
                o.put("changed", r.optBoolean("changed"));
                prefs().edit().putLong("lastSyncAt", System.currentTimeMillis()).putString("lastError", "").apply();
            } catch (Exception e) {
                String msg = e.getMessage() == null ? "Eşitleme başarısız" : e.getMessage();
                prefs().edit().putString("lastError", msg).apply();
                o.put("ok", false);
                o.put("error", msg);
            }
            call.resolve(o);
        });
    }

    private static String phoneixError(String e) {
        switch (e == null ? "" : e) {
            case "denied": return "Phoneix bu uygulamaya izin vermedi";
            case "pcoffline": return "Bilgisayara Phoneix ile ulaşılamıyor";
            case "timeout": return "Bilgisayar yanıt vermedi";
            case "toolarge": return "Eşitlenecek veri çok büyük";
            default: return "Phoneix ile eşitleme başarısız";
        }
    }

    /** Eşitleme isteğini Phoneix köprüsüyle bilgisayardaki Viola'ya yollar (şifreleme ve adresler Phoneix'in işi). */
    private void syncViaPhoneix(JSObject o, String snapshot) {
        try {
            Context ctx = getContext();
            String token = PhoneixBridge.token(ctx);
            if (token == null) {
                Bundle reg = PhoneixBridge.call(ctx, "register", PhoneixBridge.extras(null, false));
                if (reg == null) throw new Exception("Phoneix'e ulaşılamadı (kurulu ve güncel mi?)");
                if (!reg.getBoolean("allowed", false)) throw new Exception("Phoneix izni bekleniyor");
                token = reg.getString("token");
                PhoneixBridge.saveToken(ctx, token);
            }
            Bundle b = PhoneixBridge.extras(token, false);
            b.putString("data", new JSONObject().put("type", "sync").put("snapshot", snapshot == null ? "" : snapshot).toString());
            b.putLong("timeoutMs", 20000);
            Bundle r = PhoneixBridge.call(ctx, "request", b);
            if (r == null) throw new Exception("Phoneix'e ulaşılamadı (kurulu ve güncel mi?)");
            if (!r.getBoolean("ok", false)) {
                String e = r.getString("error", "");
                if ("denied".equals(e)) prefs().edit().remove("phoneixToken").apply(); // izin kalktı: belirteç geçersiz
                throw new Exception(phoneixError(e));
            }
            JSONObject reply = new JSONObject(r.getString("data", "{}"));
            if (!reply.optBoolean("ok")) throw new Exception("busy".equals(reply.optString("error")) ? "Bilgisayar meşgul, biraz sonra tekrar denenecek" : "Bilgisayar eşitlemeyi reddetti");
            o.put("ok", true);
            o.put("snapshot", reply.optString("snapshot"));
            o.put("changed", reply.optBoolean("changed"));
            prefs().edit().putLong("lastSyncAt", System.currentTimeMillis()).putString("lastError", "").apply();
        } catch (Exception e) {
            String msg = e.getMessage() == null ? "Eşitleme başarısız" : e.getMessage();
            prefs().edit().putString("lastError", msg).apply();
            o.put("ok", false);
            o.put("error", msg);
        }
    }

    /**
     * Phoneix köprüsüne kaydolur (uygulama açılırken sessizce; kullanıcı "Phoneix ile eşleştir" derse interactive=true, izin bildirimi çıkar).
     * Dönen: installed (Phoneix köprüsü var mı), allowed, pending (izin bekleniyor), error.
     */
    @PluginMethod
    public void phoneixRegister(PluginCall call) {
        final boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        io.execute(() -> {
            JSObject o = new JSObject();
            Bundle r = PhoneixBridge.call(getContext(), "register", PhoneixBridge.extras(null, interactive));
            o.put("installed", r != null);
            if (r != null) {
                boolean allowed = r.getBoolean("allowed", false);
                o.put("allowed", allowed);
                o.put("pending", r.getBoolean("pending", false));
                if (!r.getBoolean("ok", true)) o.put("error", r.getString("error", ""));
                if (allowed && r.getString("token") != null) PhoneixBridge.saveToken(getContext(), r.getString("token"));
            }
            call.resolve(o);
        });
    }

    /** Derin bağlantıdan ya da Phoneix'ten gelen bekleyen eşleşme yükünü bir kez verir. */
    @PluginMethod
    public void takePairUri(PluginCall call) {
        JSObject o = new JSObject();
        String u = pendingUri;
        pendingUri = null;
        o.put("uri", u == null ? "" : u);
        call.resolve(o);
    }

    // ---------------------------------------------------------------- cihazlar arası oynatma (PRESENCE_SPEC.md)

    /** Kayıtlı karşı cihaz oynatma durumunu, ayar değerini ve taşıyıcıyı döndürür. */
    @PluginMethod
    public void presenceGet(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences sp = prefs();
        String transport = sp.getString("transport", "");
        boolean enabled = PhoneixBridge.isPresenceEnabled(ctx);
        JSObject o = new JSObject();
        o.put("enabled", enabled);
        o.put("transport", transport);
        Object pres = JSONObject.NULL;
        if ("phoneix".equals(transport) && enabled) {
            String raw = sp.getString(PhoneixBridge.PREF_PEER_PRESENCE, null);
            if (raw != null && !raw.isEmpty()) {
                try {
                    pres = toJsPresence(new JSONObject(raw));
                } catch (Exception ignored) {
                }
            }
        }
        o.put("presence", pres);
        call.resolve(o);
    }

    /** Phoneix köprüsünün bağlantı durumu: bilgisayar çevrimiçi mi, hangi yoldan (lan/tailscale), mobil veri sayılıyor mu. */
    @PluginMethod
    public void linkStatus(PluginCall call) {
        JSObject o = new JSObject();
        Bundle r = PhoneixBridge.call(getContext(), "status", PhoneixBridge.extras(null, false));
        o.put("installed", r != null && r.getBoolean("ok", false));
        o.put("pcOnline", r != null && r.getBoolean("pcOnline", false));
        o.put("via", r == null ? "offline" : r.getString("via", r.getBoolean("pcOnline", false) ? "lan" : "offline"));
        o.put("metered", r != null && r.getBoolean("metered", false));
        o.put("fileSend", r != null && r.getBoolean("filesend", false));
        call.resolve(o);
    }

    /** Seçilen şarkıları (MediaStore adresleri) Phoneix köprüsü üzerinden bilgisayara göndermeyi başlatır. */
    @PluginMethod
    public void filesSend(PluginCall call) {
        final ArrayList<String> uris = new ArrayList<>();
        try {
            JSONArray a = call.getData().optJSONArray("uris");
            if (a != null) for (int i = 0; i < a.length(); i++) uris.add(a.getString(i));
        } catch (Exception ignored) {
        }
        io.execute(() -> {
            try {
                JSONObject r = FileSender.start(getContext(), uris);
                call.resolve(new JSObject(r.toString()));
            } catch (Exception e) {
                JSObject o = new JSObject();
                o.put("ok", false);
                o.put("error", "failed");
                call.resolve(o);
            }
        });
    }

    @PluginMethod
    public void filesStatus(PluginCall call) {
        io.execute(() -> {
            try {
                call.resolve(new JSObject(FileSender.status(getContext()).toString()));
            } catch (Exception e) {
                JSObject o = new JSObject();
                o.put("state", "none");
                call.resolve(o);
            }
        });
    }

    @PluginMethod
    public void filesCancel(PluginCall call) {
        io.execute(() -> {
            JSObject o = new JSObject();
            o.put("ok", FileSender.cancel(getContext()));
            call.resolve(o);
        });
    }

    /** "Cihazlar arası oynatma" ayarını SharedPreferences'a yazar (arka plan göndericisi de bunu okur). */
    @PluginMethod
    public void setPresenceEnabled(PluginCall call) {
        Boolean v = call.getBoolean("enabled");
        if (v == null) v = call.getBoolean("on", true);
        boolean on = Boolean.TRUE.equals(v);
        Context ctx = getContext();
        PhoneixBridge.setPresenceEnabled(ctx, on);
        if (on) {
            PresenceSender.notifyNow();
        } else {
            onPeerPresence(ctx, null);
        }
        JSObject o = new JSObject();
        o.put("enabled", on);
        call.resolve(o);
    }

    /** Karşı cihaza (bilgisayar) Phoneix köprüsü request ile oynatma komutu yollar. */
    @PluginMethod
    public void peerCommand(PluginCall call) {
        final String action = call.getString("action", "");
        final boolean hasValue = call.getData().has("value") && !call.getData().isNull("value");
        final double value = hasValue ? call.getData().optDouble("value", Double.NaN) : Double.NaN;
        io.execute(() -> {
            JSObject o = new JSObject();
            Context ctx = getContext();
            if (!PhoneixBridge.isPhoneixTransport(ctx)) {
                o.put("ok", false);
                o.put("error", "notpaired");
                call.resolve(o);
                return;
            }
            if (!PhoneixBridge.isPresenceEnabled(ctx)) {
                o.put("ok", false);
                o.put("error", "disabled");
                call.resolve(o);
                return;
            }
            if (action == null || action.isEmpty()) {
                o.put("ok", false);
                o.put("error", "badaction");
                call.resolve(o);
                return;
            }
            try {
                String token = PhoneixBridge.ensureToken(ctx);
                if (token == null) {
                    o.put("ok", false);
                    o.put("error", "denied");
                    call.resolve(o);
                    return;
                }
                JSONObject req = new JSONObject().put("type", "cmd").put("action", action);
                if (hasValue && !Double.isNaN(value)) req.put("value", value);
                Bundle r = PhoneixBridge.request(ctx, token, req.toString(), 10_000L);
                if (r == null) {
                    o.put("ok", false);
                    o.put("error", "unavailable");
                    call.resolve(o);
                    return;
                }
                if (!r.getBoolean("ok", false)) {
                    o.put("ok", false);
                    o.put("error", r.getString("error", "failed"));
                    call.resolve(o);
                    return;
                }
                JSONObject reply = new JSONObject(r.getString("data", "{}"));
                o.put("ok", reply.optBoolean("ok", false));
                String err = reply.optString("error", "");
                if (!err.isEmpty()) o.put("error", err);
            } catch (Exception e) {
                o.put("ok", false);
                o.put("error", "failed");
            }
            call.resolve(o);
        });
    }

    /** Karşı cihazın (bilgisayar) çaldığı şarkıyı bu telefonda başlatır, başarılıysa bilgisayarı duraklatır. */
    @PluginMethod
    public void handoffFromPeer(PluginCall call) {
        final String givenKey = call.getString("trackKey");
        final boolean hasPos = call.getData().has("positionMs") && !call.getData().isNull("positionMs");
        final long givenPos = hasPos ? Math.max(0L, call.getData().optLong("positionMs", 0L)) : -1L;
        final boolean play = Boolean.TRUE.equals(call.getBoolean("play", true));
        io.execute(() -> {
            JSObject o = new JSObject();
            Context ctx = getContext();
            if (!PhoneixBridge.isPhoneixTransport(ctx)) {
                o.put("ok", false);
                o.put("error", "notpaired");
                call.resolve(o);
                return;
            }
            if (!PhoneixBridge.isPresenceEnabled(ctx)) {
                o.put("ok", false);
                o.put("error", "disabled");
                call.resolve(o);
                return;
            }
            try {
                String key = givenKey;
                long pos = givenPos;
                if (key == null || key.isEmpty() || pos < 0L) {
                    String raw = prefs().getString(PhoneixBridge.PREF_PEER_PRESENCE, null);
                    if (raw == null || raw.isEmpty()) {
                        o.put("ok", false);
                        o.put("error", "notfound");
                        call.resolve(o);
                        return;
                    }
                    JSONObject p = new JSONObject(raw);
                    if (p.optBoolean("idle", false)) {
                        o.put("ok", false);
                        o.put("error", "notfound");
                        call.resolve(o);
                        return;
                    }
                    if (key == null || key.isEmpty()) key = p.optString("trackKey", "");
                    if (pos < 0L) {
                        long basePos = Math.max(0L, p.optLong("positionMs", 0L));
                        long dur = Math.max(0L, p.optLong("durationMs", 0L));
                        long recvAt = p.optLong("receivedAt", 0L);
                        long elapsed = p.optBoolean("playing", false) && recvAt > 0L
                            ? Math.max(0L, System.currentTimeMillis() - recvAt) : 0L;
                        pos = dur > 0L ? Math.min(dur, basePos + elapsed) : basePos + elapsed;
                    }
                }
                JSONObject res = PhoneixReceiver.executeLocalHandoff(ctx, key, Math.max(0L, pos), play);
                if (!res.optBoolean("ok", false)) {
                    o.put("ok", false);
                    o.put("error", res.optString("error", "failed"));
                    call.resolve(o);
                    return;
                }
                // Yerel oynatma başladı: karşı cihazı (bilgisayar) duraklat
                String token = PhoneixBridge.ensureToken(ctx);
                if (token != null) {
                    String pauseReq = new JSONObject().put("type", "cmd").put("action", "pause").toString();
                    PhoneixBridge.request(ctx, token, pauseReq, 8_000L);
                }
                o.put("ok", true);
            } catch (Exception e) {
                o.put("ok", false);
                o.put("error", "failed");
            }
            call.resolve(o);
        });
    }
}
