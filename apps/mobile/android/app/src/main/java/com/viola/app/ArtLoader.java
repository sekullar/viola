package com.viola.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.util.Size;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.BitmapLoader;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.ListeningExecutorService;
import com.google.common.util.concurrent.MoreExecutors;
import java.util.concurrent.Executors;

/**
 * Bildirim / kilit ekranı / Bluetooth için albüm kapağı. Eski "albumart" adresi Android 10+ ta gömülü kapakları
 * vermediğinden, kapak doğrudan ses dosyasından (gömülü resim, yoksa MediaStore küçük resmi) okunur.
 */
@UnstableApi
public class ArtLoader implements BitmapLoader {
    private static final int MAX_PX = 512;
    private final Context ctx;
    private final ListeningExecutorService io = MoreExecutors.listeningDecorator(Executors.newSingleThreadExecutor());

    public ArtLoader(Context ctx) {
        this.ctx = ctx.getApplicationContext();
    }

    @Override
    public boolean supportsMimeType(String mimeType) {
        return true;
    }

    @Override
    public ListenableFuture<Bitmap> decodeBitmap(byte[] data) {
        return io.submit(() -> {
            Bitmap b = BitmapFactory.decodeByteArray(data, 0, data.length);
            if (b == null) throw new IllegalArgumentException("Resim çözülemedi");
            return b;
        });
    }

    @Override
    public ListenableFuture<Bitmap> loadBitmap(Uri uri) {
        return io.submit(() -> {
            Bitmap bmp = null;
            if ("content".equals(uri.getScheme())) {
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try {
                    mmr.setDataSource(ctx, uri);
                    byte[] pic = mmr.getEmbeddedPicture();
                    if (pic != null) {
                        BitmapFactory.Options o = new BitmapFactory.Options();
                        o.inJustDecodeBounds = true;
                        BitmapFactory.decodeByteArray(pic, 0, pic.length, o);
                        int s = 1;
                        while (Math.max(o.outWidth, o.outHeight) / (s * 2) >= MAX_PX) s *= 2;
                        o = new BitmapFactory.Options();
                        o.inSampleSize = s;
                        bmp = BitmapFactory.decodeByteArray(pic, 0, pic.length, o);
                    }
                } catch (Exception ignored) {
                } finally {
                    try { mmr.release(); } catch (Exception ignored) { }
                }
                if (bmp == null && Build.VERSION.SDK_INT >= 29) {
                    try {
                        bmp = ctx.getContentResolver().loadThumbnail(uri, new Size(MAX_PX, MAX_PX), null);
                    } catch (Exception ignored) {
                    }
                }
            }
            if (PcStreams.isPc(uri)) {
                byte[] jpeg = PcStreams.cover(ctx, PcStreams.idOf(uri));
                if (jpeg != null) bmp = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
            }
            if ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())) bmp = loadRemote(uri);
            if (bmp == null) throw new IllegalStateException("Kapak yok");
            return bmp;
        });
    }

    /** Keşfet akışlarının kapağı (https): indirilir, 16:9 YouTube küçük resmi ortadan kare kırpılır. */
    private static Bitmap loadRemote(Uri uri) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(uri.toString()).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(10000);
            Bitmap b;
            try (java.io.InputStream in = c.getInputStream()) {
                b = BitmapFactory.decodeStream(in);
            } finally {
                c.disconnect();
            }
            if (b == null) return null;
            int w = b.getWidth(), h = b.getHeight(), s = Math.min(w, h);
            Bitmap sq = w == h ? b : Bitmap.createBitmap(b, (w - s) / 2, (h - s) / 2, s, s);
            if (s > MAX_PX) sq = Bitmap.createScaledBitmap(sq, MAX_PX, MAX_PX, true);
            return sq;
        } catch (Exception e) {
            return null;
        }
    }
}
