package com.viola.app;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Tek kaynak kimliği (PRESENCE_SPEC.md bölüm 5): aynı anda yalnız bir cihaz çalar. Kural player/remote/logic.ts ile birebir
 * aynıdır: her çalma başlangıcı "görülen en büyük + 1" alır, büyük olan kazanır, eşitlikte telefon kazanır.
 */
final class PlaybackClaim {
    /** Şarkı geçişindeki kısa duraklama yeni bir başlangıç sayılmaz. */
    private static final long GAP_MS = 1000L;

    private PlaybackClaim() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("viola", Context.MODE_PRIVATE);
    }

    static synchronized long mine(Context ctx) {
        return prefs(ctx).getLong("claimMine", 0L);
    }

    static synchronized void observe(Context ctx, long claim) {
        SharedPreferences p = prefs(ctx);
        if (claim > p.getLong("claimSeen", 0L)) p.edit().putLong("claimSeen", claim).apply();
    }

    /** Bu telefonda çalma başladı. */
    static synchronized void begin(Context ctx, long silentForMs) {
        SharedPreferences p = prefs(ctx);
        long mine = p.getLong("claimMine", 0L);
        long seen = p.getLong("claimSeen", 0L);
        if (mine > 0 && mine >= seen && silentForMs < GAP_MS) return;
        long next = Math.max(mine, seen) + 1;
        p.edit().putLong("claimMine", next).putLong("claimSeen", next).apply();
    }

    /** Bilgisayar bu kimlikle çalıyorsa telefon susmalı mı? 0: kimlik bilmeyen eski sürüm, asla susturmaz. */
    static boolean mustYield(Context ctx, long peerClaim) {
        return peerClaim > 0 && peerClaim > mine(ctx);
    }
}
