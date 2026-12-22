package com.viola.app;

import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import androidx.annotation.RequiresApi;

/** Hızlı Ayarlar kutucuğu: "Şarkıyı tanı". */
@RequiresApi(api = Build.VERSION_CODES.N)
public class RecognizeTile extends TileService {
    @Override
    public void onStartListening() {
        Tile t = getQsTile();
        if (t != null) {
            t.setState(Tile.STATE_INACTIVE);
            t.updateTile();
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onClick() {
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(Launch.pending(this, Launch.ROUTE_RECOGNIZE));
        } else {
            startActivityAndCollapse(Launch.intent(this, Launch.ROUTE_RECOGNIZE));
        }
    }
}
