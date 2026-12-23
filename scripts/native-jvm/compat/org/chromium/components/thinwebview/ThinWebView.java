package org.chromium.components.thinwebview;

public interface ThinWebView {
    android.view.View getView();
    void attachWebContents(Object... args);
    void destroy();
}
