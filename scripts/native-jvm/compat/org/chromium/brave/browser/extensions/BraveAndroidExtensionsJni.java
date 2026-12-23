package org.chromium.brave.browser.extensions;

public final class BraveAndroidExtensionsJni {
    private static BraveAndroidExtensions.Natives instance;
    public static BraveAndroidExtensions.Natives get() { return instance; }
    public static void setInstanceForTesting(BraveAndroidExtensions.Natives value) { instance = value; }
}
