package org.chromium.chrome.browser.ui.browser_window;

import org.chromium.chrome.browser.profiles.Profile;
import org.chromium.ui.base.ActivityWindowAndroid;

import java.util.List;
import java.util.function.Supplier;
public interface ChromeAndroidTask {
    List<Profile> getValidProfilesForActivity(ActivityWindowAndroid window);
    void addAndroidBrowserWindowObserver(AndroidBrowserWindowObserver observer);
    void removeAndroidBrowserWindowObserver(AndroidBrowserWindowObserver observer);
    ChromeAndroidTaskFeature addFeature(ChromeAndroidTaskFeatureKey key, Supplier<ChromeAndroidTaskFeature> factory);
}
