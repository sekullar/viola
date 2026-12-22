package com.viola.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;

/**
 * Sesli komutlar (play/resume/next/previous) için şeffaf, kısa ömürlü giriş. Android 15+ arka plan uygulamasının ses odağı
 * isteğini reddediyor ("AudioHardening focus request ignored"); görünür bir aktivite varken Viola ön planda sayılır ve çalma
 * başlayabilir. Komut işlenir, sonuç gönderilir, aktivite hemen kapanır. Yetki ControlReceiver ile aynı (anahtar + token).
 */
public class ControlActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Intent in = getIntent();
        String cmd = str(in, "cmd");
        String reqId = str(in, "requestId");
        String resAct = str(in, "resultAction");
        if (cmd == null || resAct == null || !resAct.startsWith(ControlReceiver.SENTINEL + ".")) {
            finish();
            return;
        }
        if (Build.VERSION.SDK_INT >= 34) {
            String from = getLaunchedFromPackage();
            if (from != null && !ControlReceiver.SENTINEL.equals(from)) {
                finish();
                return;
            }
        }
        ControlReceiver.Reply r = new ControlReceiver.Reply(getApplicationContext(), resAct, reqId, null);
        r.onDone = this::finish;
        ControlReceiver.handle(getApplicationContext(), cmd, in, r);
        // Yanıt hiç gelmezse takılı kalmasın.
        getWindow().getDecorView().postDelayed(this::finish, 9000);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    private static String str(Intent in, String k) {
        String v = in.getStringExtra(k);
        return v == null || v.isEmpty() ? null : v;
    }
}
