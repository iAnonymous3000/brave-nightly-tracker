package org.chromium.chrome.browser.ui.browser_window;

public interface ChromeAndroidTaskFeature {
    interface InitInfo {}
    void onAddedToTask(InitInfo info);
    void onFeatureRemoved();
}
