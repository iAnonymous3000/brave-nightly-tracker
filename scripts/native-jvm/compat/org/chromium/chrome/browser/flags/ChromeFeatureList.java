package org.chromium.chrome.browser.flags;

public final class ChromeFeatureList {
    public interface Flag { boolean isEnabled(); }
    public static final Flag sClankStartupTabOptimizations = () -> false;
    public static boolean isEnabled(String name) {
        String flag = System.getProperty("tracker.feature." + name);
        if (flag == null) throw new IllegalStateException("No test annotation for " + name);
        return Boolean.parseBoolean(flag);
    }
}
