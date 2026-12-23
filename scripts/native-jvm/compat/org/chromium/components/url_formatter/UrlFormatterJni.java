package org.chromium.components.url_formatter;

public final class UrlFormatterJni {
    private static UrlFormatter.Natives instance;
    public static UrlFormatter.Natives get() { return instance; }
    public static void setInstanceForTesting(UrlFormatter.Natives value) { instance = value; }
}
