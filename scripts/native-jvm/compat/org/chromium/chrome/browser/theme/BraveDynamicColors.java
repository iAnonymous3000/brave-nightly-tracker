package org.chromium.chrome.browser.theme;

public class BraveDynamicColors {
    public static boolean isDynamicColorsEnabled() {
        return org.chromium.chrome.browser.flags.ChromeFeatureList.isEnabled(
                org.chromium.base.BraveFeatureList.BRAVE_ANDROID_DYNAMIC_COLORS_BY_DEFAULT);
    }
}
