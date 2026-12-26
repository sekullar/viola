package com.viola.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;

/** Phoneix App Bridge istemcisi (telefon tarafı, BRIDGE.md bölüm 3). Phoneix yoksa ya da köprüyü bilmiyorsa çağrılar null döner. */
final class PhoneixBridge {
    static final String APP = "viola";
    static final String PREFS = "viola_sync";
    static final String PREF_PRESENCE_ENABLED = "viola.devices.presence";
    /** "Bilgisayardan akış" ayarı (varsayılan açık). */
    static final String PREF_PC_STREAM = "viola.devices.pcstream";
    static final String PREF_PEER_PRESENCE = "peerPresenceJson";
    private static final Uri URI = Uri.parse("content://app.phoneix.bridge");

    private PhoneixBridge() {}

    static Bundle call(Context ctx, String method, Bundle extras) {
        try {
            return ctx.getContentResolver().call(URI, method, null, extras);
        } catch (Exception e) {
            return null; // Phoneix kurulu değil / köprüyü desteklemiyor
        }
    }

    static Bundle extras(String token, boolean interactive) {
        Bundle b = new Bundle();
        b.putString("app", APP);
        b.putString("name", "Viola");
        b.putString("receiver", "com.viola.app.PhoneixReceiver");
        b.putBoolean("interactive", interactive);
        if (token != null) b.putString("token", token);
        return b;
    }

    static String token(Context ctx) {
        return prefs(ctx).getString("phoneixToken", null);
    }

    static void saveToken(Context ctx, String token) {
        prefs(ctx).edit().putString("phoneixToken", token).apply();
    }

    static void clearToken(Context ctx) {
        prefs(ctx).edit().remove("phoneixToken").apply();
    }

    /** Kayıtlı belirteç yoksa Phoneix'ten sessizce (interactive=false) alır; izinli değilse null. */
    static String ensureToken(Context ctx) {
        String t = token(ctx);
        if (t != null) return t;
        Bundle reg = call(ctx, "register", extras(null, false));
        if (reg == null || !reg.getBoolean("allowed", false)) return null;
        t = reg.getString("token");
        if (t != null) saveToken(ctx, t);
        return t;
    }

    static boolean isPhoneixTransport(Context ctx) {
        return "phoneix".equals(prefs(ctx).getString("transport", ""));
    }

    static boolean isPresenceEnabled(Context ctx) {
        return prefs(ctx).getBoolean(PREF_PRESENCE_ENABLED, true);
    }

    static void setPresenceEnabled(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(PREF_PRESENCE_ENABLED, on).apply();
    }

    static boolean isPcStreamEnabled(Context ctx) {
        return prefs(ctx).getBoolean(PREF_PC_STREAM, true);
    }

    static void setPcStreamEnabled(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(PREF_PC_STREAM, on).apply();
    }

    /** Yanıt beklemeden mesaj yollar (BRIDGE.md bölüm 3 send). */
    static boolean send(Context ctx, String token, String data) {
        Bundle b = extras(token, false);
        b.putString("data", data);
        Bundle r = call(ctx, "send", b);
        if (r != null && !r.getBoolean("ok", false) && "denied".equals(r.getString("error"))) {
            clearToken(ctx);
        }
        return r != null && r.getBoolean("ok", false);
    }

    /** Yanıt bekleyen istek yollar (BRIDGE.md bölüm 3 request). */
    static Bundle request(Context ctx, String token, String data, long timeoutMs) {
        Bundle b = extras(token, false);
        b.putString("data", data);
        b.putLong("timeoutMs", timeoutMs);
        Bundle r = call(ctx, "request", b);
        if (r != null && !r.getBoolean("ok", false) && "denied".equals(r.getString("error"))) {
            clearToken(ctx);
        }
        return r;
    }

    static boolean reply(Context ctx, String token, String id, String data) {
        Bundle b = extras(token, false);
        b.putString("id", id);
        b.putString("data", data);
        Bundle r = call(ctx, "reply", b);
        return r != null && r.getBoolean("ok", false);
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
