package org.chromium.base;

public final class ContextUtils {
    public static android.content.Context getApplicationContext() {
        return org.robolectric.RuntimeEnvironment.getApplication();
    }
}
