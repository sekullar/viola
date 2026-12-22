package com.viola.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;

/** Ana ekran widget'ı: dokununca uygulama açılır ve tanıma başlar. */
public class RecognizeWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) {
            RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_recognize);
            v.setOnClickPendingIntent(R.id.widget_root, Launch.pending(context, Launch.ROUTE_RECOGNIZE));
            mgr.updateAppWidget(id, v);
        }
    }
}
