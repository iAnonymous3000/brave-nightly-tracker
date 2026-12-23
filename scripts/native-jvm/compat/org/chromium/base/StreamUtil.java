package org.chromium.base;

public final class StreamUtil {
    public static void closeQuietly(java.io.Closeable value) {
        if (value == null) return;
        try { value.close(); } catch (java.io.IOException ignored) {}
    }
}
