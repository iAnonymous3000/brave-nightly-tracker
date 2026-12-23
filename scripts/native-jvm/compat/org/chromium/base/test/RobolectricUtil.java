package org.chromium.base.test;

public final class RobolectricUtil {
    public static void runAllBackgroundAndUi() {
        org.robolectric.shadows.ShadowLooper.idleMainLooper();
    }
}
