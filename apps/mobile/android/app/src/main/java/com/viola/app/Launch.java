package com.viola.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

/** Widget / Hızlı Ayarlar kutucuğu → uygulamayı belirli bir ekranda açar. */
final class Launch {
    static final String EXTRA_ROUTE = "viola_route";
    static final String ROUTE_RECOGNIZE = "/download?recognize=1";
    /** Web tarafı açılışta ve öne gelince bir kez alır (ViolaDiscover.takeRoute). */
    static volatile String pending;

    static Intent intent(Context c, String route) {
        Intent i = new Intent(c, MainActivity.class);
        i.setAction(Intent.ACTION_MAIN);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        i.putExtra(EXTRA_ROUTE, route);
        return i;
    }

    static PendingIntent pending(Context c, String route) {
        return PendingIntent.getActivity(c, 7, intent(c, route), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void capture(Intent i) {
        if (i == null) return;
        String r = i.getStringExtra(EXTRA_ROUTE);
        if (r != null) {
            pending = r;
            i.removeExtra(EXTRA_ROUTE);
        }
    }

    private Launch() {}
}
