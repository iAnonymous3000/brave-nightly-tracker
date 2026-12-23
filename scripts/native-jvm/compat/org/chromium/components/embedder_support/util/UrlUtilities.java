package org.chromium.components.embedder_support.util;

public class UrlUtilities {
    public static boolean isHttpOrHttps(String url) {
        String scheme = android.net.Uri.parse(url).getScheme();
        return "https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme);
    }
}
