package org.chromium.chrome.browser.ui.browser_window;

import org.chromium.chrome.browser.profiles.Profile;
import org.chromium.ui.base.ActivityWindowAndroid;

public record ChromeAndroidTaskFeatureKey(Class<? extends ChromeAndroidTaskFeature> feature,
                                          Profile profile, ActivityWindowAndroid window) {}
