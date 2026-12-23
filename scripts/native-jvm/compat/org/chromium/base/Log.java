package org.chromium.base;

public final class Log {
    public static void w(String tag, String message, Object... details) { android.util.Log.w(tag, message); }
    public static void e(String tag, String message, Object... details) { android.util.Log.e(tag, message); }
}
