package org.chromium.components.thinwebview;

public class ThinWebViewFactory {
    private static ThinWebView instance;
    public static ThinWebView create(Object... args) { return java.util.Objects.requireNonNull(instance); }
    public static void setInstanceForTesting(ThinWebView view) { instance = view; }
}
