package org.chromium.chrome.browser.ui.browser_window;

import org.chromium.chrome.browser.profiles.Profile;
import org.chromium.ui.base.ActivityWindowAndroid;

public interface AndroidBrowserWindowObserver {
    final class AndroidBrowserWindowInfo {
        public Profile mProfile;
        public ActivityWindowAndroid mActivityWindowAndroid;
    }
    void onBrowserWindowAdded(AndroidBrowserWindowInfo info);
    void onBrowserWindowRemoved(AndroidBrowserWindowInfo info);
}
