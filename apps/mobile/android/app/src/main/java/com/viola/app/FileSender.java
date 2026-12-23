package com.viola.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import java.security.MessageDigest;
import java.util.ArrayList;
import org.json.JSONObject;

/**
 * Şarkıları bilgisayara Phoneix köprüsünün dosya aktarımıyla yollar (BRIDGE.md bölüm 6, bridge v3).
 * Aktarımı Phoneix yürütür (yalnız yerel ağda ilerler, kopunca bekler, kaldığı yerden sürer); biz yalnız başlatır ve durumu okuruz.
 */
final class FileSender {
    private static final String PHONEIX_PKG = "app.phoneix";
    private static final String FOLDER = "Viola";
    private static final String PREF_BATCH = "fileBatch";
    private static final int MAX_FILES = 500;

    private FileSender() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PhoneixBridge.PREFS, Context.MODE_PRIVATE);
    }

    static String activeBatch(Context ctx) {
        return prefs(ctx).getString(PREF_BATCH, "");
    }

    private static String stableId(String uri) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-1").digest(uri.getBytes("UTF-8"));
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 8; i++) sb.append(String.format("%02x", d[i]));
        return sb.toString();
    }

    private static String displayName(Context ctx, Uri uri) {
        try (Cursor c = ctx.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignored) {
        }
        String seg = uri.getLastPathSegment();
        return seg == null ? "sarki" : seg;
    }

    /** Dosyaları Phoneix'e verir. Dönen JSON: ok, batch ya da error (unsupported, notpaired, denied, badargs, toomany, busy...). */
    static JSONObject start(Context ctx, ArrayList<String> uris) throws Exception {
        if (!PhoneixBridge.isPhoneixTransport(ctx)) return new JSONObject().put("ok", false).put("error", "notpaired");
        if (uris == null || uris.isEmpty()) return new JSONObject().put("ok", false).put("error", "badargs");
        if (uris.size() > MAX_FILES) return new JSONObject().put("ok", false).put("error", "toomany");
        String token = PhoneixBridge.ensureToken(ctx);
        if (token == null) return new JSONObject().put("ok", false).put("error", "denied");
        ArrayList<String> ids = new ArrayList<>();
        ArrayList<String> names = new ArrayList<>();
        for (String s : uris) {
            Uri u = Uri.parse(s);
            ctx.grantUriPermission(PHONEIX_PKG, u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            ids.add(stableId(s));
            names.add(displayName(ctx, u));
        }
        Bundle b = PhoneixBridge.extras(token, false);
        b.putStringArrayList("uris", uris);
        b.putStringArrayList("ids", ids);
        b.putStringArrayList("names", names);
        b.putBoolean("lanOnly", true);
        b.putString("folder", FOLDER);
        Bundle r = PhoneixBridge.call(ctx, "filesend", b);
        if (r == null) return new JSONObject().put("ok", false).put("error", "unsupported");
        if (!r.getBoolean("ok", false)) return new JSONObject().put("ok", false).put("error", r.getString("error", "failed"));
        String batch = r.getString("batch", "");
        prefs(ctx).edit().putString(PREF_BATCH, batch).apply();
        return new JSONObject().put("ok", true).put("batch", batch);
    }

    private static Bundle batchCall(Context ctx, String method, String batch) {
        String token = PhoneixBridge.ensureToken(ctx);
        if (token == null) return null;
        Bundle b = PhoneixBridge.extras(token, false);
        b.putString("batch", batch);
        return PhoneixBridge.call(ctx, method, b);
    }

    /** Etkin aktarımın durumu. state: none (etkin yok) | running | waiting | done | error | cancelled. */
    static JSONObject status(Context ctx) throws Exception {
        String batch = activeBatch(ctx);
        if (batch.isEmpty()) return new JSONObject().put("state", "none");
        Bundle r = batchCall(ctx, "filestatus", batch);
        if (r == null || !r.getBoolean("ok", false)) {
            // Phoneix yok / bilmiyor: aktarım kayıp sayılır
            prefs(ctx).edit().remove(PREF_BATCH).apply();
            return new JSONObject().put("state", "none");
        }
        String state = r.getString("state", "running");
        JSONObject o = new JSONObject();
        o.put("state", state);
        o.put("reason", r.getString("reason", ""));
        o.put("total", r.getInt("total", 0));
        o.put("done", r.getInt("done", 0));
        o.put("skipped", r.getInt("skipped", 0));
        o.put("failed", r.getInt("failed", 0));
        o.put("bytesTotal", r.getLong("bytesTotal", 0L));
        o.put("bytesSent", r.getLong("bytesSent", 0L));
        o.put("current", r.getString("current", ""));
        o.put("lastError", r.getString("lastError", ""));
        if ("done".equals(state) || "cancelled".equals(state)) prefs(ctx).edit().remove(PREF_BATCH).apply();
        return o;
    }

    static boolean cancel(Context ctx) {
        String batch = activeBatch(ctx);
        if (batch.isEmpty()) return true;
        Bundle r = batchCall(ctx, "filecancel", batch);
        prefs(ctx).edit().remove(PREF_BATCH).apply();
        return r != null && r.getBoolean("ok", false);
    }
}
