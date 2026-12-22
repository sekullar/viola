package com.viola.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * İndirme kuyruğu çalışırken süreci canlı tutan ön plan servisi (dataSync). İşi kendisi yapmaz:
 * indirmeler ViolaDownloaderPlugin'de koşar; plugin burayı "kalan N şarkı" bilgisiyle günceller, 0 olunca servis kapanır.
 */
public class DownloadService extends Service {
    private static final String CHANNEL = "viola.download";
    private static final int NOTIF_ID = 4107;
    private static final String EXTRA_LEFT = "left";
    private static final String EXTRA_TOTAL = "total";
    private static final String EXTRA_TITLE = "title";

    /** İndirme kuyruğunda kalan şarkı (Keşfet ön çözmesi bu > 0 iken yt-dlp başlatmaz; indirmeyi yavaşlatmasın). */
    static volatile int activeLeft;

    /** Durumu günceller; left == 0 ise servisi kapatır. Arka plandan başlatma kısıtına takılırsa sessizce yoksayılır. */
    static void update(Context ctx, int left, int total, String title) {
        activeLeft = Math.max(0, left);
        Intent i = new Intent(ctx, DownloadService.class).putExtra(EXTRA_LEFT, left).putExtra(EXTRA_TOTAL, total).putExtra(EXTRA_TITLE, title);
        try {
            if (left > 0) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        int left = intent == null ? 0 : intent.getIntExtra(EXTRA_LEFT, 0);
        int total = intent == null ? 0 : intent.getIntExtra(EXTRA_TOTAL, 0);
        String title = intent == null ? "" : intent.getStringExtra(EXTRA_TITLE);
        if (left <= 0) {
            // startForegroundService ile başlatılmışsa önce startForeground çağrılmalı; sonra kapat.
            startForegroundCompat(build(0, 0, ""));
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        startForegroundCompat(build(left, total, title == null ? "" : title));
        return START_NOT_STICKY;
    }

    private void startForegroundCompat(Notification n) {
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(NOTIF_ID, n);
    }

    private Notification build(int left, int total, String title) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "İndirmeler", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = open == null ? null : PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        int done = Math.max(0, total - left);
        Notification.Builder b = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(total > 0 ? "İndiriliyor · " + done + "/" + total : "İndirme")
            .setContentText(title)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pi);
        if (total > 0) b.setProgress(total, done, false);
        return b.build();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
