package com.viola.app;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/** Eşleştirme bildirimindeki "İzin ver / Reddet" düğmeleri. Dışa kapalı (exported=false): yalnızca kendi PendingIntent'imiz tetikler. */
public class ControlDecisionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent in) {
        Context app = ctx.getApplicationContext();
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(7001);
        SharedPreferences p = app.getSharedPreferences(ControlReceiver.PREFS, Context.MODE_PRIVATE);
        String act = p.getString("pairAct", null);
        if (act == null || System.currentTimeMillis() - p.getLong("pairAt", 0) > 95_000) return; // eski istek
        String req = p.getString("pairReq", "");
        boolean allow = in.getBooleanExtra("allow", false);
        Intent out = new Intent(act).setPackage(ControlReceiver.SENTINEL);
        if (!req.isEmpty()) out.putExtra("requestId", req);
        SharedPreferences.Editor e = p.edit().remove("pairAct").remove("pairReq").remove("pairAt");
        if (allow) {
            String token = ControlReceiver.newToken();
            e.putString("token", token).putBoolean("enabled", true);
            out.putExtra("ok", "true").putExtra("token", token);
        } else {
            out.putExtra("ok", "false").putExtra("reason", "denied");
        }
        e.apply();
        app.sendBroadcast(out);
    }
}
