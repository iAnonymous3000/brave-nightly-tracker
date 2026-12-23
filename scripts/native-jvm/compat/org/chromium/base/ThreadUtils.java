package org.chromium.base;

import android.os.Handler;
import android.os.Looper;

public final class ThreadUtils {
    public static void postOnUiThread(Runnable r) { new Handler(Looper.getMainLooper()).post(r); }
    public static void assertOnUiThread() { assert Looper.myLooper() == Looper.getMainLooper(); }
}
